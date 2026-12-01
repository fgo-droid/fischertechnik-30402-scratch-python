/**
 * FBD Studio Educatif & Pro — 5 Projets Pré-câblés (CEI 61131-3)
 * Compatible Navigateur (window.FBDPresets) et Node.js (module.exports)
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.FBDPresets = factory();
  }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const FBD_PRESETS = [
    {
      id: "pid_tank",
      name: "1. 🛢️ Régulation Cuve PID + Filtre Anti-Bruit (SCADA Pro)",
      description:
        "Filtre le capteur niveau EX (MOV_AVG), compare à la consigne SCADA (PLC_PRG.nConsigne) dans un bloc PID industriel qui pilote la Pompe M1 et la Vanne M2. Idéal pour observer la réponse indicielle dans les Tendances SCADA et tester l'injecteur de bruit/fuite !",
      simModel: "tank",
      blocks: [
        { id: "in_sp", type: "IN_ANALOG", x: 30, y: 40, label: "Consigne SCADA", params: { source: "PLC_PRG.nConsigne" } },
        { id: "in_ex", type: "IN_ANALOG", x: 30, y: 155, label: "Niveau Cuve EX", params: { source: "EX" } },
        { id: "in_auto", type: "IN_BOOL", x: 30, y: 270, label: "Mode AUTO", params: { source: "PLC_PRG.bAuto" } },
        { id: "flt_ex", type: "MOV_AVG", x: 255, y: 155, label: "Filtre Anti-Bruit", params: { window: 6 } },
        {
          id: "pid1",
          type: "PID",
          x: 485,
          y: 75,
          label: "Régulateur PID",
          params: { kp: 0.48, ki: 0.09, kd: 0.14, deadband: 12, pwmPeriodMs: 800, spDefault: 600 },
        },
        { id: "m1_pump", type: "OUT_LAMP", x: 760, y: 60, label: "Pompe Rempl. (M1)", params: { target: "M1" } },
        { id: "m2_valve", type: "OUT_LAMP", x: 760, y: 155, label: "Vanne Vidange (M2)", params: { target: "M2" } },
        { id: "tag_pid", type: "OUT_TAG", x: 760, y: 250, label: "Sortie PID (%)", params: { tag: "FBD.PID_Out" } },
        { id: "cmp_hh", type: "CMP", x: 485, y: 310, label: "Niveau Très Haut", params: { op: ">", fallbackIn2: 850 } },
        { id: "m3_alm", type: "OUT_LAMP", x: 760, y: 345, label: "Gyrophare (M3)", params: { target: "M3" } },
        { id: "tag_alm", type: "OUT_TAG", x: 760, y: 430, label: "Alarme SCADA", params: { tag: "PLC_PRG.bAlarme" } },
      ],
      wires: [
        { id: "w1", fromBlock: "in_sp", fromPort: "VAL", toBlock: "pid1", toPort: "SP" },
        { id: "w2", fromBlock: "in_ex", fromPort: "VAL", toBlock: "flt_ex", toPort: "IN" },
        { id: "w3", fromBlock: "flt_ex", fromPort: "OUT", toBlock: "pid1", toPort: "PV" },
        { id: "w4", fromBlock: "in_auto", fromPort: "Q", toBlock: "pid1", toPort: "EN" },
        { id: "w5", fromBlock: "pid1", fromPort: "UP", toBlock: "m1_pump", toPort: "EN" },
        { id: "w6", fromBlock: "pid1", fromPort: "DN", toBlock: "m2_valve", toPort: "EN" },
        { id: "w7", fromBlock: "pid1", fromPort: "OUT", toBlock: "tag_pid", toPort: "IN" },
        { id: "w8", fromBlock: "flt_ex", fromPort: "OUT", toBlock: "cmp_hh", toPort: "IN1" },
        { id: "w9", fromBlock: "cmp_hh", fromPort: "Q", toBlock: "m3_alm", toPort: "EN" },
        { id: "w10", fromBlock: "cmp_hh", fromPort: "Q", toBlock: "tag_alm", toPort: "IN" },
      ],
    },
    {
      id: "hyst_thermostat",
      name: "2. 🌡️ Régulation 3-Points à Hystérésis (Cuve / Thermostat)",
      description:
        "Régulation tout-ou-rien sans battement grâce au bloc HYST (bande morte ±40 autour de la consigne). Affiche aussi le niveau converti en % via SCALE.",
      simModel: "tank",
      blocks: [
        { id: "ex", type: "IN_ANALOG", x: 40, y: 80, label: "Capteur EX", params: { source: "EX" } },
        { id: "sp", type: "CONST", x: 40, y: 200, label: "Consigne 550", params: { value: 550 } },
        { id: "hyst", type: "HYST", x: 290, y: 100, label: "Hystérésis ±40", params: { sp: 550, band: 80 } },
        { id: "scale", type: "SCALE", x: 290, y: 270, label: "Conversion %", params: { inMin: 0, inMax: 1000, outMin: 0, outMax: 100 } },
        { id: "m1", type: "OUT_LAMP", x: 580, y: 75, label: "Pompe (M1)", params: { target: "M1" } },
        { id: "m2", type: "OUT_LAMP", x: 580, y: 175, label: "Vanne (M2)", params: { target: "M2" } },
        { id: "tag_pct", type: "OUT_TAG", x: 580, y: 275, label: "Niveau %", params: { tag: "FBD.NiveauPct" } },
      ],
      wires: [
        { id: "w1", fromBlock: "ex", fromPort: "VAL", toBlock: "hyst", toPort: "PV" },
        { id: "w2", fromBlock: "sp", fromPort: "VAL", toBlock: "hyst", toPort: "SP" },
        { id: "w3", fromBlock: "hyst", fromPort: "Q_LOW", toBlock: "m1", toPort: "EN" },
        { id: "w4", fromBlock: "hyst", fromPort: "Q_HIGH", toBlock: "m2", toPort: "EN" },
        { id: "w5", fromBlock: "ex", fromPort: "VAL", toBlock: "scale", toPort: "IN" },
        { id: "w6", fromBlock: "scale", fromPort: "OUT", toBlock: "tag_pct", toPort: "IN" },
      ],
    },
    {
      id: "telerupteur",
      name: "3. 💡 Télérupteur & Compteur d'Appuis (Atelier Niv. 1)",
      description:
        "Chaque appui sur E1 (front montant R_TRIG) inverse l'état de la lampe M2 via une boucle XOR + bascule. Un compteur CTU allume M3 après 5 appuis (reset sur E2).",
      simModel: "bench",
      blocks: [
        { id: "e1", type: "IN_BOOL", x: 40, y: 70, label: "Bouton E1", params: { source: "E1" } },
        { id: "e2", type: "IN_BOOL", x: 40, y: 260, label: "Reset E2", params: { source: "E2" } },
        { id: "rt", type: "R_TRIG", x: 240, y: 70, label: "Front E1", params: {} },
        { id: "xor1", type: "XOR", x: 440, y: 70, label: "Bascule XOR", params: {} },
        { id: "m2", type: "OUT_LAMP", x: 670, y: 70, label: "Lampe (M2)", params: { target: "M2" } },
        { id: "ctu1", type: "CTU", x: 440, y: 220, label: "Compteur (5)", params: { pv: 5 } },
        { id: "m3", type: "OUT_LAMP", x: 670, y: 220, label: "Voyant 5x (M3)", params: { target: "M3" } },
      ],
      wires: [
        { id: "w1", fromBlock: "e1", fromPort: "Q", toBlock: "rt", toPort: "CLK" },
        { id: "w2", fromBlock: "rt", fromPort: "Q", toBlock: "xor1", toPort: "IN1" },
        { id: "w3", fromBlock: "xor1", fromPort: "Q", toBlock: "xor1", toPort: "IN2" },
        { id: "w4", fromBlock: "xor1", fromPort: "Q", toBlock: "m2", toPort: "EN" },
        { id: "w5", fromBlock: "rt", fromPort: "Q", toBlock: "ctu1", toPort: "CU" },
        { id: "w6", fromBlock: "e2", fromPort: "Q", toBlock: "ctu1", toPort: "R" },
        { id: "w7", fromBlock: "ctu1", fromPort: "Q", toBlock: "m3", toPort: "EN" },
      ],
    },
    {
      id: "barrier_auto",
      name: "4. 🚧 Barrière de Parking Temporisée & Sécurité Optique",
      description:
        "Appui E1 ouvre la barrière (M1 Droite) jusqu'au fin de course haut E2. Après 3 s (TON) et voie libre (EX < 600), elle redescend (M1 Gauche) jusqu'à E3.",
      simModel: "barrier",
      blocks: [
        { id: "e1", type: "IN_BOOL", x: 30, y: 40, label: "Appel E1", params: { source: "E1" } },
        { id: "e2", type: "IN_BOOL", x: 30, y: 130, label: "Fin Haut E2", params: { source: "E2" } },
        { id: "e3", type: "IN_BOOL", x: 30, y: 240, label: "Fin Bas E3", params: { source: "E3" } },
        { id: "ex", type: "IN_ANALOG", x: 30, y: 335, label: "Optique EX", params: { source: "EX" } },
        { id: "rs_up", type: "RS", x: 250, y: 55, label: "Ordre Montée", params: {} },
        { id: "ton_wait", type: "TON", x: 250, y: 175, label: "Attente 3s", params: { ptMs: 3000 } },
        { id: "cmp_free", type: "CMP", x: 250, y: 315, label: "Voie Libre", params: { op: "<", fallbackIn2: 600 } },
        { id: "and_dn", type: "AND", x: 470, y: 235, label: "Autorise Desc.", params: {} },
        { id: "rs_dn", type: "RS", x: 660, y: 235, label: "Ordre Descente", params: {} },
        { id: "m1", type: "OUT_MOTOR", x: 870, y: 110, label: "Moteur Lisse (M1)", params: { target: "M1" } },
        { id: "or_feu", type: "OR", x: 660, y: 55, label: "Feu Actif", params: {} },
        { id: "m2", type: "OUT_LAMP", x: 870, y: 250, label: "Feu Orange (M2)", params: { target: "M2" } },
      ],
      wires: [
        { id: "w1", fromBlock: "e1", fromPort: "Q", toBlock: "rs_up", toPort: "S" },
        { id: "w2", fromBlock: "e2", fromPort: "Q", toBlock: "rs_up", toPort: "R1" },
        { id: "w3", fromBlock: "e2", fromPort: "Q", toBlock: "ton_wait", toPort: "IN" },
        { id: "w4", fromBlock: "ex", fromPort: "VAL", toBlock: "cmp_free", toPort: "IN1" },
        { id: "w5", fromBlock: "ton_wait", fromPort: "Q", toBlock: "and_dn", toPort: "IN1" },
        { id: "w6", fromBlock: "cmp_free", fromPort: "Q", toBlock: "and_dn", toPort: "IN2" },
        { id: "w7", fromBlock: "and_dn", fromPort: "Q", toBlock: "rs_dn", toPort: "S" },
        { id: "w8", fromBlock: "e3", fromPort: "Q", toBlock: "rs_dn", toPort: "R1" },
        { id: "w9", fromBlock: "rs_up", fromPort: "Q1", toBlock: "m1", toPort: "FWD" },
        { id: "w10", fromBlock: "rs_dn", fromPort: "Q1", toBlock: "m1", toPort: "REV" },
        { id: "w11", fromBlock: "rs_up", fromPort: "Q1", toBlock: "or_feu", toPort: "IN1" },
        { id: "w12", fromBlock: "rs_dn", fromPort: "Q1", toBlock: "or_feu", toPort: "IN2" },
        { id: "w13", fromBlock: "or_feu", fromPort: "Q", toBlock: "m2", toPort: "EN" },
      ],
    },
    {
      id: "press_bimanual",
      name: "5. 💨 Presse Industrielle Bimanuelle Sécurisée",
      description:
        "La presse (M3) ne descend que si les 2 mains (E1 ET E2) sont maintenues pendant 0,5 s (TON) ET qu'une pièce est présente (E3).",
      simModel: "bench",
      blocks: [
        { id: "e1", type: "IN_BOOL", x: 40, y: 50, label: "Main Gauche E1", params: { source: "E1" } },
        { id: "e2", type: "IN_BOOL", x: 40, y: 150, label: "Main Droite E2", params: { source: "E2" } },
        { id: "e3", type: "IN_BOOL", x: 40, y: 260, label: "Pièce Prés. E3", params: { source: "E3" } },
        { id: "and_hands", type: "AND", x: 260, y: 90, label: "2 Mains", params: {} },
        { id: "ton_ok", type: "TON", x: 460, y: 90, label: "Maintien 0.5s", params: { ptMs: 500 } },
        { id: "and_press", type: "AND", x: 670, y: 165, label: "Autorisation", params: {} },
        { id: "m3", type: "OUT_LAMP", x: 880, y: 165, label: "Vérin Presse (M3)", params: { target: "M3" } },
      ],
      wires: [
        { id: "w1", fromBlock: "e1", fromPort: "Q", toBlock: "and_hands", toPort: "IN1" },
        { id: "w2", fromBlock: "e2", fromPort: "Q", toBlock: "and_hands", toPort: "IN2" },
        { id: "w3", fromBlock: "and_hands", fromPort: "Q", toBlock: "ton_ok", toPort: "IN" },
        { id: "w4", fromBlock: "ton_ok", fromPort: "Q", toBlock: "and_press", toPort: "IN1" },
        { id: "w5", fromBlock: "e3", fromPort: "Q", toBlock: "and_press", toPort: "IN2" },
        { id: "w6", fromBlock: "and_press", fromPort: "Q", toBlock: "m3", toPort: "EN" },
      ],
    },
  ];

  return { FBD_PRESETS };
});
