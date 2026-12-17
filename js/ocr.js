// Lettura dei documenti sul dispositivo: foto con Tesseract (italiano), PDF con pdf.js.
// Nessun dato lascia il telefono o il PC.
// Se la prima lettura non convince (totale non confermato, data o numero mancanti) la foto viene
// riletta altre due volte, ingrandita e con una soglia adattiva, e i campi si decidono a maggioranza.
// La taratura è stata fatta su scontrini reali (cartella banco/ del progetto).

import { estraiScontrini, letturaAffidabile } from './parse.js';

const base = new URL('../', import.meta.url);
const percorso = p => new URL(p, base).href;

const LATO_MAX = 2000;      // pixel del lato lungo per archivio e prima lettura
const LATO_RILETTURA = 2800; // lato lungo per le riletture: caratteri piccoli più grandi per Tesseract
const QUALITA_JPEG = 0.82;

let workerPromise = null;
let ascoltatoreProgresso = null;

function caricaScript(src) {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) return resolve();
    const s = document.createElement('script');
    s.src = src; s.onload = resolve; s.onerror = () => reject(new Error('Impossibile caricare ' + src));
    document.head.appendChild(s);
  });
}

async function worker() {
  if (!workerPromise) {
    workerPromise = (async () => {
      await caricaScript(percorso('vendor/tesseract/tesseract.min.js'));
      const w = await window.Tesseract.createWorker('ita', 1, {
        workerPath: percorso('vendor/tesseract/worker.min.js'),
        corePath: percorso('vendor/tesseract/core'),
        langPath: percorso('vendor/tesseract/lang'),
        gzip: true,
        logger: m => {
          if (!ascoltatoreProgresso) return;
          if (m.status === 'recognizing text') ascoltatoreProgresso({ fase: 'lettura', valore: m.progress });
          else ascoltatoreProgresso({ fase: 'preparazione', valore: m.progress ?? 0 });
        }
      });
      await w.setParameters({ tessedit_pageseg_mode: '4', preserve_interword_spaces: '1' });
      return w;
    })().catch(e => { workerPromise = null; throw e; });
  }
  return workerPromise;
}

/** Avvia in anticipo il caricamento del motore OCR (circa 5 MB la prima volta). */
export function preparaOcr() { worker().catch(() => {}); }

function canvasDa(sorgente, larghezza, altezza) {
  const c = document.createElement('canvas');
  c.width = larghezza; c.height = altezza;
  const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(sorgente, 0, 0, larghezza, altezza);
  return c;
}

function ridimensiona(sorgente, w, h) {
  const k = Math.min(1, LATO_MAX / Math.max(w, h));
  return canvasDa(sorgente, Math.round(w * k), Math.round(h * k));
}

/**
 * Prepara la foto per Tesseract.
 * 1. Scala di grigi.
 * 2. Correzione della luce: si stima lo sfondo (la carta senza il testo) su una copia piccola,
 *    togliendo il testo con un filtro di massimo e sfumando; poi ogni pixel è diviso per lo sfondo.
 *    Ombre della mano, luce gialla, riflessi e angoli bui diventano carta bianca uniforme.
 * 3. Stiramento del contrasto.
 * Sul banco di prova (6 scontrini veri, luce cattiva simulata) porta i campi giusti da 79 a 135 su 175.
 */
