import {
  PROFILES, getProfile, analyzeZpl, renderZpl, analyzePdf, renderPdf, renderImageFile, blankColumns
} from "./labels.js";
import {
  loadSettings, saveSettings, DEFAULT_CALIB, support, connectSerial, connectBle, reconnectSerial,
  disconnect, getConnection, printPages, composeStrip, toMono, monoToCanvas, alignmentTestPage
} from "./printer.js";
import { listHistory, getHistoryFile, addHistory } from "./store.js";

const VERSION = "1.1.4";
const $ = id => document.getElementById(id);

const ROLL_LAYOUTS = {
  sku: { labelW: 40, labelH: 25, columns: 2, roll: "sku", name: "40 × 25 mm · 2 colunas" },
  a6: { labelW: 100, labelH: 150, columns: 1, roll: "a6", name: "100 × 150 mm" },
  fnsku: { labelW: 50, labelH: 25, columns: 1, roll: "fnsku", name: "50 × 25 mm" }
};

const state = {
  settings: loadSettings(),
  selected: localStorage.getItem("dgp-profile") || "ml-sku",
  file: null, analysis: null, layout: null,
  pages: [], blanks: [], index: 0,
  range: "all", busy: false, cancelled: false
};

/* ===================== início ===================== */

// init() é chamado no fim do arquivo, depois de todas as constantes existirem.
function init() {
  $("appVersion").textContent = `Versão ${VERSION}`;
  buildProfiles();
  bindEvents();
  refreshSettingsUi();
  refreshPrinterUi();
  refreshHistory();
  reconnectSerial().then(conn => { if (conn) { refreshPrinterUi(); toast(`Impressora conectada: ${conn.name}`, "success"); } });
  if (!/Android/i.test(navigator.userAgent)) $("shareHint").hidden = true;
  registerServiceWorker();
  handleLaunchFiles();
  handleSharedFiles();
}

const ICONS = {
  "ml-sku": "M3 5h2v14H3zm3 0h1v14H6zm2 0h3v14H8zm4 0h1v14h-1zm2 0h2v14h-2zm3 0h1v14h-1zm2 0h2v14h-2z",
  "ml-master": "M12 2 3 6.5v11L12 22l9-4.5v-11zm0 2.2 6.6 3.3L12 10.8 5.4 7.5zM5 9.1l6 3v7.6l-6-3zm8 10.6v-7.6l6-3v7.6z",
  "ml-place": "M4 4h16l1.2 5.2A3 3 0 0 1 19 12.4V20H5v-7.6a3 3 0 0 1-2.2-3.2zm3 10v4h4v-4zm6 0v3h4v-3z",
  "ml-flex": "M13 2 4 14h6.5L9.5 22 19 9.5h-6.6z",
  "amz-envio": "M20 8h-3V4H3a2 2 0 0 0-2 2v11h2a3 3 0 0 0 6 0h6a3 3 0 0 0 6 0h2v-5zM6 18.5a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3zm13.5-9 2 2.5H17V9.5zM18 18.5a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3z",
  "amz-fnsku": "M21.4 11.6 12.4 2.6A2 2 0 0 0 11 2H4a2 2 0 0 0-2 2v7c0 .55.22 1.05.59 1.42l9 9a2 2 0 0 0 2.82 0l7-7a2 2 0 0 0 0-2.82zM5.5 7A1.5 1.5 0 1 1 7 5.5 1.5 1.5 0 0 1 5.5 7z",
  "shopee": "M18 6h-2a4 4 0 0 0-8 0H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2zm-6-2a2 2 0 0 1 2 2h-4a2 2 0 0 1 2-2zm0 10a4 4 0 0 1-4-4h2a2 2 0 0 0 4 0h2a4 4 0 0 1-4 4z",
  "tiktok": "M17 10.5V7a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-3.5l4 4v-11z",
  "custom": "M17 15h2V7a2 2 0 0 0-2-2H9v2h8zM7 17V1H5v4H1v2h4v10a2 2 0 0 0 2 2h10v4h2v-4h4v-2z"
};
// Pictogramas de traço dos tipos do Mercado Livre (geometria da etiqueta).
const PICTOS = {
  "ml-sku": `<rect x="2.5" y="9" width="12.5" height="14" rx="1.5"/><rect x="17" y="9" width="12.5" height="14" rx="1.5"/><path d="M5.5 13v6M8 13v6M10.5 13v6M20 13v6M22.5 13v6M25 13v6" stroke-width="1.4"/>`,
  "ml-master": `<path d="M16 3 4 9v14l12 6 12-6V9z"/><path d="M4 9l12 6 12-6M16 15v14"/>`,
  "ml-place": `<path d="M5 13h22v15H5z"/><path d="M4 13l2.5-8h19l2.5 8"/><path d="M13 28v-8h6v8"/>`,
  "ml-flex": `<path d="M18 3 7 18h8l-2 11 12-16h-8z"/>`
};
const icon = (id, size = 22) => PICTOS[id]
  ? `<svg viewBox="0 0 32 32" width="${size}" height="${size}" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round">${PICTOS[id]}</svg>`
  : `<svg viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true"><path fill="currentColor" d="${ICONS[id] || ICONS.custom}"/></svg>`;

