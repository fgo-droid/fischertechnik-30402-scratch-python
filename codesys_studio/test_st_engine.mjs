import assert from "node:assert/strict";
import STEngine from "./st_engine.js";
import PresetsMod from "./presets.js";

const { compileProject, PLCRuntime } = STEngine;
const { PRESETS } = PresetsMod;

function runTest(name, fn) {
  try {
    fn();
    console.log(`✅ ${name}`);
  } catch (err) {
    console.error(`❌ ${name}`);
    console.error(err);
    process.exitCode = 1;
  }
}

// 1. Niveau 1 : Télérupteur + R_TRIG + TON + CTU + IO
runTest("Niv.1 — R_TRIG, TON, CTU et IO 30 402", () => {
  const proj = {
    pous: [
      {
        kind: "PROGRAM",
        name: "PLC_PRG",
        decl: `
          PROGRAM PLC_PRG
          VAR
            front : R_TRIG;
            tempo : TON;
            compteur : CTU;
            bLed : BOOL := FALSE;
          END_VAR
        `,
        body: `
          front(CLK := IO.E1);
          IF front.Q THEN
            bLed := NOT bLed;
          END_IF;
          compteur(CU := IO.E1, RESET := IO.E2, PV := 2);
          tempo(IN := bLed, PT := T#200ms);
          IO.M2 := bLed;
          IF tempo.Q THEN
            IO.M1 := M_DROITE;
          ELSE
            IO.M1 := M_STOP;
          END_IF;
        `
      }
    ]
  };
  const c = compileProject(proj);
  assert.equal(c.ok, true, c.errors.map((e) => e.message).join("; "));
  const rt = new PLCRuntime(c.compiled);

  // Cycle 1 : E1 = FALSE
  rt.stepCycle(50);
  assert.equal(rt.io.M2, 0);
  assert.equal(rt.io.M1, 0);

  // Cycle 2 : Appui E1 -> bLed = TRUE, M2 = 2, ET = 50ms
  rt.io.E1 = true;
  rt.stepCycle(50);
  assert.equal(rt.getVarByPath("PLC_PRG.bLed"), true);
  assert.equal(rt.io.M2, 2);
  assert.equal(rt.getVarByPath("PLC_PRG.compteur.CV"), 1);
  assert.equal(rt.io.M1, 0);

  // Maintien E1 3 cycles de 50ms -> total 200ms -> tempo.Q = TRUE -> M1 = 2
  rt.stepCycle(50);
  rt.stepCycle(50);
  rt.stepCycle(50);
  assert.equal(rt.getVarByPath("PLC_PRG.tempo.Q"), true);
  assert.equal(rt.io.M1, 2);
  assert.equal(rt.getVarByPath("PLC_PRG.compteur.CV"), 1); // pas de nouveau front !

  // Relâche puis 2e appui -> bLed = FALSE, compteur.Q = TRUE
  rt.io.E1 = false;
  rt.stepCycle(50);
  rt.io.E1 = true;
  rt.stepCycle(50);
  assert.equal(rt.getVarByPath("PLC_PRG.bLed"), false);
  assert.equal(rt.getVarByPath("PLC_PRG.compteur.CV"), 2);
  assert.equal(rt.getVarByPath("PLC_PRG.compteur.Q"), true);
});

// 2. Niveau 1 : CASE avec plages et listes + FOR + ARRAY
runTest("Niv.1/2 — CASE (listes & plages), ARRAY et FOR", () => {
  const proj = {
    pous: [
      {
        kind: "PROGRAM",
        name: "PLC_PRG",
        decl: `
          PROGRAM PLC_PRG
          VAR
            notes : ARRAY[1..4] OF INT := [10, 20, 30, 40];
            i : INT;
            somme : INT := 0;
            cat : STRING := '';
          END_VAR
        `,
        body: `
          somme := 0;
          FOR i := 1 TO 4 DO
            somme := somme + notes[i];
          END_FOR;
          CASE somme OF
            0..49: cat := 'FAIBLE';
            50, 100: cat := 'EXACT';
          ELSE
            cat := 'AUTRE';
          END_CASE;
        `
      }
    ]
  };
  const c = compileProject(proj);
  assert.equal(c.ok, true);
  const rt = new PLCRuntime(c.compiled);
  rt.stepCycle(50);
  assert.equal(rt.getVarByPath("PLC_PRG.somme"), 100);
  assert.equal(rt.getVarByPath("PLC_PRG.cat"), "EXACT");
});

