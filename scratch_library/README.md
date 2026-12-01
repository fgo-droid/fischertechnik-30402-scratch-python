# 🎨 Bibliothèque d'Objets Industriels — Scratch 3 / TurboWarp

Ce dossier contient une **bibliothèque complète de 16 objets industriels vectoriels (54 costumes SVG multi-états)** conçue pour créer des synoptiques et maquettes animées dans **Scratch 3** et **TurboWarp**, pilotés par l'interface **fischertechnik 30 402** (en Web Serial ou via le **bus SCADA WebSocket**).

![Galerie des 16 Objets Industriels Scratch](../docs/screenshots/05_scratch_library_gallery.png)

---

## 📦 Contenu du pack

| Dossier / Fichier | Contenu | Usage |
| :--- | :--- | :--- |
| [`kit_industriel_30402.sb3`](./kit_industriel_30402.sb3) | **Projet boîte à outils clé en main** (fond de grille ISA-101 + les 16 objets déjà disposés) | Ouvrir dans TurboWarp / Scratch, puis glisser les objets dans le **Sac à dos** ou construire son synoptique directement. |
| [`sprites/`](./sprites/) | **16 fichiers `.sprite3`** autonomes (multi-costumes) | Dans Scratch / TurboWarp : *Choisir un sprite → Importer un sprite*. |
| [`svg/`](./svg/) | **54 fichiers `.svg`** vectoriels purs classés par objet | Importer directement comme costumes dans l'éditeur vectoriel Scratch (recolorables, redimensionnables). |
| [`build_scratch_library.py`](./build_scratch_library.py) | Script générateur Python | Relancer `python scratch_library/build_scratch_library.py` pour régénérer tout le pack. |

---

## ⚡ Encore plus rapide : la palette intégrée dans TurboWarp

Dans l'extension [`ft30402_turbowarp.js`](../ft30402_turbowarp.js) (section **🎨 Bibliothèque d'Objets Industriels**), cliquez sur le bloc :

> **`bibliothèque d'objets industriels : [AFFICHER]`**

Une palette flottante s'ouvre directement dans TurboWarp : un clic sur n'importe quel objet **l'injecte instantanément sur la scène** avec tous ses costumes multi-états (et un bouton `⬇` permet aussi de le télécharger en `.sprite3`).

---

## 🏭 Catalogue des 16 objets (54 costumes)

- **Procédé Continu** : `Cuve_Industrielle` (6 niveaux/alarme), `Tremie_Silo` (4 états dont versement), `Pompe_Centrifuge` (Arrêt / 2 phases rotation / Défaut), `Vanne_Industrielle` (Fermée / Ouverte / Défaut), `Agitateur` (3 états), `Tuyau_Droit` (Vide / 2 phases flux), `Tuyau_Coude` (Vide / 2 phases flux).
- **Mécatronique fischertechnik 30 402** : `Convoyeur_FT` (Arrêt / 2 phases défilement), `Barriere_Parking` (Fermée / Mi-ouverte / Ouverte), `Ascenseur_FT` (RDC / Milieu / Étage 1), `Verin_Lineaire` (Rentré / Sorti), `Capteur_TOR` (OFF / ON), `Moteur_FT_M1_M4` (Arrêt / Droite 1-2 / Gauche).
- **Instrumentation SCADA** : `Voyant_Alarme` (Éteint / Vert / Jaune / Rouge), `Bouton_Urgence_ESTOP` (Relâché / Enfoncé), `Jauge_Analogique` (0 % → 100 % Alarme).
