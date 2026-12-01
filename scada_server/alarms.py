"""
Moteur d'Alarmes Industriel conforme ISA-18.2.
Cycle de vie : NORMAL -> UNACK_ACTIVE -> ACK_ACTIVE -> NORMAL (ou UNACK_RTN si disparue avant acquittement).
"""

from __future__ import annotations

import time
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional

from .historian import ScadaHistorian


SEVERITY_ORDER = {"CRITICAL": 0, "HIGH": 1, "MEDIUM": 2, "INFO": 3}


@dataclass
class AlarmRule:
    id: str
    name: str
    severity: str  # CRITICAL | HIGH | MEDIUM | INFO
    kind: str  # estop | analog_gt | analog_lt | inputs_both | tag_true | forced_any | hw_watchdog
    params: Dict[str, Any] = field(default_factory=dict)
    delay_ms: int = 0
    enabled: bool = True
    message: str = ""

    def to_dict(self) -> Dict[str, Any]:
        return {
            "id": self.id,
            "name": self.name,
            "severity": self.severity,
            "kind": self.kind,
            "params": dict(self.params),
            "delay_ms": self.delay_ms,
            "enabled": self.enabled,
            "message": self.message,
        }


@dataclass
class ActiveAlarmInstance:
    event_id: int
    rule_id: str
    name: str
    severity: str
    state: str  # UNACK_ACTIVE | ACK_ACTIVE | UNACK_RTN
    message: str
    raised_ts: float
    ack_ts: Optional[float] = None
    cleared_ts: Optional[float] = None
    ack_by: Optional[str] = None

    def to_dict(self) -> Dict[str, Any]:
        return {
            "id": self.event_id,
            "rule_id": self.rule_id,
            "name": self.name,
            "severity": self.severity,
            "state": self.state,
            "message": self.message,
            "raised_ts": self.raised_ts,
            "ack_ts": self.ack_ts,
            "cleared_ts": self.cleared_ts,
            "ack_by": self.ack_by,
        }


def default_alarm_rules() -> List[AlarmRule]:
    return [
        AlarmRule(
            id="ALM_ESTOP",
            name="Arrêt d'Urgence SCADA (D1)",
            severity="CRITICAL",
            kind="estop",
            delay_ms=0,
            enabled=True,
            message="Coupure générale des sorties M1..M4 enclenchée par l'opérateur.",
        ),
        AlarmRule(
            id="ALM_EX_HIGH",
            name="Seuil Haut Analogique EX",
            severity="HIGH",
            kind="analog_gt",
            params={"channel": "EX", "threshold": 850},
            delay_ms=800,
            enabled=True,
            message="Valeur EX supérieure au seuil haut (850).",
        ),
        AlarmRule(
            id="ALM_EX_LOW",
            name="Seuil Bas Analogique EX",
            severity="MEDIUM",
            kind="analog_lt",
            params={"channel": "EX", "threshold": 80},
            delay_ms=1000,
            enabled=True,
            message="Valeur EX inférieure au seuil bas (80) — rupture fil ou niveau vide.",
        ),
        AlarmRule(
            id="ALM_CONFLICT_E2E3",
            name="Discordance Fins de Course E2 & E3",
            severity="CRITICAL",
            kind="inputs_both",
            params={"a": "E2", "b": "E3"},
            delay_ms=250,
            enabled=True,
            message="Capteurs opposés E2 et E3 actifs simultanément — vérifier câblage.",
        ),
        AlarmRule(
            id="ALM_PLC_ALARM",
            name="Alarme Programme Automate (bAlarme)",
            severity="HIGH",
            kind="tag_true",
            params={"tag": "PLC_PRG.bAlarme"},
            delay_ms=0,
            enabled=True,
            message="Le programme automate signale une condition d'alarme (PLC_PRG.bAlarme).",
        ),
        AlarmRule(
            id="ALM_FORCED_IO",
            name="Forçage E/S Maintenance Actif",
            severity="INFO",
            kind="forced_any",
            delay_ms=0,
            enabled=True,
            message="Au moins une entrée, sortie ou dérive analogique est forcée manuellement.",
        ),
    ]


