"""Lanceur rapide du Serveur SCADA & Passerelle fischertechnik 30 402 (avec ouverture navigateur)."""

import threading
import time
import webbrowser
from scada_server.server import main


if __name__ == "__main__":
    def _open_browser():
        time.sleep(1.2)
        try:
            webbrowser.open("http://127.0.0.1:8402/")
        except Exception:
            pass

    threading.Thread(target=_open_browser, daemon=True).start()
    main()
