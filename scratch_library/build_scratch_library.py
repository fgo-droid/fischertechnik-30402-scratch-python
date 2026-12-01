"""
Générateur de la Bibliothèque d'Objets Industriels pour Scratch 3 / TurboWarp
fischertechnik 30 402 & Supervision SCADA.

Produit automatiquement :
  - scratch_library/svg/<objet>/<costume>.svg   (54 costumes vectoriels SVG purs)
  - scratch_library/sprites/<objet>.sprite3     (16 sprites prêts à importer)
  - scratch_library/kit_industriel_30402.sb3    (projet boîte à outils prêt à ouvrir)

Usage :
  python scratch_library/build_scratch_library.py
"""

from __future__ import annotations

import hashlib
import json
import math
import zipfile
from pathlib import Path
from typing import Dict, List, Tuple

BASE_DIR = Path(__file__).resolve().parent
SVG_DIR = BASE_DIR / "svg"
SPRITES_DIR = BASE_DIR / "sprites"
SB3_PATH = BASE_DIR / "kit_industriel_30402.sb3"


def svg_wrap(w: int, h: int, body: str) -> str:
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}">'
        f"{body}</svg>"
    )


# =============================================================================
# GÉNÉRATEURS SVG VECTORIELS COMPATIBLES SCRATCH 3 / TURBOWARP (SANS CSS VAR)
# =============================================================================

def make_tank_svg(pct: int, alarm: bool = False) -> str:
    w, h = 110, 150
    fluid = "#ef4444" if alarm else "#0284c7"
    stroke = "#ef4444" if alarm else "#64748b"
    sw = "2.5" if alarm else "1.8"
    inner_h = 92
    fill_h = round(inner_h * (pct / 100.0), 1)
    fill_y = round(24 + (inner_h - fill_h), 1)
    label = "ALARME" if alarm else f"{pct}%"
    return svg_wrap(
        w,
        h,
        f"""
        <defs>
          <linearGradient id="m" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stop-color="#475569"/>
            <stop offset="35%" stop-color="#cbd5e1"/>
            <stop offset="70%" stop-color="#94a3b8"/>
            <stop offset="100%" stop-color="#334155"/>
          </linearGradient>
        </defs>
        <ellipse cx="55" cy="20" rx="44" ry="11" fill="url(#m)" stroke="{stroke}" stroke-width="{sw}"/>
        <ellipse cx="55" cy="120" rx="44" ry="11" fill="url(#m)" stroke="{stroke}" stroke-width="{sw}"/>
        <rect x="11" y="20" width="88" height="100" fill="url(#m)" stroke="{stroke}" stroke-width="{sw}"/>
        <rect x="20" y="24" width="70" height="{inner_h}" rx="4" fill="#0f172a" stroke="#334155" stroke-width="1.5"/>
        <rect x="21" y="{fill_y}" width="68" height="{fill_h}" rx="2" fill="{fluid}"/>
        <line x1="12" y1="38" x2="26" y2="38" stroke="#ef4444" stroke-width="2.5"/>
        <line x1="12" y1="104" x2="26" y2="104" stroke="#f59e0b" stroke-width="2.5"/>
        <text x="55" y="75" text-anchor="middle" font-size="13" font-weight="bold" font-family="monospace" fill="#ffffff">{label}</text>
        <text x="55" y="145" text-anchor="middle" font-size="11" font-weight="bold" font-family="sans-serif" fill="#e2e8f0">CUVE</text>
        """,
    )


def make_hopper_svg(pct: int, pouring: bool = False) -> str:
    w, h = 120, 110
    top_h = 46
    fill_h = round(top_h * (pct / 100.0), 1)
    fill_y = round(10 + (top_h - fill_h), 1)
    pour = '<rect x="54" y="92" width="12" height="18" fill="#f97316"/>' if pouring else ""
    return svg_wrap(
        w,
        h,
        f"""
        <rect x="10" y="8" width="100" height="50" fill="#0f172a" stroke="#64748b" stroke-width="2"/>
        <rect x="12" y="{fill_y}" width="96" height="{fill_h}" fill="#f97316"/>
        <polygon points="10,58 110,58 76,92 44,92" fill="#475569" stroke="#94a3b8" stroke-width="2"/>
        {pour}
        <text x="60" y="38" text-anchor="middle" font-size="12" font-weight="bold" font-family="monospace" fill="#ffffff">{pct}%</text>
        """,
    )


