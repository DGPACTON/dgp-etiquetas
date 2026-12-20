// Impressão direta: monta a imagem no tamanho do rolo, converte para preto e branco
// e envia em TSPL (Tomate e similares) ou ZPL (Zebra e similares).

import { loadImage, tick } from "./labels.js";

/* ===================== configurações ===================== */

export const DEFAULT_CALIB = {
  // Medido na MDK-022 com rolo 40 × 25 de 2 colunas: coluna esquerda sai ~1,5 mm para a direita.
  sku: { x: [-1.5, 0], y: 0, gap: 2 },
  a6: { x: [0], y: 0, gap: 2 },
  fnsku: { x: [0], y: 0, gap: 2 },
  custom: { x: [0, 0, 0], y: 0, gap: 2 }
};

const DEFAULTS = {
  lang: "tspl", dpmm: 8, density: 8, speed: 4, rotate: false, reinforce: false,
  calib: structuredClone(DEFAULT_CALIB)
};

export function loadSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem("dgp-printer") || "null");
    if (!saved) return structuredClone(DEFAULTS);
    const s = { ...structuredClone(DEFAULTS), ...saved };
    s.calib = { ...structuredClone(DEFAULT_CALIB), ...(saved.calib || {}) };
    return s;
  } catch { return structuredClone(DEFAULTS); }
}
export function saveSettings(s) {
  try { localStorage.setItem("dgp-printer", JSON.stringify(s)); } catch { /* opcional */ }
}

/* ===================== imagem → pontos da impressora ===================== */

// layout = { labelW, labelH, columns, roll }
export function stripSizeDots(layout, dpmm) {
  const w = Math.ceil(layout.labelW * layout.columns * dpmm / 8) * 8;
  const h = Math.round(layout.labelH * dpmm);
  return { w, h };
}

// Desenha a página na faixa do rolo, aplicando o ajuste de cada coluna.
export async function composeStrip(src, layout, settings, { calibrate = true } = {}) {
  const dpmm = settings.dpmm;
  const { w, h } = stripSizeDots(layout, dpmm);
  const img = typeof src === "string" ? await loadImage(src) : src;
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, w, h);
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high";
  const cal = settings.calib[layout.roll] || DEFAULT_CALIB.custom;
  const cols = layout.columns;
  const cellW = layout.labelW * dpmm;
  const dy = calibrate ? (cal.y || 0) * dpmm : 0;
  const srcCellW = img.naturalWidth ? img.naturalWidth / cols : img.width / cols;
  const srcH = img.naturalHeight || img.height;
  for (let col = 0; col < cols; col++) {
    const dx = col * cellW + (calibrate ? (cal.x?.[col] || 0) * dpmm : 0);
    ctx.drawImage(img, col * srcCellW, 0, srcCellW, srcH, dx, dy, cellW, h);
  }
  return c;
}

// Converte em 1 bit por ponto. Retorna linhas com bit 1 = preto.
export function toMono(canvas, settings) {
  const { width: w, height: h } = canvas;
  const data = canvas.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, w, h).data;
  const threshold = settings.reinforce ? 190 : 150;
  const wb = Math.ceil(w / 8);
  const bits = new Uint8Array(wb * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      if (lum < threshold && data[i + 3] > 40) bits[y * wb + (x >> 3)] |= 0x80 >> (x & 7);
    }
  }
  if (settings.rotate) rotate180(bits, wb, h, w);
  return { bits, wb, w, h };
}

function rotate180(bits, wb, h, w) {
  const copy = bits.slice();
  bits.fill(0);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (copy[y * wb + (x >> 3)] & (0x80 >> (x & 7))) {
      const nx = w - 1 - x, ny = h - 1 - y;
      bits[ny * wb + (nx >> 3)] |= 0x80 >> (nx & 7);
    }
  }
}

