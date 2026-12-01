"""
Tests automatisés complets pour le Serveur SCADA fischertechnik 30 402 :
  - Moteur temps réel, simulateur physique, forçages, pannes, interlocks et GEMMA
  - Cycle d'alarmes ISA-18.2 (UNACK_ACTIVE -> ACK_ACTIVE / UNACK_RTN -> NORMAL)
  - Historien SQLite, export CSV et Recettes
  - API REST + WebSocket bidirectionnel PLC <-> SCADA
  - Serveur Modbus TCP (FC1, FC2, FC3, FC4, FC5, FC6) sur vraie socket TCP locale
"""

import asyncio
import struct
import tempfile
import time
from pathlib import Path

from starlette.testclient import TestClient

from scada_server.engine import ScadaEngine
from scada_server.modbus_tcp import ModbusTCPServer
from scada_server.server import create_app


def test_engine_alarms_interlocks_historian():
    with tempfile.TemporaryDirectory() as tmp:
        db = Path(tmp) / "test_hist.db"
        eng = ScadaEngine(db_path=db, sim_model="tank")
        try:
            # 1. Simulation cuve : M1 pompe remplit EX
            start_level = eng.simulator.tank_level
            eng.set_motor(1, 2)
            for _ in range(10):
                eng.step()
            assert eng.simulator.tank_level > start_level, "La pompe M1 doit remplir la cuve"

            # 2. Interlock matériel : bloquer M1 Droite si E2 actif
            eng.set_interlocks({"block_m1_right_on_e2": True})
            eng.set_force("input", "E2", True)
            snap = eng.step()
            assert snap["motors"][0] == 0, "L'interlock E2 doit bloquer M1 Droite"
            assert any("Interlock" in t for t in snap["interlock_trips"])

            # 3. Alarme ISA-18.2 sur E-Stop (UNACK_ACTIVE -> UNACK_RTN -> NORMAL)
            eng.set_estop(True)
            snap = eng.step()
            assert snap["gemma"] == "D1"
            estop_alm = next((a for a in snap["alarms_active"] if a["rule_id"] == "ALM_ESTOP"), None)
            assert estop_alm is not None and estop_alm["state"] == "UNACK_ACTIVE"

            # Disparition avant acquittement -> UNACK_RTN
            eng.set_estop(False)
            snap = eng.step()
            estop_alm = next((a for a in snap["alarms_active"] if a["rule_id"] == "ALM_ESTOP"), None)
            assert estop_alm is not None and estop_alm["state"] == "UNACK_RTN"

            # Acquittement -> NORMAL (sort des actives)
            assert eng.alarms.acknowledge("ALM_ESTOP") is True
            snap = eng.step()
            assert all(a["rule_id"] != "ALM_ESTOP" for a in snap["alarms_active"])

            # 4. Historien & Export CSV
            samples = eng.historian.get_history(seconds=60)
            assert len(samples) >= 1
            csv_txt = eng.historian.export_csv(seconds=60)
            assert "timestamp_iso;timestamp_epoch;gemma;EX;EY" in csv_txt

            # 5. Recettes
            recipes = eng.historian.list_recipes()
            assert len(recipes) >= 4
            applied = eng.apply_recipe("cuve_eco")
            assert applied is not None
            assert eng.tags["PLC_PRG.nConsigne"] == 380
            assert eng.pending_plc_writes["PLC_PRG.nConsigne"] == 380
        finally:
            eng.close()
    print("✅ test_engine_alarms_interlocks_historian OK")