export function preparaPerOcr(canvas, { raggioMax = 3, raggioMedia = 4, morbido = false } = {}) {
  const W = canvas.width, H = canvas.height;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (morbido) ctx.filter = 'blur(0.8px)'; // toglie il rumore delle foto scure
  ctx.drawImage(canvas, 0, 0);
  ctx.filter = 'none';
  const img = ctx.getImageData(0, 0, W, H);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) d[i] = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000;
  const sfondo = stimaSfondo(d, W, H, raggioMax, raggioMedia);
  const istogramma = new Uint32Array(256);
  for (let i = 0, p = 0; i < d.length; i += 4, p++) {
    const v = Math.min(255, d[i] / Math.max(12, sfondo[p]) * 255) | 0;
    d[i] = v; istogramma[v]++;
  }
  const totale = d.length / 4;
  let basso = 0, alto = 255, acc = 0;
  for (let v = 0; v < 256; v++) { acc += istogramma[v]; if (acc > totale * 0.02) { basso = v; break; } }
  acc = 0;
  for (let v = 255; v >= 0; v--) { acc += istogramma[v]; if (acc > totale * 0.02) { alto = v; break; } }
  const scala = 255 / Math.max(1, alto - basso);
  for (let i = 0; i < d.length; i += 4) {
    const g = Math.max(0, Math.min(255, (d[i] - basso) * scala));
    d[i] = d[i + 1] = d[i + 2] = g;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

/** Sfondo stimato su una griglia 8 volte più piccola, poi ingrandito con interpolazione. */
function stimaSfondo(d, W, H, raggioMax, raggioMedia) {
  const P = 8, w = Math.max(8, Math.ceil(W / P)), h = Math.max(8, Math.ceil(H / P));
  let g = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { // media del blocco
    let s = 0, n = 0;
    for (let yy = y * P; yy < Math.min(H, y * P + P); yy++) for (let xx = x * P; xx < Math.min(W, x * P + P); xx++) { s += d[(yy * W + xx) * 4]; n++; }
    g[y * w + x] = n ? s / n : 255;
  }
  const filtra = (src, R, massimo) => {
    const o = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let a = 0, n = 0;
      for (let dy = -R; dy <= R; dy++) {
        const yy = Math.min(h - 1, Math.max(0, y + dy));
        for (let dx = -R; dx <= R; dx++) {
          const v = src[yy * w + Math.min(w - 1, Math.max(0, x + dx))];
          if (massimo) { if (v > a) a = v; } else { a += v; n++; }
        }
      }
      o[y * w + x] = massimo ? a : a / n;
    }
    return o;
  };
  g = filtra(filtra(g, raggioMax, true), raggioMedia, false);
  const out = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    const fy = Math.min(h - 1, Math.max(0, (y + 0.5) / P - 0.5)), y0 = fy | 0, y1 = Math.min(h - 1, y0 + 1), ty = fy - y0;
    for (let x = 0; x < W; x++) {
      const fx = Math.min(w - 1, Math.max(0, (x + 0.5) / P - 0.5)), x0 = fx | 0, x1 = Math.min(w - 1, x0 + 1), tx = fx - x0;
      out[y * W + x] = (g[y0 * w + x0] * (1 - tx) + g[y0 * w + x1] * tx) * (1 - ty) + (g[y1 * w + x0] * (1 - tx) + g[y1 * w + x1] * tx) * ty;
    }
  }
  return out;
}

/**
 * Soglia adattiva (Bradley): ogni pixel è confrontato con la media del suo intorno.
 * Toglie ombre e fondo grigio e rende leggibili gli scontrini a puntini e sbiaditi.
 */
