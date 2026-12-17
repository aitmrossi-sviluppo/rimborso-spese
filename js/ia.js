// Lettura degli scontrini con Claude (intelligenza artificiale), facoltativa.
// Si attiva solo con una chiave API Anthropic salvata su questo dispositivo.
// La foto va ai server di Anthropic; senza chiave o senza rete resta la lettura locale (Tesseract).
// La libreria ufficiale (@anthropic-ai/sdk) è in vendor/anthropic, caricata solo quando serve.

import { CATEGORIE } from './parse.js';
import { leggiImpostazione, salvaImpostazione } from './db.js';

export const MODELLO_IA = 'claude-opus-5-5';
const LATO_IA = 1568; // oltre questo lato l'API riduce comunque l'immagine: si risparmia banda

let sdkPromise;
async function sdk() {
  sdkPromise ||= import('../vendor/anthropic/anthropic-sdk.mjs').then(m => m.default);
  return sdkPromise;
}

async function client(chiave) {
  const Anthropic = await sdk();
  // La chiave è della persona e resta su questo dispositivo: per questo la chiamata parte dal browser.
  return new Anthropic({ apiKey: chiave, dangerouslyAllowBrowser: true, timeout: 90_000 });
}

/* ---------------- Impostazioni ---------------- */

export const MODI_IA = ['spenta', 'dubbi', 'sempre'];

export async function impostazioniIa() {
  const chiave = (await leggiImpostazione('chiaveIa')) || '';
  const modo = (await leggiImpostazione('modoIa')) || 'dubbi';
  return { chiave, modo: chiave ? modo : 'spenta' };
}

export async function salvaImpostazioniIa({ chiave, modo }) {
  if (chiave !== undefined) await salvaImpostazione('chiaveIa', chiave);
  if (modo !== undefined) await salvaImpostazione('modoIa', modo);
}

export const chiaveMascherata = k => k ? `${k.slice(0, 7)}…${k.slice(-4)}` : '';

/**
 * Prova completa: prima la chiave (richiesta gratuita), poi la lettura di uno scontrino disegnato qui,
 * così un problema si vede subito e non al primo scontrino vero. Costa circa un centesimo.
 * @returns {Promise<number|null>} il totale letto (12,00 se tutto funziona)
 */
export async function provaChiave(chiave) {
  const c = await client(chiave);
  await c.models.retrieve(MODELLO_IA);
  const tela = document.createElement('canvas'); tela.width = 520; tela.height = 420;
  const x = tela.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0, 0, 520, 420); x.fillStyle = '#111'; x.font = '26px monospace';
  ['BAR DI PROVA SRL', 'P.IVA 01234567897', 'DOCUMENTO COMMERCIALE', 'CAFFE' + ' '.repeat(12) + '2,00', 'PANINO' + ' '.repeat(10) + '10,00', 'TOTALE COMPLESSIVO 12,00', '15-12-2026 10:30', 'DOCUMENTO N. 0001-0002']
    .forEach((r, i) => x.fillText(r, 24, 44 + i * 48));
  const immagine = await new Promise(r => tela.toBlob(r, 'image/jpeg', 0.9));
  const { scontrini } = await leggiConIa(chiave, immagine, '2026-12-15');
  return scontrini[0]?.importoEur ?? null;
}

/** Messaggio comprensibile per gli errori dell'API. */
export async function descriviErrore(e) {
  const A = await sdk().catch(() => null);
  if (!navigator.onLine) return 'nessuna connessione a internet';
  if (A && e instanceof A.AuthenticationError) return 'la chiave API non è valida o è stata revocata';
  if (A && e instanceof A.PermissionDeniedError) return 'la chiave non ha il permesso di usare il modello';
  if (A && e instanceof A.RateLimitError) return 'troppe richieste in poco tempo: riprova tra qualche minuto';
  if (A && e instanceof A.BadRequestError) return /credit|balance|billing/i.test(e.message) ? 'credito API esaurito: ricaricalo sulla console Anthropic' : 'richiesta rifiutata dal servizio';
  if (A && e instanceof A.APIConnectionError) return 'il servizio non risponde: controlla la connessione';
  if (A && e instanceof A.APIError) return `errore del servizio (${e.status ?? 'sconosciuto'})`;
  return e?.message || 'errore sconosciuto';
}

/* ---------------- Lettura ---------------- */

