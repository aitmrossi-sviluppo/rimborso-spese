// Esportazione in Excel (.xlsx), facoltativamente in uno ZIP con foto e PDF,
// e importazione di un file esportato da un altro dispositivo.

import * as XLSX from '../vendor/xlsx.mjs';
import { zipSync, unzipSync } from '../vendor/fflate.js';
import { CATEGORIE } from './parse.js';
import { leggiFile } from './db.js';

const nomeCategoria = id => CATEGORIE.find(c => c.id === id)?.nome || '';
const idCategoria = nome => CATEGORIE.find(c => c.nome.toLowerCase() === String(nome || '').trim().toLowerCase())?.id || 'varie';

export const INTESTAZIONI = ['N.', 'Data', 'Ragione sociale', 'N. documento', 'Categoria', 'Motivazione', 'Importo €', 'Importo CHF', 'Cambio (CHF per 1 €)', 'Data cambio', 'Origine importo €', 'Inserito da', 'Stato', 'File', 'ID'];
const ORIGINI = { scontrino: 'Scontrino in €', bce: 'Cambio BCE', carta: 'Addebito carta' };
const origineDa = v => v.importoChf == null ? 'scontrino' : (v.origineEur === 'carta' || (!v.cambio && v.importoEur != null && v.origineEur !== 'bce') ? 'carta' : 'bce');

/** Numerazione progressiva per anno, in ordine di data. */
export function numerazione(voci) {
  const perAnno = new Map();
  const ordinate = [...voci].sort((a, b) => (a.data || '').localeCompare(b.data || '') || a.creato - b.creato);
  const mappa = new Map();
  for (const v of ordinate) {
    const anno = (v.data || '').slice(0, 4) || 'senza data';
    const n = (perAnno.get(anno) || 0) + 1;
    perAnno.set(anno, n);
    mappa.set(v.id, n);
  }
  return mappa;
}

function slug(s) {
  return String(s || 'scontrino').normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 32) || 'scontrino';
}

function nomeFile(v, n, estensione) {
  return `${String(n).padStart(3, '0')}_${v.data || 'senza-data'}_${slug(v.ragioneSociale)}.${estensione}`;
}

function dataExcel(iso) {
  if (!iso) return null;
  const [a, m, g] = iso.split('-').map(Number);
  return new Date(Date.UTC(a, m - 1, g));
}

function costruisciCartella(voci, numeri, conFile) {
  const ordinate = [...voci].sort((a, b) => (a.data || '').localeCompare(b.data || '') || a.creato - b.creato);
  const righe = ordinate.map(v => {
    const n = numeri.get(v.id);
    const est = v.haOriginale ? 'pdf' : 'jpg';
    return [
      n, dataExcel(v.data), v.ragioneSociale || '', v.numeroDocumento || '', nomeCategoria(v.categoria),
      v.motivazione || '', v.importoEur ?? null, v.importoChf ?? null,
      v.cambio && origineDa(v) === 'bce' ? v.cambio.tasso : null, v.cambio && origineDa(v) === 'bce' ? dataExcel(v.cambio.data) : null,
      v.importoEur == null && v.importoChf != null ? 'Da convertire' : ORIGINI[origineDa(v)], v.inseritoDa || '',
      v.confermato ? 'Confermato' : 'Da confermare',
      conFile && !v.senzaFoto ? (v.haOriginale ? 'pdf/' : 'foto/') + nomeFile(v, n, est) : '', v.id
    ];
  });

  const ws = XLSX.utils.aoa_to_sheet([INTESTAZIONI, ...righe], { cellDates: true });
  const ultima = righe.length + 1;
  // Formati: data e importi
  for (let r = 2; r <= ultima; r++) {
    const d = ws['B' + r]; if (d && d.v) d.z = 'dd/mm/yyyy';
    const dc = ws['J' + r]; if (dc && dc.v) dc.z = 'dd/mm/yyyy';
    const tc = ws['I' + r]; if (tc && typeof tc.v === 'number') tc.z = '0.0000';
    for (const col of ['G', 'H']) { const c = ws[col + r]; if (c && typeof c.v === 'number') c.z = '#,##0.00'; }
  }
  // Riga totali
  const totale = ultima + 2;
  XLSX.utils.sheet_add_aoa(ws, [['', '', '', '', '', 'Totale']], { origin: 'A' + totale });
  const somma = col => righe.reduce((s, r) => s + (Number(r[col]) || 0), 0);
  ws['G' + totale] = { t: 'n', f: `SUM(G2:G${ultima})`, v: somma(6), z: '#,##0.00' };
  ws['H' + totale] = { t: 'n', f: `SUM(H2:H${ultima})`, v: somma(7), z: '#,##0.00' };
  ws['!ref'] = `A1:O${totale}`;
  ws['!cols'] = [6, 11, 32, 16, 24, 36, 12, 12, 12, 11, 16, 14, 14, 40, 10].map(w => ({ wch: w }));
  ws['!cols'][14].hidden = true;
  ws['!autofilter'] = { ref: `A1:O${ultima}` };

  // Riepilogo per categoria con formule collegate al foglio Scontrini
  const rip = [['Categoria', 'Totale €', 'di cui in origine CHF', 'Scontrini']];
  CATEGORIE.forEach(c => {
    const sel = righe.filter(r => r[4] === c.nome);
    rip.push([c.nome, sel.reduce((s, r) => s + (r[6] || 0), 0), sel.reduce((s, r) => s + (r[7] || 0), 0), sel.length]);
  });
  const wr = XLSX.utils.aoa_to_sheet(rip);
  CATEGORIE.forEach((c, i) => {
    const r = i + 2;
    wr['B' + r] = { t: 'n', v: rip[i + 1][1], f: `SUMIF(Scontrini!$E$2:$E$${ultima},A${r},Scontrini!$G$2:$G$${ultima})`, z: '#,##0.00' };
    wr['C' + r] = { t: 'n', v: rip[i + 1][2], f: `SUMIF(Scontrini!$E$2:$E$${ultima},A${r},Scontrini!$H$2:$H$${ultima})`, z: '#,##0.00' };
    wr['D' + r] = { t: 'n', v: rip[i + 1][3], f: `COUNTIF(Scontrini!$E$2:$E$${ultima},A${r})` };
  });
  const rt = CATEGORIE.length + 2;
  XLSX.utils.sheet_add_aoa(wr, [['Totale']], { origin: 'A' + rt });
  wr['B' + rt] = { t: 'n', f: `SUM(B2:B${rt - 1})`, v: somma(6), z: '#,##0.00' };
  wr['C' + rt] = { t: 'n', f: `SUM(C2:C${rt - 1})`, v: somma(7), z: '#,##0.00' };
  wr['D' + rt] = { t: 'n', f: `SUM(D2:D${rt - 1})`, v: righe.length };
  wr['!ref'] = `A1:D${rt}`;
  wr['!cols'] = [{ wch: 26 }, { wch: 14 }, { wch: 20 }, { wch: 10 }];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Scontrini');
  XLSX.utils.book_append_sheet(wb, wr, 'Riepilogo');
  wb.Props = { Title: 'Nota spese', Author: 'Scontrini' };
  return { wb, ordinate };
}

