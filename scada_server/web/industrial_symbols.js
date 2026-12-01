/**
 * FT-View — Bibliothèque de Composants Industriels SVG Paramétriques
 * Couvre 3 familles :
 *   1) Procédé continu (Cuve, Trémie, Tuyau orthogonal, Pompe, Vanne, Agitateur, Vis sans fin, Échangeur)
 *   2) Mécatronique fischertechnik 30 402 (Convoyeur, Barrière, Ascenseur, Vérin, Capteur, Bloc Moteur)
 *   3) Instrumentation & SCADA (Boîtier PV/SP, Bargraphe, Cadran, Voyant/Alarme, Bouton, Curseur, Mini-Courbe, Titre)
 *
 * Supporte 3 thèmes visuels :
 *   - "isa101"   : High-Performance HMI Sombre (sobre, couleur réservée aux états actifs et alarmes)
 *   - "modern"   : Supervision Web Moderne Claire
 *   - "rsview98" : Hommage Rétro RSView32 / Windows 98
 */
(function (root) {
  "use strict";

  function esc(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function clamp(v, lo, hi) {
    return Math.min(hi, Math.max(lo, v));
  }

  // =========================================================================
  // RÉSOLUTION DE TAGS SUR LE SNAPSHOT TEMPS RÉEL SCADA
  // =========================================================================
  function resolveTag(state, path) {
    if (!path || !state) return undefined;
    const p = String(path).trim();
    if (!p) return undefined;
    const up = p.toUpperCase();

    if (/^E[1-8]$/.test(up)) {
      return Boolean(state.inputs && state.inputs[up]);
    }
    if (up === "EX" || up === "EY") {
      return Number((state.analog && state.analog[up]) ?? 0);
    }
    if (/^M[1-4]$/.test(up)) {
      const idx = parseInt(up.slice(1), 10) - 1;
      return Number((state.motors && state.motors[idx]) ?? 0);
    }
    if (up === "ESTOP" || up === "E-STOP") {
      return Boolean(state.estop);
    }
    if (up === "GEMMA") {
      return String(state.gemma || "A1");
    }
    if (up === "ALARMS.COUNT") {
      return (state.alarms_active || []).length;
    }
    if (p.startsWith("SIM.") || p.startsWith("sim.")) {
      const k = p.slice(4);
      if (state.sim_telemetry && k in state.sim_telemetry) {
        return state.sim_telemetry[k];
      }
      return 0;
    }
    if (state.tags && p in state.tags) {
      return state.tags[p];
    }
    // Recherche insensible à la casse dans state.tags
    if (state.tags) {
      const low = p.toLowerCase();
      for (const k of Object.keys(state.tags)) {
        if (k.toLowerCase() === low) return state.tags[k];
      }
    }
    return undefined;
  }

  function isTruthyTag(val) {
    if (val === undefined || val === null) return false;
    if (typeof val === "boolean") return val;
    if (typeof val === "number") return val !== 0;
    const s = String(val).toLowerCase().trim();
    return s !== "" && s !== "0" && s !== "false" && s !== "off" && s !== "stop";
  }

  function listAvailableTags(state) {
    const set = new Set([
      "EX", "EY",
      "E1", "E2", "E3", "E4", "E5", "E6", "E7", "E8",
      "M1", "M2", "M3", "M4",
      "ESTOP", "GEMMA", "ALARMS.COUNT",
      "SIM.tank_level", "SIM.barrier_pos", "SIM.elevator_pos",
    ]);
    if (state && state.tags) {
      for (const k of Object.keys(state.tags)) set.add(k);
    }
    if (state && state.sim_telemetry) {
      for (const k of Object.keys(state.sim_telemetry)) set.add(`SIM.${k}`);
    }
    return Array.from(set);
  }

  // =========================================================================
  // PALETTES DES 3 THÈMES VISUELS
  // =========================================================================
  const THEMES = {
    isa101: {
      id: "isa101",
      name: "ISA-101 Sombre",
      canvasBg: "#111827",
      gridColor: "rgba(148, 163, 184, 0.11)",
      metalFill: "#263244",
      metalFill2: "#1e293b",
      metalStroke: "#64748b",
      pipeIdle: "#475569",
      fluidDefault: "#38bdf8",
      activeColor: "#10b981",
      warnColor: "#f59e0b",
      alarmColor: "#ef4444",
      textColor: "#e2e8f0",
      mutedText: "#94a3b8",
      panelBg: "#1a2232",
      panelBorder: "#334155",
      readoutBg: "#0b1120",
      readoutText: "#38bdf8",
      spText: "#34d399",
      btnBg: "#1e293b",
      btnText: "#f1f5f9",
    },
    modern: {
      id: "modern",
      name: "Moderne Clair",
      canvasBg: "#eef2f6",
      gridColor: "rgba(15, 23, 42, 0.08)",
      metalFill: "#d5dde8",
      metalFill2: "#e2e8f0",
      metalStroke: "#475569",
      pipeIdle: "#94a3b8",
      fluidDefault: "#0284c7",
      activeColor: "#059669",
      warnColor: "#d97706",
      alarmColor: "#dc2626",
      textColor: "#0f172a",
      mutedText: "#475569",
      panelBg: "#ffffff",
      panelBorder: "#cbd5e1",
      readoutBg: "#0f172a",
      readoutText: "#38bdf8",
      spText: "#4ade80",
      btnBg: "#ffffff",
      btnText: "#0f172a",
    },
    rsview98: {
      id: "rsview98",
      name: "Rétro RSView 98",
      canvasBg: "#3b7a80",
      gridColor: "rgba(255, 255, 255, 0.14)",
      metalFill: "url(#ftv-metal-grad)",
      metalFill2: "#c0c0c0",
      metalStroke: "#222222",
      pipeIdle: "#808080",
      fluidDefault: "#1d4ed8",
      activeColor: "#00cc00",
      warnColor: "#ffff00",
      alarmColor: "#ff0000",
      textColor: "#ffffff",
      mutedText: "#e5e7eb",
      panelBg: "#c0c0c0",
      panelBorder: "#404040",
      readoutBg: "#000000",
      readoutText: "#00ff00",
      spText: "#00ff00",
      btnBg: "#c0c0c0",
      btnText: "#000000",
    },
  };

  function getTheme(themeId) {
    return THEMES[themeId] || THEMES.isa101;
  }

  // =========================================================================
  // CATALOGUE DES COMPOSANTS INDUSTRIELS
  // =========================================================================
  const CATALOG = [
    // --- PROCÉDÉ CONTINU ---
    {
      type: "tank",
      category: "process",
      icon: "🛢️",
      label: "Cuve",
      defaultW: 110,
      defaultH: 150,
      defaults: {
        label: "Cuve 1",
        unit: "",
        min: 0,
        max: 1000,
        hiAlarm: 850,
        loAlarm: 120,
        fluidColor: "",
        cutaway: false,
        valueTag: "EX",
        alarmTag: "",
        action: "none",
      },
    },
    {
      type: "hopper",
      category: "process",
      icon: "🔻",
      label: "Trémie / Silo",
      defaultW: 130,
      defaultH: 110,
      defaults: {
        label: "Ingrédient",
        min: 0,
        max: 100,
        fluidColor: "#f97316",
        valueTag: "Batch.Ing3",
        activeTag: "M3",
        action: "none",
      },
    },
    {
      type: "pipe",
      category: "process",
      icon: "〰️",
      label: "Tuyau orthogonal",
      defaultW: 140,
      defaultH: 20,
      isPipe: true,
      defaults: {
        label: "Tuyau",
        thickness: 10,
        fluidColor: "",
        activeTag: "M1",
        points: [[0, 0], [140, 0]],
        action: "none",
      },
    },
    {
      type: "pump",
      category: "process",
      icon: "⚙️",
      label: "Pompe",
      defaultW: 72,
      defaultH: 64,
      defaults: {
        label: "P1",
        activeTag: "M1",
        alarmTag: "",
        motorIndex: 1,
        action: "faceplate",
      },
    },
    {
      type: "valve",
      category: "process",
      icon: "🚰",
      label: "Vanne",
      defaultW: 68,
      defaultH: 62,
      defaults: {
        label: "V1",
        activeTag: "M2",
        motorIndex: 2,
        action: "faceplate",
      },
    },
    {
      type: "agitator",
      category: "process",
      icon: "🌀",
      label: "Agitateur",
      defaultW: 76,
      defaultH: 110,
      defaults: {
        label: "AG1",
        activeTag: "M4",
        motorIndex: 4,
        action: "faceplate",
      },
    },
    {
      type: "screw",
      category: "process",
      icon: "🔩",
      label: "Vis sans fin",
      defaultW: 180,
      defaultH: 48,
      defaults: {
        label: "Vis Doseuse",
        activeTag: "M3",
        fluidColor: "#7c3aed",
        motorIndex: 3,
        action: "faceplate",
      },
    },
    {
      type: "exchanger",
      category: "process",
      icon: "🔥",
      label: "Échangeur",
      defaultW: 84,
      defaultH: 90,
      defaults: {
        label: "Éch. Th.",
        valueTag: "EY",
        activeTag: "M4",
        unit: "°C",
        action: "none",
      },
    },

    // --- MÉCATRONIQUE FISCHERTECHNIK 30 402 ---
    {
      type: "conveyor",
      category: "mecha",
      icon: "🛤️",
      label: "Convoyeur",
      defaultW: 190,
      defaultH: 54,
      defaults: {
        label: "Tapis M2",
        activeTag: "M2",
        motorIndex: 2,
        action: "faceplate",
      },
    },
    {
      type: "barrier",
      category: "mecha",
      icon: "🚧",
      label: "Barrière",
      defaultW: 170,
      defaultH: 100,
      defaults: {
        label: "Barrière M1",
        valueTag: "SIM.barrier_pos",
        activeTag: "M1",
        sensorTag: "EX",
        motorIndex: 1,
        action: "faceplate",
      },
    },
    {
      type: "elevator",
      category: "mecha",
      icon: "🛗",
      label: "Ascenseur",
      defaultW: 100,
      defaultH: 180,
      defaults: {
        label: "Ascenseur",
        valueTag: "SIM.elevator_pos",
        activeTag: "M1",
        topTag: "E1",
        botTag: "E2",
        motorIndex: 1,
        action: "faceplate",
      },
    },
    {
      type: "cylinder",
      category: "mecha",
      icon: "↔️",
      label: "Vérin",
      defaultW: 150,
      defaultH: 52,
      defaults: {
        label: "Vérin M3",
        activeTag: "M3",
        motorIndex: 3,
        action: "faceplate",
      },
    },
    {
      type: "sensor",
      category: "mecha",
      icon: "📡",
      label: "Capteur",
      defaultW: 66,
      defaultH: 48,
      defaults: {
        label: "E1",
        activeTag: "E1",
        action: "toggle_sim_input",
        targetInput: "E1",
      },
    },
    {
      type: "motor_block",
      category: "mecha",
      icon: "⚡",
      label: "Moteur M1-M4",
      defaultW: 86,
      defaultH: 68,
      defaults: {
        label: "Moteur M1",
        activeTag: "M1",
        motorIndex: 1,
        action: "faceplate",
      },
    },

    // --- INSTRUMENTATION & SCADA ---
    {
      type: "pv_sp",
      category: "scada",
      icon: "🔢",
      label: "Boîtier PV / SP",
      defaultW: 140,
      defaultH: 74,
      defaults: {
        label: "Niveau Cuve",
        unit: "",
        valueTag: "EX",
        setpointTag: "PLC_PRG.nConsigne",
        hiAlarm: 850,
        loAlarm: 100,
        action: "edit_sp",
      },
    },
    {
      type: "bargraph",
      category: "scada",
      icon: "📊",
      label: "Bargraphe",
      defaultW: 54,
      defaultH: 130,
      defaults: {
        label: "EX",
        min: 0,
        max: 1000,
        hiAlarm: 850,
        fluidColor: "",
        valueTag: "EX",
        action: "none",
      },
    },
    {
      type: "gauge",
      category: "scada",
      icon: "🧭",
      label: "Cadran / Jauge",
      defaultW: 130,
      defaultH: 100,
      defaults: {
        label: "EX",
        unit: "",
        min: 0,
        max: 1000,
        hiAlarm: 800,
        valueTag: "EX",
        action: "none",
      },
    },
    {
      type: "lamp",
      category: "scada",
      icon: "🚨",
      label: "Voyant / Alarme",
      defaultW: 110,
      defaultH: 42,
      defaults: {
        label: "ALARME",
        style: "banner", // "banner" | "round"
        activeTag: "PLC_PRG.bAlarme",
        colorOn: "#ef4444",
        action: "none",
      },
    },
    {
      type: "button",
      category: "scada",
      icon: "🔘",
      label: "Bouton Action",
      defaultW: 120,
      defaultH: 40,
      defaults: {
        label: "START",
        colorOn: "#10b981",
        activeTag: "PLC_PRG.bAuto",
        action: "toggle_tag",
        actionTag: "PLC_PRG.bAuto",
        actionValue: true,
        targetViewId: "",
        motorIndex: 1,
        motorState: 2,
      },
    },
    {
      type: "slider",
      category: "scada",
      icon: "🎚️",
      label: "Curseur Consigne",
      defaultW: 160,
      defaultH: 52,
      defaults: {
        label: "Consigne",
        min: 0,
        max: 1000,
        valueTag: "PLC_PRG.nConsigne",
        action: "write_slider",
      },
    },
    {
      type: "sparkline",
      category: "scada",
      icon: "📈",
      label: "Mini-Courbe",
      defaultW: 190,
      defaultH: 90,
      defaults: {
        label: "Tendance EX",
        min: 0,
        max: 1000,
        valueTag: "EX",
        setpointTag: "PLC_PRG.nConsigne",
        action: "open_trend",
      },
    },
    {
      type: "label",
      category: "scada",
      icon: "🏷️",
      label: "Cadre / Titre",
      defaultW: 210,
      defaultH: 40,
      defaults: {
        label: "Batch Process",
        fontSize: 15,
        boxed: true,
        action: "none",
      },
    },
  ];

  function getCatalogEntry(type) {
    return CATALOG.find((c) => c.type === type) || null;
  }

  // =========================================================================
  // DÉFINITIONS SVG PARTAGÉES (DÉGRADÉS MÉTALLIQUES RSVIEW / OMBRES)
  // =========================================================================
  function renderSharedDefs() {
    return `
      <defs>
        <linearGradient id="ftv-metal-grad" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stop-color="#6b7280"/>
          <stop offset="28%" stop-color="#e5e7eb"/>
          <stop offset="55%" stop-color="#f8fafc"/>
          <stop offset="82%" stop-color="#9ca3af"/>
          <stop offset="100%" stop-color="#4b5563"/>
        </linearGradient>
        <linearGradient id="ftv-metal-v" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#9ca3af"/>
          <stop offset="40%" stop-color="#f3f4f6"/>
          <stop offset="100%" stop-color="#4b5563"/>
        </linearGradient>
      </defs>
    `;
  }

  // =========================================================================
  // RENDU SVG DE CHAQUE COMPOSANT
  // =========================================================================
  function renderComponentSVG(comp, state, theme, sparkHistory) {
    const t = theme || THEMES.isa101;
    const p = comp.props || {};
    const w = Math.max(24, Number(comp.w || 100));
    const h = Math.max(20, Number(comp.h || 80));
    const isRetro = t.id === "rsview98";

    const rawVal = resolveTag(state, p.valueTag);
    const numVal = Number(rawVal ?? 0);
    const rawSp = resolveTag(state, p.setpointTag);
    const activeRaw = resolveTag(state, p.activeTag);
    const isActive = isTruthyTag(activeRaw);
    const alarmRaw = p.alarmTag ? resolveTag(state, p.alarmTag) : false;
    const isAlarmTag = isTruthyTag(alarmRaw);

    switch (comp.type) {
      // ---------------------------------------------------------------------
      // 1. CUVE CYLINDRIQUE
      // ---------------------------------------------------------------------
      case "tank": {
        const min = Number(p.min ?? 0);
        const max = Number(p.max ?? 1000);
        const ratio = clamp((numVal - min) / (max - min || 1), 0, 1);
        const hi = p.hiAlarm !== "" && p.hiAlarm !== undefined ? Number(p.hiAlarm) : null;
        const lo = p.loAlarm !== "" && p.loAlarm !== undefined ? Number(p.loAlarm) : null;
        const inAlarm = isAlarmTag || (hi !== null && numVal >= hi) || (lo !== null && numVal <= lo);
        const fluid = inAlarm ? t.alarmColor : (p.fluidColor || t.fluidDefault);

        const bodyX = 10;
        const bodyY = 18;
        const bodyW = w - 20;
        const bodyH = h - 42;
        const innerX = bodyX + 6;
        const innerW = Math.max(10, bodyW - 12);
        const innerH = Math.max(10, bodyH - 8);
        const fillH = innerH * ratio;
        const fillY = bodyY + 4 + (innerH - fillH);

        const hiY = hi !== null ? bodyY + 4 + innerH * (1 - clamp((hi - min) / (max - min || 1), 0, 1)) : null;
        const loY = lo !== null ? bodyY + 4 + innerH * (1 - clamp((lo - min) / (max - min || 1), 0, 1)) : null;

        return `
          <!-- Dômes haut et bas -->
          <ellipse cx="${w / 2}" cy="${bodyY}" rx="${bodyW / 2}" ry="11" fill="${t.metalFill}" stroke="${inAlarm ? t.alarmColor : t.metalStroke}" stroke-width="${inAlarm ? 2.5 : 1.5}"/>
          <ellipse cx="${w / 2}" cy="${bodyY + bodyH}" rx="${bodyW / 2}" ry="11" fill="${t.metalFill}" stroke="${inAlarm ? t.alarmColor : t.metalStroke}" stroke-width="${inAlarm ? 2.5 : 1.5}"/>
          <!-- Corps cylindrique -->
          <rect x="${bodyX}" y="${bodyY}" width="${bodyW}" height="${bodyH}" fill="${t.metalFill}" stroke="${inAlarm ? t.alarmColor : t.metalStroke}" stroke-width="${inAlarm ? 2.5 : 1.5}"/>
          <!-- Fenêtre niveau -->
          <rect x="${innerX}" y="${bodyY + 4}" width="${innerW}" height="${innerH}" rx="${p.cutaway ? 2 : 4}" fill="${t.readoutBg}" stroke="${t.panelBorder}" stroke-width="1"/>
          <rect x="${innerX + 1}" y="${fillY.toFixed(1)}" width="${Math.max(2, innerW - 2)}" height="${fillH.toFixed(1)}" rx="2" fill="${fluid}" opacity="${isRetro ? 0.95 : 0.85}"/>
          ${hiY !== null ? `<line x1="${bodyX - 3}" y1="${hiY.toFixed(1)}" x2="${innerX + 4}" y2="${hiY.toFixed(1)}" stroke="${t.alarmColor}" stroke-width="2"/>` : ""}
          ${loY !== null ? `<line x1="${bodyX - 3}" y1="${loY.toFixed(1)}" x2="${innerX + 4}" y2="${loY.toFixed(1)}" stroke="${t.warnColor}" stroke-width="2"/>` : ""}
          <!-- Pourcentage au centre -->
          <text x="${w / 2}" y="${bodyY + bodyH / 2 + 4}" text-anchor="middle" font-size="11" font-weight="700" font-family="var(--mono)" fill="#ffffff" style="paint-order:stroke;stroke:#000000;stroke-width:2.5px;">${Math.round(ratio * 100)}%</text>
          <!-- Étiquette bas -->
          <text x="${w / 2}" y="${h - 4}" text-anchor="middle" font-size="11" font-weight="600" fill="${t.textColor}">${esc(p.label || "Cuve")}</text>
        `;
      }

      // ---------------------------------------------------------------------
      // 2. TRÉMIE / SILO CONIQUE (ex. Ingrédient 3 poudre)
      // ---------------------------------------------------------------------
      case "hopper": {
        const min = Number(p.min ?? 0);
        const max = Number(p.max ?? 100);
        const ratio = clamp((numVal - min) / (max - min || 1), 0, 1);
        const fluid = p.fluidColor || "#f97316";
        const topH = h * 0.48;
        const fillH = (topH - 10) * ratio;
        const fillY = 10 + (topH - 10) - fillH;

        return `
          <rect x="6" y="8" width="${w - 12}" height="${topH}" fill="${t.readoutBg}" stroke="${t.metalStroke}" stroke-width="1.8"/>
          <rect x="8" y="${fillY.toFixed(1)}" width="${w - 16}" height="${fillH.toFixed(1)}" fill="${fluid}" opacity="0.9"/>
          <polygon points="6,${8 + topH} ${w - 6},${8 + topH} ${w * 0.64},${h - 14} ${w * 0.36},${h - 14}" fill="${t.metalFill}" stroke="${t.metalStroke}" stroke-width="1.8"/>
          ${isActive ? `<rect x="${w * 0.45}" y="${h - 14}" width="${w * 0.10}" height="14" fill="${fluid}" class="ftv-flow-vert"/>` : ""}
          <text x="${w / 2}" y="${8 + topH / 2 + 4}" text-anchor="middle" font-size="11" font-weight="700" font-family="var(--mono)" fill="#fff" style="paint-order:stroke;stroke:#000;stroke-width:2px;">${Math.round(numVal)}</text>
          <text x="${w / 2}" y="${h - 2}" text-anchor="middle" font-size="10.5" font-weight="600" fill="${t.textColor}">${esc(p.label || "Trémie")}</text>
        `;
      }

      // ---------------------------------------------------------------------
      // 3. TUYAU ORTHOGONAL (POINTS RELATIFS)
      // ---------------------------------------------------------------------
      case "pipe": {
        const pts = Array.isArray(p.points) && p.points.length >= 2 ? p.points : [[0, h / 2], [w, h / 2]];
        const d = pts.map((pt, i) => `${i === 0 ? "M" : "L"} ${pt[0]} ${pt[1]}`).join(" ");
        const thick = clamp(Number(p.thickness || 10), 4, 24);
        const fluid = p.fluidColor || t.fluidDefault;
        const pipeColor = isActive ? fluid : t.pipeIdle;
        const reverse = Number(activeRaw) === 1;

        return `
          <path d="${d}" fill="none" stroke="${t.metalStroke}" stroke-width="${thick + 3}" stroke-linecap="round" stroke-linejoin="round"/>
          <path d="${d}" fill="none" stroke="${pipeColor}" stroke-width="${thick}" stroke-linecap="round" stroke-linejoin="round"/>
          ${isActive ? `<path d="${d}" fill="none" stroke="#ffffff" stroke-width="${Math.max(2, thick * 0.35)}" stroke-dasharray="8 10" stroke-linecap="round" stroke-linejoin="round" opacity="0.85" class="${reverse ? "ftv-pipe-flow-rev" : "ftv-pipe-flow"}"/>` : ""}
        `;
      }

      // ---------------------------------------------------------------------
      // 4. POMPE CENTRIFUGE
      // ---------------------------------------------------------------------
      case "pump": {
        const cx = w * 0.56;
        const cy = h * 0.44;
        const r = Math.min(w, h) * 0.30;
        const stColor = isAlarmTag ? t.alarmColor : (isActive ? t.activeColor : t.metalFill2);
        const dirClass = isActive ? (Number(activeRaw) === 1 ? "ftv-spin-ccw" : "ftv-spin-cw") : "";

        return `
          <!-- Corps moteur à gauche -->
          <rect x="4" y="${cy - r * 0.65}" width="${w * 0.32}" height="${r * 1.3}" rx="3" fill="${isActive ? t.activeColor : (isRetro ? "#cc2222" : t.metalFill)}" stroke="${t.metalStroke}" stroke-width="1.5"/>
          <line x1="${4 + w * 0.32}" y1="${cy}" x2="${cx - r}" y2="${cy}" stroke="${t.metalStroke}" stroke-width="4"/>
          <!-- Volute -->
          <rect x="${cx}" y="${cy - r}" width="${r * 1.35}" height="${r * 0.55}" fill="${t.metalFill}" stroke="${t.metalStroke}" stroke-width="1.5"/>
          <circle cx="${cx}" cy="${cy}" r="${r}" fill="${stColor}" stroke="${t.metalStroke}" stroke-width="2"/>
          <g class="${dirClass}" style="transform-origin:${cx}px ${cy}px;">
            <line x1="${cx - r * 0.65}" y1="${cy}" x2="${cx + r * 0.65}" y2="${cy}" stroke="${isActive ? "#fff" : t.textColor}" stroke-width="2.4"/>
            <line x1="${cx}" y1="${cy - r * 0.65}" x2="${cx}" y2="${cy + r * 0.65}" stroke="${isActive ? "#fff" : t.textColor}" stroke-width="2.4"/>
            <circle cx="${cx}" cy="${cy}" r="3.5" fill="${t.metalStroke}"/>
          </g>
          <text x="${w / 2}" y="${h - 3}" text-anchor="middle" font-size="10.5" font-weight="700" fill="${t.textColor}">${esc(p.label || "P1")}</text>
        `;
      }

      // ---------------------------------------------------------------------
      // 5. VANNE INDUSTRIELLE
      // ---------------------------------------------------------------------
      case "valve": {
        const cx = w / 2;
        const cy = h * 0.58;
        const vw = w * 0.36;
        const vh = h * 0.22;
        const stColor = isAlarmTag ? t.alarmColor : (isActive ? t.activeColor : (isRetro ? "#cc2222" : t.metalFill2));

        return `
          <!-- Actionneur haut -->
          <line x1="${cx}" y1="${cy - vh}" x2="${cx}" y2="12" stroke="${t.metalStroke}" stroke-width="3"/>
          <rect x="${cx - 14}" y="5" width="28" height="12" rx="3" fill="${stColor}" stroke="${t.metalStroke}" stroke-width="1.5"/>
          <!-- Corps papillon (2 triangles) -->
          <polygon points="${cx - vw},${cy - vh} ${cx - vw},${cy + vh} ${cx},${cy}" fill="${stColor}" stroke="${t.metalStroke}" stroke-width="1.6"/>
          <polygon points="${cx + vw},${cy - vh} ${cx + vw},${cy + vh} ${cx},${cy}" fill="${stColor}" stroke="${t.metalStroke}" stroke-width="1.6"/>
          <circle cx="${cx}" cy="${cy}" r="4" fill="${t.metalFill}" stroke="${t.metalStroke}" stroke-width="1.5"/>
          <text x="${cx}" y="${h - 3}" text-anchor="middle" font-size="10.5" font-weight="700" fill="${t.textColor}">${esc(p.label || "V1")}</text>
        `;
      }

      // ---------------------------------------------------------------------
      // 6. AGITATEUR / MÉLANGEUR
      // ---------------------------------------------------------------------
      case "agitator": {
        const cx = w / 2;
        const bladeY = h - 26;
        const stColor = isActive ? t.activeColor : t.metalFill;

        return `
          <rect x="${cx - 16}" y="4" width="32" height="22" rx="4" fill="${stColor}" stroke="${t.metalStroke}" stroke-width="1.5"/>
          <line x1="${cx}" y1="26" x2="${cx}" y2="${bladeY}" stroke="${t.metalStroke}" stroke-width="3.5"/>
          <g class="${isActive ? "ftv-agitator-spin" : ""}" style="transform-origin:${cx}px ${bladeY}px;">
            <ellipse cx="${cx - 16}" cy="${bladeY}" rx="15" ry="5" fill="${t.metalFill2}" stroke="${t.metalStroke}" stroke-width="1.5"/>
            <ellipse cx="${cx + 16}" cy="${bladeY}" rx="15" ry="5" fill="${t.metalFill2}" stroke="${t.metalStroke}" stroke-width="1.5"/>
          </g>
          <text x="${cx}" y="${h - 4}" text-anchor="middle" font-size="10.5" font-weight="700" fill="${t.textColor}">${esc(p.label || "AG1")}</text>
        `;
      }

      // ---------------------------------------------------------------------
      // 7. VIS SANS FIN (SCREW CONVEYOR)
      // ---------------------------------------------------------------------
      case "screw": {
        const tubeH = h - 18;
        const tubeW = w - 28;
        const bg = p.fluidColor || "#581c87";
        const reverse = Number(activeRaw) === 1;
        let spires = "";
        for (let x = -16; x < tubeW + 16; x += 16) {
          spires += `<polygon points="${x},3 ${x + 7},3 ${x + 13},${tubeH - 3} ${x + 6},${tubeH - 3}" fill="#e2e8f0" stroke="#475569" stroke-width="0.8"/>`;
        }
        const clipId = `clip-scr-${esc(comp.id)}`;

        return `
          <defs><clipPath id="${clipId}"><rect x="4" y="4" width="${tubeW}" height="${tubeH}"/></clipPath></defs>
          <rect x="4" y="4" width="${tubeW}" height="${tubeH}" rx="4" fill="${bg}" stroke="${t.metalStroke}" stroke-width="1.8"/>
          <g clip-path="url(#${clipId})">
            <g class="${isActive ? (reverse ? "ftv-screw-left" : "ftv-screw-right") : ""}">
              ${spires}
            </g>
          </g>
          <!-- Moteur en bout -->
          <rect x="${tubeW + 6}" y="${4 + tubeH * 0.2}" width="20" height="${tubeH * 0.6}" rx="2" fill="${isActive ? t.activeColor : (isRetro ? "#cc2222" : t.metalFill)}" stroke="${t.metalStroke}" stroke-width="1.5"/>
          <text x="${w / 2}" y="${h - 2}" text-anchor="middle" font-size="10.5" font-weight="600" fill="${t.textColor}">${esc(p.label || "Vis")}</text>
        `;
      }

      // ---------------------------------------------------------------------
      // 8. ÉCHANGEUR THERMIQUE
      // ---------------------------------------------------------------------
      case "exchanger": {
        const bodyH = h - 22;
        const coilColor = isActive ? "#f97316" : t.metalStroke;
        return `
          <rect x="8" y="6" width="${w - 16}" height="${bodyH}" rx="6" fill="${t.metalFill}" stroke="${t.metalStroke}" stroke-width="1.8"/>
          <path d="M 16 18 H ${w - 16} L 16 ${18 + bodyH * 0.24} H ${w - 16} L 16 ${18 + bodyH * 0.50} H ${w - 16} L 16 ${bodyH - 4} H ${w - 16}"
                fill="none" stroke="${coilColor}" stroke-width="3" stroke-linejoin="round"/>
          ${p.valueTag ? `<rect x="${w * 0.2}" y="${bodyH / 2 - 8}" width="${w * 0.6}" height="18" rx="3" fill="${t.readoutBg}" stroke="${t.panelBorder}"/><text x="${w / 2}" y="${bodyH / 2 + 5}" text-anchor="middle" font-size="10.5" font-family="var(--mono)" font-weight="700" fill="${t.readoutText}">${Math.round(numVal)}${esc(p.unit || "")}</text>` : ""}
          <text x="${w / 2}" y="${h - 3}" text-anchor="middle" font-size="10.5" font-weight="600" fill="${t.textColor}">${esc(p.label || "Échangeur")}</text>
        `;
      }

      // ---------------------------------------------------------------------
      // 9. CONVOYEUR / TAPIS ROULANT (MECA FT)
      // ---------------------------------------------------------------------
      case "conveyor": {
        const r = Math.min(14, (h - 20) / 2);
        const yMid = 6 + r;
        const dir = Number(activeRaw);
        const animClass = dir === 2 ? "ftv-pipe-flow" : (dir === 1 ? "ftv-pipe-flow-rev" : "");
        const beltColor = isActive ? t.activeColor : t.pipeIdle;

        return `
          <rect x="${6 + r}" y="6" width="${w - 12 - r * 2}" height="${r * 2}" fill="${t.metalFill}" stroke="${t.metalStroke}" stroke-width="1.8"/>
          <circle cx="${6 + r}" cy="${yMid}" r="${r}" fill="${t.metalFill2}" stroke="${t.metalStroke}" stroke-width="2"/>
          <circle cx="${w - 6 - r}" cy="${yMid}" r="${r}" fill="${t.metalFill2}" stroke="${t.metalStroke}" stroke-width="2"/>
          <line x1="${6 + r}" y1="9" x2="${w - 6 - r}" y2="9" stroke="${beltColor}" stroke-width="4" stroke-dasharray="10 8" class="${animClass}"/>
          <line x1="${6 + r}" y1="${6 + r * 2 - 3}" x2="${w - 6 - r}" y2="${6 + r * 2 - 3}" stroke="${beltColor}" stroke-width="3" stroke-dasharray="10 8" class="${dir === 2 ? "ftv-pipe-flow-rev" : (dir === 1 ? "ftv-pipe-flow" : "")}"/>
          <text x="${w / 2}" y="${h - 3}" text-anchor="middle" font-size="10.5" font-weight="700" fill="${t.textColor}">${esc(p.label || "Convoyeur")} ${dir === 2 ? "→" : (dir === 1 ? "←" : "")}</text>
        `;
      }

      // ---------------------------------------------------------------------
      // 10. BARRIÈRE DE PARKING (MECA FT)
      // ---------------------------------------------------------------------
      case "barrier": {
        const pos = clamp(Number(rawVal ?? 0), 0, 100); // 0 = fermée (horizontale), 100 = ouverte (-80°)
        const angle = -(pos / 100) * 80;
        const px = 28;
        const py = h - 34;
        const armLen = Math.max(40, w - 46);
        const optVal = p.sensorTag ? Number(resolveTag(state, p.sensorTag) ?? 1000) : 1000;
        const obstacle = optVal < 400;

        return `
          <!-- Sol -->
          <line x1="6" y1="${h - 14}" x2="${w - 6}" y2="${h - 14}" stroke="${t.metalStroke}" stroke-width="2"/>
          <!-- Faisceau optique -->
          <line x1="${px + 12}" y1="${h - 20}" x2="${w - 14}" y2="${h - 20}" stroke="${obstacle ? t.alarmColor : t.activeColor}" stroke-width="2" stroke-dasharray="${obstacle ? "3 3" : "none"}" opacity="0.8"/>
          <!-- Bras pivotant -->
          <g transform="translate(${px}, ${py}) rotate(${angle.toFixed(1)})">
            <rect x="0" y="-4" width="${armLen}" height="8" rx="3" fill="#f8fafc" stroke="${t.metalStroke}" stroke-width="1.2"/>
            <rect x="14" y="-4" width="14" height="8" fill="#ef4444"/>
            <rect x="44" y="-4" width="14" height="8" fill="#ef4444"/>
            <rect x="${Math.min(armLen - 16, 74)}" y="-4" width="14" height="8" fill="#ef4444"/>
          </g>
          <!-- Fût motorisé -->
          <rect x="12" y="${py - 12}" width="32" height="${h - py - 2}" rx="4" fill="${isActive ? t.activeColor : t.metalFill}" stroke="${t.metalStroke}" stroke-width="1.8"/>
          <circle cx="${px}" cy="${py}" r="5" fill="${t.panelBg}" stroke="${t.metalStroke}" stroke-width="1.5"/>
          <text x="${w / 2}" y="${h - 2}" text-anchor="middle" font-size="10.5" font-weight="700" fill="${t.textColor}">${esc(p.label || "Barrière")} (${Math.round(pos)}%)</text>
        `;
      }

      // ---------------------------------------------------------------------
      // 11. ASCENSEUR (MECA FT)
      // ---------------------------------------------------------------------
      case "elevator": {
        const pos = clamp(Number(rawVal ?? 0), 0, 100); // 0 = RDC, 100 = Étage
        const shaftX = 16;
        const shaftW = w - 32;
        const shaftY = 14;
        const shaftH = h - 36;
        const cabH = Math.max(28, shaftH * 0.28);
        const cabY = shaftY + (shaftH - cabH) * (1 - pos / 100);
        const topActive = isTruthyTag(resolveTag(state, p.topTag));
        const botActive = isTruthyTag(resolveTag(state, p.botTag));

        return `
          <rect x="${shaftX}" y="${shaftY}" width="${shaftW}" height="${shaftH}" rx="4" fill="${t.readoutBg}" stroke="${t.metalStroke}" stroke-width="1.8"/>
          <!-- Câble -->
          <line x1="${w / 2}" y1="${shaftY}" x2="${w / 2}" y2="${cabY.toFixed(1)}" stroke="${t.metalStroke}" stroke-width="2"/>
          <!-- Fins de course haut/bas -->
          <circle cx="${w - 8}" cy="${shaftY + 12}" r="4.5" fill="${topActive ? t.activeColor : t.pipeIdle}"/>
          <circle cx="${w - 8}" cy="${shaftY + shaftH - 12}" r="4.5" fill="${botActive ? t.activeColor : t.pipeIdle}"/>
          <!-- Cabine -->
          <rect x="${shaftX + 5}" y="${cabY.toFixed(1)}" width="${shaftW - 10}" height="${cabH.toFixed(1)}" rx="3" fill="${isActive ? t.activeColor : t.metalFill}" stroke="${t.metalStroke}" stroke-width="1.6"/>
          <text x="${w / 2}" y="${(cabY + cabH / 2 + 4).toFixed(1)}" text-anchor="middle" font-size="10.5" font-weight="700" fill="#fff">${Math.round(pos)}%</text>
          <text x="${w / 2}" y="${h - 4}" text-anchor="middle" font-size="10.5" font-weight="700" fill="${t.textColor}">${esc(p.label || "Ascenseur")}</text>
        `;
      }

      // ---------------------------------------------------------------------
      // 12. VÉRIN LINÉAIRE (MECA FT)
      // ---------------------------------------------------------------------
      case "cylinder": {
        const ext = isActive ? 0.85 : 0.15;
        const bodyW = w * 0.52;
        const bodyH = h - 22;
        const rodLen = (w - bodyW - 14) * ext;
        const cy = 6 + bodyH / 2;

        return `
          <rect x="6" y="6" width="${bodyW}" height="${bodyH}" rx="4" fill="${t.metalFill}" stroke="${t.metalStroke}" stroke-width="1.8"/>
          <rect x="${6 + bodyW}" y="${cy - 4}" width="${rodLen.toFixed(1)}" height="8" fill="#cbd5e1" stroke="${t.metalStroke}" stroke-width="1.2"/>
          <rect x="${(6 + bodyW + rodLen).toFixed(1)}" y="${cy - 9}" width="8" height="18" rx="2" fill="${isActive ? t.activeColor : t.metalFill2}" stroke="${t.metalStroke}" stroke-width="1.2"/>
          <text x="${w / 2}" y="${h - 3}" text-anchor="middle" font-size="10.5" font-weight="700" fill="${t.textColor}">${esc(p.label || "Vérin")}</text>
        `;
      }

      // ---------------------------------------------------------------------
      // 13. CAPTEUR TOR / PHOTOÉLECTRIQUE
      // ---------------------------------------------------------------------
      case "sensor": {
        const stColor = isActive ? t.activeColor : t.pipeIdle;
        return `
          <rect x="6" y="6" width="${w - 12}" height="${h - 22}" rx="6" fill="${t.panelBg}" stroke="${isActive ? t.activeColor : t.panelBorder}" stroke-width="${isActive ? 2 : 1.4}"/>
          <circle cx="20" cy="${6 + (h - 22) / 2}" r="6" fill="${stColor}" stroke="${t.metalStroke}" stroke-width="1.2"/>
          <text x="${w * 0.60}" y="${10 + (h - 22) / 2}" text-anchor="middle" font-size="11" font-family="var(--mono)" font-weight="700" fill="${isActive ? t.activeColor : t.textColor}">${isActive ? "ON" : "OFF"}</text>
          <text x="${w / 2}" y="${h - 3}" text-anchor="middle" font-size="10.5" font-weight="600" fill="${t.textColor}">${esc(p.label || "Capteur")}</text>
        `;
      }

      // ---------------------------------------------------------------------
      // 14. BLOC MOTEUR FISCHERTECHNIK M1-M4
      // ---------------------------------------------------------------------
      case "motor_block": {
        const st = Number(activeRaw ?? 0);
        const running = st === 1 || st === 2;
        const stText = st === 2 ? "DROITE ↻" : (st === 1 ? "GAUCHE ↺" : (st === 3 ? "FREIN" : "ARRÊT"));
        const stColor = running ? t.activeColor : (st === 3 ? t.warnColor : t.pipeIdle);

        return `
          <rect x="4" y="4" width="${w - 8}" height="${h - 8}" rx="6" fill="${t.panelBg}" stroke="${running ? t.activeColor : t.panelBorder}" stroke-width="${running ? 2 : 1.5}"/>
          <circle cx="22" cy="${h / 2}" r="11" fill="${stColor}" stroke="${t.metalStroke}" stroke-width="1.4"/>
          <g class="${st === 2 ? "ftv-spin-cw" : (st === 1 ? "ftv-spin-ccw" : "")}" style="transform-origin:22px ${h / 2}px;">
            <line x1="15" y1="${h / 2}" x2="29" y2="${h / 2}" stroke="#fff" stroke-width="2.2"/>
            <line x1="22" y1="${h / 2 - 7}" x2="22" y2="${h / 2 + 7}" stroke="#fff" stroke-width="2.2"/>
          </g>
          <text x="${w * 0.62}" y="${h / 2 - 4}" text-anchor="middle" font-size="11" font-weight="700" fill="${t.textColor}">${esc(p.label || "M1")}</text>
          <text x="${w * 0.62}" y="${h / 2 + 12}" text-anchor="middle" font-size="9.5" font-family="var(--mono)" font-weight="700" fill="${stColor}">${stText}</text>
        `;
      }

      // ---------------------------------------------------------------------
      // 15. BOÎTIER PV / SP (STYLE RSVIEW "Ingredient 1 / Setpoint / Level")
      // ---------------------------------------------------------------------
      case "pv_sp": {
        const hi = p.hiAlarm !== "" && p.hiAlarm !== undefined ? Number(p.hiAlarm) : null;
        const lo = p.loAlarm !== "" && p.loAlarm !== undefined ? Number(p.loAlarm) : null;
        const inAlarm = isAlarmTag || (hi !== null && numVal >= hi) || (lo !== null && numVal <= lo);
        const spText = rawSp !== undefined ? `${Math.round(Number(rawSp))}` : "—";
        const pvText = rawVal !== undefined ? `${Math.round(numVal)}${esc(p.unit || "")}` : "—";
        const boxText = isRetro ? "#000000" : t.textColor;

        return `
          <rect x="2" y="2" width="${w - 4}" height="${h - 4}" rx="${isRetro ? 0 : 6}" fill="${t.panelBg}" stroke="${inAlarm ? t.alarmColor : t.panelBorder}" stroke-width="${inAlarm ? 2.4 : 1.5}"/>
          ${isRetro ? `<polyline points="3,${h - 3} 3,3 ${w - 3},3" fill="none" stroke="#ffffff" stroke-width="1.5"/>` : ""}
          <text x="10" y="18" font-size="11.5" font-weight="700" fill="${boxText}">${esc(p.label || "Mesure")}</text>
          ${p.setpointTag ? `
            <text x="10" y="38" font-size="10.5" fill="${isRetro ? "#111" : t.mutedText}">Setpoint</text>
            <rect x="${w - 62}" y="25" width="54" height="18" rx="${isRetro ? 0 : 3}" fill="${t.readoutBg}" stroke="${t.panelBorder}"/>
            <text x="${w - 35}" y="38" text-anchor="middle" font-size="11.5" font-family="var(--mono)" font-weight="700" fill="${t.spText}">${spText}</text>
          ` : ""}
          <text x="10" y="${p.setpointTag ? 60 : 48}" font-size="10.5" fill="${isRetro ? "#111" : t.mutedText}">Level / PV</text>
          <rect x="${w - 62}" y="${p.setpointTag ? 47 : 35}" width="54" height="18" rx="${isRetro ? 0 : 3}" fill="${inAlarm ? t.alarmColor : t.readoutBg}" stroke="${t.panelBorder}"/>
          <text x="${w - 35}" y="${p.setpointTag ? 60 : 48}" text-anchor="middle" font-size="11.5" font-family="var(--mono)" font-weight="700" fill="${inAlarm ? "#fff" : t.readoutText}">${pvText}</text>
        `;
      }

      // ---------------------------------------------------------------------
      // 16. BARGRAPHE
      // ---------------------------------------------------------------------
      case "bargraph": {
        const min = Number(p.min ?? 0);
        const max = Number(p.max ?? 1000);
        const ratio = clamp((numVal - min) / (max - min || 1), 0, 1);
        const hi = p.hiAlarm !== "" && p.hiAlarm !== undefined ? Number(p.hiAlarm) : null;
        const inAlarm = hi !== null && numVal >= hi;
        const barH = h - 36;
        const fillH = barH * ratio;
        const fluid = inAlarm ? t.alarmColor : (p.fluidColor || t.fluidDefault);

        return `
          <rect x="2" y="2" width="${w - 4}" height="${h - 4}" rx="${isRetro ? 0 : 5}" fill="${t.panelBg}" stroke="${t.panelBorder}" stroke-width="1.3"/>
          <rect x="${w * 0.24}" y="10" width="${w * 0.52}" height="${barH}" rx="2" fill="${t.readoutBg}" stroke="${t.panelBorder}"/>
          <rect x="${w * 0.24 + 1}" y="${(10 + barH - fillH).toFixed(1)}" width="${Math.max(4, w * 0.52 - 2)}" height="${fillH.toFixed(1)}" fill="${fluid}"/>
          <text x="${w / 2}" y="${h - 14}" text-anchor="middle" font-size="10" font-family="var(--mono)" font-weight="700" fill="${isRetro ? "#000" : t.readoutText}">${Math.round(numVal)}</text>
          <text x="${w / 2}" y="${h - 3}" text-anchor="middle" font-size="9.5" font-weight="600" fill="${isRetro ? "#111" : t.textColor}">${esc(p.label || "BAR")}</text>
        `;
      }

      // ---------------------------------------------------------------------
      // 17. CADRAN / JAUGE
      // ---------------------------------------------------------------------
      case "gauge": {
        const min = Number(p.min ?? 0);
        const max = Number(p.max ?? 1000);
        const hi = Number(p.hiAlarm ?? (min + (max - min) * 0.8));
        const span = max - min || 1;
        const ratio = clamp((numVal - min) / span, 0, 1);
        const hiRatio = clamp((hi - min) / span, 0, 1);
        const cx = w / 2;
        const cy = h * 0.68;
        const r = Math.min(w * 0.36, h * 0.46);
        const polar = (u, rad) => {
          const a = Math.PI * (1 - u);
          return [cx + Math.cos(a) * rad, cy - Math.sin(a) * rad];
        };
        const [x0, y0] = polar(0, r);
        const [xh, yh] = polar(hiRatio, r);
        const [x1, y1] = polar(1, r);
        const [nx, ny] = polar(ratio, r - 5);

        return `
          <rect x="2" y="2" width="${w - 4}" height="${h - 4}" rx="${isRetro ? 0 : 6}" fill="${t.panelBg}" stroke="${t.panelBorder}" stroke-width="1.3"/>
          <path d="M ${x0.toFixed(1)} ${y0.toFixed(1)} A ${r.toFixed(1)} ${r.toFixed(1)} 0 0 1 ${xh.toFixed(1)} ${yh.toFixed(1)}" fill="none" stroke="${t.activeColor}" stroke-width="9"/>
          <path d="M ${xh.toFixed(1)} ${yh.toFixed(1)} A ${r.toFixed(1)} ${r.toFixed(1)} 0 0 1 ${x1.toFixed(1)} ${y1.toFixed(1)}" fill="none" stroke="${t.alarmColor}" stroke-width="9"/>
          <line x1="${cx}" y1="${cy}" x2="${nx.toFixed(1)}" y2="${ny.toFixed(1)}" stroke="${isRetro ? "#000" : "#f8fafc"}" stroke-width="2.6" stroke-linecap="round"/>
          <circle cx="${cx}" cy="${cy}" r="4" fill="${t.metalStroke}"/>
          <text x="${cx}" y="${h - 16}" text-anchor="middle" font-size="11" font-family="var(--mono)" font-weight="700" fill="${isRetro ? "#000" : t.readoutText}">${Math.round(numVal)}${esc(p.unit || "")}</text>
          <text x="${cx}" y="${h - 4}" text-anchor="middle" font-size="10" font-weight="600" fill="${isRetro ? "#111" : t.mutedText}">${esc(p.label || "Jauge")}</text>
        `;
      }

      // ---------------------------------------------------------------------
      // 18. VOYANT / BANDEAU ALARME
      // ---------------------------------------------------------------------
      case "lamp": {
        const onColor = p.colorOn || t.alarmColor;
        if (p.style === "round") {
          const r = Math.min(w, h - 16) * 0.38;
          const cy = (h - 14) / 2;
          return `
            <circle cx="${w / 2}" cy="${cy}" r="${r}" fill="${isActive ? onColor : t.pipeIdle}" stroke="${t.metalStroke}" stroke-width="2" class="${isActive ? "ftv-blink-soft" : ""}"/>
            <text x="${w / 2}" y="${h - 3}" text-anchor="middle" font-size="10.5" font-weight="700" fill="${t.textColor}">${esc(p.label || "Voyant")}</text>
          `;
        }
        return `
          <rect x="2" y="2" width="${w - 4}" height="${h - 4}" rx="${isRetro ? 0 : 5}" fill="${isActive ? onColor : t.panelBg}" stroke="${isActive ? "#fff" : t.panelBorder}" stroke-width="1.8" class="${isActive ? "ftv-blink-soft" : ""}"/>
          <text x="${w / 2}" y="${h / 2 + 4}" text-anchor="middle" font-size="11.5" font-weight="800" fill="${isActive ? "#ffffff" : t.mutedText}">${esc(p.label || "ALARME")}</text>
        `;
      }

      // ---------------------------------------------------------------------
      // 19. BOUTON ACTION
      // ---------------------------------------------------------------------
      case "button": {
        const on = isActive && p.activeTag;
        const fill = on ? (p.colorOn || t.activeColor) : t.btnBg;
        const txtCol = on ? "#ffffff" : t.btnText;
        return `
          <rect x="2" y="2" width="${w - 4}" height="${h - 4}" rx="${isRetro ? 0 : 6}" fill="${fill}" stroke="${t.panelBorder}" stroke-width="1.6"/>
          ${isRetro ? `<polyline points="3,${h - 3} 3,3 ${w - 3},3" fill="none" stroke="#ffffff" stroke-width="1.6"/><polyline points="${w - 3},3 ${w - 3},${h - 3} 3,${h - 3}" fill="none" stroke="#404040" stroke-width="1.6"/>` : ""}
          <text x="${w / 2}" y="${h / 2 + 4}" text-anchor="middle" font-size="11.5" font-weight="700" fill="${txtCol}">${esc(p.label || "Bouton")}</text>
        `;
      }

      // ---------------------------------------------------------------------
      // 20. CURSEUR (SLIDER CONSIGNE / RECETTE)
      // ---------------------------------------------------------------------
      case "slider": {
        const min = Number(p.min ?? 0);
        const max = Number(p.max ?? 1000);
        const ratio = clamp((numVal - min) / (max - min || 1), 0, 1);
        const trackX = 12;
        const trackW = w - 24;
        const trackY = h - 18;
        const knobX = trackX + trackW * ratio;
        const txtCol = isRetro ? "#000000" : t.textColor;

        return `
          <rect x="2" y="2" width="${w - 4}" height="${h - 4}" rx="${isRetro ? 0 : 6}" fill="${t.panelBg}" stroke="${t.panelBorder}" stroke-width="1.3"/>
          <text x="10" y="18" font-size="10.5" font-weight="700" fill="${txtCol}">${esc(p.label || "Consigne")}</text>
          <text x="${w - 10}" y="18" text-anchor="end" font-size="11" font-family="var(--mono)" font-weight="700" fill="${isRetro ? "#006400" : t.readoutText}">${Math.round(numVal)}</text>
          <rect x="${trackX}" y="${trackY - 3}" width="${trackW}" height="6" rx="3" fill="${t.readoutBg}" stroke="${t.panelBorder}"/>
          <rect x="${trackX}" y="${trackY - 3}" width="${(trackW * ratio).toFixed(1)}" height="6" rx="3" fill="${t.activeColor}"/>
          <circle cx="${knobX.toFixed(1)}" cy="${trackY}" r="7" fill="${isRetro ? "#c0c0c0" : "#f8fafc"}" stroke="${t.metalStroke}" stroke-width="2"/>
        `;
      }

      // ---------------------------------------------------------------------
      // 21. MINI-COURBE TEMPS RÉEL (SPARKLINE)
      // ---------------------------------------------------------------------
      case "sparkline": {
        const min = Number(p.min ?? 0);
        const max = Number(p.max ?? 1000);
        const span = max - min || 1;
        const plotX = 8;
        const plotY = 22;
        const plotW = w - 16;
        const plotH = h - 30;
        const ptsArr = (sparkHistory && sparkHistory[comp.id]) || [];
        let pathD = "";
        if (ptsArr.length >= 2) {
          pathD = ptsArr
            .map((v, i) => {
              const x = plotX + (i / (ptsArr.length - 1)) * plotW;
              const y = plotY + plotH * (1 - clamp((v - min) / span, 0, 1));
              return `${i === 0 ? "M" : "L"} ${x.toFixed(1)} ${y.toFixed(1)}`;
            })
            .join(" ");
        }
        const spY = rawSp !== undefined
          ? plotY + plotH * (1 - clamp((Number(rawSp) - min) / span, 0, 1))
          : null;

        return `
          <rect x="2" y="2" width="${w - 4}" height="${h - 4}" rx="${isRetro ? 0 : 6}" fill="${t.panelBg}" stroke="${t.panelBorder}" stroke-width="1.4"/>
          <text x="10" y="16" font-size="10.5" font-weight="700" fill="${isRetro ? "#000" : t.textColor}">${esc(p.label || "Tendance")}</text>
          <text x="${w - 10}" y="16" text-anchor="end" font-size="10.5" font-family="var(--mono)" font-weight="700" fill="${isRetro ? "#000080" : t.readoutText}">${Math.round(numVal)}</text>
          <rect x="${plotX}" y="${plotY}" width="${plotW}" height="${plotH}" fill="${isRetro ? "#c7e5d0" : t.readoutBg}" stroke="${t.panelBorder}"/>
          <line x1="${plotX}" y1="${plotY + plotH / 2}" x2="${plotX + plotW}" y2="${plotY + plotH / 2}" stroke="${t.gridColor}" stroke-dasharray="3 3"/>
          ${spY !== null ? `<line x1="${plotX}" y1="${spY.toFixed(1)}" x2="${plotX + plotW}" y2="${spY.toFixed(1)}" stroke="${t.spText}" stroke-width="1.2" stroke-dasharray="4 3"/>` : ""}
          ${pathD ? `<path d="${pathD}" fill="none" stroke="${isRetro ? "#cc0000" : t.fluidDefault}" stroke-width="2"/>` : `<text x="${w / 2}" y="${plotY + plotH / 2 + 4}" text-anchor="middle" font-size="9.5" fill="${t.mutedText}">En attente...</text>`}
        `;
      }

      // ---------------------------------------------------------------------
      // 22. CADRE / TITRE
      // ---------------------------------------------------------------------
      case "label":
      default: {
        const fs = Number(p.fontSize || 15);
        const boxed = p.boxed !== false;
        return `
          ${boxed ? `<rect x="2" y="2" width="${w - 4}" height="${h - 4}" rx="${isRetro ? 0 : 6}" fill="${t.panelBg}" stroke="${t.panelBorder}" stroke-width="1.5"/>` : ""}
          ${boxed && isRetro ? `<polyline points="3,${h - 3} 3,3 ${w - 3},3" fill="none" stroke="#ffffff" stroke-width="1.5"/>` : ""}
          <text x="${w / 2}" y="${h / 2 + fs * 0.35}" text-anchor="middle" font-size="${fs}" font-weight="700" fill="${boxed && isRetro ? "#000000" : t.textColor}">${esc(p.label || "Titre")}</text>
        `;
      }
    }
  }

  root.FTViewSymbols = {
    CATALOG,
    THEMES,
    getTheme,
    getCatalogEntry,
    resolveTag,
    isTruthyTag,
    listAvailableTags,
    renderSharedDefs,
    renderComponentSVG,
  };
})(window);
