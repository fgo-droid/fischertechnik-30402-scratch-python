/**
 * Passerelle Node.js sans état pour le Serveur MCP :
 * Lit un objet JSON sur stdin et exécute les moteurs CEI 61131-3 du dépôt :
 *   - action: "compile_st"      -> compile & simule du Structured Text via codesys_studio/st_engine.js
 *   - action: "validate_fbd"    -> valide, simule un graphe FBD et génère/compile le ST équivalent
 *   - action: "validate_ladder" -> valide et simule un programme Ladder depuis ladder_studio_30402.html
 *   - action: "list_presets"    -> liste les presets FBD et Ladder disponibles
 */
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
const { compileProject, PLCRuntime } = require("../codesys_studio/st_engine.js");
const { FBDRuntime, generateStructuredText, BLOCK_CATALOG } = require("../fbd_studio/fbd_engine.js");
const { FBD_PRESETS } = require("../fbd_studio/fbd_presets.js");

function makeMockElement() {
  return {
    innerHTML: "",
    textContent: "",
    className: "",
    value: "",
    title: "",
    id: "",
    dataset: {},
    style: { cssText: "" },
    classList: { toggle() {}, add() {}, remove() {} },
    appendChild() {},
    addEventListener() {},
  };
}

function loadLadderApi() {
  const htmlPath = path.join(ROOT_DIR, "ladder_studio_30402.html");
  const html = fs.readFileSync(htmlPath, "utf8");
  const m = html.match(/<script>([\s\S]*?)<\/script>/);
  if (!m) throw new Error("Bloc <script> introuvable dans ladder_studio_30402.html");
  const elemCache = new Map();
  const doc = {
    getElementById(id) {
      if (!elemCache.has(id)) elemCache.set(id, makeMockElement());
      return elemCache.get(id);
    },
    createElement() {
      return makeMockElement();
    },
  };
  const win = {};
  const sandbox = {
    window: win,
    document: doc,
    location: { protocol: "file:", host: "" },
    navigator: {},
    performance: { now: () => 0 },
    setInterval: () => 0,
    clearInterval: () => {},
    setTimeout: () => 0,
    clearTimeout: () => {},
    alert: () => {},
    console,
  };
  vm.runInNewContext(m[1], sandbox, { filename: "ladder_studio_30402.html" });
  if (!win.__LADDER_API__) throw new Error("API __LADDER_API__ non exposée par ladder_studio_30402.html");
  return win.__LADDER_API__;
}

function runCompileST(req) {
  const pous = Array.isArray(req.pous) && req.pous.length
    ? req.pous.map((p) => ({ ...p, decl: p.decl ?? p.declaration ?? "" }))
    : [
        {
          kind: "PROGRAM",
          name: req.program_name || "PLC_PRG",
          decl: req.decl || req.declaration || "PROGRAM PLC_PRG\nVAR\nEND_VAR",
          body: req.body || "",
        },
      ];

  const comp = compileProject({ pous });
  if (!comp.ok) {
    return {
      ok: false,
      errors: (comp.errors || []).map((e) => ({
        pouName: e.pouName,
        section: e.section,
        line: e.line,
        message: e.message || String(e),
      })),
    };
  }

  const cycles = Math.max(0, Math.min(500, Number(req.test_cycles ?? 10)));
  const dtMs = Math.max(10, Math.min(1000, Number(req.dt_ms ?? 50)));
  const runtime = new PLCRuntime(comp.compiled);

  // Injecter entrées de test si fournies
  const inObj = req.inputs || {};
  for (let i = 1; i <= 8; i++) {
    const k = `E${i}`;
    if (inObj[k] !== undefined) runtime.io[k] = Boolean(inObj[k]);
  }
  const anaObj = req.analog || {};
  if (anaObj.EX !== undefined) runtime.io.EX = Number(anaObj.EX);
  if (anaObj.EY !== undefined) runtime.io.EY = Number(anaObj.EY);

  for (let c = 0; c < cycles; c++) {
    const stepRes = runtime.stepCycle(dtMs);
    if (!stepRes.ok) {
      const e = stepRes.error || {};
      return {
        ok: false,
        compiled: true,
        runtime_error: {
          pouName: e.pouName,
          section: e.section,
          line: e.line,
          message: e.message || String(e),
        },
        cycles_run: c,
      };
    }
  }

  const variables = {};
  for (const p of runtime.listBindablePaths()) {
    if (!p.startsWith("IO.")) {
      variables[p] = runtime.getVarByPath(p);
    }
  }

  return {
    ok: true,
    compiled: true,
    cycles_run: cycles,
    dt_ms: dtMs,
    io: {
      E1: runtime.io.E1, E2: runtime.io.E2, E3: runtime.io.E3, E4: runtime.io.E4,
      E5: runtime.io.E5, E6: runtime.io.E6, E7: runtime.io.E7, E8: runtime.io.E8,
      EX: runtime.io.EX, EY: runtime.io.EY,
      M1: runtime.io.M1, M2: runtime.io.M2, M3: runtime.io.M3, M4: runtime.io.M4,
    },
    variables,
  };
}

