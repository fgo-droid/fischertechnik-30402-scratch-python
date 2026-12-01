"""
Serveur SCADA & Passerelle Temps Réel (Starlette + Uvicorn + WebSocket + Modbus TCP)
pour l'interface fischertechnik Intelligent Interface 30 402.

Lancement :
  python -m scada_server.server                   # Mode simulateur par défaut (port 8402)
  python -m scada_server.server --com COM20       # Connexion auto au port série COM20
  python -m scada_server.server --modbus          # Active le serveur Modbus TCP (:5020)
  python -m scada_server.server --host 0.0.0.0    # Accessible depuis tablette/mobile sur le Wi-Fi local
"""

from __future__ import annotations

import argparse
import asyncio
import json
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Dict, Set

import uvicorn
from starlette.applications import Starlette
from starlette.middleware.cors import CORSMiddleware
from starlette.requests import Request
from starlette.responses import FileResponse, JSONResponse, PlainTextResponse
from starlette.routing import Mount, Route, WebSocketRoute
from starlette.staticfiles import StaticFiles
from starlette.websockets import WebSocket, WebSocketDisconnect

from .engine import ScadaEngine
from .modbus_tcp import ModbusTCPServer


PACKAGE_DIR = Path(__file__).resolve().parent
WEB_DIR = PACKAGE_DIR / "web"
ROOT_DIR = PACKAGE_DIR.parent
DEFAULT_DB = PACKAGE_DIR / "scada_historian.db"