function buildProfiles() {
  const make = p => {
    const b = document.createElement("button");
    b.type = "button"; b.className = "profile"; b.dataset.profile = p.id;
    // No celular some o "Etiqueta " do nome e aparece só o tamanho (ex.: SKU · 40×25).
    const name = p.name.startsWith("Etiqueta ") ? `<span class="p-pre">Etiqueta </span>${p.name.slice(9)}` : p.name;
    const size = p.id === "custom" ? "do arquivo" : `${p.labelW}×${p.labelH}`;
    b.innerHTML = `<span class="p-icon">${icon(p.id)}</span><b>${name}</b><span class="p-desc">${p.desc}</span><span class="p-size">${size}</span>` +
      `${p.tag ? `<span class="tag">${p.tag}</span>` : ""}` +
      `<span class="check"><svg viewBox="0 0 24 24" width="13" height="13"><path fill="currentColor" d="M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z"/></svg></span>`;
    b.addEventListener("click", () => chooseProfile(p.id));
    return b;
  };
  PROFILES.filter(p => p.group === "ml").forEach(p => $("profilesMl").appendChild(make(p)));
  PROFILES.filter(p => p.group !== "ml").forEach(p => $("profilesOther").appendChild(make(p)));
  markProfile();
}

function markProfile() {
  document.querySelectorAll(".profile").forEach(b => b.classList.toggle("active", b.dataset.profile === state.selected));
  if (getProfile(state.selected).group !== "ml") document.querySelector("details.others").open = true;
}

function bindEvents() {
  $("openBtn").addEventListener("click", e => { e.stopPropagation(); $("fileInput").click(); });
  $("dropZone").addEventListener("click", () => $("fileInput").click());
  $("dropZone").addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); $("fileInput").click(); } });
  $("fileInput").addEventListener("change", () => { const f = $("fileInput").files[0]; $("fileInput").value = ""; if (f) openFile(f); });

  // Arrastar e soltar em qualquer lugar da janela.
  ["dragenter", "dragover"].forEach(t => document.addEventListener(t, e => { e.preventDefault(); $("dropZone").classList.add("dragover"); document.body.classList.add("dragging"); }));
  ["dragleave", "drop"].forEach(t => document.addEventListener(t, e => { e.preventDefault(); if (t === "drop" || !e.relatedTarget) { $("dropZone").classList.remove("dragover"); document.body.classList.remove("dragging"); } }));
  $("emptyJob").addEventListener("click", () => $("fileInput").click());
  $("previewImg").addEventListener("load", fitFrame);
  window.addEventListener("resize", fitFrame);
  document.addEventListener("drop", e => { const f = e.dataTransfer?.files?.[0]; if (f) openFile(f); });

  $("closeJobBtn").addEventListener("click", () => { clearJob(); $("fileInput").click(); });
  $("prevBtn").addEventListener("click", () => movePreview(-1));
  $("nextBtn").addEventListener("click", () => movePreview(1));
  document.querySelectorAll(".seg-btn").forEach(b => b.addEventListener("click", () => setRange(b.dataset.range)));
  ["rangeFrom", "rangeTo", "copies"].forEach(id => $(id).addEventListener("input", updatePrintButton));
  $("copiesMinus").addEventListener("click", () => stepCopies(-1));
  $("copiesPlus").addEventListener("click", () => stepCopies(1));
  ["customW", "customH", "customCols"].forEach(id => $(id).addEventListener("change", applyCustomSize));

  $("printBtn").addEventListener("click", printJob);
  $("printBtnMobile").addEventListener("click", printJob);
  addRipples();
  window.addEventListener("resize", moveSegThumb);
  $("pdfBtn").addEventListener("click", () => exportPdf(false));
  $("sharePdfBtn").addEventListener("click", () => exportPdf(true));

  $("printerChip").addEventListener("click", openSettings);
  $("settingsBtn").addEventListener("click", openSettings);
  $("connectSerialBtn").addEventListener("click", () => connect("serial"));
  $("connectBleBtn").addEventListener("click", () => connect("ble"));
  $("disconnectBtn").addEventListener("click", async () => { await disconnect(); refreshPrinterUi(); });
  $("setLang").addEventListener("change", e => updateSetting("lang", e.target.value));
  $("setDpmm").addEventListener("change", e => updateSetting("dpmm", Number(e.target.value)));
  $("setDensity").addEventListener("input", e => { $("densityOut").textContent = e.target.value; updateSetting("density", Number(e.target.value)); });
  $("setSpeed").addEventListener("input", e => { $("speedOut").textContent = e.target.value; updateSetting("speed", Number(e.target.value)); });
  $("setRotate").addEventListener("change", e => updateSetting("rotate", e.target.checked));
  $("setReinforce").addEventListener("change", e => updateSetting("reinforce", e.target.checked));
  $("calibRoll").addEventListener("change", buildCalibRows);
  $("alignTestBtn").addEventListener("click", printAlignmentTest);
  $("calibResetBtn").addEventListener("click", () => {
    const roll = $("calibRoll").value;
    state.settings.calib[roll] = structuredClone(DEFAULT_CALIB[roll]);
    saveSettings(state.settings); buildCalibRows(); refreshPreview();
  });
  $("progressCancel").addEventListener("click", () => { state.cancelled = true; $("progressText").textContent = "Cancelando…"; });
}

