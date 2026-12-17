// Estrae i campi da testo OCR di scontrini italiani e svizzeri.
// Ogni campo è una proposta: l'interfaccia lo mostra come "da confermare".

export const CATEGORIE = [
  { id: 'pernottamento', nome: 'Pernottamento' },
  { id: 'cibo', nome: 'Cibo' },
  { id: 'abbigliamento', nome: 'Abbigliamento aziendale' },
  { id: 'parcheggi', nome: 'Parcheggi' },
  { id: 'trasporti', nome: 'Trasporti urbani' },
  { id: 'fiere', nome: 'Fiere e convegni' },
  { id: 'rappresentanza', nome: 'Spese di rappresentanza' },
  { id: 'varie', nome: 'Varie' }
];

const PAROLE_CATEGORIA = [
  ['pernottamento', /\b(hotel|albergo|b\s?&\s?b|bed\s*and\s*breakfast|pernottament|residence|ostello|locanda|garni|camera\s+\d|tassa\s+di\s+soggiorno|city\s*tax|booking)\b/i],
  ['parcheggi', /\b(parcheggi|parking|park\b|autosilo|sosta|parkhaus|parcom|easypark|telepass\s+park)\b/i],
  ['trasporti', /\b(taxi|metro|metropolitana|atm\b|atac|gtt\b|tram|autobus|bus\b|trenord|trenitalia|italo|sbb|cff|ffs|biglietto|ticket|uber|funicolare|navigazione|tpl|tper|amt\b)\b/i],
  ['fiere', /\b(fiera|fiere|expo|congress|convegn|exhibition|messe|salone|ingresso\s+fiera|stand\b|badge)\b/i],
  ['abbigliamento', /\b(abbigliament|calzatur|scarpe\s+antinfortun|antinfortunistic|tuta\b|tute\b|workwear|divise?\b|giubbott|guanti|dpi\b)\b/i],
  ['cibo', /\b(ristorante|ristorazione|trattoria|osteria|pizzeria|bar\b|caff[eè]|caffetteria|autogrill|sarni|chef\s*express|mc\s?donald|burger|panini|pranzo|cena|coperto|menu|bevande|acqua\s+min|gelateria|pasticceria|restaurant|bistro|tavola\s+calda|mensa)\b/i]
];

const NUM = String.raw`\d{1,3}(?:[.' ]\d{3})*[.,]\d{2}|\d+[.,]\d{2}`;