def make_pump_svg(state: str, angle: int = 0) -> str:
    w, h = 90, 76
    col = {"stop": "#475569", "run": "#10b981", "fault": "#ef4444"}[state]
    mcol = "#10b981" if state == "run" else ("#ef4444" if state == "fault" else "#334155")
    return svg_wrap(
        w,
        h,
        f"""
        <rect x="4" y="20" width="28" height="28" rx="4" fill="{mcol}" stroke="#94a3b8" stroke-width="2"/>
        <rect x="32" y="30" width="10" height="8" fill="#64748b"/>
        <rect x="58" y="10" width="26" height="14" rx="2" fill="#475569" stroke="#94a3b8" stroke-width="1.8"/>
        <circle cx="58" cy="34" r="22" fill="{col}" stroke="#cbd5e1" stroke-width="2.2"/>
        <g transform="rotate({angle} 58 34)">
          <line x1="43" y1="34" x2="73" y2="34" stroke="#ffffff" stroke-width="3.5" stroke-linecap="round"/>
          <line x1="58" y1="19" x2="58" y2="49" stroke="#ffffff" stroke-width="3.5" stroke-linecap="round"/>
          <circle cx="58" cy="34" r="5" fill="#1e293b"/>
        </g>
        <text x="45" y="72" text-anchor="middle" font-size="11" font-weight="bold" font-family="sans-serif" fill="#e2e8f0">POMPE</text>
        """,
    )


def make_valve_svg(state: str) -> str:
    w, h = 84, 72
    col = {"closed": "#475569", "open": "#10b981", "fault": "#ef4444"}[state]
    return svg_wrap(
        w,
        h,
        f"""
        <line x1="42" y1="38" x2="42" y2="16" stroke="#94a3b8" stroke-width="4"/>
        <rect x="24" y="6" width="36" height="14" rx="3" fill="{col}" stroke="#cbd5e1" stroke-width="1.8"/>
        <polygon points="10,24 10,54 42,39" fill="{col}" stroke="#cbd5e1" stroke-width="2"/>
        <polygon points="74,24 74,54 42,39" fill="{col}" stroke="#cbd5e1" stroke-width="2"/>
        <circle cx="42" cy="39" r="5" fill="#1e293b" stroke="#cbd5e1" stroke-width="1.5"/>
        <text x="42" y="69" text-anchor="middle" font-size="11" font-weight="bold" font-family="sans-serif" fill="#e2e8f0">VANNE</text>
        """,
    )


def make_agitator_svg(phase: int) -> str:
    w, h = 80, 110
    active = phase > 0
    col = "#10b981" if active else "#475569"
    rx = 16 if phase != 2 else 6
    return svg_wrap(
        w,
        h,
        f"""
        <rect x="22" y="6" width="36" height="24" rx="5" fill="{col}" stroke="#cbd5e1" stroke-width="2"/>
        <line x1="40" y1="30" x2="40" y2="86" stroke="#94a3b8" stroke-width="4"/>
        <ellipse cx="{40 - rx - 2}" cy="86" rx="{rx}" ry="6" fill="#cbd5e1" stroke="#475569" stroke-width="1.5"/>
        <ellipse cx="{40 + rx + 2}" cy="86" rx="{rx}" ry="6" fill="#cbd5e1" stroke="#475569" stroke-width="1.5"/>
        <circle cx="40" cy="86" r="4" fill="#1e293b"/>
        <text x="40" y="106" text-anchor="middle" font-size="10" font-weight="bold" font-family="sans-serif" fill="#e2e8f0">AGITATEUR</text>
        """,
    )


def make_pipe_straight_svg(phase: int) -> str:
    w, h = 140, 26
    col = "#38bdf8" if phase > 0 else "#475569"
    offset = 0 if phase == 1 else 12
    dashes = (
        f'<line x1="8" y1="13" x2="132" y2="13" stroke="#ffffff" stroke-width="4" stroke-dasharray="10 14" stroke-dashoffset="{offset}" stroke-linecap="round"/>'
        if phase > 0
        else ""
    )
    return svg_wrap(
        w,
        h,
        f"""
        <rect x="2" y="4" width="136" height="18" rx="4" fill="#334155" stroke="#94a3b8" stroke-width="1.5"/>
        <rect x="4" y="7" width="132" height="12" rx="2" fill="{col}"/>
        {dashes}
        """,
    )