function runValidateFBD(req) {
  const graph = req.graph;
  if (!graph || !Array.isArray(graph.blocks) || !Array.isArray(graph.wires)) {
    return { ok: false, error: "Le graphe FBD doit contenir les tableaux 'blocks' et 'wires'." };
  }

  const unknownBlocks = graph.blocks
    .filter((b) => !BLOCK_CATALOG[b.type])
    .map((b) => `${b.id}:${b.type}`);
  if (unknownBlocks.length) {
    return { ok: false, error: `Types de blocs inconnus : ${unknownBlocks.join(", ")}` };
  }

  const rt = new FBDRuntime(graph);
  const cycles = Math.max(1, Math.min(500, Number(req.test_cycles ?? 10)));
  const dtMs = Math.max(10, Math.min(1000, Number(req.dt_ms ?? 50)));
  let lastRes = { motors: [0, 0, 0, 0], tags: {} };
  for (let c = 0; c < cycles; c++) {
    lastRes = rt.step(dtMs, {
      inputs: req.inputs || {},
      analog: req.analog || { EX: 500, EY: 500 },
      tags: req.tags || {},
    });
  }

  const st = generateStructuredText(graph, req.program_name || "PLC_PRG");
  const comp = compileProject({
    pous: [{ kind: "PROGRAM", name: req.program_name || "PLC_PRG", decl: st.declaration, body: st.body }],
  });

  return {
    ok: true,
    block_count: graph.blocks.length,
    wire_count: graph.wires.length,
    cycles_run: cycles,
    motors: lastRes.motors,
    published_tags: lastRes.tags,
    generated_st: st.fullCode,
    st_compile_ok: comp.ok,
    st_compile_errors: comp.ok ? [] : comp.errors,
  };
}

