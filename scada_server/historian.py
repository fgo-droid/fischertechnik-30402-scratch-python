"""
Historien Time-Series, Journal d'Alarmes ISA-18.2 et Recettes (SQLite).
Conçu pour tourner sans configuration externe, avec rétention glissante et export CSV.
"""

from __future__ import annotations

import csv
import io
import json
import sqlite3
import threading
import time
from pathlib import Path
from typing import Any, Dict, List, Optional


DEFAULT_RECIPES = [
    {
        "id": "cuve_standard",
        "name": "Cuve — Standard",
        "description": "Consigne niveau 600, seuil alarme haut 850, hystérésis 40.",
        "tags": {
            "PLC_PRG.nConsigne": 600,
            "PLC_PRG.nSeuilHaut": 850,
            "PLC_PRG.nHysteresis": 40,
            "PLC_PRG.bAuto": True,
        },
    },
    {
        "id": "cuve_eco",
        "name": "Cuve — Économie / Bas niveau",
        "description": "Consigne niveau 380, seuil alarme haut 700, hystérésis 60.",
        "tags": {
            "PLC_PRG.nConsigne": 380,
            "PLC_PRG.nSeuilHaut": 700,
            "PLC_PRG.nHysteresis": 60,
            "PLC_PRG.bAuto": True,
        },
    },
    {
        "id": "barriere_rapide",
        "name": "Barrière — Cycle rapide",
        "description": "Temporisation ouverte 2 s, seuil optique obstacle 650.",
        "tags": {
            "PLC_PRG.nTempoMs": 2000,
            "PLC_PRG.nSeuilOptique": 650,
            "PLC_PRG.bAuto": True,
        },
    },
    {
        "id": "tri_sensible",
        "name": "Tri colis — Haute sensibilité",
        "description": "Seuil longueur 700 ms, seuil optique clarté 500.",
        "tags": {
            "PLC_PRG.nSeuilLongueurMs": 700,
            "PLC_PRG.nSeuilClarte": 500,
            "PLC_PRG.bAuto": True,
        },
    },
]


