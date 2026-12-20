// Tipos de etiqueta, detecção do arquivo e renderização (ZPL, PDF e imagem).

export const PROFILES = [
  { id: "ml-sku", group: "ml", name: "Etiqueta SKU", desc: "40 × 25 mm · 2 colunas", labelW: 40, labelH: 25, columns: 2, roll: "sku", tag: "Principal" },
  { id: "ml-master", group: "ml", name: "Etiqueta Master", desc: "100 × 150 mm · caixa", labelW: 100, labelH: 150, columns: 1, roll: "a6" },
  { id: "ml-place", group: "ml", name: "Etiqueta Place", desc: "Envio p/ agência · 100 × 150", labelW: 100, labelH: 150, columns: 1, roll: "a6" },
  { id: "ml-flex", group: "ml", name: "Etiqueta Flex", desc: "Entrega Flex · 100 × 150", labelW: 100, labelH: 150, columns: 1, roll: "a6" },
  { id: "amz-envio", group: "other", name: "Amazon envio", desc: "100 × 150 mm", labelW: 100, labelH: 150, columns: 1, roll: "a6" },
  { id: "amz-fnsku", group: "other", name: "Amazon FNSKU", desc: "50 × 25 mm", labelW: 50, labelH: 25, columns: 1, roll: "fnsku" },
  { id: "shopee", group: "other", name: "Shopee", desc: "Envio · 100 × 150", labelW: 100, labelH: 150, columns: 1, roll: "a6" },
  { id: "tiktok", group: "other", name: "TikTok Shop", desc: "Envio · 100 × 150", labelW: 100, labelH: 150, columns: 1, roll: "a6" },
  { id: "custom", group: "other", name: "Personalizado", desc: "Tamanho do arquivo", labelW: 100, labelH: 150, columns: 1, roll: "custom" }
];

export const getProfile = id => PROFILES.find(p => p.id === id) || PROFILES[0];

const near = (a, b, tol) => Math.abs(a - b) <= tol;
const round1 = v => Math.round(v * 10) / 10;

/* ===================== ZPL ===================== */

export function analyzeZpl(rawText) {
  const text = String(rawText || "").replace(/^\uFEFF/, "");
  const allBlocks = text.match(/\^XA[\s\S]*?\^XZ/gi) || [];
  const first = text.search(/\^XA/i);
  let prefix = first > 0 ? text.slice(0, first) : "";

  // Blocos sem conteúdo imprimível (só configuração ou gráficos ~DG) viram prefixo.
  const blocks = [];
  for (const block of allBlocks) {
    if (/\^(FO|FT|FD|GB|GF|XG|IM|BC|BQ)/i.test(block)) blocks.push(block);
    else prefix += "\n" + block.replace(/^\^XA/i, "").replace(/\^XZ$/i, "");
  }
  if (!blocks.length) return { ok: false, error: "Nenhuma etiqueta ZPL (^XA … ^XZ) encontrada no arquivo." };

  const sample = blocks.slice(0, 30).join("\n");
  const pw = maxNumber(sample, /\^PW\s*(\d+)/gi);
  const ll = maxNumber(sample, /\^LL\s*(\d+)/gi);

  // Resolução do arquivo: quase todo arquivo de marketplace é 203 dpi (8 pontos/mm).
  let dpmm = 8;
  if (pw && pw / 8 > 112 && pw / 12 <= 112) dpmm = 12;

  const repeated = detectRepeatedColumns(blocks[0], dpmm);
  let widthMm = pw ? pw / dpmm : null;
  let heightMm = ll ? ll / dpmm : null;
  let columns = repeated?.columns || 1;

  const guessedW = !widthMm, guessedH = !heightMm;
  if (!widthMm) {
    // Borda direita real: início do campo + largura do bloco de texto (^FB), da caixa (^GB) ou da imagem (^GF).
    const right = rightEdge(sample);
    widthMm = repeated ? repeated.stepDots * columns / dpmm : Math.max(40, Math.ceil((right + 16) / dpmm / 10) * 10);
  }
  if (!heightMm) {
    const maxY = maxNumber(sample, /\^F[OT]\s*\d+\s*,\s*(\d+)/gi) || 0;
    heightMm = Math.ceil((maxY + 60) / dpmm / 5) * 5;
  }
  // Arquivo sem ^PW/^LL com cara de etiqueta de envio/caixa: usa o padrão 100 x 150 do rolo.
  if ((guessedW || guessedH) && columns === 1 && heightMm >= 110 && heightMm <= 155 && widthMm >= 70 && widthMm <= 110) {
    widthMm = 100; heightMm = 150;
  }

  // Duas colunas de 40 mm (rolo de 80 mm) mesmo sem layout repetido.
  if (columns === 1 && near(widthMm, 80, 6) && heightMm <= 40) columns = 2;

  const labelW = widthMm / columns;
  let profileId = "custom";
  if (columns === 2 && near(labelW, 40, 4) && heightMm <= 40) { profileId = "ml-sku"; heightMm = 25; }
  else if (heightMm >= 120 && widthMm >= 90) profileId = classifyShipping(sample);
  else if (columns === 1 && near(widthMm, 50, 4) && near(heightMm, 25, 4)) profileId = "amz-fnsku";

  return {
    ok: true, kind: "zpl", blocks, prefix, dpmm,
    widthMm: round1(widthMm), heightMm: round1(heightMm), columns, profileId,
    pages: blocks.length,
    // Soma das quantidades pedidas com ^PQ (cada bloco sem ^PQ conta 1).
    requestedQty: blocks.reduce((s, b) => s + Math.max(1, Number(b.match(/\^PQ\s*(\d+)/i)?.[1] || 1)), 0)
  };
}