// Imagem preto e branco para PDF/prévia.
export function monoToCanvas(mono) {
  const c = document.createElement("canvas");
  c.width = mono.w; c.height = mono.h;
  const ctx = c.getContext("2d");
  const img = ctx.createImageData(mono.w, mono.h);
  for (let y = 0; y < mono.h; y++) for (let x = 0; x < mono.w; x++) {
    const black = mono.bits[y * mono.wb + (x >> 3)] & (0x80 >> (x & 7));
    const i = (y * mono.w + x) * 4;
    const v = black ? 0 : 255;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v; img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

/* ===================== linguagens ===================== */

const enc = new TextEncoder();
const concat = parts => {
  const len = parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(len);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};

export function jobHeader(layout, settings) {
  if (settings.lang !== "tspl") return new Uint8Array(0);
  const cal = settings.calib[layout.roll] || DEFAULT_CALIB.custom;
  const wMm = layout.labelW * layout.columns;
  return enc.encode([
    `SIZE ${wMm} mm,${layout.labelH} mm`,
    `GAP ${cal.gap ?? 2} mm,0 mm`,
    "DIRECTION 0,0",
    "REFERENCE 0,0",
    `DENSITY ${settings.density}`,
    `SPEED ${settings.speed}`,
    "SET TEAR ON",
    ""
  ].join("\r\n"));
}

// TSPL: o CLS já deixa a página toda branca, então só mandamos os blocos que têm preto.
// A imagem é cortada em faixas de BAND linhas; em cada faixa, trechos brancos com GAP bytes
// ou mais (8 pontos por byte) ficam de fora. Em etiquetas 100x150 isso corta boa parte dos dados.
const BAND = 24, GAP = 3;
export function tsplBitmaps(mono) {
  const { bits, wb, h } = mono;
  const parts = [];
  for (let y0 = 0; y0 < h; y0 += BAND) {
    const rows = Math.min(BAND, h - y0);
    const used = new Uint8Array(wb);
    for (let y = y0; y < y0 + rows; y++) {
      const off = y * wb;
      for (let x = 0; x < wb; x++) if (bits[off + x]) used[x] = 1;
    }
    let x = 0;
    while (x < wb) {
      if (!used[x]) { x++; continue; }
      let end = x, zeros = 0;
      for (let k = x; k < wb; k++) {
        if (used[k]) { end = k; zeros = 0; } else if (++zeros >= GAP) break;
      }
      const w = end - x + 1;
      const data = new Uint8Array(w * rows);
      for (let r = 0; r < rows; r++) {
        const off = (y0 + r) * wb + x;
        for (let k = 0; k < w; k++) data[r * w + k] = ~bits[off + k] & 0xff;   // TSPL: bit 0 = preto
      }
      parts.push(enc.encode(`BITMAP ${x * 8},${y0},${w},${rows},0,`), data, enc.encode("\r\n"));
      x = end + 1;
    }
  }
  return parts;
}

export function pageCommands(mono, settings, copies = 1) {
  if (settings.lang === "tspl") {
    return concat([
      enc.encode("CLS\r\n"),
      ...tsplBitmaps(mono),
      enc.encode(`PRINT 1,${copies}\r\n`)
    ]);
  }
  // ZPL: ^GFA em hexadecimal, bit 1 = preto.
  const total = mono.bits.length;
  let hex = "";
  const H = "0123456789ABCDEF";
  for (let i = 0; i < total; i++) hex += H[mono.bits[i] >> 4] + H[mono.bits[i] & 15];
  const darkness = Math.round((settings.density - 8) * 2);
  return enc.encode(
    `^XA^PW${mono.w}^LL${mono.h}^LH0,0~SD${String(Math.max(0, Math.min(30, 15 + darkness))).padStart(2, "0")}` +
    `^FO0,0^GFA,${total},${total},${mono.wb},${hex}^FS^PQ${copies}^XZ\r\n`
  );
}

/* ===================== conexões ===================== */

const SPP_UUID = "00001101-0000-1000-8000-00805f9b34fb";
// Serviços BLE usados por impressoras de etiqueta chinesas (Tomate, Xprinter, HPRT, Gprinter…).
const BLE_SERVICES = [
  0x18f0, 0xff00, 0xfee7, 0xae30, 0xae3a, 0xffe0, 0xff12,
  "49535343-fe7d-4ae5-8fa9-9fafd205e455",
  "e7810a71-73ae-499d-8c15-faa9aef0c3f2"
];

export const support = {
  serial: typeof navigator !== "undefined" && "serial" in navigator,
  ble: typeof navigator !== "undefined" && "bluetooth" in navigator
};

// A porta só fica aberta durante a impressão (e alguns segundos depois). Assim a mesma COM
// continua livre para as impressoras do Windows (Etiqueta SKU / Etiqueta Master) e outros programas.
const SERIAL_IDLE_MS = 5000;
class SerialConnection {
  constructor(port) { this.port = port; this.type = "serial"; this.writer = null; this.idle = null; }
  get name() {
    const info = this.port.getInfo?.() || {};
    if (info.bluetoothServiceClassId) return "Impressora Bluetooth";
    if (info.usbVendorId) return "Impressora USB";
    return "Impressora (porta serial)";
  }
  get baudRate() {
    // Bluetooth (SPP): a velocidade é a do rádio; 115200 evita limitar a porta virtual.
    // Porta serial de verdade (adaptador USB-serial): 9600, padrão de fábrica dessas impressoras.
    return this.port.getInfo?.().bluetoothServiceClassId ? 115200 : 9600;
  }
  async open() {
    await this.ensure();          // confirma que a porta abre
    this.scheduleRelease();
  }
  async ensure() {
    clearTimeout(this.idle);
    if (!this.port.writable) await this.port.open({ baudRate: this.baudRate, bufferSize: 65536 });
    if (!this.writer) this.writer = this.port.writable.getWriter();
  }
  async write(bytes, onChunk) {
    await this.ensure();
    const size = 4096;
    try {
      for (let o = 0; o < bytes.length; o += size) {
        await this.writer.write(bytes.subarray(o, o + size));
        onChunk?.(Math.min(bytes.length, o + size));
      }
    } finally {
      this.scheduleRelease();
    }
  }
  scheduleRelease() {
    clearTimeout(this.idle);
    this.idle = setTimeout(() => this.release(), SERIAL_IDLE_MS);
  }
  async release() {
    clearTimeout(this.idle);
    try { await this.writer?.close(); } catch { /* */ }
    try { this.writer?.releaseLock(); } catch { /* */ }
    this.writer = null;
    try { await this.port.close(); } catch { /* */ }
  }
  async close() { await this.release(); }
}

class BleConnection {
  constructor(device) { this.device = device; this.type = "ble"; this.char = null; }
  get name() { return this.device.name || "Impressora Bluetooth"; }
  async open() {
    const server = this.device.gatt.connected ? this.device.gatt : await this.device.gatt.connect();
    const services = await server.getPrimaryServices();
    let best = null;
    for (const svc of services) {
      let chars = [];
      try { chars = await svc.getCharacteristics(); } catch { continue; }
      for (const ch of chars) {
        const p = ch.properties;
        if (p.writeWithoutResponse && !best?.properties.writeWithoutResponse) best = ch;
        else if (p.write && !best) best = ch;
      }
    }
    if (!best) throw new Error("A impressora conectou, mas não aceitou envio de dados por este Bluetooth.");
    this.char = best;
    this.fast = !!best.properties.writeWithoutResponse;
  }
  async write(bytes, onChunk) {
    if (!this.device.gatt.connected) await this.open();
    const size = this.fast ? 180 : 100;
    for (let o = 0, n = 0; o < bytes.length; o += size, n++) {
      const chunk = bytes.slice(o, o + size);
      if (this.fast) {
        await this.char.writeValueWithoutResponse(chunk);
        if (n % 20 === 19) await new Promise(r => setTimeout(r, 15));
      } else {
        await this.char.writeValueWithResponse(chunk);
      }
      onChunk?.(Math.min(bytes.length, o + size));
    }
  }
  async close() { try { this.device.gatt.disconnect(); } catch { /* */ } }
}

let current = null;
export const getConnection = () => current;

export async function connectSerial() {
  const port = await navigator.serial.requestPort({ allowedBluetoothServiceClassIds: [SPP_UUID] });
  return useConnection(new SerialConnection(port));
}

export async function connectBle() {
  const device = await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: BLE_SERVICES });
  return useConnection(new BleConnection(device));
}

