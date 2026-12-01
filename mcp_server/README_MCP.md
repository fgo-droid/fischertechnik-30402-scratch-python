# 🤖 Serveur MCP — fischertechnik 30 402 & SCADA (Industrie 5.0)

Ce serveur **Model Context Protocol (MCP)** connecte un agent IA (Antigravity, Claude Desktop, Cursor, VS Code…) à toute votre chaîne d'automatisme :
1. **Exploitation temps réel** (en s'appuyant sur le Serveur SCADA Python `http://127.0.0.1:8402`, donc **sans aucun conflit sur le port `COM`**) ;
2. **Ingénierie Automate CEI 61131-3** (compilation et simulation réelles dans `st_engine.js`, `fbd_engine.js` et le moteur Ladder de `ladder_studio_30402.html`).

---

## 1. Démarrage rapide

### Étape A — Lancer le Serveur SCADA (pour les outils temps réel)
```powershell
python lancer_scada.py
```
*(Les outils d'ingénierie `compile_and_simulate_st`, `validate_and_convert_fbd`, `validate_and_simulate_ladder` et `list_studio_presets` fonctionnent même sans le serveur SCADA !)*

### Étape B — Déclarer le serveur MCP dans votre client IA
Copiez la configuration de [`mcp_config_example.json`](./mcp_config_example.json) :
```json
{
  "mcpServers": {
    "ft30402-scada": {
      "command": "python",
      "args": ["-m", "mcp_server.ft30402_mcp"],
      "cwd": "C:/CoderDojo/AntiGravity/FischerTechnik",
      "env": {
        "FT30402_SCADA_URL": "http://127.0.0.1:8402"
      }
    }
  }
}
```

### Mode HTTP (Streamable HTTP) optionnel
```powershell
python -m mcp_server.ft30402_mcp --transport streamable-http --port 8403
# Endpoint : http://127.0.0.1:8403/mcp
```

---

## 2. Capacités exposées

### Resources (Lecture structurée)
| URI | Contenu |
| :--- | :--- |
| `ft30402://state` | Snapshot JSON complet temps réel (E/S, GEMMA, tags, KPI, Modbus) |
| `ft30402://alarms` | Alarmes actives ISA-18.2, journal historique et Pareto |
| `ft30402://history/60` | Dernières 60 secondes de mesures SQLite |
| `ft30402://wiring` | Catalogue des 8 projets calibrés et astuces bornier `30 402` |

### Tools — Exploitation & Sécurité
| Outil | Rôle |
| :--- | :--- |
| `get_plc_state` | Lit l'état live complet de l'automate et du SCADA |
| `diagnose_system` | Analyse alarmes + tendances `EX`/`EY` (bruit, rupture fil, saturation, forçages) |
| `pulse_motor_safe` | Impulsion moteur **bornée `100..5000 ms`** — **bloquée** si E-Stop (`D1`) ou Interlock actif |
| `emergency_stop` | Enclenche ou réarme l'Arrêt d'Urgence `D1` |
| `set_gemma_mode` | Pilote la matrice GEMMA (`A1`, `A6`, `F1`, `F4`, `D1`) |
| `set_tag_value` | Écrit une consigne vers CODESYS / FBD / GRAFCET / Ladder |
| `list_recipes` / `apply_recipe` | Liste et applique les recettes SCADA |
| `acknowledge_alarms` | Acquitte une ou toutes les alarmes ISA-18.2 |
| `inject_fault` | Injecte ou efface une panne (atelier chasse aux pannes) |
| `run_hil_test` | Exécute un test automatisé HIL (`estop_safety`, `interlock_e2`, `alarm_ex_high`) |

### Tools — Ingénierie CEI 61131-3
| Outil | Rôle |
| :--- | :--- |
| `compile_and_simulate_st` | Compile & simule du Structured Text dans `codesys_studio/st_engine.js` |
| `validate_and_convert_fbd` | Valide/simule un graphe FBD, génère son code ST et vérifie sa compilation |
| `validate_and_simulate_ladder` | Valide & simule un programme Ladder RSLogix 500 (presets, branches BST/NXB, timers/compteurs, comparateurs, MOV/CLR) dans `ladder_studio_30402.html` |
| `list_studio_presets` | Liste les presets et catalogues de blocs/instructions disponibles dans FBD Studio et Ladder Studio |

### Prompts prêts à l'emploi
* `diagnostiquer_installation`
* `creer_exercice_panne_coderdojo`
* `generer_programme_st`