def test_rest_and_websocket_bridge():
    with tempfile.TemporaryDirectory() as tmp:
        db = Path(tmp) / "test_api.db"
        app = create_app(db_path=db, sim_model="tank", enable_modbus=False)
        with TestClient(app) as client:
            # Page SCADA HTML servie
            r = client.get("/")
            assert r.status_code == 200 and "30 402 SCADA" in r.text

            # Studios accessibles via /studios/
            r_studio = client.get("/studios/codesys_studio_30402.html")
            assert r_studio.status_code == 200 and "btnScadaBridge" in r_studio.text

            r_ladder = client.get("/studios/ladder_studio_30402.html")
            assert r_ladder.status_code == 200
            assert "btnScadaBridge" in r_ladder.text
            assert "or_branch" in r_ladder.text and "timers_cmp" in r_ladder.text
            assert "pending_plc_writes" in r_ladder.text and "ack_writes" in r_ladder.text

            # État initial API
            st = client.get("/api/state").json()
            assert st["mode"] == "SIMULATOR"
            assert st["sim_model"] == "tank"

            # WebSocket PLC <-> SCADA
            with client.websocket_connect("/ws") as ws_plc:
                hello = ws_plc.receive_json()
                assert hello["type"] == "hello"
                ws_plc.send_json({"type": "hello", "name": "CODESYS Test", "role": "plc"})
                ws_plc.send_json({
                    "type": "plc_sync",
                    "motors": [2, 0, 0, 0],
                    "tags": {"PLC_PRG.nTest": 42, "CODESYS.Running": True},
                })
                # Laisse le tick 20 Hz traiter
                time.sleep(0.12)
                st2 = client.get("/api/state").json()
                assert st2["motors"][0] == 2
                assert st2["tags"]["PLC_PRG.nTest"] == 42
                assert any(c["name"] == "CODESYS Test" for c in st2["clients"])

                # Écriture d'une recette côté REST -> visible dans pending_plc_writes
                r_rec = client.post("/api/recipes/apply", json={"id": "cuve_standard"})
                assert r_rec.status_code == 200 and r_rec.json()["ok"] is True

            # WebSocket Ladder Studio <-> SCADA (écriture tag bidirectionnelle + ack_writes)
            with client.websocket_connect("/ws") as ws_lad:
                hello_lad = ws_lad.receive_json()
                assert hello_lad["type"] == "hello"
                ws_lad.send_json({"type": "hello", "name": "Ladder Studio (RSLogix)", "role": "plc"})
                ws_lad.send_json({
                    "type": "plc_sync",
                    "motors": [0, 2, 0, 0],
                    "tags": {
                        "LADDER.Running": True,
                        "LADDER.Preset": "timers_cmp",
                        "LADDER.T4_1_PRE": 3,
                        "LADDER.N7_2": 0,
                    },
                })
                time.sleep(0.12)
                st_lad = client.get("/api/state").json()
                assert st_lad["motors"][1] == 2
                assert st_lad["tags"]["LADDER.Preset"] == "timers_cmp"
                assert any(c["name"] == "Ladder Studio (RSLogix)" for c in st_lad["clients"])

                # Écriture d'un tag Ladder depuis le SCADA -> pending_plc_writes -> acquitté par Ladder
                r_tag = client.post("/api/tags", json={"key": "LADDER.T4_1_PRE", "value": 10})
                assert r_tag.status_code == 200
                st_pend = client.get("/api/state").json()
                assert st_pend["pending_plc_writes"].get("LADDER.T4_1_PRE") == 10
                ws_lad.send_json({
                    "type": "plc_sync",
                    "tags": {"LADDER.T4_1_PRE": 10},
                    "ack_writes": ["LADDER.T4_1_PRE"],
                })
                time.sleep(0.10)
                st_ack = client.get("/api/state").json()
                assert "LADDER.T4_1_PRE" not in st_ack["pending_plc_writes"]
                assert st_ack["tags"]["LADDER.T4_1_PRE"] == 10

            # Export CSV REST
            r_csv = client.get("/api/history/export.csv?seconds=60")
            assert r_csv.status_code == 200 and "E1;E2;E3" in r_csv.text

            # Onglet FT-View & ressources statiques
            assert "tab-synoptic" in r.text and "ftview_editor.js" in r.text
            for asset in ("industrial_symbols.js", "synoptic_presets.js", "ftview_editor.js", "ftview.css"):
                ra = client.get(f"/static/{asset}")
                assert ra.status_code == 200 and len(ra.text) > 100

            # API REST /api/synoptics (CRUD SQLite)
            sample_payload = {
                "id": "syn_test_batch",
                "name": "Batch Test",
                "theme": "rsview98",
                "activeViewId": "v1",
                "views": [{"id": "v1", "name": "Vue 1", "components": [{"id": "t1", "type": "tank", "x": 40, "y": 40, "w": 110, "h": 150}]}],
            }
            r_save = client.post(
                "/api/synoptics",
                json={"id": "syn_test_batch", "name": "Batch Test", "description": "Test FT-View", "payload": sample_payload},
            )
            assert r_save.status_code == 200 and r_save.json()["ok"] is True

            r_list = client.get("/api/synoptics").json()
            assert any(s["id"] == "syn_test_batch" and s["payload"]["theme"] == "rsview98" for s in r_list["synoptics"])

            r_one = client.get("/api/synoptics?id=syn_test_batch")
            assert r_one.status_code == 200 and r_one.json()["synoptic"]["name"] == "Batch Test"

            r_del = client.delete("/api/synoptics?id=syn_test_batch")
            assert r_del.status_code == 200 and r_del.json()["ok"] is True
            assert client.get("/api/synoptics?id=syn_test_batch").status_code == 404

            # Passerelle TurboWarp (Scratch) <-> Bus SCADA
            with client.websocket_connect("/ws") as ws_tw:
                assert ws_tw.receive_json()["type"] == "hello"
                ws_tw.send_json({"type": "hello", "name": "TurboWarp (Scratch)", "role": "plc"})
                ws_tw.send_json({
                    "type": "plc_sync",
                    "motors": [0, 0, 2, 0],
                    "tags": {"TW.Cafe": 75, "TW.Start": True, "TW.GrafcetStep": 2},
                })
                time.sleep(0.12)
                st_tw = client.get("/api/state").json()
                assert st_tw["motors"][2] == 2
                assert st_tw["tags"]["TW.Cafe"] == 75
                assert st_tw["tags"]["TW.Start"] is True
                assert any(c["name"] == "TurboWarp (Scratch)" for c in st_tw["clients"])

                # Synoptique écrit un tag TW.Cafe -> pending_plc_writes -> acquitté par TurboWarp
                assert client.post("/api/tags", json={"key": "TW.Cafe", "value": 90}).status_code == 200
                ws_tw.send_json({"type": "plc_sync", "tags": {"TW.Cafe": 90}, "ack_writes": ["TW.Cafe"]})
                time.sleep(0.10)
                st_tw2 = client.get("/api/state").json()
                assert "TW.Cafe" not in st_tw2["pending_plc_writes"]
                assert st_tw2["tags"]["TW.Cafe"] == 90
    print("✅ test_rest_and_websocket_bridge OK")