// Reabre automaticamente a porta já autorizada antes (PC).
export async function reconnectSerial() {
  if (!support.serial) return null;
  const ports = await navigator.serial.getPorts();
  if (!ports.length) return null;
  try { return await useConnection(new SerialConnection(ports[0])); } catch { return null; }
}

async function useConnection(conn) {
  if (current) await current.close();
  await conn.open();
  current = conn;
  if (conn.type === "ble") conn.device.addEventListener("gattserverdisconnected", () => { /* reconecta no próximo envio */ });
  return conn;
}

export async function disconnect() {
  if (current) await current.close();
  current = null;
}

// Envia uma lista de páginas. pages: [{ src }], layout, settings.
export async function printPages(pages, layout, settings, { copies = 1, onProgress, isCancelled } = {}) {
  if (!current) throw new Error("Nenhuma impressora conectada.");
  const t0 = performance.now();
  let sent = 0, sendMs = 0;
  await current.write(jobHeader(layout, settings));
  for (let i = 0; i < pages.length; i++) {
    if (isCancelled?.()) throw new Error("cancelado");
    const strip = await composeStrip(pages[i].src, layout, settings);
    const bytes = pageCommands(toMono(strip, settings), settings, copies);
    const s0 = performance.now();
    await current.write(bytes);
    sendMs += performance.now() - s0;
    sent += bytes.length;
    onProgress?.(i + 1, pages.length);
    await tick();
  }
  // Medição guardada para diagnóstico (velocidade da conexão com a impressora).
  const stats = {
    pages: pages.length, kb: +(sent / 1024).toFixed(1),
    totalS: +((performance.now() - t0) / 1000).toFixed(1), sendS: +(sendMs / 1000).toFixed(1),
    kbPerS: sendMs ? +((sent / 1024) / (sendMs / 1000)).toFixed(1) : null, conn: current.type
  };
  try { localStorage.setItem("dgp-ultima-impressao", JSON.stringify({ ...stats, at: new Date().toISOString() })); } catch { /* */ }
  console.info("[DGP] impressão", stats);
  return stats;
}

