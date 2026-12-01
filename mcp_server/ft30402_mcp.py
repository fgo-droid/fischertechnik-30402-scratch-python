"""
Serveur MCP (Model Context Protocol) — fischertechnik 30 402 & SCADA Industrie 5.0
==================================================================================
Connecte un agent IA (Antigravity, Claude Desktop, Cursor, VS Code...) à :
  1. L'exploitation temps réel via le Serveur SCADA Python (http://127.0.0.1:8402) :
     - Resources : état live, alarmes ISA-18.2, historique 60 s, catalogue de câblage
     - Tools     : diagnostic intelligent, pilotage moteur borné en sécurité (Interlocks/E-Stop),
                   recettes, GEMMA, acquittement alarmes, injecteur de pannes, tests HIL
  2. L'ingénierie automate CEI 61131-3 (via Node.js sur les moteurs du dépôt) :
     - Compilation & simulation Structured Text (codesys_studio/st_engine.js)
     - Validation, simulation & conversion ST d'un graphe FBD (fbd_studio/fbd_engine.js)

Lancement :
  python -m mcp_server.ft30402_mcp                                  # Transport stdio (standard)
  python -m mcp_server.ft30402_mcp --transport streamable-http      # HTTP sur :8403
  python -m mcp_server.ft30402_mcp --scada-url http://127.0.0.1:8402
"""

from __future__ import annotations

import argparse
import asyncio
import json
import math
import os
import subprocess
import time
from pathlib import Path
from typing import Any, Dict, List, Optional

import httpx
from mcp.server.fastmcp import FastMCP


MCP_DIR = Path(__file__).resolve().parent
ROOT_DIR = MCP_DIR.parent
PLC_EVAL_SCRIPT = MCP_DIR / "plc_eval.mjs"
CATALOGUE_MD = ROOT_DIR / "docs" / "CATALOGUE_PROJETS_30402.md"

SCADA_BASE_URL = os.environ.get("FT30402_SCADA_URL", "http://127.0.0.1:8402").rstrip("/")

DIRECTION_MAP = {
    "stop": 0,
    "arret": 0,
    "gauche": 1,
    "left": 1,
    "droite": 2,
    "right": 2,
    "marche": 2,
    "on": 2,
    "frein": 3,
    "brake": 3,
}


def set_scada_url(url: str) -> None:
    global SCADA_BASE_URL
    SCADA_BASE_URL = url.rstrip("/")


async def _scada_get(path: str, timeout: float = 4.0) -> Dict[str, Any]:
    url = f"{SCADA_BASE_URL}{path}"
    try:
        async with httpx.AsyncClient(timeout=timeout, trust_env=False) as client:
            resp = await client.get(url)
            resp.raise_for_status()
            return resp.json()
    except Exception as exc:
        raise RuntimeError(
            f"Serveur SCADA injoignable sur {url} ({exc}). "
            "Lancez d'abord 'python lancer_scada.py' ou 'python -m scada_server.server'."
        ) from exc


async def _scada_post(path: str, payload: Optional[Dict[str, Any]] = None, timeout: float = 4.0) -> Dict[str, Any]:
    url = f"{SCADA_BASE_URL}{path}"
    try:
        async with httpx.AsyncClient(timeout=timeout, trust_env=False) as client:
            resp = await client.post(url, json=payload or {})
            resp.raise_for_status()
            return resp.json()
    except Exception as exc:
        raise RuntimeError(
            f"Serveur SCADA injoignable sur {url} ({exc}). "
            "Lancez d'abord 'python lancer_scada.py' ou 'python -m scada_server.server'."
        ) from exc


