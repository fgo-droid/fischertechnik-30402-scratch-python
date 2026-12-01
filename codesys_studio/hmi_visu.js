/**
 * CODESYS Educatif — Mini-HMI "PLC_Visu" (style rétro CODESYS v2.3)
 * Widgets : gauge, bargraph, alarm, lamp, switch, button, slider, value
 * Supporte le mode Exploitation (temps réel) et le mode Édition (glisser-déposer + liaison variable)
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.HMIVisu = factory();
  }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const WIDGET_CATALOG = [
    { type: "gauge", label: "Cadran (Gauge)", defaultW: 150, defaultH: 108, defaults: { label: "LEVEL", varPath: "IO.EX", min: 0, max: 1000, alarmAbove: 750 } },
    { type: "bargraph", label: "Bargraphe vertical", defaultW: 54, defaultH: 120, defaults: { label: "NIV", varPath: "IO.EX", min: 0, max: 1000, alarmAbove: 750 } },
    { type: "alarm", label: "Bandeau ALARME", defaultW: 100, defaultH: 40, defaults: { label: "ALARM", varPath: "PLC_PRG.bAlarme", colorOn: "#dc2626" } },
    { type: "lamp", label: "Voyant rond", defaultW: 64, defaultH: 72, defaults: { label: "STATE", varPath: "PLC_PRG.bMarche", colorOn: "#22c55e" } },
    { type: "switch", label: "Interrupteur bascule", defaultW: 54, defaultH: 94, defaults: { label: "SW1", varPath: "PLC_PRG.bAuto" } },
    { type: "button", label: "Bouton poussoir", defaultW: 72, defaultH: 32, defaults: { label: "OK", varPath: "PLC_PRG.bAcquit", mode: "momentary" } },
    { type: "slider", label: "Curseur vertical", defaultW: 40, defaultH: 126, defaults: { label: "CONS", varPath: "PLC_PRG.nConsigne", min: 0, max: 1000 } },
    { type: "value", label: "Afficheur valeur", defaultW: 96, defaultH: 42, defaults: { label: "VAL", varPath: "PLC_PRG.nCompteur", unit: "" } }
  ];

  function escHtml(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function clamp(v, mn, mx) {
    return Math.min(mx, Math.max(mn, v));
  }

  function renderGaugeSVG(w, val) {
    const min = Number(w.min ?? 0);
    const max = Number(w.max ?? 1000);
    const alarmAbove = Number(w.alarmAbove ?? (min + (max - min) * 0.75));
    const span = max - min || 1;
    const ratio = clamp((Number(val || 0) - min) / span, 0, 1);
    const alarmRatio = clamp((alarmAbove - min) / span, 0, 1);

    // Arc demi-cercle de -180° (gauche) à 0° (droite)
    const cx = 75, cy = 74, r = 42;
    const polar = (t, rad) => {
      const ang = Math.PI * (1 - t); // t=0 -> PI (gauche), t=1 -> 0 (droite)
      return [cx + Math.cos(ang) * rad, cy - Math.sin(ang) * rad];
    };
    const [gx0, gy0] = polar(0, r);
    const [gxa, gya] = polar(alarmRatio, r);
    const [rx1, ry1] = polar(1, r);
    const [nx, ny] = polar(ratio, r - 6);

    const mid = Math.round(min + span / 2);
    const q1 = Math.round(min + span * 0.25);
    const q3 = Math.round(min + span * 0.75);

    return `
      <svg viewBox="0 0 150 105" class="hmi-gauge-svg">
        <path d="M ${gx0.toFixed(1)} ${gy0.toFixed(1)} A ${r} ${r} 0 0 1 ${gxa.toFixed(1)} ${gya.toFixed(1)}"
              fill="none" stroke="#4ea72e" stroke-width="13" />
        <path d="M ${gxa.toFixed(1)} ${gya.toFixed(1)} A ${r} ${r} 0 0 1 ${rx1.toFixed(1)} ${ry1.toFixed(1)}"
              fill="none" stroke="#d92626" stroke-width="13" />
        <text x="15" y="79" font-size="8" fill="#222" text-anchor="middle">${min}</text>
        <text x="31" y="34" font-size="8" fill="#222" text-anchor="middle">${q1}</text>
        <text x="75" y="18" font-size="8" fill="#222" text-anchor="middle">${mid}</text>
        <text x="119" y="34" font-size="8" fill="#222" text-anchor="middle">${q3}</text>
        <text x="137" y="79" font-size="8" fill="#222" text-anchor="middle">${max}</text>
        <line x1="${cx}" y1="${cy}" x2="${nx.toFixed(1)}" y2="${ny.toFixed(1)}"
              stroke="#c81e1e" stroke-width="3.2" stroke-linecap="round" />
        <circle cx="${cx}" cy="${cy}" r="4" fill="#444" stroke="#111" stroke-width="1" />
        <rect x="42" y="83" width="66" height="17" rx="3" fill="#ffffff" stroke="#555" stroke-width="1" />
        <text x="75" y="95" font-size="9.5" font-weight="bold" fill="#111" text-anchor="middle">${escHtml(w.label || "LEVEL")}</text>
      </svg>
    `;
  }

  function renderBargraphHTML(w, val) {
    const min = Number(w.min ?? 0);
    const max = Number(w.max ?? 1000);
    const alarmAbove = Number(w.alarmAbove ?? (min + (max - min) * 0.75));
    const span = max - min || 1;
    const pct = clamp(((Number(val || 0) - min) / span) * 100, 0, 100);
    const alarmPct = clamp(((alarmAbove - min) / span) * 100, 0, 100);
    const greenH = Math.min(pct, alarmPct);
    const redH = Math.max(0, pct - alarmPct);

    return `
      <div class="hmi-bargraph-wrap">
        <div class="hmi-bargraph-tube">
          <div class="hmi-bargraph-green" style="height:${greenH.toFixed(1)}%"></div>
          <div class="hmi-bargraph-red" style="bottom:${alarmPct.toFixed(1)}%; height:${redH.toFixed(1)}%"></div>
          <div class="hmi-bargraph-mark" style="bottom:${alarmPct.toFixed(1)}%"></div>
        </div>
        <div class="hmi-bargraph-ticks">
          <span>${max}</span>
          <span>${Math.round(min + span * 0.5)}</span>
          <span>${min}</span>
        </div>
      </div>
      <div class="hmi-tiny-label">${escHtml(w.label || "")}</div>
    `;
  }

  class MiniHMIController {
    constructor(options) {
      this.canvasEl = options.canvasEl;
      this.propsEl = options.propsEl;
      this.getVar = options.getVar;
      this.setVar = options.setVar;
      this.listVars = options.listVars;
      this.onChange = options.onChange || (() => {});

      this.widgets = [];
      this.editMode = false;
      this.selectedId = null;
      this.dragState = null;

      this._onPointerMove = this._onPointerMove.bind(this);
      this._onPointerUp = this._onPointerUp.bind(this);
      window.addEventListener("pointermove", this._onPointerMove);
      window.addEventListener("pointerup", this._onPointerUp);
    }

    setWidgets(widgets) {
      this.widgets = (widgets || []).map((w, idx) => ({
        id: w.id || `w_${Date.now()}_${idx}`,
        ...w
      }));
      this.selectedId = null;
      this.renderStructure();
      this.renderPropsPanel();
    }

    getWidgets() {
      return this.widgets;
    }

    setEditMode(flag) {
      this.editMode = Boolean(flag);
      this.canvasEl.classList.toggle("hmi-edit-mode", this.editMode);
      if (!this.editMode) this.selectedId = null;
      this.renderStructure();
      this.renderPropsPanel();
    }

    addWidget(type) {
      const def = WIDGET_CATALOG.find((c) => c.type === type);
      if (!def) return;
      const offset = (this.widgets.length % 5) * 18;
      // Choisit automatiquement une variable existante du projet si la valeur par défaut n'existe pas
      let chosenVar = def.defaults.varPath;
      if (this.getVar(chosenVar) === undefined && this.listVars) {
        const allVars = this.listVars();
        const isBoolWidget = ["switch", "button", "lamp", "alarm"].includes(type);
        const preferred = allVars.find((p) => {
          const v = this.getVar(p);
          if (isBoolWidget) return typeof v === "boolean" && !p.startsWith("IO.");
          return typeof v === "number" && !p.startsWith("IO.M");
        }) || allVars.find((p) => {
          const v = this.getVar(p);
          return isBoolWidget ? typeof v === "boolean" : typeof v === "number";
        });
        if (preferred) chosenVar = preferred;
      }
      const w = {
        id: `w_${Date.now()}_${Math.floor(Math.random() * 999)}`,
        type: def.type,
        x: 16 + offset,
        y: 16 + offset,
        w: def.defaultW,
        h: def.defaultH,
        ...def.defaults,
        varPath: chosenVar
      };
      this.widgets.push(w);
      this.selectedId = w.id;
      this.renderStructure();
      this.renderPropsPanel();
      this.onChange(this.widgets);
    }

    deleteSelected() {
      if (!this.selectedId) return;
      this.widgets = this.widgets.filter((w) => w.id !== this.selectedId);
      this.selectedId = null;
      this.renderStructure();
      this.renderPropsPanel();
      this.onChange(this.widgets);
    }

    renderStructure() {
      this.canvasEl.innerHTML = "";
      if (this.widgets.length === 0) {
        this.canvasEl.innerHTML = `<div style="position:absolute; inset:0; display:flex; align-items:center; justify-content:center; text-align:center; padding:18px; color:#64748b; font-size:11.5px; pointer-events:none;">
          Panneau PLC_Visu vide.<br>Cliquez sur <b>🛠️ Éditer HMI</b> ci-dessus pour ajouter des cadrans, voyants, interrupteurs ou boutons !
        </div>`;
        return;
      }
      for (const w of this.widgets) {
        const el = document.createElement("div");
        el.className = `hmi-widget hmi-type-${w.type}` + (this.editMode && this.selectedId === w.id ? " selected" : "");
        el.dataset.wid = w.id;
        el.style.left = `${w.x}px`;
        el.style.top = `${w.y}px`;
        el.style.width = `${w.w}px`;
        el.style.height = `${w.h}px`;
        el.title = this.editMode ? `${w.label || w.type} → ${w.varPath}` : `${w.label || ""} (${w.varPath})`;

        if (this.editMode) {
          el.addEventListener("pointerdown", (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            this.selectedId = w.id;
            const rect = this.canvasEl.getBoundingClientRect();
            this.dragState = {
              widget: w,
              el,
              startX: ev.clientX,
              startY: ev.clientY,
              origX: w.x,
              origY: w.y,
              maxW: rect.width - w.w,
              maxH: rect.height - w.h
            };
            this.canvasEl.querySelectorAll(".hmi-widget").forEach((n) => n.classList.toggle("selected", n.dataset.wid === w.id));
            this.renderPropsPanel();
          });
        } else {
          this._bindRuntimeInteractions(el, w);
        }

        this.canvasEl.appendChild(el);
      }
      this.updateLiveValues();
    }

    _bindRuntimeInteractions(el, w) {
      if (w.type === "switch") {
        el.addEventListener("click", () => {
          const cur = Boolean(this.getVar(w.varPath));
          this.setVar(w.varPath, !cur);
          this.updateLiveValues();
        });
      } else if (w.type === "button") {
        if (w.mode === "toggle") {
          el.addEventListener("click", () => {
            this.setVar(w.varPath, !Boolean(this.getVar(w.varPath)));
            this.updateLiveValues();
          });
        } else {
          el.addEventListener("pointerdown", (ev) => {
            ev.preventDefault();
            this.setVar(w.varPath, true);
            el.classList.add("pressed");
            this.updateLiveValues();
          });
          const release = () => {
            if (el.classList.contains("pressed")) {
              el.classList.remove("pressed");
              this.setVar(w.varPath, false);
              this.updateLiveValues();
            }
          };
          el.addEventListener("pointerup", release);
          el.addEventListener("pointerleave", release);
        }
      } else if (w.type === "slider") {
        // Les boutons ▲/▼ et la barre sont gérés après rendu interne
        el.addEventListener("click", (ev) => {
          const btn = ev.target.closest("[data-step]");
          if (!btn) return;
          const min = Number(w.min ?? 0);
          const max = Number(w.max ?? 1000);
          const step = Math.max(1, Math.round((max - min) / 20));
          const cur = Number(this.getVar(w.varPath) || 0);
          const dir = Number(btn.dataset.step);
          this.setVar(w.varPath, clamp(cur + dir * step, min, max));
          this.updateLiveValues();
        });
        el.addEventListener("input", (ev) => {
          if (ev.target.tagName === "INPUT") {
            this.setVar(w.varPath, Number(ev.target.value));
            this.updateLiveValues();
          }
        });
      }
    }

    _onPointerMove(ev) {
      if (!this.dragState) return;
      const dx = ev.clientX - this.dragState.startX;
      const dy = ev.clientY - this.dragState.startY;
      // Aimantation grille 4px
      const nx = Math.round(clamp(this.dragState.origX + dx, 2, Math.max(2, this.dragState.maxW)) / 4) * 4;
      const ny = Math.round(clamp(this.dragState.origY + dy, 2, Math.max(2, this.dragState.maxH)) / 4) * 4;
      this.dragState.widget.x = nx;
      this.dragState.widget.y = ny;
      this.dragState.el.style.left = `${nx}px`;
      this.dragState.el.style.top = `${ny}px`;
    }

    _onPointerUp() {
      if (this.dragState) {
        this.dragState = null;
        this.onChange(this.widgets);
      }
    }

    updateLiveValues() {
      for (const w of this.widgets) {
        const el = this.canvasEl.querySelector(`[data-wid="${w.id}"]`);
        if (!el) continue;
        const val = this.getVar(w.varPath);
        const renderKey = `${w.type}|${w.label}|${w.min}|${w.max}|${w.alarmAbove}|${w.colorOn}|${this.editMode}|${String(val)}`;
        if (el._lastRenderKey === renderKey) continue;
        el._lastRenderKey = renderKey;

        if (w.type === "gauge") {
          el.innerHTML = renderGaugeSVG(w, val);
        } else if (w.type === "bargraph") {
          el.innerHTML = renderBargraphHTML(w, val);
        } else if (w.type === "alarm") {
          const active = Boolean(val);
          el.innerHTML = `<div class="hmi-alarm-box ${active ? "active" : ""}" style="${active && w.colorOn ? `background:${w.colorOn}` : ""}">${escHtml(w.label || "ALARM")}</div>`;
        } else if (w.type === "lamp") {
          const active = Boolean(val);
          const col = w.colorOn || "#22c55e";
          el.innerHTML = `
            <div class="hmi-lamp-circle ${active ? "on" : ""}" style="${active ? `background:${col}; box-shadow:0 0 10px ${col}` : ""}"></div>
            <div class="hmi-lamp-label">${escHtml(w.label || "STATE")}</div>
          `;
        } else if (w.type === "switch") {
          const on = Boolean(val);
          el.innerHTML = `
            <div class="hmi-rocker ${on ? "on" : "off"}">
              <div class="hmi-rocker-top">${on ? '<span class="hmi-rocker-led green"></span>' : ""}</div>
              <div class="hmi-rocker-bot">${!on ? '<span class="hmi-rocker-led red"></span>' : ""}</div>
            </div>
            <div class="hmi-tiny-label">${escHtml(w.label || "")}</div>
          `;
        } else if (w.type === "button") {
          const active = Boolean(val);
          el.innerHTML = `<button type="button" class="hmi-win-btn ${active ? "active" : ""}">${escHtml(w.label || "OK")}</button>`;
        } else if (w.type === "slider") {
          const min = Number(w.min ?? 0);
          const max = Number(w.max ?? 1000);
          const cur = clamp(Number(val ?? min), min, max);
          // Ne pas recréer l'<input> s'il existe déjà et n'est pas en mode édition
          let inputEl = el.querySelector("input[type=range]");
          if (!inputEl) {
            el.innerHTML = `
              <div class="hmi-slider-box">
                <button type="button" class="hmi-scroll-arrow" data-step="1">▲</button>
                <div class="hmi-slider-track">
                  <input type="range" class="hmi-vrange" min="${min}" max="${max}" value="${cur}" ${this.editMode ? "disabled" : ""}>
                </div>
                <button type="button" class="hmi-scroll-arrow" data-step="-1">▼</button>
              </div>
              <div class="hmi-tiny-label">${escHtml(w.label || "")} <span class="hmi-slider-num">${Math.round(cur)}</span></div>
            `;
          } else {
            if (document.activeElement !== inputEl) inputEl.value = cur;
            const num = el.querySelector(".hmi-slider-num");
            if (num) num.textContent = Math.round(cur);
          }
        } else if (w.type === "value") {
          const txt = val === undefined ? "—" : (typeof val === "number" && !Number.isInteger(val) ? val.toFixed(1) : String(val));
          el.innerHTML = `
            <div class="hmi-value-box">
              <div class="hmi-value-lbl">${escHtml(w.label || "VAL")}</div>
              <div class="hmi-value-lcd">${escHtml(txt)}${w.unit ? " " + escHtml(w.unit) : ""}</div>
            </div>
          `;
        }
      }
    }

    renderPropsPanel() {
      if (!this.propsEl) return;
      if (!this.editMode) {
        this.propsEl.style.display = "none";
        return;
      }
      this.propsEl.style.display = "block";
      const w = this.widgets.find((item) => item.id === this.selectedId);
      const vars = this.listVars ? this.listVars() : [];

      const paletteHtml = WIDGET_CATALOG.map((c) =>
        `<button type="button" class="win-btn-sm" data-add-widget="${c.type}">+ ${escHtml(c.label)}</button>`
      ).join("");

      if (!w) {
        this.propsEl.innerHTML = `
          <div class="hmi-edit-bar">
            <div class="hmi-edit-title">🛠️ Palette HMI (cliquez pour ajouter, glissez pour déplacer) :</div>
            <div class="hmi-palette-row">${paletteHtml}</div>
            <div class="hmi-hint">Sélectionnez un widget sur le panneau pour modifier sa variable liée.</div>
          </div>
        `;
      } else {
        const hasRange = ["gauge", "bargraph", "slider"].includes(w.type);
        const varOptions = vars.map((v) => `<option value="${escHtml(v)}" ${v === w.varPath ? "selected" : ""}>${escHtml(v)}</option>`).join("");
        const exists = this.getVar(w.varPath) !== undefined;
        const statusBadge = exists
          ? `<span style="color:#15803d; font-weight:normal;">✅ existante</span>`
          : `<span style="color:#b45309; font-weight:normal;">⚠️ non déclarée</span>`;
        this.propsEl.innerHTML = `
          <div class="hmi-edit-bar">
            <div class="hmi-palette-row">${paletteHtml}</div>
            <div class="hmi-prop-grid">
              <label>Libellé <input type="text" id="hmiPropLabel" value="${escHtml(w.label || "")}"></label>
              <label>Variable PLC ${statusBadge}
                <select id="hmiPropVarSelect" style="font-size:11px; margin-bottom:2px;">
                  <option value="">-- Choisir une variable --</option>
                  ${varOptions}
                </select>
                <input type="text" id="hmiPropVar" value="${escHtml(w.varPath || "")}" placeholder="ex: PLC_PRG.bMarche">
              </label>
              ${hasRange ? `
                <label>Min <input type="number" id="hmiPropMin" value="${w.min ?? 0}"></label>
                <label>Max <input type="number" id="hmiPropMax" value="${w.max ?? 1000}"></label>
                ${w.type !== "slider" ? `<label>Seuil rouge <input type="number" id="hmiPropAlarm" value="${w.alarmAbove ?? 750}"></label>` : ""}
              ` : ""}
              <div class="hmi-prop-actions">
                <button type="button" class="win-btn-sm btn-del-w" id="hmiBtnDelWidget">🗑️ Supprimer</button>
              </div>
            </div>
          </div>
        `;

        const bind = (id, key, isNum = false) => {
          const inp = this.propsEl.querySelector("#" + id);
          if (!inp) return;
          inp.addEventListener("input", () => {
            w[key] = isNum ? Number(inp.value) : inp.value;
            this.renderStructure();
            this.onChange(this.widgets);
          });
        };
        bind("hmiPropLabel", "label");
        bind("hmiPropVar", "varPath");
        bind("hmiPropMin", "min", true);
        bind("hmiPropMax", "max", true);
        bind("hmiPropAlarm", "alarmAbove", true);

        const selVar = this.propsEl.querySelector("#hmiPropVarSelect");
        if (selVar) {
          selVar.addEventListener("change", () => {
            if (!selVar.value) return;
            w.varPath = selVar.value;
            this.renderStructure();
            this.renderPropsPanel();
            this.onChange(this.widgets);
          });
        }

        const delBtn = this.propsEl.querySelector("#hmiBtnDelWidget");
        if (delBtn) delBtn.addEventListener("click", () => this.deleteSelected());
      }

      this.propsEl.querySelectorAll("[data-add-widget]").forEach((btn) => {
        btn.addEventListener("click", () => this.addWidget(btn.dataset.addWidget));
      });
    }
  }

  return {
    WIDGET_CATALOG,
    MiniHMIController
  };
});