def make_pipe_elbow_svg(phase: int) -> str:
    w, h = 76, 76
    col = "#38bdf8" if phase > 0 else "#475569"
    offset = 0 if phase == 1 else 12
    dashes = (
        f'<path d="M 10 20 H 56 V 66" fill="none" stroke="#ffffff" stroke-width="4" stroke-dasharray="10 14" stroke-dashoffset="{offset}" stroke-linecap="round" stroke-linejoin="round"/>'
        if phase > 0
        else ""
    )
    return svg_wrap(
        w,
        h,
        f"""
        <path d="M 10 20 H 56 V 66" fill="none" stroke="#94a3b8" stroke-width="20" stroke-linecap="round" stroke-linejoin="round"/>
        <path d="M 10 20 H 56 V 66" fill="none" stroke="{col}" stroke-width="14" stroke-linecap="round" stroke-linejoin="round"/>
        {dashes}
        """,
    )


def make_conveyor_svg(phase: int) -> str:
    w, h = 180, 56
    col = "#10b981" if phase > 0 else "#64748b"
    off = 0 if phase == 1 else 9
    return svg_wrap(
        w,
        h,
        f"""
        <rect x="20" y="8" width="140" height="28" fill="#1e293b" stroke="#94a3b8" stroke-width="2"/>
        <circle cx="20" cy="22" r="14" fill="#475569" stroke="#cbd5e1" stroke-width="2"/>
        <circle cx="160" cy="22" r="14" fill="#475569" stroke="#cbd5e1" stroke-width="2"/>
        <line x1="20" y1="12" x2="160" y2="12" stroke="{col}" stroke-width="4.5" stroke-dasharray="10 8" stroke-dashoffset="{off}"/>
        <line x1="20" y1="32" x2="160" y2="32" stroke="{col}" stroke-width="4" stroke-dasharray="10 8" stroke-dashoffset="{9 - off}"/>
        <text x="90" y="52" text-anchor="middle" font-size="11" font-weight="bold" font-family="sans-serif" fill="#e2e8f0">CONVOYEUR</text>
        """,
    )


def make_barrier_svg(angle: int) -> str:
    w, h = 160, 104
    col = "#10b981" if angle < 0 else "#475569"
    return svg_wrap(
        w,
        h,
        f"""
        <line x1="6" y1="90" x2="154" y2="90" stroke="#64748b" stroke-width="3"/>
        <g transform="translate(30, 68) rotate({angle})">
          <rect x="0" y="-5" width="114" height="10" rx="3" fill="#f8fafc" stroke="#334155" stroke-width="1.5"/>
          <rect x="16" y="-5" width="16" height="10" fill="#ef4444"/>
          <rect x="50" y="-5" width="16" height="10" fill="#ef4444"/>
          <rect x="84" y="-5" width="16" height="10" fill="#ef4444"/>
        </g>
        <rect x="14" y="56" width="32" height="34" rx="4" fill="{col}" stroke="#cbd5e1" stroke-width="2"/>
        <circle cx="30" cy="68" r="5" fill="#0f172a"/>
        """,
    )


def make_elevator_svg(pos_pct: int) -> str:
    w, h = 96, 164
    cab_y = round(14 + (110 * (1 - pos_pct / 100.0)), 1)
    top_c = "#10b981" if pos_pct >= 90 else "#475569"
    bot_c = "#38bdf8" if pos_pct <= 10 else "#475569"
    return svg_wrap(
        w,
        h,
        f"""
        <rect x="16" y="10" width="60" height="144" rx="4" fill="#0f172a" stroke="#64748b" stroke-width="2"/>
        <line x1="46" y1="10" x2="46" y2="{cab_y}" stroke="#94a3b8" stroke-width="2"/>
        <rect x="22" y="{cab_y}" width="48" height="34" rx="4" fill="#0284c7" stroke="#cbd5e1" stroke-width="1.8"/>
        <text x="46" y="{cab_y + 21}" text-anchor="middle" font-size="11" font-weight="bold" font-family="monospace" fill="#ffffff">{pos_pct}%</text>
        <circle cx="86" cy="24" r="6" fill="{top_c}"/>
        <circle cx="86" cy="140" r="6" fill="{bot_c}"/>
        """,
    )