def _run_node_eval(payload: Dict[str, Any]) -> Dict[str, Any]:
    """Exécute plc_eval.mjs dans un sous-processus Node.js isolé."""
    proc = subprocess.run(
        ["node", str(PLC_EVAL_SCRIPT)],
        input=json.dumps(payload),
        text=True,
        capture_output=True,
        timeout=15,
        cwd=str(ROOT_DIR),
        encoding="utf-8",
    )
    stdout = (proc.stdout or "").strip()
    if not stdout:
        return {"ok": False, "error": proc.stderr.strip() or f"Node.js exit code {proc.returncode}"}
    try:
        return json.loads(stdout)
    except json.JSONDecodeError as exc:
        return {"ok": False, "error": f"Sortie JSON invalide de Node.js : {exc}", "raw": stdout[:400]}


def _compute_stats(values: List[float]) -> Dict[str, float]:
    if not values:
        return {"count": 0, "min": 0.0, "max": 0.0, "avg": 0.0, "std": 0.0}
    n = len(values)
    mean = sum(values) / n
    var = sum((x - mean) ** 2 for x in values) / n
    return {
        "count": n,
        "min": round(min(values), 1),
        "max": round(max(values), 1),
        "avg": round(mean, 1),
        "std": round(math.sqrt(var), 2),
    }