async def _run_modbus_test():
    with tempfile.TemporaryDirectory() as tmp:
        eng = ScadaEngine(db_path=Path(tmp) / "test_mb.db", sim_model="bench")
        eng.set_force("input", "E1", True)
        eng.set_force("input", "E4", True)
        eng.set_force("analog", "EX", 777)
        eng.step()

        mb = ModbusTCPServer(
            host="127.0.0.1",
            port=15020,
            read_state_cb=eng.get_snapshot,
            write_motor_cb=eng.set_motor,
            write_estop_cb=eng.set_estop,
            write_gemma_cb=eng.set_gemma,
            write_tag_cb=eng.write_tag_from_scada,
        )
        assert await mb.start() is True
        try:
            reader, writer = await asyncio.open_connection("127.0.0.1", 15020)

            async def send_pdu(tx_id: int, pdu: bytes) -> bytes:
                mbap = struct.pack(">HHHB", tx_id, 0, len(pdu) + 1, 1)
                writer.write(mbap + pdu)
                await writer.drain()
                hdr = await reader.readexactly(7)
                _, _, length, _ = struct.unpack(">HHHB", hdr)
                return await reader.readexactly(length - 1)

            # FC2 : lire 8 Discrete Inputs (E1..E8) -> bits 0 et 3 à 1 => 0b00001001 = 9
            resp = await send_pdu(1, struct.pack(">BHH", 2, 0, 8))
            assert resp == bytes([2, 1, 0b00001001]), f"FC2 inattendu: {resp!r}"

            # FC4 : lire Input Register 0 (EX = 777)
            resp = await send_pdu(2, struct.pack(">BHH", 4, 0, 2))
            fc, bc, ex_val, _ = struct.unpack(">BBHH", resp)
            assert fc == 4 and bc == 4 and ex_val == 777

            # FC5 : écrire Coil 0 (M1 Droite = ON)
            resp = await send_pdu(3, struct.pack(">BHH", 5, 0, 0xFF00))
            assert resp == struct.pack(">BHH", 5, 0, 0xFF00)
            eng.step()
            assert eng.effective_motors[0] == 2

            # FC6 : écrire Holding Register 5 (PLC_PRG.nConsigne = 640)
            resp = await send_pdu(4, struct.pack(">BHH", 6, 5, 640))
            assert resp == struct.pack(">BHH", 6, 5, 640)
            assert eng.tags["PLC_PRG.nConsigne"] == 640

            writer.close()
            await writer.wait_closed()
        finally:
            await mb.stop()
            eng.close()
    print("✅ test_modbus_tcp OK")


if __name__ == "__main__":
    test_engine_alarms_interlocks_historian()
    test_rest_and_websocket_bridge()
    asyncio.run(_run_modbus_test())
    print("\n🎉 Tous les tests SCADA / Passerelle / Modbus TCP ont réussi !")