/** Converte "1.234,50", "1'234.50", "12,5O" in numero. */
export function parseImporto(s) {
  if (s == null) return null;
  let t = String(s).trim().replace(/[Oo](?=\d|$)/g, '0').replace(/[€\s]|CHF|EUR|Fr\.?/gi, '');
  if (!t) return null;
  t = t.replace(/'/g, '');
  const lastComma = t.lastIndexOf(','), lastDot = t.lastIndexOf('.');
  if (lastComma > lastDot) t = t.replace(/\./g, '').replace(',', '.');
  else if (lastDot > lastComma) t = t.replace(/,/g, '');
  const n = Number(t);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

function normalizzaRighe(testo) {
  return testo.split(/\r?\n/).map(r => r.replace(/\s+/g, ' ').trim()).filter(r => r.length > 0);
}

function trovaData(righe) {
  const re = /\b(\d{1,2})\s?[\/.\-]\s?(\d{1,2})\s?[\/.\-]\s?(\d{2,4})\b/;
  const mesi = { gen: 1, feb: 2, mar: 3, apr: 4, mag: 5, giu: 6, lug: 7, ago: 8, set: 9, ott: 10, nov: 11, dic: 12 };
  const reTesto = /\b(\d{1,2})\s+(gen|feb|mar|apr|mag|giu|lug|ago|set|ott|nov|dic)[a-z]*\.?\s+(\d{4})\b/i;
  const candidati = [];
  righe.forEach((r, i) => {
    let m = r.match(re);
    if (m) {
      let [, g, me, a] = m.map(Number);
      if (a < 100) a += 2000;
      candidati.push({ g, me, a, i, peso: /data|date|del\b/i.test(r) ? 2 : 1 });
    }
    m = r.match(reTesto);
    if (m) candidati.push({ g: +m[1], me: mesi[m[2].toLowerCase().slice(0, 3)], a: +m[3], i, peso: 1 });
  });
  const oggi = new Date();
  const validi = candidati.filter(c => c.me >= 1 && c.me <= 12 && c.g >= 1 && c.g <= 31 && c.a >= 2000 && c.a <= oggi.getFullYear() + 1);
  if (!validi.length) return null;
  validi.sort((x, y) => y.peso - x.peso || x.i - y.i);
  const c = validi[0];
  return `${c.a}-${String(c.me).padStart(2, '0')}-${String(c.g).padStart(2, '0')}`;
}

function trovaValuta(testo) {
  const chf = (testo.match(/\bCHF\b|\bFr\.\s?\d|\bSFr\b|MWST|\bTVA\b.*\bCHF|Schweiz|Svizzera|Suisse|\bCH-\d{4}\b/gi) || []).length;
  const eur = (testo.match(/€|\bEUR\b|\bEURO\b|P\.?\s?IVA|Partita\s+IVA|documento\s+commerciale/gi) || []).length;
  return chf > eur ? 'CHF' : 'EUR';
}

function trovaTotale(righe) {
  const reNum = new RegExp(`(?:^|[^\\d])(${NUM})(?![\\d])`, 'g');
  const forte = /\b(totale\s+complessivo|importo\s+pagato|totale\s+(?:eur|euro|chf|€)|tot(?:ale)?\.?\s+da\s+pagare|total\s+chf|totale|total|totalbetrag|gesamt|summe|netto\s+a\s+pagare|pagamento\s+elettronico|importo)\b/i;
  const escludi = /\b(sub\s?-?totale|subtotal|imponibile|iva\b|di\s+cui\s+iva|mwst|tva|resto|sconto|contante\s+resto|non\s+riscosso)\b/i;
  const trovati = [];
  righe.forEach((r, i) => {
    if (!forte.test(r) || escludi.test(r)) return;
    const prossime = [r, righe[i + 1] || ''];
    for (const riga of prossime) {
      const nums = [...riga.matchAll(reNum)].map(m => parseImporto(m[1])).filter(n => n != null && n > 0);
      if (nums.length) { trovati.push({ n: nums[nums.length - 1], i, peso: /complessivo|pagato|da\s+pagare|totale\s+(eur|euro|chf|€)|total\s+chf/i.test(r) ? 3 : 2 }); break; }
    }
  });
  if (trovati.length) {
    trovati.sort((a, b) => b.peso - a.peso || b.n - a.n);
    return trovati[0].n;
  }
  // Ripiego: l'importo più alto sullo scontrino, escluse righe con resto/contanti.
  const tutti = [];
  righe.forEach(r => {
    if (escludi.test(r) || /contant|cash|bancomat\s+\d{4}|carta\s+\*/i.test(r)) return;
    for (const m of r.matchAll(reNum)) { const n = parseImporto(m[1]); if (n != null && n < 100000) tutti.push(n); }
  });
  return tutti.length ? Math.max(...tutti) : null;
}

function trovaNumeroDocumento(righe) {
  const pattern = [
    /documento\s*(?:commerciale\s*)?n[°ro.:]*\s*([A-Z0-9][A-Z0-9\-\/]{1,20})/i,
    /\b(?:doc(?:umento)?|scontrino|ricevuta|fattura|fatt|ric|beleg|quittung|bon|rechnung|facture)\.?\s*(?:fiscale\s*)?(?:n[°ro.:]*|nr\.?|num(?:ero)?\.?|#)\s*([A-Z0-9][A-Z0-9\-\/]{1,20})/i,
    /\b(?:n[°r]\.?|nr\.?)\s*(?:doc\.?\s*)?([0-9]{2,}[\-\/]?[0-9]*)/i
  ];
  for (const re of pattern) {
    for (const r of righe) {
      const m = r.match(re);
      if (m && /\d/.test(m[1])) return m[1].replace(/[.,:]$/, '');
    }
  }
  return null;
}

function trovaRagioneSociale(righe) {
  const societa = /\b(s\.?\s?r\.?\s?l\.?s?|s\.?\s?p\.?\s?a\.?|s\.?\s?a\.?\s?s\.?|s\.?\s?n\.?\s?c\.?|s\.?\s?c\.?\s?a\.?\s?r\.?\s?l|sagl|gmbh|ag|sa|s\.a\.|snc|sas|spa|srl|coop|di\s+[A-Z])\b/i;
  const scarta = /^(documento|scontrino|p\.?\s?iva|partita|c\.?\s?f\.?|tel|fax|via\b|viale|piazza|corso|www|http|cassa|data|ora|op\.|operatore|benvenut|grazie|ricevuta|fattura|cod|chf|eur|totale|\d)/i;
  const top = righe.slice(0, 8);
  const conSocieta = top.find(r => societa.test(r) && /[A-Za-z]{3}/.test(r) && !scarta.test(r));
  if (conSocieta) return pulisci(conSocieta);
  const prima = top.find(r => !scarta.test(r) && (r.match(/[A-Za-zÀ-ÿ]/g) || []).length >= 4 && r.length <= 48);
  return prima ? pulisci(prima) : null;
}

function pulisci(r) {
  return r.replace(/[|_*=~<>{}\[\]]+/g, ' ').replace(/\s+/g, ' ').trim()
    .replace(/\b([A-ZÀ-Ý]{2,})\b/g, w => w.length <= 4 && /^(SRL|SPA|SAS|SNC|SAGL|GMBH|AG|SA|BAR)$/.test(w) ? w : w.charAt(0) + w.slice(1).toLowerCase());
}

export function suggerisciCategoria(testo) {
  for (const [id, re] of PAROLE_CATEGORIA) if (re.test(testo)) return id;
  return null;
}

/**
 * @param {string} testo testo grezzo da OCR o dal livello di testo di un PDF
 * @returns {{data:string|null, ragioneSociale:string|null, numeroDocumento:string|null, categoria:string|null, importoEur:number|null, importoChf:number|null}}
 */
export function estraiCampi(testo) {
  const righe = normalizzaRighe(testo || '');
  const totale = trovaTotale(righe);
  const valuta = trovaValuta(testo || '');
  return {
    data: trovaData(righe),
    ragioneSociale: trovaRagioneSociale(righe),
    numeroDocumento: trovaNumeroDocumento(righe),
    categoria: suggerisciCategoria(testo || ''),
    importoEur: valuta === 'EUR' ? totale : null,
    importoChf: valuta === 'CHF' ? totale : null
  };
}