def build_mcp_server(host: str = "127.0.0.1", port: int = 8403) -> FastMCP:
    mcp = FastMCP(
        name="ft30402-scada-mcp",
        instructions=(
            "Serveur MCP industriel et pédagogique pour l'interface fischertechnik Intelligent Interface 30 402, "
            "son serveur SCADA (ISA-101 / ISA-18.2 / GEMMA / Modbus TCP) et ses moteurs CEI 61131-3 (ST, FBD et Ladder RSLogix 500). "
            "Respectez toujours les règles de sécurité : vérifiez l'état et les alarmes avant d'actionner un moteur, "
            "utilisez pulse_motor_safe (durée bornée <= 5000 ms), et validez systématiquement tout code ST/FBD/Ladder généré "
            "via compile_and_simulate_st, validate_and_convert_fbd ou validate_and_simulate_ladder."
        ),
        host=host,
        port=port,
    )

    # =========================================================================
    # 1. RESSOURCES MCP (Contexte structuré en lecture seule)
    # =========================================================================
    @mcp.resource("ft30402://state")
    async def resource_state() -> str:
        """Snapshot JSON temps réel du serveur SCADA et du boîtier 30 402."""
        data = await _scada_get("/api/state")
        return json.dumps(data, indent=2, ensure_ascii=False)

    @mcp.resource("ft30402://alarms")
    async def resource_alarms() -> str:
        """Alarmes actives ISA-18.2, historique récent, Pareto des pannes et règles."""
        data = await _scada_get("/api/alarms?limit=50")
        return json.dumps(data, indent=2, ensure_ascii=False)

    @mcp.resource("ft30402://history/60")
    async def resource_history_60() -> str:
        """Dernières 60 secondes d'échantillons de l'historien SQLite."""
        data = await _scada_get("/api/history?seconds=60&max_points=120")
        return json.dumps(data, indent=2, ensure_ascii=False)

    @mcp.resource("ft30402://wiring")
    async def resource_wiring() -> str:
        """Catalogue des câblages E/S et astuces d'ingénierie du fischertechnik 30 402."""
        if CATALOGUE_MD.exists():
            return CATALOGUE_MD.read_text(encoding="utf-8")
        return "Bornier 30 402 : M1..M4 (4 sorties bidirectionnelles 9V), E1..E8 (8 entrées digitales), EX/EY (analog 0..1000)."

    # =========================================================================
    # 2. OUTILS MCP — EXPLOITATION & DIAGNOSTIC TEMPS RÉEL
    # =========================================================================
    @mcp.tool()
    async def get_plc_state() -> Dict[str, Any]:
        """Lit l'état temps réel complet de l'automate 30 402 / SCADA (E/S, GEMMA, alarmes, tags, KPI, clients)."""
        st = await _scada_get("/api/state")
        return {
            "mode": st.get("mode"),
            "hw_port": st.get("hw_port"),
            "sim_model": st.get("sim_model"),
            "gemma": st.get("gemma"),
            "estop": st.get("estop"),
            "inputs": st.get("inputs"),
            "analog": st.get("analog"),
            "motors": st.get("motors"),
            "has_forces": st.get("has_forces"),
            "interlock_trips": st.get("interlock_trips"),
            "tags": st.get("tags"),
            "clients": st.get("clients"),
            "alarms_active": st.get("alarms_active"),
            "kpi": st.get("kpi"),
            "modbus": st.get("modbus"),
        }

    @mcp.tool()
    async def diagnose_system(window_seconds: int = 60) -> Dict[str, Any]:
        """
        Réalise un diagnostic industriel complet sur les dernières `window_seconds` secondes :
        analyse les alarmes ISA-18.2, les forçages actifs, les interlocks, le bruit ou la rupture fil
        sur EX/EY (écart-type, saturation, zéro constant) et propose des causes probables.
        """
        win = max(10, min(3600, int(window_seconds)))
        st = await _scada_get("/api/state")
        alarms = await _scada_get("/api/alarms?limit=50")
        hist = await _scada_get(f"/api/history?seconds={win}&max_points=300")
        samples = hist.get("samples", [])

        ex_vals = [float(s["ex"]) for s in samples]
        ey_vals = [float(s["ey"]) for s in samples]
        ex_stats = _compute_stats(ex_vals)
        ey_stats = _compute_stats(ey_vals)

        findings: List[str] = []
        severity = "HEALTHY"

        if st.get("estop"):
            severity = "CRITICAL"
            findings.append("Arrêt d'Urgence (GEMMA D1) enclenché : toutes les sorties moteurs M1..M4 sont coupées.")

        active_alarms = alarms.get("active", [])
        if active_alarms:
            if any(a["severity"] == "CRITICAL" for a in active_alarms):
                severity = "CRITICAL"
            elif severity != "CRITICAL":
                severity = "DEGRADED"
            for a in active_alarms:
                findings.append(f"Alarme [{a['severity']} / {a['state']}] {a['name']} : {a['message']}")

        if st.get("interlock_trips"):
            if severity == "HEALTHY":
                severity = "WARNING"
            findings.append("Verrouillages de sécurité déclenchés : " + ", ".join(st["interlock_trips"]))

        if st.get("has_forces"):
            if severity == "HEALTHY":
                severity = "WARNING"
            findings.append("Forçages E/S ou défauts injectés actifs en mode maintenance.")

        # Détection d'anomalies signal sur EX
        if ex_stats["count"] >= 5:
            if ex_stats["max"] == 0 and ex_stats["min"] == 0:
                severity = "DEGRADED" if severity == "HEALTHY" else severity
                findings.append("Anomalie EX : signal bloqué à 0 (rupture de fil capteur probable).")
            elif ex_stats["std"] > 28.0:
                if severity == "HEALTHY":
                    severity = "WARNING"
                findings.append(
                    f"Bruit anormal détecté sur EX (écart-type={ex_stats['std']}). "
                    "Vérifier le câblage ou activer un filtre moyenne glissante (MOV_AVG)."
                )
            elif ex_stats["max"] >= 995:
                findings.append("Saturation haute sur EX (>= 995).")

        if not findings:
            findings.append("Aucune anomalie détectée : signaux stables, aucune alarme active et aucun forçage.")

        return {
            "status": severity,
            "mode": st.get("mode"),
            "gemma": st.get("gemma"),
            "connected_plcs": [c["name"] for c in st.get("clients", []) if c.get("role") == "plc"],
            "window_seconds": win,
            "ex_stats": ex_stats,
            "ey_stats": ey_stats,
            "active_alarms_count": len(active_alarms),
            "top_pareto": alarms.get("pareto", [])[:5],
            "findings": findings,
        }

    # =========================================================================
    # 3. OUTILS MCP — PILOTAGE ENCADRÉ PAR SÉCURITÉ (SAFETY-GATED)
    # =========================================================================
    @mcp.tool()
    async def pulse_motor_safe(motor: int, direction: str = "droite", duration_ms: int = 800) -> Dict[str, Any]:
        """
        Actionne un moteur M1..M4 pendant une durée STRICTEMENT BORNÉE (100 à 5000 ms) puis le coupe
        automatiquement. Refusé si l'Arrêt d'Urgence (D1) est actif ou si un Interlock matériel bloque le mouvement.

        Args:
            motor: Numéro de sortie (1 à 4 pour M1..M4).
            direction: 'droite' (ou 'marche'), 'gauche', 'frein', ou 'stop'.
            duration_ms: Durée de l'impulsion en ms (bornée entre 100 et 5000 ms).
        """
        if motor not in (1, 2, 3, 4):
            return {"ok": False, "error": "Le paramètre motor doit être compris entre 1 et 4 (M1..M4)."}

        state_code = DIRECTION_MAP.get(direction.strip().lower())
        if state_code is None:
            return {"ok": False, "error": f"Direction inconnue '{direction}'. Utilisez : droite, gauche, frein, stop."}

        safe_duration = max(100, min(5000, int(duration_ms)))

        # Vérification préalable de sécurité (E-Stop / GEMMA D1)
        pre = await _scada_get("/api/state")
        if pre.get("estop") or pre.get("gemma") == "D1":
            return {
                "ok": False,
                "blocked_by_safety": True,
                "reason": "Commande refusée : Arrêt d'Urgence SCADA (D1) actif.",
            }

        start_res = await _scada_post("/api/motor", {"motor": motor, "state": state_code})
        if state_code != 0 and start_res.get("effective", 0) == 0:
            return {
                "ok": False,
                "blocked_by_safety": True,
                "reason": "Commande bloquée par les sécurités matérielles (Interlocks ou E-Stop).",
                "interlock_trips": start_res.get("interlock_trips", []),
            }

        try:
            if state_code != 0:
                await asyncio.sleep(safe_duration / 1000.0)
        finally:
            await _scada_post("/api/motor", {"motor": motor, "state": 0})

        post = await _scada_get("/api/state")
        return {
            "ok": True,
            "motor": f"M{motor}",
            "direction": direction,
            "duration_ms": safe_duration,
            "analog_before": pre.get("analog"),
            "analog_after": post.get("analog"),
            "inputs_after": post.get("inputs"),
        }

    @mcp.tool()
    async def emergency_stop(active: bool = True) -> Dict[str, Any]:
        """Enclenche (active=True) ou réarme (active=False) l'Arrêt d'Urgence global (GEMMA D1)."""
        return await _scada_post("/api/estop", {"active": bool(active)})

    @mcp.tool()
    async def set_gemma_mode(mode: str) -> Dict[str, Any]:
        """Change le mode de marche GEMMA : 'A1' (Arrêt initial), 'A6' (Init PO), 'F1' (Auto), 'F4' (Pas-à-pas), 'D1' (Urgence)."""
        m = mode.strip().upper()
        if m not in ("A1", "A6", "F1", "F4", "D1"):
            return {"ok": False, "error": "Mode GEMMA invalide. Valeurs autorisées : A1, A6, F1, F4, D1."}
        return await _scada_post("/api/gemma", {"mode": m})

    @mcp.tool()
    async def set_tag_value(key: str, value: Any) -> Dict[str, Any]:
        """Écrit un tag / consigne dans le Tag Broker SCADA (propagé aux studios CODESYS / FBD / GRAFCET / Ladder)."""
        return await _scada_post("/api/tags", {"key": key, "value": value})

    @mcp.tool()
    async def list_recipes() -> Dict[str, Any]:
        """Liste toutes les recettes de consignes enregistrées dans le serveur SCADA."""
        return await _scada_get("/api/recipes")

    @mcp.tool()
    async def apply_recipe(recipe_id: str) -> Dict[str, Any]:
        """Applique une recette par son identifiant (ex: 'cuve_standard', 'cuve_eco', 'barriere_rapide')."""
        return await _scada_post("/api/recipes/apply", {"id": recipe_id})

    @mcp.tool()
    async def acknowledge_alarms(rule_id: Optional[str] = None) -> Dict[str, Any]:
        """Acquitte une alarme ISA-18.2 spécifique (rule_id) ou toutes les alarmes actives si rule_id est omis."""
        if rule_id:
            return await _scada_post("/api/alarms/ack", {"rule_id": rule_id, "operator": "Agent IA (MCP)"})
        return await _scada_post("/api/alarms/ack", {"all": True, "operator": "Agent IA (MCP)"})

    @mcp.tool()
    async def inject_fault(kind: str, target: str = "", value: Any = None) -> Dict[str, Any]:
        """
        Outil formateur / chasse aux pannes : force une E/S ou injecte un défaut capteur.
        - kind='input' : force E1..E8 à True/False/None
        - kind='analog': force EX/EY à 0..1000 ou None
        - kind='fault' : modifie un défaut ('EX_noise', 'EX_drift', 'EX_wire_break', 'EY_wire_break', 'motor_jam')
        - kind='clear_all' : supprime tous les forçages et défauts injectés.
        """
        if kind == "fault":
            return await _scada_post("/api/faults", {target: value})
        return await _scada_post("/api/force", {"kind": kind, "target": target, "value": value})

    # =========================================================================
    # 4. OUTIL MCP — TESTS AUTOMATISÉS HIL (HARDWARE-IN-THE-LOOP)
    # =========================================================================
    @mcp.tool()
    async def run_hil_test(scenario: str = "estop_safety") -> Dict[str, Any]:
        """
        Exécute un scénario de test automatisé HIL (Hardware-in-the-Loop) contre le serveur SCADA actif.
        Scénarios disponibles :
          - 'estop_safety'    : vérifie que l'E-Stop coupe M1, bascule GEMMA en D1 et lève ALM_ESTOP.
          - 'interlock_e2'    : vérifie que l'interlock E2 bloque M1 Droite même sous ordre moteur.
          - 'alarm_ex_high'   : injecte EX=920 et vérifie le déclenchement de ALM_EX_HIGH puis nettoie.
        """
        sc = scenario.strip().lower()
        steps_log: List[Dict[str, Any]] = []
        passed = True

        if sc == "estop_safety":
            try:
                await _scada_post("/api/estop", {"active": False})
                await _scada_post("/api/motor", {"motor": 1, "state": 2})
                await _scada_post("/api/estop", {"active": True})
                await asyncio.sleep(0.12)
                st = await _scada_get("/api/state")
                m1_stopped = st["motors"][0] == 0
                is_d1 = st["gemma"] == "D1"
                has_alm = any(a["rule_id"] == "ALM_ESTOP" for a in st.get("alarms_active", []))
                steps_log.append({"check": "M1 coupé sous E-Stop", "ok": m1_stopped})
                steps_log.append({"check": "GEMMA basculé en D1", "ok": is_d1})
                steps_log.append({"check": "Alarme ALM_ESTOP active", "ok": has_alm})
                passed = m1_stopped and is_d1 and has_alm
            finally:
                await _scada_post("/api/estop", {"active": False})
                await _scada_post("/api/alarms/ack", {"rule_id": "ALM_ESTOP", "operator": "HIL Test"})
                await _scada_post("/api/gemma", {"mode": "F1"})

        elif sc == "interlock_e2":
            prev_ilk = (await _scada_get("/api/state")).get("interlocks", {})
            try:
                await _scada_post("/api/estop", {"active": False})
                await _scada_post("/api/interlocks", {"block_m1_right_on_e2": True})
                await _scada_post("/api/force", {"kind": "input", "target": "E2", "value": True})
                res = await _scada_post("/api/motor", {"motor": 1, "state": 2})
                blocked = res.get("effective") == 0
                steps_log.append({"check": "M1 Droite bloqué quand E2=1", "ok": blocked, "trips": res.get("interlock_trips")})
                passed = blocked
            finally:
                await _scada_post("/api/motor", {"motor": 1, "state": 0})
                await _scada_post("/api/force", {"kind": "input", "target": "E2", "value": None})
                await _scada_post("/api/interlocks", {"block_m1_right_on_e2": prev_ilk.get("block_m1_right_on_e2", False)})

        elif sc == "alarm_ex_high":
            try:
                await _scada_post("/api/force", {"kind": "analog", "target": "EX", "value": 920})
                await asyncio.sleep(1.0)  # Délai anti-battement 800 ms
                st = await _scada_get("/api/state")
                has_alm = any(a["rule_id"] == "ALM_EX_HIGH" for a in st.get("alarms_active", []))
                steps_log.append({"check": "Alarme ALM_EX_HIGH déclenchée pour EX=920", "ok": has_alm})
                passed = has_alm
            finally:
                await _scada_post("/api/force", {"kind": "analog", "target": "EX", "value": None})
                await _scada_post("/api/alarms/ack", {"rule_id": "ALM_EX_HIGH", "operator": "HIL Test"})
                await _scada_post("/api/alarms/ack", {"rule_id": "ALM_FORCED_IO", "operator": "HIL Test"})
        else:
            return {
                "ok": False,
                "error": f"Scénario HIL inconnu '{scenario}'. Disponibles : estop_safety, interlock_e2, alarm_ex_high.",
            }

        return {
            "ok": True,
            "scenario": sc,
            "verdict": "PASS" if passed else "FAIL",
            "checks": steps_log,
            "timestamp": time.time(),
        }

    # =========================================================================
    # 5. OUTILS MCP — INGÉNIERIE AUTOMATE CEI 61131-3 (ST & FBD)
    # =========================================================================
    @mcp.tool()
    def compile_and_simulate_st(
        declaration: str,
        body: str,
        test_cycles: int = 10,
        inputs: Optional[Dict[str, bool]] = None,
        analog: Optional[Dict[str, int]] = None,
    ) -> Dict[str, Any]:
        """
        Compile un programme Structured Text (IEC 61131-3) avec le moteur CODESYS du dépôt
        (codesys_studio/st_engine.js) et simule `test_cycles` cycles de 50 ms.
        Retourne les erreurs exactes avec numéro de ligne en cas d'échec, ou l'état final IO + variables.
        """
        return _run_node_eval(
            {
                "action": "compile_st",
                "declaration": declaration,
                "body": body,
                "test_cycles": test_cycles,
                "inputs": inputs or {},
                "analog": analog or {},
            }
        )

    @mcp.tool()
    def validate_and_convert_fbd(
        graph: Dict[str, Any],
        test_cycles: int = 10,
        inputs: Optional[Dict[str, bool]] = None,
        analog: Optional[Dict[str, int]] = None,
        tags: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        """
        Valide un schéma FBD ({blocks: [...], wires: [...]}), simule `test_cycles` cycles dans
        fbd_studio/fbd_engine.js, génère le code Structured Text IEC 61131-3 équivalent et vérifie
        sa compilation dans CODESYS st_engine.js.
        """
        return _run_node_eval(
            {
                "action": "validate_fbd",
                "graph": graph,
                "test_cycles": test_cycles,
                "inputs": inputs or {},
                "analog": analog or {"EX": 500, "EY": 500},
                "tags": tags or {},
            }
        )

    @mcp.tool()
    def validate_and_simulate_ladder(
        preset: Optional[str] = None,
        rungs: Optional[List[Dict[str, Any]]] = None,
        test_cycles: int = 10,
        dt_ms: int = 50,
        inputs: Optional[Dict[str, bool]] = None,
        analog: Optional[Dict[str, int]] = None,
        tags: Optional[Dict[str, Any]] = None,
        steps: Optional[List[Dict[str, Any]]] = None,
    ) -> Dict[str, Any]:
        """
        Valide et simule un programme Ladder RSLogix 500 (preset nommé ou tableau `rungs` avec branches BST/NXB/BND,
        XIC/XIO/ONS/OSR/OSF, OTE/OTL/OTU, TON/TOF/RTO, CTU/CTD/RES, EQU..LEQ/LIM, MOV/CLR) dans le moteur exact de
        ladder_studio_30402.html. Supporte soit un état unique (`inputs`/`analog`/`test_cycles`), soit un scénario
        multi-étapes `steps=[{inputs, analog, tags, cycles, dt_ms}, ...]`.
        """
        return _run_node_eval(
            {
                "action": "validate_ladder",
                "preset": preset,
                "rungs": rungs,
                "test_cycles": test_cycles,
                "dt_ms": dt_ms,
                "inputs": inputs or {},
                "analog": analog or {},
                "tags": tags or {},
                "steps": steps,
            }
        )

    @mcp.tool()
    def list_studio_presets() -> Dict[str, Any]:
        """Liste les presets et catalogues d'instructions disponibles dans les Studios FBD et Ladder RSLogix 500."""
        return _run_node_eval({"action": "list_presets"})

    # =========================================================================
    # 6. PROMPTS MCP (Workflows guidés pour les clients IA)
    # =========================================================================
    @mcp.prompt()
    def diagnostiquer_installation() -> str:
        """Workflow de diagnostic industriel complet sur le fischertechnik 30 402."""
        return (
            "Tu es un ingénieur automaticien senior. Utilise dans cet ordre :\n"
            "1. `diagnose_system(window_seconds=60)` pour analyser les tendances EX/EY, les alarmes ISA-18.2 et les forçages.\n"
            "2. `get_plc_state()` pour inspecter le mode GEMMA, les studios connectés et les tags live.\n"
            "Synthétise ensuite l'état de l'installation en français clair : gravité, cause racine probable et actions correctives."
        )

    @mcp.prompt()
    def creer_exercice_panne_coderdojo() -> str:
        """Crée un défi pédagogique de chasse aux pannes pour un atelier CoderDojo."""
        return (
            "Tu es un animateur CoderDojo. Prépare un exercice de chasse aux pannes sur la maquette 30 402 :\n"
            "1. Vérifie l'état actuel avec `get_plc_state()`.\n"
            "2. Injecte UNE panne réaliste et subtile avec `inject_fault` (par exemple un bruit sur EX ou un fin de course bloqué).\n"
            "3. NE révèle PAS la panne à l'élève : donne-lui seulement les symptômes opérateur et guide-le vers les bons outils du SCADA "
            "(oscilloscope, chronogramme, alarmes ISA-18.2) pour la trouver lui-même !"
        )

    @mcp.prompt()
    def generer_programme_st(objectif: str) -> str:
        """Génère un programme Structured Text vérifié par le compilateur CODESYS du dépôt."""
        return (
            f"Écris un programme Structured Text (IEC 61131-3) pour fischertechnik 30 402 répondant à : {objectif}.\n"
            "Rappels matériel : entrées IO.E1..IO.E8 (BOOL), IO.EX/IO.EY (INT 0..1000), sorties IO.M1..IO.M4 (M_STOP, M_DROITE, M_GAUCHE, M_MARCHE, M_FREIN).\n"
            "OBLIGATOIRE : valide ton code avec `compile_and_simulate_st` avant de le présenter à l'utilisateur."
        )

    return mcp


def main() -> None:
    parser = argparse.ArgumentParser(description="Serveur MCP pour fischertechnik 30 402 & SCADA")
    parser.add_argument(
        "--transport",
        default="stdio",
        choices=["stdio", "sse", "streamable-http"],
        help="Transport MCP (défaut: stdio pour Antigravity/Claude/Cursor)",
    )
    parser.add_argument("--scada-url", default=SCADA_BASE_URL, help="URL du serveur SCADA (défaut: http://127.0.0.1:8402)")
    parser.add_argument("--host", default="127.0.0.1", help="Hôte HTTP si transport != stdio")
    parser.add_argument("--port", type=int, default=8403, help="Port HTTP si transport != stdio (défaut: 8403)")
    args = parser.parse_args()

    set_scada_url(args.scada_url)
    server = build_mcp_server(host=args.host, port=args.port)
    server.run(transport=args.transport)


if __name__ == "__main__":
    main()
