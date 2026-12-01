/**
 * FBD Studio Educatif & Pro — Moteur Function Block Diagram (CEI 61131-3)
 * Compatible Navigateur (window.FBDEngine) et Node.js (module.exports)
 *
 * Blocs supportés :
 *  - Entrées/Constantes : IN_BOOL, IN_ANALOG, CONST
 *  - Sorties            : OUT_MOTOR, OUT_LAMP, OUT_TAG
 *  - Logique            : AND, OR, XOR, NOT, SR, RS, R_TRIG, F_TRIG
 *  - Temps / Comptage   : TON, TOF, TP, CTU
 *  - Analogique / Pro   : CMP, HYST, SCALE, MOV_AVG, PID
 *
 * Inclut également un générateur de code Structured Text (IEC 61131-3)
 * directement compilable par codesys_studio/st_engine.js.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.FBDEngine = factory();
  }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const BLOCK_CATALOG = {
    IN_BOOL: {
      cat: "Entrées",
      label: "Entrée Digitale",
      short: "IN BOOL",
      color: "#10b981",
      inputs: [],
      outputs: [{ id: "Q", label: "Q", type: "BOOL" }],
      defaultParams: { source: "E1" }, // E1..E8 ou nom de tag SCADA
    },
    IN_ANALOG: {
      cat: "Entrées",
      label: "Entrée Analogique / Tag",
      short: "IN NUM",
      color: "#38bdf8",
      inputs: [],
      outputs: [{ id: "VAL", label: "VAL", type: "REAL" }],
      defaultParams: { source: "EX" }, // EX, EY ou PLC_PRG.nConsigne
    },
    CONST: {
      cat: "Entrées",
      label: "Constante",
      short: "CONST",
      color: "#64748b",
      inputs: [],
      outputs: [{ id: "VAL", label: "VAL", type: "REAL" }],
      defaultParams: { value: 600 },
    },
    OUT_MOTOR: {
      cat: "Sorties",
      label: "Moteur 30 402 (2 sens)",
      short: "MOTEUR",
      color: "#f59e0b",
      inputs: [
        { id: "FWD", label: "DROITE", type: "BOOL" },
        { id: "REV", label: "GAUCHE", type: "BOOL" },
      ],
      outputs: [],
      defaultParams: { target: "M1" }, // M1..M4
    },
    OUT_LAMP: {
      cat: "Sorties",
      label: "Lampe / Vanne / LED",
      short: "SORTIE",
      color: "#f59e0b",
      inputs: [{ id: "EN", label: "MARCHE", type: "BOOL" }],
      outputs: [],
      defaultParams: { target: "M2" }, // M1..M4
    },
    OUT_TAG: {
      cat: "Sorties",
      label: "Tag SCADA (Publication)",
      short: "TAG",
      color: "#a855f7",
      inputs: [{ id: "IN", label: "IN", type: "ANY" }],
      outputs: [],
      defaultParams: { tag: "PLC_PRG.bAlarme" },
    },
    AND: {
      cat: "Logique",
      label: "Porte ET (AND)",
      short: "& AND",
      color: "#3b82f6",
      inputs: [
        { id: "IN1", label: "IN1", type: "BOOL" },
        { id: "IN2", label: "IN2", type: "BOOL" },
      ],
      outputs: [{ id: "Q", label: "Q", type: "BOOL" }],
      defaultParams: {},
    },
    OR: {
      cat: "Logique",
      label: "Porte OU (OR)",
      short: "≥1 OR",
      color: "#3b82f6",
      inputs: [
        { id: "IN1", label: "IN1", type: "BOOL" },
        { id: "IN2", label: "IN2", type: "BOOL" },
      ],
      outputs: [{ id: "Q", label: "Q", type: "BOOL" }],
      defaultParams: {},
    },
    XOR: {
      cat: "Logique",
      label: "OU Exclusif (XOR)",
      short: "=1 XOR",
      color: "#3b82f6",
      inputs: [
        { id: "IN1", label: "IN1", type: "BOOL" },
        { id: "IN2", label: "IN2", type: "BOOL" },
      ],
      outputs: [{ id: "Q", label: "Q", type: "BOOL" }],
      defaultParams: {},
    },
    NOT: {
      cat: "Logique",
      label: "Inverseur (NOT)",
      short: "NOT",
      color: "#3b82f6",
      inputs: [{ id: "IN", label: "IN", type: "BOOL" }],
      outputs: [{ id: "Q", label: "Q", type: "BOOL" }],
      defaultParams: {},
    },
    SR: {
      cat: "Mémoire",
      label: "Bascule SR (Set prio.)",
      short: "SR",
      color: "#6366f1",
      inputs: [
        { id: "S1", label: "S1", type: "BOOL" },
        { id: "R", label: "R", type: "BOOL" },
      ],
      outputs: [{ id: "Q1", label: "Q1", type: "BOOL" }],
      defaultParams: {},
    },
    RS: {
      cat: "Mémoire",
      label: "Bascule RS (Reset prio.)",
      short: "RS",
      color: "#6366f1",
      inputs: [
        { id: "S", label: "S", type: "BOOL" },
        { id: "R1", label: "R1", type: "BOOL" },
      ],
      outputs: [{ id: "Q1", label: "Q1", type: "BOOL" }],
      defaultParams: {},
    },
    R_TRIG: {
      cat: "Mémoire",
      label: "Front Montant (R_TRIG)",
      short: "R_TRIG",
      color: "#6366f1",
      inputs: [{ id: "CLK", label: "CLK", type: "BOOL" }],
      outputs: [{ id: "Q", label: "Q", type: "BOOL" }],
      defaultParams: {},
    },
    F_TRIG: {
      cat: "Mémoire",
      label: "Front Descendant (F_TRIG)",
      short: "F_TRIG",
      color: "#6366f1",
      inputs: [{ id: "CLK", label: "CLK", type: "BOOL" }],
      outputs: [{ id: "Q", label: "Q", type: "BOOL" }],
      defaultParams: {},
    },
    TON: {
      cat: "Temps & Comptage",
      label: "Temporisateur Retard (TON)",
      short: "TON",
      color: "#0ea5e9",
      inputs: [{ id: "IN", label: "IN", type: "BOOL" }],
      outputs: [
        { id: "Q", label: "Q", type: "BOOL" },
        { id: "ET", label: "ET (ms)", type: "REAL" },
      ],
      defaultParams: { ptMs: 2000 },
    },
    TOF: {
      cat: "Temps & Comptage",
      label: "Tempo Retard Arrêt (TOF)",
      short: "TOF",
      color: "#0ea5e9",
      inputs: [{ id: "IN", label: "IN", type: "BOOL" }],
      outputs: [
        { id: "Q", label: "Q", type: "BOOL" },
        { id: "ET", label: "ET (ms)", type: "REAL" },
      ],
      defaultParams: { ptMs: 2000 },
    },
    TP: {
      cat: "Temps & Comptage",
      label: "Impulsion Calibrée (TP)",
      short: "TP",
      color: "#0ea5e9",
      inputs: [{ id: "IN", label: "IN", type: "BOOL" }],
      outputs: [
        { id: "Q", label: "Q", type: "BOOL" },
        { id: "ET", label: "ET (ms)", type: "REAL" },
      ],
      defaultParams: { ptMs: 1500 },
    },
    CTU: {
      cat: "Temps & Comptage",
      label: "Compteur (CTU)",
      short: "CTU",
      color: "#0ea5e9",
      inputs: [
        { id: "CU", label: "CU", type: "BOOL" },
        { id: "R", label: "R", type: "BOOL" },
      ],
      outputs: [
        { id: "Q", label: "Q", type: "BOOL" },
        { id: "CV", label: "CV", type: "REAL" },
      ],
      defaultParams: { pv: 5 },
    },
    CMP: {
      cat: "Analogique & Régul.",
      label: "Comparateur (CMP)",
      short: "CMP",
      color: "#14b8a6",
      inputs: [
        { id: "IN1", label: "IN1", type: "REAL" },
        { id: "IN2", label: "IN2", type: "REAL" },
      ],
      outputs: [{ id: "Q", label: "Q", type: "BOOL" }],
      defaultParams: { op: ">", fallbackIn2: 500 }, // >, >=, <, <=, ==
    },
    HYST: {
      cat: "Analogique & Régul.",
      label: "Hystérésis / Thermostat",
      short: "HYST",
      color: "#14b8a6",
      inputs: [
        { id: "PV", label: "PV", type: "REAL" },
        { id: "SP", label: "SP", type: "REAL" },
      ],
      outputs: [
        { id: "Q_LOW", label: "CHAUFFE/REMPL.", type: "BOOL" },
        { id: "Q_HIGH", label: "REFROID./VID.", type: "BOOL" },
      ],
      defaultParams: { sp: 600, band: 40 },
    },
    SCALE: {
      cat: "Analogique & Régul.",
      label: "Mise à l'échelle (SCALE)",
      short: "SCALE",
      color: "#14b8a6",
      inputs: [{ id: "IN", label: "IN", type: "REAL" }],
      outputs: [{ id: "OUT", label: "OUT", type: "REAL" }],
      defaultParams: { inMin: 0, inMax: 1000, outMin: 0, outMax: 100 },
    },
    MOV_AVG: {
      cat: "Analogique & Régul.",
      label: "Filtre Moyenne Glissante",
      short: "MOV_AVG",
      color: "#14b8a6",
      inputs: [{ id: "IN", label: "IN", type: "REAL" }],
      outputs: [{ id: "OUT", label: "OUT", type: "REAL" }],
      defaultParams: { window: 8 },
    },
    PID: {
      cat: "Analogique & Régul.",
      label: "Régulateur PID Industriel",
      short: "PID",
      color: "#ec4899",
      inputs: [
        { id: "SP", label: "SP (Consigne)", type: "REAL" },
        { id: "PV", label: "PV (Mesure)", type: "REAL" },
        { id: "EN", label: "AUTO", type: "BOOL" },
      ],
      outputs: [
        { id: "OUT", label: "OUT (%)", type: "REAL" },
        { id: "UP", label: "CMD +", type: "BOOL" },
        { id: "DN", label: "CMD -", type: "BOOL" },
        { id: "ERR", label: "ERR", type: "REAL" },
      ],
      defaultParams: {
        kp: 0.45,
        ki: 0.08,
        kd: 0.12,
        deadband: 12,
        pwmPeriodMs: 1000,
        spDefault: 600,
      },
    },
  };

  function clamp(v, lo, hi) {
    return Math.min(hi, Math.max(lo, v));
  }

  /**
   * Tri topologique des blocs (tolère les boucles de rétroaction façon automate PLC).
   */
  function topologicalOrder(blocks, wires) {
    const byId = new Map(blocks.map((b) => [b.id, b]));
    const inDeg = new Map(blocks.map((b) => [b.id, 0]));
    const adj = new Map(blocks.map((b) => [b.id, []]));

    for (const w of wires) {
      if (!byId.has(w.fromBlock) || !byId.has(w.toBlock) || w.fromBlock === w.toBlock) continue;
      adj.get(w.fromBlock).push(w.toBlock);
      inDeg.set(w.toBlock, (inDeg.get(w.toBlock) || 0) + 1);
    }

    // Priorité d'ordre visuel (gauche -> droite, haut -> bas) pour un déterminisme total
    const cmpPos = (a, b) => (a.x - b.x) || (a.y - b.y);
    const queue = blocks.filter((b) => inDeg.get(b.id) === 0).sort(cmpPos);
    const order = [];
    const visited = new Set();

    while (queue.length > 0) {
      const cur = queue.shift();
      if (visited.has(cur.id)) continue;
      visited.add(cur.id);
      order.push(cur);
      for (const nxtId of adj.get(cur.id)) {
        const d = inDeg.get(nxtId) - 1;
        inDeg.set(nxtId, d);
        if (d <= 0 && !visited.has(nxtId)) {
          queue.push(byId.get(nxtId));
          queue.sort(cmpPos);
        }
      }
    }

    // Blocs restants dans des boucles de rétroaction -> évalués de gauche à droite avec la mémoire t-1
    if (order.length < blocks.length) {
      const rest = blocks.filter((b) => !visited.has(b.id)).sort(cmpPos);
      for (const b of rest) order.push(b);
    }
    return order;
  }

  class FBDRuntime {
    constructor(graph) {
      this.setGraph(graph || { blocks: [], wires: [] });
    }

    setGraph(graph) {
      this.blocks = (graph.blocks || []).map((b) => ({
        ...b,
        params: { ...(BLOCK_CATALOG[b.type]?.defaultParams || {}), ...(b.params || {}) },
      }));
      this.wires = (graph.wires || []).map((w) => ({ ...w }));
      this.order = topologicalOrder(this.blocks, this.wires);
      this.reset();
    }

    reset() {
      this.state = {};     // Mémoire interne par bloc (timers, compteurs, PID, buffers...)
      this.outputs = {};   // Sorties courantes { [blockId]: { [portId]: value } }
      this.wireValues = {};// Valeurs courantes par wire.id
      this.motors = [0, 0, 0, 0];
      this.publishedTags = {};
      this.cycleCount = 0;

      for (const b of this.blocks) {
        this.outputs[b.id] = {};
        const def = BLOCK_CATALOG[b.type];
        if (def) {
          for (const out of def.outputs) {
            this.outputs[b.id][out.id] = out.type === "BOOL" ? false : 0;
          }
        }
      }
    }

    _getInputValue(blockId, portId, fallback) {
      const wire = this.wires.find((w) => w.toBlock === blockId && w.toPort === portId);
      if (!wire) return fallback;
      const srcOuts = this.outputs[wire.fromBlock];
      if (!srcOuts || srcOuts[wire.fromPort] === undefined) return fallback;
      const val = srcOuts[wire.fromPort];
      this.wireValues[wire.id] = val;
      return val;
    }

    _hasWireTo(blockId, portId) {
      return this.wires.some((w) => w.toBlock === blockId && w.toPort === portId);
    }

    /**
     * Exécute un cycle de scan automate (typiquement dtMs = 50 ms).
     * @param {number} dtMs
     * @param {{ inputs: Record<string,boolean>, analog: Record<string,number>, tags?: Record<string,any> }} io
     */
    step(dtMs, io) {
      this.cycleCount += 1;
      const dt = Math.max(0.001, dtMs / 1000.0);
      const inputs = (io && io.inputs) || {};
      const analog = (io && io.analog) || {};
      const externalTags = (io && io.tags) || {};

      const motorFwd = [false, false, false, false];
      const motorRev = [false, false, false, false];
      const pubTags = {};

      for (const b of this.order) {
        const p = b.params || {};
        const st = this.state[b.id] || (this.state[b.id] = {});
        const out = this.outputs[b.id] || (this.outputs[b.id] = {});

        switch (b.type) {
          case "IN_BOOL": {
            const src = String(p.source || "E1");
            if (/^E[1-8]$/.test(src)) out.Q = Boolean(inputs[src]);
            else out.Q = Boolean(externalTags[src]);
            break;
          }
          case "IN_ANALOG": {
            const src = String(p.source || "EX");
            if (src === "EX" || src === "EY") out.VAL = Number(analog[src] ?? 0);
            else out.VAL = Number(externalTags[src] ?? 0);
            break;
          }
          case "CONST": {
            out.VAL = Number(p.value ?? 0);
            break;
          }
          case "AND": {
            const a = Boolean(this._getInputValue(b.id, "IN1", false));
            const c = Boolean(this._getInputValue(b.id, "IN2", false));
            out.Q = a && c;
            break;
          }
          case "OR": {
            const a = Boolean(this._getInputValue(b.id, "IN1", false));
            const c = Boolean(this._getInputValue(b.id, "IN2", false));
            out.Q = a || c;
            break;
          }
          case "XOR": {
            const a = Boolean(this._getInputValue(b.id, "IN1", false));
            const c = Boolean(this._getInputValue(b.id, "IN2", false));
            out.Q = a !== c;
            break;
          }
          case "NOT": {
            const a = Boolean(this._getInputValue(b.id, "IN", false));
            out.Q = !a;
            break;
          }
          case "SR": {
            const s1 = Boolean(this._getInputValue(b.id, "S1", false));
            const r = Boolean(this._getInputValue(b.id, "R", false));
            if (s1) st.q = true;
            else if (r) st.q = false;
            out.Q1 = Boolean(st.q);
            break;
          }
          case "RS": {
            const s = Boolean(this._getInputValue(b.id, "S", false));
            const r1 = Boolean(this._getInputValue(b.id, "R1", false));
            if (r1) st.q = false;
            else if (s) st.q = true;
            out.Q1 = Boolean(st.q);
            break;
          }
          case "R_TRIG": {
            const clk = Boolean(this._getInputValue(b.id, "CLK", false));
            out.Q = clk && !Boolean(st.prev);
            st.prev = clk;
            break;
          }
          case "F_TRIG": {
            const clk = Boolean(this._getInputValue(b.id, "CLK", false));
            out.Q = !clk && Boolean(st.prev);
            st.prev = clk;
            break;
          }
          case "TON": {
            const inp = Boolean(this._getInputValue(b.id, "IN", false));
            const pt = Math.max(0, Number(p.ptMs ?? 2000));
            if (inp) {
              st.et = Math.min(pt, (st.et || 0) + dtMs);
              out.Q = st.et >= pt;
            } else {
              st.et = 0;
              out.Q = false;
            }
            out.ET = Math.round(st.et);
            break;
          }
          case "TOF": {
            const inp = Boolean(this._getInputValue(b.id, "IN", false));
            const pt = Math.max(0, Number(p.ptMs ?? 2000));
            if (inp) {
              st.et = 0;
              st.armed = true;
              out.Q = true;
            } else if (st.armed) {
              st.et = Math.min(pt, (st.et || 0) + dtMs);
              out.Q = st.et < pt;
              if (st.et >= pt) st.armed = false;
            } else {
              out.Q = false;
            }
            out.ET = Math.round(st.et || 0);
            break;
          }
          case "TP": {
            const inp = Boolean(this._getInputValue(b.id, "IN", false));
            const pt = Math.max(0, Number(p.ptMs ?? 1500));
            if (inp && !st.prevIn && !st.active) {
              st.active = true;
              st.et = 0;
            }
            st.prevIn = inp;
            if (st.active) {
              st.et = (st.et || 0) + dtMs;
              if (st.et >= pt) {
                st.active = false;
                st.et = pt;
                out.Q = false;
              } else {
                out.Q = true;
              }
            } else {
              if (!inp) st.et = 0;
              out.Q = false;
            }
            out.ET = Math.round(st.et || 0);
            break;
          }
          case "CTU": {
            const cu = Boolean(this._getInputValue(b.id, "CU", false));
            const r = Boolean(this._getInputValue(b.id, "R", false));
            const pv = Math.max(1, Number(p.pv ?? 5));
            if (r) {
              st.cv = 0;
            } else if (cu && !st.prevCu) {
              st.cv = (st.cv || 0) + 1;
            }
            st.prevCu = cu;
            out.CV = st.cv || 0;
            out.Q = out.CV >= pv;
            break;
          }
          case "CMP": {
            const v1 = Number(this._getInputValue(b.id, "IN1", 0));
            const v2 = this._hasWireTo(b.id, "IN2")
              ? Number(this._getInputValue(b.id, "IN2", 0))
              : Number(p.fallbackIn2 ?? 500);
            const op = p.op || ">";
            if (op === ">") out.Q = v1 > v2;
            else if (op === ">=") out.Q = v1 >= v2;
            else if (op === "<") out.Q = v1 < v2;
            else if (op === "<=") out.Q = v1 <= v2;
            else if (op === "==") out.Q = Math.abs(v1 - v2) < 1e-6;
            else out.Q = v1 > v2;
            break;
          }
          case "HYST": {
            const pv = Number(this._getInputValue(b.id, "PV", 0));
            const sp = this._hasWireTo(b.id, "SP")
              ? Number(this._getInputValue(b.id, "SP", Number(p.sp ?? 600)))
              : Number(p.sp ?? 600);
            const band = Math.max(1, Number(p.band ?? 40));
            const half = band / 2;
            if (pv < sp - half) {
              st.low = true;
              st.high = false;
            } else if (pv > sp + half) {
              st.low = false;
              st.high = true;
            } else if (st.low && pv >= sp) {
              st.low = false;
            } else if (st.high && pv <= sp) {
              st.high = false;
            }
            out.Q_LOW = Boolean(st.low);
            out.Q_HIGH = Boolean(st.high);
            break;
          }
          case "SCALE": {
            const v = Number(this._getInputValue(b.id, "IN", 0));
            const inMin = Number(p.inMin ?? 0);
            const inMax = Number(p.inMax ?? 1000);
            const outMin = Number(p.outMin ?? 0);
            const outMax = Number(p.outMax ?? 100);
            const span = inMax - inMin || 1;
            const ratio = (v - inMin) / span;
            out.OUT = Math.round((outMin + ratio * (outMax - outMin)) * 10) / 10;
            break;
          }
          case "MOV_AVG": {
            const v = Number(this._getInputValue(b.id, "IN", 0));
            const win = clamp(Math.round(Number(p.window ?? 8)), 1, 50);
            if (!Array.isArray(st.buf)) st.buf = [];
            st.buf.push(v);
            while (st.buf.length > win) st.buf.shift();
            const avg = st.buf.reduce((a, c) => a + c, 0) / st.buf.length;
            out.OUT = Math.round(avg * 10) / 10;
            break;
          }
          case "PID": {
            const sp = this._hasWireTo(b.id, "SP")
              ? Number(this._getInputValue(b.id, "SP", Number(p.spDefault ?? 600)))
              : Number(p.spDefault ?? 600);
            const pv = Number(this._getInputValue(b.id, "PV", 0));
            const en = this._hasWireTo(b.id, "EN")
              ? Boolean(this._getInputValue(b.id, "EN", true))
              : true;

            const kp = Number(p.kp ?? 0.45);
            const ki = Number(p.ki ?? 0.08);
            const kd = Number(p.kd ?? 0.12);
            const deadband = Math.max(0, Number(p.deadband ?? 12));
            const pwmPeriod = Math.max(200, Number(p.pwmPeriodMs ?? 1000));

            const err = sp - pv;
            if (!en) {
              st.integral = 0;
              st.prevErr = err;
              st.pwmPhase = 0;
              out.OUT = 0;
              out.UP = false;
              out.DN = false;
              out.ERR = Math.round(err * 10) / 10;
            } else {
              const pTerm = kp * err;
              const prevErr = st.prevErr !== undefined ? st.prevErr : err;
              const dTerm = kd * ((err - prevErr) / dt);
              st.prevErr = err;

              // Intégrale avec anti-windup (clamping)
              const nextIntegral = clamp((st.integral || 0) + ki * err * dt, -100, 100);
              const rawOut = pTerm + nextIntegral + dTerm;
              const clampedOut = clamp(rawOut, -100, 100);
              // Anti-windup : on fige l'intégrale si saturé dans le même sens
              if (Math.abs(rawOut) < 100 || (rawOut * err < 0)) {
                st.integral = nextIntegral;
              }

              // Sortie 3-points / PWM temporel pour actionneurs tout-ou-rien 30 402 (pompe / vanne)
              st.pwmPhase = ((st.pwmPhase || 0) + dtMs) % pwmPeriod;
              const duty = Math.abs(clampedOut) / 100.0;
              const pwmHigh = duty >= 0.95 ? true : (duty <= 0.05 ? false : (st.pwmPhase < duty * pwmPeriod));

              out.OUT = Math.round(clampedOut * 10) / 10;
              out.ERR = Math.round(err * 10) / 10;
              out.UP = err > deadband && clampedOut > 0 && pwmHigh;
              out.DN = err < -deadband && clampedOut < 0 && pwmHigh;
              st.lastP = Math.round(pTerm * 10) / 10;
              st.lastI = Math.round((st.integral || 0) * 10) / 10;
              st.lastD = Math.round(dTerm * 10) / 10;
            }
            break;
          }
          case "OUT_MOTOR": {
            const idx = Math.max(0, Math.min(3, Number(String(p.target || "M1").replace("M", "")) - 1));
            const fwd = Boolean(this._getInputValue(b.id, "FWD", false));
            const rev = Boolean(this._getInputValue(b.id, "REV", false));
            if (fwd) motorFwd[idx] = true;
            if (rev) motorRev[idx] = true;
            break;
          }
          case "OUT_LAMP": {
            const idx = Math.max(0, Math.min(3, Number(String(p.target || "M2").replace("M", "")) - 1));
            const en = Boolean(this._getInputValue(b.id, "EN", false));
            if (en) motorFwd[idx] = true;
            break;
          }
          case "OUT_TAG": {
            const tagName = String(p.tag || "FBD.Out").trim();
            const val = this._getInputValue(b.id, "IN", false);
            if (tagName) pubTags[tagName] = val;
            break;
          }
        }
      }

      // Mettre à jour les valeurs de tous les fils (y compris boucles)
      for (const w of this.wires) {
        const src = this.outputs[w.fromBlock];
        this.wireValues[w.id] = src ? src[w.fromPort] : false;
      }

      for (let i = 0; i < 4; i++) {
        if (motorFwd[i] && !motorRev[i]) this.motors[i] = 2;
        else if (motorRev[i] && !motorFwd[i]) this.motors[i] = 1;
        else this.motors[i] = 0;
      }

      this.publishedTags = pubTags;
      return {
        motors: this.motors.slice(),
        tags: pubTags,
      };
    }
  }

  // ===========================================================================
  // GÉNÉRATEUR DE CODE STRUCTURED TEXT (IEC 61131-3 — COMPATIBLE CODESYS)
  // ===========================================================================
  function sanitizeIdent(id) {
    return String(id).replace(/[^A-Za-z0-9_]/g, "_");
  }

  function generateStructuredText(graph, programName = "PLC_PRG") {
    const blocks = (graph.blocks || []).map((b) => ({
      ...b,
      params: { ...(BLOCK_CATALOG[b.type]?.defaultParams || {}), ...(b.params || {}) },
    }));
    const wires = graph.wires || [];
    const order = topologicalOrder(blocks, wires);

    const varDecls = [];
    const bodyLines = [];
    const wireExprMap = new Map(); // `${blockId}.${portId}` -> ST expression

    const getIn = (blockId, portId, fallback) => {
      const w = wires.find((x) => x.toBlock === blockId && x.toPort === portId);
      if (!w) return fallback;
      return wireExprMap.get(`${w.fromBlock}.${w.fromPort}`) || fallback;
    };

    // Pré-déclaration des variables d'état et sorties pour supporter l'ordre topologique
    for (const b of order) {
      const id = sanitizeIdent(b.id);
      const p = b.params;
      if (b.type === "IN_BOOL") {
        const src = String(p.source || "E1");
        if (/^E[1-8]$/.test(src)) {
          wireExprMap.set(`${b.id}.Q`, `IO.${src}`);
        } else {
          const v = sanitizeIdent(src.split(".").pop() || id);
          varDecls.push(`  ${v} : BOOL := TRUE;`);
          wireExprMap.set(`${b.id}.Q`, v);
        }
      } else if (b.type === "IN_ANALOG") {
        const src = String(p.source || "EX");
        if (src === "EX" || src === "EY") {
          wireExprMap.set(`${b.id}.VAL`, `IO.${src}`);
        } else {
          const v = sanitizeIdent(src.split(".").pop() || id);
          varDecls.push(`  ${v} : INT := 600;`);
          wireExprMap.set(`${b.id}.VAL`, v);
        }
      } else if (b.type === "CONST") {
        wireExprMap.set(`${b.id}.VAL`, String(Number(p.value ?? 0)));
      } else if (["AND", "OR", "XOR", "NOT", "CMP"].includes(b.type)) {
        varDecls.push(`  b_${id} : BOOL;`);
        wireExprMap.set(`${b.id}.Q`, `b_${id}`);
      } else if (["SR", "RS"].includes(b.type)) {
        varDecls.push(`  fb_${id} : ${b.type};`);
        wireExprMap.set(`${b.id}.Q1`, `fb_${id}.Q1`);
      } else if (["R_TRIG", "F_TRIG"].includes(b.type)) {
        varDecls.push(`  fb_${id} : ${b.type};`);
        wireExprMap.set(`${b.id}.Q`, `fb_${id}.Q`);
      } else if (["TON", "TOF", "TP"].includes(b.type)) {
        varDecls.push(`  fb_${id} : ${b.type};`);
        wireExprMap.set(`${b.id}.Q`, `fb_${id}.Q`);
        wireExprMap.set(`${b.id}.ET`, `fb_${id}.ET`);
      } else if (b.type === "CTU") {
        varDecls.push(`  fb_${id} : CTU;`);
        wireExprMap.set(`${b.id}.Q`, `fb_${id}.Q`);
        wireExprMap.set(`${b.id}.CV`, `fb_${id}.CV`);
      } else if (b.type === "HYST") {
        varDecls.push(`  b_${id}_Low : BOOL;`);
        varDecls.push(`  b_${id}_High : BOOL;`);
        wireExprMap.set(`${b.id}.Q_LOW`, `b_${id}_Low`);
        wireExprMap.set(`${b.id}.Q_HIGH`, `b_${id}_High`);
      } else if (b.type === "SCALE" || b.type === "MOV_AVG") {
        varDecls.push(`  r_${id} : REAL;`);
        wireExprMap.set(`${b.id}.OUT`, `r_${id}`);
      } else if (b.type === "PID") {
        varDecls.push(`  r_${id}_Err : REAL;`);
        varDecls.push(`  r_${id}_Int : REAL := 0.0;`);
        varDecls.push(`  r_${id}_PrevErr : REAL := 0.0;`);
        varDecls.push(`  r_${id}_Out : REAL := 0.0;`);
        varDecls.push(`  b_${id}_Up : BOOL;`);
        varDecls.push(`  b_${id}_Dn : BOOL;`);
        wireExprMap.set(`${b.id}.OUT`, `r_${id}_Out`);
        wireExprMap.set(`${b.id}.ERR`, `r_${id}_Err`);
        wireExprMap.set(`${b.id}.UP`, `b_${id}_Up`);
        wireExprMap.set(`${b.id}.DN`, `b_${id}_Dn`);
      } else if (b.type === "OUT_TAG") {
        const tag = sanitizeIdent(String(p.tag || id).split(".").pop());
        varDecls.push(`  ${tag} : BOOL;`);
      }
    }

    // Dédoublonner les déclarations VAR par nom
    const seenVar = new Set();
    const uniqueDecls = varDecls.filter((line) => {
      const m = line.trim().match(/^([A-Za-z0-9_]+)/);
      if (!m || seenVar.has(m[1])) return false;
      seenVar.add(m[1]);
      return true;
    });

    // Génération des instructions ST dans l'ordre topologique
    for (const b of order) {
      const id = sanitizeIdent(b.id);
      const p = b.params;
      if (b.type === "AND") {
        bodyLines.push(`b_${id} := ${getIn(b.id, "IN1", "FALSE")} AND ${getIn(b.id, "IN2", "FALSE")};`);
      } else if (b.type === "OR") {
        bodyLines.push(`b_${id} := ${getIn(b.id, "IN1", "FALSE")} OR ${getIn(b.id, "IN2", "FALSE")};`);
      } else if (b.type === "XOR") {
        bodyLines.push(`b_${id} := ${getIn(b.id, "IN1", "FALSE")} XOR ${getIn(b.id, "IN2", "FALSE")};`);
      } else if (b.type === "NOT") {
        bodyLines.push(`b_${id} := NOT ${getIn(b.id, "IN", "FALSE")};`);
      } else if (b.type === "SR") {
        bodyLines.push(`fb_${id}(SET1 := ${getIn(b.id, "S1", "FALSE")}, RESET := ${getIn(b.id, "R", "FALSE")});`);
      } else if (b.type === "RS") {
        bodyLines.push(`fb_${id}(SET := ${getIn(b.id, "S", "FALSE")}, RESET1 := ${getIn(b.id, "R1", "FALSE")});`);
      } else if (b.type === "R_TRIG" || b.type === "F_TRIG") {
        bodyLines.push(`fb_${id}(CLK := ${getIn(b.id, "CLK", "FALSE")});`);
      } else if (["TON", "TOF", "TP"].includes(b.type)) {
        bodyLines.push(`fb_${id}(IN := ${getIn(b.id, "IN", "FALSE")}, PT := T#${Math.round(p.ptMs ?? 2000)}ms);`);
      } else if (b.type === "CTU") {
        bodyLines.push(`fb_${id}(CU := ${getIn(b.id, "CU", "FALSE")}, RESET := ${getIn(b.id, "R", "FALSE")}, PV := ${Math.round(p.pv ?? 5)});`);
      } else if (b.type === "CMP") {
        const op = p.op === "==" ? "=" : (p.op || ">");
        bodyLines.push(`b_${id} := ${getIn(b.id, "IN1", "0")} ${op} ${getIn(b.id, "IN2", String(p.fallbackIn2 ?? 500))};`);
      } else if (b.type === "HYST") {
        const pv = getIn(b.id, "PV", "0");
        const sp = getIn(b.id, "SP", String(p.sp ?? 600));
        const half = Math.round((p.band ?? 40) / 2);
        bodyLines.push(`IF ${pv} < (${sp} - ${half}) THEN`);
        bodyLines.push(`  b_${id}_Low := TRUE; b_${id}_High := FALSE;`);
        bodyLines.push(`ELSIF ${pv} > (${sp} + ${half}) THEN`);
        bodyLines.push(`  b_${id}_Low := FALSE; b_${id}_High := TRUE;`);
        bodyLines.push(`END_IF;`);
      } else if (b.type === "SCALE") {
        const inp = getIn(b.id, "IN", "0");
        const span = (p.inMax ?? 1000) - (p.inMin ?? 0) || 1;
        const outSpan = (p.outMax ?? 100) - (p.outMin ?? 0);
        bodyLines.push(`r_${id} := ${p.outMin ?? 0} + ((${inp} - ${p.inMin ?? 0}) * ${outSpan}) / ${span};`);
      } else if (b.type === "MOV_AVG") {
        const inp = getIn(b.id, "IN", "0");
        const alpha = (1 / Math.max(1, Number(p.window ?? 8))).toFixed(3);
        bodyLines.push(`r_${id} := r_${id} + (${inp} - r_${id}) * ${alpha};`);
      } else if (b.type === "PID") {
        const sp = getIn(b.id, "SP", String(p.spDefault ?? 600));
        const pv = getIn(b.id, "PV", "0");
        const en = getIn(b.id, "EN", "TRUE");
        bodyLines.push(`(* Régulateur PID ${id} *)`);
        bodyLines.push(`r_${id}_Err := ${sp} - ${pv};`);
        bodyLines.push(`IF ${en} THEN`);
        bodyLines.push(`  r_${id}_Int := r_${id}_Int + (${Number(p.ki ?? 0.08)} * r_${id}_Err * 0.05);`);
        bodyLines.push(`  r_${id}_Out := (${Number(p.kp ?? 0.45)} * r_${id}_Err) + r_${id}_Int + (${Number(p.kd ?? 0.12)} * (r_${id}_Err - r_${id}_PrevErr) / 0.05);`);
        bodyLines.push(`  r_${id}_PrevErr := r_${id}_Err;`);
        bodyLines.push(`  b_${id}_Up := (r_${id}_Err > ${Number(p.deadband ?? 12)}) AND (r_${id}_Out > 0.0);`);
        bodyLines.push(`  b_${id}_Dn := (r_${id}_Err < -${Number(p.deadband ?? 12)}) AND (r_${id}_Out < 0.0);`);
        bodyLines.push(`ELSE`);
        bodyLines.push(`  r_${id}_Out := 0.0; b_${id}_Up := FALSE; b_${id}_Dn := FALSE;`);
        bodyLines.push(`END_IF;`);
      } else if (b.type === "OUT_MOTOR") {
        const m = String(p.target || "M1");
        const fwd = getIn(b.id, "FWD", "FALSE");
        const rev = getIn(b.id, "REV", "FALSE");
        bodyLines.push(`IF ${fwd} AND NOT ${rev} THEN`);
        bodyLines.push(`  IO.${m} := M_DROITE;`);
        bodyLines.push(`ELSIF ${rev} AND NOT ${fwd} THEN`);
        bodyLines.push(`  IO.${m} := M_GAUCHE;`);
        bodyLines.push(`ELSE`);
        bodyLines.push(`  IO.${m} := M_STOP;`);
        bodyLines.push(`END_IF;`);
      } else if (b.type === "OUT_LAMP") {
        const m = String(p.target || "M2");
        const en = getIn(b.id, "EN", "FALSE");
        bodyLines.push(`IF ${en} THEN IO.${m} := M_MARCHE; ELSE IO.${m} := M_STOP; END_IF;`);
      } else if (b.type === "OUT_TAG") {
        const tag = sanitizeIdent(String(p.tag || id).split(".").pop());
        bodyLines.push(`${tag} := ${getIn(b.id, "IN", "FALSE")};`);
      }
    }

    return {
      declaration: `PROGRAM ${programName}\nVAR\n${uniqueDecls.join("\n")}\nEND_VAR`,
      body: bodyLines.join("\n"),
      fullCode: `PROGRAM ${programName}\nVAR\n${uniqueDecls.join("\n")}\nEND_VAR\n\n${bodyLines.join("\n")}\nEND_PROGRAM`,
    };
  }

  return {
    BLOCK_CATALOG,
    FBDRuntime,
    topologicalOrder,
    generateStructuredText,
  };
});