// 3. Niveau 2 : STRUCT + FUNCTION + FUNCTION_BLOCK (2 instances indépendantes)
runTest("Niv.2 — STRUCT, FUNCTION et 2 instances indépendantes de FUNCTION_BLOCK", () => {
  const proj = {
    pous: [
      {
        kind: "STRUCT",
        name: "ST_Config",
        decl: `
          TYPE ST_Config :
          STRUCT
            vitesse : INT := 2;
            actif : BOOL := TRUE;
          END_STRUCT
          END_TYPE
        `
      },
      {
        kind: "FUNCTION",
        name: "F_Doubler",
        decl: `
          FUNCTION F_Doubler : INT
          VAR_INPUT
            x : INT;
          END_VAR
        `,
        body: `F_Doubler := x * 2;`
      },
      {
        kind: "FUNCTION_BLOCK",
        name: "FB_CompteurLigne",
        decl: `
          FUNCTION_BLOCK FB_CompteurLigne
          VAR_INPUT
            bCapteur : BOOL;
            cfg : ST_Config;
          END_VAR
          VAR_OUTPUT
            nTotal : INT := 0;
          END_VAR
          VAR
            trig : R_TRIG;
          END_VAR
        `,
        body: `
          trig(CLK := bCapteur);
          IF trig.Q AND cfg.actif THEN
            nTotal := nTotal + F_Doubler(cfg.vitesse);
          END_IF;
        `
      },
      {
        kind: "PROGRAM",
        name: "PLC_PRG",
        decl: `
          PROGRAM PLC_PRG
          VAR
            cfgA : ST_Config := (vitesse := 3, actif := TRUE);
            cfgB : ST_Config := (vitesse := 5, actif := TRUE);
            ligneA : FB_CompteurLigne;
            ligneB : FB_CompteurLigne;
            resA : INT;
          END_VAR
        `,
        body: `
          ligneA(bCapteur := IO.E1, cfg := cfgA, nTotal => resA);
          ligneB(bCapteur := IO.E2, cfg := cfgB);
        `
      }
    ]
  };
  const c = compileProject(proj);
  assert.equal(c.ok, true, c.errors.map((e) => e.message).join("; "));
  const rt = new PLCRuntime(c.compiled);

  rt.io.E1 = true;
  rt.io.E2 = false;
  rt.stepCycle(50);
  assert.equal(rt.getVarByPath("PLC_PRG.resA"), 6);
  assert.equal(rt.getVarByPath("PLC_PRG.ligneB.nTotal"), 0);

  rt.io.E1 = false;
  rt.io.E2 = true;
  rt.stepCycle(50);
  assert.equal(rt.getVarByPath("PLC_PRG.resA"), 6);
  assert.equal(rt.getVarByPath("PLC_PRG.ligneB.nTotal"), 10);
});

