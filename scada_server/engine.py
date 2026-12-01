"""
Moteur central du Serveur SCADA fischertechnik 30 402 :
  - Gestion matérielle RS-232 (ft30402.py) OU Simulateur physique 20 Hz
  - Tag Broker multi-clients (CODESYS, GRAFCET, Ladder, FBD, SCADA, MCP, Modbus TCP)
  - Forçage E/S & Injecteur de pannes (mode maintenance / formateur)
  - Verrouillages de sécurité non contournables (Interlocks & Arrêt d'Urgence D1)
  - Machine d'état GEMMA (A1, A6, F1, F4, D1)
  - Calculateur KPI / Temps de cycle / Disponibilité
"""

from __future__ import annotations

import random
import sys
import threading
import time
from pathlib import Path
from typing import Any, Dict, List, Optional

import serial.tools.list_ports

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from ft30402 import Fischertechnik30402  # noqa: E402

from .alarms import AlarmEngine
from .historian import ScadaHistorian
from .simulator import SIM_MODELS, ProcessSimulator


GEMMA_MODES = {
    "A1": {"code": "A1", "label": "Arrêt dans l'état initial", "group": "Arrêts"},
    "A6": {"code": "A6", "label": "Mise en PO dans l'état initial", "group": "Arrêts"},
    "F1": {"code": "F1", "label": "Production normale (AUTO)", "group": "Fonctionnement"},
    "F4": {"code": "F4", "label": "Marche de vérification (Pas-à-pas)", "group": "Fonctionnement"},
    "D1": {"code": "D1", "label": "Arrêt d'urgence", "group": "Défaillances"},
}


