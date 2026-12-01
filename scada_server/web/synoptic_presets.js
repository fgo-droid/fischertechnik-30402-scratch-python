/**
 * FT-View — Modèles de synoptiques multi-vues prêts à l'emploi
 * 1) Station Cuve & Batch Process (Process continu + hommage RSView32)
 * 2) Atelier Mécatronique fischertechnik 30 402 (Barrière, Convoyeur, Ascenseur, Vérin)
 * 3) Distributeur de Boissons (Recettes & passerelle TurboWarp)
 */
(function (root) {
  "use strict";

  const PRESETS = [
    // =========================================================================
    // PRESET 1 : PROCESS CUVE + BATCH 3 INGRÉDIENTS (MULTI-VUES)
    // =========================================================================
    {
      id: "preset_batch_cuve",
      name: "Process Cuve & Batch (Hommage RSView)",
      description: "2 vues : Station Cuve liée au simulateur 30 402 + Procédé Batch 3 ingrédients.",
      theme: "isa101",
      activeViewId: "v_cuve",
      views: [
        {
          id: "v_cuve",
          name: "Station Cuve (Live)",
          components: [
            { id: "c_title", type: "label", x: 380, y: 16, w: 340, h: 40, props: { label: "Station de Régulation de Cuve", fontSize: 15, boxed: true } },
            // Tuyaux
            { id: "c_p1", type: "pipe", x: 60, y: 150, w: 120, h: 10, props: { label: "Arrivée", thickness: 10, activeTag: "M1", points: [[0, 0], [120, 0]] } },
            { id: "c_p2", type: "pipe", x: 245, y: 150, w: 145, h: 40, props: { label: "Refoulement P1", thickness: 10, activeTag: "M1", points: [[0, 0], [145, 0], [145, 40]] } },
            { id: "c_p3", type: "pipe", x: 470, y: 390, w: 180, h: 50, props: { label: "Vidange V2", thickness: 10, activeTag: "M2", fluidColor: "#f59e0b", points: [[0, 0], [0, 50], [180, 50]] } },
            { id: "c_p4", type: "pipe", x: 715, y: 440, w: 150, h: 10, props: { label: "Évacuation", thickness: 10, activeTag: "M2", fluidColor: "#f59e0b", points: [[0, 0], [150, 0]] } },
            // Pompe, Cuve, Agitateur, Vanne
            { id: "c_pump1", type: "pump", x: 175, y: 120, w: 76, h: 66, props: { label: "Pompe M1", activeTag: "M1", motorIndex: 1, action: "faceplate" } },
            { id: "c_tank1", type: "tank", x: 390, y: 160, w: 160, h: 240, props: { label: "Cuve Principale (EX)", valueTag: "EX", min: 0, max: 1000, hiAlarm: 850, loAlarm: 120 } },
            { id: "c_agit", type: "agitator", x: 432, y: 120, w: 76, h: 110, props: { label: "Mélangeur M4", activeTag: "M4", motorIndex: 4, action: "faceplate" } },
            { id: "c_valv2", type: "valve", x: 650, y: 405, w: 70, h: 64, props: { label: "Vanne M2", activeTag: "M2", motorIndex: 2, action: "faceplate" } },
            // Capteurs fins de course E1/E2
            { id: "c_e1", type: "sensor", x: 565, y: 190, w: 74, h: 48, props: { label: "Niv. Haut E1", activeTag: "E1", action: "toggle_sim_input", targetInput: "E1" } },
            { id: "c_e2", type: "sensor", x: 565, y: 325, w: 74, h: 48, props: { label: "Niv. Bas E2", activeTag: "E2", action: "toggle_sim_input", targetInput: "E2" } },
            // Instrumentation
            { id: "c_pvsp", type: "pv_sp", x: 70, y: 230, w: 175, h: 78, props: { label: "Niveau Cuve (EX)", valueTag: "EX", setpointTag: "PLC_PRG.nConsigne", hiAlarm: 850, loAlarm: 120, action: "edit_sp" } },
            { id: "c_slider", type: "slider", x: 70, y: 325, w: 175, h: 54, props: { label: "Consigne Niveau", min: 0, max: 1000, valueTag: "PLC_PRG.nConsigne", action: "write_slider" } },
            { id: "c_gauge", type: "gauge", x: 700, y: 90, w: 145, h: 112, props: { label: "Niveau EX", min: 0, max: 1000, hiAlarm: 850, valueTag: "EX" } },
            { id: "c_bar", type: "bargraph", x: 865, y: 90, w: 62, h: 145, props: { label: "EY", min: 0, max: 1000, hiAlarm: 850, valueTag: "EY", fluidColor: "#10b981" } },
            { id: "c_spark", type: "sparkline", x: 700, y: 245, w: 230, h: 110, props: { label: "Historique Niveau EX", min: 0, max: 1000, valueTag: "EX", setpointTag: "PLC_PRG.nConsigne", action: "open_trend" } },
            // Voyant alarme & Boutons SCADA
            { id: "c_alm", type: "lamp", x: 70, y: 405, w: 175, h: 40, props: { label: "ALARME NIVEAU", style: "banner", activeTag: "PLC_PRG.bAlarme", colorOn: "#ef4444" } },
            { id: "c_btn_auto", type: "button", x: 70, y: 465, w: 130, h: 40, props: { label: "MODE AUTO", activeTag: "PLC_PRG.bAuto", colorOn: "#10b981", action: "toggle_tag", actionTag: "PLC_PRG.bAuto" } },
            { id: "c_btn_tr", type: "button", x: 700, y: 495, w: 145, h: 40, props: { label: "📈 Ouvrir Trend", action: "open_trend" } },
            { id: "c_btn_v2", type: "button", x: 860, y: 495, w: 175, h: 40, props: { label: "Batch Process →", action: "nav_view", targetViewId: "v_batch" } },
          ],
        },
        {
          id: "v_batch",
          name: "Batch Process (RSView)",
          components: [
            { id: "b_title", type: "label", x: 390, y: 14, w: 260, h: 38, props: { label: "Batch Process", fontSize: 16, boxed: true } },
            // Tuyaux d'alimentation et transfert
            { id: "b_p_in1", type: "pipe", x: 20, y: 50, w: 80, h: 30, props: { label: "Alim Ing 1", thickness: 8, activeTag: "M1", points: [[0, 0], [80, 0], [80, 30]] } },
            { id: "b_p_in2", type: "pipe", x: 20, y: 50, w: 300, h: 30, props: { label: "Alim Ing 2", thickness: 8, activeTag: "M2", points: [[0, 0], [300, 0], [300, 30]] } },
            { id: "b_p_out1", type: "pipe", x: 140, y: 300, w: 340, h: 45, props: { label: "Ligne Ing 1", thickness: 9, activeTag: "M1", points: [[0, 0], [100, 0], [100, 45], [340, 45], [340, 20]] } },
            { id: "b_p_out2", type: "pipe", x: 350, y: 300, w: 185, h: 65, props: { label: "Ligne Ing 2", thickness: 9, activeTag: "M2", points: [[0, 0], [185, 0], [185, 65]] } },
            { id: "b_p_heat", type: "pipe", x: 635, y: 405, w: 175, h: 10, props: { label: "Sortie Mélangeur", thickness: 9, activeTag: "M4", fluidColor: "#a855f7", points: [[0, 0], [175, 0]] } },
            // Cuves Ingrédients 1 et 2
            { id: "b_t1", type: "tank", x: 40, y: 78, w: 110, h: 175, props: { label: "Ingrédient 1", valueTag: "EX", min: 0, max: 1000, hiAlarm: 900, loAlarm: 150, fluidColor: "#2563eb" } },
            { id: "b_pv1", type: "pv_sp", x: 155, y: 80, w: 125, h: 74, props: { label: "Ingredient 1", valueTag: "EX", setpointTag: "PLC_PRG.nConsigne", action: "edit_sp" } },
            { id: "b_pump1", type: "pump", x: 60, y: 265, w: 78, h: 64, props: { label: "P1 (M1)", activeTag: "M1", motorIndex: 1, action: "faceplate" } },

            { id: "b_t2", type: "tank", x: 290, y: 78, w: 110, h: 175, props: { label: "Ingrédient 2", valueTag: "EY", min: 0, max: 1000, hiAlarm: 900, loAlarm: 150, fluidColor: "#2563eb" } },
            { id: "b_pv2", type: "pv_sp", x: 405, y: 80, w: 125, h: 74, props: { label: "Ingredient 2", valueTag: "EY", setpointTag: "PLC_PRG.nSeuilHaut", action: "edit_sp" } },
            { id: "b_pump2", type: "pump", x: 310, y: 265, w: 78, h: 64, props: { label: "P2 (M2)", activeTag: "M2", motorIndex: 2, action: "faceplate" } },

            // Trémie + Vis sans fin Ingrédient 3
            { id: "b_hop3", type: "hopper", x: 700, y: 100, w: 240, h: 115, props: { label: "Ingredient 3 (Poudre)", valueTag: "EX", min: 0, max: 1000, activeTag: "M3", fluidColor: "#f97316" } },
            { id: "b_screw", type: "screw", x: 620, y: 225, w: 340, h: 52, props: { label: "Vis Doseuse (M3)", activeTag: "M3", fluidColor: "#581c87", motorIndex: 3, action: "faceplate" } },
            { id: "b_v3", type: "valve", x: 615, y: 285, w: 66, h: 58, props: { label: "Vanne V3", activeTag: "M3", motorIndex: 3, action: "faceplate" } },

            // Cuve Mélangeur + Agitateur + Échangeur
            { id: "b_mix", type: "tank", x: 500, y: 350, w: 145, h: 175, props: { label: "Mélangeur Batch", valueTag: "EX", min: 0, max: 1000, fluidColor: "#7e22ce", cutaway: true } },
            { id: "b_ag", type: "agitator", x: 534, y: 325, w: 76, h: 110, props: { label: "Agitateur M4", activeTag: "M4", motorIndex: 4, action: "faceplate" } },
            { id: "b_exch", type: "exchanger", x: 805, y: 360, w: 96, h: 100, props: { label: "Échangeur", valueTag: "EY", activeTag: "M4", unit: "°C" } },
            { id: "b_v_out", type: "valve", x: 935, y: 375, w: 70, h: 62, props: { label: "Sortie V4", activeTag: "M4", motorIndex: 4, action: "faceplate" } },

            // Bargraphes & Actions bas
            { id: "b_bar1", type: "bargraph", x: 170, y: 380, w: 54, h: 130, props: { label: "Ing 1", valueTag: "EX", min: 0, max: 1000, fluidColor: "#2563eb" } },
            { id: "b_bar2", type: "bargraph", x: 235, y: 380, w: 54, h: 130, props: { label: "Ing 2", valueTag: "EY", min: 0, max: 1000, fluidColor: "#3b82f6" } },
            { id: "b_alm", type: "lamp", x: 315, y: 455, w: 165, h: 42, props: { label: "LEVEL LOLO", style: "banner", activeTag: "E2", colorOn: "#ef4444" } },
            { id: "b_btn_tr", type: "button", x: 900, y: 525, w: 140, h: 38, props: { label: "📈 Historical Trend", action: "open_trend" } },
            { id: "b_btn_v1", type: "button", x: 40, y: 525, w: 155, h: 38, props: { label: "← Station Cuve", action: "nav_view", targetViewId: "v_cuve" } },
          ],
        },
      ],
    },

    // =========================================================================
    // PRESET 2 : ATELIER MÉCATRONIQUE FISCHERTECHNIK 30 402
    // =========================================================================
    {
      id: "preset_mecha_ft",
      name: "Atelier Mécatronique 30 402 (Barrière / Convoyeur / Ascenseur)",
      description: "2 vues dédiées aux maquettes physiques fischertechnik (M1..M4, E1..E8, EX/EY).",
      theme: "isa101",
      activeViewId: "v_meca1",
      views: [
        {
          id: "v_meca1",
          name: "Barrière & Convoyeur",
          components: [
            { id: "m_title", type: "label", x: 310, y: 16, w: 460, h: 40, props: { label: "Cellule Mécatronique fischertechnik 30 402", fontSize: 15, boxed: true } },
            { id: "m_bar", type: "barrier", x: 60, y: 95, w: 240, h: 135, props: { label: "Barrière Parking (M1)", valueTag: "SIM.barrier_pos", activeTag: "M1", sensorTag: "EX", motorIndex: 1, action: "faceplate" } },
            { id: "m_conv", type: "conveyor", x: 370, y: 130, w: 280, h: 74, props: { label: "Convoyeur Tri (M2)", activeTag: "M2", motorIndex: 2, action: "faceplate" } },
            { id: "m_cyl", type: "cylinder", x: 710, y: 135, w: 185, h: 66, props: { label: "Vérin Éjecteur (M3)", activeTag: "M3", motorIndex: 3, action: "faceplate" } },
            // Capteurs E1..E4
            { id: "m_e1", type: "sensor", x: 60, y: 265, w: 96, h: 52, props: { label: "BP Appel E1", activeTag: "E1", action: "toggle_sim_input", targetInput: "E1" } },
            { id: "m_e2", type: "sensor", x: 170, y: 265, w: 96, h: 52, props: { label: "FDC Haut E2", activeTag: "E2", action: "toggle_sim_input", targetInput: "E2" } },
            { id: "m_e3", type: "sensor", x: 280, y: 265, w: 96, h: 52, props: { label: "FDC Bas E3", activeTag: "E3", action: "toggle_sim_input", targetInput: "E3" } },
            { id: "m_e4", type: "sensor", x: 390, y: 265, w: 96, h: 52, props: { label: "Cellule E4", activeTag: "E4", action: "toggle_sim_input", targetInput: "E4" } },
            // Blocs Moteurs M1..M4
            { id: "m_m1", type: "motor_block", x: 60, y: 355, w: 145, h: 68, props: { label: "M1 Barrière", activeTag: "M1", motorIndex: 1, action: "faceplate" } },
            { id: "m_m2", type: "motor_block", x: 225, y: 355, w: 145, h: 68, props: { label: "M2 Convoyeur", activeTag: "M2", motorIndex: 2, action: "faceplate" } },
            { id: "m_m3", type: "motor_block", x: 390, y: 355, w: 145, h: 68, props: { label: "M3 Vérin", activeTag: "M3", motorIndex: 3, action: "faceplate" } },
            { id: "m_m4", type: "motor_block", x: 555, y: 355, w: 145, h: 68, props: { label: "M4 Gyrophare", activeTag: "M4", motorIndex: 4, action: "faceplate" } },
            // Instrumentation
            { id: "m_gauge", type: "gauge", x: 740, y: 245, w: 160, h: 118, props: { label: "Optique EX", min: 0, max: 1000, hiAlarm: 850, valueTag: "EX" } },
            { id: "m_spark", type: "sparkline", x: 740, y: 380, w: 280, h: 115, props: { label: "Signal Optique EX", min: 0, max: 1000, valueTag: "EX", action: "open_trend" } },
            { id: "m_btn_v2", type: "button", x: 60, y: 465, w: 190, h: 42, props: { label: "Ascenseur & Pupitre →", action: "nav_view", targetViewId: "v_meca2" } },
            { id: "m_btn_stop", type: "button", x: 270, y: 465, w: 165, h: 42, props: { label: "⏻ ARRÊT URGENCE", colorOn: "#ef4444", activeTag: "ESTOP", action: "estop" } },
          ],
        },
        {
          id: "v_meca2",
          name: "Ascenseur & Pupitre",
          components: [
            { id: "a_title", type: "label", x: 330, y: 16, w: 400, h: 40, props: { label: "Supervision Ascenseur 2 Étages", fontSize: 15, boxed: true } },
            { id: "a_elev", type: "elevator", x: 100, y: 85, w: 140, h: 310, props: { label: "Cage Ascenseur", valueTag: "SIM.elevator_pos", activeTag: "M1", topTag: "E1", botTag: "E2", motorIndex: 1, action: "faceplate" } },
            { id: "a_btn_up", type: "button", x: 290, y: 110, w: 150, h: 44, props: { label: "▲ MONTER (M1 →)", activeTag: "M1", action: "motor_cmd", motorIndex: 1, motorState: 2 } },
            { id: "a_btn_st", type: "button", x: 290, y: 170, w: 150, h: 44, props: { label: "■ ARRÊTER M1", action: "motor_cmd", motorIndex: 1, motorState: 0 } },
            { id: "a_btn_dn", type: "button", x: 290, y: 230, w: 150, h: 44, props: { label: "▼ DESCENDRE (M1 ←)", action: "motor_cmd", motorIndex: 1, motorState: 1 } },
            { id: "a_l_top", type: "lamp", x: 480, y: 110, w: 120, h: 52, props: { label: "Étage 1 (E1)", style: "round", activeTag: "E1", colorOn: "#10b981" } },
            { id: "a_l_bot", type: "lamp", x: 480, y: 225, w: 120, h: 52, props: { label: "RDC (E2)", style: "round", activeTag: "E2", colorOn: "#38bdf8" } },
            { id: "a_pv", type: "pv_sp", x: 650, y: 110, w: 180, h: 78, props: { label: "Position Cabine", unit: "%", valueTag: "SIM.elevator_pos", setpointTag: "PLC_PRG.nConsigne", action: "edit_sp" } },
            { id: "a_spark", type: "sparkline", x: 650, y: 215, w: 280, h: 120, props: { label: "Trajectoire Ascenseur", min: 0, max: 100, valueTag: "SIM.elevator_pos", action: "open_trend" } },
            { id: "a_back", type: "button", x: 100, y: 455, w: 200, h: 42, props: { label: "← Barrière & Convoyeur", action: "nav_view", targetViewId: "v_meca1" } },
          ],
        },
      ],
    },

    // =========================================================================
    // PRESET 3 : DISTRIBUTEUR DE BOISSONS (TURBOWARP & RECETTES)
    // =========================================================================
    {
      id: "preset_coffee_tw",
      name: "Distributeur Boissons (Démo TurboWarp)",
      description: "Inspiré de RSView Coffee Demo : dosages réglables via tags TW.* partagés avec Scratch / TurboWarp.",
      theme: "rsview98",
      activeViewId: "v_coffee",
      views: [
        {
          id: "v_coffee",
          name: "Distributeur Boissons",
          components: [
            { id: "k_title", type: "label", x: 310, y: 14, w: 460, h: 38, props: { label: "Distributeur Automatique — Pont TurboWarp", fontSize: 15, boxed: true } },
            // 4 Trémies ingrédients
            { id: "k_h1", type: "hopper", x: 50, y: 75, w: 120, h: 115, props: { label: "Café", valueTag: "TW.Cafe", min: 0, max: 100, activeTag: "M1", fluidColor: "#451a03" } },
            { id: "k_h2", type: "hopper", x: 185, y: 75, w: 120, h: 115, props: { label: "Crème", valueTag: "TW.Creme", min: 0, max: 100, activeTag: "M2", fluidColor: "#f8fafc" } },
            { id: "k_h3", type: "hopper", x: 320, y: 75, w: 120, h: 115, props: { label: "Cacao", valueTag: "TW.Cacao", min: 0, max: 100, activeTag: "M3", fluidColor: "#78350f" } },
            { id: "k_h4", type: "hopper", x: 455, y: 75, w: 120, h: 115, props: { label: "Sucre", valueTag: "TW.Sucre", min: 0, max: 100, activeTag: "M4", fluidColor: "#fef08a" } },
            // Réservoir Eau + Vanne + Courbe température
            { id: "k_pipe", type: "pipe", x: 575, y: 245, w: 280, h: 10, props: { label: "Eau Chaude", thickness: 9, activeTag: "M1", fluidColor: "#38bdf8", points: [[0, 0], [280, 0]] } },
            { id: "k_valve", type: "valve", x: 675, y: 210, w: 72, h: 62, props: { label: "Vanne Eau", activeTag: "M1", motorIndex: 1, action: "faceplate" } },
            { id: "k_tank", type: "tank", x: 860, y: 115, w: 125, h: 195, props: { label: "Chauffe-Eau (EX)", valueTag: "EX", min: 0, max: 1000, hiAlarm: 900, loAlarm: 150, fluidColor: "#2563eb" } },
            { id: "k_spark", type: "sparkline", x: 605, y: 75, w: 225, h: 110, props: { label: "Température Eau (EY)", min: 0, max: 1000, valueTag: "EY", action: "open_trend" } },
            // Curseurs de dosage (écrivent dans les tags TW.*)
            { id: "k_s1", type: "slider", x: 50, y: 345, w: 170, h: 56, props: { label: "Dose Café (TW.Cafe)", min: 0, max: 100, valueTag: "TW.Cafe", action: "write_slider" } },
            { id: "k_s2", type: "slider", x: 235, y: 345, w: 170, h: 56, props: { label: "Dose Crème (TW.Creme)", min: 0, max: 100, valueTag: "TW.Creme", action: "write_slider" } },
            { id: "k_s3", type: "slider", x: 420, y: 345, w: 170, h: 56, props: { label: "Dose Cacao (TW.Cacao)", min: 0, max: 100, valueTag: "TW.Cacao", action: "write_slider" } },
            { id: "k_s4", type: "slider", x: 605, y: 345, w: 170, h: 56, props: { label: "Dose Sucre (TW.Sucre)", min: 0, max: 100, valueTag: "TW.Sucre", action: "write_slider" } },
            // Start & État
            { id: "k_start", type: "button", x: 50, y: 440, w: 170, h: 56, props: { label: "▶ START (TW.Start)", colorOn: "#10b981", activeTag: "TW.Start", action: "toggle_tag", actionTag: "TW.Start" } },
            { id: "k_pv", type: "pv_sp", x: 250, y: 430, w: 185, h: 76, props: { label: "Étape GRAFCET TW", valueTag: "TW.GrafcetStep", setpointTag: "PLC_PRG.nConsigne", action: "edit_sp" } },
            { id: "k_trend", type: "button", x: 825, y: 445, w: 165, h: 46, props: { label: "📈 Historical Trend", action: "open_trend" } },
          ],
        },
      ],
    },
  ];

  function clonePreset(presetId) {
    const found = PRESETS.find((p) => p.id === presetId) || PRESETS[0];
    return JSON.parse(JSON.stringify(found));
  }

  root.FTViewPresets = {
    PRESETS,
    clonePreset,
  };
})(window);