// 4. Niveau 3 : INTERFACE + EXTENDS + SUPER^ + METHOD + PROPERTY + PRIVATE + Polymorphisme
runTest("Niv.3 — POO Complète (INTERFACE, EXTENDS, SUPER^, METHOD, PROPERTY, Polymorphisme)", () => {
  const proj = {
    pous: [
      {
        kind: "INTERFACE",
        name: "I_Poste",
        decl: `
          INTERFACE I_Poste
            METHOD Agir : INT
            VAR_INPUT
              nPas : INT;
            END_VAR
            END_METHOD
            PROPERTY Score : INT
            END_PROPERTY
          END_INTERFACE
        `
      },
      {
        kind: "FUNCTION_BLOCK",
        name: "FB_PosteBase",
        decl: `
          FUNCTION_BLOCK FB_PosteBase IMPLEMENTS I_Poste
          VAR PRIVATE
            _secret : INT := 10;
          END_VAR
          VAR PROTECTED
            _score : INT := 0;
          END_VAR
        `,
        body: ``,
        methods: [
          {
            name: "FB_INIT",
            decl: `METHOD PUBLIC FB_INIT`,
            body: `_score := 1;`
          },
          {
            name: "Agir",
            decl: `
              METHOD PUBLIC Agir : INT
              VAR_INPUT
                nPas : INT;
              END_VAR
            `,
            body: `
              THIS^._score := THIS^._score + nPas;
              Agir := THIS^._score;
            `
          }
        ],
        properties: [
          {
            name: "Score",
            decl: `PROPERTY PUBLIC Score : INT`,
            getBody: `Score := _score;`,
            setBody: `_score := Score;`
          }
        ]
      },
      {
        kind: "FUNCTION_BLOCK",
        name: "FB_PosteTurbo",
        decl: `
          FUNCTION_BLOCK FB_PosteTurbo EXTENDS FB_PosteBase
          VAR
            bonus : INT := 100;
          END_VAR
        `,
        body: ``,
        methods: [
          {
            name: "Agir",
            decl: `
              METHOD PUBLIC Agir : INT
              VAR_INPUT
                nPas : INT;
              END_VAR
            `,
            body: `
              Agir := SUPER^.Agir(nPas * 2) + bonus;
            `
          }
        ]
      },
      {
        kind: "PROGRAM",
        name: "PLC_PRG",
        decl: `
          PROGRAM PLC_PRG
          VAR
            p1 : FB_PosteBase;
            p2 : FB_PosteTurbo;
            liste : ARRAY[1..2] OF I_Poste;
            r1 : INT;
            r2 : INT;
            s1 : INT;
            initDone : BOOL := FALSE;
          END_VAR
        `,
        body: `
          IF NOT initDone THEN
            liste[1] := p1;
            liste[2] := p2;
            p1.Score := 5;
            initDone := TRUE;
          END_IF;
          r1 := liste[1].Agir(3);
          r2 := liste[2].Agir(3);
          s1 := liste[1].Score;
        `
      }
    ]
  };
  const c = compileProject(proj);
  assert.equal(c.ok, true, c.errors.map((e) => e.message).join("; "));
  const rt = new PLCRuntime(c.compiled);
  const res = rt.stepCycle(50);
  assert.equal(res.ok, true, res.error ? res.error.message : "");
  // p1: FB_INIT=1 -> set Score=5 -> Agir(3) => 8
  assert.equal(rt.getVarByPath("PLC_PRG.r1"), 8);
  assert.equal(rt.getVarByPath("PLC_PRG.s1"), 8);
  // p2: FB_INIT=1 -> SUPER^.Agir(6) => 7 -> +100 => 107
  assert.equal(rt.getVarByPath("PLC_PRG.r2"), 107);
});

