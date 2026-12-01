/**
 * CODESYS Educatif — Maquettes Virtuelles Animées SVG (couplées aux E/S 30 402)
 * 4 maquettes : tank (Cuve), barrier (Barrière parking), conveyor (Double ligne), bench (Bornier 30 402)
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.VirtualModels = factory();
  }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const MODELS = [
    { id: "tank", label: "🛢️ Station de Cuve (M1 Pompe, M2 Vanne, M3 Alarme, EX Niveau)" },
    { id: "elevator", label: "🛗 Ascenseur 2 Étages (M1 Moteur, M2/M3 Vertes, M4 Rouge)" },
    { id: "barrier", label: "🚧 Barrière de Parking (M1 Lisse, M2 Feu, E1..E3, EX Optique)" },
    { id: "conveyor", label: "🏭 Double Convoyeur POO (Ligne A: M1/M2, Ligne B: M3/M4)" },
    { id: "bench", label: "🔌 Banc d'Essai 30 402 (E1..E8, EX/EY, M1..M4)" }
  ];

  class VirtualModelController {
    constructor(containerEl) {
      this.containerEl = containerEl;
      this.modelId = "tank";
      this.enabled = true;
      this.resetState();
    }

    resetState() {
      // État physique Cuve
      this.tank = {
        level: 320,      // 0..1000 -> IO.EX
        pumpAngle: 0,
        manualLeak: false,
        btnStart: false,
        btnAck: false
      };
      // État physique Barrière
      this.barrier = {
        angle: 0,        // 0° (fermée) .. 90° (ouverte)
        btnCall: false,
        carUnder: false,
        carPos: 15,      // 15 (gauche) -> 150 (sous barrière) -> 300 (passée)
        blinkPhase: 0
      };
      // État physique Double Convoyeur
      this.conveyor = {
        beltOffsetA: 0,
        beltOffsetB: 0,
        boxA: null,      // null ou x (25..255)
        boxB: null,
        deliveredA: 0,
        deliveredB: 0
      };
      // État physique Ascenseur 2 étages
      this.elevator = {
        pos: 0,          // 0 = RDC (E1), 100 = 1er Étage (E2)
        pulleyAngle: 0,
        jammed: false,
        btnUp: false,
        btnDown: false,
        btnReset: false
      };
      // État Banc d'essai
      this.bench = {
        wheelAngle: [0, 0, 0, 0]
      };
    }

    setModel(modelId) {
      if (!MODELS.find((m) => m.id === modelId)) modelId = "tank";
      this.modelId = modelId;
      this._mountedModel = null;
      this.resetState();
      this.render();
    }

    setEnabled(flag) {
      this.enabled = Boolean(flag);
      this.render();
    }

    /**
     * Avance la physique de la maquette virtuelle d'un pas dtMs
     * et renvoie les entrées capteurs simulées { inputs: {E1..E8}, analog: {EX, EY} }
     */
    stepPhysics(dtMs, motors) {
      const dt = dtMs / 1000;
      const m1 = motors[0] || 0;
      const m2 = motors[1] || 0;
      const m3 = motors[2] || 0;
      const m4 = motors[3] || 0;

      const outInputs = {};
      const outAnalog = {};

      if (this.modelId === "tank") {
        // M1 (Droite/Marche) remplit la cuve ; M2 (Droite/Marche) vidange ; fuite manuelle vidange aussi
        if (m1 === 2 || m1 === 1) {
          this.tank.level = Math.min(1000, this.tank.level + 170 * dt);
          this.tank.pumpAngle = (this.tank.pumpAngle + 360 * dt) % 360;
        }
        if (m2 === 2 || m2 === 1) {
          this.tank.level = Math.max(0, this.tank.level - 150 * dt);
        }
        if (this.tank.manualLeak) {
          this.tank.level = Math.max(0, this.tank.level - 120 * dt);
        }
        outAnalog.EX = Math.round(this.tank.level);
        outInputs.E1 = this.tank.level <= 150; // Capteur niveau bas
        outInputs.E2 = this.tank.level >= 800; // Capteur niveau haut
        outInputs.E3 = this.tank.btnStart;
        outInputs.E4 = this.tank.btnAck;
      } else if (this.modelId === "barrier") {
        if (m1 === 2) {
          this.barrier.angle = Math.min(90, this.barrier.angle + 55 * dt);
        } else if (m1 === 1) {
          this.barrier.angle = Math.max(0, this.barrier.angle - 55 * dt);
        }
        this.barrier.blinkPhase = (this.barrier.blinkPhase + dt * 4) % 2;

        // Animation voiture si présente
        if (this.barrier.carUnder) {
          this.barrier.carPos = 152;
        } else {
          this.barrier.carPos = 22;
        }

        outInputs.E1 = this.barrier.btnCall;
        outInputs.E2 = this.barrier.angle >= 88; // Fin de course HAUT
        outInputs.E3 = this.barrier.angle <= 2;  // Fin de course BAS
        outAnalog.EX = this.barrier.carUnder ? 850 : 120; // Barrière optique coupée si voiture dessous
      } else if (this.modelId === "conveyor") {
        // Ligne A : M1 tapis, M2 poussoir/voyant, E1 capteur entrée, E2 capteur fin
        if (m1 === 2) this.conveyor.beltOffsetA = (this.conveyor.beltOffsetA + 60 * dt) % 20;
        else if (m1 === 1) this.conveyor.beltOffsetA = (this.conveyor.beltOffsetA - 60 * dt + 20) % 20;

        if (this.conveyor.boxA !== null) {
          if (m1 === 2) this.conveyor.boxA += 75 * dt;
          else if (m1 === 1) this.conveyor.boxA = Math.max(25, this.conveyor.boxA - 75 * dt);
          if (this.conveyor.boxA > 268) {
            this.conveyor.boxA = null;
            this.conveyor.deliveredA++;
          }
        }

        // Ligne B : M3 tapis, M4 poussoir/voyant, E3 capteur entrée, E4 capteur fin
        if (m3 === 2) this.conveyor.beltOffsetB = (this.conveyor.beltOffsetB + 60 * dt) % 20;
        else if (m3 === 1) this.conveyor.beltOffsetB = (this.conveyor.beltOffsetB - 60 * dt + 20) % 20;

        if (this.conveyor.boxB !== null) {
          if (m3 === 2) this.conveyor.boxB += 75 * dt;
          else if (m3 === 1) this.conveyor.boxB = Math.max(25, this.conveyor.boxB - 75 * dt);
          if (this.conveyor.boxB > 268) {
            this.conveyor.boxB = null;
            this.conveyor.deliveredB++;
          }
        }

        outInputs.E1 = this.conveyor.boxA !== null && this.conveyor.boxA >= 20 && this.conveyor.boxA <= 68;
        outInputs.E2 = this.conveyor.boxA !== null && this.conveyor.boxA >= 205 && this.conveyor.boxA <= 268;
        outInputs.E3 = this.conveyor.boxB !== null && this.conveyor.boxB >= 20 && this.conveyor.boxB <= 68;
        outInputs.E4 = this.conveyor.boxB !== null && this.conveyor.boxB >= 205 && this.conveyor.boxB <= 268;
      } else if (this.modelId === "elevator") {
        // M1 Droite (2) = Montée, M1 Gauche (1) = Descente (bloqué si jammed = true)
        if (!this.elevator.jammed) {
          if (m1 === 2) {
            this.elevator.pos = Math.min(100, this.elevator.pos + 32 * dt);
            this.elevator.pulleyAngle = (this.elevator.pulleyAngle + 320 * dt) % 360;
          } else if (m1 === 1) {
            this.elevator.pos = Math.max(0, this.elevator.pos - 32 * dt);
            this.elevator.pulleyAngle = (this.elevator.pulleyAngle - 320 * dt + 360) % 360;
          }
        }
        outInputs.E1 = this.elevator.pos <= 2;    // Fin de course RDC (Bas)
        outInputs.E2 = this.elevator.pos >= 98;   // Fin de course 1er Étage (Haut)
        outInputs.E3 = this.elevator.btnUp;       // Bouton poussoir Monter
        outInputs.E4 = this.elevator.btnDown;     // Bouton poussoir Descendre
        outInputs.E5 = this.elevator.btnReset;    // Acquittement défaut
      } else if (this.modelId === "bench") {
        for (let i = 0; i < 4; i++) {
          if (motors[i] === 2) this.bench.wheelAngle[i] = (this.bench.wheelAngle[i] + 300 * dt) % 360;
          else if (motors[i] === 1) this.bench.wheelAngle[i] = (this.bench.wheelAngle[i] - 300 * dt + 360) % 360;
        }
      }

      return { inputs: outInputs, analog: outAnalog };
    }

    _ensureScaffold() {
      if (!this.containerEl) return null;
      if (this._mountedModel === this.modelId && this._svgHost && this._ctrlHost) {
        return { svgHost: this._svgHost, ctrlHost: this._ctrlHost };
      }
      this._mountedModel = this.modelId;
      this.containerEl.innerHTML = `<div class="vm-svg-host"></div><div class="vm-controls"></div>`;
      this._svgHost = this.containerEl.querySelector(".vm-svg-host");
      this._ctrlHost = this.containerEl.querySelector(".vm-controls");

      if (this.modelId === "tank") {
        this._ctrlHost.innerHTML = `
          <button type="button" class="win-btn-sm" id="vmTankLeak">💧 Simuler soutirage</button>
          <button type="button" class="win-btn-sm" id="vmTankFill">⬆️ Remplir (850)</button>
          <button type="button" class="win-btn-sm" id="vmTankEmpty">⬇️ Vider (100)</button>
        `;
        this._ctrlHost.querySelector("#vmTankLeak").addEventListener("click", () => {
          this.tank.manualLeak = !this.tank.manualLeak;
          this._syncControlStates();
        });
        this._ctrlHost.querySelector("#vmTankFill").addEventListener("click", () => { this.tank.level = 850; });
        this._ctrlHost.querySelector("#vmTankEmpty").addEventListener("click", () => { this.tank.level = 100; });
      } else if (this.modelId === "barrier") {
        this._ctrlHost.innerHTML = `
          <button type="button" class="win-btn-sm" id="vmBarrierCall">🎫 Bouton Ticket (E1)</button>
          <button type="button" class="win-btn-sm" id="vmBarrierCar">🚗 Placer voiture sous barrière (EX)</button>
        `;
        const bCall = this._ctrlHost.querySelector("#vmBarrierCall");
        bCall.addEventListener("pointerdown", () => { this.barrier.btnCall = true; this._syncControlStates(); });
        const rel = () => { this.barrier.btnCall = false; this._syncControlStates(); };
        bCall.addEventListener("pointerup", rel);
        bCall.addEventListener("pointerleave", rel);
        this._ctrlHost.querySelector("#vmBarrierCar").addEventListener("click", () => {
          this.barrier.carUnder = !this.barrier.carUnder;
          this._syncControlStates();
        });
      } else if (this.modelId === "conveyor") {
        this._ctrlHost.innerHTML = `
          <button type="button" class="win-btn-sm" id="vmConvAddA">📦 Poser colis Ligne A (E1)</button>
          <button type="button" class="win-btn-sm" id="vmConvAddB">📦 Poser colis Ligne B (E3)</button>
          <button type="button" class="win-btn-sm" id="vmConvBoth">📦📦 Les deux !</button>
        `;
        this._ctrlHost.querySelector("#vmConvAddA").addEventListener("click", () => { this.conveyor.boxA = 32; });
        this._ctrlHost.querySelector("#vmConvAddB").addEventListener("click", () => { this.conveyor.boxB = 32; });
        this._ctrlHost.querySelector("#vmConvBoth").addEventListener("click", () => { this.conveyor.boxA = 32; this.conveyor.boxB = 32; });
      } else if (this.modelId === "elevator") {
        this._ctrlHost.innerHTML = `
          <button type="button" class="win-btn-sm" id="vmElevUp">⬆️ Monter (E3)</button>
          <button type="button" class="win-btn-sm" id="vmElevDown">⬇️ Descendre (E4)</button>
          <button type="button" class="win-btn-sm" id="vmElevJam">🛑 Simuler blocage</button>
          <button type="button" class="win-btn-sm" id="vmElevReset">🔄 Reset (E5)</button>
        `;
        const bindMomentary = (id, field) => {
          const btn = this._ctrlHost.querySelector(id);
          btn.addEventListener("pointerdown", () => { this.elevator[field] = true; this._syncControlStates(); });
          const rel = () => { this.elevator[field] = false; this._syncControlStates(); };
          btn.addEventListener("pointerup", rel);
          btn.addEventListener("pointerleave", rel);
        };
        bindMomentary("#vmElevUp", "btnUp");
        bindMomentary("#vmElevDown", "btnDown");
        bindMomentary("#vmElevReset", "btnReset");
        this._ctrlHost.querySelector("#vmElevJam").addEventListener("click", () => {
          this.elevator.jammed = !this.elevator.jammed;
          this._syncControlStates();
        });
      } else {
        this._ctrlHost.innerHTML = `<span style="font-size:11px; color:#334155;">Utilisez l'onglet Bornier E/S 30 402 ou PLC_Visu pour simuler E1..E8 et EX/EY.</span>`;
      }
      this._syncControlStates();
      return { svgHost: this._svgHost, ctrlHost: this._ctrlHost };
    }

    _syncControlStates() {
      if (!this._ctrlHost) return;
      if (this.modelId === "tank") {
        const b = this._ctrlHost.querySelector("#vmTankLeak");
        if (b) {
          b.textContent = this.tank.manualLeak ? "💧 Stopper consommation" : "💧 Simuler soutirage";
          b.classList.toggle("btn-active-warn", this.tank.manualLeak);
        }
      } else if (this.modelId === "barrier") {
        const bCall = this._ctrlHost.querySelector("#vmBarrierCall");
        if (bCall) bCall.classList.toggle("btn-active-ok", this.barrier.btnCall);
        const bCar = this._ctrlHost.querySelector("#vmBarrierCar");
        if (bCar) {
          bCar.textContent = this.barrier.carUnder ? "🚗 Dégager voiture" : "🚗 Placer voiture sous barrière (EX)";
          bCar.classList.toggle("btn-active-warn", this.barrier.carUnder);
        }
      } else if (this.modelId === "elevator") {
        const bUp = this._ctrlHost.querySelector("#vmElevUp");
        if (bUp) bUp.classList.toggle("btn-active-ok", this.elevator.btnUp);
        const bDn = this._ctrlHost.querySelector("#vmElevDown");
        if (bDn) bDn.classList.toggle("btn-active-ok", this.elevator.btnDown);
        const bJam = this._ctrlHost.querySelector("#vmElevJam");
        if (bJam) {
          bJam.textContent = this.elevator.jammed ? "✅ Débloquer cabine" : "🛑 Simuler blocage";
          bJam.classList.toggle("btn-active-warn", this.elevator.jammed);
        }
      }
    }

    render(motors = [0, 0, 0, 0], io = null) {
      if (!this.containerEl) return;
      const sc = this._ensureScaffold();
      if (!sc) return;
      if (this.modelId === "tank") this._renderTank(sc.svgHost, motors, io);
      else if (this.modelId === "elevator") this._renderElevator(sc.svgHost, motors, io);
      else if (this.modelId === "barrier") this._renderBarrier(sc.svgHost, motors, io);
      else if (this.modelId === "conveyor") this._renderConveyor(sc.svgHost, motors, io);
      else this._renderBench(sc.svgHost, motors, io);
    }

    _renderElevator(svgHost, motors, io) {
      const pos = this.elevator.pos; // 0 (bas) .. 100 (haut)
      const cabY = 132 - (pos / 100) * 86; // 132 = RDC, 46 = 1er Étage
      const m1 = motors[0] || 0;
      const ledBas = motors[1] === 2 || motors[1] === 1;   // M2 : LED Verte RDC
      const ledHaut = motors[2] === 2 || motors[2] === 1;  // M3 : LED Verte 1er Étage
      const ledRouge = motors[3] === 2 || motors[3] === 1; // M4 : LED Rouge mouvement / défaut
      const e1 = pos <= 2;
      const e2 = pos >= 98;

      svgHost.innerHTML = `
        <svg viewBox="0 0 320 190" class="vm-svg">
          <rect x="0" y="0" width="320" height="190" fill="#eef2f6"/>

          <!-- Planchers 1er Étage et RDC -->
          <line x1="12" y1="90" x2="108" y2="90" stroke="#64748b" stroke-width="3"/>
          <line x1="202" y1="90" x2="308" y2="90" stroke="#64748b" stroke-width="3"/>
          <line x1="12" y1="176" x2="308" y2="176" stroke="#334155" stroke-width="4"/>

          <!-- Labels étages + 2 LEDs Vertes (M3 Haut / M2 Bas) -->
          <text x="16" y="60" font-size="10.5" font-weight="bold" fill="#0f172a">1er ÉTAGE</text>
          <circle cx="88" cy="56" r="9" fill="${ledHaut ? "#22c55e" : "#cbd5e1"}" stroke="#1e293b" stroke-width="1.8"/>
          <text x="88" y="75" font-size="8.5" font-weight="bold" text-anchor="middle" fill="#15803d">LED M3</text>

          <text x="16" y="148" font-size="10.5" font-weight="bold" fill="#0f172a">RDC (0)</text>
          <circle cx="88" cy="144" r="9" fill="${ledBas ? "#22c55e" : "#cbd5e1"}" stroke="#1e293b" stroke-width="1.8"/>
          <text x="88" y="163" font-size="8.5" font-weight="bold" text-anchor="middle" fill="#15803d">LED M2</text>

          <!-- Cage d'ascenseur -->
          <rect x="110" y="28" width="90" height="148" fill="#ffffff" stroke="#334155" stroke-width="2.5"/>
          <!-- Poulie Moteur M1 en haut -->
          <circle cx="155" cy="20" r="13" fill="${m1 === 2 ? "#22c55e" : m1 === 1 ? "#3b82f6" : "#cbd5e1"}" stroke="#0f172a" stroke-width="2"/>
          <g transform="translate(155,20) rotate(${Math.round(this.elevator.pulleyAngle)})">
            <line x1="-8" y1="0" x2="8" y2="0" stroke="#0f172a" stroke-width="2.2"/>
            <line x1="0" y1="-8" x2="0" y2="8" stroke="#0f172a" stroke-width="2.2"/>
          </g>
          <text x="195" y="18" font-size="9" font-weight="bold" fill="#0f172a">M1: ${m1 === 2 ? "▲ MONTE" : m1 === 1 ? "▼ DESC." : "■ STOP"}</text>

          <!-- Câble de traction -->
          <line x1="155" y1="33" x2="155" y2="${cabY.toFixed(1)}" stroke="#475569" stroke-width="2.5"/>

          <!-- Cabine -->
          <g transform="translate(122, ${cabY.toFixed(1)})">
            <rect x="0" y="0" width="66" height="42" rx="3" fill="${this.elevator.jammed ? "#fef08a" : "#dbeafe"}" stroke="#1e3a8a" stroke-width="2"/>
            <rect x="10" y="7" width="20" height="22" fill="#93c5fd" stroke="#1e3a8a" stroke-width="1"/>
            <rect x="36" y="7" width="20" height="22" fill="#93c5fd" stroke="#1e3a8a" stroke-width="1"/>
            <text x="33" y="38" font-size="8" font-weight="bold" text-anchor="middle" fill="#1e293b">${this.elevator.jammed ? "⚠️ BLOQUÉ" : `${Math.round(pos)}%`}</text>
          </g>

          <!-- Fins de course E2 (Haut) et E1 (Bas) -->
          <rect x="202" y="54" width="12" height="10" rx="2" fill="${e2 ? "#22c55e" : "#cbd5e1"}" stroke="#1e293b"/>
          <text x="218" y="62" font-size="8.5" font-weight="bold" fill="#0f172a">E2 Haut</text>
          <rect x="202" y="148" width="12" height="10" rx="2" fill="${e1 ? "#22c55e" : "#cbd5e1"}" stroke="#1e293b"/>
          <text x="218" y="156" font-size="8.5" font-weight="bold" fill="#0f172a">E1 Bas</text>

          <!-- Colonne droite : LED Rouge M4 (Clignote en marche / Fixe en défaut) -->
          <rect x="218" y="96" width="88" height="42" rx="4" fill="#ffffff" stroke="#64748b" stroke-width="1.5"/>
          <circle cx="236" cy="117" r="10" fill="${ledRouge ? "#dc2626" : "#94a3b8"}" stroke="#1e293b" stroke-width="1.8"/>
          <text x="252" y="114" font-size="8.5" font-weight="bold" fill="#991b1b">LED ROUGE</text>
          <text x="252" y="126" font-size="8" fill="#334155">Sortie M4</text>
        </svg>
      `;
    }

    _renderTank(svgHost, motors, io) {
      const lvl = this.tank.level;
      const pct = lvl / 1000;
      const fillH = Math.round(pct * 116);
      const fillY = 152 - fillH;
      const pumpOn = motors[0] === 2 || motors[0] === 1;
      const valveOn = motors[1] === 2 || motors[1] === 1;
      const alarmOn = motors[2] === 2 || motors[2] === 1;
      const isHigh = lvl >= 800;
      const isLow = lvl <= 150;

      svgHost.innerHTML = `
        <svg viewBox="0 0 320 190" class="vm-svg">
          <rect x="0" y="0" width="320" height="190" fill="#eef2f6"/>
          <rect x="18" y="42" width="84" height="12" fill="${pumpOn ? "#38bdf8" : "#94a3b8"}" stroke="#334155" stroke-width="1.5"/>
          <circle cx="52" cy="48" r="16" fill="${pumpOn ? "#22c55e" : "#cbd5e1"}" stroke="#1e293b" stroke-width="2"/>
          <g transform="translate(52,48) rotate(${Math.round(this.tank.pumpAngle)})">
            <line x1="-10" y1="0" x2="10" y2="0" stroke="#0f172a" stroke-width="2.5"/>
            <line x1="0" y1="-10" x2="0" y2="10" stroke="#0f172a" stroke-width="2.5"/>
          </g>
          <text x="52" y="76" font-size="9.5" font-weight="bold" text-anchor="middle" fill="#0f172a">Pompe M1</text>

          <rect x="102" y="34" width="116" height="120" rx="4" fill="#ffffff" stroke="#334155" stroke-width="2.5"/>
          <rect x="104" y="${fillY}" width="112" height="${fillH}" fill="${isHigh ? "#ef4444" : "#38bdf8"}" opacity="0.85"/>
          <line x1="102" y1="58" x2="218" y2="58" stroke="#dc2626" stroke-dasharray="4 3" stroke-width="1"/>
          <text x="160" y="95" font-size="13" font-weight="bold" text-anchor="middle" fill="#0f172a">EX = ${Math.round(lvl)}</text>
          <text x="160" y="110" font-size="9" text-anchor="middle" fill="#334155">(${Math.round(pct * 100)} %)</text>

          <circle cx="95" cy="58" r="5" fill="${isHigh ? "#ef4444" : "#cbd5e1"}" stroke="#1e293b"/>
          <text x="86" y="61" font-size="8.5" font-weight="bold" text-anchor="end" fill="#1e293b">E2 Haut</text>
          <circle cx="95" cy="136" r="5" fill="${isLow ? "#f59e0b" : "#cbd5e1"}" stroke="#1e293b"/>
          <text x="86" y="139" font-size="8.5" font-weight="bold" text-anchor="end" fill="#1e293b">E1 Bas</text>

          <rect x="218" y="136" width="82" height="12" fill="${(valveOn || this.tank.manualLeak) ? "#38bdf8" : "#94a3b8"}" stroke="#334155" stroke-width="1.5"/>
          <polygon points="246,130 264,142 246,154" fill="${valveOn ? "#22c55e" : "#cbd5e1"}" stroke="#1e293b" stroke-width="1.5"/>
          <polygon points="282,130 264,142 282,154" fill="${valveOn ? "#22c55e" : "#cbd5e1"}" stroke="#1e293b" stroke-width="1.5"/>
          <text x="264" y="168" font-size="9.5" font-weight="bold" text-anchor="middle" fill="#0f172a">Vanne M2</text>

          <rect x="248" y="34" width="38" height="28" rx="4" fill="${alarmOn ? "#dc2626" : "#94a3b8"}" stroke="#1e293b" stroke-width="2"/>
          <text x="267" y="51" font-size="8.5" font-weight="bold" text-anchor="middle" fill="#ffffff">M3</text>
          <text x="267" y="74" font-size="8.5" font-weight="bold" text-anchor="middle" fill="#0f172a">Alarme</text>
        </svg>
      `;
    }

    _renderBarrier(svgHost, motors, io) {
      const ang = this.barrier.angle;
      const lampOn = (motors[1] === 2 || motors[1] === 1) && this.barrier.blinkPhase < 1.2;
      const e2 = ang >= 88;
      const e3 = ang <= 2;

      svgHost.innerHTML = `
        <svg viewBox="0 0 320 190" class="vm-svg">
          <rect x="0" y="0" width="320" height="190" fill="#dbeafe"/>
          <rect x="0" y="138" width="320" height="52" fill="#475569"/>
          <line x1="0" y1="164" x2="320" y2="164" stroke="#f8fafc" stroke-dasharray="14 10" stroke-width="2"/>

          <line x1="175" y1="126" x2="175" y2="144" stroke="${this.barrier.carUnder ? "#dc2626" : "#22c55e"}" stroke-width="3" stroke-dasharray="3 2"/>
          <text x="235" y="182" font-size="9" font-weight="bold" fill="#ffffff">Optique EX = ${this.barrier.carUnder ? "850 (OBSTACLE)" : "120 (LIBRE)"}</text>

          <rect x="74" y="88" width="26" height="58" fill="#cbd5e1" stroke="#1e293b" stroke-width="2"/>
          <circle cx="87" cy="96" r="6" fill="#334155"/>
          <circle cx="87" cy="78" r="8" fill="${lampOn ? "#f97316" : "#94a3b8"}" stroke="#1e293b" stroke-width="1.5"/>
          <text x="87" y="64" font-size="8.5" font-weight="bold" text-anchor="middle" fill="#0f172a">Feu M2</text>

          <g transform="translate(87,96) rotate(${(-ang).toFixed(1)})">
            <rect x="0" y="-5" width="142" height="10" rx="2" fill="#ffffff" stroke="#1e293b" stroke-width="1.5"/>
            <rect x="18" y="-4" width="18" height="8" fill="#dc2626"/>
            <rect x="54" y="-4" width="18" height="8" fill="#dc2626"/>
            <rect x="90" y="-4" width="18" height="8" fill="#dc2626"/>
            <rect x="122" y="-4" width="16" height="8" fill="#dc2626"/>
          </g>

          <circle cx="87" cy="36" r="5" fill="${e2 ? "#22c55e" : "#cbd5e1"}" stroke="#1e293b"/>
          <text x="96" y="39" font-size="8.5" font-weight="bold" fill="#0f172a">E2 Haut</text>
          <circle cx="232" cy="96" r="5" fill="${e3 ? "#22c55e" : "#cbd5e1"}" stroke="#1e293b"/>
          <text x="241" y="99" font-size="8.5" font-weight="bold" fill="#0f172a">E3 Bas</text>

          <g transform="translate(${this.barrier.carPos}, 122)">
            <rect x="0" y="8" width="54" height="18" rx="4" fill="#2563eb" stroke="#1e3a8a" stroke-width="1.5"/>
            <rect x="10" y="0" width="30" height="11" rx="3" fill="#93c5fd" stroke="#1e3a8a" stroke-width="1.2"/>
            <circle cx="12" cy="26" r="6" fill="#0f172a"/>
            <circle cx="42" cy="26" r="6" fill="#0f172a"/>
          </g>
        </svg>
      `;
    }

    _renderConveyor(svgHost, motors, io) {
      const m1 = motors[0] || 0, m2 = motors[1] || 0;
      const m3 = motors[2] || 0, m4 = motors[3] || 0;

      const drawBelt = (y, label, mRun, mLamp, boxX, offset, eIn, eOut, delivered) => `
        <text x="12" y="${y - 10}" font-size="9.5" font-weight="bold" fill="#0f172a">${label} (Traités: ${delivered})</text>
        <rect x="18" y="${y}" width="268" height="22" rx="11" fill="#334155" stroke="#0f172a" stroke-width="2"/>
        ${Array.from({ length: 12 }, (_, i) => {
          const cx = 30 + ((i * 20 + offset) % 240);
          return `<line x1="${cx.toFixed(0)}" y1="${y + 3}" x2="${cx.toFixed(0)}" y2="${y + 19}" stroke="#94a3b8" stroke-width="2"/>`;
        }).join("")}
        <circle cx="300" cy="${y + 11}" r="8" fill="${mLamp ? "#22c55e" : "#94a3b8"}" stroke="#0f172a" stroke-width="1.5"/>
        <rect x="38" y="${y + 24}" width="18" height="8" rx="2" fill="${eIn ? "#ef4444" : "#cbd5e1"}" stroke="#1e293b"/>
        <rect x="224" y="${y + 24}" width="18" height="8" rx="2" fill="${eOut ? "#22c55e" : "#cbd5e1"}" stroke="#1e293b"/>
        ${boxX !== null ? `<rect x="${boxX.toFixed(1)}" y="${y - 18}" width="24" height="18" rx="2" fill="#d97706" stroke="#78350f" stroke-width="1.5"/>` : ""}
        <text x="152" y="${y + 34}" font-size="8.5" text-anchor="middle" fill="${mRun ? "#15803d" : "#64748b"}" font-weight="bold">
          ${mRun === 2 ? "▶ MARCHE DROITE" : mRun === 1 ? "◀ MARCHE GAUCHE" : "⏹ ARRÊT"}
        </text>
      `;

      const e1 = this.conveyor.boxA !== null && this.conveyor.boxA >= 20 && this.conveyor.boxA <= 68;
      const e2 = this.conveyor.boxA !== null && this.conveyor.boxA >= 205 && this.conveyor.boxA <= 268;
      const e3 = this.conveyor.boxB !== null && this.conveyor.boxB >= 20 && this.conveyor.boxB <= 68;
      const e4 = this.conveyor.boxB !== null && this.conveyor.boxB >= 205 && this.conveyor.boxB <= 268;

      svgHost.innerHTML = `
        <svg viewBox="0 0 320 190" class="vm-svg">
          <rect x="0" y="0" width="320" height="190" fill="#f1f5f9"/>
          ${drawBelt(40, "Ligne A — M1 / M2 (E1 → E2)", m1, m2, this.conveyor.boxA, this.conveyor.beltOffsetA, e1, e2, this.conveyor.deliveredA)}
          ${drawBelt(125, "Ligne B — M3 / M4 (E3 → E4)", m3, m4, this.conveyor.boxB, this.conveyor.beltOffsetB, e3, e4, this.conveyor.deliveredB)}
        </svg>
      `;
    }

    _renderBench(svgHost, motors, io) {
      const wheel = (idx, x) => {
        const st = motors[idx] || 0;
        const col = st === 2 ? "#22c55e" : st === 1 ? "#3b82f6" : st === 3 ? "#f59e0b" : "#cbd5e1";
        return `
          <g transform="translate(${x}, 78)">
            <circle cx="0" cy="0" r="24" fill="${col}" stroke="#1e293b" stroke-width="2"/>
            <g transform="rotate(${Math.round(this.bench.wheelAngle[idx])})">
              <line x1="-18" y1="0" x2="18" y2="0" stroke="#0f172a" stroke-width="3"/>
              <line x1="0" y1="-18" x2="0" y2="18" stroke="#0f172a" stroke-width="3"/>
            </g>
            <text x="0" y="38" font-size="10" font-weight="bold" text-anchor="middle" fill="#0f172a">M${idx + 1}</text>
            <text x="0" y="50" font-size="8.5" text-anchor="middle" fill="#475569">${st === 2 ? "DROITE" : st === 1 ? "GAUCHE" : st === 3 ? "FREIN" : "STOP"}</text>
          </g>
        `;
      };

      const leds = Array.from({ length: 8 }, (_, i) => {
        const on = io ? Boolean(io[`E${i + 1}`]) : false;
        const cx = 24 + i * 38;
        return `
          <circle cx="${cx}" cy="158" r="8" fill="${on ? "#22c55e" : "#94a3b8"}" stroke="#1e293b" stroke-width="1.5"/>
          <text x="${cx}" y="178" font-size="9" font-weight="bold" text-anchor="middle" fill="#0f172a">E${i + 1}</text>
        `;
      }).join("");

      svgHost.innerHTML = `
        <svg viewBox="0 0 320 190" class="vm-svg">
          <rect x="0" y="0" width="320" height="190" fill="#e2e8f0"/>
          <text x="160" y="20" font-size="11" font-weight="bold" text-anchor="middle" fill="#0f172a">fischertechnik Intelligent Interface 30 402</text>
          ${wheel(0, 48)}
          ${wheel(1, 122)}
          ${wheel(2, 196)}
          ${wheel(3, 270)}
          ${leds}
        </svg>
      `;
    }
  }

  return {
    MODELS,
    VirtualModelController
  };
});
