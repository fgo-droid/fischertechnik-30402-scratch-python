"""
Serveur Modbus TCP léger en Python pur (asyncio, zéro dépendance externe).
Expose l'interface fischertechnik 30 402 selon un mapping industriel standard :
  - FC1 / FC5 / FC15 (Coils) :
      0..3 : M1..M4 Droite (Marche)
      4..7 : M1..M4 Gauche
      8    : Arrêt d'Urgence SCADA (E-Stop)
  - FC2 (Discrete Inputs) :
      0..7 : E1..E8 (état effectif, forçages inclus)
  - FC4 (Input Registers, 16-bit non signé) :
      0 : EX (0..1000)
      1 : EY (0..1000)
      2 : Octet entrées E1..E8 (e_mask)
      3 : Octet moteurs M1..M4 (m_mask)
      4 : Nombre d'alarmes actives
      5 : Code GEMMA (0=A1, 1=A6, 2=F1, 3=F4, 4=D1)
      6 : Fréquence scan (Hz)
  - FC3 / FC6 / FC16 (Holding Registers) :
      0..3 : État brut M1..M4 (0=Stop, 1=Gauche, 2=Droite, 3=Frein)
      4    : Mode GEMMA (0..4)
      5    : Consigne 1 (PLC_PRG.nConsigne)
      6    : Seuil Haut (PLC_PRG.nSeuilHaut)
      7..15: Registres utilisateurs libres (MB.HR7..MB.HR15)
"""

from __future__ import annotations

import asyncio
import struct
from typing import Callable, Dict, List, Optional


GEMMA_TO_CODE = {"A1": 0, "A6": 1, "F1": 2, "F4": 3, "D1": 4}
CODE_TO_GEMMA = {v: k for k, v in GEMMA_TO_CODE.items()}


