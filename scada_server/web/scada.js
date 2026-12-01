/**
 * FT-30402 SCADA Client — High-Performance HMI ISA-101 / ISA-18.2
 * WebSocket temps réel 20 Hz + REST API + Oscilloscope Canvas + Synoptiques SVG
 */
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);

  // =========================================================================
  // ÉTAT CLIENT
  // =========================================================================
  let ws = null;
  let state = null;
  let activeTab = "process";
  let trendSamples = [];
  let trendPaused = false;
  let trendHoverX = null;
  let measurePts = []; // Jusqu'à 2 points {ts, ex, ey} pour mesure Δt
  let lastTrendFetch = 0;
  let lastAlarmFetch = 0;
  let lastRecipesFetch = 0;
  let alarmData = { active: [], history: [], pareto: [], rules: [] };
  let recipesData = [];

  const MOTOR_LABELS = ["ARRÊT", "GAUCHE", "DROITE", "FREIN"];

  // =========================================================================
  // UTILITAIRES API & FORMATAGE
  // =========================================================================
  async function apiPost(url, body = {}) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return res.json();
  }

  async function apiGet(url) {
    const res = await fetch(url);
    return res.json();
  }

  function fmtTime(epoch) {
    if (!epoch) return "—";
    const d = new Date(epoch * 1000);
    return d.toLocaleTimeString("fr-FR", { hour12: false }) + "." + String(d.getMilliseconds()).padStart(3, "0");
  }

  function esc(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function wsSend(obj) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(obj));
    }
  }

  // =========================================================================
  // CONNEXION WEBSOCKET AUTO-RECONNECT
  // =========================================================================
  function connectWS() {
    apiGet("/api/state").then((s) => { if (s && !state) onStateUpdate(s); }).catch(() => {});
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    ws = new WebSocket(`${proto}//${location.host}/ws`);
    ws.onopen = () => {
      wsSend({ type: "hello", name: "SCADA ISA-101", role: "scada" });
      refreshPorts();
      fetchAlarms();
      fetchRecipes();
      fetchHistory();
    };
    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === "state" || msg.type === "hello") {
          onStateUpdate(msg.data);
        }
      } catch (_) {}
    };
    ws.onclose = () => {
      $("dotMode").className = "dot err";
      $("lblMode").textContent = "DÉCONNECTÉ (reconnexion...)";
      setTimeout(connectWS, 1500);
    };
  }

  // =========================================================================
  // MISE À JOUR PRINCIPALE (20 Hz)
  // =========================================================================
  function onStateUpdate(s) {
    state = s;
    const now = performance.now();

    renderTopbar(s);
    if (activeTab === "process") {
      renderSynoptic(s);
      renderQuickInputs(s);
      renderMotorsStrip(s);
      renderGemma(s);
      renderTagsTable(s);
    } else if (activeTab === "synoptic") {
      if (window.FTViewApp) window.FTViewApp.onState(s);
    } else if (activeTab === "trends") {
      if (!trendPaused) {
        trendSamples.push({
          ts: s.ts,
          e_mask: s.e_mask,
          m_mask: s.m_mask,
          ex: s.analog.EX,
          ey: s.analog.EY,
        });
        const winSec = Number($("selTrendWindow").value || 120);
        const cutoff = s.ts - winSec;
        while (trendSamples.length > 2 && trendSamples[0].ts < cutoff) {
          trendSamples.shift();
        }
        drawTrends();
      }
      if (now - lastTrendFetch > 15000 && !trendPaused) {
        fetchHistory();
      }
    } else if (activeTab === "alarms") {
      renderActiveAlarmsTable(s.alarms_active || []);
      if (now - lastAlarmFetch > 2000) fetchAlarms();
    } else if (activeTab === "ops") {
      renderOpsView(s);
      if (now - lastRecipesFetch > 5000) fetchRecipes();
    }
  }

  // =========================================================================
  // TOPBAR & BANNIÈRE ISA-18.2
  // =========================================================================
  function renderTopbar(s) {
    const isHw = s.mode === "HARDWARE";
    $("dotMode").className = "dot " + (isHw ? "hw" : "sim");
    $("lblMode").textContent = isHw ? `30 402 ONLINE (${s.hw_port})` : `SIMULATEUR (${s.sim_model.toUpperCase()})`;
    $("lblScanHz").textContent = `${Number(s.scan_hz || 0).toFixed(1)} Hz`;

    const plcs = (s.clients || []).filter((c) => c.role === "plc").map((c) => c.name);
    $("lblClients").textContent = plcs.length ? plcs.join(", ") : "Aucun";
    $("pillClients").style.borderColor = plcs.length ? "var(--ok)" : "var(--border)";

    $("pillForces").classList.toggle("hidden", !s.has_forces);

    const mb = s.modbus || {};
    $("pillModbus").classList.toggle("hidden", !mb.running);
    if (mb.running) {
      $("pillModbus").textContent = `MODBUS :${mb.port} (${mb.requests} req)`;
    }
    $("btnToggleModbus").textContent = mb.running ? "Arrêter Modbus TCP" : "Activer Modbus TCP";
    $("lblModbusStats").textContent = mb.running
      ? `Actif sur :${mb.port} — ${mb.clients} client(s), ${mb.requests} requêtes`
      : (mb.error ? `Erreur: ${mb.error}` : "Arrêté");
    $("lblModbusMapStatus").textContent = mb.running ? `ACTIF :${mb.port}` : `Inactif (port ${mb.port || 5020})`;

    // E-Stop
    $("btnEstop").classList.toggle("active", Boolean(s.estop));
    $("btnEstop").textContent = s.estop ? "⏻ RÉARMER E-STOP" : "⏻ ARRÊT D'URGENCE";

    // Bannière d'alarme ISA-18.2
    const active = s.alarms_active || [];
    const banner = $("alarmBanner");
    const badge = $("bannerSeverity");
    const txt = $("bannerText");
    const cnt = $("bannerCount");
    const ackBtn = $("btnBannerAck");
    const tabBadge = $("tabAlarmBadge");

    cnt.textContent = String(active.length);
    tabBadge.textContent = String(active.length);
    tabBadge.classList.toggle("hidden", active.length === 0);

    if (active.length === 0) {
      banner.className = "alarm-banner normal";
      badge.className = "alarm-badge";
      badge.textContent = "OK";
      txt.textContent = "Système nominal — Aucune alarme active";
      ackBtn.classList.add("hidden");
    } else {
      const top = active[0];
      const isUnack = String(top.state).startsWith("UNACK");
      banner.className = `alarm-banner sev-${top.severity}` + (isUnack ? " unack" : "");
      badge.className = `alarm-badge ${top.severity}`;
      badge.textContent = `${top.severity} • ${top.state}`;
      txt.textContent = `${top.name} — ${top.message}`;
      ackBtn.classList.toggle("hidden", !isUnack);
      ackBtn.dataset.ruleId = top.rule_id;
    }
  }

  // =========================================================================
  // VUE 1 : SYNOPTIQUE SVG (ISA-101)
  // =========================================================================
  function renderSynoptic(s) {
    const model = s.mode === "HARDWARE" ? "bench" : s.sim_model;
    const sub = s.mode === "HARDWARE"
      ? `Interface réelle 30 402 (${s.hw_port}) — Bornier Temps Réel`
      : `Modèle Simulateur : ${model.toUpperCase()}`;
    $("lblSynopticSubtitle").textContent = sub;
    $("chipEX").textContent = `EX: ${s.analog.EX}`;
    $("chipEY").textContent = `EY: ${s.analog.EY}`;
    $("chipMasks").textContent = `E:${s.e_mask.toString(2).padStart(8, "0")} M:0x${s.m_mask.toString(16).toUpperCase().padStart(2, "0")}`;

    let svg = "";
    if (model === "tank") svg = buildTankSVG(s);
    else if (model === "barrier") svg = buildBarrierSVG(s);
    else if (model === "elevator") svg = buildElevatorSVG(s);
    else svg = buildBenchSVG(s);

    $("synopticStage").innerHTML = svg;

    // Boutons perturbations sim
    $("simControlsBar").classList.toggle("hidden", s.mode === "HARDWARE");
    const leak = Boolean(s.sim_telemetry && s.sim_telemetry.leak);
    const car = Boolean(s.sim_telemetry && s.sim_telemetry.car_under);
    $("btnSimLeak").classList.toggle("active-toggle", leak);
    $("btnSimCar").classList.toggle("active-toggle", car);
  }

  function buildTankSVG(s) {
    const level = Math.max(0, Math.min(1000, s.analog.EX));
    const pct = level / 1000;
    const fillH = Math.round(pct * 150);
    const fillY = 205 - fillH;
    const isHigh = level > 850;
    const isLow = level < 100;
    const fillCol = isHigh ? "#ef4444" : (isLow ? "#eab308" : "#0284c7");
    const pumpOn = s.motors[0] === 2;
    const pumpRev = s.motors[0] === 1;
    const pumpColor = pumpOn ? "#38bdf8" : (pumpRev ? "#f59e0b" : "#64748b");
    const pumpText = pumpOn ? "POMPE ON" : (pumpRev ? "SENS INV." : "POMPE OFF");
    const valveOn = s.motors[1] === 2;
    const alarmOn = s.motors[2] !== 0 || (s.alarms_active || []).length > 0;
    const setpoint = Number(s.tags["PLC_PRG.nConsigne"] ?? 600);
    const spY = 205 - Math.round((Math.max(0, Math.min(1000, setpoint)) / 1000) * 150);

    return `
      <svg viewBox="0 0 560 250">
        <!-- Tuyauterie -->
        <path d="M 90 190 L 90 85 L 200 85" fill="none" stroke="${pumpOn ? "#38bdf8" : "#334155"}" stroke-width="10" stroke-linecap="round"/>
        <path d="M 340 195 L 470 195" fill="none" stroke="${valveOn ? "#38bdf8" : "#334155"}" stroke-width="10" stroke-linecap="round"/>

        <!-- Pompe M1 -->
        <circle cx="90" cy="190" r="24" fill="#18202c" stroke="${pumpColor}" stroke-width="3"/>
        <text x="90" y="194" text-anchor="middle" fill="${pumpOn || pumpRev ? pumpColor : "#94a3b8"}" font-size="11" font-weight="bold">M1</text>
        <text x="90" y="230" text-anchor="middle" fill="${pumpRev ? "#f59e0b" : "#8b9bb4"}" font-size="11">${pumpText}</text>

        <!-- Cuve ISA-101 -->
        <rect x="200" y="55" width="140" height="155" rx="6" fill="#151b24" stroke="#64748b" stroke-width="3"/>
        <rect x="203" y="${fillY}" width="134" height="${fillH}" fill="${fillCol}" opacity="0.65"/>
        <!-- Trait Seuil Alarme 850 -->
        <line x1="195" y1="${205 - 128}" x2="345" y2="${205 - 128}" stroke="#ef4444" stroke-dasharray="4 3" stroke-width="1.5"/>
        <text x="350" y="${205 - 124}" fill="#ef4444" font-size="10">HH 850</text>
        <!-- Trait Consigne -->
        <line x1="196" y1="${spY}" x2="344" y2="${spY}" stroke="#10b981" stroke-dasharray="3 3" stroke-width="1.5"/>
        <text x="190" y="${spY + 3}" text-anchor="end" fill="#10b981" font-size="10">SP ${setpoint}</text>

        <!-- Valeur centrale niveau -->
        <rect x="232" y="114" width="76" height="32" rx="4" fill="#0d1117" stroke="#2b3648"/>
        <text x="270" y="135" text-anchor="middle" fill="#e2e8f0" font-family="monospace" font-size="15" font-weight="bold">${level}</text>
        <text x="270" y="45" text-anchor="middle" fill="#94a3b8" font-size="11">CUVE PRINCIPALE (EX)</text>

        <!-- Capteurs niveau E3 (Haut) / E2 (Bas) -->
        <circle cx="348" cy="76" r="6" fill="${s.inputs.E3 ? "#ef4444" : "#334155"}" stroke="#94a3b8"/>
        <text x="360" y="80" fill="#cbd5e1" font-size="10.5">E3 Haut</text>
        <circle cx="348" cy="184" r="6" fill="${s.inputs.E2 ? "#eab308" : "#334155"}" stroke="#94a3b8"/>
        <text x="360" y="188" fill="#cbd5e1" font-size="10.5">E2 Bas</text>

        <!-- Vanne Vidange M2 -->
        <polygon points="410,180 410,210 432,195" fill="${valveOn ? "#38bdf8" : "#334155"}" stroke="#94a3b8" stroke-width="1.5"/>
        <polygon points="454,180 454,210 432,195" fill="${valveOn ? "#38bdf8" : "#334155"}" stroke="#94a3b8" stroke-width="1.5"/>
        <text x="432" y="230" text-anchor="middle" fill="#8b9bb4" font-size="11">M2 VANNE ${valveOn ? "OUVERTE" : "FERMÉE"}</text>

        <!-- Voyant Alarme M3 -->
        <circle cx="480" cy="72" r="14" fill="${alarmOn ? "#ef4444" : "#1e293b"}" stroke="#64748b" stroke-width="2"/>
        <text x="480" y="102" text-anchor="middle" fill="#94a3b8" font-size="10.5">M3 ALARME</text>
      </svg>`;
  }

  function buildBarrierSVG(s) {
    const angle = Number((s.sim_telemetry && s.sim_telemetry.angle) ?? 0);
    const car = Boolean(s.sim_telemetry && s.sim_telemetry.car_under);
    const feu = s.motors[1] !== 0;
    return `
      <svg viewBox="0 0 560 250">
        <!-- Route -->
        <rect x="20" y="195" width="520" height="24" rx="3" fill="#1e293b"/>
        <!-- Faisceau optique EX -->
        <line x1="250" y1="195" x2="250" y2="115" stroke="${s.analog.EX > 600 ? "#ef4444" : "#38bdf8"}" stroke-dasharray="4 3" stroke-width="2"/>
        <text x="260" y="150" fill="#94a3b8" font-size="11">EX Optique: ${s.analog.EX}</text>
        ${car ? `<rect x="210" y="160" width="90" height="34" rx="8" fill="#475569" stroke="#f59e0b" stroke-width="2"/><text x="255" y="182" text-anchor="middle" fill="#fff" font-size="11">VÉHICULE</text>` : ""}
        <!-- Pilier -->
        <rect x="120" y="110" width="36" height="85" rx="4" fill="#334155" stroke="#64748b" stroke-width="2"/>
        <!-- Lisse mobile -->
        <g transform="translate(138, 122) rotate(${-angle})">
          <rect x="0" y="-6" width="220" height="12" rx="3" fill="#e2e8f0" stroke="#ef4444" stroke-width="2"/>
        </g>
        <!-- Fins de course -->
        <circle cx="110" cy="115" r="7" fill="${s.inputs.E2 ? "#10b981" : "#334155"}"/>
        <text x="58" y="119" fill="#cbd5e1" font-size="11">E2 Haut</text>
        <circle cx="110" cy="175" r="7" fill="${s.inputs.E3 ? "#10b981" : "#334155"}"/>
        <text x="58" y="179" fill="#cbd5e1" font-size="11">E3 Bas</text>
        <!-- Feu M2 -->
        <circle cx="445" cy="80" r="18" fill="${feu ? "#f59e0b" : "#1e293b"}" stroke="#64748b" stroke-width="2"/>
        <text x="445" y="116" text-anchor="middle" fill="#94a3b8" font-size="11">M2 FEU • Angle ${angle.toFixed(0)}°</text>
      </svg>`;
  }

  function buildElevatorSVG(s) {
    const pos = Number((s.sim_telemetry && s.sim_telemetry.pos) ?? 0); // 0..100
    const y = 175 - Math.round((pos / 100) * 115);
    return `
      <svg viewBox="0 0 560 250">
        <!-- Gaine -->
        <rect x="220" y="35" width="120" height="190" rx="4" fill="#151b24" stroke="#475569" stroke-width="2"/>
        <!-- Câble -->
        <line x1="280" y1="35" x2="280" y2="${y}" stroke="#94a3b8" stroke-width="2.5"/>
        <!-- Cabine -->
        <rect x="234" y="${y}" width="92" height="44" rx="4" fill="#1e293b" stroke="${s.motors[0] ? "#38bdf8" : "#94a3b8"}" stroke-width="2.5"/>
        <text x="280" y="${y + 26}" text-anchor="middle" fill="#e2e8f0" font-family="monospace" font-size="12">CABINE ${pos.toFixed(0)}%</text>
        <!-- Étages -->
        <circle cx="362" cy="82" r="7" fill="${s.inputs.E2 ? "#10b981" : "#334155"}"/>
        <text x="376" y="86" fill="#cbd5e1" font-size="11">E2 — 1er Étage</text>
        <circle cx="362" cy="197" r="7" fill="${s.inputs.E1 ? "#10b981" : "#334155"}"/>
        <text x="376" y="201" fill="#cbd5e1" font-size="11">E1 — RDC</text>
      </svg>`;
  }

  function buildBenchSVG(s) {
    let inputsSvg = "";
    for (let i = 1; i <= 8; i++) {
      const x = 40 + (i - 1) * 60;
      const on = s.inputs[`E${i}`];
      const forced = s.force_inputs[`E${i}`] !== null;
      inputsSvg += `
        <rect x="${x}" y="35" width="46" height="58" rx="5" fill="${on ? "rgba(16,185,129,0.22)" : "#151b24"}" stroke="${forced ? "#c084fc" : (on ? "#10b981" : "#475569")}" stroke-width="2"/>
        <text x="${x + 23}" y="58" text-anchor="middle" fill="#e2e8f0" font-family="monospace" font-size="12" font-weight="bold">E${i}</text>
        <text x="${x + 23}" y="78" text-anchor="middle" fill="${on ? "#34d399" : "#64748b"}" font-family="monospace" font-size="11">${on ? "1" : "0"}</text>`;
    }
    const barEx = Math.round((s.analog.EX / 1000) * 190);
    const barEy = Math.round((s.analog.EY / 1000) * 190);
    return `
      <svg viewBox="0 0 560 220">
        <text x="40" y="22" fill="#8b9bb4" font-size="11">BORNIER ENTRÉES DIGITALES E1..E8</text>
        ${inputsSvg}
        <text x="40" y="128" fill="#8b9bb4" font-size="11">ENTRÉES ANALOGIQUES (0..1000)</text>
        <rect x="40" y="140" width="210" height="24" rx="4" fill="#151b24" stroke="#334155"/>
        <rect x="42" y="142" width="${barEx}" height="20" rx="3" fill="#0284c7"/>
        <text x="260" y="157" fill="#e2e8f0" font-family="monospace" font-size="12">EX = ${s.analog.EX}</text>
        <rect x="40" y="176" width="210" height="24" rx="4" fill="#151b24" stroke="#334155"/>
        <rect x="42" y="178" width="${barEy}" height="20" rx="3" fill="#d97706"/>
        <text x="260" y="193" fill="#e2e8f0" font-family="monospace" font-size="12">EY = ${s.analog.EY}</text>
      </svg>`;
  }

  function renderQuickInputs(s) {
    const wrap = $("quickInputs");
    if (!wrap.dataset.built) {
      wrap.innerHTML = "";
      for (let i = 1; i <= 8; i++) {
        const b = document.createElement("button");
        b.className = "io-btn";
        b.textContent = `E${i}`;
        b.dataset.inp = `E${i}`;
        b.onmousedown = () => wsSend({ type: "set_sim_input", input: `E${i}`, value: !state.raw_inputs[`E${i}`] });
        wrap.appendChild(b);
      }
      wrap.dataset.built = "1";
    }
    wrap.querySelectorAll(".io-btn").forEach((b) => {
      const k = b.dataset.inp;
      b.classList.toggle("on", Boolean(s.inputs[k]));
      b.classList.toggle("forced", s.force_inputs[k] !== null);
    });
  }

  function renderMotorsStrip(s) {
    const strip = $("motorsStrip");
    if (!strip.dataset.built) {
      strip.innerHTML = "";
      for (let m = 1; m <= 4; m++) {
        const div = document.createElement("div");
        div.className = "motor-card";
        div.id = `mcard-${m}`;
        div.innerHTML = `
          <div class="motor-head"><span>M${m}</span><span class="motor-state" id="mstate-${m}">ARRÊT</span></div>
          <div class="motor-btns">
            <button data-m="${m}" data-st="1" title="Gauche">◀ G</button>
            <button data-m="${m}" data-st="0" title="Arrêt">■ 0</button>
            <button data-m="${m}" data-st="2" title="Droite / Marche">D ▶</button>
          </div>`;
        div.querySelectorAll("button").forEach((btn) => {
          btn.onclick = () => wsSend({ type: "set_motor", motor: Number(btn.dataset.m), state: Number(btn.dataset.st) });
        });
        strip.appendChild(div);
      }
      strip.dataset.built = "1";
    }
    for (let m = 1; m <= 4; m++) {
      const st = s.motors[m - 1] || 0;
      const card = $(`mcard-${m}`);
      card.classList.toggle("running", st === 1 || st === 2);
      card.classList.toggle("forced", s.force_motors[m - 1] !== null);
      $(`mstate-${m}`).textContent = MOTOR_LABELS[st] + (s.force_motors[m - 1] !== null ? " [F]" : "");
      card.querySelectorAll("button").forEach((btn) => {
        btn.classList.toggle("sel", Number(btn.dataset.st) === st);
      });
    }
  }

  function renderGemma(s) {
    $("chipGemmaActive").textContent = s.gemma;
    document.querySelectorAll(".gemma-box").forEach((b) => {
      b.classList.toggle("active", b.dataset.gemma === s.gemma);
    });
    const trips = s.interlock_trips || [];
    const box = $("interlockTripBox");
    box.classList.toggle("hidden", trips.length === 0);
    if (trips.length) box.textContent = "🛡️ Sécurité active : " + trips.join(" | ");
  }

  function renderTagsTable(s) {
    const tbody = $("tagsTableBody");
    const entries = Object.entries(s.tags || {}).sort((a, b) => a[0].localeCompare(b[0]));
    const html = entries
      .map(([k, v]) => {
        const display = typeof v === "object" ? JSON.stringify(v) : String(v);
        return `<tr>
          <td>${esc(k)}</td>
          <td style="color:${v === true ? "#34d399" : (v === false ? "#94a3b8" : "#38bdf8")}">${esc(display)}</td>
          <td><button class="btn btn-ghost btn-xs" data-edittag="${esc(k)}" data-editval="${esc(display)}">Éditer</button></td>
        </tr>`;
      })
      .join("");
    if (tbody.dataset.lastHtml !== html) {
      tbody.innerHTML = html;
      tbody.dataset.lastHtml = html;
      tbody.querySelectorAll("[data-edittag]").forEach((b) => {
        b.onclick = () => {
          $("inpNewTagKey").value = b.dataset.edittag;
          $("inpNewTagVal").value = b.dataset.editval;
          $("inpNewTagVal").focus();
        };
      });
    }
  }

  // =========================================================================
  // VUE 2 : TENDANCES & ANALYSEUR LOGIQUE (CANVAS)
  // =========================================================================
  async function fetchHistory() {
    lastTrendFetch = performance.now();
    const sec = Number($("selTrendWindow").value || 120);
    $("btnExportCsv").href = `/api/history/export.csv?seconds=${sec}`;
    const data = await apiGet(`/api/history?seconds=${sec}&max_points=600`);
    trendSamples = data.samples || [];
    if (activeTab === "trends") drawTrends();
  }

  function drawTrends() {
    drawAnalogCanvas();
    drawLogicCanvas();
  }

  function drawAnalogCanvas() {
    const cv = $("analogCanvas");
    const dpr = window.devicePixelRatio || 1;
    const w = cv.clientWidth || 800;
    const h = 250;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
    }
    const ctx = cv.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#0e131b";
    ctx.fillRect(0, 0, w, h);

    const padL = 44, padR = 14, padT = 14, padB = 24;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;

    // Grille horizontale
    ctx.strokeStyle = "#1e2736";
    ctx.fillStyle = "#64748b";
    ctx.font = "11px monospace";
    for (let v = 0; v <= 1000; v += 250) {
      const y = padT + plotH * (1 - v / 1000);
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(padL + plotW, y);
      ctx.stroke();
      ctx.fillText(String(v), 6, y + 4);
    }

    // Ligne seuil alarme EX=850
    const y850 = padT + plotH * (1 - 850 / 1000);
    ctx.save();
    ctx.strokeStyle = "rgba(239,68,68,0.65)";
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.moveTo(padL, y850);
    ctx.lineTo(padL + plotW, y850);
    ctx.stroke();
    ctx.restore();

    if (trendSamples.length < 2) {
      ctx.fillStyle = "#64748b";
      ctx.fillText("Collecte des échantillons en cours...", padL + 20, padT + 40);
      return;
    }

    const tMin = trendSamples[0].ts;
    const tMax = Math.max(tMin + 1, trendSamples[trendSamples.length - 1].ts);
    const xOf = (ts) => padL + ((ts - tMin) / (tMax - tMin)) * plotW;
    const yOf = (val) => padT + plotH * (1 - Math.max(0, Math.min(1000, val)) / 1000);

    // Courbe EX
    ctx.strokeStyle = "#38bdf8";
    ctx.lineWidth = 2;
    ctx.beginPath();
    trendSamples.forEach((pt, idx) => {
      const x = xOf(pt.ts), y = yOf(pt.ex);
      if (idx === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.stroke();

    // Courbe EY
    ctx.strokeStyle = "#f59e0b";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    trendSamples.forEach((pt, idx) => {
      const x = xOf(pt.ts), y = yOf(pt.ey);
      if (idx === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.stroke();

    // Étiquettes temps
    ctx.fillStyle = "#64748b";
    for (let i = 0; i <= 4; i++) {
      const ts = tMin + ((tMax - tMin) * i) / 4;
      const x = padL + (plotW * i) / 4;
      ctx.fillText(fmtTime(ts).slice(0, 8), Math.min(w - 60, Math.max(padL, x - 24)), h - 6);
    }

    // Marqueurs Δt
    measurePts.forEach((mp, idx) => {
      const x = xOf(mp.ts);
      if (x >= padL && x <= padL + plotW) {
        ctx.strokeStyle = "#c084fc";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(x, padT);
        ctx.lineTo(x, padT + plotH);
        ctx.stroke();
        ctx.fillStyle = "#c084fc";
        ctx.fillText(`T${idx + 1}`, x + 3, padT + 12);
      }
    });

    // Crosshair survol
    if (trendHoverX !== null && trendHoverX >= padL && trendHoverX <= padL + plotW) {
      ctx.strokeStyle = "rgba(226,232,240,0.35)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(trendHoverX, padT);
      ctx.lineTo(trendHoverX, padT + plotH);
      ctx.stroke();
      const targetTs = tMin + ((trendHoverX - padL) / plotW) * (tMax - tMin);
      const nearest = findNearestSample(targetTs);
      if (nearest) {
        $("lblTrendReadout").textContent = `${fmtTime(nearest.ts)} | EX=${nearest.ex} | EY=${nearest.ey}`;
      }
    }
  }

  function drawLogicCanvas() {
    const cv = $("logicCanvas");
    const dpr = window.devicePixelRatio || 1;
    const w = cv.clientWidth || 800;
    const h = 230;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
    }
    const ctx = cv.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#0e131b";
    ctx.fillRect(0, 0, w, h);

    const channels = [
      { name: "E1", get: (s) => (s.e_mask >> 0) & 1, col: "#10b981" },
      { name: "E2", get: (s) => (s.e_mask >> 1) & 1, col: "#10b981" },
      { name: "E3", get: (s) => (s.e_mask >> 2) & 1, col: "#10b981" },
      { name: "E4", get: (s) => (s.e_mask >> 3) & 1, col: "#10b981" },
      { name: "E5", get: (s) => (s.e_mask >> 4) & 1, col: "#10b981" },
      { name: "E6", get: (s) => (s.e_mask >> 5) & 1, col: "#10b981" },
      { name: "E7", get: (s) => (s.e_mask >> 6) & 1, col: "#10b981" },
      { name: "E8", get: (s) => (s.e_mask >> 7) & 1, col: "#10b981" },
      { name: "M1", get: (s) => ((s.m_mask >> 0) & 3) ? 1 : 0, col: "#38bdf8" },
      { name: "M2", get: (s) => ((s.m_mask >> 2) & 3) ? 1 : 0, col: "#38bdf8" },
      { name: "M3", get: (s) => ((s.m_mask >> 4) & 3) ? 1 : 0, col: "#38bdf8" },
      { name: "M4", get: (s) => ((s.m_mask >> 6) & 3) ? 1 : 0, col: "#38bdf8" },
    ];

    const padL = 44, padR = 14, padT = 8;
    const plotW = w - padL - padR;
    const rowH = (h - padT * 2) / channels.length;

    ctx.font = "10.5px monospace";
    const tMin = trendSamples.length ? trendSamples[0].ts : 0;
    const tMax = trendSamples.length ? Math.max(tMin + 1, trendSamples[trendSamples.length - 1].ts) : 1;

    channels.forEach((ch, idx) => {
      const yBase = padT + (idx + 1) * rowH - 3;
      const yHigh = padT + idx * rowH + 4;
      ctx.fillStyle = ch.col;
      ctx.fillText(ch.name, 10, yBase - 2);
      ctx.strokeStyle = "#192230";
      ctx.beginPath();
      ctx.moveTo(padL, yBase + 2);
      ctx.lineTo(padL + plotW, yBase + 2);
      ctx.stroke();

      if (trendSamples.length < 2) return;
      ctx.strokeStyle = ch.col;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      let prevY = null;
      trendSamples.forEach((pt, i) => {
        const x = padL + ((pt.ts - tMin) / (tMax - tMin)) * plotW;
        const y = ch.get(pt) ? yHigh : yBase;
        if (i === 0) ctx.moveTo(x, y);
        else {
          ctx.lineTo(x, prevY);
          ctx.lineTo(x, y);
        }
        prevY = y;
      });
      ctx.stroke();
    });
  }

  function findNearestSample(targetTs) {
    if (!trendSamples.length) return null;
    let best = trendSamples[0];
    let bestDiff = Math.abs(best.ts - targetTs);
    for (const s of trendSamples) {
      const d = Math.abs(s.ts - targetTs);
      if (d < bestDiff) { best = s; bestDiff = d; }
    }
    return best;
  }

  // =========================================================================
  // VUE 3 : ALARMES ISA-18.2, PARETO & RÈGLES
  // =========================================================================
  async function fetchAlarms() {
    lastAlarmFetch = performance.now();
    alarmData = await apiGet("/api/alarms?limit=150");
    renderActiveAlarmsTable(alarmData.active || []);
    renderAlarmHistory(alarmData.history || []);
    renderAlarmRules(alarmData.rules || []);
    drawPareto(alarmData.pareto || []);
  }

  function renderActiveAlarmsTable(list) {
    const tbody = $("activeAlarmsBody");
    if (!list.length) {
      tbody.innerHTML = `<tr><td colspan="6" class="muted" style="text-align:center;padding:16px">Aucune alarme active</td></tr>`;
      return;
    }
    tbody.innerHTML = list.map((a) => {
      const canAck = String(a.state).startsWith("UNACK");
      return `<tr>
        <td><span class="alarm-badge ${esc(a.severity)}">${esc(a.severity)}</span></td>
        <td><span class="state-pill state-${esc(a.state)}">${esc(a.state)}</span></td>
        <td><strong>${esc(a.name)}</strong></td>
        <td class="small">${esc(a.message)}</td>
        <td class="mono small">${fmtTime(a.raised_ts)}</td>
        <td>${canAck ? `<button class="btn btn-warn btn-xs" data-ack="${esc(a.rule_id)}">ACK</button>` : `<span class="muted small">Acquittée</span>`}</td>
      </tr>`;
    }).join("");
    tbody.querySelectorAll("[data-ack]").forEach((b) => {
      b.onclick = async () => {
        await apiPost("/api/alarms/ack", { rule_id: b.dataset.ack });
        fetchAlarms();
      };
    });
  }

  function renderAlarmHistory(list) {
    const tbody = $("alarmHistoryBody");
    if (!list.length) {
      tbody.innerHTML = `<tr><td colspan="6" class="muted" style="text-align:center;padding:14px">Journal vide</td></tr>`;
      return;
    }
    tbody.innerHTML = list.map((a) => `<tr>
      <td class="mono">${fmtTime(a.raised_ts)}</td>
      <td><span class="alarm-badge ${esc(a.severity)}">${esc(a.severity)}</span></td>
      <td><span class="state-pill state-${esc(a.state)}">${esc(a.state)}</span></td>
      <td>${esc(a.name)}</td>
      <td class="mono">${fmtTime(a.ack_ts)}</td>
      <td class="mono">${fmtTime(a.cleared_ts)}</td>
    </tr>`).join("");
  }

  function renderAlarmRules(rules) {
    const box = $("alarmRulesList");
    box.innerHTML = rules.map((r) => `
      <div class="rule-item">
        <div>
          <span class="alarm-badge ${esc(r.severity)}">${esc(r.severity)}</span>
          <strong>${esc(r.name)}</strong>
          <div class="muted small mono">${esc(r.kind)} ${esc(JSON.stringify(r.params))} (délai ${r.delay_ms} ms)</div>
        </div>
        <div class="row">
          <label class="chk small"><input type="checkbox" data-toggle-rule="${esc(r.id)}" ${r.enabled ? "checked" : ""}> Actif</label>
          <button class="btn btn-ghost btn-xs" data-del-rule="${esc(r.id)}" title="Supprimer">✕</button>
        </div>
      </div>`).join("");
    box.querySelectorAll("[data-toggle-rule]").forEach((chk) => {
      chk.onchange = async () => {
        await apiPost("/api/alarms/rules", { id: chk.dataset.toggleRule, enabled: chk.checked });
        fetchAlarms();
      };
    });
    box.querySelectorAll("[data-del-rule]").forEach((btn) => {
      btn.onclick = async () => {
        await fetch(`/api/alarms/rules?id=${encodeURIComponent(btn.dataset.delRule)}`, { method: "DELETE" });
        fetchAlarms();
      };
    });
  }

  function drawPareto(items) {
    const cv = $("paretoCanvas");
    const dpr = window.devicePixelRatio || 1;
    const w = cv.clientWidth || 420;
    const h = 190;
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
    const ctx = cv.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#0e131b";
    ctx.fillRect(0, 0, w, h);

    if (!items.length) {
      ctx.fillStyle = "#64748b";
      ctx.font = "12px sans-serif";
      ctx.fillText("Aucune occurrence d'alarme enregistrée", 20, 95);
      return;
    }
    const maxVal = Math.max(1, ...items.map((x) => x.count));
    const rowH = Math.min(28, (h - 16) / items.length);
    const colMap = { CRITICAL: "#ef4444", HIGH: "#f97316", MEDIUM: "#eab308", INFO: "#38bdf8" };
    ctx.font = "11px monospace";
    items.forEach((it, idx) => {
      const y = 10 + idx * rowH;
      const barW = ((w - 190) * it.count) / maxVal;
      ctx.fillStyle = "#cbd5e1";
      ctx.fillText(it.name.slice(0, 22), 8, y + 14);
      ctx.fillStyle = colMap[it.severity] || "#38bdf8";
      ctx.fillRect(156, y + 3, Math.max(6, barW), rowH - 8);
      ctx.fillStyle = "#e2e8f0";
      ctx.fillText(String(it.count), 162 + Math.max(6, barW), y + 14);
    });
  }

  // =========================================================================
  // VUE 4 : EXPLOITATION (FORÇAGE, INTERLOCKS, RECETTES, KPI)
  // =========================================================================
  function renderOpsView(s) {
    // KPI
    const k = s.kpi || {};
    $("kpiCycles").textContent = String(k.cycle_count ?? 0);
    $("kpiAvgCycle").textContent = `${Number(k.avg_cycle_s || 0).toFixed(2)} s`;
    $("kpiCadence").textContent = `${Number(k.cadence_per_min || 0).toFixed(1)} /min`;
    $("kpiAvail").textContent = `${Number(k.availability_pct ?? 100).toFixed(1)} %`;
    $("lblLastRecipe").textContent = k.last_recipe ? `Dernière : ${k.last_recipe}` : "Aucune appliquée";

    // Forçage Entrées E1..E8
    const fg = $("forceInputsGrid");
    if (!fg.dataset.built) {
      fg.innerHTML = "";
      for (let i = 1; i <= 8; i++) {
        const cell = document.createElement("div");
        cell.className = "force-cell";
        cell.id = `fcell-E${i}`;
        cell.innerHTML = `
          <div class="force-cell-head"><span>E${i}</span><span id="fval-E${i}">0</span></div>
          <div class="force-seg">
            <button data-e="E${i}" data-v="null">AUTO</button>
            <button data-e="E${i}" data-v="false">0</button>
            <button data-e="E${i}" data-v="true">1</button>
          </div>`;
        cell.querySelectorAll("button").forEach((b) => {
          b.onclick = () => {
            const v = b.dataset.v === "null" ? null : b.dataset.v === "true";
            apiPost("/api/force", { kind: "input", target: b.dataset.e, value: v });
          };
        });
        fg.appendChild(cell);
      }
      fg.dataset.built = "1";
    }
    for (let i = 1; i <= 8; i++) {
      const key = `E${i}`;
      const fv = s.force_inputs[key];
      const cell = $(`fcell-${key}`);
      cell.classList.toggle("is-forced", fv !== null);
      $(`fval-${key}`).textContent = s.inputs[key] ? "1" : "0";
      cell.querySelectorAll("button").forEach((b) => {
        const bv = b.dataset.v === "null" ? null : b.dataset.v === "true";
        b.classList.toggle("sel", fv !== null && bv === fv);
        b.classList.toggle("sel-auto", fv === null && bv === null);
      });
    }

    // Forçage Moteurs M1..M4
    const fmg = $("forceMotorsGrid");
    if (!fmg.dataset.built) {
      fmg.innerHTML = "";
      for (let m = 1; m <= 4; m++) {
        const cell = document.createElement("div");
        cell.className = "force-cell";
        cell.id = `fcell-M${m}`;
        cell.innerHTML = `
          <div class="force-cell-head"><span>M${m}</span><span id="fval-M${m}">AUTO</span></div>
          <div class="force-seg" style="grid-template-columns:repeat(4,1fr)">
            <button data-m="M${m}" data-v="null">AUTO</button>
            <button data-m="M${m}" data-v="0">0</button>
            <button data-m="M${m}" data-v="1">G</button>
            <button data-m="M${m}" data-v="2">D</button>
          </div>`;
        cell.querySelectorAll("button").forEach((b) => {
          b.onclick = () => {
            const v = b.dataset.v === "null" ? null : Number(b.dataset.v);
            apiPost("/api/force", { kind: "motor", target: b.dataset.m, value: v });
          };
        });
        fmg.appendChild(cell);
      }
      fmg.dataset.built = "1";
    }
    for (let m = 1; m <= 4; m++) {
      const fv = s.force_motors[m - 1];
      const cell = $(`fcell-M${m}`);
      cell.classList.toggle("is-forced", fv !== null);
      $(`fval-M${m}`).textContent = fv === null ? MOTOR_LABELS[s.motors[m - 1]] : `FORCE ${MOTOR_LABELS[fv]}`;
      cell.querySelectorAll("button").forEach((b) => {
        const bv = b.dataset.v === "null" ? null : Number(b.dataset.v);
        b.classList.toggle("sel", fv !== null && bv === fv);
        b.classList.toggle("sel-auto", fv === null && bv === null);
      });
    }

    // Défauts & Interlocks (synchronisés uniquement si non en focus)
    if (document.activeElement !== $("faultExNoise")) {
      $("faultExNoise").value = s.faults.EX_noise || 0;
      $("lblExNoise").textContent = String(s.faults.EX_noise || 0);
    }
    if (document.activeElement !== $("faultExDrift")) {
      $("faultExDrift").value = s.faults.EX_drift || 0;
      $("lblExDrift").textContent = String(s.faults.EX_drift || 0);
    }
    $("faultExBreak").checked = Boolean(s.faults.EX_wire_break);
    $("faultEyBreak").checked = Boolean(s.faults.EY_wire_break);
    $("faultJam").checked = Boolean(s.faults.motor_jam);

    $("ilkM1RightE2").checked = Boolean(s.interlocks.block_m1_right_on_e2);
    $("ilkM1LeftE3").checked = Boolean(s.interlocks.block_m1_left_on_e3);
    if (document.activeElement !== $("ilkMaxRun")) {
      $("ilkMaxRun").value = s.interlocks.max_motor_run_s || 0;
    }
  }

  async function fetchRecipes() {
    lastRecipesFetch = performance.now();
    const data = await apiGet("/api/recipes");
    recipesData = data.recipes || [];
    const box = $("recipesList");
    box.innerHTML = recipesData.map((r) => `
      <div class="recipe-item">
        <div>
          <strong>${esc(r.name)}</strong>
          <div class="muted small">${esc(r.description)}</div>
          <div class="muted small mono">${esc(JSON.stringify(r.tags))}</div>
        </div>
        <div class="row">
          <button class="btn btn-primary btn-xs" data-apply-rec="${esc(r.id)}">▶ Appliquer</button>
          <button class="btn btn-ghost btn-xs" data-del-rec="${esc(r.id)}">✕</button>
        </div>
      </div>`).join("");
    box.querySelectorAll("[data-apply-rec]").forEach((b) => {
      b.onclick = async () => {
        await apiPost("/api/recipes/apply", { id: b.dataset.applyRec });
      };
    });
    box.querySelectorAll("[data-del-rec]").forEach((b) => {
      b.onclick = async () => {
        await fetch(`/api/recipes?id=${encodeURIComponent(b.dataset.delRec)}`, { method: "DELETE" });
        fetchRecipes();
      };
    });
  }

  // =========================================================================
  // PORTS COM & GESTIONNAIRES D'ÉVÉNEMENTS UI
  // =========================================================================
  async function refreshPorts() {
    const data = await apiGet("/api/ports");
    const sel = $("selComPort");
    sel.innerHTML = `<option value="AUTO">Auto-détection USB-Série</option>` +
      (data.ports || []).map((p) => `<option value="${esc(p.device)}">${esc(p.device)} — ${esc(p.description)}</option>`).join("");
  }

  function wireUI() {
    // Onglets
    document.querySelectorAll(".tab-btn").forEach((btn) => {
      btn.onclick = () => {
        activeTab = btn.dataset.tab;
        document.querySelectorAll(".tab-btn").forEach((b) => b.classList.toggle("active", b === btn));
        document.querySelectorAll(".tab-panel").forEach((p) => p.classList.toggle("active", p.id === `tab-${activeTab}`));
        if (activeTab === "synoptic" && window.FTViewApp && state) window.FTViewApp.onState(state);
        if (activeTab === "trends") fetchHistory();
        if (activeTab === "alarms") fetchAlarms();
        if (activeTab === "ops") fetchRecipes();
      };
    });

    // Initialise l'éditeur & runtime de synoptiques FT-View
    if (window.FTViewApp && $("ftviewMount")) {
      window.FTViewApp.init($("ftviewMount"), {
        wsSend,
        apiGet,
        apiPost,
        getState: () => state,
      });
    }

    // Sélection d'onglet initiale via ?tab=synoptic|trends|alarms|ops
    const initTab = new URLSearchParams(location.search).get("tab");
    if (initTab) {
      const targetBtn = document.querySelector(`.tab-btn[data-tab="${initTab}"]`);
      if (targetBtn) targetBtn.click();
    }

    // Tiroir Connexion & Dropdown Studios
    $("btnConnDrawer").onclick = () => $("connDrawer").classList.toggle("hidden");
    $("btnLauncher").onclick = (e) => {
      e.stopPropagation();
      $("launcherMenu").classList.toggle("hidden");
    };
    document.addEventListener("click", () => $("launcherMenu").classList.add("hidden"));

    // Matériel / Simulateur / Modbus
    $("btnRefreshPorts").onclick = refreshPorts;
    $("btnHwConnect").onclick = async () => {
      $("hwStatusMsg").textContent = "Connexion au port série...";
      const res = await apiPost("/api/hardware/connect", { port: $("selComPort").value });
      $("hwStatusMsg").textContent = res.ok ? `✅ Connecté sur ${res.port}` : `❌ ${res.error}`;
    };
    $("btnHwDisconnect").onclick = async () => {
      await apiPost("/api/hardware/disconnect");
      $("hwStatusMsg").textContent = "Basculé en mode Simulateur.";
    };
    $("selSimModel").onchange = () => apiPost("/api/sim", { model: $("selSimModel").value });
    $("btnSimReset").onclick = () => apiPost("/api/sim", { option: "reset", value: true });
    $("btnToggleModbus").onclick = async () => {
      const enabled = !(state && state.modbus && state.modbus.running);
      await apiPost("/api/modbus", { enabled, port: Number($("inpModbusPort").value || 5020) });
    };

    // Perturbations simulateur
    $("btnSimLeak").onclick = () => {
      const cur = Boolean(state && state.sim_telemetry && state.sim_telemetry.leak);
      apiPost("/api/sim", { option: "tank_leak", value: !cur });
    };
    $("btnSimCar").onclick = () => {
      const cur = Boolean(state && state.sim_telemetry && state.sim_telemetry.car_under);
      apiPost("/api/sim", { option: "barrier_car_under", value: !cur });
    };

    // E-Stop & GEMMA
    $("btnEstop").onclick = () => wsSend({ type: "estop", active: !(state && state.estop) });
    document.querySelectorAll(".gemma-box").forEach((b) => {
      b.onclick = () => wsSend({ type: "gemma", mode: b.dataset.gemma });
    });

    // Bannière ACK & Alarmes
    $("btnBannerAck").onclick = async () => {
      const rid = $("btnBannerAck").dataset.ruleId;
      if (rid) await apiPost("/api/alarms/ack", { rule_id: rid });
    };
    $("btnAckAll").onclick = async () => {
      await apiPost("/api/alarms/ack", { all: true });
      fetchAlarms();
    };
    $("btnClearAlarmHist").onclick = async () => {
      await apiPost("/api/alarms/clear");
      fetchAlarms();
    };

    // Ajout règle alarme
    $("formNewRule").onsubmit = async (e) => {
      e.preventDefault();
      const kind = $("ruleKind").value;
      const target = $("ruleTarget").value.trim() || "EX";
      const thr = Number($("ruleThreshold").value || 750);
      const params = kind.startsWith("analog_")
        ? { channel: target.toUpperCase(), threshold: thr }
        : (kind === "input_true" ? { input: target.toUpperCase() } : { tag: target });
      await apiPost("/api/alarms/rules", {
        name: $("ruleName").value.trim(),
        severity: $("ruleSeverity").value,
        kind,
        params,
        delay_ms: Number($("ruleDelay").value || 0),
        enabled: true,
      });
      $("ruleName").value = "";
      fetchAlarms();
    };

    // Écriture Tag
    $("btnWriteTag").onclick = () => {
      const k = $("inpNewTagKey").value.trim();
      const raw = $("inpNewTagVal").value.trim();
      if (!k) return;
      let val = raw;
      if (raw.toLowerCase() === "true") val = true;
      else if (raw.toLowerCase() === "false") val = false;
      else if (raw !== "" && !isNaN(Number(raw))) val = Number(raw);
      wsSend({ type: "write_tag", key: k, value: val });
    };

    // Tendances
    $("selTrendWindow").onchange = fetchHistory;
    $("btnTrendPause").onclick = () => {
      trendPaused = !trendPaused;
      $("btnTrendPause").textContent = trendPaused ? "▶ Reprendre" : "⏸ Pause";
      $("btnTrendPause").classList.toggle("active-toggle", trendPaused);
    };
    $("btnClearMeasure").onclick = () => {
      measurePts = [];
      $("lblTrendDelta").textContent = "";
      drawTrends();
    };
    $("analogCanvas").onmousemove = (e) => {
      const r = e.target.getBoundingClientRect();
      trendHoverX = e.clientX - r.left;
      drawAnalogCanvas();
    };
    $("analogCanvas").onmouseleave = () => {
      trendHoverX = null;
      drawAnalogCanvas();
    };
    $("analogCanvas").onclick = (e) => {
      if (trendSamples.length < 2) return;
      const r = e.target.getBoundingClientRect();
      const x = e.clientX - r.left;
      const padL = 44, padR = 14;
      const ratio = Math.max(0, Math.min(1, (x - padL) / (r.width - padL - padR)));
      const tMin = trendSamples[0].ts;
      const tMax = trendSamples[trendSamples.length - 1].ts;
      const pt = findNearestSample(tMin + ratio * (tMax - tMin));
      if (!pt) return;
      if (measurePts.length >= 2) measurePts = [];
      measurePts.push(pt);
      if (measurePts.length === 2) {
        const dt = Math.abs(measurePts[1].ts - measurePts[0].ts);
        const dex = measurePts[1].ex - measurePts[0].ex;
        $("lblTrendDelta").textContent = `Mesure : Δt = ${dt.toFixed(2)} s | ΔEX = ${dex >= 0 ? "+" : ""}${dex}`;
      } else {
        $("lblTrendDelta").textContent = `Point T1 placé (${fmtTime(pt.ts)}) — cliquez un 2e point`;
      }
      drawAnalogCanvas();
    };

    // Forçages, Défauts, Interlocks, KPI, Recettes
    $("btnClearForces").onclick = () => apiPost("/api/force", { kind: "clear_all" });
    $("faultExNoise").oninput = (e) => {
      $("lblExNoise").textContent = e.target.value;
      apiPost("/api/faults", { EX_noise: Number(e.target.value) });
    };
    $("faultExDrift").oninput = (e) => {
      $("lblExDrift").textContent = e.target.value;
      apiPost("/api/faults", { EX_drift: Number(e.target.value) });
    };
    $("faultExBreak").onchange = (e) => apiPost("/api/faults", { EX_wire_break: e.target.checked });
    $("faultEyBreak").onchange = (e) => apiPost("/api/faults", { EY_wire_break: e.target.checked });
    $("faultJam").onchange = (e) => apiPost("/api/faults", { motor_jam: e.target.checked });

    $("ilkM1RightE2").onchange = (e) => apiPost("/api/interlocks", { block_m1_right_on_e2: e.target.checked });
    $("ilkM1LeftE3").onchange = (e) => apiPost("/api/interlocks", { block_m1_left_on_e3: e.target.checked });
    $("ilkMaxRun").onchange = (e) => apiPost("/api/interlocks", { max_motor_run_s: Number(e.target.value || 0) });

    $("btnResetKpi").onclick = () => apiPost("/api/kpi/reset");

    $("formNewRecipe").onsubmit = async (e) => {
      e.preventDefault();
      let tags;
      try {
        tags = JSON.parse($("recTags").value);
      } catch (err) {
        alert("JSON invalide pour les tags : " + err.message);
        return;
      }
      const name = $("recName").value.trim();
      const id = name.toLowerCase().replace(/[^a-z0-9]+/g, "_");
      await apiPost("/api/recipes", { id, name, description: $("recDesc").value.trim(), tags });
      $("recName").value = "";
      $("recDesc").value = "";
      $("recTags").value = "";
      fetchRecipes();
    };

    // Modale Serveur MCP (Capacités & Config)
    async function openMcpModal() {
      $("mcpModal").classList.remove("hidden");
      $("mcpSubtitle").textContent = "Introspection du serveur MCP...";
      try {
        const info = await apiGet("/api/mcp/info");
        $("mcpConfigPre").textContent = info.config_json || "";
        if (info.commands) {
          $("mcpCmdStdio").textContent = info.commands.stdio;
          $("mcpCmdHttp").textContent = info.commands.http;
          $("mcpCmdInsp").textContent = info.commands.inspector;
        }
        const tools = info.tools || [];
        const resources = info.resources || [];
        const prompts = info.prompts || [];
        $("mcpToolsCount").textContent = String(tools.length);
        $("mcpResCount").textContent = String(resources.length);
        $("mcpPromptsCount").textContent = String(prompts.length);
        $("mcpSubtitle").textContent = info.ok
          ? `${tools.length} tools • ${resources.length} resources • ${prompts.length} prompts (lié à ${info.scada_url})`
          : `SDK MCP indisponible (${info.error || "erreur"})`;

        $("mcpToolsList").innerHTML = tools
          .map((t) => `<div class="mcp-cap-row"><b>${esc(t.name)}</b><div>${esc(t.description)}</div></div>`)
          .join("");
        $("mcpResList").innerHTML = resources
          .map((r) => `<div class="mcp-cap-row"><b>${esc(r.uri)}</b><div>${esc(r.description)}</div></div>`)
          .join("");
        $("mcpPromptsList").innerHTML = prompts
          .map((p) => `<div class="mcp-cap-row"><b>${esc(p.name)}</b><div>${esc(p.description)}</div></div>`)
          .join("");
      } catch (err) {
        $("mcpSubtitle").textContent = "Erreur chargement : " + err.message;
      }
    }

    $("btnMcpModal").onclick = openMcpModal;
    if ($("btnOpenMcpFromOps")) $("btnOpenMcpFromOps").onclick = openMcpModal;
    $("btnCloseMcp").onclick = () => $("mcpModal").classList.add("hidden");
    $("mcpModal").onclick = (e) => {
      if (e.target === $("mcpModal")) $("mcpModal").classList.add("hidden");
    };
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") $("mcpModal").classList.add("hidden");
    });

    $("btnCopyMcpConfig").onclick = async () => {
      try {
        await navigator.clipboard.writeText($("mcpConfigPre").textContent);
        $("btnCopyMcpConfig").textContent = "✅ Copié !";
        setTimeout(() => { $("btnCopyMcpConfig").textContent = "📋 Copier JSON"; }, 1400);
      } catch (_) {}
    };
    document.querySelectorAll("[data-copy-el]").forEach((btn) => {
      btn.onclick = async () => {
        const el = $(btn.dataset.copyEl);
        if (!el) return;
        try {
          await navigator.clipboard.writeText(el.textContent);
          btn.textContent = "✅";
          setTimeout(() => { btn.textContent = "📋"; }, 1200);
        } catch (_) {}
      };
    });
  }

  wireUI();
  connectWS();
})();