class AlarmEngine:
    """Évalue périodiquement les règles et gère les transitions ISA-18.2."""

    def __init__(self, historian: ScadaHistorian):
        self.historian = historian
        self.rules: Dict[str, AlarmRule] = {r.id: r for r in default_alarm_rules()}
        self.active: Dict[str, ActiveAlarmInstance] = {}
        self._pending_since: Dict[str, float] = {}

    def evaluate(self, snapshot: Dict[str, Any], now: Optional[float] = None) -> bool:
        """Évalue toutes les règles sur le snapshot courant. Retourne True si l'état a changé."""
        now = now or time.time()
        changed = False

        for rule in list(self.rules.values()):
            cond = self._check_rule(rule, snapshot) if rule.enabled else False
            inst = self.active.get(rule.id)

            if cond:
                if rule.id not in self._pending_since:
                    self._pending_since[rule.id] = now
                elapsed_ms = (now - self._pending_since[rule.id]) * 1000.0

                if elapsed_ms >= rule.delay_ms:
                    if inst is None:
                        msg = self._format_message(rule, snapshot)
                        ev_id = self.historian.insert_alarm_event(
                            rule_id=rule.id,
                            name=rule.name,
                            severity=rule.severity,
                            state="UNACK_ACTIVE",
                            message=msg,
                            raised_ts=now,
                        )
                        self.active[rule.id] = ActiveAlarmInstance(
                            event_id=ev_id,
                            rule_id=rule.id,
                            name=rule.name,
                            severity=rule.severity,
                            state="UNACK_ACTIVE",
                            message=msg,
                            raised_ts=now,
                        )
                        changed = True
                    elif inst.state == "UNACK_RTN":
                        # Réapparition avant acquittement -> redevient UNACK_ACTIVE
                        inst.state = "UNACK_ACTIVE"
                        inst.cleared_ts = None
                        self.historian.update_alarm_event(inst.event_id, state="UNACK_ACTIVE")
                        changed = True
            else:
                self._pending_since.pop(rule.id, None)
                if inst is not None:
                    if inst.state == "ACK_ACTIVE":
                        inst.cleared_ts = now
                        self.historian.update_alarm_event(inst.event_id, state="NORMAL", cleared_ts=now)
                        del self.active[rule.id]
                        changed = True
                    elif inst.state == "UNACK_ACTIVE":
                        # ISA-18.2 : disparue mais non acquittée -> UNACK_RTN
                        inst.state = "UNACK_RTN"
                        inst.cleared_ts = now
                        self.historian.update_alarm_event(inst.event_id, state="UNACK_RTN", cleared_ts=now)
                        changed = True

        return changed

    def _check_rule(self, rule: AlarmRule, snap: Dict[str, Any]) -> bool:
        k = rule.kind
        p = rule.params
        inputs = snap.get("inputs", {})
        analog = snap.get("analog", {})
        tags = snap.get("tags", {})

        if k == "estop":
            return bool(snap.get("estop", False))
        if k == "analog_gt":
            ch = str(p.get("channel", "EX")).upper()
            thr = float(p.get("threshold", 850))
            return float(analog.get(ch, 0)) > thr
        if k == "analog_lt":
            ch = str(p.get("channel", "EX")).upper()
            thr = float(p.get("threshold", 100))
            return float(analog.get(ch, 0)) < thr
        if k == "inputs_both":
            a = str(p.get("a", "E2")).upper()
            b = str(p.get("b", "E3")).upper()
            return bool(inputs.get(a, False)) and bool(inputs.get(b, False))
        if k == "input_true":
            ch = str(p.get("input", "E1")).upper()
            return bool(inputs.get(ch, False))
        if k == "tag_true":
            tag = str(p.get("tag", ""))
            return bool(tags.get(tag, False))
        if k == "forced_any":
            return bool(snap.get("has_forces", False))
        if k == "hw_watchdog":
            return bool(snap.get("hw_error", False))
        return False

    @staticmethod
    def _format_message(rule: AlarmRule, snap: Dict[str, Any]) -> str:
        if rule.message:
            if rule.kind in ("analog_gt", "analog_lt"):
                ch = str(rule.params.get("channel", "EX")).upper()
                val = snap.get("analog", {}).get(ch, 0)
                thr = rule.params.get("threshold", 0)
                return f"{rule.message} (actuel: {ch}={val}, seuil={thr})"
            return rule.message
        return rule.name

    def acknowledge(self, rule_id: str, operator: str = "Opérateur SCADA") -> bool:
        inst = self.active.get(rule_id)
        if not inst:
            return False
        now = time.time()
        inst.ack_ts = now
        inst.ack_by = operator
        if inst.state == "UNACK_ACTIVE":
            inst.state = "ACK_ACTIVE"
            self.historian.update_alarm_event(inst.event_id, state="ACK_ACTIVE", ack_ts=now, ack_by=operator)
            return True
        if inst.state == "UNACK_RTN":
            self.historian.update_alarm_event(inst.event_id, state="NORMAL", ack_ts=now, ack_by=operator)
            del self.active[rule_id]
            return True
        return False

    def acknowledge_all(self, operator: str = "Opérateur SCADA") -> int:
        count = 0
        for rid in list(self.active.keys()):
            if self.acknowledge(rid, operator=operator):
                count += 1
        return count

    def upsert_rule(self, data: Dict[str, Any]) -> Dict[str, Any]:
        rid = str(data.get("id") or f"ALM_CUSTOM_{int(time.time())}").strip().upper().replace(" ", "_")
        existing = self.rules.get(rid)
        rule = AlarmRule(
            id=rid,
            name=str(data.get("name") or (existing.name if existing else rid)),
            severity=str(data.get("severity") or (existing.severity if existing else "MEDIUM")).upper(),
            kind=str(data.get("kind") or (existing.kind if existing else "analog_gt")),
            params=dict(data.get("params") if data.get("params") is not None else (existing.params if existing else {})),
            delay_ms=int(data.get("delay_ms") if data.get("delay_ms") is not None else (existing.delay_ms if existing else 0)),
            enabled=bool(data.get("enabled") if data.get("enabled") is not None else (existing.enabled if existing else True)),
            message=str(data.get("message") if data.get("message") is not None else (existing.message if existing else "")),
        )
        if rule.severity not in SEVERITY_ORDER:
            rule.severity = "MEDIUM"
        self.rules[rid] = rule
        return rule.to_dict()

    def delete_rule(self, rule_id: str) -> bool:
        if rule_id not in self.rules:
            return False
        del self.rules[rule_id]
        inst = self.active.pop(rule_id, None)
        if inst:
            self.historian.update_alarm_event(inst.event_id, state="NORMAL", cleared_ts=time.time())
        return True

    def list_rules(self) -> List[Dict[str, Any]]:
        return [r.to_dict() for r in self.rules.values()]

    def list_active(self) -> List[Dict[str, Any]]:
        items = sorted(
            self.active.values(),
            key=lambda a: (
                0 if a.state.startswith("UNACK") else 1,
                SEVERITY_ORDER.get(a.severity, 9),
                -a.raised_ts,
            ),
        )
        return [a.to_dict() for a in items]