const SISTEMA = `Leggi scontrini, ricevute e fatture fotografati per una nota spese aziendale italiana (a volte svizzera).
Per ogni documento nella foto restituisci un elemento in "scontrini" (di solito uno; due se nella foto ci sono due scontrini distinti).
Regole:
- Scrivi solo ciò che si legge davvero. Se un dato non si legge o è coperto, usa null: non indovinare.
- data: la data di emissione, formato AAAA-MM-GG.
- ragioneSociale: il nome del negozio o della società come stampato in alto (insegna o ragione sociale), senza indirizzo.
- partitaIva: le 11 cifre della partita IVA italiana, oppure l'IDI svizzero CHE-123.456.789; null se assente.
- numeroDocumento: per il documento commerciale italiano il numero nella forma NNNN-NNNN; altrimenti il numero della ricevuta o fattura. Mai codici del terminale POS (STAN, TML, AUT, OPER).
- importo: il totale pagato (TOTALE COMPLESSIVO, importo pagato), mai l'IVA, il subtotale, il resto o il contante dato.
- valuta: EUR o CHF.
- categoria: una tra ${CATEGORIE.map(c => `${c.id} (${c.nome})`).join(', ')}; scegli in base a cosa è stato acquistato. null se non è chiaro.
- ricevutaPos: true se il documento è solo la ricevuta del pagamento con carta (terminale POS: ACQUISTO, PAN, STAN), non lo scontrino fiscale.
- leggibile: false se la foto non permette di leggere il totale o la data.`;

const nullabile = tipo => ({ type: [tipo, 'null'] });
const SCHEMA = {
  type: 'object',
  properties: {
    scontrini: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          data: nullabile('string'),
          ragioneSociale: nullabile('string'),
          partitaIva: nullabile('string'),
          numeroDocumento: nullabile('string'),
          importo: nullabile('number'),
          valuta: { type: ['string', 'null'], enum: ['EUR', 'CHF', null] },
          categoria: { type: ['string', 'null'], enum: [...CATEGORIE.map(c => c.id), null] },
          ricevutaPos: { type: 'boolean' }
        },
        required: ['data', 'ragioneSociale', 'partitaIva', 'numeroDocumento', 'importo', 'valuta', 'categoria', 'ricevutaPos'],
        additionalProperties: false
      }
    },
    leggibile: { type: 'boolean' }
  },
  required: ['scontrini', 'leggibile'],
  additionalProperties: false
};

async function inBase64(immagine) {
  const bm = await createImageBitmap(immagine);
  const k = Math.min(1, LATO_IA / Math.max(bm.width, bm.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bm.width * k); c.height = Math.round(bm.height * k);
  c.getContext('2d').drawImage(bm, 0, 0, c.width, c.height);
  bm.close?.();
  const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.88));
  const byte = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < byte.length; i += 0x8000) s += String.fromCharCode(...byte.subarray(i, i + 0x8000));
  return btoa(s);
}

const dataValida = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d)) ? d : null;
const testo = s => typeof s === 'string' && s.trim() ? s.trim() : '';

/**
 * Legge la foto con Claude. Restituisce gli scontrini nello stesso formato di parse.js
 * (data, ragioneSociale, numeroDocumento, categoria, importoEur, importoChf, ricevutaPos, partitaIva).
 */
export async function leggiConIa(chiave, immagine, oggi) {
  const c = await client(chiave);
  const risposta = await c.beta.messages.create({
    model: MODELLO_IA,
    max_tokens: 16000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default', // se il modello rifiuta, il servizio riprova con un altro modello
    output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
    system: SISTEMA,
    messages: [{
      role: 'user',
      content: [
        { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: await inBase64(immagine) } },
        { type: 'text', text: `Oggi è il ${oggi}. Leggi i documenti nella foto.` }
      ]
    }]
  });
  if (risposta.stop_reason === 'refusal') throw new Error('il servizio ha rifiutato di leggere la foto');
  if (risposta.stop_reason === 'max_tokens') throw new Error('risposta incompleta');
  const blocco = risposta.content.find(b => b.type === 'text');
  if (!blocco) throw new Error('risposta vuota');
  const dati = JSON.parse(blocco.text);
  const scontrini = (dati.scontrini || []).map(s => {
    const importo = typeof s.importo === 'number' && s.importo > 0 ? Math.round(s.importo * 100) / 100 : null;
    const chf = s.valuta === 'CHF';
    return {
      data: dataValida(s.data),
      ragioneSociale: testo(s.ragioneSociale),
      numeroDocumento: s.ricevutaPos ? '' : testo(s.numeroDocumento),
      categoria: CATEGORIE.some(k => k.id === s.categoria) ? s.categoria : null,
      importoEur: chf ? null : importo,
      importoChf: chf ? importo : null,
      ricevutaPos: !!s.ricevutaPos,
      partitaIva: testo(s.partitaIva).replace(/\s/g, '') || null,
      totaleConfermato: importo != null
    };
  });
  return { scontrini, leggibile: dati.leggibile !== false };
}