def create_app(
    db_path: Path = DEFAULT_DB,
    initial_com: str | None = None,
    sim_model: str = "tank",
    enable_modbus: bool = False,
    modbus_port: int = 5020,
) -> Starlette:
    engine = ScadaEngine(db_path=db_path, sim_model=sim_model)
    ws_clients: Set[WebSocket] = set()

    modbus = ModbusTCPServer(
        host="0.0.0.0",
        port=modbus_port,
        read_state_cb=engine.get_snapshot,
        write_motor_cb=engine.set_motor,
        write_estop_cb=engine.set_estop,
        write_gemma_cb=engine.set_gemma,
        write_tag_cb=engine.write_tag_from_scada,
    )

    def enriched_snapshot(snap: Dict[str, Any]) -> Dict[str, Any]:
        snap["modbus"] = {
            "running": modbus.running,
            "port": modbus.port,
            "clients": modbus.connected_clients,
            "requests": modbus.request_count,
            "error": modbus.last_error,
        }
        return snap

    async def broadcast_loop() -> None:
        while True:
            snap = enriched_snapshot(engine.step())
            if ws_clients:
                payload = json.dumps({"type": "state", "data": snap})
                dead = []
                for ws in list(ws_clients):
                    try:
                        await ws.send_text(payload)
                    except Exception:
                        dead.append(ws)
                for ws in dead:
                    ws_clients.discard(ws)
            await asyncio.sleep(0.05)  # 20 Hz

    @asynccontextmanager
    async def lifespan(_app: Starlette):
        if initial_com:
            res = engine.connect_hardware(None if initial_com.upper() == "AUTO" else initial_com)
            if res.get("ok"):
                print(f"✅ Matériel 30 402 connecté sur {res['port']}")
            else:
                print(f"⚠️  Matériel non trouvé ({res.get('error')}) — démarrage en mode SIMULATEUR.")
        if enable_modbus:
            ok = await modbus.start()
            if ok:
                print(f"📡 Serveur Modbus TCP actif sur le port {modbus.port}")
            else:
                print(f"⚠️  Modbus TCP impossible sur :{modbus.port} ({modbus.last_error})")

        task = asyncio.create_task(broadcast_loop())
        try:
            yield
        finally:
            task.cancel()
            try:
                await task
            except asyncio.CancelledError:
                pass
            await modbus.stop()
            engine.close()

    # ------------------------------------------------------------------
    # Endpoints REST API
    # ------------------------------------------------------------------
    async def index(_req: Request):
        return FileResponse(WEB_DIR / "index.html")

    async def api_state(_req: Request):
        return JSONResponse(enriched_snapshot(engine.get_snapshot()))

    async def api_ports(_req: Request):
        return JSONResponse({"ports": engine.list_serial_ports()})

    async def api_hw_connect(req: Request):
        body = await req.json() if await req.body() else {}
        port = body.get("port")
        if port in ("", "AUTO", "auto"):
            port = None
        return JSONResponse(engine.connect_hardware(port))

    async def api_hw_disconnect(_req: Request):
        return JSONResponse(engine.disconnect_hardware())

    async def api_sim_model(req: Request):
        body = await req.json()
        if "model" in body:
            engine.simulator.set_model(str(body["model"]))
        if "option" in body:
            engine.set_sim_option(str(body["option"]), body.get("value"))
        if "input" in body:
            engine.set_sim_input(str(body["input"]), bool(body.get("value")))
        if "analog" in body:
            engine.set_sim_analog(str(body["analog"]), int(body.get("value", 0)))
        return JSONResponse({"ok": True, "model": engine.simulator.model_id})

    async def api_estop(req: Request):
        body = await req.json()
        engine.set_estop(bool(body.get("active", True)))
        return JSONResponse({"ok": True, "estop": engine.estop, "gemma": engine.gemma})

    async def api_motor(req: Request):
        body = await req.json()
        motor = int(body.get("motor", 1))
        state = int(body.get("state", 0))
        engine.set_motor(motor, state)
        snap = engine.step()
        return JSONResponse(
            {
                "ok": True,
                "motor": motor,
                "requested": state & 3,
                "effective": snap["motors"][motor - 1] if 1 <= motor <= 4 else 0,
                "estop": snap["estop"],
                "interlock_trips": snap["interlock_trips"],
            }
        )

    async def api_gemma(req: Request):
        body = await req.json()
        ok = engine.set_gemma(str(body.get("mode", "A1")))
        return JSONResponse({"ok": ok, "gemma": engine.gemma, "estop": engine.estop})

    async def api_force(req: Request):
        body = await req.json()
        engine.set_force(str(body.get("kind", "")), str(body.get("target", "")), body.get("value"))
        return JSONResponse({"ok": True, "has_forces": engine._has_any_force()})

    async def api_faults(req: Request):
        body = await req.json()
        return JSONResponse({"ok": True, "faults": engine.set_faults(body)})

    async def api_interlocks(req: Request):
        body = await req.json()
        return JSONResponse({"ok": True, "interlocks": engine.set_interlocks(body)})

    async def api_tags_write(req: Request):
        body = await req.json()
        if "key" in body:
            engine.write_tag_from_scada(str(body["key"]), body.get("value"))
        elif isinstance(body.get("tags"), dict):
            for k, v in body["tags"].items():
                engine.write_tag_from_scada(str(k), v)
        return JSONResponse({"ok": True, "tags": engine.tags})

    async def api_alarms(req: Request):
        limit = int(req.query_params.get("limit", "150"))
        return JSONResponse(
            {
                "active": engine.alarms.list_active(),
                "history": engine.historian.get_alarm_history(limit=limit),
                "pareto": engine.historian.get_alarm_pareto(limit=8),
                "rules": engine.alarms.list_rules(),
            }
        )

    async def api_alarms_ack(req: Request):
        body = await req.json() if await req.body() else {}
        op = str(body.get("operator", "Opérateur SCADA"))
        if body.get("all"):
            n = engine.alarms.acknowledge_all(operator=op)
            return JSONResponse({"ok": True, "acked": n})
        rid = str(body.get("rule_id", ""))
        ok = engine.alarms.acknowledge(rid, operator=op)
        return JSONResponse({"ok": ok})

    async def api_alarms_rules(req: Request):
        if req.method == "GET":
            return JSONResponse({"rules": engine.alarms.list_rules()})
        if req.method == "POST":
            body = await req.json()
            rule = engine.alarms.upsert_rule(body)
            return JSONResponse({"ok": True, "rule": rule})
        if req.method == "DELETE":
            rid = req.query_params.get("id", "")
            ok = engine.alarms.delete_rule(rid)
            return JSONResponse({"ok": ok})
        return JSONResponse({"ok": False}, status_code=405)

    async def api_alarms_clear_history(_req: Request):
        engine.historian.clear_alarm_history()
        return JSONResponse({"ok": True})

    async def api_history(req: Request):
        seconds = float(req.query_params.get("seconds", "120"))
        max_points = int(req.query_params.get("max_points", "500"))
        return JSONResponse({"samples": engine.historian.get_history(seconds=seconds, max_points=max_points)})

    async def api_history_csv(req: Request):
        seconds = float(req.query_params.get("seconds", "600"))
        csv_text = engine.historian.export_csv(seconds=seconds)
        return PlainTextResponse(
            csv_text,
            media_type="text/csv; charset=utf-8",
            headers={"Content-Disposition": 'attachment; filename="ft30402_historian.csv"'},
        )

    async def api_recipes(req: Request):
        if req.method == "GET":
            return JSONResponse({"recipes": engine.historian.list_recipes()})
        if req.method == "POST":
            body = await req.json()
            rid = str(body.get("id") or f"rec_{int(asyncio.get_event_loop().time())}").strip()
            rec = engine.historian.save_recipe(
                recipe_id=rid,
                name=str(body.get("name", rid)),
                description=str(body.get("description", "")),
                tags=dict(body.get("tags", {})),
            )
            return JSONResponse({"ok": True, "recipe": rec})
        if req.method == "DELETE":
            rid = req.query_params.get("id", "")
            return JSONResponse({"ok": engine.historian.delete_recipe(rid)})
        return JSONResponse({"ok": False}, status_code=405)

    async def api_recipes_apply(req: Request):
        body = await req.json()
        rec = engine.apply_recipe(str(body.get("id", "")))
        if not rec:
            return JSONResponse({"ok": False, "error": "Recette introuvable"}, status_code=404)
        return JSONResponse({"ok": True, "recipe": rec})

    async def api_synoptics(req: Request):
        if req.method == "GET":
            sid = req.query_params.get("id", "").strip()
            if sid:
                item = engine.historian.get_synoptic(sid)
                if not item:
                    return JSONResponse({"ok": False, "error": "Synoptique introuvable"}, status_code=404)
                return JSONResponse({"ok": True, "synoptic": item})
            return JSONResponse({"synoptics": engine.historian.list_synoptics()})
        if req.method == "POST":
            body = await req.json()
            sid = str(body.get("id") or f"syn_{int(asyncio.get_event_loop().time())}").strip()
            name = str(body.get("name") or sid).strip()
            description = str(body.get("description") or "").strip()
            payload = body.get("payload")
            if not isinstance(payload, dict):
                return JSONResponse({"ok": False, "error": "payload JSON invalide"}, status_code=400)
            saved = engine.historian.save_synoptic(sid, name, description, payload)
            return JSONResponse({"ok": True, "synoptic": saved})
        if req.method == "DELETE":
            sid = req.query_params.get("id", "").strip()
            if not sid:
                return JSONResponse({"ok": False, "error": "id manquant"}, status_code=400)
            return JSONResponse({"ok": engine.historian.delete_synoptic(sid)})
        return JSONResponse({"ok": False}, status_code=405)

    async def api_kpi_reset(_req: Request):
        engine.reset_kpi()
        return JSONResponse({"ok": True})

    async def api_modbus(req: Request):
        body = await req.json() if await req.body() else {}
        want = bool(body.get("enabled", not modbus.running))
        if "port" in body and not modbus.running:
            modbus.port = int(body["port"])
        if want:
            ok = await modbus.start()
            return JSONResponse({"ok": ok, "running": modbus.running, "port": modbus.port, "error": modbus.last_error})
        await modbus.stop()
        return JSONResponse({"ok": True, "running": False, "port": modbus.port})

    async def api_mcp_info(req: Request):
        scada_url = str(req.base_url).rstrip("/")
        cwd_str = str(ROOT_DIR).replace("\\", "/")
        config_obj = {
            "mcpServers": {
                "ft30402-scada": {
                    "command": "python",
                    "args": ["-m", "mcp_server.ft30402_mcp"],
                    "cwd": cwd_str,
                    "env": {"FT30402_SCADA_URL": scada_url},
                }
            }
        }
        tools_list = []
        resources_list = []
        prompts_list = []
        sdk_ok = False
        err = None
        try:
            from mcp_server.ft30402_mcp import build_mcp_server

            srv = build_mcp_server()
            tools_list = [
                {"name": t.name, "description": (t.description or "").strip().splitlines()[0]}
                for t in await srv.list_tools()
            ]
            resources_list = [
                {"uri": str(r.uri), "description": (r.description or "").strip().splitlines()[0]}
                for r in await srv.list_resources()
            ]
            prompts_list = [
                {"name": p.name, "description": (p.description or "").strip().splitlines()[0]}
                for p in await srv.list_prompts()
            ]
            sdk_ok = True
        except Exception as exc:
            err = str(exc)

        return JSONResponse(
            {
                "ok": sdk_ok,
                "error": err,
                "scada_url": scada_url,
                "commands": {
                    "stdio": "python -m mcp_server.ft30402_mcp",
                    "http": "python -m mcp_server.ft30402_mcp --transport streamable-http --port 8403",
                    "inspector": "npx @modelcontextprotocol/inspector python -m mcp_server.ft30402_mcp",
                },
                "config_json": json.dumps(config_obj, indent=2),
                "tools": tools_list,
                "resources": resources_list,
                "prompts": prompts_list,
            }
        )

    # ------------------------------------------------------------------
    # WebSocket Temps Réel (SCADA + Studios CODESYS / GRAFCET / Ladder / FBD)
    # ------------------------------------------------------------------
    async def ws_endpoint(ws: WebSocket):
        await ws.accept()
        client_id = str(uuid.uuid4())[:8]
        ws_clients.add(ws)
        engine.register_client(client_id, name="Client Web", role="scada")
        try:
            await ws.send_text(json.dumps({"type": "hello", "client_id": client_id, "data": enriched_snapshot(engine.get_snapshot())}))
            while True:
                raw = await ws.receive_text()
                try:
                    msg = json.loads(raw)
                except json.JSONDecodeError:
                    continue
                mtype = msg.get("type")

                if mtype == "hello":
                    engine.register_client(
                        client_id,
                        name=str(msg.get("name", "Studio")),
                        role=str(msg.get("role", "scada")),
                    )
                elif mtype == "plc_sync":
                    # Envoyé par CODESYS / GRAFCET / Ladder / FBD à chaque cycle
                    if isinstance(msg.get("motors"), list):
                        engine.set_motors(msg["motors"])
                    if isinstance(msg.get("tags"), dict):
                        engine.update_tags_from_plc(msg["tags"])
                    if isinstance(msg.get("ack_writes"), list) and msg["ack_writes"]:
                        engine.ack_plc_writes([str(k) for k in msg["ack_writes"]])
                elif mtype == "set_motor":
                    engine.set_motor(int(msg.get("motor", 1)), int(msg.get("state", 0)))
                elif mtype == "set_sim_input":
                    engine.set_sim_input(str(msg.get("input", "E1")), bool(msg.get("value", False)))
                elif mtype == "set_sim_analog":
                    engine.set_sim_analog(str(msg.get("channel", "EX")), int(msg.get("value", 0)))
                elif mtype == "estop":
                    engine.set_estop(bool(msg.get("active", True)))
                elif mtype == "gemma":
                    engine.set_gemma(str(msg.get("mode", "A1")))
                elif mtype == "write_tag":
                    engine.write_tag_from_scada(str(msg.get("key", "")), msg.get("value"))
                elif mtype == "ack_alarm":
                    engine.alarms.acknowledge(str(msg.get("rule_id", "")))
        except WebSocketDisconnect:
            pass
        except Exception:
            pass
        finally:
            ws_clients.discard(ws)
            engine.unregister_client(client_id)

    routes = [
        Route("/", index),
        Route("/api/state", api_state),
        Route("/api/ports", api_ports),
        Route("/api/hardware/connect", api_hw_connect, methods=["POST"]),
        Route("/api/hardware/disconnect", api_hw_disconnect, methods=["POST"]),
        Route("/api/sim", api_sim_model, methods=["POST"]),
        Route("/api/estop", api_estop, methods=["POST"]),
        Route("/api/motor", api_motor, methods=["POST"]),
        Route("/api/gemma", api_gemma, methods=["POST"]),
        Route("/api/force", api_force, methods=["POST"]),
        Route("/api/faults", api_faults, methods=["POST"]),
        Route("/api/interlocks", api_interlocks, methods=["POST"]),
        Route("/api/tags", api_tags_write, methods=["POST"]),
        Route("/api/alarms", api_alarms),
        Route("/api/alarms/ack", api_alarms_ack, methods=["POST"]),
        Route("/api/alarms/rules", api_alarms_rules, methods=["GET", "POST", "DELETE"]),
        Route("/api/alarms/clear", api_alarms_clear_history, methods=["POST"]),
        Route("/api/history", api_history),
        Route("/api/history/export.csv", api_history_csv),
        Route("/api/recipes", api_recipes, methods=["GET", "POST", "DELETE"]),
        Route("/api/recipes/apply", api_recipes_apply, methods=["POST"]),
        Route("/api/synoptics", api_synoptics, methods=["GET", "POST", "DELETE"]),
        Route("/api/kpi/reset", api_kpi_reset, methods=["POST"]),
        Route("/api/modbus", api_modbus, methods=["POST"]),
        Route("/api/mcp/info", api_mcp_info),
        WebSocketRoute("/ws", ws_endpoint),
        Mount("/static", StaticFiles(directory=str(WEB_DIR)), name="static"),
        # Permet d'ouvrir directement les studios HTML via http://localhost:8402/studios/...
        Mount("/studios", StaticFiles(directory=str(ROOT_DIR), html=True), name="studios"),
    ]

    app = Starlette(routes=routes, lifespan=lifespan)

    @app.middleware("http")
    async def no_cache_assets(request: Request, call_next):
        response = await call_next(request)
        if request.url.path == "/" or request.url.path.startswith("/static/"):
            response.headers["Cache-Control"] = "no-cache, must-revalidate"
        return response

    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_methods=["*"],
        allow_headers=["*"],
    )
    app.state.engine = engine
    app.state.modbus = modbus
    return app


