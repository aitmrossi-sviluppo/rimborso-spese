// Estrae i campi da testo OCR di scontrini italiani e svizzeri.
// Ogni campo è una proposta: l'interfaccia lo mostra come "da confermare".
// Tarato su scontrini reali (banco/ nel progetto): documenti commerciali RT, ricevute POS,
// scontrini a matrice di punti, due scontrini nella stessa foto.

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
  ['pernottamento', /\b(hotel|albergo|b\s?&\s?b|bed\s*and\s*breakfast|pernottament|residence|ostello|locanda|garni|camera\s+\d|tassa\s+di\s+soggiorno|city\s*tax|booking|[uü]bernachtung)/i],
  ['parcheggi', /\b(parcheggi|parking|park\b|autosilo|sosta|parkhaus|parkdauer|parcom|easypark|telepass\s+park)/i],
  ['trasporti', /\b(taxi|metro\b|metropolitana|atm\b|atac|gtt\b|tram\b|autobus|bus\b|trenord|trenitalia|italo\b|sbb\b|cff\b|ffs\b|biglietto|uber\b|funicolare|navigazione|tpl\b|tper\b|amt\b)/i],
  ['fiere', /\b(fiera|fiere|expo\b|congress|convegn|exhibition|messe\b|salone\b|ingresso\s+fiera|badge\b)/i],
  ['abbigliamento', /\b(abbigliament|calzatur|scarpe|antinfortun|tuta\b|tute\b|workwear|divis[ae]\b|giubbott|guanti|dpi\b|tessil|sartori|orlo\b|pantalon|bottone|camici|giacc|maglie|felpa|polo\b)/i],
  ['cibo', /\b(ristor|trattoria|osteria|pizz|bar\b|caff[eèé]|caffetteria|autogrill|sarni|chef\s*express|mc\s?donald|burger|panin|panific|pane\b|forno\b|pasticc|gelat|pranzo|cena\b|coperto|menu|bevand|acqua\b|bibit|birra|vino\b|insalat|piatto|quinoa|espresso|cappuccin|brioche|crois|cornett|toast|tramezz|gingerino|spremut|fragol|macedonia|restaurant|bistro|tavola\s+calda|mensa|pappa)/i]
];

const NUM = String.raw`\d{1,3}(?:[.' ]\d{3})*[.,]\d{2}|\d+[.,]\d{2}`;
const reNum = new RegExp(`(?:^|[^\\d,.])(-?(?:${NUM}))(?![\\d])`, 'g');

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

// Lettere che l'OCR scambia per cifre, da correggere solo dove ci si aspetta un numero.
const SIMILI = { O: '0', o: '0', D: '0', Q: '0', '(': '0', ')': '0', C: '0', c: '0', I: '1', l: '1', '|': '1', i: '1', '!': '1', Z: '2', S: '5', s: '5', $: '5', B: '8', G: '6' };
const comeCifre = s => s.replace(/[OoDQ()CcIl|i!ZSs$BG]/g, ch => SIMILI[ch]);

function normalizzaRighe(testo) {
  return testo.split(/\r?\n/).map(r => r.replace(/\s+/g, ' ').trim()).filter(r => r.length > 0);
}

/* ---------------- Data ---------------- */

function trovaData(righe, oggi = new Date()) {
  const re = /(?:^|[^\dA-Za-z])([\dOoIl|]{1,2})\s?[\/.\-]\s?([\dOoIl|]{1,2})\s?[\/.\-]\s?([\dOoIl|]{4}|[\dOoIl|]{2})(?![\d])/g;
  const mesi = { gen: 1, feb: 2, mar: 3, apr: 4, mag: 5, giu: 6, lug: 7, ago: 8, set: 9, ott: 10, nov: 11, dic: 12 };
  const reTesto = /\b(\d{1,2})\s+(gen|feb|mar|apr|mag|giu|lug|ago|set|ott|nov|dic)[a-z]*\.?\s+(\d{4})\b/i;
  const candidati = [];
  righe.forEach((r, i) => {
    for (const m of r.matchAll(re)) {
      let [g, me, a] = [m[1], m[2], m[3]].map(x => Number(comeCifre(x)));
      if (a < 100) a += 2000;
      // La data di emissione sta con l'ora (12:34) o dopo «data».
      const peso = (/\d{1,2}[:.]\d{2}/.test(r.slice(m.index + m[0].length)) ? 2 : 0) + (/data|date|datum/i.test(r) ? 1 : 0) + 1;
      candidati.push({ g, me, a, i, peso });
    }
    const t = r.match(reTesto);
    if (t) candidati.push({ g: +t[1], me: mesi[t[2].toLowerCase().slice(0, 3)], a: +t[3], i, peso: 1 });
  });
  const limite = new Date(oggi.getFullYear(), oggi.getMonth(), oggi.getDate() + 1);
  const validi = candidati.filter(c => c.me >= 1 && c.me <= 12 && c.g >= 1 && c.g <= 31 && c.a >= 2000 && new Date(c.a, c.me - 1, c.g) <= limite);
  if (!validi.length) return null;
  validi.sort((x, y) => y.peso - x.peso || x.i - y.i);
  const c = validi[0];
  return `${c.a}-${String(c.me).padStart(2, '0')}-${String(c.g).padStart(2, '0')}`;
}