/* ===================== abrir arquivo ===================== */

function fileKind(file) {
  const name = (file.name || "").toLowerCase();
  if (file.type === "application/pdf" || name.endsWith(".pdf")) return "pdf";
  if (/^image\/(png|jpe?g|webp)$/.test(file.type) || /\.(png|jpe?g|webp)$/.test(name)) return "image";
  return "zpl";
}

async function openFile(file, { fromHistory = false } = {}) {
  if (state.busy) return;
  const kind = fileKind(file);
  showProgress("Abrindo arquivo…", "Lendo " + file.name);
  try {
    let analysis;
    if (kind === "zpl") {
      analysis = analyzeZpl(await file.text());
    } else if (kind === "pdf") {
      analysis = await analyzePdf(await file.arrayBuffer());
    } else {
      const p = getProfile(state.selected);
      analysis = { ok: true, kind: "image", pages: 1, widthMm: p.labelW * p.columns, heightMm: p.labelH, columns: p.columns, profileId: state.selected === "ml-sku" ? "ml-flex" : state.selected, dpmm: 8 };
    }
    if (!analysis.ok) throw new Error(analysis.error);

    state.file = file;
    state.analysis = analysis;
    // O tipo que o usuário escolheu antes de abrir vale se tiver o mesmo tamanho do detectado (ex.: Master × Place).
    const pre = getProfile(state.selected), det = getProfile(analysis.profileId);
    const keep = state.userPicked && analysis.profileId !== "custom" && pre.roll === det.roll && pre.labelW === det.labelW;
    const profileId = keep ? pre.id : analysis.profileId;
    state.userPicked = false;
    state.selected = profileId;
    localStorage.setItem("dgp-profile", profileId);
    markProfile();
    state.layout = layoutFor(profileId);
    await renderJob();
    state.range = "all";
    setRange("all");
    showJob();
    if (!fromHistory) addHistory(file, { profileId, labels: totalLabels() }).then(refreshHistory);
  } catch (err) {
    if (err.message !== "cancelado") toast(friendly(err), "error");
    if (!state.pages.length) clearJob();
  } finally {
    hideProgress();
  }
}

function layoutFor(profileId) {
  const p = getProfile(profileId);
  if (p.id === "custom") {
    const a = state.analysis;
    const cols = a?.columns || 1;
    return { labelW: (a?.widthMm || 100) / cols, labelH: a?.heightMm || 150, columns: cols, roll: "custom" };
  }
  return { labelW: p.labelW, labelH: p.labelH, columns: p.columns, roll: p.roll };
}

async function renderJob() {
  const a = state.analysis, L = state.layout;
  const size = { widthMm: L.labelW * L.columns, heightMm: L.labelH, columns: L.columns };
  state.busy = true; state.cancelled = false;
  const progress = (done, total) => setProgress(done / total, `${done} de ${total} ${a.kind === "pdf" ? "página(s)" : "etiqueta(s)"}`);
  showProgress("Preparando etiquetas…", "");
  try {
    let pages;
    if (a.kind === "zpl") pages = await renderZpl(a, size, progress, () => state.cancelled);
    else if (a.kind === "pdf") pages = await renderPdf(a, size, 8, progress, () => state.cancelled);
    else pages = await renderImageFile(state.file, size, 8);
    state.pages = pages;
    state.index = 0;
    state.blanks = [];
    if (L.columns > 1) {
      setProgress(1, "Conferindo etiquetas em branco…");
      // Só o último par costuma ter coluna vazia; confere os últimos para ser rápido.
      for (let i = 0; i < pages.length; i++) {
        state.blanks[i] = i >= pages.length - 3 ? await blankColumns(pages[i].src, L.columns) : new Array(L.columns).fill(false);
      }
    }
  } finally {
    state.busy = false;
  }
}

function clearJob() {
  state.file = null; state.analysis = null; state.pages = []; state.blanks = []; state.index = 0;
  $("jobCard").hidden = true; $("emptyJob").hidden = false;
  $("mobileBar").hidden = true; document.body.classList.remove("has-job");
}

async function chooseProfile(id) {
  if (state.busy) return;
  state.selected = id;
  localStorage.setItem("dgp-profile", id);
  markProfile();
  if (!state.analysis) { state.userPicked = true; toast(`${getProfile(id).name} selecionada. Agora abra o arquivo.`); return; }
  const before = JSON.stringify(state.layout);
  state.layout = layoutFor(id);
  if (JSON.stringify(state.layout) !== before) {
    showProgress("Ajustando tamanho…", "");
    try { await renderJob(); } catch (err) { if (err.message !== "cancelado") toast(friendly(err), "error"); } finally { hideProgress(); }
  }
  showJob();
}