export function sogliaAdattiva(c, finestra = 1 / 24, t = 0.15) {
  const ctx = c.getContext('2d', { willReadFrequently: true });
  const W = c.width, H = c.height;
  const img = ctx.getImageData(0, 0, W, H); const d = img.data;
  const integ = new Float64Array((W + 1) * (H + 1));
  for (let y = 0; y < H; y++) {
    let riga = 0;
    for (let x = 0; x < W; x++) { riga += d[(y * W + x) * 4]; integ[(y + 1) * (W + 1) + x + 1] = integ[y * (W + 1) + x + 1] + riga; }
  }
  const s = Math.max(8, Math.round(W * finestra)) >> 1;
  for (let y = 0; y < H; y++) {
    const y1 = Math.max(0, y - s), y2 = Math.min(H - 1, y + s);
    for (let x = 0; x < W; x++) {
      const x1 = Math.max(0, x - s), x2 = Math.min(W - 1, x + s);
      const n = (x2 - x1 + 1) * (y2 - y1 + 1);
      const somma = integ[(y2 + 1) * (W + 1) + x2 + 1] - integ[y1 * (W + 1) + x2 + 1] - integ[(y2 + 1) * (W + 1) + x1] + integ[y1 * (W + 1) + x1];
      const i = (y * W + x) * 4;
      const v = d[i] * n < somma * (1 - t) ? 0 : 255;
      d[i] = d[i + 1] = d[i + 2] = v;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

/**
 * Misura la foto prima di leggerla: luce della carta, contrasto, nitidezza del testo.
 * Serve a dire subito «rifalla» invece di lasciar indovinare i campi.
 * @returns {{luce:number, contrasto:number, nitidezza:number, problemi:string[]}}
 */
export function qualitaFoto(sorgente) {
  const k = Math.min(1, 1000 / Math.max(sorgente.width, sorgente.height));
  const W = Math.round(sorgente.width * k), H = Math.round(sorgente.height * k);
  const c = canvasDa(sorgente, W, H);
  const d = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data;
  const g = new Float32Array(W * H); const ist = new Uint32Array(256);
  for (let i = 0; i < W * H; i++) { const v = (d[i * 4] * 299 + d[i * 4 + 1] * 587 + d[i * 4 + 2] * 114) / 1000; g[i] = v; ist[v | 0]++; }
  const perc = p => { let a = 0; for (let v = 0; v < 256; v++) { a += ist[v]; if (a >= W * H * p) return v; } return 255; };
  const luce = perc(0.95), contrasto = luce - perc(0.05);
  // Nitidezza: media del laplaciano sui bordi più forti (il testo), relativa al contrasto.
  const lap = [];
  for (let y = 1; y < H - 1; y += 2) for (let x = 1; x < W - 1; x += 2) {
    const i = y * W + x; lap.push(Math.abs(4 * g[i] - g[i - 1] - g[i + 1] - g[i - W] - g[i + W]));
  }
  lap.sort((a, b) => b - a);
  const cima = lap.slice(0, Math.max(50, lap.length / 200 | 0));
  const nitidezza = cima.reduce((s, v) => s + v, 0) / cima.length / Math.max(20, contrasto);
  const problemi = [];
  if (luce < SOGLIE.luce) problemi.push('buia');
  else if (contrasto < SOGLIE.contrasto) problemi.push('sbiadita');
  if (nitidezza < SOGLIE.nitidezza) problemi.push('mossa');
  return { luce, contrasto, nitidezza: Math.round(nitidezza * 100) / 100, problemi };
}
// Tarate sul banco di prova (foto vere e luce cattiva simulata).
export const SOGLIE = { luce: 90, contrasto: 45, nitidezza: 0.5 };

const aBlob = (canvas, tipo = 'image/jpeg', q = QUALITA_JPEG) =>
  new Promise(res => canvas.toBlob(res, tipo, q));

async function riconosci(canvas, onProgresso, { soglia = false, ...prep } = {}) {
  ascoltatoreProgresso = onProgresso;
  try {
    const w = await worker();
    await w.setParameters({ user_defined_dpi: '300' });
    const pronto = preparaPerOcr(canvas, prep);
    const { data } = await w.recognize(soglia ? sogliaAdattiva(pronto) : pronto);
    return data.text || '';
  } finally {
    ascoltatoreProgresso = null;
  }
}

async function caricaBitmap(file) {
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Immagine non leggibile'));
      img.src = URL.createObjectURL(file);
    });
  }
}

/** Solo archivio: la foto ridotta a 2000 px in JPEG, senza leggerla (pesa 5-10 volte meno dell'originale). */
export async function comprimiFoto(file) {
  const bitmap = await caricaBitmap(file);
  const blob = await aBlob(ridimensiona(bitmap, bitmap.width, bitmap.height));
  bitmap.close?.();
  return blob;
}