// 5. Sécurité : Violation PRIVATE, contrat INTERFACE manquant, et Watchdog boucle infinie
runTest("Sécurité — Accès PRIVATE bloqué, Interface incomplète rejetée, Watchdog WHILE", () => {
  // a) Contrat d'interface non respecté
  const badItf = compileProject({
    pous: [
      { kind: "INTERFACE", name: "I_Test", decl: `INTERFACE I_Test METHOD Go END_METHOD END_INTERFACE` },
      { kind: "FUNCTION_BLOCK", name: "FB_Bad", decl: `FUNCTION_BLOCK FB_Bad IMPLEMENTS I_Test`, body: `` },
      { kind: "PROGRAM", name: "PLC_PRG", decl: `PROGRAM PLC_PRG VAR x : FB_Bad; END_VAR`, body: `` }
    ]
  });
  assert.equal(badItf.ok, false);
  assert.match(badItf.errors[0].message, /manque la méthode "Go"/);

  // b) Accès PRIVATE depuis PLC_PRG
  const privProj = compileProject({
    pous: [
      {
        kind: "FUNCTION_BLOCK",
        name: "FB_Coffre",
        decl: `FUNCTION_BLOCK FB_Coffre VAR PRIVATE code : INT := 1234; END_VAR`,
        body: ``
      },
      {
        kind: "PROGRAM",
        name: "PLC_PRG",
        decl: `PROGRAM PLC_PRG VAR c : FB_Coffre; x : INT; END_VAR`,
        body: `x := c.code;`
      }
    ]
  });
  assert.equal(privProj.ok, true);
  const rtPriv = new PLCRuntime(privProj.compiled);
  const rPriv = rtPriv.stepCycle(50);
  assert.equal(rPriv.ok, false);
  assert.match(rPriv.error.message, /PRIVATE/);

  // c) Watchdog boucle infinie
  const loopProj = compileProject({
    pous: [
      {
        kind: "PROGRAM",
        name: "PLC_PRG",
        decl: `PROGRAM PLC_PRG VAR i : INT := 0; END_VAR`,
        body: `WHILE TRUE DO i := i + 1; END_WHILE;`
      }
    ]
  });
  assert.equal(loopProj.ok, true);
  const rtLoop = new PLCRuntime(loopProj.compiled);
  const rLoop = rtLoop.stepCycle(50);
  assert.equal(rLoop.ok, false);
  assert.match(rLoop.error.message, /Watchdog/);
});

// 6. Tous les presets officiels compilent, tournent 20 cycles sans erreur, et leurs liaisons HMI existent !
runTest("Presets — Compilation & exécution des 5 projets pré-chargés + liaisons HMI", () => {
  for (const [id, preset] of Object.entries(PRESETS)) {
    const c = compileProject(preset);
    assert.equal(c.ok, true, `Preset ${id} échoue à la compilation : ${c.errors.map((e) => e.message).join("; ")}`);
    const rt = new PLCRuntime(c.compiled);
    for (let i = 0; i < 20; i++) {
      const r = rt.stepCycle(50);
      assert.equal(r.ok, true, `Preset ${id} erreur cycle ${i} : ${r.error ? r.error.message : ""}`);
    }
    for (const w of preset.hmiWidgets) {
      const v = rt.getVarByPath(w.varPath);
      assert.notEqual(v, undefined, `Preset ${id} widget ${w.id} lié à une variable introuvable : ${w.varPath}`);
    }
  }

  // Test fonctionnel spécifique sur le preset POO Niv.3 (polymorphisme + SUPER^ + quota)
  const cPoo = compileProject(PRESETS.niv3_poo_complete);
  const rtPoo = new PLCRuntime(cPoo.compiled);
  rtPoo.stepCycle(50); // Init atelier[1], atelier[2]
  // Simulation d'un colis sur Poste B (E3 puis E4) 3 fois -> bQuotaAtteint doit passer à TRUE !
  for (let k = 0; k < 3; k++) {
    rtPoo.io.E3 = true; rtPoo.io.E4 = false;
    rtPoo.stepCycle(50);
    assert.equal(rtPoo.io.M3, 2, "M3 doit démarrer sur entrée E3");
    rtPoo.io.E3 = false; rtPoo.io.E4 = true;
    rtPoo.stepCycle(50);
    rtPoo.io.E4 = false;
    for (let t = 0; t < 26; t++) rtPoo.stepCycle(50); // 1300ms > T#1s200ms
  }
  assert.equal(rtPoo.getVarByPath("PLC_PRG.nScoreB"), 3);
  assert.equal(rtPoo.getVarByPath("PLC_PRG.posteB.bQuotaAtteint"), true);
});

