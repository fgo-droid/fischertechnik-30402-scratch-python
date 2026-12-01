# 🎨 Guide Utilisateur — FT-View (Éditeur SCADA) & Pont TurboWarp

Ce guide explique comment créer et exploiter des **synoptiques industriels temps réel** avec **FT-View** (intégré au Serveur SCADA fischertechnik `30 402`), et comment y connecter **Scratch / TurboWarp** sans conflit de port COM.

---

## 1. Démarrer le Serveur SCADA & ouvrir FT-View

```bash
pip install -r requirements.txt
python lancer_scada.py
```

Puis ouvrez dans votre navigateur : **`http://127.0.0.1:8402`** *(ne pas ouvrir `scada_server/web/index.html` directement en `file://`)*.

Options utiles au lancement :
- `python lancer_scada.py --com COM20` : connexion directe à l'interface physique `30 402` (ou `--com AUTO`).
- `python lancer_scada.py --modbus` : active la passerelle **Modbus TCP** (port `5020`) pour connecter un SCADA externe (FUXA, Ignition, Node-RED).
- `python lancer_scada.py --host 0.0.0.0` : rend FT-View accessible depuis une tablette ou un autre PC sur le Wi-Fi local.

Cliquez ensuite sur l'onglet **`🎨 Synoptique (FT-View)`**.

---

## 2. Mode Exploitation vs Mode Édition (Designer)

### ▶ Mode Exploitation (Runtime)
- Les animations tournent à **20 Hz** via WebSocket.
- **Cliquer sur une pompe, vanne, convoyeur, moteur ou agitateur** ouvre son **Faceplate flottant** (commandes `Gauche / Arrêt / Droite / Frein` + forçage maintenance).
- **Cliquer sur une mini-courbe** ou sur **`📈 Trend`** ouvre la fenêtre déplaçable **Historical Trend** branchée sur SQLite (`EX`, `EY`, `Consigne`, fenêtre `30 s → 5 min`, zoom Y, pause).
- **Cliquer sur un boîtier `PV / SP`** permet de modifier la consigne en direct.
- **Sélecteur de thème** : bascule instantanément entre **ISA-101 Sombre**, **Moderne Clair** et **Rétro RSView 98**.
- **Mode Plein Écran (`⛶`)** : transforme l'onglet en poste opérateur / kiosque avec bandeau d'alarmes intégré et barre multi-vues en bas d'écran.

![FT-View Batch Process RSView 98 & Trend](./screenshots/03_ftview_batch_rsview98_trend.png)

![FT-View Atelier Mécatronique 30 402](./screenshots/04_ftview_mechatronique.png)

### ✏️ Mode Édition (Designer)
1. **Palette gauche (22 composants SVG)** : cliquez ou glissez-déposez un symbole sur la grille aimantée (**Procédé continu**, **Mécatronique 30 402**, **Instrumentation & SCADA**).
2. **Outil Tuyau Orthogonal (`🔗 Tracer Tuyau`)** : cliquez successivement sur la grille pour poser des coudes parfaitement horizontaux/verticaux, puis double-cliquez (ou `Entrée`) pour valider.
3. **Inspecteur à droite** :
   - Géométrie (`X`, `Y`, `L`, `H`, `Rotation`, ordre avant/arrière).
   - **Liaisons de tags** avec autocomplétion (`E1..E8`, `EX`, `EY`, `M1..M4`, `ESTOP`, `GEMMA`, `SIM.*`, `PLC_PRG.*`, `TW.*`).
   - **Action au clic** : Faceplate, éditer consigne, basculer/écrire un tag, commander un moteur, naviguer vers une autre vue, ouvrir Trend, acquitter alarmes, arrêt d'urgence.
4. **Raccourcis clavier** : `Ctrl+D` (dupliquer), `Suppr` (effacer), flèches directionnelles (ajuster), `Échap` (annuler/désélectionner).
5. **Persistance** : **`💾 Sauver`** enregistre le synoptique multi-vues en base SQLite (`/api/synoptics`) ; **`⬇ JSON` / `⬆ JSON`** exporte ou importe un fichier `.ftview.json`.

![FT-View Mode Édition Designer](./screenshots/02_ftview_editor_isa101.png)

---

## 3. Connecter Scratch / TurboWarp au Bus SCADA

1. Chargez [`ft30402_turbowarp.js`](../ft30402_turbowarp.js) dans TurboWarp (**sans bac à sable**).
2. Utilisez les blocs cyan de la section **🏭 Passerelle Serveur SCADA (WebSocket)** :
   - `connecter au serveur SCADA [ws://localhost:8402/ws]`
   - `publier tag SCADA [TW.Cafe] = [75]`
   - `valeur du tag SCADA [TW.Start]`
   - `mode GEMMA du SCADA` / `arrêt d'urgence SCADA actif ?`
3. Tous vos blocs habituels (`moteur M1`, `entrée E1`, `valeur analogique EX`) passent alors **par le serveur SCADA** : plus aucun conflit de port COM sous Windows, et vos tags `TW.*` animent directement le modèle **Distributeur Boissons (Démo TurboWarp)** dans FT-View !

---

## 4. Utiliser la Bibliothèque d'Objets Industriels dans Scratch

Deux options au choix :
- **En direct dans TurboWarp** : cliquez sur le bloc violet **`bibliothèque d'objets industriels : [AFFICHER]`** pour ouvrir le catalogue flottant et injecter n'importe lequel des **16 sprites SVG multi-costumes** directement sur la scène en 1 clic.
- **Depuis les fichiers locaux** : ouvrez [`scratch_library/kit_industriel_30402.sb3`](../scratch_library/kit_industriel_30402.sb3) ou importez individuellement les `.sprite3` / `.svg` du dossier [`scratch_library/`](../scratch_library/README.md).
