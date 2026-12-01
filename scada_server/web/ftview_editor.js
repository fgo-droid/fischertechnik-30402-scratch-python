/**
 * FT-View — Éditeur & Runtime de Synoptiques Industriels (Mode Designer + Mode Exploitation)
 * Intégré dans l'onglet Synoptique du Serveur SCADA fischertechnik 30 402.
 *
 * Fonctionnalités :
 *  - Mode Édition : palette 3 familles, glisser-déposer, redimensionnement, grille aimantée,
 *    outil de tracé de tuyaux orthogonaux, inspecteur de liaisons de tags avec autocomplétion.
 *  - Mode Exploitation : animations 20 Hz, curseurs/boutons/consignes interactifs,
 *    Faceplates d'équipements déplaçables, Popup Historical Trend SQLite déplaçable,
 *    navigation multi-vues, mode Plein Écran / Kiosque, 3 thèmes (ISA-101, Moderne, RSView 98).
 *  - Persistance SQLite (/api/synoptics) + Export / Import JSON.
 */
(function (root) {
  "use strict";

  const CANVAS_W = 1120;
  const CANVAS_H = 580;

  function esc(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function uid(prefix = "c") {
    return `${prefix}_${Math.random().toString(36).slice(2, 8)}`;
  }

  class FTViewController {
    constructor() {
      this.host = null;
      this.api = null; // { wsSend, apiGet, apiPost, getState }
      this.mode = "runtime"; // "edit" | "runtime"
      this.gridSize = 20;
      this.showGrid = true;
      this.pipeToolActive = false;
      this.pipeDraftPoints = [];
      this.pipeCursorPt = null;

      this.project = null;
      this.savedList = [];
      this.selectedId = null;
      this.state = null;
      this.sparkHistory = {}; // compId -> number[]
      this._lastSparkPush = 0;

      // Interactions glisser / redimensionner / slider
      this.dragState = null;

      // Popups flottants (Trend & Faceplate)
      this.trendOpen = false;
      this.trendPaused = false;
      this.trendWindowSec = 120;
      this.trendSamples = [];
      this.trendZoomY = 1;
      this.trendChannels = { ex: true, ey: true, sp: true };
      this._lastTrendFetch = 0;

      this.faceplateCompId = null;
      this.isFullscreen = false;
    }

    init(containerEl, api) {
      if (this._initialized) return;
      this._initialized = true;
      this.host = containerEl;
      this.api = api;
      const qp = new URLSearchParams(location.search);
      const presetId = qp.get("preset") || "preset_batch_cuve";
      this.project = root.FTViewPresets.clonePreset(presetId);
      if (qp.get("theme") && root.FTViewSymbols.THEMES[qp.get("theme")]) {
        this.project.theme = qp.get("theme");
      }
      if (qp.get("view") && this.project.views.some((v) => v.id === qp.get("view"))) {
        this.project.activeViewId = qp.get("view");
      }
      if (qp.get("mode") === "edit") {
        this.mode = "edit";
      }
      if (qp.get("select")) {
        this.selectedId = qp.get("select");
      }
      this._buildShell();
      this._renderPalette();
      this._loadSavedList();
      this._syncToolbar();
      this._renderViewsBar();
      this._renderCanvas();
      this._renderInspector();
      this._bindGlobalKeys();
      if (qp.get("trend") === "1") {
        this.openTrendPopup();
      }
    }

    // =========================================================================
    // RÉCEPTION DES SNAPSHOTS TEMPS RÉEL (20 Hz)
    // =========================================================================
    onState(s) {
      this.state = s;
      const now = performance.now();

      // Alimente les mini-courbes embarquées (~4 Hz)
      if (now - this._lastSparkPush >= 250) {
        this._lastSparkPush = now;
        const view = this.getActiveView();
        if (view) {
          for (const comp of view.components) {
            if (comp.type === "sparkline" && comp.props && comp.props.valueTag) {
              const v = Number(root.FTViewSymbols.resolveTag(s, comp.props.valueTag) ?? 0);
              if (!this.sparkHistory[comp.id]) this.sparkHistory[comp.id] = [];
              this.sparkHistory[comp.id].push(v);
              if (this.sparkHistory[comp.id].length > 60) this.sparkHistory[comp.id].shift();
            }
          }
        }
        this._refreshTagDatalist();
      }

      // Mise à jour du canvas uniquement si on n'est pas en train de déplacer un objet
      if (!this.dragState) {
        this._renderCanvas();
      }

      // Mise à jour bandeau alarme kiosque
      this._updateKioskAlarmStrip(s);

      // Mise à jour Faceplate si ouvert
      if (this.faceplateCompId) {
        this._renderFaceplateContent();
      }

      // Mise à jour Popup Trend si ouvert
      if (this.trendOpen && !this.trendPaused) {
        const spVal = Number(root.FTViewSymbols.resolveTag(s, "PLC_PRG.nConsigne") ?? 0);
        this.trendSamples.push({
          ts: s.ts,
          ex: Number((s.analog && s.analog.EX) ?? 0),
          ey: Number((s.analog && s.analog.EY) ?? 0),
          sp: spVal,
        });
        const cutoff = s.ts - this.trendWindowSec;
        while (this.trendSamples.length > 2 && this.trendSamples[0].ts < cutoff) {
          this.trendSamples.shift();
        }
        this._drawTrendPopup();
        if (now - this._lastTrendFetch > 12000) {
          this._fetchTrendHistory();
        }
      }
    }

    getActiveView() {
      if (!this.project || !this.project.views || !this.project.views.length) return null;
      return this.project.views.find((v) => v.id === this.project.activeViewId) || this.project.views[0];
    }

    getSelectedComp() {
      const v = this.getActiveView();
      if (!v || !this.selectedId) return null;
      return v.components.find((c) => c.id === this.selectedId) || null;
    }

    // =========================================================================
    // CONSTRUCTION DU SQUELETTE HTML DE L'ONGLET FT-VIEW
    // =========================================================================
    _buildShell() {
      this.host.innerHTML = `
        <div class="ftv-root theme-isa101" id="ftvRoot">
          <!-- BARRE D'OUTILS SUPÉRIEURE -->
          <div class="ftv-toolbar">
            <div class="ftv-tb-group">
              <div class="ftv-mode-switch">
                <button id="ftvBtnRuntime" class="btn btn-sm btn-primary">▶ Exploitation</button>
                <button id="ftvBtnEdit" class="btn btn-sm btn-ghost">✏️ Édition</button>
              </div>
              <select id="ftvSelProject" class="input input-sm" title="Charger un synoptique ou modèle"></select>
              <button id="ftvBtnSave" class="btn btn-sm btn-ghost" title="Enregistrer en base SQLite">💾 Sauver</button>
              <button id="ftvBtnNew" class="btn btn-sm btn-ghost" title="Nouveau synoptique vierge">📄 Nouveau</button>
              <button id="ftvBtnDelProj" class="btn btn-sm btn-ghost" title="Supprimer le synoptique sauvegardé">🗑️</button>
            </div>

            <div class="ftv-tb-group">
              <button id="ftvBtnPipe" class="btn btn-sm btn-ghost ftv-edit-only" title="Cliquer des points sur la grille pour tracer un tuyau orthogonal">🔗 Tracer Tuyau</button>
              <label class="ftv-inline-chk ftv-edit-only" title="Grille aimantée">
                <input type="checkbox" id="ftvChkGrid" checked> Grille
              </label>
              <select id="ftvSelTheme" class="input input-sm" title="Thème graphique du synoptique">
                <option value="isa101">Thème : ISA-101 Sombre</option>
                <option value="modern">Thème : Moderne Clair</option>
                <option value="rsview98">Thème : Rétro RSView 98</option>
              </select>
              <button id="ftvBtnTrend" class="btn btn-sm btn-ghost" title="Ouvrir la fenêtre flottante Historical Trend">📈 Trend</button>
              <button id="ftvBtnExport" class="btn btn-sm btn-ghost" title="Exporter le synoptique en JSON">⬇ JSON</button>
              <button id="ftvBtnImport" class="btn btn-sm btn-ghost" title="Importer un fichier synoptique JSON">⬆ JSON</button>
              <input type="file" id="ftvFileImport" accept=".json" class="hidden">
              <button id="ftvBtnFull" class="btn btn-sm btn-ghost" title="Mode Plein Écran / Kiosque">⛶</button>
            </div>
          </div>

          <!-- CORPS PRINCIPAL : PALETTE | CANEVAS SVG | INSPECTEUR -->
          <div class="ftv-workspace">
            <aside class="ftv-palette ftv-edit-only" id="ftvPalette"></aside>

            <div class="ftv-stage-wrap" id="ftvStageWrap">
              <div class="ftv-pipe-hint hidden" id="ftvPipeHint">
                🔗 Mode Tuyau Orthogonal : cliquez pour poser les sommets • Double-clic ou <b>Entrée</b> pour terminer • <b>Échap</b> pour annuler
              </div>
              <div class="ftv-canvas-box" id="ftvCanvasBox">
                <svg id="ftvSvg" viewBox="0 0 ${CANVAS_W} ${CANVAS_H}" preserveAspectRatio="xMidYMid meet"></svg>
              </div>

              <!-- BANDEAU ALARME INLINE (VISIBLE EN MODE KIOSQUE OU RSVIEW) -->
              <div class="ftv-alarm-strip normal" id="ftvAlarmStrip">
                <span class="ftv-alarm-strip-txt" id="ftvAlarmStripTxt">Système nominal — Aucune alarme active</span>
                <button class="btn btn-xs btn-warn hidden" id="ftvBtnStripAck">ACK</button>
              </div>

              <!-- BARRE DE NAVIGATION MULTI-VUES (STYLE RSVIEW BAS D'ÉCRAN) -->
              <div class="ftv-views-bar" id="ftvViewsBar"></div>
            </div>

            <aside class="ftv-inspector ftv-edit-only" id="ftvInspector"></aside>
          </div>

          <!-- POPUP FLOTTANT HISTORICAL TREND (STYLE RSVIEW DÉPLAÇABLE) -->
          <div class="ftv-popup hidden" id="ftvTrendPopup" style="left:520px; top:110px; width:500px;">
            <div class="ftv-popup-head" id="ftvTrendHead">
              <span>📈 Historical Trend (SQLite Temps Réel)</span>
              <button class="ftv-popup-close" id="ftvTrendClose">✕</button>
            </div>
            <div class="ftv-popup-body">
              <canvas id="ftvTrendCanvas" width="474" height="190"></canvas>
              <div class="ftv-trend-controls">
                <div class="row">
                  <label class="ftv-chk"><input type="checkbox" id="ftvTrEx" checked> <span style="color:#38bdf8">EX</span></label>
                  <label class="ftv-chk"><input type="checkbox" id="ftvTrEy" checked> <span style="color:#10b981">EY</span></label>
                  <label class="ftv-chk"><input type="checkbox" id="ftvTrSp" checked> <span style="color:#f59e0b">SP</span></label>
                </div>
                <div class="row">
                  <select id="ftvTrWin" class="input input-sm">
                    <option value="30">30 s</option>
                    <option value="60">60 s</option>
                    <option value="120" selected>2 min</option>
                    <option value="300">5 min</option>
                  </select>
                  <button id="ftvTrZoom" class="btn btn-xs btn-ghost" title="Zoom axe Y">Y: ×1</button>
                  <button id="ftvTrPause" class="btn btn-xs btn-ghost">⏸</button>
                </div>
              </div>
              <div class="ftv-trend-readout mono small" id="ftvTrReadout">EX: — | EY: — | SP: —</div>
            </div>
          </div>

          <!-- POPUP FLOTTANT FACEPLATE ÉQUIPEMENT -->
          <div class="ftv-popup hidden" id="ftvFaceplatePopup" style="left:360px; top:140px; width:280px;">
            <div class="ftv-popup-head" id="ftvFpHead">
              <span id="ftvFpTitle">⚙️ Faceplate Équipement</span>
              <button class="ftv-popup-close" id="ftvFpClose">✕</button>
            </div>
            <div class="ftv-popup-body" id="ftvFpBody"></div>
          </div>

          <!-- AUTOCOMPLÉTION DES TAGS DISPONIBLES SUR LE BUS -->
          <datalist id="ftvTagList"></datalist>
        </div>
      `;

      this._wireToolbar();
      this._wireCanvasEvents();
      this._wirePopups();
    }

    // =========================================================================
    // ÉVÉNEMENTS TOOLBAR & PROJETS
    // =========================================================================
    _wireToolbar() {
      const $ = (id) => document.getElementById(id);

      $("ftvBtnRuntime").onclick = () => this.setMode("runtime");
      $("ftvBtnEdit").onclick = () => this.setMode("edit");

      $("ftvSelProject").onchange = async (e) => {
        const val = e.target.value;
        if (val.startsWith("preset:")) {
          this.project = root.FTViewPresets.clonePreset(val.slice(7));
        } else if (val.startsWith("saved:")) {
          const id = val.slice(6);
          const found = this.savedList.find((x) => x.id === id);
          if (found && found.payload) {
            this.project = JSON.parse(JSON.stringify(found.payload));
            this.project.id = found.id;
            this.project.name = found.name;
          }
        }
        this.selectedId = null;
        this.sparkHistory = {};
        this._syncToolbar();
        this._renderViewsBar();
        this._renderCanvas();
        this._renderInspector();
      };

      $("ftvBtnSave").onclick = async () => {
        const defaultName = this.project.name || "Mon Synoptique";
        const name = prompt("Nom du synoptique à enregistrer :", defaultName);
        if (!name) return;
        const cleanName = name.trim();
        const isPreset = String(this.project.id || "").startsWith("preset_");
        const id = isPreset || !this.project.id
          ? "syn_" + cleanName.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "")
          : this.project.id;
        this.project.id = id || uid("syn");
        this.project.name = cleanName;
        const res = await this.api.apiPost("/api/synoptics", {
          id: this.project.id,
          name: cleanName,
          description: this.project.description || "",
          payload: this.project,
        });
        if (res && res.ok) {
          await this._loadSavedList();
          $("ftvSelProject").value = `saved:${this.project.id}`;
          $("ftvBtnSave").textContent = "✅ Sauvé";
          setTimeout(() => { $("ftvBtnSave").textContent = "💾 Sauver"; }, 1300);
        }
      };

      $("ftvBtnNew").onclick = () => {
        const name = prompt("Nom du nouveau synoptique vierge :", "Mon Process");
        if (!name) return;
        const vid = uid("v");
        this.project = {
          id: "syn_" + name.toLowerCase().replace(/[^a-z0-9]+/g, "_"),
          name: name.trim(),
          description: "Créé dans FT-View",
          theme: $("ftvSelTheme").value || "isa101",
          activeViewId: vid,
          views: [
            {
              id: vid,
              name: "Vue Principale",
              components: [
                { id: uid("lbl"), type: "label", x: 360, y: 20, w: 380, h: 40, props: { label: name.trim(), fontSize: 16, boxed: true } },
              ],
            },
          ],
        };
        this.selectedId = null;
        this.setMode("edit");
        this._renderViewsBar();
        this._renderCanvas();
        this._renderInspector();
      };

      $("ftvBtnDelProj").onclick = async () => {
        const cur = $("ftvSelProject").value;
        if (!cur.startsWith("saved:")) {
          alert("Seuls les synoptiques enregistrés peuvent être supprimés (les modèles intégrés restent disponibles).");
          return;
        }
        const id = cur.slice(6);
        if (!confirm(`Supprimer le synoptique "${this.project.name}" ?`)) return;
        await fetch(`/api/synoptics?id=${encodeURIComponent(id)}`, { method: "DELETE" });
        await this._loadSavedList();
        this.project = root.FTViewPresets.clonePreset("preset_batch_cuve");
        this._syncToolbar();
        this._renderViewsBar();
        this._renderCanvas();
        this._renderInspector();
      };

      $("ftvSelTheme").onchange = (e) => {
        this.project.theme = e.target.value;
        this._applyThemeClass();
        this._renderCanvas();
      };

      $("ftvChkGrid").onchange = (e) => {
        this.showGrid = e.target.checked;
        this._renderCanvas();
      };

      $("ftvBtnPipe").onclick = () => {
        this.pipeToolActive = !this.pipeToolActive;
        this.pipeDraftPoints = [];
        this.pipeCursorPt = null;
        this._syncPipeToolUI();
        this._renderCanvas();
      };

      $("ftvBtnTrend").onclick = () => this.openTrendPopup();

      $("ftvBtnExport").onclick = () => {
        const blob = new Blob([JSON.stringify(this.project, null, 2)], { type: "application/json" });
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = `${(this.project.id || "synoptique")}.ftview.json`;
        a.click();
        URL.revokeObjectURL(a.href);
      };

      $("ftvBtnImport").onclick = () => $("ftvFileImport").click();
      $("ftvFileImport").onchange = async (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        try {
          const parsed = JSON.parse(await file.text());
          if (!parsed || !Array.isArray(parsed.views) || !parsed.views.length) {
            throw new Error("Format synoptique FT-View invalide");
          }
          this.project = parsed;
          this.selectedId = null;
          this._syncToolbar();
          this._renderViewsBar();
          this._renderCanvas();
          this._renderInspector();
        } catch (err) {
          alert("Erreur import JSON : " + err.message);
        } finally {
          e.target.value = "";
        }
      };

      $("ftvBtnFull").onclick = () => {
        this.isFullscreen = !this.isFullscreen;
        $("ftvRoot").classList.toggle("ftv-fullscreen", this.isFullscreen);
        $("ftvBtnFull").textContent = this.isFullscreen ? "⤢ Quitter" : "⛶";
      };

      $("ftvBtnStripAck").onclick = async () => {
        await this.api.apiPost("/api/alarms/ack", { all: true });
      };
    }

    async _loadSavedList() {
      try {
        const res = await this.api.apiGet("/api/synoptics");
        this.savedList = (res && res.synoptics) || [];
      } catch (_) {
        this.savedList = [];
      }
      const sel = document.getElementById("ftvSelProject");
      if (!sel) return;
      const presetOpts = root.FTViewPresets.PRESETS.map(
        (p) => `<option value="preset:${esc(p.id)}">★ Modèle : ${esc(p.name)}</option>`
      ).join("");
      const savedOpts = this.savedList.length
        ? `<optgroup label="Mes Synoptiques (SQLite)">` +
          this.savedList.map((s) => `<option value="saved:${esc(s.id)}">💾 ${esc(s.name)}</option>`).join("") +
          `</optgroup>`
        : "";
      sel.innerHTML = `${savedOpts}<optgroup label="Modèles Intégrés">${presetOpts}</optgroup>`;

      // Garde l'élément actif sélectionné
      const isSaved = this.savedList.some((s) => s.id === this.project.id);
      sel.value = isSaved ? `saved:${this.project.id}` : `preset:${this.project.id}`;
    }

    setMode(newMode) {
      this.mode = newMode === "edit" ? "edit" : "runtime";
      if (this.mode === "runtime") {
        this.pipeToolActive = false;
        this.pipeDraftPoints = [];
        this.selectedId = null;
      }
      this._syncToolbar();
      this._renderViewsBar();
      this._renderCanvas();
      this._renderInspector();
    }

    _syncToolbar() {
      const rootEl = document.getElementById("ftvRoot");
      if (!rootEl) return;
      const isEdit = this.mode === "edit";
      rootEl.classList.toggle("ftv-mode-edit", isEdit);
      rootEl.classList.toggle("ftv-mode-runtime", !isEdit);
      document.getElementById("ftvBtnEdit").className = `btn btn-sm ${isEdit ? "btn-primary" : "btn-ghost"}`;
      document.getElementById("ftvBtnRuntime").className = `btn btn-sm ${!isEdit ? "btn-primary" : "btn-ghost"}`;
      document.getElementById("ftvSelTheme").value = this.project.theme || "isa101";
      this._applyThemeClass();
      this._syncPipeToolUI();
    }

    _syncPipeToolUI() {
      const btn = document.getElementById("ftvBtnPipe");
      const hint = document.getElementById("ftvPipeHint");
      if (btn) btn.classList.toggle("active-toggle", this.pipeToolActive);
      if (hint) hint.classList.toggle("hidden", !(this.mode === "edit" && this.pipeToolActive));
    }

    _applyThemeClass() {
      const rootEl = document.getElementById("ftvRoot");
      if (!rootEl) return;
      rootEl.classList.remove("theme-isa101", "theme-modern", "theme-rsview98");
      rootEl.classList.add(`theme-${this.project.theme || "isa101"}`);
    }

    // =========================================================================
    // PALETTE GAUCHE (3 FAMILLES DE COMPOSANTS)
    // =========================================================================
    _renderPalette() {
      const box = document.getElementById("ftvPalette");
      if (!box) return;
      const groups = [
        { key: "process", title: "🏭 Procédé Continu" },
        { key: "mecha", title: "🧱 Mécatronique 30 402" },
        { key: "scada", title: "📊 Instrumentation & SCADA" },
      ];
      box.innerHTML = groups
        .map((g) => {
          const items = root.FTViewSymbols.CATALOG.filter((c) => c.category === g.key);
          return `
            <div class="ftv-pal-group">
              <div class="ftv-pal-title">${g.title}</div>
              <div class="ftv-pal-grid">
                ${items
                  .map(
                    (it) => `
                    <button class="ftv-pal-item" data-add-type="${esc(it.type)}" draggable="true" title="Cliquer ou glisser : ${esc(it.label)}">
                      <span class="ftv-pal-ico">${it.icon}</span>
                      <span class="ftv-pal-lbl">${esc(it.label)}</span>
                    </button>`
                  )
                  .join("")}
              </div>
            </div>
          `;
        })
        .join("");

      box.querySelectorAll("[data-add-type]").forEach((btn) => {
        btn.onclick = () => {
          const type = btn.dataset.addType;
          if (type === "pipe") {
            this.pipeToolActive = true;
            this.pipeDraftPoints = [];
            this._syncPipeToolUI();
            this._renderCanvas();
            return;
          }
          this._addComponent(type);
        };
        btn.ondragstart = (ev) => {
          ev.dataTransfer.setData("text/ftv-type", btn.dataset.addType);
        };
      });
    }

    _addComponent(type, dropX, dropY) {
      const cat = root.FTViewSymbols.getCatalogEntry(type);
      const view = this.getActiveView();
      if (!cat || !view) return;
      const snap = (v) => (this.showGrid ? Math.round(v / this.gridSize) * this.gridSize : Math.round(v));
      const x = snap(dropX !== undefined ? dropX - cat.defaultW / 2 : 140 + (view.components.length % 6) * 30);
      const y = snap(dropY !== undefined ? dropY - cat.defaultH / 2 : 100 + (view.components.length % 5) * 30);

      const comp = {
        id: uid(type.slice(0, 3)),
        type,
        x: Math.max(0, Math.min(CANVAS_W - cat.defaultW, x)),
        y: Math.max(0, Math.min(CANVAS_H - cat.defaultH, y)),
        w: cat.defaultW,
        h: cat.defaultH,
        rotation: 0,
        props: JSON.parse(JSON.stringify(cat.defaults || {})),
      };
      view.components.push(comp);
      this.selectedId = comp.id;
      this._renderCanvas();
      this._renderInspector();
    }

    // =========================================================================
    // RENDU DU CANEVAS SVG PRINCIPAL
    // =========================================================================
    _renderCanvas() {
      const svg = document.getElementById("ftvSvg");
      if (!svg) return;
      const view = this.getActiveView();
      const theme = root.FTViewSymbols.getTheme(this.project.theme);
      const isEdit = this.mode === "edit";

      let gridHtml = "";
      if (isEdit && this.showGrid) {
        gridHtml = `
          <defs>
            <pattern id="ftv-grid-pat" width="${this.gridSize}" height="${this.gridSize}" patternUnits="userSpaceOnUse">
              <path d="M ${this.gridSize} 0 L 0 0 0 ${this.gridSize}" fill="none" stroke="${theme.gridColor}" stroke-width="1"/>
            </pattern>
          </defs>
          <rect width="${CANVAS_W}" height="${CANVAS_H}" fill="url(#ftv-grid-pat)" pointer-events="none"/>
        `;
      }

      const compsHtml = (view ? view.components : [])
        .map((c) => {
          const isSel = isEdit && c.id === this.selectedId;
          const rot = Number(c.rotation || 0);
          const rotTf = rot ? ` rotate(${rot} ${(c.w / 2).toFixed(1)} ${(c.h / 2).toFixed(1)})` : "";
          const inner = root.FTViewSymbols.renderComponentSVG(c, this.state, theme, this.sparkHistory);
          const clickable = !isEdit && c.props && c.props.action && c.props.action !== "none";
          const selOverlay = isSel
            ? `
              <rect x="-2" y="-2" width="${c.w + 4}" height="${c.h + 4}" fill="none" stroke="#38bdf8" stroke-width="1.8" stroke-dasharray="5 3" pointer-events="none"/>
              ${c.type !== "pipe" ? `<rect class="ftv-resize-handle" data-resize-id="${esc(c.id)}" x="${c.w - 6}" y="${c.h - 6}" width="12" height="12" rx="2" fill="#38bdf8" stroke="#0f172a" stroke-width="1.5"/>` : ""}
            `
            : "";

          return `
            <g class="ftv-comp ${isEdit ? "ftv-editable" : ""} ${clickable ? "ftv-clickable" : ""}"
               data-comp-id="${esc(c.id)}"
               transform="translate(${c.x}, ${c.y})${rotTf}">
              ${inner}
              ${selOverlay}
            </g>
          `;
        })
        .join("");

      // Prévisualisation du tuyau en cours de tracé
      let pipeDraftHtml = "";
      if (isEdit && this.pipeToolActive && this.pipeDraftPoints.length > 0) {
        const pts = [...this.pipeDraftPoints];
        if (this.pipeCursorPt) pts.push(this._orthoPoint(pts[pts.length - 1], this.pipeCursorPt));
        const d = pts.map((pt, i) => `${i === 0 ? "M" : "L"} ${pt[0]} ${pt[1]}`).join(" ");
        pipeDraftHtml = `
          <path d="${d}" fill="none" stroke="#38bdf8" stroke-width="8" stroke-linecap="round" stroke-linejoin="round" opacity="0.7" stroke-dasharray="10 6" pointer-events="none"/>
          ${this.pipeDraftPoints.map((pt) => `<circle cx="${pt[0]}" cy="${pt[1]}" r="4.5" fill="#fff" stroke="#38bdf8" stroke-width="2" pointer-events="none"/>`).join("")}
        `;
      }

      svg.innerHTML = `
        ${root.FTViewSymbols.renderSharedDefs()}
        <rect width="${CANVAS_W}" height="${CANVAS_H}" fill="${theme.canvasBg}" data-bg="1"/>
        ${gridHtml}
        ${compsHtml}
        ${pipeDraftHtml}
      `;
    }

    // =========================================================================
    // INTERACTIONS CANEVAS (DRAG, RESIZE, PIPE TOOL, RUNTIME CLICKS)
    // =========================================================================
    _svgPoint(ev) {
      const svg = document.getElementById("ftvSvg");
      const rect = svg.getBoundingClientRect();
      const x = ((ev.clientX - rect.left) / rect.width) * CANVAS_W;
      const y = ((ev.clientY - rect.top) / rect.height) * CANVAS_H;
      return [x, y];
    }

    _snapVal(v) {
      return this.showGrid ? Math.round(v / this.gridSize) * this.gridSize : Math.round(v);
    }

    _orthoPoint(prev, cur) {
      const dx = Math.abs(cur[0] - prev[0]);
      const dy = Math.abs(cur[1] - prev[1]);
      return dx >= dy ? [cur[0], prev[1]] : [prev[0], cur[1]];
    }

    _commitPipeDraft() {
      if (this.pipeDraftPoints.length >= 2) {
        const view = this.getActiveView();
        const xs = this.pipeDraftPoints.map((p) => p[0]);
        const ys = this.pipeDraftPoints.map((p) => p[1]);
        const minX = Math.min(...xs);
        const minY = Math.min(...ys);
        const maxX = Math.max(...xs);
        const maxY = Math.max(...ys);
        const relPts = this.pipeDraftPoints.map((p) => [p[0] - minX, p[1] - minY]);
        const comp = {
          id: uid("pip"),
          type: "pipe",
          x: minX,
          y: minY,
          w: Math.max(20, maxX - minX),
          h: Math.max(20, maxY - minY),
          rotation: 0,
          props: {
            label: "Tuyau",
            thickness: 10,
            fluidColor: "",
            activeTag: "M1",
            points: relPts,
            action: "none",
          },
        };
        view.components.push(comp);
        this.selectedId = comp.id;
      }
      this.pipeDraftPoints = [];
      this.pipeCursorPt = null;
      this.pipeToolActive = false;
      this._syncPipeToolUI();
      this._renderCanvas();
      this._renderInspector();
    }

    _wireCanvasEvents() {
      const box = document.getElementById("ftvCanvasBox");
      const svg = document.getElementById("ftvSvg");

      // Drag & Drop depuis la palette
      box.ondragover = (e) => {
        if (this.mode === "edit") e.preventDefault();
      };
      box.ondrop = (e) => {
        if (this.mode !== "edit") return;
        e.preventDefault();
        const type = e.dataTransfer.getData("text/ftv-type");
        if (!type) return;
        const [x, y] = this._svgPoint(e);
        if (type === "pipe") {
          this.pipeToolActive = true;
          this.pipeDraftPoints = [[this._snapVal(x), this._snapVal(y)]];
          this._syncPipeToolUI();
          this._renderCanvas();
          return;
        }
        this._addComponent(type, x, y);
      };

      svg.addEventListener("dblclick", () => {
        if (this.mode === "edit" && this.pipeToolActive && this.pipeDraftPoints.length >= 2) {
          this._commitPipeDraft();
        }
      });

      svg.addEventListener("pointerdown", (e) => {
        const [sx, sy] = this._svgPoint(e);

        // --- MODE TRACÉ DE TUYAU ---
        if (this.mode === "edit" && this.pipeToolActive) {
          const snapped = [this._snapVal(sx), this._snapVal(sy)];
          const pt = this.pipeDraftPoints.length
            ? this._orthoPoint(this.pipeDraftPoints[this.pipeDraftPoints.length - 1], snapped)
            : snapped;
          const prev = this.pipeDraftPoints[this.pipeDraftPoints.length - 1];
          if (!prev || prev[0] !== pt[0] || prev[1] !== pt[1]) {
            this.pipeDraftPoints.push(pt);
          }
          this._renderCanvas();
          return;
        }

        // --- POIGNÉE DE REDIMENSIONNEMENT ---
        const resizeEl = e.target.closest("[data-resize-id]");
        if (this.mode === "edit" && resizeEl) {
          const cid = resizeEl.getAttribute("data-resize-id");
          const comp = this.getActiveView().components.find((c) => c.id === cid);
          if (!comp) return;
          this.dragState = { kind: "resize", comp, startX: sx, startY: sy, origW: comp.w, origH: comp.h };
          svg.setPointerCapture(e.pointerId);
          return;
        }

        const compEl = e.target.closest("[data-comp-id]");
        if (!compEl) {
          if (this.mode === "edit") {
            this.selectedId = null;
            this._renderCanvas();
            this._renderInspector();
          }
          return;
        }

        const cid = compEl.getAttribute("data-comp-id");
        const comp = this.getActiveView().components.find((c) => c.id === cid);
        if (!comp) return;

        // --- MODE ÉDITION : SÉLECTION + DÉPLACEMENT ---
        if (this.mode === "edit") {
          this.selectedId = comp.id;
          this.dragState = { kind: "move", comp, startX: sx, startY: sy, origX: comp.x, origY: comp.y };
          svg.setPointerCapture(e.pointerId);
          this._renderCanvas();
          this._renderInspector();
          return;
        }

        // --- MODE EXPLOITATION : SLIDER DRAG OU ACTION CLIC ---
        if (comp.type === "slider") {
          this.dragState = { kind: "slider", comp };
          svg.setPointerCapture(e.pointerId);
          this._applySliderFromPointer(comp, sx);
          return;
        }
        this._handleRuntimeClick(comp);
      });

      svg.addEventListener("pointermove", (e) => {
        const [sx, sy] = this._svgPoint(e);
        if (this.mode === "edit" && this.pipeToolActive && this.pipeDraftPoints.length > 0) {
          this.pipeCursorPt = [this._snapVal(sx), this._snapVal(sy)];
          this._renderCanvas();
          return;
        }
        if (!this.dragState) return;
        const { kind, comp } = this.dragState;
        if (kind === "move") {
          const nx = this._snapVal(this.dragState.origX + (sx - this.dragState.startX));
          const ny = this._snapVal(this.dragState.origY + (sy - this.dragState.startY));
          comp.x = Math.max(0, Math.min(CANVAS_W - 20, nx));
          comp.y = Math.max(0, Math.min(CANVAS_H - 20, ny));
          this._renderCanvas();
        } else if (kind === "resize") {
          const nw = this._snapVal(this.dragState.origW + (sx - this.dragState.startX));
          const nh = this._snapVal(this.dragState.origH + (sy - this.dragState.startY));
          comp.w = Math.max(36, Math.min(CANVAS_W - comp.x, nw));
          comp.h = Math.max(24, Math.min(CANVAS_H - comp.y, nh));
          this._renderCanvas();
        } else if (kind === "slider") {
          this._applySliderFromPointer(comp, sx);
        }
      });

      const endDrag = () => {
        if (!this.dragState) return;
        const wasEdit = this.dragState.kind === "move" || this.dragState.kind === "resize";
        this.dragState = null;
        if (wasEdit) this._renderInspector();
      };
      svg.addEventListener("pointerup", endDrag);
      svg.addEventListener("pointercancel", endDrag);
    }

    _applySliderFromPointer(comp, sx) {
      const p = comp.props || {};
      const min = Number(p.min ?? 0);
      const max = Number(p.max ?? 1000);
      const trackX = comp.x + 12;
      const trackW = Math.max(20, comp.w - 24);
      const ratio = Math.max(0, Math.min(1, (sx - trackX) / trackW));
      const val = Math.round(min + ratio * (max - min));
      if (p.valueTag) {
        const up = String(p.valueTag).toUpperCase();
        if (up === "EX" || up === "EY") {
          this.api.wsSend({ type: "set_sim_analog", channel: up, value: val });
        } else {
          this.api.wsSend({ type: "write_tag", key: p.valueTag, value: val });
        }
      }
    }

    _handleRuntimeClick(comp) {
      const p = comp.props || {};
      const action = p.action || "none";

      if (action === "faceplate") {
        this.openFaceplate(comp.id);
      } else if (action === "open_trend") {
        this.openTrendPopup();
      } else if (action === "nav_view" && p.targetViewId) {
        if (this.project.views.some((v) => v.id === p.targetViewId)) {
          this.project.activeViewId = p.targetViewId;
          this._renderViewsBar();
          this._renderCanvas();
        }
      } else if (action === "edit_sp" && p.setpointTag) {
        const cur = root.FTViewSymbols.resolveTag(this.state, p.setpointTag) ?? 0;
        const ans = prompt(`Nouvelle consigne pour ${p.setpointTag} :`, String(cur));
        if (ans === null || ans.trim() === "") return;
        const num = Number(ans);
        this.api.wsSend({ type: "write_tag", key: p.setpointTag, value: Number.isNaN(num) ? ans : num });
      } else if (action === "toggle_tag" && p.actionTag) {
        const cur = root.FTViewSymbols.isTruthyTag(root.FTViewSymbols.resolveTag(this.state, p.actionTag));
        this.api.wsSend({ type: "write_tag", key: p.actionTag, value: !cur });
      } else if (action === "set_tag" && p.actionTag) {
        this.api.wsSend({ type: "write_tag", key: p.actionTag, value: p.actionValue });
      } else if (action === "motor_cmd") {
        this.api.wsSend({ type: "set_motor", motor: Number(p.motorIndex || 1), state: Number(p.motorState ?? 0) });
      } else if (action === "toggle_sim_input") {
        const inp = String(p.targetInput || p.activeTag || "E1").toUpperCase();
        const cur = Boolean(this.state && this.state.inputs && this.state.inputs[inp]);
        this.api.wsSend({ type: "set_sim_input", input: inp, value: !cur });
      } else if (action === "estop") {
        this.api.wsSend({ type: "estop", active: !(this.state && this.state.estop) });
      } else if (action === "ack_alarms") {
        this.api.apiPost("/api/alarms/ack", { all: true });
      }
    }

    // =========================================================================
    // BARRE MULTI-VUES (STYLE RSVIEW BAS D'ÉCRAN)
    // =========================================================================
    _renderViewsBar() {
      const bar = document.getElementById("ftvViewsBar");
      if (!bar || !this.project) return;
      const isEdit = this.mode === "edit";
      const viewsHtml = this.project.views
        .map((v) => {
          const active = v.id === this.project.activeViewId;
          return `
            <button class="ftv-view-tab ${active ? "active" : ""}" data-view-id="${esc(v.id)}">
              ${esc(v.name)}
            </button>
          `;
        })
        .join("");

      const editBtns = isEdit
        ? `
          <div class="ftv-views-edit-btns">
            <button class="btn btn-xs btn-ghost" id="ftvAddView">+ Vue</button>
            <button class="btn btn-xs btn-ghost" id="ftvRenView">✎ Renommer</button>
            ${this.project.views.length > 1 ? `<button class="btn btn-xs btn-ghost" id="ftvDelView">✕</button>` : ""}
          </div>
        `
        : "";

      bar.innerHTML = `<div class="ftv-views-tabs">${viewsHtml}</div>${editBtns}`;

      bar.querySelectorAll("[data-view-id]").forEach((btn) => {
        btn.onclick = () => {
          this.project.activeViewId = btn.dataset.viewId;
          this.selectedId = null;
          this._renderViewsBar();
          this._renderCanvas();
          this._renderInspector();
        };
      });

      const btnAdd = document.getElementById("ftvAddView");
      if (btnAdd) {
        btnAdd.onclick = () => {
          const name = prompt("Nom de la nouvelle vue :", `Vue ${this.project.views.length + 1}`);
          if (!name) return;
          const v = { id: uid("v"), name: name.trim(), components: [] };
          this.project.views.push(v);
          this.project.activeViewId = v.id;
          this.selectedId = null;
          this._renderViewsBar();
          this._renderCanvas();
          this._renderInspector();
        };
      }
      const btnRen = document.getElementById("ftvRenView");
      if (btnRen) {
        btnRen.onclick = () => {
          const cur = this.getActiveView();
          if (!cur) return;
          const name = prompt("Nouveau nom de la vue :", cur.name);
          if (!name) return;
          cur.name = name.trim();
          this._renderViewsBar();
        };
      }
      const btnDel = document.getElementById("ftvDelView");
      if (btnDel) {
        btnDel.onclick = () => {
          if (this.project.views.length <= 1) return;
          const cur = this.getActiveView();
          if (!confirm(`Supprimer la vue "${cur.name}" ?`)) return;
          this.project.views = this.project.views.filter((v) => v.id !== cur.id);
          this.project.activeViewId = this.project.views[0].id;
          this.selectedId = null;
          this._renderViewsBar();
          this._renderCanvas();
          this._renderInspector();
        };
      }
    }

    // =========================================================================
    // INSPECTEUR DE PROPRIÉTÉS & LIAISONS DE TAGS (DROITE)
    // =========================================================================
    _refreshTagDatalist() {
      const dl = document.getElementById("ftvTagList");
      if (!dl) return;
      const tags = root.FTViewSymbols.listAvailableTags(this.state);
      if (dl.childElementCount === tags.length) return;
      dl.innerHTML = tags.map((t) => `<option value="${esc(t)}"></option>`).join("");
    }

    _renderInspector() {
      const box = document.getElementById("ftvInspector");
      if (!box) return;
      const comp = this.getSelectedComp();
      if (!comp) {
        box.innerHTML = `
          <div class="ftv-insp-empty">
            <div class="ftv-insp-title">Inspecteur FT-View</div>
            <p class="muted small">Sélectionnez un composant sur le synoptique pour modifier ses propriétés, ses liaisons de tags et ses actions au clic.</p>
            <p class="muted small">Astuces :<br>• Glissez un symbole depuis la palette<br>• <b>Ctrl+D</b> pour dupliquer<br>• <b>Suppr</b> pour effacer<br>• <b>Flèches</b> pour ajuster</p>
          </div>
        `;
        return;
      }

      const cat = root.FTViewSymbols.getCatalogEntry(comp.type);
      const p = comp.props || {};
      const viewOpts = this.project.views
        .map((v) => `<option value="${esc(v.id)}" ${p.targetViewId === v.id ? "selected" : ""}>${esc(v.name)}</option>`)
        .join("");

      box.innerHTML = `
        <div class="ftv-insp-head">
          <strong>${cat ? cat.icon + " " + esc(cat.label) : esc(comp.type)}</strong>
          <div class="row">
            <button class="btn btn-xs btn-ghost" id="ftvZUp" title="Premier plan">▲</button>
            <button class="btn btn-xs btn-ghost" id="ftvZDn" title="Arrière-plan">▼</button>
            <button class="btn btn-xs btn-ghost" id="ftvDup" title="Dupliquer (Ctrl+D)">⧉</button>
            <button class="btn btn-xs btn-danger" id="ftvDel" title="Supprimer (Suppr)">✕</button>
          </div>
        </div>

        <div class="ftv-insp-section">
          <div class="ftv-insp-sub">Géométrie</div>
          <div class="ftv-grid-4">
            <label>X<input type="number" class="input input-sm" data-geo="x" value="${Math.round(comp.x)}"></label>
            <label>Y<input type="number" class="input input-sm" data-geo="y" value="${Math.round(comp.y)}"></label>
            <label>L<input type="number" class="input input-sm" data-geo="w" value="${Math.round(comp.w)}"></label>
            <label>H<input type="number" class="input input-sm" data-geo="h" value="${Math.round(comp.h)}"></label>
          </div>
          <label class="ftv-field">Rotation (°)
            <input type="number" step="90" class="input input-sm" data-geo="rotation" value="${Number(comp.rotation || 0)}">
          </label>
        </div>

        <div class="ftv-insp-section">
          <div class="ftv-insp-sub">Affichage</div>
          <label class="ftv-field">Libellé
            <input type="text" class="input input-sm" data-prop="label" value="${esc(p.label ?? "")}">
          </label>
          <div class="ftv-grid-2">
            <label class="ftv-field">Unité
              <input type="text" class="input input-sm" data-prop="unit" value="${esc(p.unit ?? "")}" placeholder="%, °C...">
            </label>
            <label class="ftv-field">Couleur fluide/ON
              <input type="text" class="input input-sm mono" data-prop="${comp.type === "lamp" || comp.type === "button" ? "colorOn" : "fluidColor"}" value="${esc(comp.type === "lamp" || comp.type === "button" ? (p.colorOn ?? "") : (p.fluidColor ?? ""))}" placeholder="#38bdf8">
            </label>
          </div>
          ${["tank", "hopper", "bargraph", "gauge", "slider", "sparkline"].includes(comp.type) ? `
            <div class="ftv-grid-2">
              <label class="ftv-field">Min<input type="number" class="input input-sm" data-prop="min" data-num="1" value="${p.min ?? 0}"></label>
              <label class="ftv-field">Max<input type="number" class="input input-sm" data-prop="max" data-num="1" value="${p.max ?? 1000}"></label>
            </div>
            <div class="ftv-grid-2">
              <label class="ftv-field">Alarme HI<input type="number" class="input input-sm" data-prop="hiAlarm" data-num="1" value="${p.hiAlarm ?? ""}"></label>
              <label class="ftv-field">Alarme LO<input type="number" class="input input-sm" data-prop="loAlarm" data-num="1" value="${p.loAlarm ?? ""}"></label>
            </div>
          ` : ""}
          ${comp.type === "pipe" ? `
            <label class="ftv-field">Épaisseur tuyau (px)
              <input type="number" min="4" max="24" class="input input-sm" data-prop="thickness" data-num="1" value="${p.thickness ?? 10}">
            </label>
          ` : ""}
          ${comp.type === "lamp" ? `
            <label class="ftv-field">Style voyant
              <select class="input input-sm" data-prop="style">
                <option value="banner" ${p.style !== "round" ? "selected" : ""}>Bandeau Alarme</option>
                <option value="round" ${p.style === "round" ? "selected" : ""}>Voyant Rond</option>
              </select>
            </label>
          ` : ""}
        </div>

        <div class="ftv-insp-section">
          <div class="ftv-insp-sub">Liaisons Temps Réel (Tags Bus SCADA)</div>
          <label class="ftv-field">Tag Valeur / Niveau (PV)
            <input type="text" list="ftvTagList" class="input input-sm mono" data-prop="valueTag" value="${esc(p.valueTag ?? "")}" placeholder="ex: EX, SIM.elevator_pos, TW.Cafe">
          </label>
          <label class="ftv-field">Tag Consigne (SP)
            <input type="text" list="ftvTagList" class="input input-sm mono" data-prop="setpointTag" value="${esc(p.setpointTag ?? "")}" placeholder="ex: PLC_PRG.nConsigne">
          </label>
          <label class="ftv-field">Tag État / Marche / Flux
            <input type="text" list="ftvTagList" class="input input-sm mono" data-prop="activeTag" value="${esc(p.activeTag ?? "")}" placeholder="ex: M1, E1, PLC_PRG.bAuto">
          </label>
          <label class="ftv-field">Tag Alarme (optionnel)
            <input type="text" list="ftvTagList" class="input input-sm mono" data-prop="alarmTag" value="${esc(p.alarmTag ?? "")}" placeholder="ex: PLC_PRG.bAlarme">
          </label>
        </div>

        <div class="ftv-insp-section">
          <div class="ftv-insp-sub">Interaction Opérateur (Mode Exploitation)</div>
          <label class="ftv-field">Action au clic
            <select class="input input-sm" data-prop="action">
              <option value="none" ${(p.action || "none") === "none" ? "selected" : ""}>Aucune</option>
              <option value="faceplate" ${p.action === "faceplate" ? "selected" : ""}>Ouvrir Faceplate Équipement</option>
              <option value="edit_sp" ${p.action === "edit_sp" ? "selected" : ""}>Éditer Consigne (SP)</option>
              <option value="toggle_tag" ${p.action === "toggle_tag" ? "selected" : ""}>Basculer un Tag (Toggle)</option>
              <option value="set_tag" ${p.action === "set_tag" ? "selected" : ""}>Écrire un Tag (Set)</option>
              <option value="motor_cmd" ${p.action === "motor_cmd" ? "selected" : ""}>Commander Moteur M1..M4</option>
              <option value="toggle_sim_input" ${p.action === "toggle_sim_input" ? "selected" : ""}>Basculer Entrée Simu (E1..E8)</option>
              <option value="nav_view" ${p.action === "nav_view" ? "selected" : ""}>Naviguer vers une Vue</option>
              <option value="open_trend" ${p.action === "open_trend" ? "selected" : ""}>Ouvrir Popup Historical Trend</option>
              <option value="ack_alarms" ${p.action === "ack_alarms" ? "selected" : ""}>Acquitter toutes les Alarmes</option>
              <option value="estop" ${p.action === "estop" ? "selected" : ""}>Arrêt d'Urgence (E-Stop)</option>
            </select>
          </label>
          ${["faceplate", "motor_cmd"].includes(p.action) ? `
            <div class="ftv-grid-2">
              <label class="ftv-field">Moteur (1..4)<input type="number" min="1" max="4" class="input input-sm" data-prop="motorIndex" data-num="1" value="${p.motorIndex ?? 1}"></label>
              ${p.action === "motor_cmd" ? `
                <label class="ftv-field">État (0..3)
                  <select class="input input-sm" data-prop="motorState" data-num="1">
                    <option value="0" ${Number(p.motorState) === 0 ? "selected" : ""}>0 — Arrêt</option>
                    <option value="1" ${Number(p.motorState) === 1 ? "selected" : ""}>1 — Gauche</option>
                    <option value="2" ${Number(p.motorState) === 2 ? "selected" : ""}>2 — Droite</option>
                    <option value="3" ${Number(p.motorState) === 3 ? "selected" : ""}>3 — Frein</option>
                  </select>
                </label>` : ""}
            </div>
          ` : ""}
          ${["toggle_tag", "set_tag"].includes(p.action) ? `
            <label class="ftv-field">Tag cible
              <input type="text" list="ftvTagList" class="input input-sm mono" data-prop="actionTag" value="${esc(p.actionTag ?? "")}">
            </label>
            ${p.action === "set_tag" ? `
              <label class="ftv-field">Valeur à écrire
                <input type="text" class="input input-sm mono" data-prop="actionValue" value="${esc(p.actionValue ?? "")}">
              </label>` : ""}
          ` : ""}
          ${p.action === "nav_view" ? `
            <label class="ftv-field">Vue destination
              <select class="input input-sm" data-prop="targetViewId">${viewOpts}</select>
            </label>
          ` : ""}
          ${p.action === "toggle_sim_input" ? `
            <label class="ftv-field">Entrée (E1..E8)
              <input type="text" class="input input-sm mono" data-prop="targetInput" value="${esc(p.targetInput ?? "E1")}">
            </label>
          ` : ""}
        </div>
      `;

      // Liaison des inputs de l'inspecteur
      box.querySelectorAll("[data-geo]").forEach((inp) => {
        inp.oninput = () => {
          comp[inp.dataset.geo] = Number(inp.value || 0);
          this._renderCanvas();
        };
      });
      box.querySelectorAll("[data-prop]").forEach((inp) => {
        const update = () => {
          const k = inp.dataset.prop;
          let val = inp.value;
          if (inp.dataset.num === "1") {
            val = val === "" ? "" : Number(val);
          }
          comp.props[k] = val;
          this._renderCanvas();
          if (k === "action") this._renderInspector();
        };
        inp.oninput = update;
        inp.onchange = update;
      });

      document.getElementById("ftvDel").onclick = () => this._deleteSelected();
      document.getElementById("ftvDup").onclick = () => this._duplicateSelected();
      document.getElementById("ftvZUp").onclick = () => this._reorderSelected(1);
      document.getElementById("ftvZDn").onclick = () => this._reorderSelected(-1);
    }

    _deleteSelected() {
      const view = this.getActiveView();
      if (!view || !this.selectedId) return;
      view.components = view.components.filter((c) => c.id !== this.selectedId);
      this.selectedId = null;
      this._renderCanvas();
      this._renderInspector();
    }

    _duplicateSelected() {
      const view = this.getActiveView();
      const comp = this.getSelectedComp();
      if (!view || !comp) return;
      const copy = JSON.parse(JSON.stringify(comp));
      copy.id = uid(comp.type.slice(0, 3));
      copy.x = Math.min(CANVAS_W - 40, copy.x + this.gridSize);
      copy.y = Math.min(CANVAS_H - 40, copy.y + this.gridSize);
      view.components.push(copy);
      this.selectedId = copy.id;
      this._renderCanvas();
      this._renderInspector();
    }

    _reorderSelected(delta) {
      const view = this.getActiveView();
      if (!view || !this.selectedId) return;
      const idx = view.components.findIndex((c) => c.id === this.selectedId);
      if (idx < 0) return;
      const [item] = view.components.splice(idx, 1);
      if (delta > 0) view.components.push(item);
      else view.components.unshift(item);
      this._renderCanvas();
    }

    _bindGlobalKeys() {
      document.addEventListener("keydown", (e) => {
        const tab = document.getElementById("tab-synoptic");
        if (!tab || !tab.classList.contains("active")) return;
        const tag = (document.activeElement && document.activeElement.tagName) || "";
        if (["INPUT", "TEXTAREA", "SELECT"].includes(tag)) return;

        if (e.key === "Escape") {
          if (this.pipeToolActive) {
            this._commitPipeDraft();
          } else if (this.isFullscreen) {
            this.isFullscreen = false;
            document.getElementById("ftvRoot").classList.remove("ftv-fullscreen");
            document.getElementById("ftvBtnFull").textContent = "⛶";
          } else {
            this.selectedId = null;
            this._renderCanvas();
            this._renderInspector();
          }
        } else if (e.key === "Enter" && this.pipeToolActive) {
          this._commitPipeDraft();
        } else if (this.mode === "edit" && this.selectedId) {
          if (e.key === "Delete" || e.key === "Backspace") {
            e.preventDefault();
            this._deleteSelected();
          } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d") {
            e.preventDefault();
            this._duplicateSelected();
          } else if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) {
            e.preventDefault();
            const comp = this.getSelectedComp();
            if (!comp) return;
            const step = e.shiftKey ? 2 : this.gridSize;
            if (e.key === "ArrowLeft") comp.x = Math.max(0, comp.x - step);
            if (e.key === "ArrowRight") comp.x = Math.min(CANVAS_W - 20, comp.x + step);
            if (e.key === "ArrowUp") comp.y = Math.max(0, comp.y - step);
            if (e.key === "ArrowDown") comp.y = Math.min(CANVAS_H - 20, comp.y + step);
            this._renderCanvas();
            this._renderInspector();
          }
        }
      });
    }

    // =========================================================================
    // POPUPS FLOTTANTS DÉPLAÇABLES (HISTORICAL TREND + FACEPLATE)
    // =========================================================================
    _makeDraggable(popupEl, handleEl) {
      let drag = null;
      handleEl.addEventListener("pointerdown", (e) => {
        if (e.target.closest("button")) return;
        drag = {
          sx: e.clientX,
          sy: e.clientY,
          ol: popupEl.offsetLeft,
          ot: popupEl.offsetTop,
        };
        handleEl.setPointerCapture(e.pointerId);
      });
      handleEl.addEventListener("pointermove", (e) => {
        if (!drag) return;
        popupEl.style.left = `${Math.max(8, drag.ol + e.clientX - drag.sx)}px`;
        popupEl.style.top = `${Math.max(8, drag.ot + e.clientY - drag.sy)}px`;
      });
      handleEl.addEventListener("pointerup", () => { drag = null; });
    }

    _wirePopups() {
      const trPop = document.getElementById("ftvTrendPopup");
      const fpPop = document.getElementById("ftvFaceplatePopup");
      this._makeDraggable(trPop, document.getElementById("ftvTrendHead"));
      this._makeDraggable(fpPop, document.getElementById("ftvFpHead"));

      document.getElementById("ftvTrendClose").onclick = () => {
        this.trendOpen = false;
        trPop.classList.add("hidden");
      };
      document.getElementById("ftvFpClose").onclick = () => {
        this.faceplateCompId = null;
        fpPop.classList.add("hidden");
      };

      document.getElementById("ftvTrEx").onchange = (e) => { this.trendChannels.ex = e.target.checked; this._drawTrendPopup(); };
      document.getElementById("ftvTrEy").onchange = (e) => { this.trendChannels.ey = e.target.checked; this._drawTrendPopup(); };
      document.getElementById("ftvTrSp").onchange = (e) => { this.trendChannels.sp = e.target.checked; this._drawTrendPopup(); };
      document.getElementById("ftvTrWin").onchange = (e) => {
        this.trendWindowSec = Number(e.target.value || 120);
        this._fetchTrendHistory();
      };
      document.getElementById("ftvTrPause").onclick = () => {
        this.trendPaused = !this.trendPaused;
        document.getElementById("ftvTrPause").textContent = this.trendPaused ? "▶" : "⏸";
      };
      document.getElementById("ftvTrZoom").onclick = () => {
        this.trendZoomY = this.trendZoomY === 1 ? 2 : (this.trendZoomY === 2 ? 4 : 1);
        document.getElementById("ftvTrZoom").textContent = `Y: ×${this.trendZoomY}`;
        this._drawTrendPopup();
      };
    }

    async openTrendPopup() {
      this.trendOpen = true;
      document.getElementById("ftvTrendPopup").classList.remove("hidden");
      await this._fetchTrendHistory();
      this._drawTrendPopup();
    }

    async _fetchTrendHistory() {
      this._lastTrendFetch = performance.now();
      try {
        const res = await this.api.apiGet(`/api/history?seconds=${this.trendWindowSec}&max_points=360`);
        const sp = Number(root.FTViewSymbols.resolveTag(this.state, "PLC_PRG.nConsigne") ?? 600);
        this.trendSamples = ((res && res.samples) || []).map((r) => ({
          ts: r.ts,
          ex: r.ex,
          ey: r.ey,
          sp,
        }));
      } catch (_) {}
    }

    _drawTrendPopup() {
      const cvs = document.getElementById("ftvTrendCanvas");
      if (!cvs) return;
      const ctx = cvs.getContext("2d");
      const W = cvs.width;
      const H = cvs.height;
      const isRetro = this.project.theme === "rsview98";

      ctx.clearRect(0, 0, W, H);
      ctx.fillStyle = isRetro ? "#22d3ee" : "#0b1120";
      ctx.fillRect(0, 0, W, H);

      const padL = 36, padR = 10, padT = 10, padB = 20;
      const pw = W - padL - padR;
      const ph = H - padT - padB;
      const yMax = Math.round(1000 / this.trendZoomY);

      // Grille
      ctx.strokeStyle = isRetro ? "rgba(0,0,0,0.22)" : "rgba(148,163,184,0.18)";
      ctx.lineWidth = 1;
      ctx.font = "10px Consolas, monospace";
      ctx.fillStyle = isRetro ? "#000000" : "#94a3b8";
      for (let i = 0; i <= 4; i++) {
        const y = padT + (ph * i) / 4;
        ctx.beginPath();
        ctx.moveTo(padL, y);
        ctx.lineTo(W - padR, y);
        ctx.stroke();
        ctx.fillText(String(Math.round(yMax * (1 - i / 4))), 4, y + 3);
      }

      if (this.trendSamples.length < 2) {
        ctx.fillStyle = isRetro ? "#000" : "#94a3b8";
        ctx.fillText("Collecte historique en cours...", padL + 20, padT + ph / 2);
        return;
      }

      const tMin = this.trendSamples[0].ts;
      const tMax = Math.max(tMin + 1, this.trendSamples[this.trendSamples.length - 1].ts);
      const mapX = (ts) => padL + ((ts - tMin) / (tMax - tMin)) * pw;
      const mapY = (v) => padT + ph * (1 - Math.max(0, Math.min(1, v / yMax)));

      const drawSeries = (key, color, dash = []) => {
        ctx.save();
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.setLineDash(dash);
        ctx.beginPath();
        this.trendSamples.forEach((pt, idx) => {
          const x = mapX(pt.ts);
          const y = mapY(pt[key]);
          if (idx === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();
        ctx.restore();
      };

      if (this.trendChannels.sp) drawSeries("sp", isRetro ? "#b91c1c" : "#f59e0b", [5, 4]);
      if (this.trendChannels.ey) drawSeries("ey", isRetro ? "#15803d" : "#10b981");
      if (this.trendChannels.ex) drawSeries("ex", isRetro ? "#1d4ed8" : "#38bdf8");

      const last = this.trendSamples[this.trendSamples.length - 1];
      document.getElementById("ftvTrReadout").textContent =
        `EX: ${Math.round(last.ex)}  |  EY: ${Math.round(last.ey)}  |  SP: ${Math.round(last.sp)}  |  Pts: ${this.trendSamples.length}`;
    }

    openFaceplate(compId) {
      this.faceplateCompId = compId;
      document.getElementById("ftvFaceplatePopup").classList.remove("hidden");
      this._renderFaceplateContent();
    }

    _renderFaceplateContent() {
      const view = this.getActiveView();
      const comp = view && view.components.find((c) => c.id === this.faceplateCompId);
      if (!comp) return;
      const p = comp.props || {};
      const mIdx = Number(p.motorIndex || 1);
      const curState = this.state && this.state.motors ? Number(this.state.motors[mIdx - 1] ?? 0) : 0;
      const labels = ["ARRÊT", "GAUCHE ↺", "DROITE ↻", "FREIN"];
      const forcedVal = this.state && this.state.forces && this.state.forces.motors ? this.state.forces.motors[mIdx - 1] : null;

      document.getElementById("ftvFpTitle").textContent = `⚙️ ${p.label || comp.type} (M${mIdx})`;
      const body = document.getElementById("ftvFpBody");
      body.innerHTML = `
        <div class="ftv-fp-status">
          <span>Sortie <b>M${mIdx}</b></span>
          <span class="mono" style="font-weight:700; color:${curState === 1 || curState === 2 ? "var(--ok)" : "var(--text-muted)"}">${labels[curState]}</span>
        </div>
        ${forcedVal !== null ? `<div class="small" style="color:var(--force); margin-bottom:6px;">⚡ Forçage maintenance actif (${labels[forcedVal]})</div>` : ""}
        <div class="ftv-fp-btns">
          <button class="btn btn-sm ${curState === 1 ? "btn-primary" : "btn-ghost"}" data-fp-m="1">◀ Gauche</button>
          <button class="btn btn-sm ${curState === 0 ? "btn-primary" : "btn-ghost"}" data-fp-m="0">■ Arrêt</button>
          <button class="btn btn-sm ${curState === 2 ? "btn-primary" : "btn-ghost"}" data-fp-m="2">▶ Droite</button>
          <button class="btn btn-sm ${curState === 3 ? "btn-warn" : "btn-ghost"}" data-fp-m="3">⏸ Frein</button>
        </div>
        <div class="ftv-fp-force">
          <span class="muted small">Maintenance / Forçage :</span>
          <div class="row" style="margin-top:4px;">
            <button class="btn btn-xs btn-ghost" id="ftvFpForceOn">⚡ Forcer Droite</button>
            <button class="btn btn-xs btn-ghost" id="ftvFpForceClr">Libérer</button>
          </div>
        </div>
      `;

      body.querySelectorAll("[data-fp-m]").forEach((b) => {
        b.onclick = () => this.api.wsSend({ type: "set_motor", motor: mIdx, state: Number(b.dataset.fpM) });
      });
      document.getElementById("ftvFpForceOn").onclick = () =>
        this.api.apiPost("/api/force", { kind: "motor", target: `M${mIdx}`, value: 2 });
      document.getElementById("ftvFpForceClr").onclick = () =>
        this.api.apiPost("/api/force", { kind: "motor", target: `M${mIdx}`, value: null });
    }

    _updateKioskAlarmStrip(s) {
      const strip = document.getElementById("ftvAlarmStrip");
      const txt = document.getElementById("ftvAlarmStripTxt");
      const btnAck = document.getElementById("ftvBtnStripAck");
      if (!strip || !txt) return;
      const active = (s && s.alarms_active) || [];
      if (!active.length) {
        strip.className = "ftv-alarm-strip normal";
        txt.textContent = "Système nominal — Aucune alarme active";
        btnAck.classList.add("hidden");
      } else {
        const top = active[0];
        strip.className = `ftv-alarm-strip crit`;
        txt.textContent = `[${top.severity}] ${top.name} — ${top.message} (${active.length} active${active.length > 1 ? "s" : ""})`;
        btnAck.classList.remove("hidden");
      }
    }
  }

  root.FTViewApp = new FTViewController();
})(window);