def make_cylinder_svg(extended: bool) -> str:
    w, h = 150, 52
    rod = 56 if extended else 12
    col = "#10b981" if extended else "#475569"
    return svg_wrap(
        w,
        h,
        f"""
        <rect x="6" y="10" width="76" height="28" rx="4" fill="#334155" stroke="#94a3b8" stroke-width="2"/>
        <rect x="82" y="20" width="{rod}" height="8" fill="#cbd5e1" stroke="#475569" stroke-width="1.2"/>
        <rect x="{82 + rod}" y="12" width="10" height="24" rx="2" fill="{col}" stroke="#cbd5e1" stroke-width="1.5"/>
        <text x="44" y="28" text-anchor="middle" font-size="10" font-weight="bold" font-family="sans-serif" fill="#e2e8f0">VÉRIN</text>
        """,
    )


def make_sensor_svg(active: bool) -> str:
    w, h = 76, 48
    col = "#10b981" if active else "#475569"
    txt = "ON" if active else "OFF"
    return svg_wrap(
        w,
        h,
        f"""
        <rect x="4" y="6" width="68" height="36" rx="7" fill="#1e293b" stroke="{col}" stroke-width="2.2"/>
        <circle cx="20" cy="24" r="7" fill="{col}" stroke="#cbd5e1" stroke-width="1.5"/>
        <text x="48" y="28" text-anchor="middle" font-size="12" font-weight="bold" font-family="monospace" fill="{col if active else '#94a3b8'}">{txt}</text>
        """,
    )


def make_motor_svg(label: str, color: str, angle: int) -> str:
    w, h = 104, 62
    return svg_wrap(
        w,
        h,
        f"""
        <rect x="4" y="4" width="96" height="54" rx="7" fill="#1e293b" stroke="{color}" stroke-width="2.2"/>
        <circle cx="26" cy="31" r="14" fill="{color}" stroke="#cbd5e1" stroke-width="1.8"/>
        <g transform="rotate({angle} 26 31)">
          <line x1="17" y1="31" x2="35" y2="31" stroke="#ffffff" stroke-width="3" stroke-linecap="round"/>
          <line x1="26" y1="22" x2="26" y2="40" stroke="#ffffff" stroke-width="3" stroke-linecap="round"/>
        </g>
        <text x="68" y="26" text-anchor="middle" font-size="11" font-weight="bold" font-family="sans-serif" fill="#e2e8f0">MOTEUR</text>
        <text x="68" y="42" text-anchor="middle" font-size="10" font-weight="bold" font-family="monospace" fill="{color}">{label}</text>
        """,
    )


def make_lamp_svg(color: str, text: str) -> str:
    w, h = 76, 86
    return svg_wrap(
        w,
        h,
        f"""
        <circle cx="38" cy="36" r="28" fill="#1e293b" stroke="#94a3b8" stroke-width="2.5"/>
        <circle cx="38" cy="36" r="21" fill="{color}" stroke="#0f172a" stroke-width="1.5"/>
        <circle cx="31" cy="28" r="6" fill="#ffffff" opacity="0.35"/>
        <text x="38" y="80" text-anchor="middle" font-size="11" font-weight="bold" font-family="sans-serif" fill="#e2e8f0">{text}</text>
        """,
    )


def make_estop_svg(pressed: bool) -> str:
    w, h = 84, 84
    r = 22 if pressed else 26
    bg = "#dc2626" if pressed else "#ef4444"
    return svg_wrap(
        w,
        h,
        f"""
        <rect x="4" y="4" width="76" height="76" rx="10" fill="#facc15" stroke="#1e293b" stroke-width="3"/>
        <circle cx="42" cy="42" r="{r}" fill="{bg}" stroke="#7f1d1d" stroke-width="3"/>
        <text x="42" y="46" text-anchor="middle" font-size="11" font-weight="bold" font-family="sans-serif" fill="#ffffff">STOP</text>
        """,
    )


