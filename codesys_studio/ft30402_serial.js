/**
 * CODESYS Educatif — Pilote Web Serial pour fischertechnik Intelligent Interface 30 402
 * Protocole 9600 8N1, Watchdog 300ms (boucle 45ms), 0xC1 / 0xC5 (EX) / 0xC9 (EY)
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.FT30402Serial = factory();
  }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const CMD_ONLY_DIGITAL = 0xC1;
  const CMD_READ_EX = 0xC5;
  const CMD_READ_EY = 0xC9;

  class FT30402Driver {
    constructor(onStatusChange, onBridgeState) {
      this.onStatusChange = onStatusChange || (() => {});
      this.onBridgeState = onBridgeState || (() => {});
      this.port = null;
      this.reader = null;
      this.writer = null;
      this.ws = null;
      this.mode = "SIM"; // "SIM" | "SERIAL" | "BRIDGE"
      this.connected = false;
      this.polling = false;
      this.toggleAnalog = false;

      this.hwInputs = { E1: false, E2: false, E3: false, E4: false, E5: false, E6: false, E7: false, E8: false };
      this.hwAnalog = { EX: 500, EY: 500 };
      this.motors = [0, 0, 0, 0];
      this.lastTx = [CMD_READ_EX, 0];
      this.lastRx = [0, 0, 0];
      this.bridgeGemma = "F1";
      this.bridgeEstop = false;
    }

    buildMotorByte() {
      return (this.motors[0] & 3) | ((this.motors[1] & 3) << 2) | ((this.motors[2] & 3) << 4) | ((this.motors[3] & 3) << 6);
    }

    setMotors(m1, m2, m3, m4) {
      this.motors[0] = m1 & 3;
      this.motors[1] = m2 & 3;
      this.motors[2] = m3 & 3;
      this.motors[3] = m4 & 3;
    }

    async connect() {
      if (this.mode === "BRIDGE") this.disconnectBridge();
      if (typeof navigator === "undefined" || !("serial" in navigator)) {
        throw new Error("Web Serial indisponible : ouvrez ce fichier dans Google Chrome ou Microsoft Edge.");
      }
      this.port = await navigator.serial.requestPort();
      await this.port.open({ baudRate: 9600, dataBits: 8, stopBits: 1, parity: "none", flowControl: "none" });
      this.writer = this.port.writable.getWriter();
      this.reader = this.port.readable.getReader();
      this.mode = "SERIAL";
      this.connected = true;
      this.onStatusChange(true, "SERIAL");
      this._pollLoop();
    }

    async disconnect() {
      if (this.mode === "BRIDGE") {
        this.disconnectBridge();
        return;
      }
      this.polling = false;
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
        if (this.port) await this.port.close();
      } catch (_) {}
      this.writer = null;
      this.reader = null;
      this.port = null;
      this.mode = "SIM";
      this.connected = false;
      for (let i = 1; i <= 8; i++) this.hwInputs[`E${i}`] = false;
      this.onStatusChange(false, "SIM");
    }

    connectBridge(wsUrl, clientName = "CODESYS Studio (ST)") {
      return new Promise((resolve, reject) => {
        if (this.mode === "SERIAL") {
          this.disconnect();
        }
        const defaultUrl = (typeof location !== "undefined" && location.protocol.startsWith("http"))
          ? `${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}/ws`
          : "ws://127.0.0.1:8402/ws";
        const url = wsUrl || defaultUrl;
        let settled = false;
        const sock = new WebSocket(url);
        this.ws = sock;

        const timer = setTimeout(() => {
          if (!settled) {
            settled = true;
            try { sock.close(); } catch (_) {}
            reject(new Error(`Serveur SCADA injoignable sur ${url}. Lancez 'python -m scada_server.server'.`));
          }
        }, 3500);

        sock.onopen = () => {
          clearTimeout(timer);
          this.mode = "BRIDGE";
          this.connected = true;
          sock.send(JSON.stringify({ type: "hello", name: clientName, role: "plc" }));
          this.onStatusChange(true, "BRIDGE");
          if (!settled) { settled = true; resolve(true); }
        };

        sock.onmessage = (ev) => {
          try {
            const msg = JSON.parse(ev.data);
            if ((msg.type === "state" || msg.type === "hello") && msg.data) {
              const d = msg.data;
              if (d.inputs) {
                for (let i = 1; i <= 8; i++) {
                  this.hwInputs[`E${i}`] = Boolean(d.inputs[`E${i}`]);
                }
              }
              if (d.analog) {
                this.hwAnalog.EX = Number(d.analog.EX || 0);
                this.hwAnalog.EY = Number(d.analog.EY || 0);
              }
              this.lastRx = [Number(d.e_mask || 0), (this.hwAnalog.EX >> 8) & 0xFF, this.hwAnalog.EX & 0xFF];
              this.lastTx = [CMD_READ_EX, Number(d.m_mask || 0)];
              this.bridgeGemma = d.gemma || "F1";
              this.bridgeEstop = Boolean(d.estop);
              this.onBridgeState(d);
            }
          } catch (_) {}
        };

        sock.onerror = () => {
          clearTimeout(timer);
          if (!settled) {
            settled = true;
            reject(new Error(`Connexion WebSocket refusée (${url}). Vérifiez que le serveur SCADA Python est lancé.`));
          }
        };

        sock.onclose = () => {
          clearTimeout(timer);
          if (this.ws === sock) {
            this.ws = null;
            if (this.mode === "BRIDGE") {
              this.mode = "SIM";
              this.connected = false;
              for (let i = 1; i <= 8; i++) this.hwInputs[`E${i}`] = false;
              this.onStatusChange(false, "SIM");
            }
          }
        };
      });
    }

    disconnectBridge() {
      if (this.ws) {
        try { this.ws.send(JSON.stringify({ type: "plc_sync", motors: [0, 0, 0, 0] })); } catch (_) {}
        try { this.ws.close(); } catch (_) {}
        this.ws = null;
      }
      if (this.mode === "BRIDGE") {
        this.mode = "SIM";
        this.connected = false;
        for (let i = 1; i <= 8; i++) this.hwInputs[`E${i}`] = false;
        this.onStatusChange(false, "SIM");
      }
    }

    sendPlcSync(tags = null, ackWrites = null) {
      if (this.mode !== "BRIDGE" || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
      const payload = { type: "plc_sync", motors: this.motors.slice(0, 4) };
      if (tags && typeof tags === "object") payload.tags = tags;
      if (ackWrites && ackWrites.length) payload.ack_writes = ackWrites;
      try { this.ws.send(JSON.stringify(payload)); } catch (_) {}
    }

    async _readBytes(expectedCount, timeoutMs = 150) {
      const buffer = new Uint8Array(expectedCount);
      let offset = 0;
      const start = performance.now();
      while (offset < expectedCount) {
        if (performance.now() - start > timeoutMs) return null;
        const timeoutPromise = new Promise((r) => setTimeout(() => r({ timeout: true }), timeoutMs));
        const res = await Promise.race([this.reader.read(), timeoutPromise]);
        if (res.timeout || res.done) return null;
        if (res.value) {
          for (let i = 0; i < res.value.length && offset < expectedCount; i++) {
            buffer[offset++] = res.value[i];
          }
        }
      }
      return buffer;
    }

    async _pollLoop() {
      if (this.polling) return;
      this.polling = true;
      while (this.polling && this.connected && this.writer && this.reader) {
        try {
          const ch = this.toggleAnalog ? "EX" : "EY";
          this.toggleAnalog = !this.toggleAnalog;
          const cmd = ch === "EX" ? CMD_READ_EX : CMD_READ_EY;
          const mByte = this.buildMotorByte();
          this.lastTx = [cmd, mByte];
          await this.writer.write(new Uint8Array(this.lastTx));
          const resp = await this._readBytes(3, 150);
          if (resp && resp.length === 3) {
            this.lastRx = [resp[0], resp[1], resp[2]];
            for (let i = 0; i < 8; i++) {
              this.hwInputs[`E${i + 1}`] = Boolean(resp[0] & (1 << i));
            }
            this.hwAnalog[ch] = (resp[1] << 8) | resp[2];
          }
        } catch (err) {
          if (err.name === "NetworkError" || err.name === "InvalidStateError") {
            await this.disconnect();
            break;
          }
        }
        await new Promise((r) => setTimeout(r, 45));
      }
    }
  }

  return { FT30402Driver };
});
