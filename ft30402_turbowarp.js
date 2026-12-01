// Name: fischertechnik 30 402
// ID: ft30402webserial
// Description: Pilote l'interface fischertechnik Intelligent Interface (30 402) via Web Serial avec Modules Mécatroniques, GRAFCET, Régulation et Serial Plotter.
// By: CoderDojo / Antigravity
// License: MIT

(function (Scratch) {
  "use strict";

  if (!Scratch.extensions.unsandboxed) {
    throw new Error(
      "L'extension fischertechnik 30 402 doit être chargée SANS bac à sable (cocher 'Run without sandbox')."
    );
  }

  // Codes du protocole fischertechnik 30 402 (RS-232 9600 8N1)
  const CMD_ONLY_DIGITAL = 0xc1; // 193 : renvoie 1 octet (E1..E8)
  const CMD_READ_EX = 0xc5;      // 197 : renvoie 3 octets (E1..E8, EX_H, EX_L)
  const CMD_READ_EY = 0xc9;      // 201 : renvoie 3 octets (E1..E8, EY_H, EY_L)

  const MOTOR_STOP = 0b00;
  const MOTOR_LEFT = 0b01;
  const MOTOR_RIGHT = 0b10;
  const MOTOR_BRAKE = 0b11;

  // Palette de couleurs douces et reposantes à l'écran (1 teinte par sous-groupe)
  const COLOR_BASE_1 = "#2E6B9E";  // Bleu acier doux (blocs de base)
  const COLOR_BASE_2 = "#24557D";
  const COLOR_BASE_3 = "#1B3F5E";

  const COLOR_MECA_1 = "#2E856E";  // Vert sauge doux (modules mécatroniques combinés)
  const COLOR_MECA_2 = "#236856";
  const COLOR_MECA_3 = "#194B3E";

  const COLOR_GRAF_1 = "#5C6BC0";  // Indigo doux (blocs automate GRAFCET)
  const COLOR_GRAF_2 = "#485499";
  const COLOR_GRAF_3 = "#363F73";

  const COLOR_REG_1 = "#B86B2B";   // Ambre / Cuivre doux (Régulation & Serial Plotter)
  const COLOR_REG_2 = "#945420";
  const COLOR_REG_3 = "#703E16";

  const COLOR_SCADA_1 = "#0E7490"; // Cyan-pétrole industriel (Passerelle Serveur SCADA)
  const COLOR_SCADA_2 = "#0A586D";
  const COLOR_SCADA_3 = "#083D4D";

  const COLOR_LIB_1 = "#6D28D9";   // Violet industriel (Bibliothèque d'Objets SVG)
  const COLOR_LIB_2 = "#5B21B6";
  const COLOR_LIB_3 = "#4C1D95";

  // Icône SVG fischertechnik adoucie
  const ICON_SVG =
    "data:image/svg+xml;utf8," +
    encodeURIComponent(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40">
        <rect width="40" height="40" rx="8" fill="#2E6B9E"/>
        <rect x="6" y="10" width="28" height="20" rx="3" fill="#f8fafc"/>
        <circle cx="14" cy="20" r="5" fill="#d9534f"/>
        <rect x="22" y="15" width="8" height="10" rx="1.5" fill="#2E856E"/>
      </svg>
    `);

  class Fischertechnik30402Extension {
    constructor() {
      this.port = null;
      this.reader = null;
      this.writer = null;
      this.isConnected = false;
      this.isPolling = false;

      // État des 4 sorties moteurs M1..M4 (2 bits chacune)
      this.motors = [MOTOR_STOP, MOTOR_STOP, MOTOR_STOP, MOTOR_STOP];
      // Mode clignoteur non-bloquant par sortie (0 = fixe/off, 250 = rapide, 450 = normal, 800 = lent en ms)
      this.blinkPeriodsMs = [0, 0, 0, 0];

      // État des 8 entrées digitales E1..E8 + Compteurs d'impulsions (fronts montants)
      this.digitalByte = 0;
      this.inputs = {
        E1: false, E2: false, E3: false, E4: false,
        E5: false, E6: false, E7: false, E8: false,
      };
      this.prevInputs = {
        E1: false, E2: false, E3: false, E4: false,
        E5: false, E6: false, E7: false, E8: false,
      };
      this.pulseCounts = {
        E1: 0, E2: 0, E3: 0, E4: 0,
        E5: 0, E6: 0, E7: 0, E8: 0,
      };
      // Position absolue par axe (façon Positionier-Baustein de LLWin : +1 en droite, -1 en gauche)
      this.axisPositions = [0, 0, 0, 0];
      this.encoderMap = { E1: 0, E2: 1, E3: 2, E4: 3 };

      // État des 2 entrées analogiques 16 bits EX et EY
      this.analog = {
        EX: 0,
        EY: 0,
      };

      // État de l'automate GRAFCET intégré
      this.grafcetStep = 0;

      // État Régulation & Serial Plotter
      this.plotterSetpoint = 500;
      this.plotterBand = 25;
      this.history = []; // Derniers échantillons { ex, ey, sp, m1 }
      this.maxHistory = 140;
      this.plotterPanel = null;
      this.plotterCanvas = null;
      this.monitorLogEl = null;
      this.plotterPaused = false;
      this.thermostatStates = [false, false, false, false];

      // État du Jumeau Numérique Prédictif (Maintenance Prédictive 4.0)
      this.twinBaselineMs = {}; // Clé "M1_RIGHT_E2" -> durée nominale en ms
      this.twinHealthScore = 100;
      this.twinDiagnostic = "CALIBRATION";

      // Passerelle WebSocket vers Serveur SCADA (ft30402 SCADA)
      this.scadaWs = null;
      this.scadaConnected = false;
      this.scadaUrl = "ws://localhost:8402/ws";
      this.scadaSyncTimer = null;
      this.scadaTags = {};
      this.scadaPublishedTags = {};
      this.scadaPendingAcks = [];
      this.scadaGemma = "A1";
      this.scadaEstop = false;

      // Palette flottante Bibliothèque d'Objets Industriels SVG
      this.libraryPanel = null;

      this._toggleAnalog = false;

      // Boucle d'échantillonnage du Plotter (même en mode hors-ligne pour tester)
      setInterval(() => {
        if (this.plotterPanel && !this.plotterPaused) {
          this._pushPlotterSample();
          this._renderPlotterWidget();
        }
      }, 60);

      // Arrêt automatique des moteurs quand on clique sur le bouton STOP rouge de TurboWarp
      if (Scratch.vm && Scratch.vm.runtime) {
        Scratch.vm.runtime.on("PROJECT_STOP_ALL", () => {
          this.stopAllMotors();
        });
      }
    }

    getInfo() {
      return {
        id: "ft30402webserial",
        name: "fischertechnik 30 402",
        color1: COLOR_BASE_1,
        color2: COLOR_BASE_2,
        color3: COLOR_BASE_3,
        menuIconURI: ICON_SVG,
        blockIconURI: ICON_SVG,
        blocks: [
          {
            blockType: Scratch.BlockType.LABEL,
            text: "🔌 Connexion RS-232 (Web Serial)",
          },
          {
            opcode: "connectPort",
            blockType: Scratch.BlockType.COMMAND,
            text: "connecter l'interface 30 402",
          },
          {
            opcode: "disconnectPort",
            blockType: Scratch.BlockType.COMMAND,
            text: "déconnecter l'interface 30 402",
          },
          {
            opcode: "isInterfaceConnected",
            blockType: Scratch.BlockType.BOOLEAN,
            text: "interface 30 402 connectée ?",
          },
          "---",
          {
            blockType: Scratch.BlockType.LABEL,
            text: "🏭 Passerelle Serveur SCADA (WebSocket)",
          },
          {
            opcode: "connectScada",
            blockType: Scratch.BlockType.COMMAND,
            color1: COLOR_SCADA_1,
            color2: COLOR_SCADA_2,
            color3: COLOR_SCADA_3,
            text: "connecter au serveur SCADA [URL]",
            arguments: {
              URL: { type: Scratch.ArgumentType.STRING, defaultValue: "ws://localhost:8402/ws" },
            },
          },
          {
            opcode: "disconnectScada",
            blockType: Scratch.BlockType.COMMAND,
            color1: COLOR_SCADA_1,
            color2: COLOR_SCADA_2,
            color3: COLOR_SCADA_3,
            text: "déconnecter du serveur SCADA",
          },
          {
            opcode: "isScadaConnected",
            blockType: Scratch.BlockType.BOOLEAN,
            color1: COLOR_SCADA_1,
            color2: COLOR_SCADA_2,
            color3: COLOR_SCADA_3,
            text: "serveur SCADA connecté ?",
          },
          {
            opcode: "publishScadaTag",
            blockType: Scratch.BlockType.COMMAND,
            color1: COLOR_SCADA_1,
            color2: COLOR_SCADA_2,
            color3: COLOR_SCADA_3,
            text: "publier tag SCADA [KEY] = [VAL]",
            arguments: {
              KEY: { type: Scratch.ArgumentType.STRING, defaultValue: "TW.Consigne" },
              VAL: { type: Scratch.ArgumentType.STRING, defaultValue: "500" },
            },
          },
          {
            opcode: "getScadaTag",
            blockType: Scratch.BlockType.REPORTER,
            color1: COLOR_SCADA_1,
            color2: COLOR_SCADA_2,
            color3: COLOR_SCADA_3,
            text: "valeur du tag SCADA [KEY]",
            arguments: {
              KEY: { type: Scratch.ArgumentType.STRING, defaultValue: "PLC_PRG.nConsigne" },
            },
          },
          {
            opcode: "isScadaTagTrue",
            blockType: Scratch.BlockType.BOOLEAN,
            color1: COLOR_SCADA_1,
            color2: COLOR_SCADA_2,
            color3: COLOR_SCADA_3,
            text: "le tag SCADA [KEY] est vrai ?",
            arguments: {
              KEY: { type: Scratch.ArgumentType.STRING, defaultValue: "PLC_PRG.bAuto" },
            },
          },
          {
            opcode: "getScadaGemma",
            blockType: Scratch.BlockType.REPORTER,
            color1: COLOR_SCADA_1,
            color2: COLOR_SCADA_2,
            color3: COLOR_SCADA_3,
            text: "mode GEMMA du SCADA",
          },
          {
            opcode: "isScadaEstop",
            blockType: Scratch.BlockType.BOOLEAN,
            color1: COLOR_SCADA_1,
            color2: COLOR_SCADA_2,
            color3: COLOR_SCADA_3,
            text: "arrêt d'urgence SCADA actif ?",
          },
          "---",
          {
            blockType: Scratch.BlockType.LABEL,
            text: "🎨 Bibliothèque d'Objets Industriels (Sprites SVG)",
          },
          {
            opcode: "toggleIndustrialLibrary",
            blockType: Scratch.BlockType.COMMAND,
            color1: COLOR_LIB_1,
            color2: COLOR_LIB_2,
            color3: COLOR_LIB_3,
            text: "bibliothèque d'objets industriels : [STATE]",
            arguments: {
              STATE: { type: Scratch.ArgumentType.STRING, menu: "showHideMenu", defaultValue: "SHOW" },
            },
          },
          {
            opcode: "addIndustrialSprite",
            blockType: Scratch.BlockType.COMMAND,
            color1: COLOR_LIB_1,
            color2: COLOR_LIB_2,
            color3: COLOR_LIB_3,
            text: "ajouter l'objet industriel [OBJ] sur la scène",
            arguments: {
              OBJ: { type: Scratch.ArgumentType.STRING, menu: "industrialObjMenu", defaultValue: "Cuve_Industrielle" },
            },
          },
          "---",
          {
            blockType: Scratch.BlockType.LABEL,
            text: "⚙️ Sorties de base (M1 à M4)",
          },
          {
            opcode: "setMotorDirection",
            blockType: Scratch.BlockType.COMMAND,
            text: "moteur [MOTOR] tourner vers [DIR]",
            arguments: {
              MOTOR: { type: Scratch.ArgumentType.STRING, menu: "motorMenu", defaultValue: "1" },
              DIR: { type: Scratch.ArgumentType.STRING, menu: "directionMenu", defaultValue: "RIGHT" },
            },
          },
          {
            opcode: "runMotorForSeconds",
            blockType: Scratch.BlockType.COMMAND,
            text: "moteur [MOTOR] tourner vers [DIR] pendant [SECS] s",
            arguments: {
              MOTOR: { type: Scratch.ArgumentType.STRING, menu: "motorMenu", defaultValue: "1" },
              DIR: { type: Scratch.ArgumentType.STRING, menu: "directionMenu", defaultValue: "RIGHT" },
              SECS: { type: Scratch.ArgumentType.NUMBER, defaultValue: 1 },
            },
          },
          {
            opcode: "setOutputState",
            blockType: Scratch.BlockType.COMMAND,
            text: "sortie [MOTOR] (lampe / vanne) sur [STATE]",
            arguments: {
              MOTOR: { type: Scratch.ArgumentType.STRING, menu: "motorMenu", defaultValue: "1" },
              STATE: { type: Scratch.ArgumentType.STRING, menu: "onOffMenu", defaultValue: "ON" },
            },
          },
          {
            opcode: "setOutputFromBoolean",
            blockType: Scratch.BlockType.COMMAND,
            text: "mettre la sortie [MOTOR] (lampe / vanne) à [COND]",
            arguments: {
              MOTOR: { type: Scratch.ArgumentType.STRING, menu: "motorMenu", defaultValue: "2" },
              COND: { type: Scratch.ArgumentType.BOOLEAN },
            },
          },
          {
            opcode: "blinkOutputWhileBoolean",
            blockType: Scratch.BlockType.COMMAND,
            text: "faire clignoter la sortie [MOTOR] tant que [COND] (rythme [SPEED])",
            arguments: {
              MOTOR: { type: Scratch.ArgumentType.STRING, menu: "motorMenu", defaultValue: "4" },
              COND: { type: Scratch.ArgumentType.BOOLEAN },
              SPEED: { type: Scratch.ArgumentType.STRING, menu: "blinkSpeedMenu", defaultValue: "NORMAL" },
            },
          },
          {
            opcode: "setOutputBlinkMode",
            blockType: Scratch.BlockType.COMMAND,
            text: "clignoteur sur la sortie [MOTOR] : [BLINK_MODE]",
            arguments: {
              MOTOR: { type: Scratch.ArgumentType.STRING, menu: "motorMenu", defaultValue: "4" },
              BLINK_MODE: { type: Scratch.ArgumentType.STRING, menu: "blinkModeMenu", defaultValue: "NORMAL" },
            },
          },
          {
            opcode: "isMotorRunning",
            blockType: Scratch.BlockType.BOOLEAN,
            text: "le moteur [MOTOR] tourne ?",
            arguments: {
              MOTOR: { type: Scratch.ArgumentType.STRING, menu: "motorMenu", defaultValue: "1" },
            },
          },
          {
            opcode: "stopMotor",
            blockType: Scratch.BlockType.COMMAND,
            text: "arrêter le moteur [MOTOR]",
            arguments: {
              MOTOR: { type: Scratch.ArgumentType.STRING, menu: "motorMenu", defaultValue: "1" },
            },
          },
          {
            opcode: "stopAllMotors",
            blockType: Scratch.BlockType.COMMAND,
            text: "arrêter tous les moteurs (M1 à M4)",
          },
          "---",
          {
            blockType: Scratch.BlockType.LABEL,
            text: "🔘 Capteurs & Entrées (E1-E8, EX, EY)",
          },
          {
            opcode: "whenInputPressed",
            blockType: Scratch.BlockType.HAT,
            text: "quand l'entrée [INPUT] est [STATE]",
            arguments: {
              INPUT: { type: Scratch.ArgumentType.STRING, menu: "inputMenu", defaultValue: "E1" },
              STATE: { type: Scratch.ArgumentType.STRING, menu: "inputStateMenu", defaultValue: "PRESSED" },
            },
          },
          {
            opcode: "isInputActive",
            blockType: Scratch.BlockType.BOOLEAN,
            text: "l'entrée [INPUT] est pressée ?",
            arguments: {
              INPUT: { type: Scratch.ArgumentType.STRING, menu: "inputMenu", defaultValue: "E1" },
            },
          },
          {
            opcode: "getAnalogValue",
            blockType: Scratch.BlockType.REPORTER,
            text: "valeur analogique [CHANNEL]",
            arguments: {
              CHANNEL: { type: Scratch.ArgumentType.STRING, menu: "analogMenu", defaultValue: "EX" },
            },
          },
          {
            opcode: "getBinaryInputs",
            blockType: Scratch.BlockType.REPORTER,
            text: "octet des entrées E8..E1 (en binaire)",
          },
          "---",
          {
            blockType: Scratch.BlockType.LABEL,
            text: "🛠️ Modules Mécatroniques (Moteur + Capteurs)",
          },
          {
            opcode: "controlMotorTwoButtons",
            blockType: Scratch.BlockType.COMMAND,
            color1: COLOR_MECA_1,
            color2: COLOR_MECA_2,
            color3: COLOR_MECA_3,
            text: "piloter [MOTOR] avec boutons [BTN_R] (droite) et [BTN_L] (gauche)",
            arguments: {
              MOTOR: { type: Scratch.ArgumentType.STRING, menu: "motorMenu", defaultValue: "1" },
              BTN_R: { type: Scratch.ArgumentType.STRING, menu: "inputMenu", defaultValue: "E1" },
              BTN_L: { type: Scratch.ArgumentType.STRING, menu: "inputMenu", defaultValue: "E2" },
            },
          },
          {
            opcode: "controlMotorButtonsAndLimits",
            blockType: Scratch.BlockType.COMMAND,
            color1: COLOR_MECA_1,
            color2: COLOR_MECA_2,
            color3: COLOR_MECA_3,
            text: "piloter [MOTOR] boutons [BTN_R]/[BTN_L] avec fins de course [LIM_R]/[LIM_L]",
            arguments: {
              MOTOR: { type: Scratch.ArgumentType.STRING, menu: "motorMenu", defaultValue: "1" },
              BTN_R: { type: Scratch.ArgumentType.STRING, menu: "inputMenu", defaultValue: "E1" },
              BTN_L: { type: Scratch.ArgumentType.STRING, menu: "inputMenu", defaultValue: "E2" },
              LIM_R: { type: Scratch.ArgumentType.STRING, menu: "inputMenu", defaultValue: "E3" },
              LIM_L: { type: Scratch.ArgumentType.STRING, menu: "inputMenu", defaultValue: "E4" },
            },
          },
          {
            opcode: "runMotorUntilInput",
            blockType: Scratch.BlockType.COMMAND,
            color1: COLOR_MECA_1,
            color2: COLOR_MECA_2,
            color3: COLOR_MECA_3,
            text: "moteur [MOTOR] vers [DIR] jusqu'au capteur [INPUT] (max [TIMEOUT] s)",
            arguments: {
              MOTOR: { type: Scratch.ArgumentType.STRING, menu: "motorMenu", defaultValue: "1" },
              DIR: { type: Scratch.ArgumentType.STRING, menu: "directionMenu", defaultValue: "RIGHT" },
              INPUT: { type: Scratch.ArgumentType.STRING, menu: "inputMenu", defaultValue: "E1" },
              TIMEOUT: { type: Scratch.ArgumentType.NUMBER, defaultValue: 5 },
            },
          },
          {
            opcode: "runPistonCycle",
            blockType: Scratch.BlockType.COMMAND,
            color1: COLOR_MECA_1,
            color2: COLOR_MECA_2,
            color3: COLOR_MECA_3,
            text: "cycle aller-retour [MOTOR] : aller jusqu'à [IN_FWD] puis revenir à [IN_BACK] (pause [PAUSE] s)",
            arguments: {
              MOTOR: { type: Scratch.ArgumentType.STRING, menu: "motorMenu", defaultValue: "1" },
              IN_FWD: { type: Scratch.ArgumentType.STRING, menu: "inputMenu", defaultValue: "E5" },
              IN_BACK: { type: Scratch.ArgumentType.STRING, menu: "inputMenu", defaultValue: "E4" },
              PAUSE: { type: Scratch.ArgumentType.NUMBER, defaultValue: 0.5 },
            },
          },
          {
            opcode: "servoMotorToAnalog",
            blockType: Scratch.BlockType.COMMAND,
            color1: COLOR_MECA_1,
            color2: COLOR_MECA_2,
            color3: COLOR_MECA_3,
            text: "servomoteur : amener [MOTOR] à la position [CHANNEL] = [TARGET] (tolérance [TOL])",
            arguments: {
              MOTOR: { type: Scratch.ArgumentType.STRING, menu: "motorMenu", defaultValue: "1" },
              CHANNEL: { type: Scratch.ArgumentType.STRING, menu: "analogMenu", defaultValue: "EX" },
              TARGET: { type: Scratch.ArgumentType.NUMBER, defaultValue: 500 },
              TOL: { type: Scratch.ArgumentType.NUMBER, defaultValue: 25 },
            },
          },
          {
            opcode: "runMotorForPulses",
            blockType: Scratch.BlockType.COMMAND,
            color1: COLOR_MECA_1,
            color2: COLOR_MECA_2,
            color3: COLOR_MECA_3,
            text: "moteur [MOTOR] vers [DIR] pendant [PULSES] impulsions sur [INPUT]",
            arguments: {
              MOTOR: { type: Scratch.ArgumentType.STRING, menu: "motorMenu", defaultValue: "1" },
              DIR: { type: Scratch.ArgumentType.STRING, menu: "directionMenu", defaultValue: "RIGHT" },
              PULSES: { type: Scratch.ArgumentType.NUMBER, defaultValue: 5 },
              INPUT: { type: Scratch.ArgumentType.STRING, menu: "inputMenu", defaultValue: "E1" },
            },
          },
          {
            opcode: "getPulseCount",
            blockType: Scratch.BlockType.REPORTER,
            color1: COLOR_MECA_1,
            color2: COLOR_MECA_2,
            color3: COLOR_MECA_3,
            text: "compteur d'impulsions sur [INPUT]",
            arguments: {
              INPUT: { type: Scratch.ArgumentType.STRING, menu: "inputMenu", defaultValue: "E1" },
            },
          },
          {
            opcode: "resetPulseCount",
            blockType: Scratch.BlockType.COMMAND,
            color1: COLOR_MECA_1,
            color2: COLOR_MECA_2,
            color3: COLOR_MECA_3,
            text: "remettre à zéro le compteur d'impulsions [INPUT]",
            arguments: {
              INPUT: { type: Scratch.ArgumentType.STRING, menu: "inputMenu", defaultValue: "E1" },
            },
          },
          {
            opcode: "homeAxisLLWin",
            blockType: Scratch.BlockType.COMMAND,
            color1: COLOR_MECA_1,
            color2: COLOR_MECA_2,
            color3: COLOR_MECA_3,
            text: "prise d'origine axe [MOTOR] (sens [DIR] jusqu'à [LIMIT], codeur [ENCODER])",
            arguments: {
              MOTOR: { type: Scratch.ArgumentType.STRING, menu: "motorMenu", defaultValue: "1" },
              DIR: { type: Scratch.ArgumentType.STRING, menu: "directionMenu", defaultValue: "LEFT" },
              LIMIT: { type: Scratch.ArgumentType.STRING, menu: "inputMenu", defaultValue: "E2" },
              ENCODER: { type: Scratch.ArgumentType.STRING, menu: "inputMenu", defaultValue: "E1" },
            },
          },
          {
            opcode: "moveAxisToPulsePosition",
            blockType: Scratch.BlockType.COMMAND,
            color1: COLOR_MECA_1,
            color2: COLOR_MECA_2,
            color3: COLOR_MECA_3,
            text: "amener axe [MOTOR] (codeur [ENCODER]) à la position absolue [TARGET] impulsions",
            arguments: {
              MOTOR: { type: Scratch.ArgumentType.STRING, menu: "motorMenu", defaultValue: "1" },
              ENCODER: { type: Scratch.ArgumentType.STRING, menu: "inputMenu", defaultValue: "E1" },
              TARGET: { type: Scratch.ArgumentType.NUMBER, defaultValue: 10 },
            },
          },
          {
            opcode: "getAxisPulsePosition",
            blockType: Scratch.BlockType.REPORTER,
            color1: COLOR_MECA_1,
            color2: COLOR_MECA_2,
            color3: COLOR_MECA_3,
            text: "position absolue de l'axe [MOTOR] (en impulsions)",
            arguments: {
              MOTOR: { type: Scratch.ArgumentType.STRING, menu: "motorMenu", defaultValue: "1" },
            },
          },
          "---",
          {
            blockType: Scratch.BlockType.LABEL,
            text: "📈 Régulation & Serial Plotter",
          },
          {
            opcode: "toggleSerialPlotter",
            blockType: Scratch.BlockType.COMMAND,
            color1: COLOR_REG_1,
            color2: COLOR_REG_2,
            color3: COLOR_REG_3,
            text: "Moniteur & Traceur Série (Plotter) : [VISIBLE]",
            arguments: {
              VISIBLE: { type: Scratch.ArgumentType.STRING, menu: "showHideMenu", defaultValue: "SHOW" },
            },
          },
          {
            opcode: "setPlotterSetpoint",
            blockType: Scratch.BlockType.COMMAND,
            color1: COLOR_REG_1,
            color2: COLOR_REG_2,
            color3: COLOR_REG_3,
            text: "tracer la consigne [VAL] (tolérance ± [BAND]) sur le Plotter",
            arguments: {
              VAL: { type: Scratch.ArgumentType.NUMBER, defaultValue: 500 },
              BAND: { type: Scratch.ArgumentType.NUMBER, defaultValue: 25 },
            },
          },
          {
            opcode: "regulateThermostat",
            blockType: Scratch.BlockType.COMMAND,
            color1: COLOR_REG_1,
            color2: COLOR_REG_2,
            color3: COLOR_REG_3,
            text: "régulateur Thermostat (TOR) sur [MOTOR] : capteur [CHANNEL] consigne [TARGET] hystérésis [HYST]",
            arguments: {
              MOTOR: { type: Scratch.ArgumentType.STRING, menu: "motorMenu", defaultValue: "1" },
              CHANNEL: { type: Scratch.ArgumentType.STRING, menu: "analogMenu", defaultValue: "EX" },
              TARGET: { type: Scratch.ArgumentType.NUMBER, defaultValue: 500 },
              HYST: { type: Scratch.ArgumentType.NUMBER, defaultValue: 25 },
            },
          },
          {
            opcode: "regulateThreePoint",
            blockType: Scratch.BlockType.COMMAND,
            color1: COLOR_REG_1,
            color2: COLOR_REG_2,
            color3: COLOR_REG_3,
            text: "régulateur Position (3-Points) sur [MOTOR] : capteur [CHANNEL] consigne [TARGET] zone morte [DEADBAND]",
            arguments: {
              MOTOR: { type: Scratch.ArgumentType.STRING, menu: "motorMenu", defaultValue: "1" },
              CHANNEL: { type: Scratch.ArgumentType.STRING, menu: "analogMenu", defaultValue: "EX" },
              TARGET: { type: Scratch.ArgumentType.NUMBER, defaultValue: 500 },
              DEADBAND: { type: Scratch.ArgumentType.NUMBER, defaultValue: 20 },
            },
          },
          {
            opcode: "regulateMasterSlave",
            blockType: Scratch.BlockType.COMMAND,
            color1: COLOR_REG_1,
            color2: COLOR_REG_2,
            color3: COLOR_REG_3,
            text: "télémanipulateur : moteur [MOTOR] (capteur EX) recopie le volant EY (zone morte [DEADBAND])",
            arguments: {
              MOTOR: { type: Scratch.ArgumentType.STRING, menu: "motorMenu", defaultValue: "1" },
              DEADBAND: { type: Scratch.ArgumentType.NUMBER, defaultValue: 20 },
            },
          },
          "---",
          {
            blockType: Scratch.BlockType.LABEL,
            text: "🔮 Jumeau Numérique Prédictif (Industrie 4.0)",
          },
          {
            opcode: "runPredictiveTwinMove",
            blockType: Scratch.BlockType.COMMAND,
            color1: COLOR_REG_1,
            color2: COLOR_REG_2,
            color3: COLOR_REG_3,
            text: "déplacer [MOTOR] vers [DIR] jusqu'à [INPUT] avec surveillance prédictive",
            arguments: {
              MOTOR: { type: Scratch.ArgumentType.STRING, menu: "motorMenu", defaultValue: "1" },
              DIR: { type: Scratch.ArgumentType.STRING, menu: "directionMenu", defaultValue: "RIGHT" },
              INPUT: { type: Scratch.ArgumentType.STRING, menu: "inputMenu", defaultValue: "E2" },
            },
          },
          {
            opcode: "resetPredictiveTwin",
            blockType: Scratch.BlockType.COMMAND,
            color1: COLOR_REG_1,
            color2: COLOR_REG_2,
            color3: COLOR_REG_3,
            text: "réinitialiser l'apprentissage du Jumeau Numérique",
          },
          {
            opcode: "getTwinHealthScore",
            blockType: Scratch.BlockType.REPORTER,
            color1: COLOR_REG_1,
            color2: COLOR_REG_2,
            color3: COLOR_REG_3,
            text: "santé mécanique du Jumeau Numérique (%)",
          },
          {
            opcode: "getTwinDiagnostic",
            blockType: Scratch.BlockType.REPORTER,
            color1: COLOR_REG_1,
            color2: COLOR_REG_2,
            color3: COLOR_REG_3,
            text: "diagnostic prédictif (NOMINAL / FRICTION / BLOCAGE)",
          },
          "---",
          {
            blockType: Scratch.BlockType.LABEL,
            text: "📊 Automate Séquentiel (GRAFCET)",
          },
          {
            opcode: "whenGrafcetStep",
            blockType: Scratch.BlockType.HAT,
            color1: COLOR_GRAF_1,
            color2: COLOR_GRAF_2,
            color3: COLOR_GRAF_3,
            text: "quand le GRAFCET est à l'étape [STEP]",
            arguments: {
              STEP: { type: Scratch.ArgumentType.NUMBER, defaultValue: 0 },
            },
          },
          {
            opcode: "grafcetTransitionTo",
            blockType: Scratch.BlockType.COMMAND,
            color1: COLOR_GRAF_1,
            color2: COLOR_GRAF_2,
            color3: COLOR_GRAF_3,
            text: "si [COND] franchir la transition vers l'étape [NEXT_STEP]",
            arguments: {
              COND: { type: Scratch.ArgumentType.BOOLEAN },
              NEXT_STEP: { type: Scratch.ArgumentType.NUMBER, defaultValue: 1 },
            },
          },
          {
            opcode: "setGrafcetStep",
            blockType: Scratch.BlockType.COMMAND,
            color1: COLOR_GRAF_1,
            color2: COLOR_GRAF_2,
            color3: COLOR_GRAF_3,
            text: "initialiser le GRAFCET à l'étape [STEP] (et couper moteurs)",
            arguments: {
              STEP: { type: Scratch.ArgumentType.NUMBER, defaultValue: 0 },
            },
          },
          {
            opcode: "getGrafcetStep",
            blockType: Scratch.BlockType.REPORTER,
            color1: COLOR_GRAF_1,
            color2: COLOR_GRAF_2,
            color3: COLOR_GRAF_3,
            text: "étape active du GRAFCET",
          },
        ],
        menus: {
          motorMenu: {
            acceptReporters: true,
            items: [
              { text: "M1", value: "1" },
              { text: "M2", value: "2" },
              { text: "M3", value: "3" },
              { text: "M4", value: "4" },
            ],
          },
          directionMenu: {
            acceptReporters: false,
            items: [
              { text: "la droite (sens 1)", value: "RIGHT" },
              { text: "la gauche (sens 2)", value: "LEFT" },
              { text: "arrêt", value: "STOP" },
              { text: "frein", value: "BRAKE" },
            ],
          },
          onOffMenu: {
            acceptReporters: true,
            items: [
              { text: "MARCHE", value: "ON" },
              { text: "ARRÊT", value: "OFF" },
            ],
          },
          blinkSpeedMenu: {
            acceptReporters: false,
            items: [
              { text: "normal (2 clign./s)", value: "NORMAL" },
              { text: "rapide (4 clign./s)", value: "FAST" },
              { text: "lent (1 clign./s)", value: "SLOW" },
            ],
          },
          blinkModeMenu: {
            acceptReporters: false,
            items: [
              { text: "CLIGNOTER (normal)", value: "NORMAL" },
              { text: "CLIGNOTER (rapide)", value: "FAST" },
              { text: "CLIGNOTER (lent)", value: "SLOW" },
              { text: "ARRÊT", value: "OFF" },
            ],
          },
          showHideMenu: {
            acceptReporters: false,
            items: [
              { text: "AFFICHER", value: "SHOW" },
              { text: "MASQUER", value: "HIDE" },
            ],
          },
          inputMenu: {
            acceptReporters: true,
            items: ["E1", "E2", "E3", "E4", "E5", "E6", "E7", "E8"],
          },
          inputStateMenu: {
            acceptReporters: false,
            items: [
              { text: "pressée (active)", value: "PRESSED" },
              { text: "relâchée (inactive)", value: "RELEASED" },
            ],
          },
          analogMenu: {
            acceptReporters: true,
            items: ["EX", "EY"],
          },
          industrialObjMenu: {
            acceptReporters: true,
            items: [
              { text: "🛢️ Cuve Industrielle (6 costumes)", value: "Cuve_Industrielle" },
              { text: "🔻 Trémie / Silo (4 costumes)", value: "Tremie_Silo" },
              { text: "⚙️ Pompe Centrifuge (4 costumes)", value: "Pompe_Centrifuge" },
              { text: "🚰 Vanne Industrielle (3 costumes)", value: "Vanne_Industrielle" },
              { text: "🌀 Agitateur (3 costumes)", value: "Agitateur" },
              { text: "〰️ Tuyau Droit (3 costumes)", value: "Tuyau_Droit" },
              { text: "↪️ Tuyau Coude (3 costumes)", value: "Tuyau_Coude" },
              { text: "🛤️ Convoyeur FT (3 costumes)", value: "Convoyeur_FT" },
              { text: "🚧 Barrière Parking (3 costumes)", value: "Barriere_Parking" },
              { text: "🛗 Ascenseur FT (3 costumes)", value: "Ascenseur_FT" },
              { text: "↔️ Vérin Linéaire (2 costumes)", value: "Verin_Lineaire" },
              { text: "📡 Capteur TOR (2 costumes)", value: "Capteur_TOR" },
              { text: "⚡ Moteur FT M1-M4 (4 costumes)", value: "Moteur_FT_M1_M4" },
              { text: "🚨 Voyant Alarme (4 costumes)", value: "Voyant_Alarme" },
              { text: "🛑 Bouton Urgence E-Stop (2 costumes)", value: "Bouton_Urgence_ESTOP" },
              { text: "🧭 Jauge Analogique (5 costumes)", value: "Jauge_Analogique" },
            ],
          },
        },
      };
    }

    // --- Gestion Web Serial ---

    async _requestPortWithFallback() {
      if (!("serial" in navigator)) {
        alert(
          "Web Serial n'est pas supporté par ce navigateur. Utilisez Google Chrome, Microsoft Edge ou TurboWarp Desktop."
        );
        return null;
      }

      try {
        return await navigator.serial.requestPort();
      } catch (err) {
        if (err.name === "NotFoundError") {
          return null;
        }
        return await this._showPermissionButtonOverlay();
      }
    }

    _showPermissionButtonOverlay() {
      return new Promise((resolve) => {
        const overlay = document.createElement("div");
        overlay.style.cssText = `
          position: fixed; inset: 0; background: rgba(15, 23, 42, 0.6);
          display: flex; align-items: center; justify-content: center; z-index: 999999;
          font-family: sans-serif;
        `;

        const card = document.createElement("div");
        card.style.cssText = `
          background: white; padding: 24px 32px; border-radius: 12px;
          box-shadow: 0 10px 30px rgba(0,0,0,0.3); text-align: center; max-width: 400px;
          border-top: 6px solid #2E6B9E;
        `;

        const title = document.createElement("h3");
        title.textContent = "Connexion fischertechnik 30 402";
        title.style.margin = "0 0 12px 0";

        const desc = document.createElement("p");
        desc.textContent =
          "Cliquez sur le bouton ci-dessous puis choisissez votre adaptateur USB-Série (ex: COM20) :";
        desc.style.cssText = "color: #444; font-size: 14px; margin-bottom: 20px;";

        const btn = document.createElement("button");
        btn.textContent = "🔌 Choisir le port série (COM)";
        btn.style.cssText = `
          background: #2E6B9E; color: white; border: none; padding: 12px 20px;
          font-size: 15px; font-weight: bold; border-radius: 6px; cursor: pointer;
          margin-right: 8px;
        `;

        const cancelBtn = document.createElement("button");
        cancelBtn.textContent = "Annuler";
        cancelBtn.style.cssText = `
          background: #eee; color: #333; border: none; padding: 12px 16px;
          font-size: 14px; border-radius: 6px; cursor: pointer;
        `;

        btn.onclick = async () => {
          try {
            const port = await navigator.serial.requestPort();
            document.body.removeChild(overlay);
            resolve(port);
          } catch (e) {
            document.body.removeChild(overlay);
            resolve(null);
          }
        };

        cancelBtn.onclick = () => {
          document.body.removeChild(overlay);
          resolve(null);
        };

        card.appendChild(title);
        card.appendChild(desc);
        card.appendChild(btn);
        card.appendChild(cancelBtn);
        overlay.appendChild(card);
        document.body.appendChild(overlay);
      });
    }

    async connectPort() {
      if (this.isConnected) return;

      const port = await this._requestPortWithFallback();
      if (!port) return;

      try {
        await port.open({
          baudRate: 9600,
          dataBits: 8,
          stopBits: 1,
          parity: "none",
          flowControl: "none",
        });

        this.port = port;
        this.writer = port.writable.getWriter();
        this.reader = port.readable.getReader();
        this.isConnected = true;

        this._startPollingLoop();
      } catch (err) {
        console.error("Erreur d'ouverture du port 30 402 :", err);
        alert("Impossible d'ouvrir le port série : " + err.message);
        await this.disconnectPort();
      }
    }

    async disconnectPort() {
      this.isPolling = false;
      this.motors = [MOTOR_STOP, MOTOR_STOP, MOTOR_STOP, MOTOR_STOP];

      try {
        if (this.writer) {
          await this.writer.write(new Uint8Array([CMD_ONLY_DIGITAL, 0x00]));
          this.writer.releaseLock();
        }
      } catch (_) {}

      try {
        if (this.reader) {
          await this.reader.cancel();
          this.reader.releaseLock();
        }
      } catch (_) {}

      try {
        if (this.port) {
          await this.port.close();
        }
      } catch (_) {}

      this.writer = null;
      this.reader = null;
      this.port = null;
      this.isConnected = false;
    }

    _computeMotorStates() {
      const now = performance.now();
      const out = [0, 0, 0, 0];
      for (let i = 0; i < 4; i++) {
        let state = this.motors[i];
        const period = this.blinkPeriodsMs[i];
        if (period > 0) {
          // Clignotement automatique non-bloquant (50% allumé, 50% éteint)
          const phaseOn = Math.floor(now / (period / 2)) % 2 === 0;
          state = phaseOn ? MOTOR_RIGHT : MOTOR_STOP;
        }
        out[i] = state & 0b11;
      }
      return out;
    }

    _buildMotorByte() {
      const states = this._computeMotorStates();
      let byte = 0;
      for (let i = 0; i < 4; i++) {
        byte |= (states[i] & 0b11) << (i * 2);
      }
      return byte;
    }

    async _readBytesWithTimeout(expectedCount, timeoutMs = 150) {
      const buffer = new Uint8Array(expectedCount);
      let offset = 0;
      const startTime = performance.now();

      while (offset < expectedCount) {
        if (performance.now() - startTime > timeoutMs) {
          return null;
        }

        const timeoutPromise = new Promise((resolve) =>
          setTimeout(() => resolve({ timeout: true }), timeoutMs)
        );
        const readResult = await Promise.race([
          this.reader.read(),
          timeoutPromise,
        ]);

        if (readResult.timeout || readResult.done) {
          return null;
        }

        const chunk = readResult.value;
        if (chunk) {
          for (let i = 0; i < chunk.length && offset < expectedCount; i++) {
            buffer[offset++] = chunk[i];
          }
        }
      }
      return buffer;
    }

    async _startPollingLoop() {
      if (this.isPolling) return;
      this.isPolling = true;

      while (this.isPolling && this.isConnected && this.writer && this.reader) {
        try {
          const channel = this._toggleAnalog ? "EX" : "EY";
          this._toggleAnalog = !this._toggleAnalog;

          const cmd = channel === "EX" ? CMD_READ_EX : CMD_READ_EY;
          const motorByte = this._buildMotorByte();

          await this.writer.write(new Uint8Array([cmd, motorByte]));
          const resp = await this._readBytesWithTimeout(3, 150);

          if (resp && resp.length === 3) {
            this.digitalByte = resp[0];
            for (let i = 0; i < 8; i++) {
              const key = `E${i + 1}`;
              const current = Boolean(this.digitalByte & (1 << i));
              if (current && !this.prevInputs[key]) {
                this.pulseCounts[key] = (this.pulseCounts[key] || 0) + 1;
                const mappedMotor = this.encoderMap[key];
                if (mappedMotor !== undefined) {
                  const dir = this.motors[mappedMotor];
                  if (dir === MOTOR_LEFT) {
                    this.axisPositions[mappedMotor] -= 1;
                  } else {
                    this.axisPositions[mappedMotor] += 1;
                  }
                }
              }
              this.prevInputs[key] = current;
              this.inputs[key] = current;
            }
            this.analog[channel] = (resp[1] << 8) | resp[2];
          }
        } catch (err) {
          console.warn("Erreur de communication avec le 30 402 :", err);
          if (err.name === "NetworkError" || err.name === "InvalidStateError") {
            await this.disconnectPort();
            break;
          }
        }

        await new Promise((r) => setTimeout(r, 45));
      }
    }

    // --- Utilitaires internes ---

    _parseMotorIndex(motorArg) {
      const str = String(motorArg).toUpperCase().replace("M", "").trim();
      const idx = parseInt(str, 10) - 1;
      return idx >= 0 && idx < 4 ? idx : 0;
    }

    _parseDirection(dirArg) {
      const d = String(dirArg).toUpperCase();
      if (d === "RIGHT" || d === "DROITE" || d === "1") return MOTOR_RIGHT;
      if (d === "LEFT" || d === "GAUCHE" || d === "2") return MOTOR_LEFT;
      if (d === "BRAKE" || d === "FREIN" || d === "3") return MOTOR_BRAKE;
      return MOTOR_STOP;
    }

    _normalizeInputName(inputArg) {
      const str = String(inputArg).toUpperCase().trim();
      if (str.startsWith("E")) return str;
      const num = parseInt(str, 10);
      if (num >= 1 && num <= 8) return `E${num}`;
      return "E1";
    }

    // --- Blocs de Base ---

    isInterfaceConnected() {
      return this.isConnected || this.scadaConnected;
    }

    // --- Passerelle Serveur SCADA (WebSocket 20 Hz bidirectionnelle) ---

    _parseScadaValue(raw) {
      if (typeof raw === "boolean" || typeof raw === "number") return raw;
      const s = String(raw ?? "").trim();
      if (s.toLowerCase() === "true") return true;
      if (s.toLowerCase() === "false") return false;
      if (s !== "" && !Number.isNaN(Number(s))) return Number(s);
      return s;
    }

    async connectScada(args) {
      const url = String((args && args.URL) || this.scadaUrl || "ws://localhost:8402/ws").trim();
      this.scadaUrl = url;

      // Ferme une éventuelle connexion WebSocket précédente
      this.disconnectScada();

      // Si le port série local était ouvert, on évite le double pilotage
      if (this.isConnected) {
        await this.disconnectPort();
      }

      return new Promise((resolve) => {
        let settled = false;
        const finish = () => {
          if (!settled) {
            settled = true;
            resolve();
          }
        };

        try {
          const ws = new WebSocket(url);
          this.scadaWs = ws;

          const timeout = setTimeout(finish, 2500);

          ws.onopen = () => {
            clearTimeout(timeout);
            this.scadaConnected = true;
            try {
              ws.send(JSON.stringify({ type: "hello", name: "TurboWarp (Scratch)", role: "plc" }));
            } catch (_) {}

            if (this.scadaSyncTimer) clearInterval(this.scadaSyncTimer);
            this.scadaSyncTimer = setInterval(() => this._sendScadaSync(), 50);
            this._sendScadaSync();
            finish();
          };

          ws.onmessage = (ev) => {
            try {
              const msg = JSON.parse(ev.data);
              if ((msg.type === "state" || msg.type === "hello") && msg.data) {
                this._onScadaSnapshot(msg.data);
              }
            } catch (_) {}
          };

          ws.onerror = () => {
            clearTimeout(timeout);
            finish();
          };

          ws.onclose = () => {
            clearTimeout(timeout);
            if (this.scadaWs === ws) {
              this.scadaConnected = false;
              this.scadaWs = null;
              if (this.scadaSyncTimer) {
                clearInterval(this.scadaSyncTimer);
                this.scadaSyncTimer = null;
              }
            }
            finish();
          };
        } catch (err) {
          console.error("Erreur connexion SCADA WebSocket :", err);
          finish();
        }
      });
    }

    disconnectScada() {
      if (this.scadaSyncTimer) {
        clearInterval(this.scadaSyncTimer);
        this.scadaSyncTimer = null;
      }
      if (this.scadaWs) {
        try {
          if (this.scadaWs.readyState === WebSocket.OPEN) {
            this.scadaWs.send(JSON.stringify({ type: "plc_sync", motors: [0, 0, 0, 0] }));
          }
          this.scadaWs.close();
        } catch (_) {}
        this.scadaWs = null;
      }
      this.scadaConnected = false;
      this.motors = [MOTOR_STOP, MOTOR_STOP, MOTOR_STOP, MOTOR_STOP];
    }

    isScadaConnected() {
      return this.scadaConnected;
    }

    _onScadaSnapshot(snap) {
      if (!snap) return;

      // 1. Synchronise E1..E8 + compteurs d'impulsions / encodeurs
      if (snap.inputs) {
        let mask = 0;
        for (let i = 0; i < 8; i++) {
          const key = `E${i + 1}`;
          const current = Boolean(snap.inputs[key]);
          if (current) mask |= (1 << i);
          if (current && !this.prevInputs[key]) {
            this.pulseCounts[key] = (this.pulseCounts[key] || 0) + 1;
            const mappedMotor = this.encoderMap[key];
            if (mappedMotor !== undefined) {
              const dir = this.motors[mappedMotor];
              if (dir === MOTOR_LEFT) {
                this.axisPositions[mappedMotor] -= 1;
              } else {
                this.axisPositions[mappedMotor] += 1;
              }
            }
          }
          this.prevInputs[key] = current;
          this.inputs[key] = current;
        }
        this.digitalByte = mask;
      }

      // 2. Synchronise EX / EY
      if (snap.analog) {
        if (snap.analog.EX !== undefined) this.analog.EX = Number(snap.analog.EX) || 0;
        if (snap.analog.EY !== undefined) this.analog.EY = Number(snap.analog.EY) || 0;
      }

      // 3. Synchronise GEMMA / E-Stop / Tags
      if (snap.gemma) this.scadaGemma = String(snap.gemma);
      this.scadaEstop = Boolean(snap.estop);
      if (snap.tags && typeof snap.tags === "object") {
        this.scadaTags = { ...snap.tags };
      }

      // 4. Consomme les écritures SCADA/Recettes/Synoptique destinées à l'automate
      if (snap.pending_plc_writes && typeof snap.pending_plc_writes === "object") {
        const keys = Object.keys(snap.pending_plc_writes);
        if (keys.length > 0) {
          for (const k of keys) {
            const val = snap.pending_plc_writes[k];
            this.scadaTags[k] = val;
            if (k in this.scadaPublishedTags) {
              this.scadaPublishedTags[k] = val;
            }
            if (!this.scadaPendingAcks.includes(k)) {
              this.scadaPendingAcks.push(k);
            }
          }
        }
      }
    }

    _sendScadaSync() {
      if (!this.scadaWs || this.scadaWs.readyState !== WebSocket.OPEN) return;
      const payload = {
        type: "plc_sync",
        motors: this._computeMotorStates(),
        tags: {
          ...this.scadaPublishedTags,
          "TW.GrafcetStep": this.grafcetStep,
          "TW.TwinHealth": this.twinHealthScore,
        },
      };
      if (this.scadaPendingAcks.length > 0) {
        payload.ack_writes = this.scadaPendingAcks.splice(0);
      }
      try {
        this.scadaWs.send(JSON.stringify(payload));
      } catch (_) {}
    }

    publishScadaTag(args) {
      const key = String((args && args.KEY) || "").trim();
      if (!key) return;
      const val = this._parseScadaValue(args.VAL);
      this.scadaPublishedTags[key] = val;
      this.scadaTags[key] = val;
      if (this.scadaWs && this.scadaWs.readyState === WebSocket.OPEN) {
        try {
          this.scadaWs.send(JSON.stringify({ type: "plc_sync", tags: { [key]: val } }));
        } catch (_) {}
      }
    }

    getScadaTag(args) {
      const key = String((args && args.KEY) || "").trim();
      if (!key) return "";
      if (key in this.scadaTags) return this.scadaTags[key];
      if (key in this.scadaPublishedTags) return this.scadaPublishedTags[key];
      return "";
    }

    isScadaTagTrue(args) {
      const v = this.getScadaTag(args);
      if (typeof v === "boolean") return v;
      if (typeof v === "number") return v !== 0;
      const s = String(v).toLowerCase().trim();
      return s === "true" || s === "1" || s === "on" || s === "oui";
    }

    getScadaGemma() {
      return this.scadaGemma || "A1";
    }

    isScadaEstop() {
      return Boolean(this.scadaEstop);
    }

    setMotorDirection(args) {
      const idx = this._parseMotorIndex(args.MOTOR);
      this.blinkPeriodsMs[idx] = 0;
      this.motors[idx] = this._parseDirection(args.DIR);
    }

    async runMotorForSeconds(args) {
      const idx = this._parseMotorIndex(args.MOTOR);
      const dir = this._parseDirection(args.DIR);
      const secs = Math.max(0, Number(args.SECS) || 0);

      this.blinkPeriodsMs[idx] = 0;
      this.motors[idx] = dir;
      await new Promise((r) => setTimeout(r, secs * 1000));
      this.motors[idx] = MOTOR_STOP;
    }

    setOutputState(args) {
      const idx = this._parseMotorIndex(args.MOTOR);
      this.blinkPeriodsMs[idx] = 0;
      const state = String(args.STATE).toUpperCase().trim();
      const isOn =
        args.STATE === true ||
        state === "ON" ||
        state === "MARCHE" ||
        state === "TRUE" ||
        state === "VRAI" ||
        state === "1";
      this.motors[idx] = isOn ? MOTOR_RIGHT : MOTOR_STOP;
    }

    setOutputFromBoolean(args) {
      const idx = this._parseMotorIndex(args.MOTOR);
      this.blinkPeriodsMs[idx] = 0;
      this.motors[idx] = Boolean(args.COND) ? MOTOR_RIGHT : MOTOR_STOP;
    }

    _speedToPeriodMs(speedArg) {
      const s = String(speedArg).toUpperCase();
      if (s === "FAST" || s === "RAPIDE") return 250; // 4 Hz
      if (s === "SLOW" || s === "LENT") return 900;   // ~1 Hz
      return 480;                                     // ~2 Hz (Normal)
    }

    blinkOutputWhileBoolean(args) {
      const idx = this._parseMotorIndex(args.MOTOR);
      if (Boolean(args.COND)) {
        this.blinkPeriodsMs[idx] = this._speedToPeriodMs(args.SPEED);
      } else {
        this.blinkPeriodsMs[idx] = 0;
        this.motors[idx] = MOTOR_STOP;
      }
    }

    setOutputBlinkMode(args) {
      const idx = this._parseMotorIndex(args.MOTOR);
      const mode = String(args.BLINK_MODE).toUpperCase();
      if (mode === "OFF" || mode === "ARRET" || mode === "ARRÊT") {
        this.blinkPeriodsMs[idx] = 0;
        this.motors[idx] = MOTOR_STOP;
      } else {
        this.blinkPeriodsMs[idx] = this._speedToPeriodMs(mode);
      }
    }

    isMotorRunning(args) {
      const idx = this._parseMotorIndex(args.MOTOR);
      return this.motors[idx] !== MOTOR_STOP || this.blinkPeriodsMs[idx] > 0;
    }

    stopMotor(args) {
      const idx = this._parseMotorIndex(args.MOTOR);
      this.blinkPeriodsMs[idx] = 0;
      this.motors[idx] = MOTOR_STOP;
    }

    stopAllMotors() {
      this.blinkPeriodsMs = [0, 0, 0, 0];
      this.motors = [MOTOR_STOP, MOTOR_STOP, MOTOR_STOP, MOTOR_STOP];
    }

    whenInputPressed(args) {
      const key = this._normalizeInputName(args.INPUT);
      const active = Boolean(this.inputs[key]);
      return args.STATE === "RELEASED" ? !active : active;
    }

    isInputActive(args) {
      const key = this._normalizeInputName(args.INPUT);
      return Boolean(this.inputs[key]);
    }

    getAnalogValue(args) {
      const ch = String(args.CHANNEL).toUpperCase().trim();
      if (ch === "EY") return this.analog.EY;
      return this.analog.EX;
    }

    getBinaryInputs() {
      return this.digitalByte.toString(2).padStart(8, "0");
    }

    // --- Sous-groupe 1 : Modules Mécatroniques Combinés ---

    controlMotorTwoButtons(args) {
      const idx = this._parseMotorIndex(args.MOTOR);
      const btnR = Boolean(this.inputs[this._normalizeInputName(args.BTN_R)]);
      const btnL = Boolean(this.inputs[this._normalizeInputName(args.BTN_L)]);

      if (btnR && !btnL) {
        this.motors[idx] = MOTOR_RIGHT;
      } else if (btnL && !btnR) {
        this.motors[idx] = MOTOR_LEFT;
      } else {
        this.motors[idx] = MOTOR_STOP;
      }
    }

    controlMotorButtonsAndLimits(args) {
      const idx = this._parseMotorIndex(args.MOTOR);
      const btnR = Boolean(this.inputs[this._normalizeInputName(args.BTN_R)]);
      const btnL = Boolean(this.inputs[this._normalizeInputName(args.BTN_L)]);
      const limR = Boolean(this.inputs[this._normalizeInputName(args.LIM_R)]);
      const limL = Boolean(this.inputs[this._normalizeInputName(args.LIM_L)]);

      if (btnR && !btnL && !limR) {
        this.motors[idx] = MOTOR_RIGHT;
      } else if (btnL && !btnR && !limL) {
        this.motors[idx] = MOTOR_LEFT;
      } else {
        this.motors[idx] = MOTOR_STOP;
      }
    }

    async runMotorUntilInput(args) {
      const idx = this._parseMotorIndex(args.MOTOR);
      const dir = this._parseDirection(args.DIR);
      const key = this._normalizeInputName(args.INPUT);
      const timeoutMs = Math.max(0.2, Number(args.TIMEOUT) || 5) * 1000;

      const start = performance.now();
      this.motors[idx] = dir;

      while (!this.inputs[key] && performance.now() - start < timeoutMs) {
        await new Promise((r) => setTimeout(r, 25));
      }

      this.motors[idx] = MOTOR_STOP;
    }

    async runPistonCycle(args) {
      const idx = this._parseMotorIndex(args.MOTOR);
      const inFwd = this._normalizeInputName(args.IN_FWD);
      const inBack = this._normalizeInputName(args.IN_BACK);
      const pauseMs = Math.max(0, Number(args.PAUSE) || 0.5) * 1000;

      let start = performance.now();
      this.motors[idx] = MOTOR_RIGHT;
      while (!this.inputs[inFwd] && performance.now() - start < 8000) {
        await new Promise((r) => setTimeout(r, 25));
      }
      this.motors[idx] = MOTOR_STOP;

      if (pauseMs > 0) {
        await new Promise((r) => setTimeout(r, pauseMs));
      }

      start = performance.now();
      this.motors[idx] = MOTOR_LEFT;
      while (!this.inputs[inBack] && performance.now() - start < 8000) {
        await new Promise((r) => setTimeout(r, 25));
      }
      this.motors[idx] = MOTOR_STOP;
    }

    async servoMotorToAnalog(args) {
      const idx = this._parseMotorIndex(args.MOTOR);
      const ch = String(args.CHANNEL).toUpperCase().trim() === "EY" ? "EY" : "EX";
      const target = Math.min(1000, Math.max(0, Number(args.TARGET) || 500));
      const tol = Math.max(5, Number(args.TOL) || 25);

      this.plotterSetpoint = target;
      this.plotterBand = tol;

      const start = performance.now();
      while (performance.now() - start < 8000) {
        const current = this.analog[ch];
        const error = target - current;
        if (Math.abs(error) <= tol) {
          break;
        }
        this.motors[idx] = error > 0 ? MOTOR_RIGHT : MOTOR_LEFT;
        await new Promise((r) => setTimeout(r, 35));
      }
      this.motors[idx] = MOTOR_STOP;
    }

    async runMotorForPulses(args) {
      const idx = this._parseMotorIndex(args.MOTOR);
      const dir = this._parseDirection(args.DIR);
      const key = this._normalizeInputName(args.INPUT);
      const targetPulses = Math.max(1, Math.round(Number(args.PULSES) || 1));

      const initialCount = this.pulseCounts[key] || 0;
      const start = performance.now();
      this.motors[idx] = dir;

      while (
        (this.pulseCounts[key] || 0) - initialCount < targetPulses &&
        performance.now() - start < 15000
      ) {
        await new Promise((r) => setTimeout(r, 25));
      }

      this.motors[idx] = MOTOR_STOP;
    }

    getPulseCount(args) {
      const key = this._normalizeInputName(args.INPUT);
      return this.pulseCounts[key] || 0;
    }

    resetPulseCount(args) {
      const key = this._normalizeInputName(args.INPUT);
      this.pulseCounts[key] = 0;
    }

    async homeAxisLLWin(args) {
      const idx = this._parseMotorIndex(args.MOTOR);
      const dir = this._parseDirection(args.DIR);
      const limitKey = this._normalizeInputName(args.LIMIT);
      const encKey = this._normalizeInputName(args.ENCODER);

      this.encoderMap[encKey] = idx;
      const start = performance.now();
      this.motors[idx] = dir;
      while (!this.inputs[limitKey] && performance.now() - start < 10000) {
        await new Promise((r) => setTimeout(r, 25));
      }
      this.motors[idx] = MOTOR_STOP;
      this.axisPositions[idx] = 0;
      this.pulseCounts[encKey] = 0;
    }

    async moveAxisToPulsePosition(args) {
      const idx = this._parseMotorIndex(args.MOTOR);
      const encKey = this._normalizeInputName(args.ENCODER);
      const target = Math.round(Number(args.TARGET) || 0);

      this.encoderMap[encKey] = idx;
      const start = performance.now();
      while (performance.now() - start < 15000) {
        const err = target - (this.axisPositions[idx] || 0);
        if (err === 0) break;
        this.motors[idx] = err > 0 ? MOTOR_RIGHT : MOTOR_LEFT;
        await new Promise((r) => setTimeout(r, 25));
      }
      this.motors[idx] = MOTOR_STOP;
    }

    getAxisPulsePosition(args) {
      const idx = this._parseMotorIndex(args.MOTOR);
      return this.axisPositions[idx] || 0;
    }

    // --- Sous-groupe 2 : Régulation & Serial Plotter ---

    toggleSerialPlotter(args) {
      const show = String(args.VISIBLE).toUpperCase() === "SHOW";
      if (show) {
        this._createPlotterWidget();
      } else {
        this._destroyPlotterWidget();
      }
    }

    setPlotterSetpoint(args) {
      this.plotterSetpoint = Math.min(1000, Math.max(0, Number(args.VAL) || 500));
      this.plotterBand = Math.max(0, Number(args.BAND) || 25);
    }

    regulateThermostat(args) {
      const idx = this._parseMotorIndex(args.MOTOR);
      const ch = String(args.CHANNEL).toUpperCase().trim() === "EY" ? "EY" : "EX";
      const target = Math.min(1000, Math.max(0, Number(args.TARGET) || 500));
      const hyst = Math.max(5, Number(args.HYST) || 25);

      this.plotterSetpoint = target;
      this.plotterBand = hyst;

      const mesure = this.analog[ch];
      if (mesure < target - hyst) {
        this.thermostatStates[idx] = true;
      } else if (mesure > target + hyst) {
        this.thermostatStates[idx] = false;
      }
      this.motors[idx] = this.thermostatStates[idx] ? MOTOR_RIGHT : MOTOR_STOP;
    }

    regulateThreePoint(args) {
      const idx = this._parseMotorIndex(args.MOTOR);
      const ch = String(args.CHANNEL).toUpperCase().trim() === "EY" ? "EY" : "EX";
      const target = Math.min(1000, Math.max(0, Number(args.TARGET) || 500));
      const deadband = Math.max(5, Number(args.DEADBAND) || 20);

      this.plotterSetpoint = target;
      this.plotterBand = deadband;

      const error = target - this.analog[ch];
      if (error > deadband) {
        this.motors[idx] = MOTOR_RIGHT;
      } else if (error < -deadband) {
        this.motors[idx] = MOTOR_LEFT;
      } else {
        this.motors[idx] = MOTOR_STOP;
      }
    }

    regulateMasterSlave(args) {
      const idx = this._parseMotorIndex(args.MOTOR);
      const deadband = Math.max(5, Number(args.DEADBAND) || 20);
      const target = this.analog.EY;
      const mesure = this.analog.EX;

      this.plotterSetpoint = target;
      this.plotterBand = deadband;

      const error = target - mesure;
      if (error > deadband) {
        this.motors[idx] = MOTOR_RIGHT;
      } else if (error < -deadband) {
        this.motors[idx] = MOTOR_LEFT;
      } else {
        this.motors[idx] = MOTOR_STOP;
      }
    }

    _pushPlotterSample() {
      this.history.push({
        ex: this.analog.EX,
        ey: this.analog.EY,
        sp: this.plotterSetpoint,
        band: this.plotterBand,
        m1: this.motors[0],
      });
      if (this.history.length > this.maxHistory) {
        this.history.shift();
      }
    }

    _createPlotterWidget() {
      if (this.plotterPanel) return;

      const panel = document.createElement("div");
      panel.style.cssText = `
        position: fixed; right: 18px; bottom: 18px; width: 410px;
        background: #0f172a; color: #f8fafc; border-radius: 10px;
        box-shadow: 0 12px 32px rgba(0,0,0,0.45); border: 2px solid #334155;
        font-family: 'Segoe UI', Consolas, sans-serif; z-index: 999990;
        overflow: hidden; user-select: none;
      `;

      // Barre de titre déplaçable à la souris
      const header = document.createElement("div");
      header.style.cssText = `
        background: #1e293b; padding: 7px 12px; display: flex;
        justify-content: space-between; align-items: center; cursor: move;
        border-bottom: 1px solid #334155; font-size: 12.5px; font-weight: bold;
      `;
      header.innerHTML = `<span>📈 Serial Monitor &amp; Plotter (30 402)</span>`;

      const controls = document.createElement("div");
      controls.style.cssText = "display:flex; gap:6px;";

      const pauseBtn = document.createElement("button");
      pauseBtn.textContent = "⏸ Pause";
      pauseBtn.style.cssText = `
        background: #334155; color: white; border: none; padding: 2px 8px;
        border-radius: 4px; font-size: 11px; cursor: pointer;
      `;
      pauseBtn.onclick = () => {
        this.plotterPaused = !this.plotterPaused;
        pauseBtn.textContent = this.plotterPaused ? "▶️ Reprendre" : "⏸ Pause";
      };

      const closeBtn = document.createElement("button");
      closeBtn.textContent = "✖";
      closeBtn.style.cssText = `
        background: #dc2626; color: white; border: none; padding: 2px 7px;
        border-radius: 4px; font-size: 11px; cursor: pointer;
      `;
      closeBtn.onclick = () => this._destroyPlotterWidget();

      controls.appendChild(pauseBtn);
      controls.appendChild(closeBtn);
      header.appendChild(controls);

      // Légende des courbes
      const legend = document.createElement("div");
      legend.style.cssText = `
        display: flex; justify-content: space-around; padding: 5px 8px;
        font-size: 11px; background: #090d16; border-bottom: 1px solid #1e293b;
      `;
      legend.innerHTML = `
        <span style="color:#4ade80; font-weight:bold;">● EX (Mesure)</span>
        <span style="color:#fb923c; font-weight:bold;">● EY</span>
        <span style="color:#38bdf8; font-weight:bold;">--- Consigne (±Tol)</span>
      `;

      // Canvas Oscilloscope
      const canvas = document.createElement("canvas");
      canvas.width = 406;
      canvas.height = 155;
      canvas.style.cssText = "display: block; background: #090d16;";

      // Zone Serial Monitor (texte temps réel)
      const monitor = document.createElement("div");
      monitor.style.cssText = `
        padding: 7px 10px; font-family: Consolas, monospace; font-size: 11px;
        background: #1e293b; color: #cbd5e1; line-height: 1.45;
      `;

      panel.appendChild(header);
      panel.appendChild(legend);
      panel.appendChild(canvas);
      panel.appendChild(monitor);
      document.body.appendChild(panel);

      // Drag & Drop de la fenêtre
      let dragging = false, offsetX = 0, offsetY = 0;
      header.addEventListener("mousedown", (e) => {
        dragging = true;
        const rect = panel.getBoundingClientRect();
        offsetX = e.clientX - rect.left;
        offsetY = e.clientY - rect.top;
      });
      window.addEventListener("mousemove", (e) => {
        if (!dragging) return;
        panel.style.left = `${Math.max(0, e.clientX - offsetX)}px`;
        panel.style.top = `${Math.max(0, e.clientY - offsetY)}px`;
        panel.style.right = "auto";
        panel.style.bottom = "auto";
      });
      window.addEventListener("mouseup", () => { dragging = false; });

      this.plotterPanel = panel;
      this.plotterCanvas = canvas;
      this.monitorLogEl = monitor;
    }

    _destroyPlotterWidget() {
      if (this.plotterPanel && this.plotterPanel.parentNode) {
        this.plotterPanel.parentNode.removeChild(this.plotterPanel);
      }
      this.plotterPanel = null;
      this.plotterCanvas = null;
      this.monitorLogEl = null;
    }

    _renderPlotterWidget() {
      if (!this.plotterCanvas || !this.monitorLogEl) return;
      const ctx = this.plotterCanvas.getContext("2d");
      const w = this.plotterCanvas.width;
      const h = this.plotterCanvas.height;

      ctx.clearRect(0, 0, w, h);

      // Grille horizontale (0, 250, 500, 750, 1000)
      ctx.strokeStyle = "#1e293b";
      ctx.lineWidth = 1;
      [0.25, 0.5, 0.75].forEach((ratio) => {
        const y = h * ratio;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      });

      const yOf = (val) => h - (Math.min(1000, Math.max(0, val)) / 1000) * (h - 14) - 7;

      // Tunnel d'hystérésis / zone morte autour de la consigne
      const spY = yOf(this.plotterSetpoint);
      const topY = yOf(this.plotterSetpoint + this.plotterBand);
      const botY = yOf(this.plotterSetpoint - this.plotterBand);

      ctx.fillStyle = "rgba(56, 189, 248, 0.10)";
      ctx.fillRect(0, topY, w, botY - topY);

      // Ligne de Consigne (bleu pointillé)
      ctx.strokeStyle = "#38bdf8";
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(0, spY);
      ctx.lineTo(w, spY);
      ctx.stroke();
      ctx.setLineDash([]);

      if (this.history.length > 1) {
        const stepX = w / (this.maxHistory - 1);

        // Courbe EY (Orange)
        ctx.strokeStyle = "#fb923c";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        this.history.forEach((pt, i) => {
          const x = i * stepX;
          const y = yOf(pt.ey);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();

        // Courbe EX (Vert vif)
        ctx.strokeStyle = "#4ade80";
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        this.history.forEach((pt, i) => {
          const x = i * stepX;
          const y = yOf(pt.ex);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();
      }

      // Mise à jour du Serial Monitor texte en bas du widget
      const mByte = this._buildMotorByte();
      const err = this.plotterSetpoint - this.analog.EX;
      this.monitorLogEl.innerHTML =
        `<div><b>EX:</b> <span style="color:#4ade80">${String(this.analog.EX).padStart(4, " ")}</span> | ` +
        `<b>EY:</b> <span style="color:#fb923c">${String(this.analog.EY).padStart(4, " ")}</span> | ` +
        `<b>Consigne:</b> <span style="color:#38bdf8">${this.plotterSetpoint}</span> (Err: ${err > 0 ? "+" + err : err})</div>` +
        `<div><b>TX:</b> [0xC5, 0b${mByte.toString(2).padStart(8, "0")}] | ` +
        `<b>RX E8..E1:</b> [0b${this.digitalByte.toString(2).padStart(8, "0")}]</div>`;
    }

    // --- Sous-groupe 3 : Automate Séquentiel GRAFCET ---

    whenGrafcetStep(args) {
      return this.grafcetStep === Number(args.STEP);
    }

    grafcetTransitionTo(args) {
      if (Boolean(args.COND)) {
        this.stopAllMotors();
        this.grafcetStep = Number(args.NEXT_STEP);
      }
    }

    setGrafcetStep(args) {
      this.stopAllMotors();
      this.grafcetStep = Number(args.STEP) || 0;
    }

    getGrafcetStep() {
      return this.grafcetStep;
    }

    // --- Sous-groupe 4 : Jumeau Numérique Prédictif (Maintenance Prédictive 4.0) ---

    async runPredictiveTwinMove(args) {
      const idx = this._parseMotorIndex(args.MOTOR);
      const dir = this._parseDirection(args.DIR);
      const key = this._normalizeInputName(args.INPUT);
      const moveId = `M${idx + 1}_${dir}_${key}`;

      const baseline = this.twinBaselineMs[moveId];
      // Si déjà calibré, coupe automatiquement à 160 % du temps nominal (Auto-Trip anti-casse)
      const maxAllowedMs = baseline ? Math.max(800, baseline * 1.6) : 8000;

      const start = performance.now();
      this.motors[idx] = dir;

      let jammed = false;
      while (!this.inputs[key]) {
        if (performance.now() - start >= maxAllowedMs) {
          jammed = true;
          break;
        }
        await new Promise((r) => setTimeout(r, 20));
      }
      this.motors[idx] = MOTOR_STOP;
      const elapsed = performance.now() - start;

      if (jammed) {
        this.twinHealthScore = 0;
        this.twinDiagnostic = "BLOCAGE CRITIQUE";
      } else if (!baseline) {
        this.twinBaselineMs[moveId] = elapsed;
        this.twinHealthScore = 100;
        this.twinDiagnostic = `CALIBRÉ (${Math.round(elapsed)} ms)`;
      } else {
        const driftPct = ((elapsed - baseline) / baseline) * 100;
        this.twinHealthScore = Math.max(0, Math.min(100, Math.round(100 - Math.max(0, driftPct) * 1.5)));
        if (driftPct > 25) {
          this.twinDiagnostic = `FRICTION (+${Math.round(driftPct)}%)`;
        } else if (driftPct < -25) {
          this.twinDiagnostic = `GLISSEMENT (${Math.round(driftPct)}%)`;
        } else {
          this.twinDiagnostic = `NOMINAL (${driftPct >= 0 ? "+" : ""}${Math.round(driftPct)}%)`;
        }
      }
    }

    resetPredictiveTwin() {
      this.twinBaselineMs = {};
      this.twinHealthScore = 100;
      this.twinDiagnostic = "CALIBRATION";
    }

    getTwinHealthScore() {
      return this.twinHealthScore;
    }

    getTwinDiagnostic() {
      return this.twinDiagnostic;
    }

    // =========================================================================
    // BIBLIOTHÈQUE D'OBJETS INDUSTRIELS SVG INTEGRÉE (INJECTION .sprite3 LIVE)
    // =========================================================================

    _svgWrap(w, h, body) {
      return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`;
    }

    _getIndustrialLibraryCatalog() {
      if (this._cachedIndCatalog) return this._cachedIndCatalog;
      const W = (w, h, b) => this._svgWrap(w, h, b);

      const mkTank = (pct, alarm = false) => {
        const fluid = alarm ? "#ef4444" : "#0284c7";
        const stroke = alarm ? "#ef4444" : "#64748b";
        const fillH = +(92 * (pct / 100)).toFixed(1);
        const fillY = +(24 + (92 - fillH)).toFixed(1);
        return W(110, 150, `
          <defs><linearGradient id="m" x1="0%" y1="0%" x2="100%" y2="0%"><stop offset="0%" stop-color="#475569"/><stop offset="35%" stop-color="#cbd5e1"/><stop offset="70%" stop-color="#94a3b8"/><stop offset="100%" stop-color="#334155"/></linearGradient></defs>
          <ellipse cx="55" cy="20" rx="44" ry="11" fill="url(#m)" stroke="${stroke}" stroke-width="${alarm ? 2.5 : 1.8}"/>
          <ellipse cx="55" cy="120" rx="44" ry="11" fill="url(#m)" stroke="${stroke}" stroke-width="${alarm ? 2.5 : 1.8}"/>
          <rect x="11" y="20" width="88" height="100" fill="url(#m)" stroke="${stroke}" stroke-width="${alarm ? 2.5 : 1.8}"/>
          <rect x="20" y="24" width="70" height="92" rx="4" fill="#0f172a" stroke="#334155" stroke-width="1.5"/>
          <rect x="21" y="${fillY}" width="68" height="${fillH}" rx="2" fill="${fluid}"/>
          <line x1="12" y1="38" x2="26" y2="38" stroke="#ef4444" stroke-width="2.5"/>
          <line x1="12" y1="104" x2="26" y2="104" stroke="#f59e0b" stroke-width="2.5"/>
          <text x="55" y="75" text-anchor="middle" font-size="13" font-weight="bold" font-family="monospace" fill="#ffffff">${alarm ? "ALARME" : pct + "%"}</text>
          <text x="55" y="145" text-anchor="middle" font-size="11" font-weight="bold" font-family="sans-serif" fill="#e2e8f0">CUVE</text>
        `);
      };

      const mkHopper = (pct, pour = false) => {
        const fh = +(46 * (pct / 100)).toFixed(1);
        const fy = +(10 + (46 - fh)).toFixed(1);
        return W(120, 110, `
          <rect x="10" y="8" width="100" height="50" fill="#0f172a" stroke="#64748b" stroke-width="2"/>
          <rect x="12" y="${fy}" width="96" height="${fh}" fill="#f97316"/>
          <polygon points="10,58 110,58 76,92 44,92" fill="#475569" stroke="#94a3b8" stroke-width="2"/>
          ${pour ? '<rect x="54" y="92" width="12" height="18" fill="#f97316"/>' : ""}
          <text x="60" y="38" text-anchor="middle" font-size="12" font-weight="bold" font-family="monospace" fill="#ffffff">${pct}%</text>
        `);
      };

      const mkPump = (st, ang = 0) => {
        const col = st === "run" ? "#10b981" : (st === "fault" ? "#ef4444" : "#475569");
        const mcol = st === "run" ? "#10b981" : (st === "fault" ? "#ef4444" : "#334155");
        return W(90, 76, `
          <rect x="4" y="20" width="28" height="28" rx="4" fill="${mcol}" stroke="#94a3b8" stroke-width="2"/>
          <rect x="32" y="30" width="10" height="8" fill="#64748b"/>
          <rect x="58" y="10" width="26" height="14" rx="2" fill="#475569" stroke="#94a3b8" stroke-width="1.8"/>
          <circle cx="58" cy="34" r="22" fill="${col}" stroke="#cbd5e1" stroke-width="2.2"/>
          <g transform="rotate(${ang} 58 34)">
            <line x1="43" y1="34" x2="73" y2="34" stroke="#ffffff" stroke-width="3.5" stroke-linecap="round"/>
            <line x1="58" y1="19" x2="58" y2="49" stroke="#ffffff" stroke-width="3.5" stroke-linecap="round"/>
            <circle cx="58" cy="34" r="5" fill="#1e293b"/>
          </g>
          <text x="45" y="72" text-anchor="middle" font-size="11" font-weight="bold" font-family="sans-serif" fill="#e2e8f0">POMPE</text>
        `);
      };

      const mkValve = (st) => {
        const col = st === "open" ? "#10b981" : (st === "fault" ? "#ef4444" : "#475569");
        return W(84, 72, `
          <line x1="42" y1="38" x2="42" y2="16" stroke="#94a3b8" stroke-width="4"/>
          <rect x="24" y="6" width="36" height="14" rx="3" fill="${col}" stroke="#cbd5e1" stroke-width="1.8"/>
          <polygon points="10,24 10,54 42,39" fill="${col}" stroke="#cbd5e1" stroke-width="2"/>
          <polygon points="74,24 74,54 42,39" fill="${col}" stroke="#cbd5e1" stroke-width="2"/>
          <circle cx="42" cy="39" r="5" fill="#1e293b" stroke="#cbd5e1" stroke-width="1.5"/>
          <text x="42" y="69" text-anchor="middle" font-size="11" font-weight="bold" font-family="sans-serif" fill="#e2e8f0">VANNE</text>
        `);
      };

      const mkAgitator = (ph) => {
        const col = ph > 0 ? "#10b981" : "#475569";
        const rx = ph === 2 ? 6 : 16;
        return W(80, 110, `
          <rect x="22" y="6" width="36" height="24" rx="5" fill="${col}" stroke="#cbd5e1" stroke-width="2"/>
          <line x1="40" y1="30" x2="40" y2="86" stroke="#94a3b8" stroke-width="4"/>
          <ellipse cx="${40 - rx - 2}" cy="86" rx="${rx}" ry="6" fill="#cbd5e1" stroke="#475569" stroke-width="1.5"/>
          <ellipse cx="${40 + rx + 2}" cy="86" rx="${rx}" ry="6" fill="#cbd5e1" stroke="#475569" stroke-width="1.5"/>
          <circle cx="40" cy="86" r="4" fill="#1e293b"/>
          <text x="40" y="106" text-anchor="middle" font-size="10" font-weight="bold" font-family="sans-serif" fill="#e2e8f0">AGITATEUR</text>
        `);
      };

      const mkPipeS = (ph) => W(140, 26, `
        <rect x="2" y="4" width="136" height="18" rx="4" fill="#334155" stroke="#94a3b8" stroke-width="1.5"/>
        <rect x="4" y="7" width="132" height="12" rx="2" fill="${ph > 0 ? "#38bdf8" : "#475569"}"/>
        ${ph > 0 ? `<line x1="8" y1="13" x2="132" y2="13" stroke="#ffffff" stroke-width="4" stroke-dasharray="10 14" stroke-dashoffset="${ph === 1 ? 0 : 12}" stroke-linecap="round"/>` : ""}
      `);

      const mkPipeE = (ph) => W(76, 76, `
        <path d="M 10 20 H 56 V 66" fill="none" stroke="#94a3b8" stroke-width="20" stroke-linecap="round" stroke-linejoin="round"/>
        <path d="M 10 20 H 56 V 66" fill="none" stroke="${ph > 0 ? "#38bdf8" : "#475569"}" stroke-width="14" stroke-linecap="round" stroke-linejoin="round"/>
        ${ph > 0 ? `<path d="M 10 20 H 56 V 66" fill="none" stroke="#ffffff" stroke-width="4" stroke-dasharray="10 14" stroke-dashoffset="${ph === 1 ? 0 : 12}" stroke-linecap="round" stroke-linejoin="round"/>` : ""}
      `);

      const mkConv = (ph) => {
        const col = ph > 0 ? "#10b981" : "#64748b";
        const off = ph === 1 ? 0 : 9;
        return W(180, 56, `
          <rect x="20" y="8" width="140" height="28" fill="#1e293b" stroke="#94a3b8" stroke-width="2"/>
          <circle cx="20" cy="22" r="14" fill="#475569" stroke="#cbd5e1" stroke-width="2"/>
          <circle cx="160" cy="22" r="14" fill="#475569" stroke="#cbd5e1" stroke-width="2"/>
          <line x1="20" y1="12" x2="160" y2="12" stroke="${col}" stroke-width="4.5" stroke-dasharray="10 8" stroke-dashoffset="${off}"/>
          <line x1="20" y1="32" x2="160" y2="32" stroke="${col}" stroke-width="4" stroke-dasharray="10 8" stroke-dashoffset="${9 - off}"/>
          <text x="90" y="52" text-anchor="middle" font-size="11" font-weight="bold" font-family="sans-serif" fill="#e2e8f0">CONVOYEUR</text>
        `);
      };

      const mkBarrier = (ang) => W(160, 104, `
        <line x1="6" y1="90" x2="154" y2="90" stroke="#64748b" stroke-width="3"/>
        <g transform="translate(30, 68) rotate(${ang})">
          <rect x="0" y="-5" width="114" height="10" rx="3" fill="#f8fafc" stroke="#334155" stroke-width="1.5"/>
          <rect x="16" y="-5" width="16" height="10" fill="#ef4444"/>
          <rect x="50" y="-5" width="16" height="10" fill="#ef4444"/>
          <rect x="84" y="-5" width="16" height="10" fill="#ef4444"/>
        </g>
        <rect x="14" y="56" width="32" height="34" rx="4" fill="${ang < 0 ? "#10b981" : "#475569"}" stroke="#cbd5e1" stroke-width="2"/>
        <circle cx="30" cy="68" r="5" fill="#0f172a"/>
      `);

      const mkElev = (pct) => {
        const cy = +(14 + 110 * (1 - pct / 100)).toFixed(1);
        return W(96, 164, `
          <rect x="16" y="10" width="60" height="144" rx="4" fill="#0f172a" stroke="#64748b" stroke-width="2"/>
          <line x1="46" y1="10" x2="46" y2="${cy}" stroke="#94a3b8" stroke-width="2"/>
          <rect x="22" y="${cy}" width="48" height="34" rx="4" fill="#0284c7" stroke="#cbd5e1" stroke-width="1.8"/>
          <text x="46" y="${cy + 21}" text-anchor="middle" font-size="11" font-weight="bold" font-family="monospace" fill="#ffffff">${pct}%</text>
          <circle cx="86" cy="24" r="6" fill="${pct >= 90 ? "#10b981" : "#475569"}"/>
          <circle cx="86" cy="140" r="6" fill="${pct <= 10 ? "#38bdf8" : "#475569"}"/>
        `);
      };

      const mkCyl = (ext) => {
        const rod = ext ? 56 : 12;
        return W(150, 52, `
          <rect x="6" y="10" width="76" height="28" rx="4" fill="#334155" stroke="#94a3b8" stroke-width="2"/>
          <rect x="82" y="20" width="${rod}" height="8" fill="#cbd5e1" stroke="#475569" stroke-width="1.2"/>
          <rect x="${82 + rod}" y="12" width="10" height="24" rx="2" fill="${ext ? "#10b981" : "#475569"}" stroke="#cbd5e1" stroke-width="1.5"/>
          <text x="44" y="28" text-anchor="middle" font-size="10" font-weight="bold" font-family="sans-serif" fill="#e2e8f0">VÉRIN</text>
        `);
      };

      const mkSensor = (on) => W(76, 48, `
        <rect x="4" y="6" width="68" height="36" rx="7" fill="#1e293b" stroke="${on ? "#10b981" : "#475569"}" stroke-width="2.2"/>
        <circle cx="20" cy="24" r="7" fill="${on ? "#10b981" : "#475569"}" stroke="#cbd5e1" stroke-width="1.5"/>
        <text x="48" y="28" text-anchor="middle" font-size="12" font-weight="bold" font-family="monospace" fill="${on ? "#10b981" : "#94a3b8"}">${on ? "ON" : "OFF"}</text>
      `);

      const mkMotor = (lbl, col, ang) => W(104, 62, `
        <rect x="4" y="4" width="96" height="54" rx="7" fill="#1e293b" stroke="${col}" stroke-width="2.2"/>
        <circle cx="26" cy="31" r="14" fill="${col}" stroke="#cbd5e1" stroke-width="1.8"/>
        <g transform="rotate(${ang} 26 31)">
          <line x1="17" y1="31" x2="35" y2="31" stroke="#ffffff" stroke-width="3" stroke-linecap="round"/>
          <line x1="26" y1="22" x2="26" y2="40" stroke="#ffffff" stroke-width="3" stroke-linecap="round"/>
        </g>
        <text x="68" y="26" text-anchor="middle" font-size="11" font-weight="bold" font-family="sans-serif" fill="#e2e8f0">MOTEUR</text>
        <text x="68" y="42" text-anchor="middle" font-size="10" font-weight="bold" font-family="monospace" fill="${col}">${lbl}</text>
      `);

      const mkLamp = (col, txt) => W(76, 86, `
        <circle cx="38" cy="36" r="28" fill="#1e293b" stroke="#94a3b8" stroke-width="2.5"/>
        <circle cx="38" cy="36" r="21" fill="${col}" stroke="#0f172a" stroke-width="1.5"/>
        <circle cx="31" cy="28" r="6" fill="#ffffff" opacity="0.35"/>
        <text x="38" y="80" text-anchor="middle" font-size="11" font-weight="bold" font-family="sans-serif" fill="#e2e8f0">${txt}</text>
      `);

      const mkEstop = (pr) => W(84, 84, `
        <rect x="4" y="4" width="76" height="76" rx="10" fill="#facc15" stroke="#1e293b" stroke-width="3"/>
        <circle cx="42" cy="42" r="${pr ? 22 : 26}" fill="${pr ? "#dc2626" : "#ef4444"}" stroke="#7f1d1d" stroke-width="3"/>
        <text x="42" y="46" text-anchor="middle" font-size="11" font-weight="bold" font-family="sans-serif" fill="#ffffff">STOP</text>
      `);

      const mkGauge = (pct) => {
        const ang = Math.PI * (1 - pct / 100);
        const nx = (62 + Math.cos(ang) * 34).toFixed(1);
        const ny = (66 - Math.sin(ang) * 34).toFixed(1);
        return W(124, 96, `
          <rect x="3" y="3" width="118" height="90" rx="8" fill="#1e293b" stroke="#475569" stroke-width="2"/>
          <path d="M 22 66 A 40 40 0 0 1 94 42" fill="none" stroke="#10b981" stroke-width="9"/>
          <path d="M 94 42 A 40 40 0 0 1 102 66" fill="none" stroke="#ef4444" stroke-width="9"/>
          <line x1="62" y1="66" x2="${nx}" y2="${ny}" stroke="#f8fafc" stroke-width="3" stroke-linecap="round"/>
          <circle cx="62" cy="66" r="5" fill="#94a3b8"/>
          <text x="62" y="86" text-anchor="middle" font-size="12" font-weight="bold" font-family="monospace" fill="${pct >= 85 ? "#ef4444" : "#38bdf8"}">${pct}%</text>
        `);
      };

      this._cachedIndCatalog = [
        { name: "Cuve_Industrielle", label: "Cuve", cat: "Procédé Continu", w: 110, h: 150, costumes: [["Niveau_0", mkTank(0)], ["Niveau_25", mkTank(25)], ["Niveau_50", mkTank(50)], ["Niveau_75", mkTank(75)], ["Niveau_100", mkTank(100)], ["Alarme_Haut", mkTank(95, true)]] },
        { name: "Tremie_Silo", label: "Trémie / Silo", cat: "Procédé Continu", w: 120, h: 110, costumes: [["Vide", mkHopper(0)], ["Moitie", mkHopper(50)], ["Pleine", mkHopper(95)], ["Versement", mkHopper(70, true)]] },
        { name: "Pompe_Centrifuge", label: "Pompe", cat: "Procédé Continu", w: 90, h: 76, costumes: [["Arret", mkPump("stop", 0)], ["Marche_1", mkPump("run", 0)], ["Marche_2", mkPump("run", 45)], ["Defaut", mkPump("fault", 0)]] },
        { name: "Vanne_Industrielle", label: "Vanne", cat: "Procédé Continu", w: 84, h: 72, costumes: [["Fermee", mkValve("closed")], ["Ouverte", mkValve("open")], ["Defaut", mkValve("fault")]] },
        { name: "Agitateur", label: "Agitateur", cat: "Procédé Continu", w: 80, h: 110, costumes: [["Arret", mkAgitator(0)], ["Rotation_1", mkAgitator(1)], ["Rotation_2", mkAgitator(2)]] },
        { name: "Tuyau_Droit", label: "Tuyau Droit", cat: "Procédé Continu", w: 140, h: 26, costumes: [["Vide", mkPipeS(0)], ["Flux_1", mkPipeS(1)], ["Flux_2", mkPipeS(2)]] },
        { name: "Tuyau_Coude", label: "Tuyau Coude", cat: "Procédé Continu", w: 76, h: 76, costumes: [["Vide", mkPipeE(0)], ["Flux_1", mkPipeE(1)], ["Flux_2", mkPipeE(2)]] },
        { name: "Convoyeur_FT", label: "Convoyeur", cat: "Mécatronique 30 402", w: 180, h: 56, costumes: [["Arret", mkConv(0)], ["Avance_1", mkConv(1)], ["Avance_2", mkConv(2)]] },
        { name: "Barriere_Parking", label: "Barrière", cat: "Mécatronique 30 402", w: 160, h: 104, costumes: [["Fermee", mkBarrier(0)], ["Mi_Ouverte", mkBarrier(-40)], ["Ouverte", mkBarrier(-80)]] },
        { name: "Ascenseur_FT", label: "Ascenseur", cat: "Mécatronique 30 402", w: 96, h: 164, costumes: [["RDC", mkElev(0)], ["Milieu", mkElev(50)], ["Etage_1", mkElev(100)]] },
        { name: "Verin_Lineaire", label: "Vérin", cat: "Mécatronique 30 402", w: 150, h: 52, costumes: [["Rentre", mkCyl(false)], ["Sorti", mkCyl(true)]] },
        { name: "Capteur_TOR", label: "Capteur TOR", cat: "Mécatronique 30 402", w: 76, h: 48, costumes: [["OFF", mkSensor(false)], ["ON", mkSensor(true)]] },
        { name: "Moteur_FT_M1_M4", label: "Moteur M1-M4", cat: "Mécatronique 30 402", w: 104, h: 62, costumes: [["Arret", mkMotor("ARRET", "#64748b", 0)], ["Droite_1", mkMotor("DROITE", "#10b981", 0)], ["Droite_2", mkMotor("DROITE", "#10b981", 45)], ["Gauche_1", mkMotor("GAUCHE", "#38bdf8", 22)]] },
        { name: "Voyant_Alarme", label: "Voyant / Alarme", cat: "Instrumentation SCADA", w: 76, h: 86, costumes: [["Eteint", mkLamp("#334155", "OFF")], ["Vert_OK", mkLamp("#10b981", "OK")], ["Jaune_Warn", mkLamp("#f59e0b", "WARN")], ["Rouge_Alarme", mkLamp("#ef4444", "ALARME")]] },
        { name: "Bouton_Urgence_ESTOP", label: "Arrêt Urgence", cat: "Instrumentation SCADA", w: 84, h: 84, costumes: [["Relache", mkEstop(false)], ["Enfonce", mkEstop(true)]] },
        { name: "Jauge_Analogique", label: "Jauge", cat: "Instrumentation SCADA", w: 124, h: 96, costumes: [["0_pct", mkGauge(0)], ["25_pct", mkGauge(25)], ["50_pct", mkGauge(50)], ["75_pct", mkGauge(75)], ["100_Alarme", mkGauge(95)]] },
      ];
      return this._cachedIndCatalog;
    }

    _crc32(bytes) {
      if (!this._crcTable) {
        const tbl = new Uint32Array(256);
        for (let i = 0; i < 256; i++) {
          let c = i;
          for (let j = 0; j < 8; j++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
          tbl[i] = c >>> 0;
        }
        this._crcTable = tbl;
      }
      let crc = 0xffffffff;
      for (let i = 0; i < bytes.length; i++) {
        crc = this._crcTable[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
      }
      return (crc ^ 0xffffffff) >>> 0;
    }

    _hexHash32(bytes) {
      // Empreinte 128 bits déterministe (32 car. hexa) pour nommer les assets dans le ZIP .sprite3
      let h1 = 0x811c9dc5, h2 = 0x9e3779b9, h3 = 0x85ebca6b, h4 = 0xc2b2ae35;
      for (let i = 0; i < bytes.length; i++) {
        const b = bytes[i];
        h1 = Math.imul(h1 ^ b, 0x01000193) >>> 0;
        h2 = Math.imul(h2 ^ (b + i), 0x27d4eb2d) >>> 0;
        h3 = Math.imul(h3 ^ (b ^ 0x5a), 0x165667b1) >>> 0;
        h4 = Math.imul(h4 ^ ((b << 3) ^ i), 0x85ebca6b) >>> 0;
      }
      const hx = (n) => n.toString(16).padStart(8, "0");
      return hx(h1) + hx(h2) + hx(h3) + hx(h4);
    }

    _buildStoreZip(files) {
      // Crée une archive ZIP standard (méthode Store = 0) compatible JSZip / Scratch VM
      const enc = new TextEncoder();
      const localParts = [];
      const centralParts = [];
      let offset = 0;

      for (const f of files) {
        const nameBytes = enc.encode(f.name);
        const data = f.data;
        const crc = this._crc32(data);
        const size = data.length;

        const lh = new Uint8Array(30 + nameBytes.length);
        const lv = new DataView(lh.buffer);
        lv.setUint32(0, 0x04034b50, true);
        lv.setUint16(4, 20, true);
        lv.setUint16(6, 0, true);
        lv.setUint16(8, 0, true); // Store
        lv.setUint32(14, crc, true);
        lv.setUint32(18, size, true);
        lv.setUint32(22, size, true);
        lv.setUint16(26, nameBytes.length, true);
        lh.set(nameBytes, 30);

        const ch = new Uint8Array(46 + nameBytes.length);
        const cv = new DataView(ch.buffer);
        cv.setUint32(0, 0x02014b50, true);
        cv.setUint16(4, 20, true);
        cv.setUint16(6, 20, true);
        cv.setUint32(16, crc, true);
        cv.setUint32(20, size, true);
        cv.setUint32(24, size, true);
        cv.setUint16(28, nameBytes.length, true);
        cv.setUint32(42, offset, true);
        ch.set(nameBytes, 46);

        localParts.push(lh, data);
        centralParts.push(ch);
        offset += lh.length + data.length;
      }

      const centralSize = centralParts.reduce((s, a) => s + a.length, 0);
      const eocd = new Uint8Array(22);
      const ev = new DataView(eocd.buffer);
      ev.setUint32(0, 0x06054b50, true);
      ev.setUint16(8, files.length, true);
      ev.setUint16(10, files.length, true);
      ev.setUint32(12, centralSize, true);
      ev.setUint32(16, offset, true);

      const total = offset + centralSize + eocd.length;
      const out = new Uint8Array(total);
      let pos = 0;
      for (const part of localParts) { out.set(part, pos); pos += part.length; }
      for (const part of centralParts) { out.set(part, pos); pos += part.length; }
      out.set(eocd, pos);
      return out;
    }

    _makeSprite3Bytes(obj) {
      const enc = new TextEncoder();
      const files = [];
      const costumes = [];
      for (const [cname, svgText] of obj.costumes) {
        const bytes = enc.encode(svgText);
        const assetId = this._hexHash32(bytes);
        const md5ext = `${assetId}.svg`;
        costumes.push({
          name: cname,
          bitmapResolution: 1,
          dataFormat: "svg",
          assetId,
          md5ext,
          rotationCenterX: obj.w / 2,
          rotationCenterY: obj.h / 2,
        });
        files.push({ name: md5ext, data: bytes });
      }

      const spriteJson = {
        isStage: false,
        name: obj.name,
        variables: {},
        lists: {},
        broadcasts: {},
        blocks: {},
        comments: {},
        currentCostume: 0,
        costumes,
        sounds: [],
        volume: 100,
        visible: true,
        x: 0,
        y: 0,
        size: 85,
        direction: 90,
        draggable: true,
        rotationStyle: "all around",
      };
      files.unshift({ name: "sprite.json", data: enc.encode(JSON.stringify(spriteJson)) });
      return this._buildStoreZip(files);
    }

    _downloadSprite3(obj) {
      const bytes = this._makeSprite3Bytes(obj);
      const blob = new Blob([bytes], { type: "application/zip" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `${obj.name}.sprite3`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1500);
    }

    async addIndustrialSprite(args) {
      const targetName = String((args && args.OBJ) || "Cuve_Industrielle");
      const cat = this._getIndustrialLibraryCatalog();
      const obj = cat.find((o) => o.name === targetName) || cat[0];
      if (!obj) return;

      const bytes = this._makeSprite3Bytes(obj);
      if (Scratch && Scratch.vm && typeof Scratch.vm.addSprite === "function") {
        try {
          await Scratch.vm.addSprite(bytes);
          return true;
        } catch (err) {
          console.warn("addSprite VM fallback téléchargement :", err);
        }
      }
      this._downloadSprite3(obj);
      return false;
    }

    toggleIndustrialLibrary(args) {
      const show = String((args && args.STATE) || "SHOW").toUpperCase() === "SHOW";
      if (!show) {
        if (this.libraryPanel) this.libraryPanel.style.display = "none";
        return;
      }
      this._ensureIndustrialLibraryPanel();
      this.libraryPanel.style.display = "flex";
    }

    _ensureIndustrialLibraryPanel() {
      if (this.libraryPanel) return;

      const panel = document.createElement("div");
      panel.style.cssText = `
        position: fixed; right: 18px; top: 58px; width: 410px; max-height: 82vh;
        background: #0f172a; color: #e2e8f0; border: 2px solid #6D28D9; border-radius: 10px;
        box-shadow: 0 14px 36px rgba(0,0,0,0.55); z-index: 99999;
        display: flex; flex-direction: column; font-family: "Segoe UI", system-ui, sans-serif;
        overflow: hidden;
      `;

      const head = document.createElement("div");
      head.style.cssText = `
        background: linear-gradient(90deg, #4C1D95, #6D28D9); color: #fff;
        padding: 9px 12px; font-weight: 700; font-size: 13px;
        display: flex; align-items: center; justify-content: space-between; cursor: move; user-select: none;
      `;
      head.innerHTML = `<span>🏭 Bibliothèque d'Objets Industriels (SVG)</span>`;
      const closeBtn = document.createElement("button");
      closeBtn.textContent = "✕";
      closeBtn.style.cssText = "background:rgba(255,255,255,0.2);color:#fff;border:none;border-radius:4px;padding:2px 8px;cursor:pointer;font-weight:700;";
      closeBtn.onclick = () => { panel.style.display = "none"; };
      head.appendChild(closeBtn);

      // Drag du panneau
      let drag = null;
      head.addEventListener("pointerdown", (e) => {
        if (e.target === closeBtn) return;
        const r = panel.getBoundingClientRect();
        drag = { sx: e.clientX, sy: e.clientY, l: r.left, t: r.top };
        head.setPointerCapture(e.pointerId);
      });
      head.addEventListener("pointermove", (e) => {
        if (!drag) return;
        panel.style.right = "auto";
        panel.style.left = `${Math.max(8, drag.l + e.clientX - drag.sx)}px`;
        panel.style.top = `${Math.max(8, drag.t + e.clientY - drag.sy)}px`;
      });
      head.addEventListener("pointerup", () => { drag = null; });

      const body = document.createElement("div");
      body.style.cssText = "padding: 10px; overflow-y: auto; display: flex; flex-direction: column; gap: 10px;";

      const status = document.createElement("div");
      status.style.cssText = "background:#1e293b;border-top:1px solid #334155;padding:7px 12px;font-size:11.5px;color:#94a3b8;";
      status.textContent = "Cliquez sur un objet pour l'ajouter directement sur la scène (avec ses costumes multi-états).";

      const catalog = this._getIndustrialLibraryCatalog();
      const cats = ["Procédé Continu", "Mécatronique 30 402", "Instrumentation SCADA"];

      for (const catName of cats) {
        const secTitle = document.createElement("div");
        secTitle.textContent = catName;
        secTitle.style.cssText = "font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.4px;color:#a78bfa;";
        body.appendChild(secTitle);

        const grid = document.createElement("div");
        grid.style.cssText = "display:grid;grid-template-columns:repeat(3,1fr);gap:7px;";

        for (const obj of catalog.filter((o) => o.cat === catName)) {
          const card = document.createElement("div");
          card.style.cssText = `
            background:#1e293b;border:1px solid #334155;border-radius:7px;padding:6px;
            display:flex;flex-direction:column;align-items:center;gap:4px;cursor:pointer;
          `;
          card.onmouseenter = () => { card.style.borderColor = "#a78bfa"; };
          card.onmouseleave = () => { card.style.borderColor = "#334155"; };

          const thumb = document.createElement("img");
          const previewSvg = obj.costumes[Math.min(1, obj.costumes.length - 1)][1];
          thumb.src = "data:image/svg+xml;utf8," + encodeURIComponent(previewSvg);
          thumb.style.cssText = "width:62px;height:52px;object-fit:contain;pointer-events:none;";

          const lbl = document.createElement("div");
          lbl.textContent = obj.label;
          lbl.style.cssText = "font-size:11px;font-weight:600;text-align:center;color:#f1f5f9;";

          const sub = document.createElement("div");
          sub.style.cssText = "display:flex;align-items:center;gap:4px;width:100%;justify-content:center;";
          const badge = document.createElement("span");
          badge.textContent = `${obj.costumes.length} ét.`;
          badge.style.cssText = "font-size:10px;color:#94a3b8;";
          const dlBtn = document.createElement("button");
          dlBtn.textContent = "⬇";
          dlBtn.title = `Télécharger ${obj.name}.sprite3`;
          dlBtn.style.cssText = "background:#334155;color:#e2e8f0;border:none;border-radius:4px;padding:1px 5px;font-size:10px;cursor:pointer;";
          dlBtn.onclick = (ev) => {
            ev.stopPropagation();
            this._downloadSprite3(obj);
            status.textContent = `⬇ Téléchargé : ${obj.name}.sprite3`;
            status.style.color = "#38bdf8";
          };
          sub.appendChild(badge);
          sub.appendChild(dlBtn);

          card.appendChild(thumb);
          card.appendChild(lbl);
          card.appendChild(sub);

          card.onclick = async () => {
            const injected = await this.addIndustrialSprite({ OBJ: obj.name });
            status.textContent = injected
              ? `✅ "${obj.name}" ajouté sur la scène (${obj.costumes.length} costumes SVG) !`
              : `⬇ "${obj.name}.sprite3" téléchargé (importez-le dans Scratch).`;
            status.style.color = "#34d399";
          };

          grid.appendChild(card);
        }
        body.appendChild(grid);
      }

      panel.appendChild(head);
      panel.appendChild(body);
      panel.appendChild(status);
      document.body.appendChild(panel);
      this.libraryPanel = panel;
    }
  }

  Scratch.extensions.register(new Fischertechnik30402Extension());
})(Scratch);