class ScadaEngine:
    """Cœur temps réel du serveur SCADA (tourne à 20 Hz)."""

    def __init__(self, db_path: Path, sim_model: str = "tank"):
        self._lock = threading.RLock()
        self.historian = ScadaHistorian(db_path)
        self.alarms = AlarmEngine(self.historian)
        self.simulator = ProcessSimulator(sim_model)

        # Matériel physique 30 402
        self.hw: Optional[Fischertechnik30402] = None
        self.hw_port: Optional[str] = None
        self.hw_error: Optional[str] = None

        # État brut & effectif
        self.raw_inputs: Dict[str, bool] = {f"E{i}": False for i in range(1, 9)}
        self.raw_analog: Dict[str, int] = {"EX": 350, "EY": 500}
        self.inputs: Dict[str, bool] = {f"E{i}": False for i in range(1, 9)}
        self.analog: Dict[str, int] = {"EX": 350, "EY": 500}

        # Commandes moteurs demandées par le PLC/SCADA vs effectives (après forçages & sécurités)
        self.requested_motors: List[int] = [0, 0, 0, 0]
        self.effective_motors: List[int] = [0, 0, 0, 0]

        # Forçages E/S & Injecteur de pannes (mode formateur)
        self.force_inputs: Dict[str, Optional[bool]] = {f"E{i}": None for i in range(1, 9)}
        self.force_motors: List[Optional[int]] = [None, None, None, None]
        self.force_analog: Dict[str, Optional[int]] = {"EX": None, "EY": None}
        self.faults: Dict[str, Any] = {
            "EX_noise": 0,          # Amplitude bruit aléatoire (+/- N)
            "EX_drift": 0,          # Dérive constante (+/- N)
            "EX_wire_break": False, # Simule fil coupé -> EX = 0
            "EY_noise": 0,
            "EY_wire_break": False,
            "motor_jam": False,     # Simule blocage mécanique dans le simulateur
        }

        # Sécurités & GEMMA
        self.estop: bool = False
        self.gemma: str = "F1"
        self.interlocks: Dict[str, Any] = {
            "block_m1_right_on_e2": False,
            "block_m1_left_on_e3": False,
            "max_motor_run_s": 0,  # 0 = désactivé, sinon coupe un moteur qui tourne > N s en continu
        }
        self._motor_run_since: List[Optional[float]] = [None, None, None, None]
        self.interlock_trips: List[str] = []

        # Table de tags internes partagés (publiés par CODESYS / GRAFCET / Ladder / Recettes / Modbus)
        self.tags: Dict[str, Any] = {
            "PLC_PRG.nConsigne": 600,
            "PLC_PRG.nSeuilHaut": 850,
            "PLC_PRG.nHysteresis": 40,
            "PLC_PRG.bAuto": True,
            "PLC_PRG.bAlarme": False,
        }
        self.pending_plc_writes: Dict[str, Any] = {}  # Changements issus du SCADA/Recettes à pousser aux automates

        # Clients connectés (suivi des studios & postes SCADA)
        self.clients: Dict[str, Dict[str, Any]] = {}

        # KPI / Production
        self.start_ts = time.time()
        self.cycle_count = 0
        self.cycle_durations: List[float] = []
        self._cycle_active = False
        self._cycle_start_ts: Optional[float] = None
        self.fault_time_s = 0.0
        self.scan_hz = 20.0
        self._last_tick_ts = time.time()
        self._last_hist_ts = 0.0
        self._last_hist_sig: Optional[tuple] = None
        self.sim_telemetry: Dict[str, float] = {}
        self.last_recipe_applied: Optional[str] = None

    # ------------------------------------------------------------------
    # Connexion matérielle 30 402
    # ------------------------------------------------------------------
    @staticmethod
    def list_serial_ports() -> List[Dict[str, str]]:
        out = []
        for p in serial.tools.list_ports.comports():
            out.append(
                {
                    "device": p.device,
                    "description": p.description or "",
                    "hwid": p.hwid or "",
                }
            )
        return out

    def connect_hardware(self, port: Optional[str] = None) -> Dict[str, Any]:
        with self._lock:
            self.disconnect_hardware()
            try:
                self.hw = Fischertechnik30402(port=port, auto_poll=True)
                self.hw_port = self.hw.port
                self.hw_error = None
                return {"ok": True, "port": self.hw_port}
            except Exception as exc:
                self.hw = None
                self.hw_port = None
                self.hw_error = str(exc)
                return {"ok": False, "error": str(exc)}

    def disconnect_hardware(self) -> Dict[str, Any]:
        with self._lock:
            if self.hw is not None:
                try:
                    self.hw.close()
                except Exception:
                    pass
                self.hw = None
            self.hw_port = None
            return {"ok": True}

    # ------------------------------------------------------------------
    # Boucle temps réel 20 Hz
    # ------------------------------------------------------------------
    def step(self) -> Dict[str, Any]:
        now = time.time()
        with self._lock:
            dt = max(0.01, min(0.25, now - self._last_tick_ts))
            self._last_tick_ts = now
            self.scan_hz = round(0.85 * self.scan_hz + 0.15 * (1.0 / dt), 1)

            # 1. Lecture entrées brutes (Matériel 30 402 ou Simulateur physique)
            if self.hw is not None:
                try:
                    for i in range(1, 9):
                        self.raw_inputs[f"E{i}"] = bool(self.hw.inputs.get(f"E{i}", False))
                    self.raw_analog["EX"] = int(self.hw.analog_values.get("EX", 0))
                    self.raw_analog["EY"] = int(self.hw.analog_values.get("EY", 0))
                    self.hw_error = None
                except Exception as exc:
                    self.hw_error = str(exc)
            else:
                sim_motors = [0, 0, 0, 0] if self.faults.get("motor_jam") else self.effective_motors
                inp, ana, tele = self.simulator.step(sim_motors, dt=dt)
                self.raw_inputs = inp
                self.raw_analog = ana
                self.sim_telemetry = tele

            # 2. Application des forçages d'entrées et injection de pannes analogiques
            for i in range(1, 9):
                key = f"E{i}"
                fval = self.force_inputs.get(key)
                self.inputs[key] = bool(fval) if fval is not None else bool(self.raw_inputs[key])

            for ch in ("EX", "EY"):
                fana = self.force_analog.get(ch)
                if self.faults.get(f"{ch}_wire_break"):
                    val = 0
                elif fana is not None:
                    val = int(fana)
                else:
                    val = int(self.raw_analog[ch])
                    drift = int(self.faults.get(f"{ch}_drift", 0) or 0)
                    noise = int(self.faults.get(f"{ch}_noise", 0) or 0)
                    val += drift
                    if noise > 0:
                        val += random.randint(-noise, noise)
                self.analog[ch] = max(0, min(1000, val))

            # 3. Calcul des sorties moteurs effectives (Forçage + Sécurités non contournables)
            eff = [0, 0, 0, 0]
            trips: List[str] = []
            for idx in range(4):
                fm = self.force_motors[idx]
                cmd = int(fm) if fm is not None else int(self.requested_motors[idx])
                cmd &= 3

                # E-Stop (D1) ou Arrêt initial (A1) coupe les moteurs non forcés (E-Stop coupe TOUT)
                if self.estop or self.gemma == "D1":
                    cmd = 0
                    if idx == 0:
                        trips.append("E-STOP (D1)")

                # Interlocks matériels configurés sur M1
                if idx == 0 and cmd == 2 and self.interlocks.get("block_m1_right_on_e2") and self.inputs["E2"]:
                    cmd = 0
                    trips.append("Interlock M1 Droite bloqué par E2")
                if idx == 0 and cmd == 1 and self.interlocks.get("block_m1_left_on_e3") and self.inputs["E3"]:
                    cmd = 0
                    trips.append("Interlock M1 Gauche bloqué par E3")

                # Protection durée continue max
                max_run = float(self.interlocks.get("max_motor_run_s", 0) or 0)
                if cmd in (1, 2):
                    if self._motor_run_since[idx] is None:
                        self._motor_run_since[idx] = now
                    elif max_run > 0 and (now - self._motor_run_since[idx]) > max_run:
                        cmd = 0
                        trips.append(f"Timeout sécurité M{idx + 1} (>{max_run:.0f}s)")
                else:
                    self._motor_run_since[idx] = None

                eff[idx] = cmd

            self.effective_motors = eff
            self.interlock_trips = trips

            # 4. Écriture vers le matériel physique 30 402 si connecté
            if self.hw is not None:
                try:
                    for idx in range(4):
                        self.hw.motors[idx] = eff[idx]
                except Exception as exc:
                    self.hw_error = str(exc)

            # 5. Suivi KPI / Cycles (un cycle = M1 passe actif puis revient à l'arrêt >= 0.4s)
            m1_active = eff[0] in (1, 2)
            if m1_active and not self._cycle_active:
                self._cycle_active = True
                self._cycle_start_ts = now
            elif not m1_active and self._cycle_active:
                self._cycle_active = False
                if self._cycle_start_ts is not None:
                    dur = now - self._cycle_start_ts
                    if dur >= 0.3:
                        self.cycle_count += 1
                        self.cycle_durations.append(round(dur, 2))
                        if len(self.cycle_durations) > 50:
                            self.cycle_durations.pop(0)

            # 6. Évaluation des alarmes ISA-18.2
            snap = self._build_snapshot_unlocked(now)
            self.alarms.evaluate(snap, now=now)
            snap["alarms_active"] = self.alarms.list_active()

            has_critical = any(a["severity"] in ("CRITICAL", "HIGH") for a in snap["alarms_active"])
            if has_critical or self.estop:
                self.fault_time_s += dt

            # 7. Historisation (toutes les 0.5 s OU sur changement d'état digital/moteur ou variation analogique >= 5)
            sig = (snap["e_mask"], snap["m_mask"], snap["analog"]["EX"] // 5, snap["analog"]["EY"] // 5, self.gemma)
            if (now - self._last_hist_ts) >= 0.5 or sig != self._last_hist_sig:
                self._last_hist_ts = now
                self._last_hist_sig = sig
                self.historian.record_sample(
                    ts=now,
                    e_mask=snap["e_mask"],
                    m_mask=snap["m_mask"],
                    ex=snap["analog"]["EX"],
                    ey=snap["analog"]["EY"],
                    gemma=self.gemma,
                )

            return snap

    def _has_any_force(self) -> bool:
        if any(v is not None for v in self.force_inputs.values()):
            return True
        if any(v is not None for v in self.force_motors):
            return True
        if any(v is not None for v in self.force_analog.values()):
            return True
        if (
            self.faults.get("EX_noise", 0)
            or self.faults.get("EX_drift", 0)
            or self.faults.get("EX_wire_break")
            or self.faults.get("EY_noise", 0)
            or self.faults.get("EY_wire_break")
            or self.faults.get("motor_jam")
        ):
            return True
        return False

    def _build_snapshot_unlocked(self, now: float) -> Dict[str, Any]:
        e_mask = 0
        for i in range(8):
            if self.inputs[f"E{i + 1}"]:
                e_mask |= 1 << i
        m_mask = (
            (self.effective_motors[0] & 3)
            | ((self.effective_motors[1] & 3) << 2)
            | ((self.effective_motors[2] & 3) << 4)
            | ((self.effective_motors[3] & 3) << 6)
        )
        uptime_s = max(1.0, now - self.start_ts)
        availability = round(max(0.0, min(100.0, (1.0 - self.fault_time_s / uptime_s) * 100.0)), 1)
        avg_cycle = round(sum(self.cycle_durations) / len(self.cycle_durations), 2) if self.cycle_durations else 0.0
        cadence_pm = round(60.0 / avg_cycle, 1) if avg_cycle > 0 else 0.0

        return {
            "ts": now,
            "mode": "HARDWARE" if self.hw is not None else "SIMULATOR",
            "hw_port": self.hw_port,
            "hw_error": self.hw_error,
            "sim_model": self.simulator.model_id,
            "sim_models": SIM_MODELS,
            "sim_telemetry": dict(self.sim_telemetry),
            "scan_hz": self.scan_hz,
            "inputs": dict(self.inputs),
            "raw_inputs": dict(self.raw_inputs),
            "analog": dict(self.analog),
            "raw_analog": dict(self.raw_analog),
            "motors": list(self.effective_motors),
            "requested_motors": list(self.requested_motors),
            "e_mask": e_mask,
            "m_mask": m_mask,
            "estop": self.estop,
            "gemma": self.gemma,
            "gemma_modes": GEMMA_MODES,
            "has_forces": self._has_any_force(),
            "force_inputs": dict(self.force_inputs),
            "force_motors": list(self.force_motors),
            "force_analog": dict(self.force_analog),
            "faults": dict(self.faults),
            "interlocks": dict(self.interlocks),
            "interlock_trips": list(self.interlock_trips),
            "tags": dict(self.tags),
            "pending_plc_writes": dict(self.pending_plc_writes),
            "clients": list(self.clients.values()),
            "alarms_active": self.alarms.list_active(),
            "kpi": {
                "uptime_s": round(uptime_s, 1),
                "cycle_count": self.cycle_count,
                "last_cycle_s": self.cycle_durations[-1] if self.cycle_durations else 0.0,
                "avg_cycle_s": avg_cycle,
                "cadence_per_min": cadence_pm,
                "availability_pct": availability,
                "fault_time_s": round(self.fault_time_s, 1),
                "last_recipe": self.last_recipe_applied,
            },
        }

    def get_snapshot(self) -> Dict[str, Any]:
        with self._lock:
            return self._build_snapshot_unlocked(time.time())

    # ------------------------------------------------------------------
    # Commandes API / WebSocket / Modbus / Studios PLC
    # ------------------------------------------------------------------
    def register_client(self, client_id: str, name: str, role: str = "scada") -> None:
        with self._lock:
            self.clients[client_id] = {
                "id": client_id,
                "name": name,
                "role": role,
                "connected_ts": time.time(),
            }

    def unregister_client(self, client_id: str) -> None:
        with self._lock:
            c = self.clients.pop(client_id, None)
            # Si le dernier automate PLC se déconnecte, on coupe ses moteurs demandés par sécurité
            if c and c.get("role") == "plc":
                has_other_plc = any(cl.get("role") == "plc" for cl in self.clients.values())
                if not has_other_plc:
                    self.requested_motors = [0, 0, 0, 0]

    def set_motors(self, motors: List[int]) -> None:
        with self._lock:
            for i in range(min(4, len(motors))):
                self.requested_motors[i] = int(motors[i]) & 3

    def set_motor(self, motor_num: int, state: int) -> None:
        with self._lock:
            if 1 <= motor_num <= 4:
                self.requested_motors[motor_num - 1] = int(state) & 3

    def set_sim_input(self, name: str, value: bool) -> None:
        with self._lock:
            key = name.upper()
            if key in self.simulator.manual_inputs:
                self.simulator.manual_inputs[key] = bool(value)

    def set_sim_analog(self, channel: str, value: int) -> None:
        with self._lock:
            ch = channel.upper()
            if ch in self.simulator.manual_analog:
                self.simulator.manual_analog[ch] = max(0, min(1000, int(value)))

    def set_sim_option(self, key: str, value: Any) -> None:
        with self._lock:
            if key == "tank_leak":
                self.simulator.tank_leak = bool(value)
            elif key == "barrier_car_under":
                self.simulator.barrier_car_under = bool(value)
            elif key == "reset":
                self.simulator.reset()

    def set_estop(self, active: bool) -> None:
        with self._lock:
            self.estop = bool(active)
            if self.estop:
                self.gemma = "D1"
                self.requested_motors = [0, 0, 0, 0]
            elif self.gemma == "D1":
                self.gemma = "A1"

    def set_gemma(self, mode: str) -> bool:
        with self._lock:
            m = mode.upper()
            if m not in GEMMA_MODES:
                return False
            if m == "D1":
                self.estop = True
                self.gemma = "D1"
                self.requested_motors = [0, 0, 0, 0]
            else:
                self.estop = False
                self.gemma = m
                if m == "A1":
                    self.requested_motors = [0, 0, 0, 0]
            return True

    def set_force(self, kind: str, target: str, value: Any) -> None:
        with self._lock:
            if kind == "input":
                key = target.upper()
                if key in self.force_inputs:
                    self.force_inputs[key] = None if value is None else bool(value)
            elif kind == "motor":
                idx = int(target.upper().replace("M", "")) - 1
                if 0 <= idx < 4:
                    self.force_motors[idx] = None if value is None else (int(value) & 3)
            elif kind == "analog":
                ch = target.upper()
                if ch in self.force_analog:
                    self.force_analog[ch] = None if value is None else max(0, min(1000, int(value)))
            elif kind == "clear_all":
                self.force_inputs = {f"E{i}": None for i in range(1, 9)}
                self.force_motors = [None, None, None, None]
                self.force_analog = {"EX": None, "EY": None}
                self.faults = {
                    "EX_noise": 0,
                    "EX_drift": 0,
                    "EX_wire_break": False,
                    "EY_noise": 0,
                    "EY_wire_break": False,
                    "motor_jam": False,
                }

    def set_faults(self, updates: Dict[str, Any]) -> Dict[str, Any]:
        with self._lock:
            for k, v in updates.items():
                if k in self.faults:
                    self.faults[k] = v
            return dict(self.faults)

    def set_interlocks(self, updates: Dict[str, Any]) -> Dict[str, Any]:
        with self._lock:
            for k, v in updates.items():
                if k in self.interlocks:
                    self.interlocks[k] = v
            return dict(self.interlocks)

    def update_tags_from_plc(self, tags: Dict[str, Any]) -> None:
        with self._lock:
            for k, v in tags.items():
                # Si une écriture SCADA est en attente pour ce tag, on ne l'écrase pas avant acquittement
                if k not in self.pending_plc_writes:
                    self.tags[str(k)] = v

    def write_tag_from_scada(self, key: str, value: Any) -> None:
        with self._lock:
            self.tags[str(key)] = value
            self.pending_plc_writes[str(key)] = value

    def ack_plc_writes(self, keys: List[str]) -> None:
        with self._lock:
            for k in keys:
                self.pending_plc_writes.pop(k, None)

    def apply_recipe(self, recipe_id: str) -> Optional[Dict[str, Any]]:
        rec = self.historian.get_recipe(recipe_id)
        if not rec:
            return None
        with self._lock:
            for k, v in rec["tags"].items():
                self.tags[str(k)] = v
                self.pending_plc_writes[str(k)] = v
            self.last_recipe_applied = rec["name"]
        return rec

    def reset_kpi(self) -> None:
        with self._lock:
            self.cycle_count = 0
            self.cycle_durations = []
            self.fault_time_s = 0.0
            self.start_ts = time.time()

    def close(self) -> None:
        self.disconnect_hardware()
        self.historian.close()