function classifyShipping(zpl) {
  const t = zpl.toUpperCase();
  if (/FLEX/.test(t)) return "ml-flex";
  if (/AMAZON/.test(t)) return "amz-envio";
  if (/SHOPEE/.test(t)) return "shopee";
  if (/TIKTOK|TIK TOK/.test(t)) return "tiktok";
  // Etiqueta de volume/caixa para o Full (envio de estoque ao centro logístico): é a Master.
  if (/ENTREGAR NA FULL|\^FDVOLUMES|CENTRO LOG|"CONTAINER_TYPE"|"T":"INB"/.test(t)) return "ml-master";
  if (/MERCADO ?ENVIOS|REMETENTE|DESTINAT|PACK ID|PACK_ID|ENVIO|VENDA/.test(t)) return "ml-place";
  return "ml-master";
}

// Maior coordenada X ocupada: cada ^FO/^FT conta até onde o campo termina, não onde começa.
function rightEdge(zpl) {
  let max = 0;
  for (const m of zpl.matchAll(/\^F[OT]\s*(\d+)\s*,\s*\d+([\s\S]*?)\^FS/gi)) {
    const x = Number(m[1]), body = m[2];
    let w = 0;
    const fb = body.match(/\^FB\s*(\d+)/i);
    const gb = body.match(/\^GB\s*(\d+)/i);
    const gf = body.match(/\^GF[ABC]\s*,\s*\d+\s*,\s*\d+\s*,\s*(\d+)/i);
    if (fb) w = Math.max(w, Number(fb[1]));
    if (gb) w = Math.max(w, Number(gb[1]));
    if (gf) w = Math.max(w, Number(gf[1]) * 8);
    if (!w) w = 64;   // texto solto: margem pequena além do início
    max = Math.max(max, x + w);
  }
  return max;
}

function maxNumber(text, regex) {
  let max = 0;
  for (const m of text.matchAll(regex)) { const v = Number(m[1]); if (Number.isFinite(v) && v > max) max = v; }
  return max || null;
}

// Procura o mesmo campo repetido na mesma altura em posições X diferentes (etiquetas lado a lado).
function detectRepeatedColumns(block, dpmm) {
  const re = /\^F[OT]\s*(\d+)\s*,\s*(\d+)([\s\S]*?)\^FS/gi;
  const groups = new Map();
  let fields = 0, maxX = 0, maxY = 0, m;
  while ((m = re.exec(block))) {
    const x = Number(m[1]), y = Number(m[2]);
    // Assinatura = altura + formatação do campo, sem o texto (^FD…): colunas com produtos
    // diferentes lado a lado também contam como layout repetido.
    const sig = `${y}|${m[3].replace(/\^FD[\s\S]*$/i, "").replace(/\s+/g, "").toUpperCase()}`;
    if (!groups.has(sig)) groups.set(sig, []);
    groups.get(sig).push(x);
    fields++; maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
  }
  // Só etiquetas pequenas (até ~45 mm de altura) vêm em colunas lado a lado.
  if (fields < 4 || maxY > dpmm * 45) return null;
  const minDelta = dpmm * 15;
  const bins = new Map();
  for (const [sig, xs] of groups) {
    const u = [...new Set(xs)].sort((a, b) => a - b);
    for (let i = 0; i < u.length; i++) for (let j = i + 1; j < u.length; j++) {
      const d = u[j] - u[i];
      if (d < minDelta) continue;
      const bin = Math.round(d / 5) * 5;
      if (!bins.has(bin)) bins.set(bin, new Set());
      bins.get(bin).add(sig);
    }
  }
  const viable = [...bins.entries()].filter(([, s]) => s.size >= 2).sort((a, b) => a[0] - b[0]);
  if (!viable.length) return null;
  const stepDots = viable[0][0];
  return { columns: Math.max(2, Math.min(4, Math.floor(maxX / stepDots) + 1)), stepDots };
}