async function applyCustomSize() {
  if (!state.analysis || state.selected !== "custom") return;
  const w = Number($("customW").value), h = Number($("customH").value), cols = Number($("customCols").value);
  if (!(w >= 10 && h >= 10)) return;
  state.analysis.widthMm = w * cols; state.analysis.heightMm = h; state.analysis.columns = cols;
  state.layout = layoutFor("custom");
  showProgress("Ajustando tamanho…", "");
  try { await renderJob(); } catch (err) { toast(friendly(err), "error"); } finally { hideProgress(); }
  showJob();
}

/* ===================== tela do trabalho ===================== */

function totalLabels(from = 0, to = state.pages.length - 1) {
  const cols = state.layout?.columns || 1;
  let n = 0;
  for (let i = from; i <= to; i++) n += cols - (state.blanks[i] || []).filter(Boolean).length;
  return n;
}

function showJob() {
  const a = state.analysis, L = state.layout, p = getProfile(state.selected);
  const wasHidden = $("jobCard").hidden;
  $("emptyJob").hidden = true; $("jobCard").hidden = false;
  $("mobileBar").hidden = false; document.body.classList.add("has-job");
  if (wasHidden && matchMedia("(max-width: 979px)").matches) setTimeout(() => $("jobCard").scrollIntoView({ behavior: "smooth", block: "start" }), 120);
  requestAnimationFrame(moveSegThumb);
  $("jobKind").textContent = a.kind.toUpperCase();
  $("jobName").textContent = state.file?.name || "arquivo";
  $("jobProfile").textContent = p.name;
  $("jobSize").textContent = `${fmt(L.labelW)} × ${fmt(L.labelH)} mm`;
  const labels = totalLabels();
  $("jobCount").textContent = L.columns > 1 ? `${labels} (${state.pages.length} pares)` : `${labels}`;

  const custom = state.selected === "custom";
  $("customSize").hidden = !custom;
  if (custom) { $("customW").value = fmt(L.labelW, "."); $("customH").value = fmt(L.labelH, "."); $("customCols").value = String(L.columns); }

  const warn = [];
  if (a.kind === "pdf" && a.pageMm && (Math.abs(a.pageMm[0] - L.labelW * (a.pairPages ? 1 : L.columns)) > 6 || Math.abs(a.pageMm[1] - L.labelH) > 6)) {
    warn.push(`O PDF tem página de ${fmt(a.pageMm[0])} × ${fmt(a.pageMm[1])} mm. A etiqueta foi recortada e ajustada para ${fmt(L.labelW)} × ${fmt(L.labelH)} mm — confira a prévia.`);
  }
  if (a.kind === "zpl" && state.selected !== a.profileId && getProfile(a.profileId).roll !== getProfile(state.selected).roll) {
    warn.push(`O arquivo parece ser ${getProfile(a.profileId).name}. Confira se o tipo escolhido está certo.`);
  }
  if (a.kind === "zpl" && a.requestedQty > a.blocks.length) {
    warn.push(`Atenção: o arquivo pede ${a.requestedQty} etiquetas (comando de quantidade ^PQ), mas tem ${a.blocks.length} modelo(s). O app imprime cada modelo 1 vez — ajuste "Cópias de cada" ou baixe o arquivo de novo no formato de colunas.`);
  }
  const blankCount = state.pages.length * L.columns - labels;
  if (blankCount > 0) warn.push(`${blankCount} etiqueta(s) do rolo vão sair em branco (quantidade ímpar no último par).`);
  $("jobWarning").hidden = !warn.length;
  $("jobWarning").textContent = warn.join(" ");

  $("dimW").textContent = L.columns > 1 ? `${fmt(L.labelW * L.columns)} mm (${L.columns} × ${fmt(L.labelW)})` : `${fmt(L.labelW)} mm`;
  $("dimH").textContent = `${fmt(L.labelH)} mm`;
  buildThumbs();

  $("rangeUnit").textContent = L.columns > 1 ? "pares" : "etiquetas";
  $("rangeFrom").max = $("rangeTo").max = String(state.pages.length);
  if (Number($("rangeTo").value) > state.pages.length || state.range === "all") $("rangeTo").value = String(state.pages.length);
  updatePrintButton();
  refreshPreview();
}

let previewToken = 0;
async function refreshPreview(direction = 0) {
  if (!state.pages.length || $("jobCard").hidden) return;
  const token = ++previewToken;
  const img = $("previewImg");
  const loadingTimer = setTimeout(() => { if (token === previewToken) $("previewLoading").hidden = false; }, 180);
  if (direction) { img.classList.remove("enter"); img.classList.add(direction > 0 ? "out-left" : "out-right"); }
  try {
    const strip = await composeStrip(state.pages[state.index].src, state.layout, state.settings, { calibrate: false });
    const mono = monoToCanvas(toMono(strip, { ...state.settings, rotate: false }));
    if (token !== previewToken) return;
    if (direction) await new Promise(r => setTimeout(r, 140));
    img.src = mono.toDataURL("image/png");
    img.classList.remove("out-left", "out-right", "enter");
    void img.offsetWidth;
    img.classList.add("enter");
  } catch (err) {
    toast(`Falha na prévia: ${err.message}`, "error");
  } finally {
    clearTimeout(loadingTimer);
    if (token === previewToken) $("previewLoading").hidden = true;
  }
  const L = state.layout, i = state.index;
  $("previewBar").style.width = `${((i + 1) / state.pages.length) * 100}%`;
  const unit = L.columns > 1 ? `Par ${i + 1} de ${state.pages.length} · etiquetas ${i * L.columns + 1}–${(i + 1) * L.columns}` : `Etiqueta ${i + 1} de ${state.pages.length}`;
  $("previewPos").textContent = unit;
  $("prevBtn").disabled = i === 0;
  $("nextBtn").disabled = i >= state.pages.length - 1;
  markThumb();
}

