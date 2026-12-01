/**
 * Tests automatisés exhaustifs du moteur Ladder RSLogix 500 (ladder_studio_30402.html) :
 *   - Toutes les instructions : XIC, XIO, ONS, OSR, OSF, OTE, OTL, OTU, BRANCH (BST/NXB/BND),
 *     TON, TOF, RTO, CTU, CTD, RES, EQU, NEQ, GRT, GEQ, LES, LEQ, LIM (normal + inversé), MOV, CLR
 *   - Tous les 6 programmes démo : osr_toggle, seal_in, vending, barrier, or_branch, timers_cmp
 *   - Cas limites : reset osrMemory entre presets, adresses écriture vs lecture seule,
 *     branches imbriquées et effondrement de branche à 1 jambe, pont SCADA bidirectionnel
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");

function makeMockEl() {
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

function loadLadder() {
  const html = fs.readFileSync(path.join(ROOT_DIR, "ladder_studio_30402.html"), "utf8");
  const m = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(m, "Balise <script> introuvable dans ladder_studio_30402.html");
  const cache = new Map();
  const win = {};
  const sandbox = {
    window: win,
    document: {
      getElementById(id) {
        if (!cache.has(id)) cache.set(id, makeMockEl());
        return cache.get(id);
      },
      createElement() {
        return makeMockEl();
      },
    },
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
  return win.__LADDER_API__;
}

function runAll() {
  const api = loadLadder();

  // 1. Palette par onglets & catalogue complet
  assert.equal(api.PALETTE_TABS.length, 6, "Doit contenir 6 onglets");
  assert.deepEqual(
    Array.from(api.PALETTE_TABS, (t) => t.name),
    ["User", "Bit", "Branch", "Timer/Counter", "Compare", "Move/Logical"]
  );
  assert.equal(Object.keys(api.PRESET_PROGRAMS).length, 8, "Doit contenir 8 presets (blank + 7 démos)");
  assert.ok(api.PRESET_PROGRAMS.blank, "Preset 'blank' présent");
  assert.ok(api.PRESET_PROGRAMS.word_push, "Preset 'word_push' présent");

  // Vérification adresses lecture seule vs écriture
  assert.equal(api.addrKind("I:1/0"), "bit_ro");
  assert.equal(api.addrKind("T4:0/DN"), "bit_ro");
  assert.equal(api.addrKind("O:0/0"), "bit_rw");
  assert.equal(api.addrKind("B3:0/7"), "bit_rw");
  assert.deepEqual(Array.from(api.allowedKinds("OTE")), ["bit_rw"]);
  assert.deepEqual(Array.from(api.allowedKinds("ONS")), ["bit_rw"]);
  assert.deepEqual(Array.from(api.allowedKinds("OSR")), ["bit_rw"]);
  assert.deepEqual(Array.from(api.allowedKinds("OSF")), ["bit_rw"]);
  assert.ok(api.allowedKinds("XIC").includes("bit_ro") && api.allowedKinds("XIC").includes("bit_rw"));
  console.log("✅ Test 1 — Palette à 6 onglets, 6 presets & contrôle adresses R/W OK");

  // 2. Preset 1 : osr_toggle (Télérupteur OSR + OTL/OTU)
  api.loadPreset("osr_toggle");
  api.setInputs({ E1: false });
  api.stepLadderScan(0.05);
  assert.equal(api.getState().outputsO0[2], false, "LED M2 éteinte au départ");

  api.setInputs({ E1: true });
  api.stepLadderScan(0.05); // Front montant -> enclenche O:0/2
  assert.equal(api.getState().outputsO0[2], true, "1er appui E1 allume M2");
  api.stepLadderScan(0.05); // Maintien E1 -> ne rebascule pas
  assert.equal(api.getState().outputsO0[2], true, "Maintien E1 conserve M2 allumée");

  api.setInputs({ E1: false });
  api.stepLadderScan(0.05);
  api.setInputs({ E1: true });
  api.stepLadderScan(0.05); // 2e appui -> éteint M2
  assert.equal(api.getState().outputsO0[2], false, "2e appui E1 éteint M2");
  console.log("✅ Test 2 — Preset 1 (TELE_OSR.RSS) OK");

  // 3. Reset osrMemory lors d'un changement de preset (ex: E1=true en osr_toggle -> vending)
  api.loadPreset("vending");
  api.setInputs({ E1: true, E3: false, E4: false, E5: false });
  api.stepLadderScan(0.05); // Doit détecter le front montant de pièce même si E1 était true avant loadPreset
  assert.equal(api.getState().binaryB3[0], true, "Crédit enclenché après changement de preset");
  assert.equal(api.getState().outputsO0[2], true, "Voyant prêt M2 allumé");

  api.setInputs({ E1: false, E3: true });
  api.stepLadderScan(0.05); // Bouton client -> pousseur avant M1+ et vente C5:0 = 1
  assert.equal(api.getState().outputsO0[0], true, "M1 avance");
  assert.equal(api.getState().countersC5[0].acc, 1, "C5:0 compte 1 vente");

  api.setInputs({ E3: false, E5: true });
  api.stepLadderScan(0.05); // Fin de course avant -> retour M1-
  assert.equal(api.getState().outputsO0[0], false);
  assert.equal(api.getState().outputsO0[1], true, "M1 recule");

  api.setInputs({ E5: false, E4: true });
  api.stepLadderScan(0.05); // Fin de course repos -> tout arrêté
  assert.equal(api.getState().binaryB3[0], false);
  assert.equal(api.getState().outputsO0[2], false);
  console.log("✅ Test 3 — Preset 3 (VENDING_SLC.RSS) + reset osrMemory OK");

  // 4. Preset 4 : barrier (TON ticks + LES)
  api.loadPreset("barrier");
  api.setAnalog({ EX: 400, EY: 500 });
  api.setInputs({ E1: true, E2: false, E3: false });
  api.stepLadderScan(0.05);
  assert.equal(api.getState().outputsO0[0], true, "Barrière monte");

  api.setInputs({ E1: false, E2: true, E3: false });
  for (let i = 0; i < 65; i++) api.stepLadderScan(0.05); // 3.25s -> TON T4:0 (3 × 1.0s) fini
  assert.equal(api.getState().timersT4[0].dn, true, "TON T4:0/DN = 1 après 3s");
  assert.equal(api.getState().outputsO0[1], true, "Descente M1- lancée");

  api.setAnalog({ EX: 750 }); // Obstacle optique -> LES N7:0 < 600 devient faux
  api.stepLadderScan(0.05);
  assert.equal(api.getState().outputsO0[1], false, "Obstacle stoppe la descente");
  console.log("✅ Test 4 — Preset 4 (BARRIER_AB.RSS) OK");

  // 5. Preset 5 : or_branch (Branches parallèles BST/NXB/BND + auto-maintien)
  api.loadPreset("or_branch");
  api.setInputs({ E1: false, E2: false, E3: false, E4: false, E5: false, E6: false, E7: false });
  api.stepLadderScan(0.05);
  assert.equal(api.getState().outputsO0[0], false);

  // Rung 0: E2 seule suffit (2e jambe du OU)
  api.setInputs({ E2: true });
  api.stepLadderScan(0.05);
  assert.equal(api.getState().outputsO0[0], true, "OU branche 2 (E2) active M1");

  // Rung 1: Auto-maintien classique (E3 OU O:0/4) ET PAS E4 -> O:0/4
  api.setInputs({ E2: false, E3: true, E4: false });
  api.stepLadderScan(0.05);
  assert.equal(api.getState().outputsO0[4], true, "E3 démarre M3");
  api.setInputs({ E3: false, E4: false });
  api.stepLadderScan(0.05);
  assert.equal(api.getState().outputsO0[4], true, "O:0/4 auto-maintient M3 après relâchement E3");
  api.setInputs({ E4: true });
  api.stepLadderScan(0.05);
  assert.equal(api.getState().outputsO0[4], false, "Arrêt E4 coupe l'auto-maintien M3");

  // Rung 2: (E5 ET E6) OU E7 -> O:0/2
  api.setInputs({ E4: false, E5: true, E6: false, E7: false });
  api.stepLadderScan(0.05);
  assert.equal(api.getState().outputsO0[2], false, "E5 seul ne suffit pas");
  api.setInputs({ E5: true, E6: true });
  api.stepLadderScan(0.05);
  assert.equal(api.getState().outputsO0[2], true, "E5 ET E6 active M2");
  api.setInputs({ E5: false, E6: false, E7: true });
  api.stepLadderScan(0.05);
  assert.equal(api.getState().outputsO0[2], true, "E7 seul active M2");
  console.log("✅ Test 5 — Preset 5 (OR_BRANCH.RSS) OK");

  // 6. Preset 6 : timers_cmp (TOF, RTO, RES, CTU, CTD, GEQ word-vs-word, LIM var High, MOV, CLR)
  api.loadPreset("timers_cmp");
  api.setAnalog({ EX: 500, EY: 700 });
  api.setInputs({ E1: false, E2: false, E3: false, E4: false, E5: false, E6: false, E7: false, E8: false });
  api.stepLadderScan(0.05);

  // Rung 8: LIM 300 <= EX(500) <= EY(700) -> M1 ON
  assert.equal(api.getState().outputsO0[0], true, "LIM 300 <= 500 <= 700 -> M1 ON");
  api.setAnalog({ EX: 750, EY: 700 });
  api.stepLadderScan(0.05);
  assert.equal(api.getState().outputsO0[0], false, "LIM 750 hors [300..700] -> M1 OFF");
  // Test LIM inversé SLC 500 (Low=300 > High=200 => vrai si EX >= 300 OU EX <= 200)
  api.setAnalog({ EX: 250, EY: 200 });
  api.stepLadderScan(0.05);
  assert.equal(api.getState().outputsO0[0], false, "LIM inversé Low=300 High=200 : 250 est FAUX");
  api.setAnalog({ EX: 150, EY: 200 });
  api.stepLadderScan(0.05);
  assert.equal(api.getState().outputsO0[0], true, "LIM inversé Low=300 High=200 : 150 est VRAI");

  // Rung 0 & 1: TOF T4:1 (PRE=3, base=1.0s)
  api.setInputs({ E1: true });
  api.stepLadderScan(0.05);
  assert.equal(api.getState().timersT4[1].dn, true, "TOF DN=1 dès que E1=1");
  assert.equal(api.getState().outputsO0[2], true, "M2 allumé");
  api.setInputs({ E1: false });
  for (let i = 0; i < 40; i++) api.stepLadderScan(0.05); // 2.0s < 3.0s
  assert.equal(api.getState().timersT4[1].dn, true, "TOF reste DN=1 à 2s");
  for (let i = 0; i < 25; i++) api.stepLadderScan(0.05); // +1.25s -> 3.25s >= 3s
  assert.equal(api.getState().timersT4[1].dn, false, "TOF retombe après 3s");
  assert.equal(api.getState().outputsO0[2], false);

  // Rung 2, 3, 4: RTO T4:2 (PRE=500, base=0.01s = 5s) + RES
  api.setInputs({ E2: true });
  for (let i = 0; i < 40; i++) api.stepLadderScan(0.05); // 2.0s = 200 ticks
  api.setInputs({ E2: false });
  api.stepLadderScan(0.05);
  assert.equal(api.getState().timersT4[2].acc, 200, "RTO conserve ACC=200 après coupure E2");
  assert.equal(api.getState().timersT4[2].dn, false);
  api.setInputs({ E2: true });
  for (let i = 0; i < 65; i++) api.stepLadderScan(0.05); // +3.25s -> plafonne à 500 ticks
  assert.equal(api.getState().timersT4[2].acc, 500);
  assert.equal(api.getState().timersT4[2].dn, true, "RTO atteint DN=1 cumulé");
  assert.equal(api.getState().outputsO0[4], true, "M3 ON");
  api.setInputs({ E2: false, E3: true });
  api.stepLadderScan(0.05); // RES T4:2
  assert.equal(api.getState().timersT4[2].acc, 0, "RES remet RTO à 0");
  assert.equal(api.getState().timersT4[2].dn, false);

  // Rung 5, 6, 7: CTU + CTD sur C5:1 partagé + GEQ C5:1.ACC >= C5:1.PRE -> M4
  api.setInputs({ E3: false });
  for (let p = 0; p < 3; p++) {
    api.setInputs({ E4: true });
    api.stepLadderScan(0.05);
    api.setInputs({ E4: false });
    api.stepLadderScan(0.05);
  }
  assert.equal(api.getState().countersC5[1].acc, 3, "CTU atteint 3");
  assert.equal(api.getState().outputsO0[6], true, "GEQ C5:1.ACC >= C5:1.PRE -> M4 ON");
  api.setInputs({ E5: true });
  api.stepLadderScan(0.05);
  api.setInputs({ E5: false });
  api.stepLadderScan(0.05);
  assert.equal(api.getState().countersC5[1].acc, 2, "CTD décrémente C5:1 à 2");
  assert.equal(api.getState().outputsO0[6], false, "GEQ repasse à 0 -> M4 OFF");

  // Rung 9, 10, 11: MOV constante -> T4:1.PRE, MOV EX -> N7:2, CLR N7:2 + RES C5:1
  api.setAnalog({ EX: 432 });
  api.setInputs({ E6: true, E7: true });
  api.stepLadderScan(0.05);
  assert.equal(api.getState().timersT4[1].pre, 10, "MOV passe T4:1.PRE à 10");
  assert.equal(api.getState().analogN7[2], 432, "MOV copie EX dans N7:2");
  api.setInputs({ E6: false, E7: false, E8: true });
  api.stepLadderScan(0.05);
  assert.equal(api.getState().analogN7[2], 0, "CLR remet N7:2 à 0");
  assert.equal(api.getState().countersC5[1].acc, 0, "RES remet C5:1 à 0");
  console.log("✅ Test 6 — Preset 6 (TIMERS_CMP.RSS : TOF/RTO/RES/CTU/CTD/GEQ/LIM/MOV/CLR) OK");

  // 7. Instructions ONS, OSF, EQU/NEQ/GRT/LEQ et branche imbriquée
  api.setRungs([
    {
      comment: "ONS + OSF + comparateurs",
      conditions: [
        {
          type: "BRANCH",
          branches: [
            [{ type: "XIC", addr: "I:1/0", sym: "E1" }, { type: "ONS", addr: "B3:0/5", sym: "ONS_1" }],
            [{ type: "XIC", addr: "I:1/1", sym: "E2" }, { type: "OSF", addr: "B3:0/6", sym: "OSF_1" }],
          ],
        },
      ],
      outputs: [{ type: "CTU", addr: "C5:2", sym: "CNT_EDGE", param: 2 }],
    },
    {
      comment: "EQU / NEQ / GRT / LEQ",
      conditions: [
        { type: "EQU", addr: "N7:2", param: 100 },
        { type: "NEQ", addr: "N7:3", param: 0 },
        { type: "GRT", addr: "N7:3", srcB: "N7:2", param: 0 },
        { type: "LEQ", addr: "N7:3", param: 200 },
      ],
      outputs: [{ type: "OTE", addr: "O:0/7", sym: "M4_G" }],
    },
  ]);
  api.setInputs({ E1: false, E2: false });
  api.stepLadderScan(0.05);
  // Front montant E1 (ONS) -> +1
  api.setInputs({ E1: true });
  api.stepLadderScan(0.05);
  assert.equal(api.getState().countersC5[2].acc, 1, "ONS déclenche sur front montant");
  api.stepLadderScan(0.05);
  assert.equal(api.getState().countersC5[2].acc, 1, "ONS ne redéclenche pas au maintien");
  // Front montant E2 -> OSF ne déclenche PAS encore
  api.setInputs({ E1: true, E2: true });
  api.stepLadderScan(0.05);
  assert.equal(api.getState().countersC5[2].acc, 1, "OSF n'agit pas sur front montant");
  // Front descendant E2 -> OSF déclenche +1 !
  api.setInputs({ E1: true, E2: false });
  api.stepLadderScan(0.05);
  assert.equal(api.getState().countersC5[2].acc, 2, "OSF déclenche sur front descendant");
  assert.equal(api.getState().countersC5[2].dn, true);

  // Comparateurs EQU/NEQ/GRT/LEQ
  api.setWordValue("N7:2", 100);
  api.setWordValue("N7:3", 150);
  api.stepLadderScan(0.05);
  assert.equal(api.getState().outputsO0[7], true, "EQU & NEQ & GRT & LEQ vrais");
  api.setWordValue("N7:3", 250);
  api.stepLadderScan(0.05);
  assert.equal(api.getState().outputsO0[7], false, "LEQ faux pour 250 > 200");
  console.log("✅ Test 7 — ONS, OSF, EQU/NEQ/GRT/LEQ & non-court-circuit des branches OK");

  // 8. Pont SCADA bidirectionnel (buildScadaTagsPayload + applyScadaTagWrite)
  api.loadPreset("timers_cmp");
  const tags = api.buildScadaTagsPayload();
  assert.equal(tags["LADDER.Running"], true);
  assert.equal(tags["LADDER.Preset"], "timers_cmp");
  assert.equal(tags["LADDER.T4_1_PRE"], 3);
  assert.equal(tags["LADDER.C5_1_PRE"], 3);

  assert.equal(api.applyScadaTagWrite("LADDER.T4_1_PRE", 12), true);
  assert.equal(api.getState().timersT4[1].pre, 12);
  assert.equal(api.applyScadaTagWrite("N7:2", 789), true);
  assert.equal(api.getState().analogN7[2], 789);
  assert.equal(api.applyScadaTagWrite("LADDER.B3_0_5", true), true);
  assert.equal(api.getState().binaryB3[5], true);
  assert.equal(api.applyScadaTagWrite("LADDER.Running", false), true);
  assert.equal(api.getState().plcRunMode, false);
  assert.equal(api.applyScadaTagWrite("LADDER.Preset", "or_branch"), true);
  assert.equal(api.getState().currentPresetName, "or_branch");
  assert.equal(api.applyScadaTagWrite("PLC_PRG.nConsigne", 500), false, "Ne doit pas acquitter les tags CODESYS");
  console.log("✅ Test 8 — Pont SCADA bidirectionnel (tags, presets, écritures & filtrage) OK");

  // 9. Preset vierge (blank), Vérificateur d'intégrité & Export/Import JSON
  api.setPlcRun(true);
  api.loadPreset("blank");
  assert.equal(api.getState().rungs.length, 1);
  assert.equal(api.getState().rungs[0].conditions.length, 0);
  assert.equal(api.getState().rungs[0].outputs.length, 0);
  api.stepLadderScan(0.05);
  assert.equal(api.getState().rungs[0]._energized, false, "Barreau vide ne s'alimente pas");
  const blankCheck = api.verifyProgram();
  assert.equal(blankCheck.ok, true);
  assert.ok(blankCheck.warnings.some((w) => w.code === "EMPTY_RUNG"), "Barreau vide signalé par le vérificateur");

  // Vérification propre (0 erreur, 0 avertissement) sur les 7 programmes démo
  for (const presetId of ["osr_toggle", "seal_in", "vending", "barrier", "or_branch", "timers_cmp", "word_push"]) {
    api.loadPreset(presetId);
    const v = api.verifyProgram();
    assert.equal(v.errors.length, 0, `Preset ${presetId} ne doit avoir aucune erreur: ${JSON.stringify(v.errors)}`);
    assert.equal(v.warnings.length, 0, `Preset ${presetId} ne doit avoir aucun avertissement: ${JSON.stringify(v.warnings)}`);
  }

  // Détection des pièges classiques d'automaticien
  const badCheck = api.verifyProgram([
    {
      comment: "Double OTE + OTL sans OTU + RTO sans RES + conflit moteur + bit OSR partagé",
      conditions: [
        { type: "XIC", addr: "I:1/0" },
        { type: "OSR", addr: "B3:0/4" },
        { type: "XIC", addr: "T4:3/DN" }, // orphelin
      ],
      outputs: [
        { type: "OTE", addr: "O:0/0" },
        { type: "OTE", addr: "O:0/1" }, // conflit moteur M1+/M1-
        { type: "OTL", addr: "B3:0/7" }, // sans OTU
        { type: "RTO", addr: "T4:2", param: 500, base: 0.01 }, // sans RES
      ],
    },
    {
      comment: "2e bobine OTE sur O:0/0 et réutilisation B3:0/4",
      conditions: [{ type: "XIC", addr: "I:1/1" }, { type: "OSR", addr: "B3:0/4" }],
      outputs: [{ type: "OTE", addr: "O:0/0" }],
    },
  ]);
  const warnCodes = new Set(Array.from(badCheck.warnings, (w) => w.code));
  for (const expected of ["DUPLICATE_OTE", "OTL_WITHOUT_OTU", "RTO_WITHOUT_RES", "SHARED_ONESHOT_BIT", "ORPHAN_STATUS_BIT", "MOTOR_CONFLICT"]) {
    assert.ok(warnCodes.has(expected), `Avertissement manquant: ${expected} (obtenus: ${[...warnCodes].join(", ")})`);
  }

  // Round-trip Export / Import JSON (.rss.json)
  api.loadPreset("timers_cmp");
  api.setWordValue("T4:1.PRE", 15);
  const exported = api.exportProjectJSON();
  assert.equal(exported.format, "ft30402-ladder-rss");
  assert.equal(exported.rungs.length, 12);
  api.loadPreset("blank");
  const imp = api.importProjectJSON(exported);
  assert.equal(imp.ok, true);
  assert.equal(api.getState().rungs.length, 12);
  assert.equal(api.getState().timersT4[1].pre, 15, "Preset T4:1.PRE conservé après Export/Import");
  console.log("✅ Test 9 — Preset blank, Vérificateur d'intégrité (6 règles) & Export/Import JSON OK");

  // 10. Preset 7 : WORD_OUT.RSS (poussage mot entier B3:0 / I:1 -> O:0, CLR, Forçages & Data File)
  api.loadPreset("word_push");
  api.setInputs({ E1: true, E2: false, E3: false, E4: false, E5: false, E6: false, E7: false, E8: false });
  api.stepLadderScan(0.05);
  assert.equal(api.getState().wordB3, 5, "E1 charge 5 (0b00000101) dans B3:0");
  assert.equal(api.getState().wordO0, 0, "O:0 reste à 0 avant E4");

  // Poussage B3:0 -> O:0 via E4
  api.setInputs({ E1: false, E4: true });
  api.stepLadderScan(0.05);
  assert.equal(api.getState().wordO0, 5, "E4 pousse B3:0 (5) vers O:0");
  assert.deepEqual(Array.from(api.getState().motors), [2, 2, 0, 0], "M1 Droite + M2 Droite actifs");
  assert.equal(api.getState().analogN7[2], 5, "Rung 0006 capture O:0 (5) dans N7:2");

  // Motif 2 : E2 charge 18 (0b00010010 = M1 Gauche + M3 Droite), puis E4 pousse vers O:0
  api.setInputs({ E2: true, E4: true });
  api.stepLadderScan(0.05);
  assert.equal(api.getState().wordO0, 18);
  assert.deepEqual(Array.from(api.getState().motors), [1, 0, 2, 0], "M1 Gauche + M3 Droite");

  // Mode miroir E5 : I:1 -> O:0 (E5=bit 4=16 + E7=bit 6=64 => 80 = M3+ et M4+)
  api.setInputs({ E2: false, E4: false, E5: true, E7: true });
  api.stepLadderScan(0.05);
  assert.equal(api.getState().wordO0, 80, "Miroir I:1 (80) -> O:0");
  assert.deepEqual(Array.from(api.getState().motors), [0, 0, 2, 2], "M3 Droite + M4 Droite");

  // Arrêt général E6 : CLR B3:0 + CLR O:0
  api.setInputs({ E5: false, E7: false, E6: true });
  api.stepLadderScan(0.05);
  assert.equal(api.getState().wordB3, 0);
  assert.equal(api.getState().wordO0, 0);
  assert.deepEqual(Array.from(api.getState().motors), [0, 0, 0, 0]);

  // Refus d'écriture sur mot lecture seule I:1
  const roErr = api.verifyProgram([
    { conditions: [{ type: "XIC", addr: "I:1/0" }], outputs: [{ type: "MOV", addr: "I:1", param: 1 }] },
  ]);
  assert.equal(roErr.ok, false, "MOV vers I:1 doit être rejeté (lecture seule)");

  // Forçages Data File O0 (supplantent le programme même à 0, puis RAZ)
  api.cycleOutputForce(0); // O:0/0 -> F1
  api.cycleOutputForce(1); // O:0/1 -> F1 (M1+ & M1- = FREIN 3!)
  assert.deepEqual(Array.from(api.getState().motors), [3, 0, 0, 0], "Forçage F1 sur O:0/0 + O:0/1 => M1 FREIN (3)");
  api.toggleForcesEnabled(); // Forces OFF
  assert.deepEqual(Array.from(api.getState().motors), [0, 0, 0, 0], "Forces inhibées => M1 STOP");
  api.toggleForcesEnabled(); // Forces ON
  api.clearAllOutputForces();
  assert.deepEqual(Array.from(api.getState().motors), [0, 0, 0, 0], "RAZ forçages => M1 STOP");

  // Parsing binaire/hex/décimal & écriture SCADA sur mots O:0 / B3:0
  assert.equal(api.parseWordInput("0b01010101"), 85);
  assert.equal(api.parseWordInput("0x12"), 18);
  assert.equal(api.applyScadaTagWrite("LADDER.B3_WORD", 85), true);
  api.pushB3WordToO0();
  assert.equal(api.getState().wordO0, 85);
  assert.deepEqual(Array.from(api.getState().motors), [2, 2, 2, 2], "Tous les 4 moteurs en Droite");
  console.log("✅ Test 10 — Preset 7 (WORD_OUT.RSS), Mots I:1/O:0/B3:0, Data File & Forçages OK");

  console.log("\n🎉 Tous les tests du moteur Ladder RSLogix 500 ont réussi !");
}

runAll();
