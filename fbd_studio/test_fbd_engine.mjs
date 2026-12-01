/**
 * Tests automatisés du Studio FBD :
 *  - Logique, bascules, boucle XOR (télérupteur), TON, CTU, HYST, SCALE, MOV_AVG
 *  - Régulation PID en boucle fermée sur une cuve simulée (convergence vers consigne)
 *  - Vérification que le code Structured Text généré pour les 5 presets compile
 *    SANS ERREUR dans le moteur CODESYS (codesys_studio/st_engine.js) !
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { FBDRuntime, generateStructuredText } = require("./fbd_engine.js");
const { FBD_PRESETS } = require("./fbd_presets.js");
const { compileProject } = require("../codesys_studio/st_engine.js");

// 1. Test Télérupteur (boucle de rétroaction XOR + R_TRIG + CTU)
{
  const preset = FBD_PRESETS.find((p) => p.id === "telerupteur");
  const rt = new FBDRuntime(preset);
  let res = rt.step(50, { inputs: { E1: false, E2: false }, analog: {} });
  assert.equal(res.motors[1], 0, "Lampe M2 éteinte au repos");

  // 1er appui E1 -> allume M2
  res = rt.step(50, { inputs: { E1: true, E2: false }, analog: {} });
  assert.equal(res.motors[1], 2, "1er appui E1 doit allumer M2");

  // Maintien E1 -> reste allumé (grâce à R_TRIG)
  res = rt.step(50, { inputs: { E1: true, E2: false }, analog: {} });
  assert.equal(res.motors[1], 2, "Maintien E1 ne doit pas réinverser M2");

  // Relâchement puis 2e appui -> éteint M2
  rt.step(50, { inputs: { E1: false, E2: false }, analog: {} });
  res = rt.step(50, { inputs: { E1: true, E2: false }, analog: {} });
  assert.equal(res.motors[1], 0, "2e appui E1 doit éteindre M2");

  // 3 appuis supplémentaires -> total 5 => CTU allume M3
  for (let i = 0; i < 3; i++) {
    rt.step(50, { inputs: { E1: false, E2: false }, analog: {} });
    res = rt.step(50, { inputs: { E1: true, E2: false }, analog: {} });
  }
  assert.equal(res.motors[2], 2, "5 appuis sur E1 doivent allumer M3 via CTU");
  console.log("✅ Test 1 — Télérupteur (R_TRIG + boucle XOR + CTU) OK");
}

// 2. Test Régulation Cuve PID + Filtre MOV_AVG en boucle fermée
{
  const preset = FBD_PRESETS.find((p) => p.id === "pid_tank");
  const rt = new FBDRuntime(preset);
  let level = 220;
  const setpoint = 600;

  for (let i = 0; i < 200; i++) {
    // 10 secondes simulées (200 * 50ms) avec un petit bruit de capteur
    const noisyEx = Math.round(level + ((i % 2 === 0) ? 10 : -10));
    const res = rt.step(50, {
      inputs: {},
      analog: { EX: noisyEx, EY: 500 },
      tags: { "PLC_PRG.nConsigne": setpoint, "PLC_PRG.bAuto": true },
    });
    if (res.motors[0] === 2) level += 110 * 0.05;
    if (res.motors[1] === 2) level -= 95 * 0.05;
    level = Math.max(0, Math.min(1000, level));
  }
  assert.ok(
    Math.abs(level - setpoint) < 35,
    `Le PID doit converger près de ${setpoint} (obtenu ${level.toFixed(1)})`
  );
  console.log(`✅ Test 2 — Régulation PID + MOV_AVG convergée (niveau=${level.toFixed(1)} pour consigne=${setpoint}) OK`);
}

// 3. Test Presse Bimanuelle (AND + TON 500 ms)
{
  const preset = FBD_PRESETS.find((p) => p.id === "press_bimanual");
  const rt = new FBDRuntime(preset);
  let res;
  for (let i = 0; i < 8; i++) {
    res = rt.step(50, { inputs: { E1: true, E2: true, E3: true }, analog: {} });
  }
  assert.equal(res.motors[2], 0, "Avant 500 ms (400 ms), la presse M3 ne doit pas encore s'activer");
  for (let i = 0; i < 4; i++) {
    res = rt.step(50, { inputs: { E1: true, E2: true, E3: true }, analog: {} });
  }
  assert.equal(res.motors[2], 2, "Après >= 500 ms avec E1+E2+E3, la presse M3 doit s'activer");
  console.log("✅ Test 3 — Presse Bimanuelle (AND + TON 500ms) OK");
}

// 4. Test Compilation Croisée : chaque preset FBD génère du ST valide dans CODESYS st_engine.js !
{
  for (const preset of FBD_PRESETS) {
    const st = generateStructuredText(preset, "PLC_PRG");
    const comp = compileProject({
      pous: [
        {
          kind: "PROGRAM",
          name: "PLC_PRG",
          decl: st.declaration,
          body: st.body,
        },
      ],
    });
    assert.equal(
      comp.ok,
      true,
      `Échec compilation ST généré pour preset '${preset.id}': ${JSON.stringify(comp.errors)}\n${st.fullCode}`
    );
  }
  console.log(`✅ Test 4 — Générateur ST validé par CODESYS st_engine.js sur les ${FBD_PRESETS.length} presets !`);
}

console.log("\n🎉 Tous les tests FBD Studio ont réussi !");