def make_gauge_svg(pct: int) -> str:
    w, h = 124, 96
    cx, cy, r = 62, 66, 40
    ang = math.pi * (1 - pct / 100.0)
    nx = round(cx + math.cos(ang) * (r - 6), 1)
    ny = round(cy - math.sin(ang) * (r - 6), 1)
    val_col = "#ef4444" if pct >= 85 else "#38bdf8"
    return svg_wrap(
        w,
        h,
        f"""
        <rect x="3" y="3" width="118" height="90" rx="8" fill="#1e293b" stroke="#475569" stroke-width="2"/>
        <path d="M 22 66 A 40 40 0 0 1 94 42" fill="none" stroke="#10b981" stroke-width="9"/>
        <path d="M 94 42 A 40 40 0 0 1 102 66" fill="none" stroke="#ef4444" stroke-width="9"/>
        <line x1="{cx}" y1="{cy}" x2="{nx}" y2="{ny}" stroke="#f8fafc" stroke-width="3" stroke-linecap="round"/>
        <circle cx="{cx}" cy="{cy}" r="5" fill="#94a3b8"/>
        <text x="{cx}" y="86" text-anchor="middle" font-size="12" font-weight="bold" font-family="monospace" fill="{val_col}">{pct}%</text>
        """,
    )


def make_stage_backdrop_svg() -> str:
    lines = []
    for x in range(0, 481, 24):
        lines.append(f'<line x1="{x}" y1="0" x2="{x}" y2="360" stroke="#1e293b" stroke-width="1"/>')
    for y in range(0, 361, 24):
        lines.append(f'<line x1="0" y1="{y}" x2="480" y2="{y}" stroke="#1e293b" stroke-width="1"/>')
    return svg_wrap(
        480,
        360,
        f"""
        <rect width="480" height="360" fill="#0f172a"/>
        {''.join(lines)}
        <rect x="8" y="8" width="464" height="28" rx="5" fill="#1e293b" stroke="#334155" stroke-width="1.5"/>
        <text x="240" y="26" text-anchor="middle" font-size="13" font-weight="bold" font-family="sans-serif" fill="#38bdf8">KIT INDUSTRIEL FISCHERTECHNIK 30 402 — SUPERVISION SCRATCH</text>
        """,
    )


# =============================================================================
# DÉFINITION DES 16 OBJETS INDUSTRIELS MULTI-COSTUMES
# =============================================================================

