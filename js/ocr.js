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

/** Scala di grigi e stiramento del contrasto: aiuta Tesseract con la carta termica sbiadita. */
function preparaPerOcr(canvas) {
  const c = canvasDa(canvas, canvas.width, canvas.height);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  const img = ctx.getImageData(0, 0, c.width, c.height);
  const d = img.data;
  const istogramma = new Uint32Array(256);
  for (let i = 0; i < d.length; i += 4) {
    const g = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000 | 0;
    d[i] = g; istogramma[g]++;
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

/**
 * Soglia adattiva (Bradley): ogni pixel è confrontato con la media del suo intorno.
 * Toglie ombre e fondo grigio e rende leggibili gli scontrini a puntini e sbiaditi.
 */
function sogliaAdattiva(c, finestra = 1 / 24, t = 0.15) {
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

const aBlob = (canvas, tipo = 'image/jpeg', q = QUALITA_JPEG) =>
  new Promise(res => canvas.toBlob(res, tipo, q));

async function riconosci(canvas, onProgresso, { soglia = false } = {}) {
  ascoltatoreProgresso = onProgresso;
  try {
    const w = await worker();
    await w.setParameters({ user_defined_dpi: '300' });
    const pronto = preparaPerOcr(canvas);
    const { data } = await w.recognize(soglia ? sogliaAdattiva(pronto) : pronto);
    return data.text || '';
  } finally {
    ascoltatoreProgresso = null;
  }
}

async function daImmagine(file, onProgresso) {
  let bitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    bitmap = await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Immagine non leggibile'));
      img.src = URL.createObjectURL(file);
    });
  }
  const canvas = ridimensiona(bitmap, bitmap.width, bitmap.height);
  const immagine = await aBlob(canvas);
  onProgresso?.({ fase: 'preparazione', valore: 0 });
  const testo = await riconosci(canvas, onProgresso);
  const testi = [testo];
  if (!letturaAffidabile(estraiScontrini(testo))) {
    // Rilettura: immagine più grande (anche ingrandita), poi con soglia adattiva.
    const k = LATO_RILETTURA / Math.max(bitmap.width, bitmap.height);
    const grande = canvasDa(bitmap, Math.round(bitmap.width * k), Math.round(bitmap.height * k));
    const passo = i => p => onProgresso?.({ fase: 'rilettura', valore: (i + (p.fase === 'lettura' ? p.valore : 0)) / 2 });
    testi.push(await riconosci(grande, passo(0)));
    testi.push(await riconosci(grande, passo(1), { soglia: true }));
  }
  bitmap.close?.();
  return { testo: testi.join('\n\n----- rilettura -----\n\n'), testi, immagine, originale: null };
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
