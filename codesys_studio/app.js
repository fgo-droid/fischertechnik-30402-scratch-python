/**
 * CODESYS Educatif v2.3 — Contrôleur Principal de l'IDE
 * Relie : STEngine + MiniHMIController (PLC_Visu) + VirtualModelController + FT30402Driver
 */
(function () {
  "use strict";

  const { compileProject, PLCRuntime } = window.STEngine;
  const { MiniHMIController } = window.HMIVisu;
  const { MODELS, VirtualModelController } = window.VirtualModels;
  const { FT30402Driver } = window.FT30402Serial;
  const { PRESETS } = window.CODESYSPresets;

  // ===========================================================================
  // ÉTAT GLOBAL DE L'APPLICATION
  // ===========================================================================
  let project = null;
  let runtime = null;
  let compiledOk = false;
  let isDirty = true;
  let isRunning = false;
  let workshopLevel = 1;
  let activeSelection = { pouIndex: 0, memberKind: null, memberIndex: -1 }; // memberKind: 'method' | 'property' | null
  let activePropTab = "get"; // 'get' | 'set'
  let activeBottomTab = "messages";
  let activeRightTab = "vm";
  let hmiEditMode = false;

  // Entrées manuelles simulées (Bornier 30 402)
  const manualSimInputs = { E1: false, E2: false, E3: false, E4: false, E5: false, E6: false, E7: false, E8: false };
  const manualSimAnalog = { EX: 500, EY: 500 };
  let manualAnalogOverride = { EX: false, EY: false };

  const SCAN_MS = 50;
  let scanTimer = null;

  // Buzzer sonore Web Audio (déclenché par une alarme HMI beep:true ou PLC_PRG.bBuzzer)
  let soundEnabled = true;
  let audioCtx = null;
  let lastBeepTime = 0;

  function triggerBuzzerIfNeeded() {
    if (!soundEnabled || !isRunning || !runtime) return;
    const widgets = hmiController.getWidgets();
    let shouldBeep = Boolean(runtime.getVarByPath("PLC_PRG.bBuzzer"));
    if (!shouldBeep) {
      for (const w of widgets) {
        if (w.type === "alarm" && w.beep && Boolean(runtime.getVarByPath(w.varPath))) {
          shouldBeep = true;
          break;
        }
      }
    }
    if (!shouldBeep) return;
    const now = performance.now();
    if (now - lastBeepTime < 650) return;
    lastBeepTime = now;
    try {
      if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === "suspended") audioCtx.resume();
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = "square";
      osc.frequency.value = 880;
      gain.gain.value = 0.06;
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start();
      setTimeout(() => { try { osc.stop(); } catch (_) {} }, 180);
    } catch (_) {}
  }

  // ===========================================================================
  // RÉFÉRENCES DOM
  // ===========================================================================
  const $ = (id) => document.getElementById(id);
  const declEditor = $("declEditor");
  const declHighlight = $("declHighlight");
  const declGutter = $("declGutter");
  const bodyEditor = $("bodyEditor");
  const bodyHighlight = $("bodyHighlight");
  const bodyGutter = $("bodyGutter");
  const declPaneWrap = $("declPaneWrap");
  const bodyPaneWrap = $("bodyPaneWrap");
  const propSubTabs = $("propSubTabs");

  // ===========================================================================
  // COLORATION SYNTAXIQUE STRUCTURED TEXT (CODESYS)
  // ===========================================================================
  const HL_KW = new Set([
    "PROGRAM", "END_PROGRAM", "FUNCTION", "END_FUNCTION", "FUNCTION_BLOCK", "END_FUNCTION_BLOCK",
    "METHOD", "END_METHOD", "PROPERTY", "END_PROPERTY", "INTERFACE", "END_INTERFACE",
    "EXTENDS", "IMPLEMENTS", "PUBLIC", "PRIVATE", "PROTECTED",
    "TYPE", "END_TYPE", "STRUCT", "END_STRUCT",
    "VAR", "VAR_INPUT", "VAR_OUTPUT", "VAR_IN_OUT", "VAR_GLOBAL", "VAR_TEMP", "END_VAR",
    "CONSTANT", "RETAIN", "ARRAY", "OF",
    "IF", "THEN", "ELSIF", "ELSE", "END_IF", "CASE", "END_CASE",
    "FOR", "TO", "BY", "DO", "END_FOR", "WHILE", "END_WHILE", "REPEAT", "UNTIL", "END_REPEAT",
    "EXIT", "RETURN", "AND", "OR", "XOR", "NOT", "MOD", "TRUE", "FALSE", "THIS", "SUPER"
  ]);
  const HL_TYPES = new Set([
    "BOOL", "INT", "DINT", "REAL", "LREAL", "TIME", "STRING", "BYTE", "WORD", "DWORD",
    "TON", "TOF", "TP", "CTU", "CTD", "CTUD", "R_TRIG", "F_TRIG", "SR", "RS"
  ]);

  function escHtml(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }

  function highlightST(code) {
    const src = String(code || "");
    // Tokeniseur léger uniquement pour le rendu visuel
    const re = /(\(\*[\s\S]*?\*\)|\/\/[^\n]*|'(?:[^'$]|\$.)*'|"(?:[^"$]|\$.)*"|\b(?:TIME|T)#[0-9A-Za-z._]+\b|\bIO\.[A-Za-z0-9_]+\b|\b(?:16#[0-9A-Fa-f_]+|2#[01_]+|\d+(?:\.\d+)?)\b|\b[A-Za-z_][A-Za-z0-9_]*\b)/gi;
    let out = "";
    let last = 0;
    let m;
    while ((m = re.exec(src)) !== null) {
      if (m.index > last) out += escHtml(src.slice(last, m.index));
      const tok = m[0];
      const upper = tok.toUpperCase();
      if (tok.startsWith("(*") || tok.startsWith("//")) {
        out += `<span class="st-cmt">${escHtml(tok)}</span>`;
      } else if (tok.startsWith("'") || tok.startsWith('"')) {
        out += `<span class="st-str">${escHtml(tok)}</span>`;
      } else if (/^(?:TIME|T)#/i.test(tok)) {
        out += `<span class="st-time">${escHtml(tok)}</span>`;
      } else if (/^IO\./i.test(tok)) {
        out += `<span class="st-io">${escHtml(tok)}</span>`;
      } else if (/^[0-9]/.test(tok)) {
        out += `<span class="st-num">${escHtml(tok)}</span>`;
      } else if (HL_KW.has(upper)) {
        out += `<span class="st-kw">${escHtml(tok)}</span>`;
      } else if (HL_TYPES.has(upper)) {
        out += `<span class="st-type">${escHtml(tok)}</span>`;
      } else {
        out += escHtml(tok);
      }
      last = m.index + tok.length;
    }
    if (last < src.length) out += escHtml(src.slice(last));
    // Ajout d'un retour à la ligne final pour aligner le scroll avec le textarea
    return out + "\n";
  }

  function updateEditorVisuals(textarea, preEl, gutterEl) {
    const val = textarea.value;
    preEl.innerHTML = highlightST(val);
    const lines = val.split("\n").length;
    let g = "";
    for (let i = 1; i <= lines; i++) g += i + "\n";
    gutterEl.textContent = g;
    preEl.scrollTop = textarea.scrollTop;
    preEl.scrollLeft = textarea.scrollLeft;
    gutterEl.scrollTop = textarea.scrollTop;
  }

  function setupCodeTextarea(textarea, preEl, gutterEl, onEdit) {
    textarea.addEventListener("input", () => {
      updateEditorVisuals(textarea, preEl, gutterEl);
      onEdit(textarea.value);
    });
    textarea.addEventListener("scroll", () => {
      preEl.scrollTop = textarea.scrollTop;
      preEl.scrollLeft = textarea.scrollLeft;
      gutterEl.scrollTop = textarea.scrollTop;
    });
    textarea.addEventListener("keydown", (ev) => {
      if (ev.key === "Tab") {
        ev.preventDefault();
        const s = textarea.selectionStart;
        const e = textarea.selectionEnd;
        textarea.value = textarea.value.slice(0, s) + "  " + textarea.value.slice(e);
        textarea.selectionStart = textarea.selectionEnd = s + 2;
        updateEditorVisuals(textarea, preEl, gutterEl);
        onEdit(textarea.value);
      }
    });
  }

  // ===========================================================================
  // INSTANCIATION DES SOUS-SYSTÈMES (SERIAL, MAQUETTE, MINI-HMI)
  // ===========================================================================
  let lastScadaSyncMs = 0;

  const serialDriver = new FT30402Driver(
    (connected, mode) => {
      const btn = $("btnSerial");
      const btnBr = $("btnScadaBridge");
      const sbConn = $("sbConn");
      if (connected && mode === "BRIDGE") {
        btn.textContent = "🔌 30 402 (SIM)";
        btn.classList.remove("btn-serial-on");
        if (btnBr) {
          btnBr.textContent = "🟢 SCADA CONNECTÉ";
          btnBr.classList.add("btn-serial-on");
        }
        sbConn.textContent = "SCADA BRIDGE";
        sbConn.className = "sb-cell sb-online";
        logMessage("🌐 Connecté au Serveur SCADA Python (WebSocket temps réel 20 Hz).", "ok");
      } else if (connected) {
        btn.textContent = "🟢 30 402 CONNECTÉ";
        btn.classList.add("btn-serial-on");
        if (btnBr) {
          btnBr.textContent = "🌐 Serveur SCADA";
          btnBr.classList.remove("btn-serial-on");
        }
        sbConn.textContent = "ONLINE 30 402";
        sbConn.className = "sb-cell sb-online";
        logMessage("🔌 Interface fischertechnik 30 402 connectée en Web Serial (9600 8N1).", "ok");
      } else {
        btn.textContent = "🔌 30 402 (SIM)";
        btn.classList.remove("btn-serial-on");
        if (btnBr) {
          btnBr.textContent = "🌐 Serveur SCADA";
          btnBr.classList.remove("btn-serial-on");
        }
        sbConn.textContent = "SIMULATION";
        sbConn.className = "sb-cell sb-sim";
        logMessage("🔌 Déconnecté — Retour en mode Simulation locale.", "info");
      }
    },
    (bridgeData) => {
      // Applique les écritures de tags/recettes provenant du SCADA vers le runtime ST
      if (!runtime || !bridgeData) return;
      const pending = bridgeData.pending_plc_writes || {};
      const ackKeys = [];
      for (const [k, v] of Object.entries(pending)) {
        if (typeof runtime.setVarByPath === "function") {
          try {
            runtime.setVarByPath(k, v);
            ackKeys.push(k);
          } catch (_) {}
        }
      }
      if (ackKeys.length) {
        serialDriver.sendPlcSync(null, ackKeys);
        logMessage(`📥 Recette/Tag SCADA reçu : ${ackKeys.join(", ")}`, "info");
      }
      if (bridgeData.estop && isRunning) {
        stopPlc();
        logMessage("🚨 Arrêt d'Urgence (D1) reçu du Serveur SCADA — Automate arrêté.", "err");
      }
    }
  );

  const vmController = new VirtualModelController($("vmContainer"));

  const hmiController = new MiniHMIController({
    canvasEl: $("hmiCanvas"),
    propsEl: $("hmiProps"),
    getVar: (path) => (runtime ? runtime.getVarByPath(path) : undefined),
    setVar: (path, val) => {
      if (!runtime) return;
      runtime.setVarByPath(path, val);
      // Si l'utilisateur clique sur une entrée IO depuis le HMI, on reflète aussi sur simInputs
      if (/^IO\.E[1-8]$/i.test(path)) {
        manualSimInputs[path.slice(3).toUpperCase()] = Boolean(val);
      }
    },
    listVars: () => (runtime ? runtime.listBindablePaths() : ["IO.E1", "IO.EX", "IO.M1"]),
    onChange: (widgets) => {
      if (project) project.hmiWidgets = widgets;
    }
  });

  // ===========================================================================
  // JOURNAL COMPILATEUR & MESSAGES
  // ===========================================================================
  function logMessage(text, kind = "info", jumpTarget = null) {
    const box = $("bottomMessages");
    const div = document.createElement("div");
    div.className = kind === "err" ? "msg-err" : kind === "ok" ? "msg-ok" : "msg-info";
    const ts = new Date().toLocaleTimeString("fr-FR", { hour12: false });
    div.textContent = `[${ts}] ${text}`;
    if (jumpTarget) {
      div.addEventListener("click", () => jumpToPouError(jumpTarget));
    }
    box.appendChild(div);
    box.scrollTop = box.scrollHeight;
    $("sbMsg").textContent = text;
  }

  function clearLogs() {
    $("bottomMessages").innerHTML = "";
  }

  function jumpToPouError(err) {
    if (!project || !err.pouName) return;
    const parts = err.pouName.split(".");
    const baseName = parts[0].toUpperCase();
    const idx = project.pous.findIndex((p) => p.name.toUpperCase() === baseName);
    if (idx < 0) return;
    const pou = project.pous[idx];
    if (parts.length >= 2) {
      const mName = parts[1].toUpperCase();
      const mi = (pou.methods || []).findIndex((m) => m.name.toUpperCase() === mName);
      if (mi >= 0) {
        selectNode(idx, "method", mi);
      } else {
        const pi = (pou.properties || []).findIndex((p) => p.name.toUpperCase() === mName);
        if (pi >= 0) {
          activePropTab = (parts[2] || "GET").toUpperCase() === "SET" ? "set" : "get";
          selectNode(idx, "property", pi);
        }
      }
    } else {
      selectNode(idx, null, -1);
    }
    const targetEd = err.section === "Déclaration" ? declEditor : bodyEditor;
    focusLineInTextarea(targetEd, err.line || 1);
  }

  function focusLineInTextarea(ta, lineNum) {
    const lines = ta.value.split("\n");
    let offset = 0;
    for (let i = 0; i < Math.min(lineNum - 1, lines.length); i++) {
      offset += lines[i].length + 1;
    }
    ta.focus();
    ta.setSelectionRange(offset, offset + (lines[lineNum - 1] || "").length);
  }

  // ===========================================================================
  // GESTION DE L'ARBORESCENCE POU & NIVEAUX D'ATELIER
  // ===========================================================================
  const LEVEL_HINTS = {
    1: "🟢 <b>Niveau 1 (11–13 ans) :</b> Concentrez-vous sur <code>PLC_PRG</code>, les conditions <code>IF</code>, la machine à états <code>CASE</code> et les blocs <code>TON</code> / <code>R_TRIG</code>.",
    2: "🟡 <b>Niveau 2 (13–15 ans) :</b> Créez vos propres classes <code>FUNCTION_BLOCK</code>, <code>STRUCT</code> et <code>FUNCTION</code>, puis instanciez-les plusieurs fois !",
    3: "🔴 <b>Niveau 3 (15–17 ans) :</b> POO complète : <code>METHOD</code>, <code>PROPERTY</code>, héritage <code>EXTENDS</code> / <code>SUPER^</code>, <code>PRIVATE</code> et <code>INTERFACE</code>."
  };

  function renderPouToolbar() {
    const bar = $("pouToolbar");
    const selPou = project && project.pous[activeSelection.pouIndex];
    const isFbSelected = selPou && selPou.kind === "FUNCTION_BLOCK";

    let html = `<button type="button" class="win-btn-sm" data-add="GVL">+ GVL</button>`;
    if (workshopLevel >= 2) {
      html += `
        <button type="button" class="win-btn-sm" data-add="FUNCTION_BLOCK">+ FB (Classe)</button>
        <button type="button" class="win-btn-sm" data-add="FUNCTION">+ Fonction</button>
        <button type="button" class="win-btn-sm" data-add="STRUCT">+ Struct</button>
      `;
    }
    if (workshopLevel >= 3) {
      html += `
        <button type="button" class="win-btn-sm" data-add="INTERFACE">+ Interface</button>
        <button type="button" class="win-btn-sm" data-add="METHOD" ${isFbSelected ? "" : "disabled"} title="Sélectionnez un Function Block pour lui ajouter une Méthode">+ Méthode</button>
        <button type="button" class="win-btn-sm" data-add="PROPERTY" ${isFbSelected ? "" : "disabled"} title="Sélectionnez un Function Block pour lui ajouter une Propriété">+ Propriété</button>
      `;
    }
    bar.innerHTML = html;
    bar.querySelectorAll("[data-add]").forEach((btn) => {
      btn.addEventListener("click", () => openCreateModal(btn.dataset.add));
    });
    $("levelHintBox").innerHTML = LEVEL_HINTS[workshopLevel];
  }

  function renderPouTree() {
    const tree = $("pouTree");
    if (!project) return;

    const groups = [
      { title: "📌 Programmes (PRG)", kinds: ["PROGRAM"] },
      { title: "🧩 Blocs Fonctionnels (FB)", kinds: ["FUNCTION_BLOCK"] },
      { title: "⚙️ Fonctions & Types", kinds: ["FUNCTION", "STRUCT", "INTERFACE"] },
      { title: "🌐 Variables Globales", kinds: ["GVL"] }
    ];

    let html = "";
    for (const grp of groups) {
      const items = project.pous
        .map((p, idx) => ({ p, idx }))
        .filter(({ p }) => grp.kinds.includes(p.kind));
      if (items.length === 0) continue;

      html += `<div class="tree-group">${grp.title}</div>`;
      for (const { p, idx } of items) {
        const isSel = activeSelection.pouIndex === idx && !activeSelection.memberKind;
        const badge = p.kind === "FUNCTION_BLOCK" ? "FB" : p.kind === "PROGRAM" ? "PRG" : p.kind === "FUNCTION" ? "FUN" : p.kind === "INTERFACE" ? "ITF" : p.kind;
        html += `
          <div class="tree-item ${isSel ? "selected" : ""}" data-pou="${idx}">
            <span>📄 ${escHtml(p.name)}</span>
            <span class="tree-badge">${badge}</span>
          </div>
        `;
        // Enfants METHOD & PROPERTY sous un FB
        if (p.kind === "FUNCTION_BLOCK") {
          (p.methods || []).forEach((m, mi) => {
            const mSel = activeSelection.pouIndex === idx && activeSelection.memberKind === "method" && activeSelection.memberIndex === mi;
            html += `
              <div class="tree-item child ${mSel ? "selected" : ""}" data-pou="${idx}" data-mkind="method" data-midx="${mi}">
                <span>⚡ ${escHtml(m.name)}()</span>
                <span class="tree-badge">MTH</span>
              </div>
            `;
          });
          (p.properties || []).forEach((pr, pi) => {
            const pSel = activeSelection.pouIndex === idx && activeSelection.memberKind === "property" && activeSelection.memberIndex === pi;
            html += `
              <div class="tree-item child ${pSel ? "selected" : ""}" data-pou="${idx}" data-mkind="property" data-midx="${pi}">
                <span>🔧 ${escHtml(pr.name)}</span>
                <span class="tree-badge">PRP</span>
              </div>
            `;
          });
        }
      }
    }

    tree.innerHTML = html;
    tree.querySelectorAll(".tree-item").forEach((el) => {
      el.addEventListener("click", () => {
        const pIdx = Number(el.dataset.pou);
        const mKind = el.dataset.mkind || null;
        const mIdx = el.dataset.midx !== undefined ? Number(el.dataset.midx) : -1;
        selectNode(pIdx, mKind, mIdx);
      });
    });
  }

  function selectNode(pouIndex, memberKind = null, memberIndex = -1) {
    activeSelection = { pouIndex, memberKind, memberIndex };
    renderPouTree();
    renderPouToolbar();
    loadActiveEditor();
  }

  function getActiveNodeObj() {
    if (!project) return null;
    const pou = project.pous[activeSelection.pouIndex];
    if (!pou) return null;
    if (activeSelection.memberKind === "method") {
      return { type: "METHOD", pou, item: (pou.methods || [])[activeSelection.memberIndex] };
    }
    if (activeSelection.memberKind === "property") {
      return { type: "PROPERTY", pou, item: (pou.properties || [])[activeSelection.memberIndex] };
    }
    return { type: pou.kind, pou, item: pou };
  }

  function loadActiveEditor() {
    const active = getActiveNodeObj();
    if (!active || !active.item) return;

    const { type, pou, item } = active;
    const isMainPrg = type === "PROGRAM" && pou.name.toUpperCase() === "PLC_PRG";
    $("btnDeletePou").disabled = isMainPrg;

    if (type === "METHOD") {
      $("editorWinTitle").textContent = `⚡ ${pou.name}.${item.name}() — METHOD`;
    } else if (type === "PROPERTY") {
      $("editorWinTitle").textContent = `🔧 ${pou.name}.${item.name} — PROPERTY`;
    } else {
      $("editorWinTitle").textContent = `📄 ${pou.name} (${type})`;
    }

    // Certains objets n'ont qu'une zone Déclaration (GVL, STRUCT, INTERFACE)
    const declOnly = ["GVL", "STRUCT", "INTERFACE"].includes(type);
    declEditor.value = item.decl || "";
    updateEditorVisuals(declEditor, declHighlight, declGutter);

    if (declOnly) {
      declPaneWrap.style.height = "100%";
      bodyPaneWrap.style.display = "none";
      propSubTabs.style.display = "none";
    } else if (type === "PROPERTY") {
      declPaneWrap.style.height = "26%";
      bodyPaneWrap.style.display = "flex";
      propSubTabs.style.display = "flex";
      propSubTabs.querySelectorAll(".win-tab").forEach((t) => t.classList.toggle("active", t.dataset.proptab === activePropTab));
      bodyEditor.value = activePropTab === "get" ? (item.getBody || "") : (item.setBody || "");
      updateEditorVisuals(bodyEditor, bodyHighlight, bodyGutter);
    } else {
      declPaneWrap.style.height = "38%";
      bodyPaneWrap.style.display = "flex";
      propSubTabs.style.display = "none";
      bodyEditor.value = item.body || "";
      updateEditorVisuals(bodyEditor, bodyHighlight, bodyGutter);
    }
    updateOnlineDeclPanel();
  }

  // ===========================================================================
  // SNIPPETS D'INSERTION RAPIDE ST
  // ===========================================================================
  const SNIPPETS = [
    { label: "IF", level: 1, code: "IF condition THEN\n  \nELSIF autre THEN\n  \nELSE\n  \nEND_IF;\n" },
    { label: "CASE", level: 1, code: "CASE etat OF\n  0:\n    etat := 10;\n  10:\n    etat := 0;\nEND_CASE;\n" },
    { label: "TON", level: 1, code: "tempo(IN := bStart, PT := T#2s);\nIF tempo.Q THEN\n  \nEND_IF;\n" },
    { label: "R_TRIG", level: 1, code: "front(CLK := IO.E1);\nIF front.Q THEN\n  \nEND_IF;\n" },
    { label: "IO.M1", level: 1, code: "IO.M1 := M_DROITE; (* M_STOP / M_GAUCHE / M_DROITE *)\n" },
    { label: "FOR", level: 2, code: "FOR i := 1 TO 4 DO\n  \nEND_FOR;\n" },
    { label: "SUPER^", level: 3, code: "SUPER^.NomMethode();\n" }
  ];

  function renderSnippets() {
    const bar = $("snippetBar");
    bar.innerHTML = `<span style="font-size:10.5px; font-weight:bold; color:#334155;">Insérer :</span>` +
      SNIPPETS.filter((s) => s.level <= workshopLevel)
        .map((s, idx) => `<button type="button" class="snippet-btn" data-snip="${idx}">${s.label}</button>`)
        .join("");

    bar.querySelectorAll("[data-snip]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const list = SNIPPETS.filter((s) => s.level <= workshopLevel);
        const snip = list[Number(btn.dataset.snip)];
        if (!snip || bodyPaneWrap.style.display === "none") return;
        const ta = bodyEditor;
        const s = ta.selectionStart;
        const e = ta.selectionEnd;
        ta.value = ta.value.slice(0, s) + snip.code + ta.value.slice(e);
        ta.selectionStart = ta.selectionEnd = s + snip.code.length;
        ta.focus();
        updateEditorVisuals(bodyEditor, bodyHighlight, bodyGutter);
        onBodyEdited(ta.value);
      });
    });
  }

  function onDeclEdited(val) {
    const active = getActiveNodeObj();
    if (!active || !active.item) return;
    active.item.decl = val;
    isDirty = true;
  }

  function onBodyEdited(val) {
    const active = getActiveNodeObj();
    if (!active || !active.item) return;
    if (active.type === "PROPERTY") {
      if (activePropTab === "get") active.item.getBody = val;
      else active.item.setBody = val;
    } else {
      active.item.body = val;
    }
    isDirty = true;
  }

  setupCodeTextarea(declEditor, declHighlight, declGutter, onDeclEdited);
  setupCodeTextarea(bodyEditor, bodyHighlight, bodyGutter, onBodyEdited);

  // ===========================================================================
  // MODALE DE CRÉATION D'OBJETS (POU / METHOD / PROPERTY)
  // ===========================================================================
  let pendingCreateKind = null;

  function openCreateModal(kind) {
    pendingCreateKind = kind;
    const titles = {
      GVL: "➕ Nouvelle liste de variables globales (GVL)",
      FUNCTION_BLOCK: "➕ Nouveau Function Block (Classe POO)",
      FUNCTION: "➕ Nouvelle Fonction (FUN)",
      STRUCT: "➕ Nouvelle Structure (TYPE ... STRUCT)",
      INTERFACE: "➕ Nouvelle Interface (POO)",
      METHOD: "➕ Nouvelle Méthode sur le Function Block",
      PROPERTY: "➕ Nouvelle Propriété (GET / SET)"
    };
    $("createModalTitle").textContent = titles[kind] || "➕ Nouvel objet";

    const fbs = project.pous.filter((p) => p.kind === "FUNCTION_BLOCK").map((p) => p.name);
    const itfs = project.pous.filter((p) => p.kind === "INTERFACE").map((p) => p.name);
    const defaultNames = {
      GVL: "GVL_Perso",
      FUNCTION_BLOCK: "FB_MonBloc",
      FUNCTION: "F_Calcul",
      STRUCT: "ST_Donnees",
      INTERFACE: "I_Actionneur",
      METHOD: "Demarrer",
      PROPERTY: "Etat"
    };

    let html = `
      <div class="form-row">
        <label>Nom de l'objet :</label>
        <input type="text" id="newObjName" value="${defaultNames[kind] || "Nouveau"}">
      </div>
    `;
    if (kind === "FUNCTION" || kind === "METHOD" || kind === "PROPERTY") {
      html += `
        <div class="form-row">
          <label>Type de retour${kind === "METHOD" ? " (vide = aucun)" : ""} :</label>
          <input type="text" id="newObjRet" value="${kind === "METHOD" ? "" : "INT"}" placeholder="BOOL, INT, REAL, TIME...">
        </div>
      `;
    }
    if (kind === "METHOD" || kind === "PROPERTY") {
      html += `
        <div class="form-row">
          <label>Visibilité (Encapsulation) :</label>
          <select id="newObjAccess">
            <option value="PUBLIC">PUBLIC (accessible partout)</option>
            <option value="PROTECTED">PROTECTED (classe + classes filles EXTENDS)</option>
            <option value="PRIVATE">PRIVATE (uniquement dans cette classe)</option>
          </select>
        </div>
      `;
    }
    if (kind === "FUNCTION_BLOCK" && workshopLevel >= 3) {
      html += `
        <div class="form-row">
          <label>Hérite de (EXTENDS — optionnel) :</label>
          <select id="newObjExtends">
            <option value="">(Aucun parent)</option>
            ${fbs.map((n) => `<option value="${escHtml(n)}">${escHtml(n)}</option>`).join("")}
          </select>
        </div>
        <div class="form-row">
          <label>Implémente (IMPLEMENTS — optionnel) :</label>
          <select id="newObjImplements">
            <option value="">(Aucune interface)</option>
            ${itfs.map((n) => `<option value="${escHtml(n)}">${escHtml(n)}</option>`).join("")}
          </select>
        </div>
      `;
    }

    $("createModalBody").innerHTML = html;
    $("createModal").classList.add("open");
    setTimeout(() => {
      const inp = $("newObjName");
      if (inp) { inp.focus(); inp.select(); }
    }, 30);
  }

  function confirmCreateObject() {
    const rawName = ($("newObjName")?.value || "").trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(rawName)) {
      alert("Nom invalide : utilisez uniquement lettres, chiffres et _ (sans espace ni accent).");
      return;
    }
    const kind = pendingCreateKind;
    const ret = ($("newObjRet")?.value || "").trim();
    const access = $("newObjAccess")?.value || "PUBLIC";

    if (kind === "METHOD" || kind === "PROPERTY") {
      const pou = project.pous[activeSelection.pouIndex];
      if (!pou || pou.kind !== "FUNCTION_BLOCK") return;
      if (kind === "METHOD") {
        pou.methods = pou.methods || [];
        pou.methods.push({
          name: rawName,
          access,
          decl: `METHOD ${access} ${rawName}${ret ? " : " + ret : ""}\nVAR_INPUT\n  \nEND_VAR`,
          body: ret ? `${rawName} := 0;\n` : `(* Code de la méthode *)\n`
        });
        selectNode(activeSelection.pouIndex, "method", pou.methods.length - 1);
      } else {
        pou.properties = pou.properties || [];
        const pType = ret || "INT";
        pou.properties.push({
          name: rawName,
          access,
          decl: `PROPERTY ${access} ${rawName} : ${pType}`,
          getBody: `${rawName} := 0;\n`,
          setBody: `(* Utilisez la variable "${rawName}" pour lire la nouvelle valeur *)\n`
        });
        activePropTab = "get";
        selectNode(activeSelection.pouIndex, "property", pou.properties.length - 1);
      }
    } else {
      let newPou = null;
      if (kind === "GVL") {
        newPou = { kind: "GVL", name: rawName, decl: `VAR_GLOBAL\n  nMaGlobale : INT := 0;\nEND_VAR` };
      } else if (kind === "STRUCT") {
        newPou = { kind: "STRUCT", name: rawName, decl: `TYPE ${rawName} :\nSTRUCT\n  actif : BOOL := FALSE;\n  valeur : INT := 0;\nEND_STRUCT\nEND_TYPE` };
      } else if (kind === "INTERFACE") {
        newPou = { kind: "INTERFACE", name: rawName, decl: `INTERFACE ${rawName}\n  METHOD Executer : BOOL\n  END_METHOD\nEND_INTERFACE` };
      } else if (kind === "FUNCTION") {
        const fType = ret || "INT";
        newPou = {
          kind: "FUNCTION",
          name: rawName,
          decl: `FUNCTION ${rawName} : ${fType}\nVAR_INPUT\n  x : INT;\nEND_VAR`,
          body: `${rawName} := x * 2;\n`
        };
      } else if (kind === "FUNCTION_BLOCK") {
        const ext = $("newObjExtends")?.value || "";
        const imp = $("newObjImplements")?.value || "";
        let hdr = `FUNCTION_BLOCK ${rawName}`;
        if (ext) hdr += ` EXTENDS ${ext}`;
        if (imp) hdr += ` IMPLEMENTS ${imp}`;
        newPou = {
          kind: "FUNCTION_BLOCK",
          name: rawName,
          decl: `${hdr}\nVAR_INPUT\n  bStart : BOOL;\nEND_VAR\nVAR_OUTPUT\n  bActif : BOOL;\nEND_VAR\nVAR\n  etat : INT := 0;\nEND_VAR`,
          body: `bActif := bStart;\n`,
          methods: [],
          properties: []
        };
      }
      if (newPou) {
        project.pous.push(newPou);
        selectNode(project.pous.length - 1, null, -1);
      }
    }

    isDirty = true;
    $("createModal").classList.remove("open");
  }

  function deleteSelectedObject() {
    const active = getActiveNodeObj();
    if (!active) return;
    if (active.type === "PROGRAM" && active.pou.name.toUpperCase() === "PLC_PRG") return;
    if (!confirm(`Supprimer "${active.item.name}" ?`)) return;

    if (active.type === "METHOD") {
      active.pou.methods.splice(activeSelection.memberIndex, 1);
      selectNode(activeSelection.pouIndex, null, -1);
    } else if (active.type === "PROPERTY") {
      active.pou.properties.splice(activeSelection.memberIndex, 1);
      selectNode(activeSelection.pouIndex, null, -1);
    } else {
      project.pous.splice(activeSelection.pouIndex, 1);
      selectNode(0, null, -1);
    }
    isDirty = true;
  }

  // ===========================================================================
  // COMPILATION, EXÉCUTION CYCLIQUE, MONITORING & WATCH
  // ===========================================================================
  function compileCurrentProject(silentOk = false) {
    clearLogs();
    const res = compileProject(project);
    if (!res.ok) {
      compiledOk = false;
      stopPlc();
      $("sbErr").textContent = `Erreurs: ${res.errors.length}`;
      for (const e of res.errors) {
        const loc = e.pouName ? `[${e.pouName}${e.section ? " / " + e.section : ""} — Ligne ${e.line}] ` : "";
        logMessage(`❌ ${loc}${e.message}`, "err", e);
      }
      switchBottomTab("messages");
      return false;
    }

    compiledOk = true;
    isDirty = false;
    runtime = new PLCRuntime(res.compiled);
    syncInputsToRuntime();
    $("sbErr").textContent = "Erreurs: 0";
    if (!silentOk) {
      logMessage(`✅ Compilation réussie : 0 erreur (${project.pous.length} objets compilés).`, "ok");
    }
    updateOnlineDeclPanel();
    updateWatchPanel();
    hmiController.updateLiveValues();
    return true;
  }

  function syncInputsToRuntime() {
    if (!runtime) return;
    const vmOut = (!serialDriver.connected && vmController.enabled)
      ? vmController.stepPhysics(0, [runtime.io.M1, runtime.io.M2, runtime.io.M3, runtime.io.M4])
      : { inputs: {}, analog: {} };

    for (let i = 1; i <= 8; i++) {
      const k = `E${i}`;
      runtime.io[k] = Boolean(
        (serialDriver.connected && serialDriver.hwInputs[k]) ||
        manualSimInputs[k] ||
        vmOut.inputs[k]
      );
    }
    if (serialDriver.connected) {
      runtime.io.EX = serialDriver.hwAnalog.EX;
      runtime.io.EY = serialDriver.hwAnalog.EY;
    } else {
      runtime.io.EX = (!manualAnalogOverride.EX && vmOut.analog.EX !== undefined) ? vmOut.analog.EX : manualSimAnalog.EX;
      runtime.io.EY = (!manualAnalogOverride.EY && vmOut.analog.EY !== undefined) ? vmOut.analog.EY : manualSimAnalog.EY;
    }
  }

  function executeOneCycle(dtMs = SCAN_MS) {
    if (!runtime || isDirty) {
      if (!compileCurrentProject(true)) return false;
    }

    // 1. Avancer physique de la maquette virtuelle (si pas en Web Serial réel)
    const curMotors = [runtime.io.M1, runtime.io.M2, runtime.io.M3, runtime.io.M4];
    let vmOut = { inputs: {}, analog: {} };
    if (!serialDriver.connected) {
      vmOut = vmController.stepPhysics(dtMs, curMotors);
    }

    // 2. Fusionner les entrées capteurs -> runtime.io
    for (let i = 1; i <= 8; i++) {
      const k = `E${i}`;
      runtime.io[k] = Boolean(
        (serialDriver.connected && serialDriver.hwInputs[k]) ||
        manualSimInputs[k] ||
        vmOut.inputs[k]
      );
    }
    if (serialDriver.connected) {
      runtime.io.EX = serialDriver.hwAnalog.EX;
      runtime.io.EY = serialDriver.hwAnalog.EY;
    } else {
      runtime.io.EX = (!manualAnalogOverride.EX && vmOut.analog.EX !== undefined) ? vmOut.analog.EX : manualSimAnalog.EX;
      runtime.io.EY = (!manualAnalogOverride.EY && vmOut.analog.EY !== undefined) ? vmOut.analog.EY : manualSimAnalog.EY;
    }

    // 3. Exécuter 1 scan cycle du programme ST
    const res = runtime.stepCycle(dtMs);
    if (!res.ok) {
      stopPlc();
      $("sbErr").textContent = "Erreurs: 1";
      const e = res.error;
      logMessage(`🚨 Erreur d'exécution [${e.pouName} — Ligne ${e.line}] : ${e.message}`, "err", e);
      switchBottomTab("messages");
      return false;
    }

    // 4. Envoyer les sorties M1..M4 au pilote Web Serial 30 402 ou Serveur SCADA + buzzer alarme
    serialDriver.setMotors(runtime.io.M1, runtime.io.M2, runtime.io.M3, runtime.io.M4);
    if (serialDriver.mode === "BRIDGE") {
      const nowMs = performance.now();
      if (nowMs - lastScadaSyncMs >= 60) {
        lastScadaSyncMs = nowMs;
        const pubTags = { "CODESYS.Running": isRunning };
        if (typeof runtime.listBindablePaths === "function") {
          for (const p of runtime.listBindablePaths()) {
            if (p && !p.startsWith("IO.")) {
              const val = runtime.getVarByPath(p);
              if (typeof val === "number" || typeof val === "boolean" || typeof val === "string") {
                pubTags[p] = val;
              }
            }
          }
        }
        serialDriver.sendPlcSync(pubTags);
      }
    }
    triggerBuzzerIfNeeded();

    // 5. Rafraîchir toutes les vues temps réel
    refreshRuntimeUI();
    return true;
  }

  function startPlc() {
    if (isDirty || !runtime || !compiledOk) {
      if (!compileCurrentProject()) return;
    }
    if (isRunning) return;
    isRunning = true;
    $("btnRun").classList.add("btn-run-active");
    $("sbRun").textContent = "RUN";
    $("sbRun").className = "sb-cell sb-run";
    logMessage("▶ Automate démarré (RUN — cycle 50 ms).", "ok");
    scanTimer = setInterval(() => executeOneCycle(SCAN_MS), SCAN_MS);
  }

  function stopPlc() {
    isRunning = false;
    if (scanTimer) { clearInterval(scanTimer); scanTimer = null; }
    if (runtime) {
      runtime.io.M1 = 0; runtime.io.M2 = 0; runtime.io.M3 = 0; runtime.io.M4 = 0;
    }
    serialDriver.setMotors(0, 0, 0, 0);
    if (serialDriver.mode === "BRIDGE") {
      serialDriver.sendPlcSync({ "CODESYS.Running": false });
    }
    $("btnRun").classList.remove("btn-run-active");
    $("sbRun").textContent = "STOP";
    $("sbRun").className = "sb-cell sb-stop";
    refreshRuntimeUI();
  }

  function resetPlc() {
    stopPlc();
    manualAnalogOverride = { EX: false, EY: false };
    vmController.resetState();
    compileCurrentProject();
    refreshRuntimeUI();
    logMessage("🔄 Automate et maquette virtuelle réinitialisés.", "info");
  }

  function refreshRuntimeUI() {
    if (!runtime) return;
    $("sbCycle").textContent = `Cycle: ${SCAN_MS}ms (#${runtime.cycleCount})`;
    hmiController.updateLiveValues();
    vmController.render([runtime.io.M1, runtime.io.M2, runtime.io.M3, runtime.io.M4], runtime.io);
    updateIoBoardUI();
    updateOnlineDeclPanel();
    if (activeBottomTab === "watch") updateWatchPanel();
  }

  function updateOnlineDeclPanel() {
    const list = $("onlineDeclList");
    if (!runtime) { list.innerHTML = '<div style="color:#64748b;">Non compilé</div>'; return; }
    const active = getActiveNodeObj();
    const snap = runtime.getWatchSnapshot();

    let rows = [];
    if (active && active.type === "GVL") {
      rows = snap.globals;
    } else if (active && active.type === "PROGRAM") {
      rows = snap.program;
    } else if (active && (active.type === "FUNCTION_BLOCK" || active.type === "METHOD" || active.type === "PROPERTY")) {
      // Cherche toutes les instances de ce FB dans PLC_PRG pour afficher leurs valeurs !
      const fbUpper = active.pou.name.toUpperCase();
      for (const n of snap.program) {
        if (n.type.toUpperCase() === fbUpper) {
          rows.push({ name: `── ${n.name} ──`, formatted: n.type, isHeader: true });
          rows.push(...n.children);
        }
      }
      if (rows.length === 0) {
        list.innerHTML = `<div style="color:#64748b; font-size:10.5px;">Aucune instance de ${escHtml(active.pou.name)} dans PLC_PRG.</div>`;
        return;
      }
    } else {
      rows = snap.program;
    }

    list.innerHTML = rows.map((r) => {
      if (r.isHeader) return `<div style="font-weight:bold; color:#0a246a; margin-top:3px;">${escHtml(r.name)}</div>`;
      const cls = r.formatted === "TRUE" ? "v-true" : r.formatted === "FALSE" ? "v-false" : "";
      return `<div class="od-row" title="${escHtml(r.path)} : ${escHtml(r.type)}">
        <span class="od-name">${escHtml(r.name)}</span>
        <span class="od-val ${cls}">${escHtml(r.formatted)}</span>
      </div>`;
    }).join("");
  }

  function updateWatchPanel() {
    const box = $("bottomWatch");
    if (!runtime) { box.innerHTML = "Compilez le projet pour inspecter les variables et instances."; return; }
    const snap = runtime.getWatchSnapshot();

    const rows = [];
    const walk = (nodes, depth) => {
      for (const n of nodes) {
        rows.push({ ...n, depth });
        if (n.children && n.children.length > 0) walk(n.children, depth + 1);
      }
    };
    walk(snap.program, 0);
    if (snap.globals.length > 0) walk(snap.globals, 0);

    box.innerHTML = `
      <table class="watch-table">
        <thead><tr><th>Variable / Instance</th><th>Type</th><th>Valeur temps réel</th></tr></thead>
        <tbody>
          ${rows.map((r) => {
            const cls = r.formatted === "TRUE" ? "watch-val-true" : r.formatted === "FALSE" ? "watch-val-false" : "";
            return `<tr>
              <td style="padding-left:${6 + r.depth * 14}px;">${r.depth > 0 ? "↳ " : ""}${escHtml(r.name)}</td>
              <td style="color:#475569;">${escHtml(r.type)}</td>
              <td class="${cls}">${escHtml(r.formatted)}</td>
            </tr>`;
          }).join("")}
        </tbody>
      </table>
    `;
  }

  // ===========================================================================
  // PANNEAU BORNIER E/S 30 402
  // ===========================================================================
  function initIoBoardUI() {
    const grid = $("ioInputsGrid");
    grid.innerHTML = Array.from({ length: 8 }, (_, i) =>
      `<button type="button" class="io-btn" id="ioBtnE${i + 1}">E${i + 1}: 0</button>`
    ).join("");
    for (let i = 1; i <= 8; i++) {
      const k = `E${i}`;
      $(`ioBtn${k}`).addEventListener("click", () => {
        manualSimInputs[k] = !manualSimInputs[k];
        if (!isRunning && runtime) { syncInputsToRuntime(); refreshRuntimeUI(); }
      });
    }

    $("sliderEX").addEventListener("input", (ev) => {
      manualAnalogOverride.EX = true;
      manualSimAnalog.EX = Number(ev.target.value);
      $("lblEX").textContent = manualSimAnalog.EX;
      if (!isRunning && runtime) { syncInputsToRuntime(); refreshRuntimeUI(); }
    });
    $("sliderEY").addEventListener("input", (ev) => {
      manualAnalogOverride.EY = true;
      manualSimAnalog.EY = Number(ev.target.value);
      $("lblEY").textContent = manualSimAnalog.EY;
      if (!isRunning && runtime) { syncInputsToRuntime(); refreshRuntimeUI(); }
    });

    const mBox = $("ioMotorsBox");
    mBox.innerHTML = [1, 2, 3, 4].map((n) => `
      <div class="io-motor-row">
        <b>M${n} :</b>
        <div class="io-motor-pill" id="ioMotorM${n}">0 — ARRÊT</div>
      </div>
    `).join("");
  }

  function updateIoBoardUI() {
    if (!runtime) return;
    let eByte = 0;
    for (let i = 1; i <= 8; i++) {
      const k = `E${i}`;
      const on = Boolean(runtime.io[k]);
      if (on) eByte |= (1 << (i - 1));
      const b = $(`ioBtn${k}`);
      if (b) {
        b.className = "io-btn" + (on ? " on" : "");
        b.textContent = `${k}: ${on ? "1" : "0"}`;
      }
    }
    $("lblEX").textContent = runtime.io.EX;
    $("lblEY").textContent = runtime.io.EY;
    if (document.activeElement !== $("sliderEX")) $("sliderEX").value = runtime.io.EX;
    if (document.activeElement !== $("sliderEY")) $("sliderEY").value = runtime.io.EY;

    const labels = ["0 — ARRÊT (STOP)", "1 — GAUCHE (◀)", "2 — DROITE / MARCHE (▶)", "3 — FREIN (■)"];
    const classes = ["", "m-left", "m-right", "m-brake"];
    for (let i = 1; i <= 4; i++) {
      const code = runtime.io[`M${i}`] || 0;
      const el = $(`ioMotorM${i}`);
      if (el) {
        el.textContent = labels[code] || "0 — ARRÊT";
        el.className = "io-motor-pill " + (classes[code] || "");
      }
    }

    const mByte = serialDriver.buildMotorByte();
    $("serialSpyBox").textContent =
      `TX: [0xC5, 0b${mByte.toString(2).padStart(8, "0")}] (M4..M1) | RX: [0b${eByte.toString(2).padStart(8, "0")}] (E8..E1)`;
  }

  // ===========================================================================
  // CHARGEMENT DE PRESETS + IMPORT / EXPORT JSON
  // ===========================================================================
  function loadPreset(presetId) {
    const src = PRESETS[presetId];
    if (!src) return;
    stopPlc();
    // Clone profond pour que les modifications de l'élève ne corrompent pas le preset
    project = JSON.parse(JSON.stringify(src));
    workshopLevel = project.level || 1;
    $("levelSelect").value = String(workshopLevel);
    $("presetSelect").value = presetId;
    $("vmModelSelect").value = project.virtualModel || "tank";

    manualAnalogOverride = { EX: false, EY: false };
    for (let i = 1; i <= 8; i++) manualSimInputs[`E${i}`] = false;

    vmController.setModel(project.virtualModel || "tank");
    hmiController.setEditMode(false);
    hmiEditMode = false;
    $("btnToggleHmiEdit").textContent = "🛠️ Éditer HMI";
    hmiController.setWidgets(project.hmiWidgets || []);

    // Sélectionner PLC_PRG par défaut
    const prgIdx = project.pous.findIndex((p) => p.kind === "PROGRAM");
    selectNode(prgIdx >= 0 ? prgIdx : 0, null, -1);
    renderSnippets();

    compileCurrentProject();
    if (project.description) {
      logMessage(`📘 Projet chargé : ${project.description}`, "info");
    }
    refreshRuntimeUI();
  }

  function exportProjectJson() {
    if (!project) return;
    project.hmiWidgets = hmiController.getWidgets();
    project.virtualModel = vmController.modelId;
    project.level = workshopLevel;
    const blob = new Blob([JSON.stringify(project, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${project.id || "projet_codesys"}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    logMessage("💾 Projet exporté en JSON.", "ok");
  }

  function importProjectJson(ev) {
    const file = ev.target.files && ev.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        if (!Array.isArray(parsed.pous)) throw new Error("Format de projet invalide (tableau pous manquant).");
        stopPlc();
        project = parsed;
        workshopLevel = project.level || 3;
        $("levelSelect").value = String(workshopLevel);
        vmController.setModel(project.virtualModel || "tank");
        $("vmModelSelect").value = vmController.modelId;
        hmiController.setWidgets(project.hmiWidgets || []);
        selectNode(0, null, -1);
        renderSnippets();
        compileCurrentProject();
        logMessage(`📂 Projet importé : ${file.name}`, "ok");
      } catch (err) {
        alert("Erreur d'importation : " + err.message);
      }
    };
    reader.readAsText(file);
    ev.target.value = "";
  }

  // ===========================================================================
  // ONGLETS & ÉVÉNEMENTS UI
  // ===========================================================================
  function switchBottomTab(tab) {
    activeBottomTab = tab;
    document.querySelectorAll("[data-btab]").forEach((t) => t.classList.toggle("active", t.dataset.btab === tab));
    $("bottomMessages").style.display = tab === "messages" ? "block" : "none";
    $("bottomWatch").style.display = tab === "watch" ? "block" : "none";
    if (tab === "watch") updateWatchPanel();
  }

  function switchRightTab(tab) {
    activeRightTab = tab;
    document.querySelectorAll("[data-rtab]").forEach((t) => t.classList.toggle("active", t.dataset.rtab === tab));
    $("tabVmBody").style.display = tab === "vm" ? "flex" : "none";
    $("tabIoBody").style.display = tab === "io" ? "flex" : "none";
  }

  function bindEvents() {
    // Remplir les selects Presets et Maquettes
    $("presetSelect").innerHTML = Object.values(PRESETS)
      .map((p) => `<option value="${p.id}">${escHtml(p.title)}</option>`)
      .join("");
    $("vmModelSelect").innerHTML = MODELS
      .map((m) => `<option value="${m.id}">${escHtml(m.label)}</option>`)
      .join("");

    $("presetSelect").addEventListener("change", (ev) => loadPreset(ev.target.value));
    $("levelSelect").addEventListener("change", (ev) => {
      workshopLevel = Number(ev.target.value);
      renderPouToolbar();
      renderSnippets();
    });
    $("vmModelSelect").addEventListener("change", (ev) => {
      manualAnalogOverride = { EX: false, EY: false };
      vmController.setModel(ev.target.value);
      if (project) project.virtualModel = ev.target.value;
      refreshRuntimeUI();
    });

    // Boutons barre d'outils & menus
    $("btnCompile").addEventListener("click", () => compileCurrentProject());
    $("menuCompile").addEventListener("click", () => compileCurrentProject());
    $("btnRun").addEventListener("click", () => startPlc());
    $("btnStop").addEventListener("click", () => stopPlc());
    $("menuRun").addEventListener("click", () => (isRunning ? stopPlc() : startPlc()));
    $("btnStep").addEventListener("click", () => {
      if (isRunning) stopPlc();
      executeOneCycle(SCAN_MS);
    });
    $("menuStep").addEventListener("click", () => {
      if (isRunning) stopPlc();
      executeOneCycle(SCAN_MS);
    });
    $("btnReset").addEventListener("click", () => resetPlc());
    $("btnSound").addEventListener("click", () => {
      soundEnabled = !soundEnabled;
      $("btnSound").textContent = soundEnabled ? "🔊 Son" : "🔇 Muet";
    });
    $("btnDeletePou").addEventListener("click", () => deleteSelectedObject());
    $("btnClearLog").addEventListener("click", () => clearLogs());

    $("btnSerial").addEventListener("click", async () => {
      if (serialDriver.connected && serialDriver.mode === "SERIAL") {
        await serialDriver.disconnect();
      } else {
        try {
          await serialDriver.connect();
        } catch (err) {
          if (err.name !== "NotFoundError") alert(err.message);
        }
      }
    });

    if ($("btnScadaBridge")) {
      $("btnScadaBridge").addEventListener("click", async () => {
        if (serialDriver.mode === "BRIDGE") {
          serialDriver.disconnectBridge();
        } else {
          try {
            await serialDriver.connectBridge(null, "CODESYS Studio (ST)");
          } catch (err) {
            alert(err.message);
          }
        }
      });
    }

    $("btnToggleHmiEdit").addEventListener("click", () => {
      hmiEditMode = !hmiEditMode;
      hmiController.setEditMode(hmiEditMode);
      $("btnToggleHmiEdit").textContent = hmiEditMode ? "✅ Terminer HMI" : "🛠️ Éditer HMI";
      $("btnToggleHmiEdit").classList.toggle("btn-active-warn", hmiEditMode);
    });

    // Onglets GET / SET pour PROPERTY
    propSubTabs.querySelectorAll(".win-tab").forEach((t) => {
      t.addEventListener("click", () => {
        activePropTab = t.dataset.proptab;
        loadActiveEditor();
      });
    });

    document.querySelectorAll("[data-btab]").forEach((t) => {
      t.addEventListener("click", () => switchBottomTab(t.dataset.btab));
    });
    document.querySelectorAll("[data-rtab]").forEach((t) => {
      t.addEventListener("click", () => switchRightTab(t.dataset.rtab));
    });

    // Nouveau / Import / Export
    $("menuNew").addEventListener("click", () => {
      if (isDirty && !confirm("Créer un nouveau projet vide ? Les modifications non exportées seront perdues.")) return;
      const keepLevel = workshopLevel;
      loadPreset("nouveau_projet");
      workshopLevel = keepLevel;
      $("levelSelect").value = String(workshopLevel);
      renderPouToolbar();
      renderSnippets();
    });
    $("menuExport").addEventListener("click", exportProjectJson);
    $("menuImport").addEventListener("click", () => $("fileImportInput").click());
    $("fileImportInput").addEventListener("change", importProjectJson);

    // Modales
    $("btnCloseCreateModal").addEventListener("click", () => $("createModal").classList.remove("open"));
    $("btnCancelCreate").addEventListener("click", () => $("createModal").classList.remove("open"));
    $("btnConfirmCreate").addEventListener("click", confirmCreateObject);

    $("menuHelp").addEventListener("click", () => $("helpModal").classList.add("open"));
    $("btnCloseHelp").addEventListener("click", () => $("helpModal").classList.remove("open"));
    $("btnOkHelp").addEventListener("click", () => $("helpModal").classList.remove("open"));

    // Raccourcis clavier CODESYS (F11 Compiler, F5 Run/Stop, F8 Pas-à-Pas)
    window.addEventListener("keydown", (ev) => {
      if (ev.key === "F11") { ev.preventDefault(); compileCurrentProject(); }
      else if (ev.key === "F5") { ev.preventDefault(); isRunning ? stopPlc() : startPlc(); }
      else if (ev.key === "F8") { ev.preventDefault(); if (isRunning) stopPlc(); executeOneCycle(SCAN_MS); }
    });
  }

  // ===========================================================================
  // DÉMARRAGE
  // ===========================================================================
  initIoBoardUI();
  bindEvents();
  loadPreset("niv1_cuve_visu");
})();