OBJECTS: List[Dict] = [
    {
        "name": "Cuve_Industrielle",
        "category": "Procédé Continu",
        "size": (110, 150),
        "pos": (-180, 55),
        "scale": 70,
        "costumes": [
            ("Niveau_0", make_tank_svg(0)),
            ("Niveau_25", make_tank_svg(25)),
            ("Niveau_50", make_tank_svg(50)),
            ("Niveau_75", make_tank_svg(75)),
            ("Niveau_100", make_tank_svg(100)),
            ("Alarme_Haut", make_tank_svg(95, alarm=True)),
        ],
    },
    {
        "name": "Tremie_Silo",
        "category": "Procédé Continu",
        "size": (120, 110),
        "pos": (-70, 65),
        "scale": 68,
        "costumes": [
            ("Vide", make_hopper_svg(0)),
            ("Moitie", make_hopper_svg(50)),
            ("Pleine", make_hopper_svg(95)),
            ("Versement", make_hopper_svg(70, pouring=True)),
        ],
    },
    {
        "name": "Pompe_Centrifuge",
        "category": "Procédé Continu",
        "size": (90, 76),
        "pos": (35, 75),
        "scale": 75,
        "costumes": [
            ("Arret", make_pump_svg("stop", 0)),
            ("Marche_1", make_pump_svg("run", 0)),
            ("Marche_2", make_pump_svg("run", 45)),
            ("Defaut", make_pump_svg("fault", 0)),
        ],
    },
    {
        "name": "Vanne_Industrielle",
        "category": "Procédé Continu",
        "size": (84, 72),
        "pos": (125, 75),
        "scale": 75,
        "costumes": [
            ("Fermee", make_valve_svg("closed")),
            ("Ouverte", make_valve_svg("open")),
            ("Defaut", make_valve_svg("fault")),
        ],
    },
    {
        "name": "Agitateur",
        "category": "Procédé Continu",
        "size": (80, 110),
        "pos": (195, 65),
        "scale": 70,
        "costumes": [
            ("Arret", make_agitator_svg(0)),
            ("Rotation_1", make_agitator_svg(1)),
            ("Rotation_2", make_agitator_svg(2)),
        ],
    },
    {
        "name": "Tuyau_Droit",
        "category": "Procédé Continu",
        "size": (140, 26),
        "pos": (-165, -20),
        "scale": 75,
        "costumes": [
            ("Vide", make_pipe_straight_svg(0)),
            ("Flux_1", make_pipe_straight_svg(1)),
            ("Flux_2", make_pipe_straight_svg(2)),
        ],
    },
    {
        "name": "Tuyau_Coude",
        "category": "Procédé Continu",
        "size": (76, 76),
        "pos": (-65, -20),
        "scale": 75,
        "costumes": [
            ("Vide", make_pipe_elbow_svg(0)),
            ("Flux_1", make_pipe_elbow_svg(1)),
            ("Flux_2", make_pipe_elbow_svg(2)),
        ],
    },
    {
        "name": "Convoyeur_FT",
        "category": "Mécatronique 30 402",
        "size": (180, 56),
        "pos": (50, -15),
        "scale": 70,
        "costumes": [
            ("Arret", make_conveyor_svg(0)),
            ("Avance_1", make_conveyor_svg(1)),
            ("Avance_2", make_conveyor_svg(2)),
        ],
    },
    {
        "name": "Barriere_Parking",
        "category": "Mécatronique 30 402",
        "size": (160, 104),
        "pos": (175, -10),
        "scale": 62,
        "costumes": [
            ("Fermee", make_barrier_svg(0)),
            ("Mi_Ouverte", make_barrier_svg(-40)),
            ("Ouverte", make_barrier_svg(-80)),
        ],
    },
    {
        "name": "Ascenseur_FT",
        "category": "Mécatronique 30 402",
        "size": (96, 164),
        "pos": (-195, -110),
        "scale": 58,
        "costumes": [
            ("RDC", make_elevator_svg(0)),
            ("Milieu", make_elevator_svg(50)),
            ("Etage_1", make_elevator_svg(100)),
        ],
    },
    {
        "name": "Verin_Lineaire",
        "category": "Mécatronique 30 402",
        "size": (150, 52),
        "pos": (-105, -105),
        "scale": 65,
        "costumes": [
            ("Rentre", make_cylinder_svg(False)),
            ("Sorti", make_cylinder_svg(True)),
        ],
    },
    {
        "name": "Capteur_TOR",
        "category": "Mécatronique 30 402",
        "size": (76, 48),
        "pos": (-10, -105),
        "scale": 80,
        "costumes": [
            ("OFF", make_sensor_svg(False)),
            ("ON", make_sensor_svg(True)),
        ],
    },
    {
        "name": "Moteur_FT_M1_M4",
        "category": "Mécatronique 30 402",
        "size": (104, 62),
        "pos": (75, -105),
        "scale": 75,
        "costumes": [
            ("Arret", make_motor_svg("ARRET", "#64748b", 0)),
            ("Droite_1", make_motor_svg("DROITE", "#10b981", 0)),
            ("Droite_2", make_motor_svg("DROITE", "#10b981", 45)),
            ("Gauche_1", make_motor_svg("GAUCHE", "#38bdf8", 22)),
        ],
    },
    {
        "name": "Voyant_Alarme",
        "category": "Instrumentation SCADA",
        "size": (76, 86),
        "pos": (150, -105),
        "scale": 65,
        "costumes": [
            ("Eteint", make_lamp_svg("#334155", "OFF")),
            ("Vert_OK", make_lamp_svg("#10b981", "OK")),
            ("Jaune_Warn", make_lamp_svg("#f59e0b", "WARN")),
            ("Rouge_Alarme", make_lamp_svg("#ef4444", "ALARME")),
        ],
    },
    {
        "name": "Bouton_Urgence_ESTOP",
        "category": "Instrumentation SCADA",
        "size": (84, 84),
        "pos": (208, -105),
        "scale": 60,
        "costumes": [
            ("Relache", make_estop_svg(False)),
            ("Enfonce", make_estop_svg(True)),
        ],
    },
    {
        "name": "Jauge_Analogique",
        "category": "Instrumentation SCADA",
        "size": (124, 96),
        "pos": (0, -152),
        "scale": 60,
        "costumes": [
            ("0_pct", make_gauge_svg(0)),
            ("25_pct", make_gauge_svg(25)),
            ("50_pct", make_gauge_svg(50)),
            ("75_pct", make_gauge_svg(75)),
            ("100_Alarme", make_gauge_svg(95)),
        ],
    },
]


