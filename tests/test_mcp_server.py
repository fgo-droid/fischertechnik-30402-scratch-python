"""
Tests bout-en-bout du Serveur MCP fischertechnik 30 402 :
  - Vérifie l'enregistrement des Tools, Resources et Prompts FastMCP
  - Démarre un serveur SCADA réel sur un port local éphémère (18402)
  - Teste get_plc_state, diagnose_system (avec détection de bruit EX), recettes
  - Teste pulse_motor_safe (nominal + bloqué sous E-Stop)
  - Teste les scénarios HIL (estop_safety, interlock_e2)
  - Teste les outils d'ingénierie CEI 61131-3 (compile_and_simulate_st, validate_and_convert_fbd)
"""

import asyncio
import json
import tempfile
import threading
import time
from pathlib import Path

import uvicorn

from mcp_server.ft30402_mcp import build_mcp_server, set_scada_url
from scada_server.server import create_app


def _extract_json(call_result):
    """Extrait le dict JSON renvoyé par FastMCP.call_tool (compatible tuple ou liste de Content)."""
    items = call_result[0] if isinstance(call_result, tuple) else call_result
    text = items[0].text if items else "{}"
    return json.loads(text)


async def run_all_tests():
    with tempfile.TemporaryDirectory() as tmp:
        db = Path(tmp) / "mcp_test_hist.db"
        app = create_app(db_path=db, sim_model="tank", enable_modbus=False)
        config = uvicorn.Config(app, host="127.0.0.1", port=18402, log_level="error")
        server = uvicorn.Server(config)
        t = threading.Thread(target=server.run, daemon=True)
        t.start()

        # Attendre le démarrage effectif du serveur SCADA local
        for _ in range(40):
            if server.started:
                break
            await asyncio.sleep(0.05)
        assert server.started, "Le serveur SCADA de test n'a pas démarré"

        try:
            set_scada_url("http://127.0.0.1:18402")
            mcp = build_mcp_server()

            # 1. Vérifier le catalogue MCP (Tools, Resources, Prompts)
            tools = await mcp.list_tools()
            tool_names = {tl.name for tl in tools}
            expected_tools = {
                "get_plc_state",
                "diagnose_system",
                "pulse_motor_safe",
                "emergency_stop",
                "set_gemma_mode",
                "set_tag_value",
                "list_recipes",
                "apply_recipe",
                "acknowledge_alarms",
                "inject_fault",
                "run_hil_test",
                "compile_and_simulate_st",
                "validate_and_convert_fbd",
                "validate_and_simulate_ladder",
                "list_studio_presets",
            }
            assert expected_tools.issubset(tool_names), f"Outils manquants: {expected_tools - tool_names}"

            resources = await mcp.list_resources()
            res_uris = {str(r.uri) for r in resources}
            assert "ft30402://state" in res_uris and "ft30402://wiring" in res_uris

            prompts = await mcp.list_prompts()
            assert len(prompts) >= 3
            print(f"✅ Test 1 — Catalogue MCP OK ({len(tools)} tools, {len(resources)} resources, {len(prompts)} prompts)")

            # 2. Lecture d'état + Ressources MCP
            st = _extract_json(await mcp.call_tool("get_plc_state", {}))
            assert st["mode"] == "SIMULATOR" and st["sim_model"] == "tank"

            res_wiring = await mcp.read_resource("ft30402://wiring")
            wiring_txt = res_wiring[0].content if isinstance(res_wiring, list) else str(res_wiring)
            assert "30 402" in wiring_txt
            print("✅ Test 2 — get_plc_state & Resource ft30402://wiring OK")

            # 3. Pilotage moteur borné en sécurité : nominal puis bloqué sous E-Stop
            pulse_ok = _extract_json(await mcp.call_tool("pulse_motor_safe", {"motor": 1, "direction": "droite", "duration_ms": 250}))
            assert pulse_ok["ok"] is True
            assert pulse_ok["analog_after"]["EX"] > pulse_ok["analog_before"]["EX"], "La pompe M1 doit monter le niveau EX"

            await mcp.call_tool("emergency_stop", {"active": True})
            pulse_blocked = _extract_json(await mcp.call_tool("pulse_motor_safe", {"motor": 1, "direction": "droite", "duration_ms": 200}))
            assert pulse_blocked["ok"] is False and pulse_blocked.get("blocked_by_safety") is True
            await mcp.call_tool("emergency_stop", {"active": False})
            await mcp.call_tool("acknowledge_alarms", {})
            print("✅ Test 3 — pulse_motor_safe (nominal + blocage E-Stop) OK")

            # 4. Recettes & Diagnostic (détection de bruit injecté sur EX)
            rec_res = _extract_json(await mcp.call_tool("apply_recipe", {"recipe_id": "cuve_eco"}))
            assert rec_res["ok"] is True
            await mcp.call_tool("inject_fault", {"kind": "fault", "target": "EX_noise", "value": 95})
            await asyncio.sleep(0.45)
            diag = _extract_json(await mcp.call_tool("diagnose_system", {"window_seconds": 30}))
            assert diag["ex_stats"]["std"] > 20.0
            assert any("Bruit anormal" in f or "Forçages" in f for f in diag["findings"])
            await mcp.call_tool("inject_fault", {"kind": "clear_all"})
            await mcp.call_tool("acknowledge_alarms", {})
            print(f"✅ Test 4 — Recette & Diagnostic bruit capteur (std={diag['ex_stats']['std']}) OK")

            # 5. Scénarios HIL automatisés
            hil1 = _extract_json(await mcp.call_tool("run_hil_test", {"scenario": "estop_safety"}))
            assert hil1["verdict"] == "PASS", f"HIL estop_safety échoué: {hil1}"
            hil2 = _extract_json(await mcp.call_tool("run_hil_test", {"scenario": "interlock_e2"}))
            assert hil2["verdict"] == "PASS", f"HIL interlock_e2 échoué: {hil2}"
            print("✅ Test 5 — Scénarios HIL (estop_safety + interlock_e2) PASS")

            # 6. Outils Ingénierie CEI 61131-3 : ST & FBD via Node.js
            st_ok = _extract_json(
                await mcp.call_tool(
                    "compile_and_simulate_st",
                    {
                        "declaration": "PROGRAM PLC_PRG\nVAR\n  bActif : BOOL;\nEND_VAR",
                        "body": "bActif := IO.E1;\nIF bActif THEN IO.M2 := M_MARCHE; ELSE IO.M2 := M_STOP; END_IF;",
                        "test_cycles": 3,
                        "inputs": {"E1": True},
                    },
                )
            )
            assert st_ok["ok"] is True and st_ok["io"]["M2"] == 2 and st_ok["variables"]["PLC_PRG.bActif"] is True

            st_bad = _extract_json(
                await mcp.call_tool(
                    "compile_and_simulate_st",
                    {
                        "declaration": "PROGRAM PLC_PRG\nVAR\nEND_VAR",
                        "body": "IF IO.E1 THEN IO.M1 := M_DROITE;",  # manque END_IF
                    },
                )
            )
            assert st_bad["ok"] is False and len(st_bad.get("errors", [])) >= 1

            fbd_res = _extract_json(
                await mcp.call_tool(
                    "validate_and_convert_fbd",
                    {
                        "graph": {
                            "blocks": [
                                {"id": "e1", "type": "IN_BOOL", "x": 20, "y": 20, "params": {"source": "E1"}},
                                {"id": "not1", "type": "NOT", "x": 180, "y": 20, "params": {}},
                                {"id": "m2", "type": "OUT_LAMP", "x": 340, "y": 20, "params": {"target": "M2"}},
                            ],
                            "wires": [
                                {"id": "w1", "fromBlock": "e1", "fromPort": "Q", "toBlock": "not1", "toPort": "IN"},
                                {"id": "w2", "fromBlock": "not1", "fromPort": "Q", "toBlock": "m2", "toPort": "EN"},
                            ],
                        },
                        "test_cycles": 2,
                        "inputs": {"E1": False},
                    },
                )
            )
            assert fbd_res["ok"] is True and fbd_res["motors"][1] == 2 and fbd_res["st_compile_ok"] is True

            # 7. Outil Ingénierie Ladder RSLogix 500 via Node.js (presets, branches, timers, rejet adresse invalide)
            presets_res = _extract_json(await mcp.call_tool("list_studio_presets", {}))
            assert presets_res["ok"] is True
            lad_ids = {p["id"] for p in presets_res.get("ladder_presets", [])}
            assert {"blank", "osr_toggle", "seal_in", "vending", "barrier", "or_branch", "timers_cmp", "word_push"}.issubset(lad_ids)
            assert len(presets_res.get("ladder_tabs", [])) == 6

            lad_wp = _extract_json(
                await mcp.call_tool(
                    "validate_and_simulate_ladder",
                    {
                        "preset": "word_push",
                        "steps": [
                            {"inputs": {"E3": True}, "cycles": 1, "dt_ms": 50},
                            {"inputs": {"E3": False, "E4": True}, "cycles": 1, "dt_ms": 50},
                        ],
                    },
                )
            )
            assert lad_wp["ok"] is True and lad_wp["wordO0"] == 85 and lad_wp["motors"] == [2, 2, 2, 2]

            lad_or = _extract_json(
                await mcp.call_tool(
                    "validate_and_simulate_ladder",
                    {
                        "preset": "or_branch",
                        "steps": [
                            {"inputs": {"E3": True, "E4": False}, "cycles": 2, "dt_ms": 50},
                            {"inputs": {"E3": False, "E4": False}, "cycles": 2, "dt_ms": 50},
                        ],
                    },
                )
            )
            assert lad_or["ok"] is True and lad_or["motors"][2] == 2, f"Auto-maintien M3 attendu: {lad_or}"

            lad_tc = _extract_json(
                await mcp.call_tool(
                    "validate_and_simulate_ladder",
                    {
                        "preset": "timers_cmp",
                        "steps": [
                            {"inputs": {"E1": True, "E6": True}, "analog": {"EX": 500, "EY": 700}, "cycles": 2, "dt_ms": 50},
                            {"inputs": {"E1": False, "E6": False}, "analog": {"EX": 500, "EY": 700}, "cycles": 10, "dt_ms": 50},
                        ],
                    },
                )
            )
            assert lad_tc["ok"] is True
            assert lad_tc["motors"][0] == 2  # LIM 300 <= 500 <= 700 -> M1+
            assert lad_tc["motors"][1] == 2  # TOF T4:1 toujours DN=1 après 0.5s (< 10s)
            assert lad_tc["timersT4"][1]["pre"] == 10  # MOV 10 -> T4:1.PRE

            lad_bad = _extract_json(
                await mcp.call_tool(
                    "validate_and_simulate_ladder",
                    {
                        "rungs": [
                            {
                                "conditions": [{"type": "XIC", "addr": "I:1/0"}],
                                "outputs": [{"type": "OTE", "addr": "I:1/1"}],  # interdit: entrée en bobine
                            }
                        ]
                    },
                )
            )
            assert lad_bad["ok"] is False and len(lad_bad.get("errors", [])) >= 1
            print("✅ Test 6 — Ingénierie CEI 61131-3 (ST + FBD + Ladder RSLogix 500) OK")

        finally:
            server.should_exit = True
            t.join(timeout=3)

    print("\n🎉 Tous les tests du Serveur MCP fischertechnik 30 402 ont réussi !")


if __name__ == "__main__":
    asyncio.run(run_all_tests())