/* ---------------- Valuta e totale ---------------- */

function trovaValuta(testo) {
  const chf = (testo.match(/\bCHF\b|\bFr\.\s?\d|\bSFr\b|MWST|\bTVA\b.*\bCHF|Schweiz|Svizzera|Suisse|\bCH-\d{4}\b/gi) || []).length;
  const eur = (testo.match(/€|\bEUR\b|\bEURO\b|\d[.,]\d{2}\s?E\b|P\.?\s?IVA|Partita\s+IVA|documento\s+commerciale/gi) || []).length;
  return chf > eur ? 'CHF' : 'EUR';
}

const ESCLUDI_TOTALE = /\b(sub\s?-?totale|subtotal|imponibile|di\s+cui|iva\b|i\.v\.a|mwst|tva|resto|sconto|non\s+riscosso|aliquota|%)/i;
// Etichette dell'importo pagato, con il loro peso. Gestisce le etichette tagliate dalla foto («OSTO», «AGATO»).
const ETICHETTE_TOTALE = [
  [/totale\s+compl|tot\w*\s+compl|importo\s+pagato|totale\s+(?:eur|euro|chf|€)|total\s+chf|da\s+pagare|netto\s+a\s+pagare|totalbetrag|zu\s+bezahlen/i, 3],
  [/\bimporto\s*(?:€|eur)|^importo\b/i, 3],
  [/pagamento\s+(?:elettronico|contante|contanti)|elettronico|\bpagato\b/i, 2],
  [/^(?:bancomat|pagobancomat|visa|mastercard|maestro|amex|carta(?:\s+di\s+credito)?|contanti?)\b/i, 2],
  [/\btotale?\b|\bgesamt|\bsumme\b|\bc?osto\b|\bp?agato\s+con\s+carta|bancaria/i, 1]
];

function numeriDi(riga) {
  // «7. 00E», «18,O0»: spazi e lettere O nei decimali letti male dall'OCR.
  const r = riga.replace(/(\d)\s?([.,])\s?([\dOo]{2})(?=\D|$)/g, (m, a, s, b) => a + s + b.replace(/[Oo]/g, '0'));
  return [...r.matchAll(reNum)].map(m => parseImporto(m[1])).filter(n => n != null && n > 0 && n < 100000);
}
const soloNumero = r => /^[^A-Za-z]*\d[.,]\d{2}\s*(?:€|E|EUR|CHF)?[^A-Za-z]*$/i.test(r);

/**
 * Il totale atteso dall'IVA: con un'unica aliquota p e «di cui IVA x», il totale è x·(100+p)/p.
 * Serve a scegliere tra due importi letti in modo diverso (29,60 e 23,60).
 */
function totaleDaIva(righe) {
  const aliquote = new Set();
  righe.forEach(r => { for (const m of r.matchAll(/\b(4|5|10|22)[.,]?(?:0{1,2})?\s?%/g)) aliquote.add(Number(m[1])); });
  if (aliquote.size !== 1) return null;
  const p = [...aliquote][0];
  const riga = righe.find(r => /di\s+cui\s+i\.?v\.?a|^i\.?v\.?a\b|totale\s+iva/i.test(r));
  const x = riga && numeriDi(riga).pop();
  return x ? x * (100 + p) / p : null;
}