function runValidateLadder(req) {
  const api = loadLadderApi();
  const VALID_COND_TYPES = new Set(["XIC", "XIO", "ONS", "OSR", "OSF", ...api.CMP_TYPES, "LIM", "BRANCH"]);
  const VALID_OUT_TYPES = new Set(["OTE", "OTL", "OTU", ...api.TIMER_TYPES, ...api.COUNTER_TYPES, "RES", "MOV", "CLR"]);
  const validAddrs = new Set(api.ADDRESS_CATALOG.map((a) => a.addr));

  let rungs;
  if (req.preset) {
    if (!api.PRESET_PROGRAMS[req.preset]) {
      return {
        ok: false,
        error: `Preset Ladder inconnu '${req.preset}'. Disponibles : ${Object.keys(api.PRESET_PROGRAMS).join(", ")}`,
      };
    }
    api.loadPreset(req.preset);
    rungs = api.getState().rungs;
  } else if (Array.isArray(req.rungs) && req.rungs.length > 0) {
    rungs = req.rungs;
  } else {
    return { ok: false, error: "Fournissez 'preset' (ex: 'or_branch', 'timers_cmp') ou un tableau 'rungs' non vide." };
  }

  const errors = [];
  const validateCondition = (c, loc) => {
    if (!c || typeof c !== "object") {
      errors.push(`${loc}: condition invalide`);
      return;
    }
    if (!VALID_COND_TYPES.has(c.type)) {
      errors.push(`${loc}: type de condition inconnu '${c.type}'`);
      return;
    }
    if (c.type === "BRANCH") {
      if (!Array.isArray(c.branches) || c.branches.length < 2) {
        errors.push(`${loc}: une branche BST doit contenir au moins 2 jambes`);
        return;
      }
      c.branches.forEach((leg, li) => {
        if (!Array.isArray(leg) || leg.length === 0) {
          errors.push(`${loc}.leg[${li}]: jambe vide`);
        } else {
          leg.forEach((sub, si) => validateCondition(sub, `${loc}.leg[${li}][${si}]`));
        }
      });
      return;
    }
    if (!validAddrs.has(c.addr)) {
      errors.push(`${loc} (${c.type}): adresse inconnue '${c.addr}'`);
    } else if (!api.allowedKinds(c.type).includes(api.addrKind(c.addr))) {
      errors.push(`${loc} (${c.type}): adresse '${c.addr}' incompatible avec l'instruction ${c.type}`);
    }
  };

  rungs.forEach((r, rIdx) => {
    if (!r || !Array.isArray(r.conditions) || !Array.isArray(r.outputs)) {
      errors.push(`Rung ${rIdx}: doit contenir les tableaux 'conditions' et 'outputs'`);
      return;
    }
    r.conditions.forEach((c, ci) => validateCondition(c, `Rung ${rIdx}.cond[${ci}]`));
    r.outputs.forEach((o, oi) => {
      if (!o || !VALID_OUT_TYPES.has(o.type)) {
        errors.push(`Rung ${rIdx}.out[${oi}]: type de sortie inconnu '${o && o.type}'`);
        return;
      }
      if (!validAddrs.has(o.addr)) {
        errors.push(`Rung ${rIdx}.out[${oi}] (${o.type}): adresse inconnue '${o.addr}'`);
      } else if (!api.allowedKinds(o.type).includes(api.addrKind(o.addr))) {
        errors.push(`Rung ${rIdx}.out[${oi}] (${o.type}): adresse '${o.addr}' incompatible avec l'instruction ${o.type}`);
      }
    });
  });

  if (errors.length) {
    return { ok: false, errors };
  }

  if (!req.preset) {
    api.setRungs(rungs);
  }
  const verifyRes = typeof api.verifyProgram === "function"
    ? api.verifyProgram()
    : { ok: true, errors: [], warnings: [] };
  api.setPlcRun(true);

  let totalCycles = 0;
  const defaultDtMs = Math.max(1, Math.min(5000, Number(req.dt_ms ?? 50)));
  if (Array.isArray(req.steps) && req.steps.length > 0) {
    for (const st of req.steps) {
      if (st.inputs) api.setInputs(st.inputs);
      if (st.analog) api.setAnalog(st.analog);
      if (st.tags && typeof st.tags === "object") {
        for (const [k, v] of Object.entries(st.tags)) api.applyScadaTagWrite(k, v);
      }
      const n = Math.max(1, Math.min(500, Number(st.cycles ?? 1)));
      const dtSec = Math.max(0, Number(st.dt_ms ?? defaultDtMs) / 1000);
      for (let i = 0; i < n; i++) {
        api.stepLadderScan(dtSec);
        totalCycles++;
      }
    }
  } else {
    if (req.inputs) api.setInputs(req.inputs);
    if (req.analog) api.setAnalog(req.analog);
    if (req.tags && typeof req.tags === "object") {
      for (const [k, v] of Object.entries(req.tags)) api.applyScadaTagWrite(k, v);
    }
    const cycles = Math.max(1, Math.min(500, Number(req.test_cycles ?? 10)));
    const dtSec = defaultDtMs / 1000;
    for (let i = 0; i < cycles; i++) {
      api.stepLadderScan(dtSec);
      totalCycles++;
    }
  }

  const state = api.getState();
  return {
    ok: true,
    preset: req.preset || null,
    rung_count: state.rungs.length,
    cycles_run: totalCycles,
    motors: state.motors,
    outputsO0: state.outputsO0,
    binaryB3: state.binaryB3,
    wordI1: state.wordI1,
    wordO0: state.wordO0,
    wordB3: state.wordB3,
    timersT4: state.timersT4.map((t, i) => ({ addr: `T4:${i}`, pre: t.pre, acc: t.acc, base: t.base, en: t.en, tt: t.tt, dn: t.dn })),
    countersC5: state.countersC5.map((c, i) => ({ addr: `C5:${i}`, pre: c.pre, acc: c.acc, cu: c.cu, cd: c.cd, dn: c.dn })),
    analogN7: state.analogN7,
    tags: state.tags,
    rungs_energized: state.rungs.map((r) => Boolean(r._energized)),
    warnings: verifyRes.warnings || [],
  };
}

function runListPresets() {
  const ladderApi = loadLadderApi();
  return {
    ok: true,
    fbd_presets: FBD_PRESETS.map((p) => ({
      id: p.id,
      name: p.name,
      description: p.description,
      simModel: p.simModel,
      block_count: p.blocks.length,
      wire_count: p.wires.length,
    })),
    fbd_block_types: Object.keys(BLOCK_CATALOG),
    ladder_presets: Object.entries(ladderApi.PRESET_PROGRAMS).map(([id, rungs]) => ({
      id,
      rung_count: rungs.length,
      summary: (rungs[0] && rungs[0].comment) || id,
    })),
    ladder_tabs: ladderApi.PALETTE_TABS.map((t) => ({
      name: t.name,
      instructions: t.items.filter((x) => x !== "|"),
    })),
    ladder_instructions: Object.keys(ladderApi.PALETTE_INSTR),
  };
}

const raw = fs.readFileSync(0, "utf8");
try {
  const req = JSON.parse(raw || "{}");
  let out;
  if (req.action === "compile_st") out = runCompileST(req);
  else if (req.action === "validate_fbd") out = runValidateFBD(req);
  else if (req.action === "validate_ladder") out = runValidateLadder(req);
  else if (req.action === "list_presets") out = runListPresets();
  else out = { ok: false, error: `Action inconnue : ${req.action}` };
  process.stdout.write(JSON.stringify(out));
} catch (err) {
  process.stdout.write(JSON.stringify({ ok: false, error: String(err && err.message ? err.message : err) }));
  process.exitCode = 1;
}
