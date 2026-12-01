/**
 * FBD Studio CEI 61131-3 — Contrôleur Éditeur Graphique & Runtime Temps Réel
 * Relie : FBDEngine + FBDPresets + FT30402Driver (Web Serial & Serveur SCADA WS)
 */
(function () {
  "use strict";

  const { BLOCK_CATALOG, FBDRuntime, generateStructuredText } = window.FBDEngine;
  const { FBD_PRESETS } = window.FBDPresets;
  const { FT30402Driver } = window.FT30402Serial;
  const $ = (id) => document.getElementById(id);

  // =========================================================================
  // ÉTAT APPLICATION
  // =========================================================================
  let graph = { blocks: [], wires: [] };
  let runtime = new FBDRuntime(graph);
  let isRunning = false;
  let scanTimer = null;
  let selectedBlockId = null;
  let selectedWireId = null;
  let wiringFrom = null; // { blockId, portId, type }
  let mouseBoard = { x: 0, y: 0 };
  let dragInfo = null;
  let nextBlockSeq = 1;
  let lastScadaSyncMs = 0;

  // Entrées locales simulées + Tags SCADA reçus
  const localInputs = { E1: false, E2: false, E3: false, E4: false, E5: false, E6: false, E7: false, E8: false };
  const localAnalog = { EX: 320, EY: 500 };
  const externalTags = { "PLC_PRG.nConsigne": 600, "PLC_PRG.bAuto": true };

  // Physique locale simplifiée (si non connecté au SCADA / 30 402)
  let localTankLevel = 320;
  let localBarrierAngle = 0;
  let currentSimModel = "tank";

  // =========================================================================
  // PILOTE 30 402 (WEB SERIAL + SERVEUR SCADA WEBSOCKET)
  // =========================================================================
  const driver = new FT30402Driver(
    (connected, mode) => {
      const btnSer = $("btnSerial");
      const btnBr = $("btnScadaBridge");
      const pill = $("pillConn");
      if (connected && mode === "BRIDGE") {
        btnSer.textContent = "🔌 30 402 (SIM)";
        btnSer.classList.remove("btn-online");
        btnBr.textContent = "🟢 SCADA OK";
        btnBr.classList.add("btn-online");
        pill.textContent = "SCADA WS";
        pill.className = "pill bridge";
      } else if (connected) {
        btnSer.textContent = "🟢 30 402 ONLINE";
        btnSer.classList.add("btn-online");
        btnBr.textContent = "🌐 Serveur SCADA";
        btnBr.classList.remove("btn-online");
        pill.textContent = "USB 30402";
        pill.className = "pill run";
      } else {
        btnSer.textContent = "🔌 30 402 (SIM)";
        btnSer.classList.remove("btn-online");
        btnBr.textContent = "🌐 Serveur SCADA";
        btnBr.classList.remove("btn-online");
        pill.textContent = "SIM LOCAL";
        pill.className = "pill";
      }
    },
    (bridgeData) => {
      if (!bridgeData) return;
      if (bridgeData.tags) {
        Object.assign(externalTags, bridgeData.tags);
        if (bridgeData.tags["PLC_PRG.nConsigne"] !== undefined && document.activeElement !== $("simSpSlider")) {
          const sp = Number(bridgeData.tags["PLC_PRG.nConsigne"]);
          $("simSpSlider").value = sp;
          $("lblSimSp").textContent = String(Math.round(sp));
        }
      }
      const pending = bridgeData.pending_plc_writes || {};
      const ackKeys = Object.keys(pending);
      if (ackKeys.length) {
        Object.assign(externalTags, pending);
        driver.sendPlcSync(null, ackKeys);
      }
      if (bridgeData.estop && isRunning) {
        stopPlc();
      }
    }
  );

  // =========================================================================
  // PALETTE & PRESETS
  // =========================================================================
  function buildPalette() {
    const groups = new Map();
    for (const [type, def] of Object.entries(BLOCK_CATALOG)) {
      if (!groups.has(def.cat)) groups.set(def.cat, []);
      groups.get(def.cat).push({ type, def });
    }
    const container = $("paletteList");
    container.innerHTML = "";
    for (const [cat, items] of groups.entries()) {
      const sec = document.createElement("div");
      sec.innerHTML = `<div class="pal-cat-title">${cat}</div><div class="pal-grid"></div>`;
      const grid = sec.querySelector(".pal-grid");
      for (const { type, def } of items) {
        const b = document.createElement("button");
        b.className = "pal-item";
        b.style.borderLeftColor = def.color;
        b.title = def.label;
        b.textContent = def.short;
        b.onclick = () => addBlock(type);
        grid.appendChild(b);
      }
      container.appendChild(sec);
    }
  }

  function buildPresetSelect() {
    const sel = $("presetSelect");
    sel.innerHTML = FBD_PRESETS.map((p) => `<option value="${p.id}">${p.name}</option>`).join("");
    sel.onchange = () => loadPreset(sel.value);
  }

  function loadPreset(presetId) {
    const p = FBD_PRESETS.find((x) => x.id === presetId) || FBD_PRESETS[0];
    stopPlc();
    graph = {
      blocks: p.blocks.map((b) => ({ ...b, params: { ...(b.params || {}) } })),
      wires: p.wires.map((w) => ({ ...w })),
    };
    currentSimModel = p.simModel || "tank";
    $("chkLocalTank").checked = currentSimModel === "tank";
    $("presetBanner").innerHTML = `<strong>${p.name}</strong> — ${p.description}`;
    selectedBlockId = null;
    selectedWireId = null;
    wiringFrom = null;
    localTankLevel = 320;
    localBarrierAngle = 0;
    rebuildRuntime(true);
    renderAll();
    renderInspector();
  }

  function addBlock(type) {
    const def = BLOCK_CATALOG[type];
    if (!def) return;
    const id = `${type.toLowerCase()}_${nextBlockSeq++}_${Date.now().toString(36).slice(-3)}`;
    const x = 140 + ((graph.blocks.length * 35) % 420);
    const y = 80 + ((graph.blocks.length * 30) % 280);
    graph.blocks.push({
      id,
      type,
      x: Math.round(x / 10) * 10,
      y: Math.round(y / 10) * 10,
      label: def.short,
      params: { ...def.defaultParams },
    });
    selectedBlockId = id;
    selectedWireId = null;
    rebuildRuntime(false);
    renderAll();
    renderInspector();
  }

  function deleteSelected() {
    if (selectedWireId) {
      graph.wires = graph.wires.filter((w) => w.id !== selectedWireId);
      selectedWireId = null;
      rebuildRuntime(false);
      renderAll();
      return;
    }
    if (selectedBlockId) {
      graph.blocks = graph.blocks.filter((b) => b.id !== selectedBlockId);
      graph.wires = graph.wires.filter((w) => w.fromBlock !== selectedBlockId && w.toBlock !== selectedBlockId);
      selectedBlockId = null;
      rebuildRuntime(false);
      renderAll();
      renderInspector();
    }
  }

  function rebuildRuntime(fullReset) {
    const prevState = fullReset ? {} : runtime.state;
    runtime = new FBDRuntime(graph);
    if (!fullReset) {
      for (const b of runtime.blocks) {
        if (prevState[b.id]) runtime.state[b.id] = prevState[b.id];
      }
    }
  }

  // =========================================================================
  // RENDU BLOCS & FILS BÉZIER
  // =========================================================================
  function renderAll() {
    renderBlocks();
    renderWires();
    updateLiveVisuals();
  }

  function renderBlocks() {
    const layer = $("blockLayer");
    layer.innerHTML = "";
    for (const b of graph.blocks) {
      const def = BLOCK_CATALOG[b.type];
      if (!def) continue;

      const el = document.createElement("div");
      el.className = "fbd-block" + (b.id === selectedBlockId ? " selected" : "");
      el.id = `blk-${b.id}`;
      el.style.left = `${b.x}px`;
      el.style.top = `${b.y}px`;

      const inRows = def.inputs.map((inp) => `
        <div class="port-row">
          <span class="port-dot pin-in ${inp.type === "REAL" ? "num" : ""}"
                data-role="in" data-block="${b.id}" data-port="${inp.id}" data-type="${inp.type}"
                title="Entrée ${inp.label} (${inp.type})"></span>
          <span>${inp.label}</span>
        </div>`).join("");

      const outRows = def.outputs.map((out) => `
        <div class="port-row">
          <span>${out.label}</span>
          <span class="port-dot pin-out ${out.type === "REAL" ? "num" : ""}"
                data-role="out" data-block="${b.id}" data-port="${out.id}" data-type="${out.type}"
                title="Sortie ${out.label} (${out.type})"></span>
        </div>`).join("");

      el.innerHTML = `
        <div class="blk-head" data-drag="${b.id}">
          <span class="blk-type" style="background:${def.color}">${def.short}</span>
          <span class="blk-title" title="${b.label || def.label}">${b.label || def.label}</span>
        </div>
        <div class="blk-body">
          <div class="blk-col">${inRows}</div>
          <div class="blk-col blk-col-out">${outRows}</div>
        </div>
        <div class="blk-live" id="live-${b.id}">—</div>
      `;

      el.addEventListener("mousedown", (e) => {
        if (e.target.classList.contains("port-dot")) return;
        selectedBlockId = b.id;
        selectedWireId = null;
        document.querySelectorAll(".fbd-block").forEach((n) => n.classList.toggle("selected", n.id === `blk-${b.id}`));
        renderInspector();
        renderWires();
        if (e.target.closest(".blk-head")) {
          dragInfo = {
            block: b,
            startX: e.clientX,
            startY: e.clientY,
            origX: b.x,
            origY: b.y,
          };
        }
      });

      el.querySelectorAll(".port-dot").forEach((dot) => {
        dot.addEventListener("click", (e) => {
          e.stopPropagation();
          onPortClick(dot.dataset.block, dot.dataset.port, dot.dataset.role, dot.dataset.type);
        });
      });

      layer.appendChild(el);
    }
  }

  function onPortClick(blockId, portId, role, type) {
    if (role === "out") {
      wiringFrom = { blockId, portId, type };
      $("wireHint").textContent = `Câblage depuis ${blockId}.${portId} → cliquez un port d'entrée (ou Échap pour annuler)`;
      renderWires();
      highlightWiringPin();
      return;
    }
    if (role === "in") {
      if (wiringFrom) {
        // Remplace tout fil déjà branché sur cette entrée
        graph.wires = graph.wires.filter((w) => !(w.toBlock === blockId && w.toPort === portId));
        graph.wires.push({
          id: `w_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
          fromBlock: wiringFrom.blockId,
          fromPort: wiringFrom.portId,
          toBlock: blockId,
          toPort: portId,
        });
        wiringFrom = null;
        $("wireHint").textContent = "Fil connecté ! Double-clic sur un fil pour le supprimer.";
        rebuildRuntime(false);
        renderWires();
        highlightWiringPin();
        updateLiveVisuals();
      } else {
        // Clic sur une entrée déjà câblée sans source active -> débranche le fil existant
        const existing = graph.wires.find((w) => w.toBlock === blockId && w.toPort === portId);
        if (existing) {
          selectedWireId = existing.id;
          selectedBlockId = null;
          renderWires();
        }
      }
    }
  }

  function highlightWiringPin() {
    document.querySelectorAll(".port-dot.wiring").forEach((d) => d.classList.remove("wiring"));
    if (!wiringFrom) return;
    const sel = `.port-dot[data-role="out"][data-block="${wiringFrom.blockId}"][data-port="${wiringFrom.portId}"]`;
    const el = document.querySelector(sel);
    if (el) el.classList.add("wiring");
  }

  function getPinCenter(blockId, portId, role) {
    const board = $("canvasBoard").getBoundingClientRect();
    const sel = `.port-dot[data-role="${role}"][data-block="${blockId}"][data-port="${portId}"]`;
    const dot = document.querySelector(sel);
    if (!dot) return null;
    const r = dot.getBoundingClientRect();
    return {
      x: r.left - board.left + r.width / 2,
      y: r.top - board.top + r.height / 2,
    };
  }

  function bezierPath(p1, p2) {
    const dx = Math.max(40, Math.abs(p2.x - p1.x) * 0.5);
    return `M ${p1.x.toFixed(1)} ${p1.y.toFixed(1)} C ${(p1.x + dx).toFixed(1)} ${p1.y.toFixed(1)}, ${(p2.x - dx).toFixed(1)} ${p2.y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }

  function renderWires() {
    const svg = $("wireLayer");
    let html = "";

    for (const w of graph.wires) {
      const p1 = getPinCenter(w.fromBlock, w.fromPort, "out");
      const p2 = getPinCenter(w.toBlock, w.toPort, "in");
      if (!p1 || !p2) continue;

      const d = bezierPath(p1, p2);
      const val = runtime.wireValues[w.id];
      const isNum = typeof val === "number";
      const cls = [
        "wire-path",
        isNum ? "num" : (val ? "bool-on" : ""),
        w.id === selectedWireId ? "selected" : "",
      ].join(" ");

      html += `<path class="wire-path hit" data-wire="${w.id}" d="${d}"></path>`;
      html += `<path class="${cls}" id="wire-${w.id}" data-wire="${w.id}" d="${d}"></path>`;

      if (isNum) {
        const mx = (p1.x + p2.x) / 2;
        const my = (p1.y + p2.y) / 2;
        const txt = Math.abs(val) >= 100 ? String(Math.round(val)) : Number(val).toFixed(1);
        html += `
          <g id="wpill-${w.id}">
            <rect class="wire-pill-bg" x="${(mx - 20).toFixed(1)}" y="${(my - 9).toFixed(1)}" width="40" height="18"></rect>
            <text class="wire-pill-txt" x="${mx.toFixed(1)}" y="${my.toFixed(1)}">${txt}</text>
          </g>`;
      }
    }

    if (wiringFrom) {
      const p1 = getPinCenter(wiringFrom.blockId, wiringFrom.portId, "out");
      if (p1) {
        html += `<path class="wire-preview" d="${bezierPath(p1, mouseBoard)}"></path>`;
      }
    }

    svg.innerHTML = html;
    svg.querySelectorAll("[data-wire]").forEach((el) => {
      el.addEventListener("click", (e) => {
        e.stopPropagation();
        selectedWireId = el.dataset.wire;
        selectedBlockId = null;
        document.querySelectorAll(".fbd-block").forEach((n) => n.classList.remove("selected"));
        renderWires();
      });
      el.addEventListener("dblclick", (e) => {
        e.stopPropagation();
        graph.wires = graph.wires.filter((w) => w.id !== el.dataset.wire);
        selectedWireId = null;
        rebuildRuntime(false);
        renderWires();
      });
    });
  }

  function updateLiveVisuals() {
    $("lblCycleInfo").textContent = `Cycle: ${runtime.cycleCount} | Blocs: ${graph.blocks.length} | Fils: ${graph.wires.length}`;

    // Mise à jour dynamique des blocs (valeurs live, barres TON/PID/CTU)
    for (const b of graph.blocks) {
      const liveEl = $(`live-${b.id}`);
      const blkEl = $(`blk-${b.id}`);
      if (!liveEl || !blkEl) continue;
      const out = runtime.outputs[b.id] || {};
      const st = runtime.state[b.id] || {};
      const p = b.params || {};

      let html = "";
      let active = false;

      if (b.type === "IN_BOOL") {
        active = Boolean(out.Q);
        html = `${p.source} = <b style="color:${active ? "#34d399" : "#64748b"}">${active ? "TRUE" : "FALSE"}</b>`;
      } else if (b.type === "IN_ANALOG") {
        html = `${p.source} = <b style="color:#38bdf8">${Math.round(Number(out.VAL ?? 0))}</b>`;
      } else if (b.type === "CONST") {
        html = `VAL = <b style="color:#cbd5e1">${p.value}</b>`;
      } else if (b.type === "OUT_MOTOR") {
        const idx = Math.max(0, Math.min(3, Number(String(p.target || "M1").replace("M", "")) - 1));
        const m = runtime.motors[idx];
        const lbl = ["ARRÊT", "◀ GAUCHE", "DROITE ▶", "FREIN"][m] || "ARRÊT";
        active = m === 1 || m === 2;
        html = `${p.target} : <b style="color:${active ? "#38bdf8" : "#64748b"}">${lbl}</b>`;
      } else if (b.type === "OUT_LAMP") {
        const idx = Math.max(0, Math.min(3, Number(String(p.target || "M2").replace("M", "")) - 1));
        active = runtime.motors[idx] !== 0;
        html = `${p.target} : <b style="color:${active ? "#34d399" : "#64748b"}">${active ? "MARCHE" : "ARRÊT"}</b>`;
      } else if (b.type === "OUT_TAG") {
        const val = runtime.publishedTags[p.tag];
        html = `${p.tag} = <b style="color:#c084fc">${val === undefined ? "—" : val}</b>`;
      } else if (["TON", "TOF", "TP"].includes(b.type)) {
        const pt = Math.max(1, Number(p.ptMs ?? 2000));
        const et = Number(out.ET || 0);
        const pct = Math.min(100, Math.round((et / pt) * 100));
        active = Boolean(out.Q);
        html = `${et} / ${pt} ms (${active ? "Q=1" : "Q=0"})<div class="live-bar-track"><div class="live-bar-fill" style="width:${pct}%;background:${active ? "#10b981" : "#38bdf8"}"></div></div>`;
      } else if (b.type === "CTU") {
        const pv = Math.max(1, Number(p.pv ?? 5));
        const cv = Number(out.CV || 0);
        const pct = Math.min(100, Math.round((cv / pv) * 100));
        active = Boolean(out.Q);
        html = `CV ${cv} / PV ${pv}<div class="live-bar-track"><div class="live-bar-fill" style="width:${pct}%;background:${active ? "#10b981" : "#38bdf8"}"></div></div>`;
      } else if (b.type === "PID") {
        const u = Number(out.OUT || 0);
        const err = Number(out.ERR || 0);
        active = Boolean(out.UP || out.DN);
        const pct = Math.min(100, Math.abs(u));
        html = `OUT: <b style="color:#f472b6">${u.toFixed(1)}%</b> | ERR: ${err.toFixed(0)}<br>
                <span style="font-size:9.5px">P:${st.lastP ?? 0} I:${st.lastI ?? 0} D:${st.lastD ?? 0}</span>
                <div class="live-bar-track"><div class="live-bar-fill" style="width:${pct}%;background:${u >= 0 ? "#10b981" : "#f59e0b"}"></div></div>`;
      } else if (b.type === "HYST") {
        active = Boolean(out.Q_LOW || out.Q_HIGH);
        html = `SP:${p.sp} ±${Math.round((p.band || 40) / 2)} | ${out.Q_LOW ? "▲ REMPL" : (out.Q_HIGH ? "▼ VID" : "STABLE")}`;
      } else if (b.type === "CMP") {
        active = Boolean(out.Q);
        html = `${p.op || ">"} ${p.fallbackIn2} → <b style="color:${active ? "#34d399" : "#64748b"}">${active ? "TRUE" : "FALSE"}</b>`;
      } else if (b.type === "MOV_AVG" || b.type === "SCALE") {
        html = `OUT = <b style="color:#38bdf8">${out.OUT ?? 0}</b>`;
      } else {
        const q = out.Q !== undefined ? out.Q : out.Q1;
        active = Boolean(q);
        html = `Q = <b style="color:${active ? "#34d399" : "#64748b"}">${active ? "TRUE" : "FALSE"}</b>`;
      }

      liveEl.innerHTML = html;
      blkEl.classList.toggle("active-out", active);

      // Colorer les ports de sortie
      const def = BLOCK_CATALOG[b.type];
      if (def) {
        for (const o of def.outputs) {
          const dot = blkEl.querySelector(`.port-dot[data-role="out"][data-port="${o.id}"]`);
          if (dot && o.type === "BOOL") {
            dot.classList.toggle("bool-on", Boolean(out[o.id]));
          }
        }
      }
    }

    // Mettre à jour couleur et étiquettes des fils sans reconstruire le DOM si possible
    for (const w of graph.wires) {
      const pathEl = $(`wire-${w.id}`);
      if (!pathEl) continue;
      const val = runtime.wireValues[w.id];
      if (typeof val === "number") {
        pathEl.classList.add("num");
        const g = $(`wpill-${w.id}`);
        if (g) {
          const txt = Math.abs(val) >= 100 ? String(Math.round(val)) : Number(val).toFixed(1);
          const tEl = g.querySelector("text");
          if (tEl) tEl.textContent = txt;
        }
      } else {
        pathEl.classList.toggle("bool-on", Boolean(val));
      }
    }

    renderLocalIOStatus();
  }

  // =========================================================================
  // INSPECTEUR DE BLOC (ÉDITION À CHAUD)
  // =========================================================================
  function renderInspector() {
    const box = $("inspectorBox");
    const b = graph.blocks.find((x) => x.id === selectedBlockId);
    if (!b) {
      box.innerHTML = `<div class="muted">Sélectionnez un bloc sur la feuille pour éditer ses paramètres (Kp/Ki/Kd, PT, seuil, broche E/S, Tag SCADA...).</div>`;
      return;
    }
    const def = BLOCK_CATALOG[b.type];
    const p = b.params;

    const fields = [];
    fields.push(`
      <div class="insp-field">
        <label>Étiquette du bloc</label>
        <input id="inspLabel" value="${b.label || def.short}">
      </div>`);

    if (b.type === "IN_BOOL") {
      fields.push(`
        <div class="insp-field">
          <label>Source (E1..E8 ou Tag SCADA)</label>
          <input id="inspParam_source" list="dlBoolSrc" value="${p.source || "E1"}">
          <datalist id="dlBoolSrc">
            <option value="E1"><option value="E2"><option value="E3"><option value="E4">
            <option value="E5"><option value="E6"><option value="E7"><option value="E8">
            <option value="PLC_PRG.bAuto">
          </datalist>
        </div>`);
    } else if (b.type === "IN_ANALOG") {
      fields.push(`
        <div class="insp-field">
          <label>Source (EX, EY ou Tag SCADA)</label>
          <input id="inspParam_source" list="dlAnaSrc" value="${p.source || "EX"}">
          <datalist id="dlAnaSrc">
            <option value="EX"><option value="EY">
            <option value="PLC_PRG.nConsigne"><option value="PLC_PRG.nSeuilHaut">
          </datalist>
        </div>`);
    } else if (b.type === "CONST") {
      fields.push(numField("value", "Valeur constante", p.value ?? 0, 1));
    } else if (b.type === "OUT_MOTOR" || b.type === "OUT_LAMP") {
      fields.push(`
        <div class="insp-field">
          <label>Sortie 30 402</label>
          <select id="inspParam_target">
            ${["M1", "M2", "M3", "M4"].map((m) => `<option value="${m}" ${p.target === m ? "selected" : ""}>${m}</option>`).join("")}
          </select>
        </div>`);
    } else if (b.type === "OUT_TAG") {
      fields.push(`
        <div class="insp-field">
          <label>Nom du Tag publié vers SCADA</label>
          <input id="inspParam_tag" value="${p.tag || "FBD.Out"}">
        </div>`);
    } else if (["TON", "TOF", "TP"].includes(b.type)) {
      fields.push(numField("ptMs", "Durée PT (ms)", p.ptMs ?? 2000, 100));
    } else if (b.type === "CTU") {
      fields.push(numField("pv", "Seuil de comptage (PV)", p.pv ?? 5, 1));
    } else if (b.type === "CMP") {
      fields.push(`
        <div class="insp-field">
          <label>Opérateur</label>
          <select id="inspParam_op">
            ${[">", ">=", "<", "<=", "=="].map((op) => `<option value="${op}" ${p.op === op ? "selected" : ""}>${op}</option>`).join("")}
          </select>
        </div>`);
      fields.push(numField("fallbackIn2", "Seuil par défaut (si IN2 non câblé)", p.fallbackIn2 ?? 500, 10));
    } else if (b.type === "HYST") {
      fields.push(numField("sp", "Consigne SP (si non câblée)", p.sp ?? 600, 10));
      fields.push(numField("band", "Largeur bande hystérésis", p.band ?? 40, 5));
    } else if (b.type === "SCALE") {
      fields.push(numField("inMin", "Entrée Min", p.inMin ?? 0, 10));
      fields.push(numField("inMax", "Entrée Max", p.inMax ?? 1000, 10));
      fields.push(numField("outMin", "Sortie Min", p.outMin ?? 0, 1));
      fields.push(numField("outMax", "Sortie Max", p.outMax ?? 100, 1));
    } else if (b.type === "MOV_AVG") {
      fields.push(numField("window", "Nombre d'échantillons (1..50)", p.window ?? 8, 1));
    } else if (b.type === "PID") {
      fields.push(numField("kp", "Gain Proportionnel (Kp)", p.kp ?? 0.45, 0.05));
      fields.push(numField("ki", "Gain Intégral (Ki)", p.ki ?? 0.08, 0.01));
      fields.push(numField("kd", "Gain Dérivé (Kd)", p.kd ?? 0.12, 0.02));
      fields.push(numField("deadband", "Bande morte (Deadband)", p.deadband ?? 12, 2));
      fields.push(numField("pwmPeriodMs", "Période PWM 3-points (ms)", p.pwmPeriodMs ?? 800, 100));
    }

    box.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <span class="blk-type" style="background:${def.color}">${def.label}</span>
        <button id="btnDelBlock" class="btn btn-danger btn-sm">🗑️ Suppr.</button>
      </div>
      ${fields.join("")}
    `;

    $("btnDelBlock").onclick = () => deleteSelected();
    $("inspLabel").oninput = (e) => {
      b.label = e.target.value;
      const t = document.querySelector(`#blk-${b.id} .blk-title`);
      if (t) t.textContent = b.label;
    };

    box.querySelectorAll("[id^='inspParam_']").forEach((inp) => {
      const key = inp.id.replace("inspParam_", "");
      const handler = () => {
        const val = inp.type === "number" ? Number(inp.value) : inp.value;
        b.params[key] = val;
        // Applique à chaud dans le runtime sans perdre les mémoires
        const rtBlk = runtime.blocks.find((x) => x.id === b.id);
        if (rtBlk) rtBlk.params[key] = val;
      };
      inp.oninput = handler;
      inp.onchange = handler;
    });
  }

  function numField(key, label, val, step) {
    return `
      <div class="insp-field">
        <label>${label}</label>
        <input id="inspParam_${key}" type="number" step="${step}" value="${val}">
      </div>`;
  }

  // =========================================================================
  // BOUCLE DE SCAN AUTOMATE (50 ms = 20 Hz)
  // =========================================================================
  function stepCycle(dtMs = 50) {
    const dt = dtMs / 1000.0;
    const effInputs = {};
    const effAnalog = {};

    if (driver.connected) {
      for (let i = 1; i <= 8; i++) effInputs[`E${i}`] = Boolean(driver.hwInputs[`E${i}`]);
      effAnalog.EX = Number(driver.hwAnalog.EX || 0);
      effAnalog.EY = Number(driver.hwAnalog.EY || 0);
    } else {
      // Physique locale optionnelle (Cuve / Barrière) pour tester sans serveur
      if ($("chkLocalTank").checked && currentSimModel === "tank") {
        if (runtime.motors[0] === 2) localTankLevel += 110 * dt;
        if (runtime.motors[1] === 2) localTankLevel -= 95 * dt;
        localTankLevel = Math.max(0, Math.min(1000, localTankLevel));
        localAnalog.EX = Math.round(localTankLevel);
        $("simExSlider").value = localAnalog.EX;
        $("lblSimEx").textContent = String(localAnalog.EX);
      } else if (currentSimModel === "barrier") {
        if (runtime.motors[0] === 2) localBarrierAngle = Math.min(90, localBarrierAngle + 45 * dt);
        if (runtime.motors[0] === 1) localBarrierAngle = Math.max(0, localBarrierAngle - 45 * dt);
        localInputs.E2 = localBarrierAngle >= 88;
        localInputs.E3 = localBarrierAngle <= 2;
      }
      for (let i = 1; i <= 8; i++) effInputs[`E${i}`] = Boolean(localInputs[`E${i}`]);
      effAnalog.EX = localAnalog.EX;
      effAnalog.EY = localAnalog.EY;
    }

    const res = runtime.step(dtMs, {
      inputs: effInputs,
      analog: effAnalog,
      tags: externalTags,
    });

    driver.setMotors(res.motors[0], res.motors[1], res.motors[2], res.motors[3]);
    if (driver.mode === "BRIDGE") {
      const now = performance.now();
      if (now - lastScadaSyncMs >= 60) {
        lastScadaSyncMs = now;
        driver.sendPlcSync({ "FBD.Running": isRunning, ...res.tags });
      }
    }

    updateLiveVisuals();
  }

  function startPlc() {
    if (isRunning) return;
    isRunning = true;
    $("btnRun").classList.add("active");
    $("pillRun").textContent = "RUN";
    $("pillRun").className = "pill run";
    scanTimer = setInterval(() => stepCycle(50), 50);
  }

  function stopPlc() {
    isRunning = false;
    if (scanTimer) { clearInterval(scanTimer); scanTimer = null; }
    runtime.motors = [0, 0, 0, 0];
    driver.setMotors(0, 0, 0, 0);
    if (driver.mode === "BRIDGE") {
      driver.sendPlcSync({ "FBD.Running": false });
    }
    $("btnRun").classList.remove("active");
    $("pillRun").textContent = "STOP";
    $("pillRun").className = "pill";
    updateLiveVisuals();
  }

  // =========================================================================
  // PANNEAU E/S LOCAL
  // =========================================================================
  function initLocalIO() {
    const inpWrap = $("localInputs");
    inpWrap.innerHTML = "";
    for (let i = 1; i <= 8; i++) {
      const btn = document.createElement("button");
      btn.className = "io-btn";
      btn.textContent = `E${i}`;
      btn.dataset.e = `E${i}`;
      btn.onclick = () => {
        localInputs[`E${i}`] = !localInputs[`E${i}`];
        renderLocalIOStatus();
      };
      inpWrap.appendChild(btn);
    }

    const mWrap = $("localMotors");
    mWrap.innerHTML = "";
    for (let m = 1; m <= 4; m++) {
      const d = document.createElement("div");
      d.className = "m-badge";
      d.id = `locM${m}`;
      d.textContent = `M${m}: 0`;
      mWrap.appendChild(d);
    }

    $("simExSlider").oninput = (e) => {
      localAnalog.EX = Number(e.target.value);
      localTankLevel = localAnalog.EX;
      $("lblSimEx").textContent = e.target.value;
    };
    $("simEySlider").oninput = (e) => {
      localAnalog.EY = Number(e.target.value);
      $("lblSimEy").textContent = e.target.value;
    };
    $("simSpSlider").oninput = (e) => {
      const v = Number(e.target.value);
      externalTags["PLC_PRG.nConsigne"] = v;
      $("lblSimSp").textContent = String(v);
    };
  }

  function renderLocalIOStatus() {
    const inpSrc = driver.connected ? driver.hwInputs : localInputs;
    $("localInputs").querySelectorAll(".io-btn").forEach((b) => {
      b.classList.toggle("on", Boolean(inpSrc[b.dataset.e]));
    });
    if (driver.connected) {
      $("simExSlider").value = driver.hwAnalog.EX;
      $("lblSimEx").textContent = String(driver.hwAnalog.EX);
      $("simEySlider").value = driver.hwAnalog.EY;
      $("lblSimEy").textContent = String(driver.hwAnalog.EY);
    }
    const labels = ["0", "◀G", "D▶", "BRK"];
    for (let m = 1; m <= 4; m++) {
      const st = runtime.motors[m - 1] || 0;
      const el = $(`locM${m}`);
      el.textContent = `M${m}:${labels[st]}`;
      el.classList.toggle("on", st === 1 || st === 2);
    }
  }

  // =========================================================================
  // ÉVÉNEMENTS GLOBAUX (DRAG, CLAVIER, MODALE ST, EXPORT/IMPORT)
  // =========================================================================
  function wireEvents() {
    window.addEventListener("mousemove", (e) => {
      const boardRect = $("canvasBoard").getBoundingClientRect();
      mouseBoard.x = e.clientX - boardRect.left;
      mouseBoard.y = e.clientY - boardRect.top;

      if (dragInfo) {
        const nx = Math.max(10, Math.round((dragInfo.origX + (e.clientX - dragInfo.startX)) / 10) * 10);
        const ny = Math.max(10, Math.round((dragInfo.origY + (e.clientY - dragInfo.startY)) / 10) * 10);
        dragInfo.block.x = nx;
        dragInfo.block.y = ny;
        const el = $(`blk-${dragInfo.block.id}`);
        if (el) { el.style.left = `${nx}px`; el.style.top = `${ny}px`; }
        renderWires();
      } else if (wiringFrom) {
        renderWires();
      }
    });

    window.addEventListener("mouseup", () => { dragInfo = null; });

    $("canvasViewport").addEventListener("click", (e) => {
      if (e.target === $("canvasViewport") || e.target === $("canvasBoard")) {
        wiringFrom = null;
        selectedBlockId = null;
        selectedWireId = null;
        highlightWiringPin();
        document.querySelectorAll(".fbd-block").forEach((n) => n.classList.remove("selected"));
        renderWires();
        renderInspector();
      }
    });

    window.addEventListener("keydown", (e) => {
      if (e.target.tagName === "INPUT" || e.target.tagName === "SELECT" || e.target.tagName === "TEXTAREA") return;
      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        deleteSelected();
      } else if (e.key === "Escape") {
        wiringFrom = null;
        highlightWiringPin();
        renderWires();
        $("stModal").classList.add("hidden");
      }
    });

    // Connexions 30 402 & SCADA
    $("btnSerial").onclick = async () => {
      if (driver.connected && driver.mode === "SERIAL") {
        await driver.disconnect();
      } else {
        try { await driver.connect(); } catch (err) {
          if (err.name !== "NotFoundError") alert(err.message);
        }
      }
    };
    $("btnScadaBridge").onclick = async () => {
      if (driver.mode === "BRIDGE") {
        driver.disconnectBridge();
      } else {
        try { await driver.connectBridge(null, "FBD Studio (Logigramme)"); } catch (err) {
          alert(err.message);
        }
      }
    };

    // RUN / STOP / PAS / RESET
    $("btnRun").onclick = startPlc;
    $("btnStop").onclick = stopPlc;
    $("btnStep").onclick = () => stepCycle(50);
    $("btnReset").onclick = () => {
      stopPlc();
      localTankLevel = 320;
      localBarrierAngle = 0;
      runtime.reset();
      updateLiveVisuals();
      renderWires();
    };

    // Modale Code ST équivalent
    $("btnShowST").onclick = () => {
      const st = generateStructuredText(graph, "PLC_PRG");
      $("stCodePre").textContent = st.fullCode;
      $("stModal").classList.remove("hidden");
    };
    $("btnCloseST").onclick = () => $("stModal").classList.add("hidden");
    $("btnCopyST").onclick = async () => {
      try {
        await navigator.clipboard.writeText($("stCodePre").textContent);
        $("btnCopyST").textContent = "✅ Copié !";
        setTimeout(() => { $("btnCopyST").textContent = "📋 Copier"; }, 1400);
      } catch (_) {}
    };

    // Export / Import / Vider
    $("btnExportJson").onclick = () => {
      const blob = new Blob([JSON.stringify(graph, null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "projet_fbd_30402.json";
      a.click();
    };
    $("btnImportJson").onclick = () => $("fileImport").click();
    $("fileImport").onchange = (e) => {
      const f = e.target.files[0];
      if (!f) return;
      const r = new FileReader();
      r.onload = () => {
        try {
          const parsed = JSON.parse(r.result);
          if (Array.isArray(parsed.blocks) && Array.isArray(parsed.wires)) {
            stopPlc();
            graph = parsed;
            rebuildRuntime(true);
            renderAll();
            renderInspector();
          }
        } catch (err) {
          alert("JSON FBD invalide : " + err.message);
        }
      };
      r.readAsText(f);
      e.target.value = "";
    };
    $("btnClear").onclick = () => {
      stopPlc();
      graph = { blocks: [], wires: [] };
      selectedBlockId = null;
      selectedWireId = null;
      rebuildRuntime(true);
      renderAll();
      renderInspector();
    };
  }

  // Initialisation
  buildPalette();
  buildPresetSelect();
  initLocalIO();
  wireEvents();
  loadPreset("pid_tank");
})();