/** Somma dei pesi per ogni importo trovato vicino alle etichette: vince quello confermato più volte. */
function trovaTotale(righe) {
  const voti = new Map();
  const daIva = totaleDaIva(righe);
  righe.forEach((r, i) => {
    if (ESCLUDI_TOTALE.test(r)) return;
    const et = ETICHETTE_TOTALE.find(([re]) => re.test(r));
    if (!et) return;
    let nums = numeriDi(r);
    if (!nums.length && righe[i + 1] && soloNumero(righe[i + 1])) nums = numeriDi(righe[i + 1]);
    if (!nums.length) return;
    const n = nums[nums.length - 1];
    const v = voti.get(n) || { n, punti: 0, max: 0 };
    v.punti += et[1]; v.max = Math.max(v.max, et[1]);
    voti.set(n, v);
  });
  if (daIva) for (const v of voti.values()) if (Math.abs(v.n - daIva) <= 0.08) v.punti += 3;
  if (voti.size) {
    const m = [...voti.values()].sort((a, b) => b.punti - a.punti || b.max - a.max || b.n - a.n)[0];
    return { n: m.n, confermato: m.punti >= 4 };
  }
  // Ripiego: l'importo più alto, escluse righe di IVA, codici di terminale e telefoni.
  const tutti = [];
  righe.forEach(r => {
    if (ESCLUDI_TOTALE.test(r) || /contant|cash|\bPAN\b|STAN|\bTML\b|tel\b|p\.?\s?iva/i.test(r)) return;
    tutti.push(...numeriDi(r));
  });
  return tutti.length ? { n: Math.max(...tutti), confermato: false } : null;
}

/* ---------------- Numero documento ---------------- */

