/**
 * CODESYS Educatif — 5 Projets Pré-chargés Progressifs (Niv. 1 -> Niv. 3 POO)
 * Chaque projet inclut ses POUs, sa maquette virtuelle et son panneau PLC_Visu.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.CODESYSPresets = factory();
  }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const PRESETS = {
    niv1_cuve_visu: {
      id: "niv1_cuve_visu",
      title: "🟢 Niv.1 — Station Cuve & PLC_Visu (Régulation + TON)",
      level: 1,
      virtualModel: "tank",
      description: "Régulation de niveau d'eau avec la fenêtre PLC_Visu rétro : interrupteur Marche/Auto, consigne, bargraphe, cadran LEVEL et alarme temporisée.",
      pous: [
        {
          kind: "GVL",
          name: "GVL",
          decl: `VAR_GLOBAL
  SEUIL_ALARME : INT := 750;  (* Seuil zone rouge *)
END_VAR`
        },
        {
          kind: "PROGRAM",
          name: "PLC_PRG",
          decl: `PROGRAM PLC_PRG
VAR
  (* Commandes reliées au panneau PLC_Visu *)
  bAuto     : BOOL := TRUE;   (* Interrupteur gauche : Mode Auto *)
  bVidange  : BOOL := FALSE;  (* Interrupteur droit : Ouvrir vanne M2 *)
  bAcquit   : BOOL := FALSE;  (* Bouton OK : Acquitter l'alarme *)
  nConsigne : INT  := 550;    (* Curseur vertical : Niveau souhaité *)

  (* États affichés sur PLC_Visu *)
  nNiveau   : INT  := 0;      (* Lecture capteur analogique EX *)
  bPompe    : BOOL := FALSE;  (* Voyant vert STATE *)
  bAlarme   : BOOL := FALSE;  (* Bandeau rouge ALARM *)
  tAlarme   : TON;            (* Temporisation anti-fausse alarme *)
END_VAR`,
          body: `(* 1. Lecture du niveau de la cuve (capteur analogique EX : 0..1000) *)
nNiveau := IO.EX;

(* 2. Régulation de la pompe M1 avec hystérésis (+/- 40) *)
IF bAuto THEN
  IF nNiveau < (nConsigne - 40) THEN
    bPompe := TRUE;
  ELSIF nNiveau >= nConsigne THEN
    bPompe := FALSE;
  END_IF;
ELSE
  bPompe := FALSE;
END_IF;

(* 3. Détection Alarme niveau haut (après 1 seconde au-dessus du seuil) *)
tAlarme(IN := (nNiveau >= SEUIL_ALARME), PT := T#1s);
IF tAlarme.Q THEN
  bAlarme := TRUE;
END_IF;
IF bAcquit AND (nNiveau < SEUIL_ALARME) THEN
  bAlarme := FALSE;
END_IF;

(* 4. Pilotage des sorties fischertechnik 30 402 *)
IO.M1 := bPompe;    (* Pompe de remplissage *)
IO.M2 := bVidange;  (* Vanne de vidange *)
IO.M3 := bAlarme;   (* Gyrophare d'alarme *)`
        }
      ],
      hmiWidgets: [
        { id: "w_gauge", type: "gauge", x: 10, y: 10, w: 152, h: 108, label: "LEVEL", varPath: "PLC_PRG.nNiveau", min: 0, max: 1000, alarmAbove: 750 },
        { id: "w_alarm", type: "alarm", x: 174, y: 12, w: 108, h: 40, label: "ALARM", varPath: "PLC_PRG.bAlarme", colorOn: "#dc2626" },
        { id: "w_state", type: "lamp", x: 178, y: 62, w: 66, h: 72, label: "STATE", varPath: "PLC_PRG.bPompe", colorOn: "#22c55e" },
        { id: "w_bar", type: "bargraph", x: 14, y: 124, w: 56, h: 118, label: "EX", varPath: "PLC_PRG.nNiveau", min: 0, max: 1000, alarmAbove: 750 },
        { id: "w_sw1", type: "switch", x: 82, y: 142, w: 54, h: 96, label: "AUTO", varPath: "PLC_PRG.bAuto" },
        { id: "w_sw2", type: "switch", x: 146, y: 142, w: 54, h: 96, label: "VANNE", varPath: "PLC_PRG.bVidange" },
        { id: "w_slider", type: "slider", x: 250, y: 66, w: 42, h: 132, label: "CONS", varPath: "PLC_PRG.nConsigne", min: 100, max: 900 },
        { id: "w_ok", type: "button", x: 214, y: 206, w: 74, h: 32, label: "OK", varPath: "PLC_PRG.bAcquit", mode: "momentary" }
      ]
    },

    niv1_telerupteur: {
      id: "niv1_telerupteur",
      title: "🟢 Niv.1 — Télérupteur & Compteur (R_TRIG + CTU)",
      level: 1,
      virtualModel: "bench",
      description: "Premier atelier CoderDojo : détecter un front montant sur E1 (R_TRIG) pour inverser la LED M2 et compter les appuis avec CTU.",
      pous: [
        {
          kind: "PROGRAM",
          name: "PLC_PRG",
          decl: `PROGRAM PLC_PRG
VAR
  bBoutonHMI : BOOL := FALSE;
  bReset     : BOOL := FALSE;
  bLampe     : BOOL := FALSE;
  nAppuis    : INT  := 0;
  bMaxAtteint: BOOL := FALSE;

  (* Blocs standards IEC 61131-3 *)
  frontE1    : R_TRIG;
  compteur   : CTU;
END_VAR`,
          body: `(* Détection d'un appui sur le bouton physique E1 OU le bouton HMI *)
frontE1(CLK := IO.E1 OR bBoutonHMI);

(* À chaque nouvel appui, on inverse l'état de la lampe *)
IF frontE1.Q THEN
  bLampe := NOT bLampe;
END_IF;

(* Compteur jusqu'à 5 appuis (remise à zéro par E2 ou bouton RESET) *)
compteur(CU := frontE1.Q, RESET := IO.E2 OR bReset, PV := 5);
nAppuis := compteur.CV;
bMaxAtteint := compteur.Q;

(* Sorties fischertechnik 30 402 *)
IO.M2 := bLampe;
IO.M3 := bMaxAtteint;`
        }
      ],
      hmiWidgets: [
        { id: "t_btn", type: "button", x: 20, y: 20, w: 110, h: 40, label: "BOUTON (E1)", varPath: "PLC_PRG.bBoutonHMI", mode: "momentary" },
        { id: "t_rst", type: "button", x: 150, y: 20, w: 110, h: 40, label: "RESET (E2)", varPath: "PLC_PRG.bReset", mode: "momentary" },
        { id: "t_lamp", type: "lamp", x: 38, y: 84, w: 80, h: 80, label: "LED M2", varPath: "PLC_PRG.bLampe", colorOn: "#22c55e" },
        { id: "t_cnt", type: "value", x: 148, y: 88, w: 115, h: 48, label: "APPUIS", varPath: "PLC_PRG.nAppuis", unit: "/ 5" },
        { id: "t_alm", type: "alarm", x: 148, y: 150, w: 115, h: 38, label: "LIMITE 5!", varPath: "PLC_PRG.bMaxAtteint", colorOn: "#ea580c" }
      ]
    },

    niv1_ascenseur: {
      id: "niv1_ascenseur",
      title: "🟢 Niv.1 — Ascenseur 2 Étages (3 LEDs + Timeout Buzzer)",
      level: 1,
      virtualModel: "elevator",
      description: "Ascenseur fischertechnik : moteur M1 (montée/descente), fins de course E1/E2, boutons exclusifs E3/E4, 2 LEDs vertes d'étage (M2/M3), LED rouge M4 clignotante en marche et fixe + Buzzer si temps dépassé (T#6s).",
      pous: [
        {
          kind: "PROGRAM",
          name: "PLC_PRG",
          decl: `PROGRAM PLC_PRG
VAR
  (* Machine à états : 0=Repos, 10=Montée, 20=Descente, 99=Défaut Timeout *)
  etat          : INT  := 0;

  (* Commandes HMI (en parallèle des boutons physiques E3 / E4 / E5) *)
  bBtnMonterHMI : BOOL := FALSE;
  bBtnDescHMI   : BOOL := FALSE;
  bResetHMI     : BOOL := FALSE;

  (* Commandes exclusives (interverrouillage montée / descente) *)
  bCmdMonter    : BOOL := FALSE;
  bCmdDescendre : BOOL := FALSE;

  (* États des actionneurs et 3 LEDs *)
  bMoteurActif  : BOOL := FALSE;
  bLedBas       : BOOL := FALSE;  (* LED Verte RDC -> M2 *)
  bLedHaut      : BOOL := FALSE;  (* LED Verte 1er Étage -> M3 *)
  bLedRouge     : BOOL := FALSE;  (* LED Rouge -> M4 (clignote en marche / fixe si défaut) *)
  bDefaut       : BOOL := FALSE;
  bBuzzer       : BOOL := FALSE;  (* Déclenche le buzzer sonore en cas de blocage *)

  (* Temporisations : sécurité temps max (6s) + oscillateur clignotement LED rouge *)
  tSecurite     : TON;
  tClignOff     : TON;
  tClignOn      : TON;
END_VAR`,
          body: `(* 1. Boutons poussoirs EXCLUSIFS : si on appuie sur Monter ET Descendre en même temps, rien ne démarre *)
bCmdMonter    := (IO.E3 OR bBtnMonterHMI) AND NOT (IO.E4 OR bBtnDescHMI);
bCmdDescendre := (IO.E4 OR bBtnDescHMI)   AND NOT (IO.E3 OR bBtnMonterHMI);

(* 2. Machine à états de l'ascenseur *)
CASE etat OF
  0: (* REPOS — Attente d'un ordre exclusif *)
    IO.M1 := M_STOP;
    bMoteurActif := FALSE;
    tSecurite(IN := FALSE, PT := T#6s);
    IF bCmdMonter AND NOT IO.E2 THEN
      etat := 10;
    ELSIF bCmdDescendre AND NOT IO.E1 THEN
      etat := 20;
    END_IF;

  10: (* MONTÉE vers le 1er Étage — Bouton Descendre ignoré pendant le trajet *)
    IO.M1 := M_DROITE;
    bMoteurActif := TRUE;
    tSecurite(IN := TRUE, PT := T#6s);
    IF IO.E2 THEN
      IO.M1 := M_STOP;
      etat := 0;
    ELSIF tSecurite.Q THEN
      (* Temps dépassé : blocage cabine ou fin de course HS -> Arrêt d'urgence ! *)
      IO.M1 := M_STOP;
      bDefaut := TRUE;
      bBuzzer := TRUE;
      etat := 99;
    END_IF;

  20: (* DESCENTE vers le RDC — Bouton Monter ignoré pendant le trajet *)
    IO.M1 := M_GAUCHE;
    bMoteurActif := TRUE;
    tSecurite(IN := TRUE, PT := T#6s);
    IF IO.E1 THEN
      IO.M1 := M_STOP;
      etat := 0;
    ELSIF tSecurite.Q THEN
      IO.M1 := M_STOP;
      bDefaut := TRUE;
      bBuzzer := TRUE;
      etat := 99;
    END_IF;

  99: (* DÉFAUT TIMEOUT — Moteur coupé, LED Rouge fixe + Buzzer actif jusqu'au RESET *)
    IO.M1 := M_STOP;
    bMoteurActif := FALSE;
    bDefaut := TRUE;
    bBuzzer := TRUE;
    IF IO.E5 OR bResetHMI THEN
      bDefaut := FALSE;
      bBuzzer := FALSE;
      tSecurite(IN := FALSE, PT := T#6s);
      etat := 0;
    END_IF;
END_CASE;

(* 3. Les 2 LEDs vertes signalent la présence à l'étage (uniquement à l'arrêt) *)
bLedBas  := IO.E1 AND NOT bMoteurActif;
bLedHaut := IO.E2 AND NOT bMoteurActif;

(* 4. LED Rouge : clignote (500ms ON / 500ms OFF) quand le moteur tourne, allumée FIXE en défaut *)
tClignOff(IN := bMoteurActif AND NOT tClignOn.Q, PT := T#500ms);
tClignOn(IN  := bMoteurActif AND tClignOff.Q,    PT := T#500ms);
bLedRouge := bDefaut OR (bMoteurActif AND NOT tClignOff.Q);

(* 5. Affectation des 3 sorties LEDs sur le boîtier 30 402 *)
IO.M2 := bLedBas;
IO.M3 := bLedHaut;
IO.M4 := bLedRouge;`
        }
      ],
      hmiWidgets: [
        { id: "e_up", type: "button", x: 10, y: 12, w: 98, h: 34, label: "⬆️ MONTER", varPath: "PLC_PRG.bBtnMonterHMI", mode: "momentary" },
        { id: "e_dn", type: "button", x: 114, y: 12, w: 112, h: 34, label: "⬇️ DESCENDRE", varPath: "PLC_PRG.bBtnDescHMI", mode: "momentary" },
        { id: "e_rst", type: "button", x: 232, y: 12, w: 72, h: 34, label: "RESET", varPath: "PLC_PRG.bResetHMI", mode: "momentary" },

        { id: "e_ltop", type: "lamp", x: 14, y: 60, w: 86, h: 72, label: "1er ÉTAGE", varPath: "PLC_PRG.bLedHaut", colorOn: "#22c55e" },
        { id: "e_lbot", type: "lamp", x: 112, y: 60, w: 86, h: 72, label: "RDC (0)", varPath: "PLC_PRG.bLedBas", colorOn: "#22c55e" },
        { id: "e_lred", type: "lamp", x: 210, y: 60, w: 94, h: 72, label: "ROUGE M4", varPath: "PLC_PRG.bLedRouge", colorOn: "#dc2626" },

        { id: "e_st", type: "value", x: 12, y: 144, w: 136, h: 46, label: "ÉTAT FSM", varPath: "PLC_PRG.etat", unit: "" },
        { id: "e_tm", type: "value", x: 160, y: 144, w: 144, h: 46, label: "CHRONO SÉCU", varPath: "PLC_PRG.tSecurite.ET", unit: "ms" },

        { id: "e_alm", type: "alarm", x: 12, y: 202, w: 292, h: 38, label: "🚨 TIMEOUT DÉPASSÉ — BUZZER !", varPath: "PLC_PRG.bBuzzer", colorOn: "#dc2626", beep: true }
      ]
    },

    niv1_barriere: {
      id: "niv1_barriere",
      title: "🟢 Niv.1 — Barrière de Parking (Machine à états CASE)",
      level: 1,
      virtualModel: "barrier",
      description: "Chapitre 2 du livre : programmer une machine à états propre avec CASE etat OF, temporisation TON et sécurité optique EX.",
      pous: [
        {
          kind: "PROGRAM",
          name: "PLC_PRG",
          decl: `PROGRAM PLC_PRG
VAR
  etat        : INT  := 0;      (* 0=Fermée, 10=Montée, 20=Ouverte, 30=Descente *)
  bOuverture  : BOOL := FALSE;  (* Commande manuelle HMI *)
  bObstacle   : BOOL := FALSE;  (* Voiture détectée sous la barrière *)
  bFeuActif   : BOOL := FALSE;
  nPassages   : INT  := 0;
  tAttente    : TON;
END_VAR`,
          body: `(* Sécurité anti-écrasement : faisceau optique EX > 500 *)
bObstacle := (IO.EX > 500);

CASE etat OF
  0: (* FERMÉE — Attente véhicule sur E1 ou bouton HMI *)
    IO.M1 := M_STOP;
    bFeuActif := FALSE;
    tAttente(IN := FALSE, PT := T#3s);
    IF IO.E1 OR bOuverture THEN
      nPassages := nPassages + 1;
      etat := 10;
    END_IF;

  10: (* MONTÉE jusqu'au fin de course haut E2 *)
    IO.M1 := M_DROITE;
    bFeuActif := TRUE;
    IF IO.E2 THEN
      IO.M1 := M_STOP;
      etat := 20;
    END_IF;

  20: (* OUVERTE — Maintien 3 secondes, puis attente voie libre *)
    IO.M1 := M_STOP;
    bFeuActif := TRUE;
    tAttente(IN := NOT bObstacle, PT := T#3s);
    IF tAttente.Q AND NOT bObstacle THEN
      etat := 30;
    END_IF;

  30: (* DESCENTE jusqu'au fin de course bas E3 *)
    IF bObstacle THEN
      (* Urgence : une voiture passe -> on remonte ! *)
      etat := 10;
    ELSE
      IO.M1 := M_GAUCHE;
      bFeuActif := TRUE;
      IF IO.E3 THEN
        IO.M1 := M_STOP;
        etat := 0;
      END_IF;
    END_IF;
END_CASE;

IO.M2 := bFeuActif;`
        }
      ],
      hmiWidgets: [
        { id: "b_btn", type: "button", x: 16, y: 16, w: 120, h: 38, label: "OUVRIR BARRIÈRE", varPath: "PLC_PRG.bOuverture", mode: "momentary" },
        { id: "b_obs", type: "alarm", x: 152, y: 16, w: 130, h: 38, label: "OBSTACLE EX", varPath: "PLC_PRG.bObstacle", colorOn: "#dc2626" },
        { id: "b_state", type: "value", x: 16, y: 72, w: 120, h: 46, label: "ÉTAT FSM", varPath: "PLC_PRG.etat", unit: "" },
        { id: "b_cnt", type: "value", x: 152, y: 72, w: 130, h: 46, label: "VÉHICULES", varPath: "PLC_PRG.nPassages", unit: "" },
        { id: "b_feu", type: "lamp", x: 36, y: 136, w: 76, h: 74, label: "FEU M2", varPath: "PLC_PRG.bFeuActif", colorOn: "#f97316" },
        { id: "b_gauge", type: "gauge", x: 130, y: 126, w: 152, h: 108, label: "OPTIQUE EX", varPath: "IO.EX", min: 0, max: 1000, alarmAbove: 500 }
      ]
    },

    niv2_deux_lignes_fb: {
      id: "niv2_deux_lignes_fb",
      title: "🟡 Niv.2 — Double Convoyeur (FUNCTION_BLOCK + STRUCT)",
      level: 2,
      virtualModel: "conveyor",
      description: "Chapitre 3 du livre : écrire UNE SEULE classe FB_Convoyeur et l'instancier 2 fois (ligneA et ligneB) pour piloter 2 tapis indépendants !",
      pous: [
        {
          kind: "STRUCT",
          name: "ST_ParamLigne",
          decl: `TYPE ST_ParamLigne :
STRUCT
  tEvacuation : TIME := T#1s200ms;
  bAutorise   : BOOL := TRUE;
END_STRUCT
END_TYPE`
        },
        {
          kind: "FUNCTION_BLOCK",
          name: "FB_Convoyeur",
          decl: `FUNCTION_BLOCK FB_Convoyeur
VAR_INPUT
  bCapteurEntree : BOOL;
  bCapteurSortie : BOOL;
  param          : ST_ParamLigne;
END_VAR
VAR_OUTPUT
  nMoteur  : INT  := 0;
  bVoyant  : BOOL := FALSE;
  nColis   : INT  := 0;
END_VAR
VAR
  etat     : INT := 0;    (* 0=Repos, 10=Transport, 20=Évacuation *)
  tEvac    : TON;
END_VAR`,
          body: `IF NOT param.bAutorise THEN
  nMoteur := M_STOP;
  bVoyant := FALSE;
  RETURN;
END_IF;

CASE etat OF
  0: (* Attente colis sur capteur d'entrée *)
    nMoteur := M_STOP;
    bVoyant := FALSE;
    tEvac(IN := FALSE, PT := param.tEvacuation);
    IF bCapteurEntree THEN
      etat := 10;
    END_IF;

  10: (* Transport jusqu'au capteur de sortie *)
    nMoteur := M_DROITE;
    bVoyant := TRUE;
    IF bCapteurSortie THEN
      nColis := nColis + 1;
      etat := 20;
    END_IF;

  20: (* Évacuation complète du colis hors du tapis *)
    nMoteur := M_DROITE;
    bVoyant := TRUE;
    tEvac(IN := TRUE, PT := param.tEvacuation);
    IF tEvac.Q THEN
      etat := 0;
    END_IF;
END_CASE;`
        },
        {
          kind: "PROGRAM",
          name: "PLC_PRG",
          decl: `PROGRAM PLC_PRG
VAR
  (* 2 instances indépendantes de la MÊME classe FB_Convoyeur ! *)
  ligneA : FB_Convoyeur;
  ligneB : FB_Convoyeur;

  cfgA   : ST_ParamLigne := (tEvacuation := T#1s200ms, bAutorise := TRUE);
  cfgB   : ST_ParamLigne := (tEvacuation := T#1s200ms, bAutorise := TRUE);
  nTotal : INT := 0;
END_VAR`,
          body: `(* Exécution de la Ligne A (Capteurs E1/E2 -> Moteurs M1/M2) *)
ligneA(bCapteurEntree := IO.E1, bCapteurSortie := IO.E2, param := cfgA);
IO.M1 := ligneA.nMoteur;
IO.M2 := ligneA.bVoyant;

(* Exécution de la Ligne B (Capteurs E3/E4 -> Moteurs M3/M4) *)
ligneB(bCapteurEntree := IO.E3, bCapteurSortie := IO.E4, param := cfgB);
IO.M3 := ligneB.nMoteur;
IO.M4 := ligneB.bVoyant;

(* Total cumulé des deux lignes *)
nTotal := ligneA.nColis + ligneB.nColis;`
        }
      ],
      hmiWidgets: [
        { id: "c_swA", type: "switch", x: 16, y: 14, w: 56, h: 94, label: "AUTO A", varPath: "PLC_PRG.cfgA.bAutorise" },
        { id: "c_lpA", type: "lamp", x: 84, y: 20, w: 66, h: 74, label: "LIGNE A", varPath: "PLC_PRG.ligneA.bVoyant", colorOn: "#22c55e" },
        { id: "c_ctA", type: "value", x: 164, y: 30, w: 116, h: 48, label: "COLIS A", varPath: "PLC_PRG.ligneA.nColis", unit: "" },

        { id: "c_swB", type: "switch", x: 16, y: 118, w: 56, h: 94, label: "AUTO B", varPath: "PLC_PRG.cfgB.bAutorise" },
        { id: "c_lpB", type: "lamp", x: 84, y: 124, w: 66, h: 74, label: "LIGNE B", varPath: "PLC_PRG.ligneB.bVoyant", colorOn: "#3b82f6" },
        { id: "c_ctB", type: "value", x: 164, y: 132, w: 116, h: 48, label: "COLIS B", varPath: "PLC_PRG.ligneB.nColis", unit: "" },

        { id: "c_tot", type: "value", x: 164, y: 190, w: 116, h: 44, label: "TOTAL A+B", varPath: "PLC_PRG.nTotal", unit: "" }
      ]
    },

    niv3_poo_complete: {
      id: "niv3_poo_complete",
      title: "🔴 Niv.3 — POO Complète (INTERFACE, EXTENDS, SUPER^, PROPERTY)",
      level: 3,
      virtualModel: "conveyor",
      description: "Chapitres 4 à 8 du livre : Interface I_Poste, héritage FB_PosteCompteur EXTENDS FB_PosteBase, surcharge de méthode avec SUPER^, propriété Score et tableau polymorphe.",
      pous: [
        {
          kind: "INTERFACE",
          name: "I_Poste",
          decl: `INTERFACE I_Poste
  METHOD Piloter : INT
  VAR_INPUT
    bEntree : BOOL;
    bSortie : BOOL;
  END_VAR
  END_METHOD

  METHOD ResetCompteur
  END_METHOD

  PROPERTY Actif : BOOL
  END_PROPERTY
END_INTERFACE`
        },
        {
          kind: "FUNCTION_BLOCK",
          name: "FB_PosteBase",
          decl: `FUNCTION_BLOCK FB_PosteBase IMPLEMENTS I_Poste
VAR PROTECTED
  _etat    : INT  := 0;
  _actif   : BOOL := FALSE;
  _compteur: INT  := 0;
  _tEvac   : TON;
END_VAR
VAR PRIVATE
  _duree   : TIME := T#1s200ms;
END_VAR`,
          body: `(* La logique est organisée dans les méthodes de la classe *)`,
          methods: [
            {
              name: "Piloter",
              access: "PUBLIC",
              decl: `METHOD PUBLIC Piloter : INT
VAR_INPUT
  bEntree : BOOL;
  bSortie : BOOL;
END_VAR`,
              body: `CASE _etat OF
  0:
    _actif := FALSE;
    _tEvac(IN := FALSE, PT := _duree);
    Piloter := M_STOP;
    IF bEntree THEN
      _etat := 10;
      _actif := TRUE;
      Piloter := M_DROITE;
    END_IF;
  10:
    _actif := TRUE;
    Piloter := M_DROITE;
    IF bSortie THEN
      _compteur := _compteur + 1;
      _etat := 20;
    END_IF;
  20:
    _actif := TRUE;
    Piloter := M_DROITE;
    _tEvac(IN := TRUE, PT := _duree);
    IF _tEvac.Q THEN
      _etat := 0;
    END_IF;
END_CASE;`
            },
            {
              name: "ResetCompteur",
              access: "PUBLIC",
              decl: `METHOD PUBLIC ResetCompteur`,
              body: `_compteur := 0;`
            }
          ],
          properties: [
            {
              name: "Actif",
              access: "PUBLIC",
              decl: `PROPERTY PUBLIC Actif : BOOL`,
              getBody: `Actif := _actif;`,
              setBody: ``
            },
            {
              name: "Compteur",
              access: "PUBLIC",
              decl: `PROPERTY PUBLIC Compteur : INT`,
              getBody: `Compteur := _compteur;`,
              setBody: `_compteur := Compteur;`
            }
          ]
        },
        {
          kind: "FUNCTION_BLOCK",
          name: "FB_PosteAlerte",
          decl: `FUNCTION_BLOCK FB_PosteAlerte EXTENDS FB_PosteBase
VAR_OUTPUT
  bQuotaAtteint : BOOL := FALSE;
END_VAR
VAR
  nQuota : INT := 3;
END_VAR`,
          body: ``,
          methods: [
            {
              name: "Piloter",
              access: "PUBLIC",
              decl: `METHOD PUBLIC Piloter : INT
VAR_INPUT
  bEntree : BOOL;
  bSortie : BOOL;
END_VAR`,
              body: `(* Surcharge : on appelle d'abord le comportement parent avec SUPER^ *)
Piloter := SUPER^.Piloter(bEntree := bEntree, bSortie := bSortie);

(* Puis on ajoute la surveillance de quota spécifique à la classe fille *)
bQuotaAtteint := (_compteur >= nQuota);`
            }
          ]
        },
        {
          kind: "PROGRAM",
          name: "PLC_PRG",
          decl: `PROGRAM PLC_PRG
VAR
  posteA   : FB_PosteBase;
  posteB   : FB_PosteAlerte;

  (* Tableau polymorphe d'interfaces ! *)
  atelier  : ARRAY[1..2] OF I_Poste;
  bInit    : BOOL := FALSE;
  bResetAll: BOOL := FALSE;
  i        : INT;

  bActifA  : BOOL;
  bActifB  : BOOL;
  nScoreA  : INT;
  nScoreB  : INT;
END_VAR`,
          body: `(* 1. Liaison polymorphe au 1er cycle *)
IF NOT bInit THEN
  atelier[1] := posteA;
  atelier[2] := posteB;
  bInit := TRUE;
END_IF;

(* 2. Remise à zéro polymorphe via une boucle FOR sur l'interface I_Poste *)
IF bResetAll THEN
  FOR i := 1 TO 2 DO
    atelier[i].ResetCompteur();
  END_FOR;
END_IF;

(* 3. Exécution polymorphe des deux postes *)
IO.M1 := atelier[1].Piloter(bEntree := IO.E1, bSortie := IO.E2);
IO.M2 := atelier[1].Actif;

IO.M3 := atelier[2].Piloter(bEntree := IO.E3, bSortie := IO.E4);
IO.M4 := atelier[2].Actif;

(* 4. Lecture des propriétés pour l'affichage HMI *)
bActifA := atelier[1].Actif;
bActifB := atelier[2].Actif;
nScoreA := posteA.Compteur;
nScoreB := posteB.Compteur;`
        }
      ],
      hmiWidgets: [
        { id: "p_lpA", type: "lamp", x: 16, y: 14, w: 72, h: 74, label: "POSTE A", varPath: "PLC_PRG.bActifA", colorOn: "#22c55e" },
        { id: "p_scA", type: "value", x: 100, y: 24, w: 100, h: 46, label: "SCORE A", varPath: "PLC_PRG.nScoreA", unit: "" },
        { id: "p_rst", type: "button", x: 212, y: 26, w: 76, h: 42, label: "RESET", varPath: "PLC_PRG.bResetAll", mode: "momentary" },

        { id: "p_lpB", type: "lamp", x: 16, y: 104, w: 72, h: 74, label: "POSTE B", varPath: "PLC_PRG.bActifB", colorOn: "#3b82f6" },
        { id: "p_scB", type: "value", x: 100, y: 114, w: 100, h: 46, label: "SCORE B", varPath: "PLC_PRG.nScoreB", unit: "/ 3" },
        { id: "p_qta", type: "alarm", x: 16, y: 192, w: 272, h: 38, label: "QUOTA POSTE B ATTEINT (EXTENDS)", varPath: "PLC_PRG.posteB.bQuotaAtteint", colorOn: "#dc2626" }
      ]
    },

    nouveau_projet: {
      id: "nouveau_projet",
      title: "📄 Bac à sable (Nouveau projet)",
      level: 1,
      virtualModel: "bench",
      description: "Nouveau projet vide prêt à coder : ajoutez vos variables, vos POUs (FB, Méthodes, Interfaces) et vos widgets dans PLC_Visu.",
      pous: [
        {
          kind: "PROGRAM",
          name: "PLC_PRG",
          decl: `PROGRAM PLC_PRG
VAR
  (* Déclarez vos variables ici *)
  bMarche : BOOL := FALSE;
END_VAR`,
          body: `(* Écrivez votre code Structured Text (ST) ici *)
(* Entrées 30 402 : IO.E1..IO.E8 (BOOL), IO.EX, IO.EY (0..1000) *)
(* Sorties 30 402 : IO.M1..IO.M4 (M_STOP, M_DROITE, M_GAUCHE ou TRUE/FALSE) *)
IO.M1 := bMarche;`
        }
      ],
      hmiWidgets: []
    }
  };

  return { PRESETS };
});