// Encaixa a etiqueta no espaço da prévia mantendo a proporção (as marcas de corte acompanham).
function fitFrame() {
  const img = $("previewImg"), stage = $("previewStage"), frame = $("previewFrame");
  if (!img.naturalWidth || $("jobCard").hidden) return;
  stage.style.height = "";
  const cs = getComputedStyle(stage);
  const padV = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
  const w = stage.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  const h = stage.clientHeight - padV;
  const ratio = img.naturalWidth / img.naturalHeight;
  const fw = Math.max(40, Math.min(w, h * ratio, 900));
  frame.style.width = `${Math.round(fw)}px`;
  frame.style.height = `${Math.round(fw / ratio)}px`;
  // No celular a área da prévia encolhe para o tamanho da etiqueta (a SKU larga não fica num quadro enorme).
  if (matchMedia("(max-width: 979px)").matches) stage.style.height = `${Math.round(fw / ratio + padV + 28)}px`;
}

// Faixa de miniaturas de todas as etiquetas (toque para ir direto a uma delas).
let thumbsFor = null;
function buildThumbs() {
  const box = $("thumbs");
  if (thumbsFor === state.pages) return;
  thumbsFor = state.pages;
  box.innerHTML = "";
  if (state.pages.length < 2) return;
  const frag = document.createDocumentFragment();
  state.pages.forEach((p, i) => {
    const b = document.createElement("button");
    b.type = "button"; b.className = "thumb"; b.dataset.i = String(i);
    b.innerHTML = `<img loading="lazy" decoding="async" alt=""><span>${String(i + 1).padStart(2, "0")}</span>`;
    b.querySelector("img").src = p.src;
    b.addEventListener("click", () => { if (i !== state.index) { const d = i > state.index ? 1 : -1; state.index = i; if (state.range === "current") updatePrintButton(); refreshPreview(d); } });
    frag.appendChild(b);
  });
  box.appendChild(frag);
}
function markThumb() {
  const box = $("thumbs");
  box.querySelector(".thumb.on")?.classList.remove("on");
  const t = box.children[state.index];
  if (!t) return;
  t.classList.add("on");
  // Rola só a faixa (sem mexer na página).
  const left = t.offsetLeft - box.offsetLeft, right = left + t.offsetWidth;
  if (left < box.scrollLeft + 20) box.scrollTo({ left: left - 40, behavior: "smooth" });
  else if (right > box.scrollLeft + box.clientWidth - 20) box.scrollTo({ left: right - box.clientWidth + 40, behavior: "smooth" });
}

function movePreview(d) {
  const n = state.index + d;
  if (n < 0 || n >= state.pages.length) return;
  state.index = n;
  if (state.range === "current") updatePrintButton();
  refreshPreview(d);
}

function moveSegThumb() {
  const btns = [...document.querySelectorAll(".seg-btn")];
  const i = Math.max(0, btns.findIndex(b => b.dataset.range === state.range));
  $("segThumb").style.transform = `translateX(${i * 100}%)`;
}

function setRange(r) {
  state.range = r;
  document.querySelectorAll(".seg-btn").forEach(b => b.classList.toggle("active", b.dataset.range === r));
  moveSegThumb();
  $("rangeInputs").hidden = r !== "custom";
  if (r === "custom") {
    $("rangeFrom").value = String(state.index + 1);
    $("rangeTo").value = String(state.pages.length);
  }
  updatePrintButton();
}

function selectedIndexes() {
  const n = state.pages.length;
  if (!n) return [];
  if (state.range === "current") return [state.index];
  if (state.range === "custom") {
    let a = Math.max(1, Math.min(n, Math.floor(Number($("rangeFrom").value) || 1)));
    let b = Math.max(1, Math.min(n, Math.floor(Number($("rangeTo").value) || n)));
    if (a > b) [a, b] = [b, a];
    return Array.from({ length: b - a + 1 }, (_, k) => a - 1 + k);
  }
  return Array.from({ length: n }, (_, k) => k);
}

function copies() { return Math.max(1, Math.min(99, Math.floor(Number($("copies").value) || 1))); }
function stepCopies(d) { $("copies").value = String(Math.max(1, Math.min(99, copies() + d))); updatePrintButton(); }

function updatePrintButton() {
  const idx = selectedIndexes();
  let text = "Imprimir";
  if (idx.length) {
    const labels = totalLabels(idx[0], idx[idx.length - 1]) * copies();
    text = `Imprimir ${labels} etiqueta${labels === 1 ? "" : "s"}`;
  }
  if ($("printBtnText").textContent !== text) {
    $("printBtnText").textContent = text;
    $("printBtnMobile").textContent = text;
    for (const b of [$("printBtn"), $("printBtnMobile")]) { b.classList.remove("bump"); void b.offsetWidth; b.classList.add("bump"); }
  }
}

