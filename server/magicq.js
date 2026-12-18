// Network bridge to MagicQ.
//
// Transports:
//  - "crep":          ChamSys Remote Ethernet Protocol with CREP header (MagicQ setting "ChamSys Rem rx")
//  - "crep-noheader": raw command text over UDP           (MagicQ setting "ChamSys Rem (rx no header)")
//  - "osc":           OSC message "/rpc" with the commands as a string argument (MagicQ OSC receive port)
//
// On MagicQ PC/Mac the remote protocol and OSC need the software unlocked by a Wing or Interface.

import dgram from 'node:dgram';
import { validateCommand } from '../shared/commands.js';

export const DEFAULT_PORTS = { crep: 6553, 'crep-noheader': 6553, osc: 8000 };

/**
 * CREP header (10 bytes) + data. The magic is the 32-bit value 'CREP' stored little-endian,
 * so it appears on the wire as "PERC". Other fields are little-endian too (MagicQ is x86/ARM).
 */
export function encodeCrep(text, seqFwd = 0, seqBkwd = 0) {
  const data = Buffer.from(text, 'latin1');
  const buf = Buffer.alloc(10 + data.length);
  buf.write('PERC', 0, 'latin1');
  buf.writeUInt16LE(0, 4); // version
  buf.writeUInt8(seqFwd & 0xff, 6);
  buf.writeUInt8(seqBkwd & 0xff, 7);
  buf.writeUInt16LE(data.length, 8);
  data.copy(buf, 10);
  return buf;
}

function oscString(s) {
  const raw = Buffer.from(s + '\0', 'utf8');
  const padded = Buffer.alloc(Math.ceil(raw.length / 4) * 4);
  raw.copy(padded);
  return padded;
}

/** Encode an OSC message with string arguments only (all MagicQ /rpc needs). */
export function encodeOsc(address, ...args) {
  return Buffer.concat([oscString(address), oscString(',' + 's'.repeat(args.length)), ...args.map(oscString)]);
}

export class MagicQBridge {
  constructor(getSettings, onLog = () => {}) {
    this.getSettings = getSettings;
    this.onLog = onLog;
    this.seq = 0;
    this.socket = null;
  }

  ensureSocket() {
    if (this.socket) return this.socket;
    this.socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    this.socket.on('error', (err) => this.onLog({ level: 'error', text: `UDP socket error: ${err.message}` }));
    this.socket.bind(() => {
      try { this.socket.setBroadcast(true); } catch { /* not fatal */ }
    });
    return this.socket;
  }

  /**
   * Validate and send a list of command strings as a single packet.
   * @returns {Promise<{sent:boolean, packet:string, dryRun?:boolean}>}
   */
  async send(commands, { allowGridLoad = false } = {}) {
    if (!Array.isArray(commands) || !commands.length) throw Object.assign(new Error('No commands'), { status: 400 });
    for (const c of commands) {
      const err = validateCommand(c, { allowGridLoad });
      if (err) throw Object.assign(new Error(err), { status: 400 });
    }
    const s = this.getSettings().magicq;
    const packetText = commands.map((c) => c.replace(/\s+/g, '')).join('');

    if (!s.enabled || !s.host) {
      this.onLog({ level: 'dry', text: packetText, note: s.host ? 'sending disabled' : 'no console IP set' });
      return { sent: false, dryRun: true, packet: packetText };
    }

    const protocol = s.protocol in DEFAULT_PORTS ? s.protocol : 'crep';
    const port = Number(s.port) || DEFAULT_PORTS[protocol];
    let buf;
    if (protocol === 'osc') buf = encodeOsc('/rpc', packetText);
    else if (protocol === 'crep-noheader') buf = Buffer.from(packetText, 'latin1');
    else buf = encodeCrep(packetText, this.seq++);

    const socket = this.ensureSocket();
    await new Promise((resolve, reject) => {
      socket.send(buf, port, s.host, (err) => (err ? reject(err) : resolve()));
    }).catch((err) => {
      this.onLog({ level: 'error', text: packetText, note: err.message });
      throw err;
    });
    this.onLog({ level: 'sent', text: packetText, note: `${protocol} → ${s.host}:${port}` });
    return { sent: true, packet: packetText };
  }

  close() {
    this.socket?.close();
    this.socket = null;
  }
}