/* ===================== teste de alinhamento ===================== */

// Moldura a 1 mm da borda de cada etiqueta + cruz no centro. Usa o ajuste atual.
export function alignmentTestPage(layout, settings) {
  const dpmm = settings.dpmm;
  const cellW = Math.round(layout.labelW * dpmm), h = Math.round(layout.labelH * dpmm);
  const c = document.createElement("canvas");
  c.width = cellW * layout.columns; c.height = h;
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
  ctx.strokeStyle = "#000"; ctx.fillStyle = "#000";
  const m = dpmm; // 1 mm
  const cal = settings.calib[layout.roll] || DEFAULT_CALIB.custom;
  for (let col = 0; col < layout.columns; col++) {
    const x0 = col * cellW;
    ctx.lineWidth = 3;
    ctx.strokeRect(x0 + m, m, cellW - 2 * m, h - 2 * m);
    ctx.lineWidth = 2;
    const cx = x0 + cellW / 2, cy = h / 2, arm = Math.min(cellW, h) * 0.12;
    ctx.beginPath(); ctx.moveTo(cx - arm, cy); ctx.lineTo(cx + arm, cy); ctx.moveTo(cx, cy - arm); ctx.lineTo(cx, cy + arm); ctx.stroke();
    const fs = Math.max(14, Math.round(Math.min(cellW, h) * 0.12));
    ctx.font = `bold ${fs}px sans-serif`;
    ctx.textAlign = "center";
    ctx.fillText(layout.columns > 1 ? `COLUNA ${col + 1}` : "ALINHAMENTO", cx, m * 2 + fs);
    ctx.font = `${Math.round(fs * 0.8)}px sans-serif`;
    const off = (cal.x?.[col] || 0).toFixed(1).replace(".", ",");
    ctx.fillText(`ajuste ${off} mm`, cx, h - m * 2 - fs * 0.3);
  }
  return { src: c.toDataURL("image/png") };
}