/* ===================== impressão ===================== */

async function ensureConnection() {
  if (getConnection()) return true;
  const conn = await reconnectSerial();
  if (conn) { refreshPrinterUi(); return true; }
  openSettings();
  toast("Conecte a impressora para imprimir direto.", "error");
  return false;
}

async function printJob() {
  if (state.busy || !state.pages.length) return;
  if (!(await ensureConnection())) return;
  const idx = selectedIndexes();
  const pages = idx.map(i => state.pages[i]);
  const labels = totalLabels(idx[0], idx[idx.length - 1]) * copies();
  const ok = await runPrint(pages, state.layout, `Imprimindo ${labels} etiqueta(s)…`, copies(), `${labels} etiqueta(s) enviada(s)!`);
  if (ok) toast(`Enviado para a impressora: ${labels} etiqueta(s).`, "success");
}

async function runPrint(pages, layout, title, nCopies = 1, doneText = "Enviado!") {
  state.busy = true; state.cancelled = false;
  showProgress(title, "Enviando…");
  let ok = false;
  try {
    await printPages(pages, layout, state.settings, {
      copies: nCopies,
      isCancelled: () => state.cancelled,
      onProgress: (d, t) => setProgress(d / t, `${d} de ${t} ${layout.columns > 1 ? "pares" : "etiquetas"}`)
    });
    ok = true;
    await showSuccess(doneText);
  } catch (err) {
    if (err.message === "cancelado") toast("Impressão cancelada. A impressora termina o que já recebeu.");
    else { toast(friendly(err), "error"); await disconnect(); refreshPrinterUi(); }
  } finally {
    state.busy = false;
    hideProgress();
  }
  return ok;
}

async function printAlignmentTest() {
  const layout = ROLL_LAYOUTS[$("calibRoll").value];
  if (!(await ensureConnection())) return;
  $("settingsDialog").close();
  const ok = await runPrint([alignmentTestPage(layout, state.settings)], layout, "Imprimindo teste de alinhamento…", 1, "Teste enviado!");
  if (ok) { toast("Confira a moldura e ajuste se precisar.", "success"); openSettings(); }
}

async function connect(type) {
  try {
    const conn = type === "serial" ? await connectSerial() : await connectBle();
    toast(`Impressora conectada: ${conn.name}`, "success");
  } catch (err) {
    if (err?.name !== "NotFoundError") toast(friendly(err), "error");
  }
  refreshPrinterUi();
}

/* ===================== PDF ===================== */

let jspdfPromise = null;
function getJsPdf() {
  if (!jspdfPromise) {
    jspdfPromise = new Promise((resolve, reject) => {
      if (window.jspdf?.jsPDF) return resolve(window.jspdf.jsPDF);
      const s = document.createElement("script");
      s.src = "vendor/jspdf.umd.min.js";
      s.onload = () => resolve(window.jspdf.jsPDF);
      s.onerror = () => { jspdfPromise = null; reject(new Error("Não foi possível carregar o gerador de PDF.")); };
      document.head.appendChild(s);
    });
  }
  return jspdfPromise;
}

async function exportPdf(share) {
  if (state.busy || !state.pages.length) return;
  state.busy = true; state.cancelled = false;
  showProgress("Gerando PDF…", "");
  try {
    const jsPDF = await getJsPdf();
    const L = state.layout;
    const w = L.labelW * L.columns, h = L.labelH;
    const orient = w > h ? "landscape" : "portrait";
    const pdf = new jsPDF({ orientation: orient, unit: "mm", format: [w, h], compress: true });
    const idx = selectedIndexes();
    for (let k = 0; k < idx.length; k++) {
      if (state.cancelled) throw new Error("cancelado");
      if (k > 0) pdf.addPage([w, h], orient);
      const strip = await composeStrip(state.pages[idx[k]].src, L, state.settings, { calibrate: false });
      const mono = monoToCanvas(toMono(strip, { ...state.settings, rotate: false }));
      pdf.addImage(mono.toDataURL("image/png"), "PNG", 0, 0, w, h, undefined, "FAST");
      setProgress((k + 1) / idx.length, `${k + 1} de ${idx.length}`);
    }
    const base = (state.file?.name || "etiquetas").replace(/\.[^.]+$/, "");
    const name = `${base}-${getProfile(state.selected).name.replace(/\s+/g, "-").toLowerCase()}.pdf`;
    const blob = pdf.output("blob");
    const file = new File([blob], name, { type: "application/pdf" });
    if (share && navigator.canShare?.({ files: [file] })) {
      hideProgress();
      try { await navigator.share({ files: [file], title: name }); } catch (e) { if (e.name !== "AbortError") throw e; }
    } else {
      if (share) toast("Este aparelho não permite compartilhar; o PDF foi baixado.");
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    }
  } catch (err) {
    if (err.message !== "cancelado") toast(friendly(err), "error");
  } finally {
    state.busy = false;
    hideProgress();
  }
}