function trovaNumeroDocumento(righe, { pos, commerciale }) {
  if (pos) return null; // le ricevute del POS non hanno un numero di documento fiscale
  // Documento commerciale: sempre NNNN-NNNN, l'OCR a volte storpia le cifre («1280-( 179»).
  for (const r of righe) {
    const m = r.match(/\bdoc\w*\s*(?:comm\w*\s*)?n\s*[°º.:,ro]*\s*(.{4,16})/i);
    if (!m) continue;
    const s = comeCifre(m[1].replace(/\s+/g, '').slice(0, 11));
    const mm = s.match(/(\d{4})[-–—~_.](\d{4})/);
    if (mm) return `${mm[1]}-${mm[2]}`;
  }
  if (commerciale) {
    const sola = righe.find(r => /^\W*\d{4}\s?[-–]\s?\d{4}\W*$/.test(r));
    if (sola) return sola.match(/(\d{4})\s?[-–]\s?(\d{4})/).slice(1).join('-');
  }
  const pattern = [
    /\b(?:doc(?:umento)?|scontrino|ricevuta|fattura|fatt|ric|beleg|quittung|bon|rechnung|facture)\.?\s*(?:fiscale\s*)?(?:n[°ro.:]*|nr\.?|num(?:ero)?\.?|#)\s*([A-Z0-9][A-Z0-9\-\/]{1,20})/i,
    /\b(?:n[°r]\.?|nr\.?)\s*(?:doc\.?\s*)?([0-9]{2,}[\-\/]?[0-9]*)/i
  ];
  for (const re of pattern) {
    for (const r of righe) {
      if (/\b(STAN|TML|AUT|OPER|ESER|TERM|PAN|cassa|tel)\b/i.test(r)) continue;
      const m = r.match(re);
      if (m && /\d/.test(m[1])) return m[1].replace(/[.,:]$/, '');
    }
  }
  return null;
}

/* ---------------- Ragione sociale ---------------- */

const SUFFISSO = /\b(s\.?\s?r\.?\s?[li1]\.?s?|s\.?\s?p\.?\s?a\.?|s\.?\s?a\.?\s?s\.?|s\.?\s?n\.?\s?c\.?|s\.?\s?c\.?\s?a\.?\s?r\.?\s?l|sagl|gmbh|ag|sa|coop)\b\.?\s*$/i;
const NON_NOME = /^(documento|programma|rogramma|servizio|p?agato|c?osto\b|descrizione|scontrino|p\.?\s?iva|part|partita|c\.?\s?f|reg\.?\s?imp|tel|fax|via\b|viale|piazza|corso|loc\.|www|http|cassa|data|ora\b|op\.|operatore|benvenut|grazie|arrivederci|ricevuta|fattura|cod|chf|eur|totale|importo|pagamento|numero\s+verde|di\s+vendita|visa|mastercard|acquisto|trento$|milano$|\d)/i;
const ANCORA = /(p\.?\s?iva|part\.?\s?iva|c\.?\s?f\.?\s?\/|reg\.?\s?imp|documento\s+comm|\btel\b|\bvia\b|viale|piazza|corso|numero\s+verde|\b\d{5}\b)/i;

/** Una riga che sembra un nome: abbastanza lettere, parole vere, pochi simboli. */
function qualitaNome(r) {
  if (NON_NOME.test(r) || /\b(visa|mastercard|maestro|code|term|cassa|carta|bancaria|servizio|programma|concorso|premi|regal|gift)/i.test(r)) return 0;
  const lettere = (r.match(/[A-Za-zÀ-ÿ]/g) || []).length;
  if (lettere < 4 || lettere / r.length < 0.6) return 0;
  const pezzi = r.split(/\s+/);
  if (pezzi.length >= 4 && pezzi.filter(p => p.length <= 3).length * 2 > pezzi.length) return 0; // rumore («an ie ale ate»)
  const parole = r.split(/\s+/).filter(p => /^[A-Za-zÀ-ÿ'’.&]{3,}$/.test(p) && /[aeiouàèéìòù]/i.test(p) && /[^aeiou]/i.test(p));
  if (!parole.length) return 0;
  return parole.length + (SUFFISSO.test(r) ? 2 : 0) + (r === r.toUpperCase() ? 1 : 0) - (/[|_*=~<>{}\[\]\\]/.test(r) ? 2 : 0) - (/\b\d+\b/.test(r) ? 2 : 0);
}

// Catene la cui intestazione è spesso coperta da pubblicità o stampata piccola: il nome si riconosce dal testo.
const CATENE = [[/autogrill/i, 'Autogrill'], [/\bsarni\b/i, 'Sarni'], [/chef\s*express/i, 'Chef Express'], [/mc\s?donald/i, 'McDonald\u2019s'], [/burger\s*king/i, 'Burger King'], [/spizzico/i, 'Spizzico'], [/trenitalia/i, 'Trenitalia'], [/\bitalo\b/i, 'Italo'], [/eataly/i, 'Eataly']];

function trovaRagioneSociale(righe, opz) {
  const nome = trovaNomeIntestazione(righe, opz);
  const testo = righe.join('\n');
  const catena = CATENE.find(([re]) => re.test(testo) && !(nome && re.test(nome)));
  if (catena && !(nome && SUFFISSO.test(nome) && qualitaNome(nome) >= 3)) return catena[1];
  return nome;
}

function trovaNomeIntestazione(righe, { pos }) {
  if (pos) {
    // Ricevuta POS: l'esercente è subito sotto «ACQUISTO».
    const i = righe.findIndex(r => /^\W*(acquisto|vendita|purchase|kauf)\b/i.test(r));
    if (i >= 0) for (const r of righe.slice(i + 1, i + 3)) if (qualitaNome(r) > 0) return pulisci(r);
  }
  let fine = righe.slice(0, 14).findIndex(r => ANCORA.test(r));
  if (fine < 0) fine = Math.min(6, righe.length);
  const blocco = righe.slice(Math.max(0, fine - 5), fine).filter(r => qualitaNome(r) > 0);
  if (!blocco.length) {
    const altro = righe.slice(0, 8).map(r => ({ r, q: qualitaNome(r) })).filter(x => x.q > 1).sort((a, b) => b.q - a.q)[0];
    return altro ? pulisci(altro.r) : null;
  }
  const conSuffisso = blocco.find(r => SUFFISSO.test(r));
  if (conSuffisso) return pulisci(conSuffisso);
  // Ditta individuale («MABEL LABORATORIO TESSILE / di Paolazzi Francesca»): l'insegna è la riga sopra.
  return pulisci(blocco.find(r => !/^di\s/i.test(r)) || blocco[0]);
}

function pulisci(r) {
  return r.replace(/[|_*=~<>{}\[\]\\“”‘"]+/g, ' ').replace(/\s+/g, ' ').trim()
    .replace(/\bS\.?R\.?[I1]\b/g, 'SRL')
    .replace(/\b([A-ZÀ-Ý][A-ZÀ-Ý'’.]+)\b/g, w => /^(SRL|SRLS|SPA|S\.P\.A\.?|SAS|SNC|SAGL|GMBH|AG|SA|BAR)$/.test(w) ? w : w.charAt(0) + w.slice(1).toLowerCase());
}

/* ---------------- Partita IVA ---------------- */

/** Cifra di controllo della partita IVA italiana: scarta le letture sbagliate di una cifra. */
export function partitaIvaValida(p) {
  if (!/^\d{11}$/.test(p) || /^0{11}$/.test(p)) return false;
  let s = 0;
  for (let i = 0; i < 10; i++) { let c = +p[i]; if (i % 2) { c *= 2; if (c > 9) c -= 9; } s += c; }
  return (10 - s % 10) % 10 === +p[10];
}

/**
 * Partita IVA italiana (11 cifre con cifra di controllo) o IDI svizzero (CHE-123.456.789).
 * È la chiave più affidabile per riconoscere un negozio già visto: sono solo cifre.
 */
function trovaPartitaIva(righe) {
  for (const r of righe) {
    if (!/(p\.?\s?i|part|iva|c\.?\s?f|vat|\bIT\s?\d)/i.test(r)) continue;
    for (const m of r.matchAll(/(?:IT)?\s?([0-9OoDQIl|SsBZ][0-9OoDQIl|SsBZ .]{10,15})/g)) {
      const cifre = comeCifre(m[1]).replace(/[^\d]/g, "");
      for (let i = 0; i + 11 <= cifre.length; i++) if (partitaIvaValida(cifre.slice(i, i + 11))) return cifre.slice(i, i + 11);
    }
  }
  for (const r of righe) {
    const m = r.match(/CHE[\s\-]?(\d{3})[.\s]?(\d{3})[.\s]?(\d{3})/i);
    if (m) return `CHE-${m[1]}.${m[2]}.${m[3]}`;
  }
  return null;
}

/* ---------------- Categoria, tipo, insieme ---------------- */

export function suggerisciCategoria(testo) {
  for (const [id, re] of PAROLE_CATEGORIA) if (re.test(testo)) return id;
  // IVA al 10% su tutto lo scontrino: in Italia è l'aliquota di bar e ristoranti.
  if (/\b10[.,]0{1,2}\s?%/.test(testo) && !/\b(4|5|22)[.,]0{1,2}\s?%/.test(testo)) return 'cibo';
  return null;
}

const COMMERCIALE = /docu\w*\s*comm/i;
function eRicevutaPos(testo) {
  return /\b(acquisto|purchase)\b/i.test(testo)
    && /(\bPAN\b|\bSTAN\b|A\.?\s?I\.?\s?I\.?\s?C|\bTML\b|contactless|\bCLESS\b|transazione\s+(?:approvata|autorizzata)|copia\s+cliente)/i.test(testo)
    && !COMMERCIALE.test(testo) && !/totale\s+compl/i.test(testo);
}

function campiDaRighe(righe) {
  const testo = righe.join('\n');
  const pos = eRicevutaPos(testo);
  const commerciale = COMMERCIALE.test(testo);
  const totale = trovaTotale(righe);
  const valuta = trovaValuta(testo);
  return {
    data: trovaData(righe),
    ragioneSociale: trovaRagioneSociale(righe, { pos }),
    numeroDocumento: trovaNumeroDocumento(righe, { pos, commerciale }),
    categoria: suggerisciCategoria(testo),
    importoEur: valuta === 'EUR' ? totale?.n ?? null : null,
    importoChf: valuta === 'CHF' ? totale?.n ?? null : null,
    ricevutaPos: pos,
    partitaIva: trovaPartitaIva(righe),
    totaleConfermato: !!totale?.confermato
  };
}

/**
 * Divide il testo quando nella foto ci sono più scontrini. Ogni scontrino ha un'intestazione
 * fiscale (P.IVA, C.F., «documento commerciale») seguita da un totale: due gruppi di intestazione
 * distanti tra loro con un totale in mezzo sono due scontrini. Il taglio cade dopo l'ultima riga
 * di chiusura del primo (pagamento, RT, numero documento).
 */
const INTESTAZIONE = /(p\.?\s?iva|part\.?\s?iva|reg\.?\s?imp|c\.?\s?f\.?\s?\/|docu\w*\s*comm|vendita\s+o\s+prest)/i;
const CHIUSURA = /dettaglio\s+forme|\bbancomat\b|\bRT\s?\w|documento\s+n|importo\s+pagato|^\W*\d{4}\s?-\s?\d{4}\W*$/i;
const TOTALE = /totale|importo\s+pagato|pagamento\s+elettr/i;

function dividi(righe) {
  const gruppi = [];
  righe.forEach((r, i) => {
    if (!INTESTAZIONE.test(r)) return;
    const ultimo = gruppi[gruppi.length - 1];
    if (ultimo && i - ultimo.fine <= 8) ultimo.fine = i;
    else gruppi.push({ inizio: i, fine: i });
  });
  // Tiene solo gruppi preceduti da un totale del gruppo prima (altrimenti è la stessa intestazione).
  const inizi = [gruppi[0]];
  for (const g of gruppi.slice(1)) {
    const prec = inizi[inizi.length - 1];
    if (righe.slice(prec.fine + 1, g.inizio).some(r => TOTALE.test(r))) inizi.push(g); else prec.fine = g.fine;
  }
  if (inizi.length < 2 || !inizi[0]) return [righe];
  const parti = [];
  let da = 0;
  for (let k = 1; k < inizi.length; k++) {
    const prec = inizi[k - 1], succ = inizi[k].inizio;
    let taglio = -1;
    for (let j = prec.fine + 1; j < succ; j++) if (CHIUSURA.test(righe[j])) taglio = j;
    if (taglio < 0) taglio = succ - 3;
    while (taglio + 1 < succ && soloNumero(righe[taglio + 1])) taglio++;
    taglio = Math.max(taglio, succ - 6); // al massimo 5 righe di nome e indirizzo sopra la P.IVA
    parti.push(righe.slice(da, taglio + 1));
    da = taglio + 1;
  }
  parti.push(righe.slice(da));
  return parti;
}

/**
 * Tutti gli scontrini letti nel testo (di solito uno).
 * @returns {Array<{data, ragioneSociale, numeroDocumento, categoria, importoEur, importoChf, ricevutaPos}>}
 */
export function estraiScontrini(testo) {
  return dividi(normalizzaRighe(testo || '')).map(campiDaRighe);
}

/**
 * Una lettura è affidabile quando ha data, importo confermato da due righe (o dall'IVA),
 * nome e numero di documento (o è una ricevuta POS, che non ne ha). Se no, vale la pena rileggere.
 */
export function letturaAffidabile(scontrini) {
  return scontrini.length > 0 && scontrini.every(s => s.data && s.ragioneSociale && s.totaleConfermato
    && (s.importoEur != null || s.importoChf != null) && (s.numeroDocumento || s.ricevutaPos));
}

/** Compatibilità: il primo scontrino del testo. */
export function estraiCampi(testo) {
  return estraiScontrini(testo)[0];
}

const CAMPI = ['data', 'ragioneSociale', 'numeroDocumento', 'categoria', 'importoEur', 'importoChf', 'partitaIva'];

/**
 * Unisce più letture dello stesso documento (preparazioni diverse dell'immagine):
 * per ogni campo vince il valore trovato più volte, a parità quello della lettura precedente.
 */
export function unisciLetture(testi) {
  const letture = testi.map(estraiScontrini);
  const quanti = Math.max(...letture.map(l => l.length));
  const risultato = [];
  for (let k = 0; k < quanti; k++) {
    const voci = letture.filter(l => l.length === quanti).map(l => l[k]);
    const v = {};
    for (const c of CAMPI) {
      const conti = new Map();
      voci.forEach((x, i) => {
        const val = x[c];
        if (val == null) return;
        const chiave = typeof val === 'string' ? val.toLowerCase() : val;
        const e = conti.get(chiave) || { val, n: 0, primo: i };
        e.n++; conti.set(chiave, e);
      });
      const qualita = e => c === 'ragioneSociale' ? qualitaNome(e.val) : 0;
      const migliore = [...conti.values()].sort((a, b) => b.n - a.n || qualita(b) - qualita(a) || a.primo - b.primo)[0];
      v[c] = migliore ? migliore.val : null;
    }
    v.ricevutaPos = voci.filter(x => x.ricevutaPos).length * 2 > voci.length;
    v.totaleConfermato = voci.some(x => x.totaleConfermato && (x.importoEur ?? x.importoChf) === (v.importoEur ?? v.importoChf));
    risultato.push(v);
  }
  return risultato;
}