class ModbusTCPServer:
    """Serveur Modbus TCP asynchrone connecté au Tag Broker du SCADA."""

    def __init__(
        self,
        host: str = "0.0.0.0",
        port: int = 5020,
        read_state_cb: Optional[Callable[[], Dict]] = None,
        write_motor_cb: Optional[Callable[[int, int], None]] = None,
        write_estop_cb: Optional[Callable[[bool], None]] = None,
        write_gemma_cb: Optional[Callable[[str], None]] = None,
        write_tag_cb: Optional[Callable[[str, int], None]] = None,
    ):
        self.host = host
        self.port = port
        self._read_state = read_state_cb
        self._write_motor = write_motor_cb
        self._write_estop = write_estop_cb
        self._write_gemma = write_gemma_cb
        self._write_tag = write_tag_cb

        self._server: Optional[asyncio.AbstractServer] = None
        self.running = False
        self.request_count = 0
        self.connected_clients = 0
        self.last_error: Optional[str] = None
        self._user_hr: List[int] = [0] * 16

    async def start(self) -> bool:
        if self.running:
            return True
        try:
            self._server = await asyncio.start_server(self._handle_client, self.host, self.port)
            self.running = True
            self.last_error = None
            return True
        except OSError as exc:
            self.last_error = str(exc)
            self.running = False
            return False

    async def stop(self) -> None:
        if self._server is not None:
            self._server.close()
            try:
                await self._server.wait_closed()
            except Exception:
                pass
            self._server = None
        self.running = False

    async def _handle_client(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        self.connected_clients += 1
        try:
            while True:
                mbap = await reader.readexactly(7)
                tx_id, proto_id, length, unit_id = struct.unpack(">HHHB", mbap)
                if proto_id != 0 or length < 2 or length > 260:
                    break
                pdu = await reader.readexactly(length - 1)
                self.request_count += 1
                resp_pdu = self._process_pdu(pdu)
                resp_mbap = struct.pack(">HHHB", tx_id, 0, len(resp_pdu) + 1, unit_id)
                writer.write(resp_mbap + resp_pdu)
                await writer.drain()
        except (asyncio.IncompleteReadError, ConnectionResetError, BrokenPipeError):
            pass
        except Exception:
            pass
        finally:
            self.connected_clients = max(0, self.connected_clients - 1)
            try:
                writer.close()
                await writer.wait_closed()
            except Exception:
                pass

    def _get_coils(self) -> List[int]:
        st = self._read_state() if self._read_state else {}
        motors = st.get("motors", [0, 0, 0, 0])
        coils = [0] * 16
        for i in range(4):
            coils[i] = 1 if motors[i] == 2 else 0      # Droite / Marche
            coils[4 + i] = 1 if motors[i] == 1 else 0  # Gauche
        coils[8] = 1 if st.get("estop", False) else 0
        return coils

    def _get_discrete_inputs(self) -> List[int]:
        st = self._read_state() if self._read_state else {}
        inputs = st.get("inputs", {})
        return [1 if inputs.get(f"E{i}", False) else 0 for i in range(1, 9)]

    def _get_input_registers(self) -> List[int]:
        st = self._read_state() if self._read_state else {}
        analog = st.get("analog", {})
        return [
            int(analog.get("EX", 0)) & 0xFFFF,
            int(analog.get("EY", 0)) & 0xFFFF,
            int(st.get("e_mask", 0)) & 0xFFFF,
            int(st.get("m_mask", 0)) & 0xFFFF,
            len(st.get("alarms_active", [])) & 0xFFFF,
            GEMMA_TO_CODE.get(st.get("gemma", "A1"), 0) & 0xFFFF,
            int(round(st.get("scan_hz", 20))) & 0xFFFF,
            0,
        ]

    def _get_holding_registers(self) -> List[int]:
        st = self._read_state() if self._read_state else {}
        motors = st.get("motors", [0, 0, 0, 0])
        tags = st.get("tags", {})
        regs = list(self._user_hr)
        for i in range(4):
            regs[i] = int(motors[i]) & 0xFFFF
        regs[4] = GEMMA_TO_CODE.get(st.get("gemma", "A1"), 0)
        regs[5] = int(tags.get("PLC_PRG.nConsigne", regs[5])) & 0xFFFF
        regs[6] = int(tags.get("PLC_PRG.nSeuilHaut", regs[6])) & 0xFFFF
        return regs

    def _apply_coil(self, addr: int, value: bool) -> None:
        if 0 <= addr <= 3 and self._write_motor:
            self._write_motor(addr + 1, 2 if value else 0)
        elif 4 <= addr <= 7 and self._write_motor:
            self._write_motor(addr - 3, 1 if value else 0)
        elif addr == 8 and self._write_estop:
            self._write_estop(bool(value))

    def _apply_holding_register(self, addr: int, val: int) -> None:
        val16 = int(val) & 0xFFFF
        if 0 <= addr <= 3 and self._write_motor:
            self._write_motor(addr + 1, val16 & 3)
        elif addr == 4 and self._write_gemma:
            gemma = CODE_TO_GEMMA.get(val16)
            if gemma:
                self._write_gemma(gemma)
        elif addr == 5 and self._write_tag:
            self._user_hr[5] = val16
            self._write_tag("PLC_PRG.nConsigne", val16)
        elif addr == 6 and self._write_tag:
            self._user_hr[6] = val16
            self._write_tag("PLC_PRG.nSeuilHaut", val16)
        elif 7 <= addr < len(self._user_hr):
            self._user_hr[addr] = val16
            if self._write_tag:
                self._write_tag(f"MB.HR{addr}", val16)

    @staticmethod
    def _pack_bits(bits: List[int]) -> bytes:
        nbytes = (len(bits) + 7) // 8
        out = bytearray(nbytes)
        for idx, b in enumerate(bits):
            if b:
                out[idx // 8] |= 1 << (idx % 8)
        return bytes(out)

    def _process_pdu(self, pdu: bytes) -> bytes:
        fc = pdu[0]
        try:
            if fc in (1, 2):  # Read Coils / Discrete Inputs
                addr, qty = struct.unpack(">HH", pdu[1:5])
                table = self._get_coils() if fc == 1 else self._get_discrete_inputs()
                if qty < 1 or addr + qty > len(table):
                    return bytes([fc | 0x80, 0x02])
                packed = self._pack_bits(table[addr : addr + qty])
                return bytes([fc, len(packed)]) + packed

            if fc in (3, 4):  # Read Holding / Input Registers
                addr, qty = struct.unpack(">HH", pdu[1:5])
                table = self._get_holding_registers() if fc == 3 else self._get_input_registers()
                if qty < 1 or addr + qty > len(table):
                    return bytes([fc | 0x80, 0x02])
                vals = table[addr : addr + qty]
                return bytes([fc, len(vals) * 2]) + struct.pack(f">{len(vals)}H", *vals)

            if fc == 5:  # Write Single Coil
                addr, raw = struct.unpack(">HH", pdu[1:5])
                if addr > 15:
                    return bytes([fc | 0x80, 0x02])
                self._apply_coil(addr, raw == 0xFF00)
                return pdu[:5]

            if fc == 6:  # Write Single Register
                addr, val = struct.unpack(">HH", pdu[1:5])
                if addr >= len(self._user_hr):
                    return bytes([fc | 0x80, 0x02])
                self._apply_holding_register(addr, val)
                return pdu[:5]

            if fc == 15:  # Write Multiple Coils
                addr, qty, byte_count = struct.unpack(">HHB", pdu[1:6])
                data = pdu[6 : 6 + byte_count]
                if addr + qty > 16:
                    return bytes([fc | 0x80, 0x02])
                for i in range(qty):
                    bit = bool(data[i // 8] & (1 << (i % 8)))
                    self._apply_coil(addr + i, bit)
                return struct.pack(">BHH", fc, addr, qty)

            if fc == 16:  # Write Multiple Registers
                addr, qty, byte_count = struct.unpack(">HHB", pdu[1:6])
                if addr + qty > len(self._user_hr) or byte_count != qty * 2:
                    return bytes([fc | 0x80, 0x02])
                vals = struct.unpack(f">{qty}H", pdu[6 : 6 + byte_count])
                for i, v in enumerate(vals):
                    self._apply_holding_register(addr + i, v)
                return struct.pack(">BHH", fc, addr, qty)

            return bytes([fc | 0x80, 0x01])  # Illegal function
        except Exception:
            return bytes([fc | 0x80, 0x04])  # Slave device failure