/* ===================== configurações ===================== */

function openSettings() {
  refreshSettingsUi();
  refreshPrinterUi();
  if (!$("settingsDialog").open) $("settingsDialog").showModal();
}

function updateSetting(key, value) {
  state.settings[key] = value;
  saveSettings(state.settings);
  if (key === "reinforce" || key === "dpmm") refreshPreview();
}

function refreshSettingsUi() {
  const s = state.settings;
  $("setLang").value = s.lang;
  $("setDpmm").value = String(s.dpmm);
  $("setDensity").value = String(s.density); $("densityOut").textContent = s.density;
  $("setSpeed").value = String(s.speed); $("speedOut").textContent = s.speed;
  $("setRotate").checked = !!s.rotate;
  $("setReinforce").checked = !!s.reinforce;
  if (state.layout && ROLL_LAYOUTS[state.layout.roll]) $("calibRoll").value = state.layout.roll;
  buildCalibRows();
}

function buildCalibRows() {
  const roll = $("calibRoll").value;
  const layout = ROLL_LAYOUTS[roll];
  const cal = state.settings.calib[roll];
  const rows = [];
  for (let c = 0; c < layout.columns; c++) {
    const label = layout.columns > 1 ? `Coluna ${c + 1} (${c === 0 ? "esquerda" : "direita"})` : "Horizontal";
    rows.push({ key: `x${c}`, label, hint: "− move para a esquerda · + para a direita", get: () => cal.x[c] || 0, set: v => { cal.x[c] = v; } });
  }
  rows.push({ key: "y", label: "Vertical", hint: "− sobe · + desce", get: () => cal.y || 0, set: v => { cal.y = v; } });
  rows.push({ key: "gap", label: "Espaço entre etiquetas", hint: "Vão do rolo entre uma etiqueta e a próxima", get: () => cal.gap ?? 2, set: v => { cal.gap = Math.max(0, v); }, step: 0.5 });

  const box = $("calibRows");
  box.innerHTML = "";
  for (const r of rows) {
    const el = document.createElement("div");
    el.className = "calib-row";
    el.innerHTML = `<div><b>${r.label}</b><small>${r.hint}</small></div>
      <div class="nudge"><button type="button" data-d="-1" aria-label="Diminuir">−</button><output></output><button type="button" data-d="1" aria-label="Aumentar">+</button></div>`;
    const out = el.querySelector("output");
    const show = () => { out.textContent = `${fmt(r.get(), ",", true)} mm`; };
    show();
    el.querySelectorAll("button").forEach(b => b.addEventListener("click", () => {
      const v = Math.round((r.get() + Number(b.dataset.d) * (r.step || 0.5)) * 10) / 10;
      r.set(Math.max(-10, Math.min(10, v)));
      saveSettings(state.settings);
      show();
      out.classList.remove("flash"); void out.offsetWidth; out.classList.add("flash");
      navigator.vibrate?.(8);
    }));
    box.appendChild(el);
  }
}

function refreshPrinterUi() {
  const conn = getConnection();
  $("printerChip").classList.toggle("on", !!conn);
  $("printerChipText").textContent = conn ? conn.name : "Conectar impressora";
  $("connStatusText").textContent = conn ? `Conectada: ${conn.name}` : "Nenhuma impressora conectada.";
  $("connStatus").classList.toggle("on", !!conn);
  $("disconnectBtn").hidden = !conn;
  const mobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  $("connectSerialBtn").hidden = !support.serial || mobile;
  $("connectBleBtn").hidden = !support.ble;
  if (support.serial && mobile) { $("connectSerialBtn").hidden = false; $("connectSerialBtn").textContent = "Conectar Bluetooth (clássico)"; }
  let help;
  if (!support.serial && !support.ble) {
    help = /iPhone|iPad|iPod/i.test(navigator.userAgent)
      ? "O Safari do iPhone não deixa sites usarem o Bluetooth. Use “Compartilhar PDF” para mandar à impressora, ou abra este app pelo navegador Bluefy (grátis na App Store) para imprimir direto."
      : "Este navegador não permite conexão direta. Use o Chrome ou o Edge, ou gere o PDF.";
  } else if (!mobile) {
    help = "No PC: clique em “Conectar pelo PC” e escolha a porta da impressora (ex.: COM4 – MDK-022). Da próxima vez ela conecta sozinha.";
  } else {
    help = "Ligue o Bluetooth do celular e a impressora, toque em conectar e escolha a impressora na lista.";
  }
  $("connHelp").textContent = help;
}

/* ===================== histórico ===================== */

async function refreshHistory() {
  const items = await listHistory();
  $("historyCard").hidden = !items.length;
  const ul = $("historyList");
  ul.innerHTML = "";
  for (const it of items.slice(0, 8)) {
    const li = document.createElement("li");
    const b = document.createElement("button");
    b.type = "button";
    const d = new Date(it.date);
    b.innerHTML = `<span class="h-icon">${icon(it.profileId, 18)}</span><span class="h-name"></span><span class="h-meta"></span><span class="h-date">${d.toLocaleDateString("pt-BR")}<br>${d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}</span>`;
    b.querySelector(".h-name").textContent = it.name;
    b.querySelector(".h-meta").textContent = `${getProfile(it.profileId).name} · ${it.labels ?? "?"} etiqueta(s)`;
    b.addEventListener("click", async () => {
      const f = await getHistoryFile(it.id);
      if (f) { state.selected = it.profileId || state.selected; state.userPicked = true; openFile(f, { fromHistory: true }); }
    });
    li.appendChild(b);
    ul.appendChild(li);
  }
}