async function daImmagine(file, onProgresso) {
  const bitmap = await caricaBitmap(file);
  const canvas = ridimensiona(bitmap, bitmap.width, bitmap.height);
  const qualita = qualitaFoto(canvas);
  const immagine = await aBlob(canvas);
  onProgresso?.({ fase: 'preparazione', valore: 0 });
  // Foto piccole (inoltrate da chat, ritagliate): ingrandite fino a 2000 px solo per la lettura.
  const kl = LATO_MAX / Math.max(canvas.width, canvas.height);
  const daLeggere = kl > 1 ? canvasDa(canvas, Math.round(canvas.width * kl), Math.round(canvas.height * kl)) : canvas;
  const testo = await riconosci(daLeggere, onProgresso);
  const testi = [testo];
  if (!letturaAffidabile(estraiScontrini(testo))) {
    // Riletture scelte sul banco di prova: ingrandita con sfondo più fine (ombre nette, riflessi)
    // e ammorbidita (foto scure e rumorose). I campi si decidono a maggioranza.
    const k = LATO_RILETTURA / Math.max(bitmap.width, bitmap.height);
    const grande = canvasDa(bitmap, Math.round(bitmap.width * k), Math.round(bitmap.height * k));
    const passo = i => p => onProgresso?.({ fase: 'rilettura', valore: (i + (p.fase === 'lettura' ? p.valore : 0)) / 2 });
    testi.push(await riconosci(grande, passo(0), { raggioMax: 2, raggioMedia: 1 }));
    testi.push(await riconosci(daLeggere, passo(1), { raggioMax: 2, raggioMedia: 1, morbido: true }));
  }
  bitmap.close?.();
  return { testo: testi.join('\n\n----- rilettura -----\n\n'), testi, immagine, originale: null, qualita };
}

let pdfjsPromise;
async function pdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import(percorso('vendor/pdfjs/pdf.min.mjs')).then(m => {
      m.GlobalWorkerOptions.workerSrc = percorso('vendor/pdfjs/pdf.worker.min.mjs');
      return m;
    });
  }
  return pdfjsPromise;
}

/** Ricompone il testo di una pagina PDF riga per riga usando la posizione verticale. */
function testoPagina(contenuto) {
  const righe = new Map();
  for (const it of contenuto.items) {
    if (!('str' in it) || !it.str.trim()) continue;
    const y = Math.round(it.transform[5] / 3);
    if (!righe.has(y)) righe.set(y, []);
    righe.get(y).push({ x: it.transform[4], s: it.str });
  }
  return [...righe.entries()].sort((a, b) => b[0] - a[0])
    .map(([, parti]) => parti.sort((a, b) => a.x - b.x).map(p => p.s).join(' '))
    .join('\n');
}

async function daPdf(file, onProgresso) {
  const lib = await pdfjs();
  const caricamento = lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  const doc = await caricamento.promise;
  const pagine = Math.min(doc.numPages, 3);
  const prima = await doc.getPage(1);
  const vista0 = prima.getViewport({ scale: 1 });
  const scala = Math.min(3, LATO_MAX / Math.max(vista0.width, vista0.height));
  const vista = prima.getViewport({ scale: scala });
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(vista.width); canvas.height = Math.round(vista.height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  await prima.render({ canvasContext: ctx, canvas, viewport: vista }).promise;
  const immagine = await aBlob(canvas);

  // PDF digitale: il testo c'è già, niente OCR.
  let testo = '';
  for (let p = 1; p <= pagine; p++) {
    const pagina = p === 1 ? prima : await doc.getPage(p);
    testo += testoPagina(await pagina.getTextContent()) + '\n';
  }
  if (testo.replace(/\s/g, '').length < 30) testo = await riconosci(canvas, onProgresso);
  caricamento.destroy?.();
  return { testo, testi: [testo], immagine, originale: file };
}

/**
 * Legge una foto o un PDF.
 * @returns {Promise<{testo:string, testi:string[], immagine:Blob, originale:File|null}>}
 */
export function leggiDocumento(file, onProgresso) {
  const pdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '');
  return pdf ? daPdf(file, onProgresso) : daImmagine(file, onProgresso);
}