def md5_hex(data: bytes) -> str:
    return hashlib.md5(data).hexdigest()


def build_costume_entry(name: str, svg_text: str, w: int, h: int) -> Tuple[Dict, str, bytes]:
    raw = svg_text.encode("utf-8")
    digest = md5_hex(raw)
    fname = f"{digest}.svg"
    entry = {
        "name": name,
        "bitmapResolution": 1,
        "dataFormat": "svg",
        "assetId": digest,
        "md5ext": fname,
        "rotationCenterX": w / 2,
        "rotationCenterY": h / 2,
    }
    return entry, fname, raw


def build_all() -> None:
    SVG_DIR.mkdir(parents=True, exist_ok=True)
    SPRITES_DIR.mkdir(parents=True, exist_ok=True)

    # Backdrop de la scène pour le .sb3 complet
    stage_svg = make_stage_backdrop_svg()
    stage_entry, stage_fname, stage_raw = build_costume_entry("Grille_ISA101", stage_svg, 480, 360)

    sb3_assets: Dict[str, bytes] = {stage_fname: stage_raw}
    sb3_targets: List[Dict] = [
        {
            "isStage": True,
            "name": "Stage",
            "variables": {},
            "lists": {},
            "broadcasts": {},
            "blocks": {},
            "comments": {},
            "currentCostume": 0,
            "costumes": [stage_entry],
            "sounds": [],
            "volume": 100,
            "layerOrder": 0,
            "tempo": 60,
            "videoTransparency": 50,
            "videoState": "on",
            "textToSpeechLanguage": None,
        }
    ]

    total_svgs = 0
    for idx, obj in enumerate(OBJECTS, start=1):
        w, h = obj["size"]
        obj_svg_dir = SVG_DIR / obj["name"]
        obj_svg_dir.mkdir(parents=True, exist_ok=True)

        costumes_meta = []
        sprite_assets: Dict[str, bytes] = {}

        for cname, svg_txt in obj["costumes"]:
            # 1) Fichier SVG individuel
            (obj_svg_dir / f"{cname}.svg").write_text(svg_txt, encoding="utf-8")
            total_svgs += 1

            # 2) Entrée Scratch 3
            cmeta, fname, raw = build_costume_entry(cname, svg_txt, w, h)
            costumes_meta.append(cmeta)
            sprite_assets[fname] = raw
            sb3_assets[fname] = raw

        x, y = obj["pos"]
        sprite_json = {
            "isStage": False,
            "name": obj["name"],
            "variables": {},
            "lists": {},
            "broadcasts": {},
            "blocks": {},
            "comments": {},
            "currentCostume": 0,
            "costumes": costumes_meta,
            "sounds": [],
            "volume": 100,
            "layerOrder": idx,
            "visible": True,
            "x": x,
            "y": y,
            "size": obj["scale"],
            "direction": 90,
            "draggable": True,
            "rotationStyle": "all around",
        }

        # Écriture du .sprite3 autonome
        sprite_zip_path = SPRITES_DIR / f"{obj['name']}.sprite3"
        with zipfile.ZipFile(sprite_zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            zf.writestr("sprite.json", json.dumps(sprite_json, ensure_ascii=False, indent=2))
            for fname, raw in sprite_assets.items():
                zf.writestr(fname, raw)

        sb3_targets.append(sprite_json)

    # Écriture du projet boîte à outils .sb3
    project_json = {
        "targets": sb3_targets,
        "monitors": [],
        "extensions": [],
        "meta": {
            "semver": "3.0.0",
            "vm": "0.2.0",
            "agent": "ft30402-scratch-library-builder",
            "platform": {"name": "TurboWarp", "url": "https://turbowarp.org/"},
        },
    }
    with zipfile.ZipFile(SB3_PATH, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("project.json", json.dumps(project_json, ensure_ascii=False, indent=2))
        for fname, raw in sb3_assets.items():
            zf.writestr(fname, raw)

    print(f"✅ Bibliothèque Scratch générée : {len(OBJECTS)} sprites (.sprite3), {total_svgs} costumes SVG, et {SB3_PATH.name}")


if __name__ == "__main__":
    build_all()