/* ===================== instalação, compartilhar e abrir com ===================== */

function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  const local = location.hostname === "localhost" || location.hostname === "127.0.0.1";
  // Em teste local o modo offline só liga com ?sw=1, para não guardar versões antigas.
  if (local && !new URLSearchParams(location.search).has("sw")) return;
  if (location.protocol !== "https:" && !local) return;
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register("sw.js").catch(() => { /* app continua funcionando sem modo offline */ });
  // Versão nova publicada: recarrega para usá-la, mas só quando não há etiqueta aberta nem impressão em andamento.
  let pending = false;
  const reloadWhenIdle = () => {
    if (!state.busy && !state.file) location.reload();
    else if (!pending) { pending = true; toast("Nova versão do app pronta. Ela entra na próxima vez que abrir.", "ok"); }
  };
  navigator.serviceWorker.addEventListener("controllerchange", () => { if (hadController) reloadWhenIdle(); });
}

function handleLaunchFiles() {
  if (!("launchQueue" in window)) return;
  window.launchQueue.setConsumer(async params => {
    const h = params.files?.[0];
    if (h) openFile(await h.getFile());
  });
}

async function handleSharedFiles() {
  if (!new URLSearchParams(location.search).has("compartilhado")) return;
  history.replaceState(null, "", location.pathname);
  try {
    const cache = await caches.open("dgp-compartilhado");
    const res = await cache.match("arquivo");
    if (!res) return;
    const name = decodeURIComponent(res.headers.get("X-Nome") || "arquivo");
    const blob = await res.blob();
    await cache.delete("arquivo");
    openFile(new File([blob], name, { type: blob.type }));
  } catch (err) {
    toast(`Não foi possível abrir o arquivo compartilhado: ${err.message}`, "error");
  }
}

/* ===================== utilidades de tela ===================== */

function addRipples() {
  document.addEventListener("pointerdown", e => {
    const el = e.target.closest(".btn, .profile, .seg-btn, .history button");
    if (!el || el.disabled) return;
    const r = el.getBoundingClientRect();
    const size = Math.max(r.width, r.height);
    const s = document.createElement("span");
    s.className = "ripple";
    s.style.width = s.style.height = `${size}px`;
    s.style.left = `${e.clientX - r.left - size / 2}px`;
    s.style.top = `${e.clientY - r.top - size / 2}px`;
    el.appendChild(s);
    setTimeout(() => s.remove(), 650);
  });
}

async function showSuccess(text) {
  $("progress").classList.add("done");
  $("progressTitle").textContent = text;
  $("progressText").textContent = " ";
  navigator.vibrate?.([30, 40, 30]);
  await new Promise(r => setTimeout(r, 1300));
}

function showProgress(title, text) {
  $("progress").classList.remove("done");
  $("progressTitle").textContent = title;
  $("progressText").textContent = text || " ";
  $("progressBar").style.width = "0%";
  $("progress").hidden = false;
}
function setProgress(fraction, text) {
  $("progressBar").style.width = `${Math.round(Math.max(0, Math.min(1, fraction)) * 100)}%`;
  if (text) $("progressText").textContent = text;
}
function hideProgress() { $("progress").hidden = true; }

let toastTimer;
function toast(msg, type = "") {
  clearTimeout(toastTimer);
  $("toast").textContent = msg;
  $("toast").className = `toast show ${type}`.trim();
  toastTimer = setTimeout(() => { $("toast").className = "toast"; }, 4500);
}

function friendly(err) {
  const m = String(err?.message || err || "erro desconhecido");
  if (/Failed to open serial port|already open/i.test(m)) return "A porta da impressora está ocupada. Feche outros programas que usam a impressora e tente de novo.";
  if (/NetworkError|GATT|disconnected/i.test(m)) return "A impressora desconectou. Verifique se está ligada e perto, e conecte de novo.";
  if (/memory|allocation|out of bounds/i.test(m)) return "Arquivo grande demais para este aparelho. Divida em partes menores.";
  if (/vendor\/pdfjs|Failed to fetch dynamically imported/i.test(m)) return "O leitor de PDF não carregou. Abra o app com internet uma vez para ele ficar salvo.";
  if (/Invalid PDF|PDF/i.test(m) && /invalid|structure/i.test(m)) return "Este PDF está corrompido ou protegido.";
  return m;
}

function fmt(v, sep = ",", signed = false) {
  const n = Math.round(Number(v) * 10) / 10;
  let s = Number.isInteger(n) ? String(n) : n.toFixed(1);
  if (signed && n > 0) s = "+" + s;
  return sep === "," ? s.replace(".", ",") : s;
}

init();