def main() -> None:
    parser = argparse.ArgumentParser(description="Serveur SCADA & Passerelle Temps Réel fischertechnik 30 402")
    parser.add_argument("--host", default="127.0.0.1", help="Adresse d'écoute (0.0.0.0 pour accès Wi-Fi/tablette)")
    parser.add_argument("--port", type=int, default=8402, help="Port HTTP/WebSocket (défaut: 8402)")
    parser.add_argument("--com", default=None, help="Port série 30 402 (ex: COM20 ou AUTO). Omis = simulateur.")
    parser.add_argument("--sim", default="tank", choices=["tank", "barrier", "elevator", "bench"], help="Modèle simulateur")
    parser.add_argument("--modbus", action="store_true", help="Active le serveur Modbus TCP au démarrage")
    parser.add_argument("--modbus-port", type=int, default=5020, help="Port Modbus TCP (défaut: 5020)")
    args = parser.parse_args()

    print("=" * 66)
    print("  🏭 fischertechnik 30 402 — Serveur SCADA & Passerelle Temps Réel")
    print(f"  🌐 Interface SCADA : http://{args.host}:{args.port}/")
    print(f"  🧩 Studios Web     : http://{args.host}:{args.port}/studios/codesys_studio_30402.html")
    print(f"  🔌 WebSocket Bus   : ws://{args.host}:{args.port}/ws")
    print("=" * 66)

    app = create_app(
        initial_com=args.com,
        sim_model=args.sim,
        enable_modbus=args.modbus,
        modbus_port=args.modbus_port,
    )
    uvicorn.run(app, host=args.host, port=args.port, log_level="warning")


if __name__ == "__main__":
    main()