/* ---------- renderizador ZPL (carregado só quando precisa) ---------- */

let zplApiPromise = null;
function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src; s.onload = resolve;
    s.onerror = () => reject(new Error(`Não foi possível carregar ${src}`));
    document.head.appendChild(s);
  });
}
async function getZplApi() {
  if (!zplApiPromise) {
    zplApiPromise = (async () => {
      if (!window.zpljs) await loadScript("vendor/zpl-renderer.js");
      return (await window.zpljs.ready).api;
    })().catch(e => { zplApiPromise = null; throw e; });
  }
  return zplApiPromise;
}

// Renderiza todos os blocos. Cada página = uma faixa impressa (ex.: par de SKU 80 × 25).
export async function renderZpl(analysis, size, onProgress, isCancelled) {
  const api = await getZplApi();
  const { blocks, prefix, dpmm } = analysis;
  const batch = 40;
  const pages = [];
  for (let i = 0; i < blocks.length; i += batch) {
    if (isCancelled?.()) throw new Error("cancelado");
    const part = blocks.slice(i, i + batch);
    const result = await api.zplToBase64MultipleAsync(`${prefix}\n${part.join("\n")}`, size.widthMm, size.heightMm, dpmm);
    if (!Array.isArray(result) || result.length !== part.length) {
      throw new Error(`O renderizador devolveu ${Array.isArray(result) ? result.length : 0} imagem(ns) para ${part.length} etiqueta(s).`);
    }
    for (const b64 of result) pages.push({ src: `data:image/png;base64,${b64}` });
    onProgress?.(Math.min(blocks.length, i + batch), blocks.length);
    await tick();
  }
  return pages;
}

/* ===================== PDF e imagem ===================== */

let pdfjsPromise = null;
async function getPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import("../vendor/pdfjs/pdf.min.mjs").then(mod => {
      mod.GlobalWorkerOptions.workerSrc = new URL("../vendor/pdfjs/pdf.worker.min.mjs", import.meta.url).href;
      return mod;
    }).catch(e => { pdfjsPromise = null; throw e; });
  }
  return pdfjsPromise;
}

export async function analyzePdf(buffer) {
  const pdfjs = await getPdfjs();
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buffer) }).promise;
  const page = await doc.getPage(1);
  const vp = page.getViewport({ scale: 1 });
  const wMm = vp.width * 25.4 / 72, hMm = vp.height * 25.4 / 72;
  // Página já no tamanho da etiqueta?
  let profileId = "ml-flex", widthMm = 100, heightMm = 150, columns = 1, pairPages = false;
  if (near(wMm, 80, 5) && near(hMm, 25, 4)) { profileId = "ml-sku"; widthMm = 80; heightMm = 25; columns = 2; }
  else if (near(wMm, 40, 4) && near(hMm, 25, 4)) { profileId = "ml-sku"; widthMm = 80; heightMm = 25; columns = 2; pairPages = true; }
  else if (near(wMm, 50, 4) && near(hMm, 25, 4)) { profileId = "amz-fnsku"; widthMm = 50; heightMm = 25; }
  else {
    try {
      const txt = (await page.getTextContent()).items.map(i => i.str).join(" ");
      profileId = classifyShipping(txt);
      if (profileId === "ml-master") profileId = /flex/i.test(txt) ? "ml-flex" : "ml-place";
    } catch { /* sem texto: mantém Flex */ }
  }
  return {
    ok: true, kind: "pdf", doc, pageMm: [round1(wMm), round1(hMm)], widthMm, heightMm, columns, profileId, dpmm: 8,
    pairPages, pages: pairPages ? Math.ceil(doc.numPages / 2) : doc.numPages
  };
}