/**
 * @param {Array} voci voci da esportare
 * @param {{titolo:string, conFile:boolean}} opzioni
 * @returns {Promise<File>}
 */
export async function creaEsportazione(voci, { titolo, conFile }) {
  const numeri = numerazione(voci);
  const { wb, ordinate } = costruisciCartella(voci, numeri, conFile);
  const xlsx = new Uint8Array(XLSX.write(wb, { bookType: 'xlsx', type: 'array', compression: true }));
  const nomeXlsx = `NotaSpese_${titolo}.xlsx`;
  if (!conFile) {
    return new File([xlsx], nomeXlsx, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  }
  const contenuto = { [nomeXlsx]: [xlsx, { level: 0 }] };
  for (const v of ordinate) {
    const f = await leggiFile(v.id);
    if (!f) continue;
    const n = numeri.get(v.id);
    if (f.originale) contenuto['pdf/' + nomeFile(v, n, 'pdf')] = [new Uint8Array(await f.originale.arrayBuffer()), { level: 0 }];
    else if (f.immagine) contenuto['foto/' + nomeFile(v, n, 'jpg')] = [new Uint8Array(await f.immagine.arrayBuffer()), { level: 0 }];
  }
  const zip = zipSync(contenuto);
  return new File([zip], `NotaSpese_${titolo}.zip`, { type: 'application/zip' });
}

export { condividiOScarica } from './invii.js';

/**
 * Pacchetto di taratura: per ogni scontrino confermato con foto, la foto, il testo letto (OCR)
 * e i dati confermati dalla persona, che sono le risposte giuste per il banco di prova.
 */
export async function creaPacchettoTaratura(voci) {
  const contenuto = {}, elenco = [];
  for (const v of voci) {
    if (!v.confermato) continue;
    const f = await leggiFile(v.id);
    if (!f?.immagine && !f?.originale) continue;
    const percorso = f.immagine ? `foto/${v.id}.jpg` : `pdf/${v.id}.pdf`;
    contenuto[percorso] = [new Uint8Array(await (f.immagine || f.originale).arrayBuffer()), { level: 0 }];
    elenco.push({
      id: v.id, file: percorso, lettoDa: v.lettoDa || null, testoOcr: v.testoOcr || '',
      attesi: { data: v.data, ragioneSociale: v.ragioneSociale, numeroDocumento: v.numeroDocumento || null, importoEur: v.importoEur, importoChf: v.importoChf, categoria: v.categoria, ricevutaPos: !!v.ricevutaPos, partitaIva: v.partitaIva || null }
    });
  }
  if (!elenco.length) return null;
  contenuto['taratura.json'] = new TextEncoder().encode(JSON.stringify({ formato: 'scontrini-taratura', versione: 1, creato: new Date().toISOString(), scontrini: elenco }, null, 1));
  const d = new Date(), p = n => String(n).padStart(2, '0');
  return { file: new File([zipSync(contenuto)], `Scontrini_taratura_${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.zip`, { type: 'application/zip' }), quanti: elenco.length };
}

function isoDaCella(v) {
  if (v instanceof Date) return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`;
  if (typeof v === 'string') {
    const m = v.match(/(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})/);
    if (m) { const a = m[3].length === 2 ? '20' + m[3] : m[3]; return `${a}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`; }
    if (/^\d{4}-\d{2}-\d{2}/.test(v)) return v.slice(0, 10);
  }
  return null;
}

function cambioImportato(r, col) {
  const o = col('Origine importo €') >= 0 ? String(r[col('Origine importo €')] || '') : '';
  const tasso = col('Cambio (CHF per 1 €)') >= 0 ? numero(r[col('Cambio (CHF per 1 €)')]) : null;
  const dataC = col('Data cambio') >= 0 ? isoDaCella(r[col('Data cambio')]) : null;
  const origineEur = o === 'Addebito carta' ? 'carta' : o === 'Cambio BCE' || o === 'Da convertire' ? 'bce' : o === 'Scontrino in €' ? 'scontrino' : undefined;
  const risultato = {};
  if (origineEur) risultato.origineEur = origineEur;
  if (tasso && dataC) risultato.cambio = { tasso, data: dataC, fonte: 'BCE', richiesta: isoDaCella(r[col('Data')]) };
  return risultato;
}

const numero = v => (v === '' || v == null) ? null : (typeof v === 'number' ? v : Number(String(v).replace(/\./g, '').replace(',', '.')) || null);

/**
 * Legge un .xlsx o .zip esportato da quest'app.
 * @returns {Promise<Array<{voce:object, file?:{immagine?:Blob, originale?:Blob}}>>}
 */
export async function leggiImportazione(file) {
  const byte = new Uint8Array(await file.arrayBuffer());
  let xlsxByte = byte, allegati = {};
  if (/\.zip$/i.test(file.name) || (byte[0] === 0x50 && byte[1] === 0x4b && !/\.xlsx$/i.test(file.name))) {
    const tutto = unzipSync(byte);
    const nome = Object.keys(tutto).find(n => /\.xlsx$/i.test(n));
    if (!nome) throw new Error('Nello ZIP non c\'è un file Excel di nota spese.');
    xlsxByte = tutto[nome]; allegati = tutto;
  }
  const wb = XLSX.read(xlsxByte, { type: 'array', cellDates: true });
  const ws = wb.Sheets['Scontrini'] || wb.Sheets[wb.SheetNames[0]];
  const righe = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' });
  const intest = (righe[0] || []).map(h => String(h).trim());
  const col = n => intest.indexOf(n);
  if (col('Ragione sociale') < 0 || col('Data') < 0) throw new Error('Il file non ha le colonne di una nota spese esportata da quest\'app.');
  const risultato = [];
  for (const r of righe.slice(1)) {
    const rs = r[col('Ragione sociale')], imp = r[col('Importo €')], chf = r[col('Importo CHF')];
    if (!rs && !r[col('Data')]) continue; // righe vuote e riga dei totali
    const id = (col('ID') >= 0 && r[col('ID')]) ? String(r[col('ID')]) : crypto.randomUUID();
    const voce = {
      id, creato: Date.now(), data: isoDaCella(r[col('Data')]),
      ragioneSociale: String(rs || ''), numeroDocumento: String(r[col('N. documento')] || ''),
      categoria: idCategoria(r[col('Categoria')]), motivazione: String(r[col('Motivazione')] || ''),
      importoEur: numero(imp), importoChf: numero(chf), inseritoDa: String(r[col('Inserito da')] || ''),
      ...cambioImportato(r, col),
      confermato: col('Stato') < 0 || r[col('Stato')] !== 'Da confermare', daConfermare: []
    };
    const percorsoFile = col('File') >= 0 ? String(r[col('File')] || '') : '';
    let f;
    if (percorsoFile && allegati[percorsoFile]) {
      const b = allegati[percorsoFile];
      f = percorsoFile.endsWith('.pdf')
        ? { originale: new Blob([b], { type: 'application/pdf' }) }
        : { immagine: new Blob([b], { type: 'image/jpeg' }) };
      voce.haOriginale = !!f.originale;
    }
    risultato.push({ voce, file: f });
  }
  return risultato;
}