class ScadaHistorian:
    """Stockage SQLite thread-safe pour tendances, alarmes et recettes."""

    def __init__(self, db_path: Path, max_samples: int = 120_000):
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self.max_samples = max_samples
        self._lock = threading.Lock()
        self._sample_counter = 0

        self._conn = sqlite3.connect(str(self.db_path), check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        self._init_schema()

    def _init_schema(self) -> None:
        with self._lock:
            cur = self._conn.cursor()
            cur.execute("PRAGMA journal_mode=WAL;")
            cur.execute("PRAGMA synchronous=NORMAL;")
            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS io_samples (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    ts REAL NOT NULL,
                    e_mask INTEGER NOT NULL,
                    m_mask INTEGER NOT NULL,
                    ex INTEGER NOT NULL,
                    ey INTEGER NOT NULL,
                    gemma TEXT NOT NULL DEFAULT 'A1',
                    extra_json TEXT NOT NULL DEFAULT '{}'
                )
                """
            )
            cur.execute("CREATE INDEX IF NOT EXISTS idx_io_samples_ts ON io_samples(ts);")

            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS alarm_events (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    rule_id TEXT NOT NULL,
                    name TEXT NOT NULL,
                    severity TEXT NOT NULL,
                    state TEXT NOT NULL,
                    message TEXT NOT NULL,
                    raised_ts REAL NOT NULL,
                    ack_ts REAL,
                    cleared_ts REAL,
                    ack_by TEXT
                )
                """
            )
            cur.execute("CREATE INDEX IF NOT EXISTS idx_alarm_events_raised ON alarm_events(raised_ts DESC);")

            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS recipes (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    description TEXT NOT NULL DEFAULT '',
                    tags_json TEXT NOT NULL DEFAULT '{}',
                    updated_ts REAL NOT NULL
                )
                """
            )

            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS synoptics (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    description TEXT NOT NULL DEFAULT '',
                    payload_json TEXT NOT NULL DEFAULT '{}',
                    updated_ts REAL NOT NULL
                )
                """
            )

            # Seed des recettes par défaut si la table est vide
            count = cur.execute("SELECT COUNT(*) FROM recipes").fetchone()[0]
            if count == 0:
                now = time.time()
                for rec in DEFAULT_RECIPES:
                    cur.execute(
                        "INSERT INTO recipes (id, name, description, tags_json, updated_ts) VALUES (?, ?, ?, ?, ?)",
                        (rec["id"], rec["name"], rec["description"], json.dumps(rec["tags"]), now),
                    )
            self._conn.commit()

    # ------------------------------------------------------------------
    # Tendances (Historien)
    # ------------------------------------------------------------------
    def record_sample(
        self,
        ts: float,
        e_mask: int,
        m_mask: int,
        ex: int,
        ey: int,
        gemma: str = "A1",
        extra: Optional[Dict[str, Any]] = None,
    ) -> None:
        with self._lock:
            self._conn.execute(
                "INSERT INTO io_samples (ts, e_mask, m_mask, ex, ey, gemma, extra_json) VALUES (?, ?, ?, ?, ?, ?, ?)",
                (ts, e_mask, m_mask, ex, ey, gemma, json.dumps(extra or {})),
            )
            self._sample_counter += 1
            if self._sample_counter % 500 == 0:
                self._conn.execute(
                    "DELETE FROM io_samples WHERE id NOT IN (SELECT id FROM io_samples ORDER BY id DESC LIMIT ?)",
                    (self.max_samples,),
                )
            self._conn.commit()

    def get_history(self, seconds: float = 120.0, max_points: int = 600) -> List[Dict[str, Any]]:
        since = time.time() - max(5.0, float(seconds))
        with self._lock:
            rows = self._conn.execute(
                "SELECT ts, e_mask, m_mask, ex, ey, gemma, extra_json FROM io_samples WHERE ts >= ? ORDER BY ts ASC",
                (since,),
            ).fetchall()

        total = len(rows)
        if total == 0:
            return []

        step = max(1, total // max(50, max_points))
        selected = rows[::step]
        if selected[-1]["ts"] != rows[-1]["ts"]:
            selected.append(rows[-1])

        result = []
        for r in selected:
            result.append(
                {
                    "ts": r["ts"],
                    "e_mask": r["e_mask"],
                    "m_mask": r["m_mask"],
                    "ex": r["ex"],
                    "ey": r["ey"],
                    "gemma": r["gemma"],
                    "extra": json.loads(r["extra_json"] or "{}"),
                }
            )
        return result

    def export_csv(self, seconds: float = 600.0) -> str:
        since = time.time() - max(5.0, float(seconds))
        with self._lock:
            rows = self._conn.execute(
                "SELECT ts, e_mask, m_mask, ex, ey, gemma FROM io_samples WHERE ts >= ? ORDER BY ts ASC",
                (since,),
            ).fetchall()

        buf = io.StringIO()
        writer = csv.writer(buf, delimiter=";")
        writer.writerow(
            [
                "timestamp_iso",
                "timestamp_epoch",
                "gemma",
                "EX",
                "EY",
                "E1", "E2", "E3", "E4", "E5", "E6", "E7", "E8",
                "M1", "M2", "M3", "M4",
            ]
        )
        for r in rows:
            ts = r["ts"]
            iso = time.strftime("%Y-%m-%dT%H:%M:%S", time.localtime(ts)) + f".{int((ts % 1) * 1000):03d}"
            em = r["e_mask"]
            mm = r["m_mask"]
            e_bits = [(em >> i) & 1 for i in range(8)]
            m_vals = [(mm >> (i * 2)) & 3 for i in range(4)]
            writer.writerow([iso, f"{ts:.3f}", r["gemma"], r["ex"], r["ey"], *e_bits, *m_vals])
        return buf.getvalue()

    # ------------------------------------------------------------------
    # Journal d'alarmes (ISA-18.2)
    # ------------------------------------------------------------------
    def insert_alarm_event(
        self,
        rule_id: str,
        name: str,
        severity: str,
        state: str,
        message: str,
        raised_ts: float,
    ) -> int:
        with self._lock:
            cur = self._conn.execute(
                """
                INSERT INTO alarm_events (rule_id, name, severity, state, message, raised_ts)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (rule_id, name, severity, state, message, raised_ts),
            )
            self._conn.commit()
            return int(cur.lastrowid)

    def update_alarm_event(
        self,
        event_id: int,
        state: str,
        ack_ts: Optional[float] = None,
        cleared_ts: Optional[float] = None,
        ack_by: Optional[str] = None,
    ) -> None:
        with self._lock:
            self._conn.execute(
                """
                UPDATE alarm_events
                SET state = ?,
                    ack_ts = COALESCE(?, ack_ts),
                    cleared_ts = COALESCE(?, cleared_ts),
                    ack_by = COALESCE(?, ack_by)
                WHERE id = ?
                """,
                (state, ack_ts, cleared_ts, ack_by, event_id),
            )
            self._conn.commit()

    def get_alarm_history(self, limit: int = 150) -> List[Dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                """
                SELECT id, rule_id, name, severity, state, message, raised_ts, ack_ts, cleared_ts, ack_by
                FROM alarm_events
                ORDER BY raised_ts DESC
                LIMIT ?
                """,
                (limit,),
            ).fetchall()
        return [dict(r) for r in rows]

    def get_alarm_pareto(self, limit: int = 10) -> List[Dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                """
                SELECT rule_id, name, severity, COUNT(*) AS count
                FROM alarm_events
                GROUP BY rule_id, name, severity
                ORDER BY count DESC
                LIMIT ?
                """,
                (limit,),
            ).fetchall()
        return [dict(r) for r in rows]

    def clear_alarm_history(self) -> None:
        with self._lock:
            self._conn.execute("DELETE FROM alarm_events WHERE state = 'NORMAL'")
            self._conn.commit()

    # ------------------------------------------------------------------
    # Recettes
    # ------------------------------------------------------------------
    def list_recipes(self) -> List[Dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT id, name, description, tags_json, updated_ts FROM recipes ORDER BY name ASC"
            ).fetchall()
        out = []
        for r in rows:
            out.append(
                {
                    "id": r["id"],
                    "name": r["name"],
                    "description": r["description"],
                    "tags": json.loads(r["tags_json"] or "{}"),
                    "updated_ts": r["updated_ts"],
                }
            )
        return out

    def get_recipe(self, recipe_id: str) -> Optional[Dict[str, Any]]:
        with self._lock:
            r = self._conn.execute(
                "SELECT id, name, description, tags_json, updated_ts FROM recipes WHERE id = ?",
                (recipe_id,),
            ).fetchone()
        if not r:
            return None
        return {
            "id": r["id"],
            "name": r["name"],
            "description": r["description"],
            "tags": json.loads(r["tags_json"] or "{}"),
            "updated_ts": r["updated_ts"],
        }

    def save_recipe(self, recipe_id: str, name: str, description: str, tags: Dict[str, Any]) -> Dict[str, Any]:
        now = time.time()
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO recipes (id, name, description, tags_json, updated_ts)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                    name = excluded.name,
                    description = excluded.description,
                    tags_json = excluded.tags_json,
                    updated_ts = excluded.updated_ts
                """,
                (recipe_id, name, description, json.dumps(tags), now),
            )
            self._conn.commit()
        return {"id": recipe_id, "name": name, "description": description, "tags": tags, "updated_ts": now}

    def delete_recipe(self, recipe_id: str) -> bool:
        with self._lock:
            cur = self._conn.execute("DELETE FROM recipes WHERE id = ?", (recipe_id,))
            self._conn.commit()
            return cur.rowcount > 0

    # ------------------------------------------------------------------
    # Synoptiques FT-View (Projets multi-vues JSON persistés en SQLite)
    # ------------------------------------------------------------------
    def list_synoptics(self) -> List[Dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT id, name, description, payload_json, updated_ts FROM synoptics ORDER BY updated_ts DESC"
            ).fetchall()
        out = []
        for r in rows:
            out.append(
                {
                    "id": r["id"],
                    "name": r["name"],
                    "description": r["description"],
                    "payload": json.loads(r["payload_json"] or "{}"),
                    "updated_ts": r["updated_ts"],
                }
            )
        return out

    def get_synoptic(self, synoptic_id: str) -> Optional[Dict[str, Any]]:
        with self._lock:
            r = self._conn.execute(
                "SELECT id, name, description, payload_json, updated_ts FROM synoptics WHERE id = ?",
                (synoptic_id,),
            ).fetchone()
        if not r:
            return None
        return {
            "id": r["id"],
            "name": r["name"],
            "description": r["description"],
            "payload": json.loads(r["payload_json"] or "{}"),
            "updated_ts": r["updated_ts"],
        }

    def save_synoptic(
        self,
        synoptic_id: str,
        name: str,
        description: str,
        payload: Dict[str, Any],
    ) -> Dict[str, Any]:
        now = time.time()
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO synoptics (id, name, description, payload_json, updated_ts)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                    name = excluded.name,
                    description = excluded.description,
                    payload_json = excluded.payload_json,
                    updated_ts = excluded.updated_ts
                """,
                (synoptic_id, name, description, json.dumps(payload), now),
            )
            self._conn.commit()
        return {
            "id": synoptic_id,
            "name": name,
            "description": description,
            "payload": payload,
            "updated_ts": now,
        }

    def delete_synoptic(self, synoptic_id: str) -> bool:
        with self._lock:
            cur = self._conn.execute("DELETE FROM synoptics WHERE id = ?", (synoptic_id,))
            self._conn.commit()
            return cur.rowcount > 0

    def close(self) -> None:
        with self._lock:
            self._conn.close()