export async function renderPdf(analysis, size, dpmm, onProgress, isCancelled) {
  const { doc } = analysis;
  const pages = [];
  // PDF com uma etiqueta de 40 × 25 por página: junta de duas em duas para o rolo de 2 colunas.
  const pair = analysis.pairPages && size.columns === 2;
  const cellW = pair ? size.widthMm / 2 : size.widthMm;
  const targetW = Math.round(cellW * dpmm), targetH = Math.round(size.heightMm * dpmm);
  let pending = null;
  for (let n = 1; n <= doc.numPages; n++) {
    if (isCancelled?.()) throw new Error("cancelado");
    const page = await doc.getPage(n);
    const base = page.getViewport({ scale: 1 });
    const pageMmW = base.width * 25.4 / 72;
    // Páginas grandes (A4) são renderizadas com mais detalhe porque a etiqueta é recortada depois.
    const big = pageMmW > cellW * 1.3;
    const scale = dpmm * (big ? 2 : 1) * 25.4 / 72 * Math.max(1, cellW / pageMmW);
    const vp = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(vp.width); canvas.height = Math.ceil(vp.height);
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    const fitted = fitToLabel(canvas, targetW, targetH, big);
    if (!pair) {
      pages.push({ src: fitted.toDataURL("image/png") });
    } else if (!pending) {
      pending = fitted;
    } else {
      pages.push({ src: joinPair(pending, fitted).toDataURL("image/png") });
      pending = null;
    }
    onProgress?.(n, doc.numPages);
    await tick();
  }
  if (pending) pages.push({ src: joinPair(pending, null).toDataURL("image/png") });
  return pages;
}

function joinPair(left, right) {
  const c = document.createElement("canvas");
  c.width = left.width * 2; c.height = left.height;
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(left, 0, 0);
  if (right) ctx.drawImage(right, left.width, 0);
  return c;
}

export async function renderImageFile(file, size, dpmm) {
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    const c = document.createElement("canvas");
    c.width = img.naturalWidth; c.height = img.naturalHeight;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0);
    const tw = Math.round(size.widthMm * dpmm), th = Math.round(size.heightMm * dpmm);
    return [{ src: fitToLabel(c, tw, th, true).toDataURL("image/png") }];
  } finally { URL.revokeObjectURL(url); }
}

// Recorta as margens brancas (quando a página é maior que a etiqueta) e encaixa sem distorcer.
function fitToLabel(src, tw, th, crop) {
  let sx = 0, sy = 0, sw = src.width, sh = src.height;
  if (crop) {
    const box = contentBox(src);
    if (box) {
      const pad = Math.round(Math.min(src.width, src.height) * 0.01);
      sx = Math.max(0, box.x - pad); sy = Math.max(0, box.y - pad);
      sw = Math.min(src.width - sx, box.w + pad * 2); sh = Math.min(src.height - sy, box.h + pad * 2);
    }
  }
  const out = document.createElement("canvas");
  out.width = tw; out.height = th;
  const ctx = out.getContext("2d");
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, tw, th);
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high";
  // Conteúdo deitado numa etiqueta em pé: gira 90°.
  const rotate = (sw > sh * 1.15) !== (tw > th * 1.15) && Math.abs(sw / sh - tw / th) > 0.3;
  if (rotate) {
    const s = Math.min(tw / sh, th / sw);
    const dw = sw * s, dh = sh * s;
    ctx.save();
    ctx.translate(tw / 2, th / 2);
    ctx.rotate(Math.PI / 2);
    ctx.drawImage(src, sx, sy, sw, sh, -dw / 2, -dh / 2, dw, dh);
    ctx.restore();
  } else {
    const s = Math.min(tw / sw, th / sh);
    const dw = sw * s, dh = sh * s;
    ctx.drawImage(src, sx, sy, sw, sh, (tw - dw) / 2, (th - dh) / 2, dw, dh);
  }
  return out;
}

function contentBox(canvas) {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const { width: w, height: h } = canvas;
  const data = ctx.getImageData(0, 0, w, h).data;
  let minX = w, minY = h, maxX = -1, maxY = -1;
  const step = w * h > 4e6 ? 2 : 1;
  for (let y = 0; y < h; y += step) {
    for (let x = 0; x < w; x += step) {
      const i = (y * w + x) * 4;
      if (data[i] + data[i + 1] + data[i + 2] < 600) {
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return null;
  return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

/* ===================== utilidades ===================== */

export function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("imagem inválida"));
    img.src = src;
  });
}

// Quais colunas de cada página estão em branco (ex.: último par com quantidade ímpar).
export async function blankColumns(src, columns) {
  if (columns <= 1) return [false];
  const img = await loadImage(src);
  const w = 160, h = Math.max(20, Math.round(160 * img.naturalHeight / img.naturalWidth));
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;
  const res = [];
  for (let col = 0; col < columns; col++) {
    const x0 = Math.floor(col * w / columns), x1 = Math.floor((col + 1) * w / columns);
    let dark = 0;
    for (let y = 0; y < h; y++) for (let x = x0; x < x1; x++) {
      const i = (y * w + x) * 4;
      if (data[i] < 160) dark++;
    }
    res.push(dark < 3);
  }
  return res;
}

export const tick = () => new Promise(r => setTimeout(r, 0));
