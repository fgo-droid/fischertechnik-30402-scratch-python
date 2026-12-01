"""
Simulateur physique embarqué pour le serveur SCADA (utilisé lorsqu'aucun boîtier 30 402 physique n'est branché).
Permet de tester tout le SCADA, les studios CODESYS/GRAFCET/Ladder/FBD et Modbus TCP sans matériel.
"""

from __future__ import annotations

import math
from typing import Dict, List, Tuple


SIM_MODELS = [
    {"id": "tank", "label": "Station de Cuve (M1 Pompe, M2 Vanne, EX Niveau, E1/E2 Fins de niveau)"},
    {"id": "barrier", "label": "Barrière de Parking (M1 Lisse, M2 Feu, E1 Appel, E2 Haut, E3 Bas, EX Optique)"},
    {"id": "elevator", "label": "Ascenseur 2 Étages (M1 Treuil, E1 RDC, E2 1er, E3/E4 Appels)"},
    {"id": "bench", "label": "Banc d'Essai Libre (E1..E8 et EX/EY pilotés manuellement)"},
]


class ProcessSimulator:
    """Fait évoluer un procédé physique simplifié à 20 Hz à partir des sorties M1..M4."""

    def __init__(self, model_id: str = "tank"):
        self.model_id = model_id
        self.manual_inputs: Dict[str, bool] = {f"E{i}": False for i in range(1, 9)}
        self.manual_analog: Dict[str, int] = {"EX": 350, "EY": 500}
        self.reset()

    def set_model(self, model_id: str) -> None:
        valid = {m["id"] for m in SIM_MODELS}
        if model_id in valid:
            self.model_id = model_id
            self.reset()

    def reset(self) -> None:
        self.tank_level: float = 320.0
        self.tank_leak: bool = False
        self.barrier_angle: float = 0.0  # 0 (fermée) .. 90 (ouverte)
        self.barrier_car_under: bool = False
        self.elevator_pos: float = 0.0  # 0 (RDC) .. 100 (1er étage)
        self._tick: int = 0

    def step(self, motors: List[int], dt: float = 0.05) -> Tuple[Dict[str, bool], Dict[str, int], Dict[str, float]]:
        """Avance la simulation d'un pas dt et renvoie (inputs, analog, telemetry)."""
        self._tick += 1
        inp = dict(self.manual_inputs)
        ana = dict(self.manual_analog)
        telemetry: Dict[str, float] = {}

        m1 = motors[0] if len(motors) > 0 else 0
        m2 = motors[1] if len(motors) > 1 else 0

        if self.model_id == "tank":
            # M1 = Pompe remplissage avec clapet anti-retour (DROITE/MARCHE = 2 uniquement), M2 = Vanne vidange (2)
            if m1 == 2:
                self.tank_level += 110.0 * dt
            if m2 == 2:
                self.tank_level -= 95.0 * dt
            if self.tank_leak:
                self.tank_level -= 35.0 * dt
            # Légère ondulation réaliste de capteur (+/- 2)
            ripple = math.sin(self._tick * 0.25) * 2.0
            self.tank_level = max(0.0, min(1000.0, self.tank_level))
            ana["EX"] = int(max(0, min(1000, round(self.tank_level + ripple))))
            ana["EY"] = int(max(0, min(1000, round(240 + self.tank_level * 0.25))))
            # Capteurs niveau bas (E2) et très haut (E3) si non pressés manuellement
            inp["E2"] = inp["E2"] or (self.tank_level <= 120.0)
            inp["E3"] = inp["E3"] or (self.tank_level >= 860.0)
            telemetry = {"level": round(self.tank_level, 1), "leak": 1.0 if self.tank_leak else 0.0}

        elif self.model_id == "barrier":
            # M1 DROITE (2) = ouvre, M1 GAUCHE (1) = ferme
            if m1 == 2:
                self.barrier_angle = min(90.0, self.barrier_angle + 45.0 * dt)
            elif m1 == 1:
                self.barrier_angle = max(0.0, self.barrier_angle - 45.0 * dt)
            inp["E2"] = inp["E2"] or (self.barrier_angle >= 88.0)  # Fin de course haut
            inp["E3"] = inp["E3"] or (self.barrier_angle <= 2.0)   # Fin de course bas
            ana["EX"] = 820 if self.barrier_car_under else 180
            telemetry = {"angle": round(self.barrier_angle, 1), "car_under": 1.0 if self.barrier_car_under else 0.0}

        elif self.model_id == "elevator":
            # M1 DROITE (2) = monte, M1 GAUCHE (1) = descend
            if m1 == 2:
                self.elevator_pos = min(100.0, self.elevator_pos + 35.0 * dt)
            elif m1 == 1:
                self.elevator_pos = max(0.0, self.elevator_pos - 35.0 * dt)
            inp["E1"] = inp["E1"] or (self.elevator_pos <= 2.0)
            inp["E2"] = inp["E2"] or (self.elevator_pos >= 98.0)
            ana["EX"] = int(round(self.elevator_pos * 10))
            telemetry = {"pos": round(self.elevator_pos, 1)}

        else:
            telemetry = {"mode": 0.0}

        return inp, ana, telemetry