// 7. Test complet du modèle Ascenseur 2 Étages (exclusivité, 3 LEDs, clignotement rouge, Timeout 6s + Buzzer + Reset)
runTest("Ascenseur 2 Étages — Boutons exclusifs, 3 LEDs, clignotement M4 et Timeout 6s + Buzzer", () => {
  const c = compileProject(PRESETS.niv1_ascenseur);
  assert.equal(c.ok, true, c.errors.map((e) => e.message).join("; "));
  const rt = new PLCRuntime(c.compiled);

  // Au départ : cabine au RDC (E1=TRUE, E2=FALSE) -> LED Verte RDC (M2=2), Haut=0, Rouge=0
  rt.io.E1 = true; rt.io.E2 = false;
  rt.stepCycle(50);
  assert.equal(rt.io.M1, 0);
  assert.equal(rt.io.M2, 2, "LED Verte RDC doit être allumée");
  assert.equal(rt.io.M3, 0);
  assert.equal(rt.io.M4, 0);

  // Test exclusivité : appui simultané sur Monter (E3) ET Descendre (E4) -> le moteur NE démarre PAS !
  rt.io.E3 = true; rt.io.E4 = true;
  rt.stepCycle(50);
  assert.equal(rt.io.M1, 0, "Boutons exclusifs : M1 ne doit pas démarrer si E3 et E4 pressés ensemble");

  // Appui exclusif sur Monter (E3) -> passage en montée (etat=10), M1=M_DROITE(2), LED Rouge clignote
  rt.io.E4 = false;
  rt.stepCycle(50); // transition 0 -> 10
  rt.io.E3 = false; rt.io.E1 = false;
  rt.stepCycle(50); // en montée (50ms)
  assert.equal(rt.io.M1, 2, "M1 doit monter");
  assert.equal(rt.io.M2, 0, "LED Verte RDC éteinte en mouvement");
  assert.equal(rt.io.M4, 2, "LED Rouge ON pendant les 500 premières ms");

  // Appui sur Descendre (E4) pendant la montée -> ignoré !
  rt.io.E4 = true;
  for (let i = 0; i < 10; i++) rt.stepCycle(50); // +500ms -> la LED rouge doit s'éteindre (clignotement)
  assert.equal(rt.io.M1, 2, "M1 continue de monter malgré E4");
  assert.equal(rt.io.M4, 0, "LED Rouge clignote (phase OFF après 500ms)");
  rt.io.E4 = false;

  // Arrivée au 1er Étage (E2=TRUE) -> arrêt M1, LED Verte 1er Étage (M3=2), LED Rouge éteinte
  rt.io.E2 = true;
  rt.stepCycle(50);
  rt.stepCycle(50);
  assert.equal(rt.io.M1, 0);
  assert.equal(rt.io.M3, 2, "LED Verte 1er Étage doit être allumée");
  assert.equal(rt.io.M4, 0);

  // Test blocage mécanique en descente (E4 pressé, mais E1 n'arrive jamais pendant 6.2s) -> Timeout + Buzzer !
  rt.io.E4 = true;
  rt.stepCycle(50); // 0 -> 20
  rt.io.E4 = false; rt.io.E2 = false;
  for (let i = 0; i < 125; i++) rt.stepCycle(50); // 6250ms > T#6s
  assert.equal(rt.io.M1, 0, "Sécurité Timeout : moteur M1 coupé");
  assert.equal(rt.getVarByPath("PLC_PRG.etat"), 99);
  assert.equal(rt.getVarByPath("PLC_PRG.bBuzzer"), true, "Buzzer activé sur Timeout");
  assert.equal(rt.io.M4, 2, "LED Rouge allumée fixe en défaut");

  // Acquittement par E5 -> défaut et buzzer effacés
  rt.io.E5 = true;
  rt.stepCycle(50);
  rt.io.E5 = false;
  rt.stepCycle(50);
  assert.equal(rt.getVarByPath("PLC_PRG.bBuzzer"), false);
  assert.equal(rt.getVarByPath("PLC_PRG.etat"), 0);
});

console.log("\n🎉 Tous les tests du moteur ST/POO sont terminés !");
