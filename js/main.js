import { CATEGORIE, unisciLetture, parseImporto, letturaAffidabile } from './parse.js';
import { impostazioniIa, salvaImpostazioniIa, chiaveMascherata, provaChiave, leggiConIa, descriviErrore } from './ia.js';
import { tutteLeVoci, salvaVoce, eliminaVoce, salvaFile, leggiFile, chiediPersistenza, leggiImpostazione, salvaImpostazione, momentoModifica } from './db.js';
import { leggiDocumento, preparaOcr, comprimiFoto } from './ocr.js';
import { icona } from './icone.js';
import { cambioBce, daFranchi } from './cambi.js';

const $ = s => document.querySelector(s);
const fmt = new Intl.NumberFormat('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtMese = new Intl.DateTimeFormat('it-IT', { month: 'long', year: 'numeric' });
const fmtGiorno = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short' });
const maiuscola = s => s.charAt(0).toUpperCase() + s.slice(1);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nomeCategoria = id => CATEGORIE.find(c => c.id === id)?.nome || 'Senza categoria';
const oggiIso = () => { const d = new Date(); return isoDa(d); };
const isoDa = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dataVoce = v => v.data || isoDa(new Date(v.creato));
const meseDi = iso => iso.slice(0, 7);
// Nomi corti per le linguette dei separatori; scheda ed Excel usano il nome intero.
const NOMI_BREVI = { abbigliamento: 'Abbigliamento', trasporti: 'Trasporti', fiere: 'Fiere e convegni', rappresentanza: 'Rappresentanza' };
const CAMPI_TESTO = ['data', 'ragioneSociale', 'numeroDocumento', 'importoEur', 'importoChf', 'categoria'];

const stato = {
  voci: [],
  mese: meseDi(oggiIso()),
  filtro: null,
  profilo: localStorage.getItem('profilo') || '',
  inLettura: new Map(),     // id -> { valore, fase }
  anteprime: new Map(),     // id -> objectURL
  coda: [],
  codaTotale: 0,
  animazione: null
};

/* ---------------- Avvio ---------------- */

document.querySelectorAll('.ico-slot[data-icona]').forEach(el => { el.outerHTML = icona(el.dataset.icona); });
$('#mese-prec').innerHTML = icona('sinistra');
$('#mese-succ').innerHTML = icona('destra');
$('#foto-chiudi').innerHTML = icona('chiudi');

async function avvia() {
  stato.voci = await tutteLeVoci();
  // Letture interrotte (app chiusa durante l'OCR): restano da confermare e si possono rileggere.
  for (const v of stato.voci) {
    if (v.inLettura) { v.inLettura = false; v.erroreLettura = 'Lettura interrotta: tocca «Rileggi».'; await salvaVoce(v); }
  }
  const ultime = stato.voci.map(dataVoce).sort();
  if (ultime.length && !stato.voci.some(v => meseDi(dataVoce(v)) === stato.mese)) stato.mese = meseDi(ultime[ultime.length - 1]);
  if (!stato.profilo) $('#avvio').hidden = false;
  instrada();
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
  if (!localStorage.getItem('ocrPronto')) {
    setTimeout(() => { preparaOcr(); localStorage.setItem('ocrPronto', '1'); }, 2500);
  }
  controllaInvii();
}

document.querySelectorAll('.avvio-scelta').forEach(b => b.addEventListener('click', () => {
  impostaProfilo(b.dataset.profilo);
  $('#avvio').hidden = true;
}));

function impostaProfilo(p) {
  stato.profilo = p;
  localStorage.setItem('profilo', p);
  document.querySelectorAll('input[name="profilo"]').forEach(i => { i.checked = i.value === p; });
}

/* ---------------- Instradamento ---------------- */

window.addEventListener('hashchange', instrada);

function instrada() {
  const h = location.hash.replace(/^#\/?/, '');
  const [vista, id] = h.split('/');
  const scheda = vista === 'scontrino' && id;
  if (stato.bozza && stato.bozza.id !== id) stato.bozza = null; // bozza a mano lasciata vuota: si scarta
  document.body.classList.toggle('in-scheda', !!scheda);
  document.body.dataset.vista = vista || 'elenco';
  $('#vista-elenco').hidden = vista !== '' && vista !== undefined;
  $('#vista-esporta').hidden = vista !== 'esporta';
  $('#vista-scheda').hidden = !scheda;
  document.querySelectorAll('.navigazione a').forEach(a => {
    const attivo = (a.dataset.vista === 'elenco' && !vista) || a.dataset.vista === vista;
    if (attivo) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  disegnaCartello();
  if (!vista) disegnaElenco();
  if (vista === 'esporta') disegnaEsporta();
  if (scheda) disegnaScheda(id);
  else window.scrollTo({ top: 0 });
}

const vai = percorso => { if (location.hash !== percorso) location.hash = percorso; else instrada(); };

/* ---------------- Cartello del mese ---------------- */

function vociDelMese() {
  return stato.voci.filter(v => meseDi(dataVoce(v)) === stato.mese);
}

function totali(voci) {
  return voci.reduce((t, v) => ({ eur: t.eur + (v.importoEur || 0), chf: t.chf + (v.importoChf || 0) }), { eur: 0, chf: 0 });
}

function chfDaConvertire(voci) {
  return voci.reduce((s, v) => s + (v.importoChf != null && v.importoEur == null ? v.importoChf : 0), 0);
}

function testoImporti(t, sep = ' – ') {
  const parti = [];
  if (t.eur || !t.chf) parti.push(`${fmt.format(t.eur)} €`);
  if (t.chf) parti.push(`${fmt.format(t.chf)} CHF`);
  return parti.join(sep);
}

function disegnaCartello() {
  const [a, m] = stato.mese.split('-').map(Number);
  $('#mese-titolo').textContent = maiuscola(fmtMese.format(new Date(a, m - 1, 1)));
  const voci = vociDelMese();
  const t = totali(voci);
  const daConf = voci.filter(v => !v.confermato).length;
  const daLeg = voci.filter(v => !v.confermato && v.daLeggere).length;
  const daConvertire = chfDaConvertire(voci);
  $('#cartello-totale').innerHTML = voci.length
    ? `<span class="totale-cifra"><span class="vh">Totale del mese </span>${fmt.format(t.eur)} €</span>
       <span class="totale-meta">${voci.length} ${voci.length === 1 ? 'scontrino' : 'scontrini'}${daLeg ? `<span class="sep">•</span><span class="meta-vaschetta">${daLeg} da leggere</span>` : ''}${daConf - daLeg ? `<span class="sep">•</span><span class="meta-vaschetta">${daConf - daLeg} in vaschetta</span>` : ''}${t.chf ? `<span class="sep">•</span>${fmt.format(t.chf)} CHF in origine` : ''}</span>${daConvertire ? `<span class="totale-avviso">${fmt.format(daConvertire)} CHF ancora da convertire in euro</span>` : ''}`
    : '<span class="totale-cifra">0,00 €</span>';
  const ultimoMese = [meseDi(oggiIso()), ...stato.voci.map(v => meseDi(dataVoce(v)))].sort().pop();
  $('#mese-succ').disabled = stato.mese >= ultimoMese;

  const righe = CATEGORIE.map(c => {
    const sel = voci.filter(v => v.categoria === c.id);
    return { c, sel, t: totali(sel) };
  }).filter(r => r.sel.length);
  $('#cartello-vuoto').hidden = righe.length > 0;
  $('#cartello-righe').innerHTML = righe.map(({ c, sel, t }, i) => `
    <li style="--i:${i % 4}"><button type="button" class="riga-cartello" data-cat="${c.id}" aria-pressed="${stato.filtro === c.id}">
      <span class="linguetta">${icona(c.id)}<span class="nome" aria-hidden="true">${esc(NOMI_BREVI[c.id] || c.nome)}</span><span class="vh">${esc(c.nome)}</span></span>
      <span class="quanti"><span aria-hidden="true">×${sel.length}</span><span class="vh">, ${sel.length} ${sel.length === 1 ? 'scontrino' : 'scontrini'}</span></span>
      <span class="importi">${t.eur || !t.chf ? `<span class="eur" data-valore="${t.eur}" data-valuta="eur">${fmt.format(t.eur)} €</span>` : `<span class="eur" data-valore="${t.chf}" data-valuta="chf">${fmt.format(t.chf)} CHF</span>`}${t.eur && t.chf ? `<span class="chf">${fmt.format(t.chf)} CHF</span>` : ''}</span>
    </button></li>`).join('');

  if (stato.animazione) {
    const { categoria, da } = stato.animazione;
    stato.animazione = null;
    const riga = $(`.riga-cartello[data-cat="${categoria}"]`);
    if (riga) animaRiga(riga, da);
  }
}

function animaRiga(riga, prima) {
  const eur = riga.querySelector('.eur');
  const a = Number(eur.dataset.valore), valuta = eur.dataset.valuta;
  const da = prima[valuta] || 0, sigla = valuta === 'chf' ? ' CHF' : ' €';
  riga.classList.remove('lampo'); void riga.offsetWidth; riga.classList.add('lampo');
  if (!a || a === da || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const inizio = performance.now(), durata = 900;
  const passo = ora => {
    const k = Math.min(1, (ora - inizio) / durata);
    const e = 1 - Math.pow(1 - k, 4);
    eur.textContent = fmt.format(da + (a - da) * e) + sigla;
    if (k < 1) requestAnimationFrame(passo);
  };
  requestAnimationFrame(passo);
}

$('#cartello-righe').addEventListener('click', e => {
  const b = e.target.closest('.riga-cartello');
  if (!b) return;
  stato.filtro = stato.filtro === b.dataset.cat ? null : b.dataset.cat;
  if (location.hash.replace(/^#\/?/, '')) vai('#/'); else { disegnaCartello(); disegnaElenco(); }
});

function cambiaMese(delta) {
  const [a, m] = stato.mese.split('-').map(Number);
  const d = new Date(a, m - 1 + delta, 1);
  stato.mese = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  stato.filtro = null;
  instrada();
}
$('#mese-prec').addEventListener('click', () => cambiaMese(-1));
$('#mese-succ').addEventListener('click', () => cambiaMese(1));

/* ---------------- Elenco ---------------- */

function numeriDelMese(voci) {
  const ord = [...voci].sort((a, b) => dataVoce(a).localeCompare(dataVoce(b)) || a.creato - b.creato);
  return new Map(ord.map((v, i) => [v.id, i + 1]));
}

function disegnaElenco() {
  const tutte = vociDelMese();
  const numeri = numeriDelMese(tutte);
  const voci = tutte.filter(v => !stato.filtro || v.categoria === stato.filtro)
    .sort((a, b) => dataVoce(b).localeCompare(dataVoce(a)) || b.creato - a.creato);
  const f = $('#filtro-attivo');
  f.hidden = !stato.filtro;
  if (stato.filtro) f.innerHTML = `${esc(nomeCategoria(stato.filtro))}${icona('chiudi')}`;
  f.setAttribute('aria-label', 'Togli il filtro ' + nomeCategoria(stato.filtro));
  $('#titolo-elenco').textContent = stato.filtro ? 'Filtrati per categoria' : 'Scontrini del mese';
  $('#elenco-vuoto').hidden = voci.length > 0;
  const daLeggere = voci.filter(v => v.daLeggere && !v.confermato);
  const vaschetta = voci.filter(v => !v.confermato && !v.daLeggere), archiviati = voci.filter(v => v.confermato);
  const gruppo = (titolo, nota, lista, extra = '') => lista.length
    ? `<li class="gruppo"><h3>${titolo}</h3>${nota ? `<span>${nota}</span>` : ''}${extra}</li>` + lista.map(v => rigaElenco(v, numeri.get(v.id))).join('')
    : '';
  const liberi = daLeggere.filter(v => !stato.inLettura.has(v.id)).length;
  const leggi = liberi ? `<button type="button" class="link leggi-tutte" data-leggi-tutte>Leggi ${liberi === 1 ? 'la foto' : 'tutte (' + liberi + ')'}</button>` : '';
  $('#elenco').innerHTML = gruppo('Da leggere', 'foto archiviate', daLeggere, leggi) + gruppo('In vaschetta', 'da controllare e confermare', vaschetta) + gruppo('Archiviati', '', archiviati);
}

function rigaElenco(v, n) {
  const lettura = stato.inLettura.get(v.id);
  const daConf = !v.confermato;
  const dettagli = [
    lettura ? 'Lettura in corso…' : null,
    v.data ? fmtGiorno.format(new Date(v.data + 'T12:00')) : v.daLeggere ? 'foto del ' + fmtGiorno.format(new Date(v.creato)) : 'senza data',
    v.categoria ? `\u0000${nomeCategoria(v.categoria)}` : null
  ].filter(Boolean).map(esc).map(s => s.replace('\u0000', '<i class="tacca"></i>')).join('<span class="sep">•</span>') + (v.inseritoDa ? `<span class="solo-largo"><span class="sep">•</span>${esc(v.inseritoDa)}</span>` : '');
  const importi = [];
  if (v.importoEur != null) importi.push(`${fmt.format(v.importoEur)} €`);
  if (v.importoChf != null) importi.push(`${fmt.format(v.importoChf)} CHF`);
  return `<li><a class="voce${daConf ? ' da-confermare' : ''}${lettura ? ' in-lettura' : ''}" data-cat="${esc(v.categoria || '')}" href="#/scontrino/${v.id}">
    <span class="protocollo" aria-label="Numero ${n}">${n}</span>
    <span class="voce-corpo">
      <span class="voce-nome">${esc(v.ragioneSociale || (lettura ? 'Lettura dello scontrino' : v.daLeggere ? 'Foto da leggere' : 'Senza ragione sociale'))}</span>
      <span class="voce-dettagli">${dettagli}</span>${daConf && !lettura ? '<span class="vh"> (da confermare)</span>' : ''}
    </span>
    <span class="voce-importo">${importi.length ? `${importi[0]}${importi[1] ? `<small>${importi[1]}</small>` : ''}` : '—'}</span>
  </a></li>`;
}

$('#elenco').addEventListener('click', e => { if (e.target.closest('[data-leggi-tutte]')) { e.preventDefault(); leggiArchiviate(); } });
$('#filtro-attivo').addEventListener('click', () => { stato.filtro = null; disegnaCartello(); disegnaElenco(); });

/* ---------------- Acquisizione: fotocamera, file, trascinamento ---------------- */

$('#input-scatta').addEventListener('click', () => preparaOcr());
$('#bottone-mano').addEventListener('click', nuovoAMano);

/** Scontrino scritto a mano: resta una bozza finché non si scrive qualcosa, poi si salva come gli altri. */
function nuovoAMano() {
  stato.bozza = {
    id: crypto.randomUUID(), creato: Date.now(),
    data: oggiIso(), ragioneSociale: '', numeroDocumento: '', categoria: null, motivazione: '',
    importoEur: null, importoChf: null, inseritoDa: stato.profilo || '',
    confermato: false, daConfermare: [], haOriginale: false, senzaFoto: true, nomeOriginale: '',
    dataPredefinita: true // la data di oggi è solo una proposta: la foto aggiunta dopo può correggerla
  };
  stato.mese = meseDi(oggiIso());
  vai(`#/scontrino/${stato.bozza.id}`);
}

function promuovi(voce) {
  if (stato.bozza !== voce) return;
  stato.voci.push(voce);
  stato.bozza = null;
}

/** Foto o PDF aggiunti dopo a uno scontrino scritto a mano: si legge e si compilano solo i campi vuoti. */
async function aggiungiFoto(voce, file, { sostituisci = false } = {}) {
  promuovi(voce);
  clearTimeout(salvataggioRitardato);
  if (sostituisci) {
    // Foto rifatta: i campi letti dalla foto vecchia e non toccati si rileggono da capo.
    const form = $('#form-scheda');
    for (const k of voce.daConfermare || []) {
      voce[k] = k === 'importoEur' || k === 'importoChf' || k === 'data' || k === 'categoria' ? null : '';
      if (k === 'categoria') form?.querySelectorAll('input[name="categoria"]').forEach(i => { i.checked = false; });
      else if (form?.elements[k]) form.elements[k].value = '';
    }
    voce.daConfermare = [];
    voce.qualitaFoto = null; voce.negozioNoto = null;
  }
  const pdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  if (voce.dataPredefinita) voce.data = null;
  delete voce.dataPredefinita;
  Object.assign(voce, { senzaFoto: false, haOriginale: pdf, nomeOriginale: file.name || '', inLettura: true, erroreLettura: null });
  if (!pdf) stato.anteprime.set(voce.id, URL.createObjectURL(file));
  await salvaFile(pdf ? { id: voce.id, originale: file } : { id: voce.id, immagine: file });
  await salvaVoce(voce);
  stato.inLettura.set(voce.id, { valore: 0, fase: 'attesa' });
  stato.coda.push({ voce, file, rilettura: true }); stato.codaTotale++;
  await mostraFoto(voce);
  aggiornaLetturaScheda(voce.id);
  elaboraCoda();
}
$('#input-scatta').addEventListener('change', e => { acquisisci([...e.target.files], true); e.target.value = ''; });
document.querySelectorAll('#input-carica, .input-carica-extra').forEach(i => i.addEventListener('change', e => { acquisisci([...e.target.files], e.target.files.length === 1); e.target.value = ''; }));

let profondita = 0;
const conFile = e => [...(e.dataTransfer?.types || [])].includes('Files');
window.addEventListener('dragenter', e => { if (!conFile(e)) return; e.preventDefault(); profondita++; $('#trascina').hidden = false; });
window.addEventListener('dragover', e => { if (conFile(e)) e.preventDefault(); });
window.addEventListener('dragleave', e => { if (!conFile(e)) return; profondita = Math.max(0, profondita - 1); if (!profondita) $('#trascina').hidden = true; });
window.addEventListener('drop', e => {
  if (!conFile(e)) return;
  e.preventDefault(); profondita = 0; $('#trascina').hidden = true;
  const files = [...e.dataTransfer.files].filter(f => f.type === 'application/pdf' || f.type.startsWith('image/') || /\.pdf$/i.test(f.name));
  if (!files.length) return avvisa('Si possono caricare solo PDF e immagini.');
  acquisisci(files, files.length === 1);
});

async function acquisisci(files, apriScheda) {
  const zip = files.filter(f => /\.zip$/i.test(f.name) || /zip/.test(f.type));
  for (const z of zip) await importaFile(z);
  files = files.filter(f => !zip.includes(f));
  if (!files.length) return;
  chiediPersistenza();
  if ((await leggiImpostazione('modoFoto')) === 'archivio') return archivia(files);
  for (const file of files) {
    const pdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
    const voce = {
      id: crypto.randomUUID(), creato: Date.now(),
      data: null, ragioneSociale: '', numeroDocumento: '', categoria: null, motivazione: '',
      importoEur: null, importoChf: null, inseritoDa: stato.profilo || '',
      confermato: false, daConfermare: [], inLettura: true, haOriginale: pdf,
      nomeOriginale: file.name || ''
    };
    if (!pdf) stato.anteprime.set(voce.id, URL.createObjectURL(file));
    await salvaFile(pdf ? { id: voce.id, originale: file } : { id: voce.id, immagine: file });
    await salvaVoce(voce);
    stato.voci.push(voce);
    stato.inLettura.set(voce.id, { valore: 0, fase: 'attesa' });
    stato.coda.push({ voce, file });
    stato.codaTotale++;
    if (apriScheda && files.length === 1) {
      stato.mese = meseDi(oggiIso());
      vai(`#/scontrino/${voce.id}`);
    }
  }
  if (!apriScheda) { stato.mese = meseDi(oggiIso()); vai('#/'); }
  elaboraCoda();
}

/**
 * Solo archivio: la foto si salva (ridotta) senza leggerla. Viaggia con «Invia all'ufficio»
 * e sul PC dell'ufficio si legge con «Leggi tutte».
 */
async function archivia(files) {
  for (const file of files) {
    const pdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
    const voce = {
      id: crypto.randomUUID(), creato: Date.now(),
      data: null, ragioneSociale: '', numeroDocumento: '', categoria: null, motivazione: '',
      importoEur: null, importoChf: null, inseritoDa: stato.profilo || '',
      confermato: false, daConfermare: [], haOriginale: pdf, nomeOriginale: file.name || '', daLeggere: true
    };
    const ridotta = pdf ? null : await comprimiFoto(file).catch(() => null);
    const immagine = ridotta && ridotta.size < file.size ? ridotta : file;
    await salvaFile(pdf ? { id: voce.id, originale: file } : { id: voce.id, immagine });
    await salvaVoce(voce);
    stato.voci.push(voce);
  }
  stato.mese = meseDi(oggiIso());
  vai('#/');
  disegnaElenco();
  avvisa(`${files.length === 1 ? 'Foto archiviata' : files.length + ' foto archiviate'}: le legge l'ufficio. Ricordati «Invia all'ufficio».`);
}

/** Mette in coda di lettura le foto archiviate (tutte, o quelle indicate). */
async function leggiArchiviate(voci = stato.voci.filter(v => v.daLeggere && !stato.inLettura.has(v.id))) {
  let n = 0;
  for (const voce of voci) {
    const f = await leggiFile(voce.id);
    const sorgente = f?.originale || f?.immagine;
    if (!sorgente) continue;
    const file = sorgente instanceof File ? sorgente : new File([sorgente], voce.haOriginale ? 'scontrino.pdf' : 'scontrino.jpg', { type: sorgente.type });
    voce.erroreLettura = null; voce.inLettura = true;
    stato.inLettura.set(voce.id, { valore: 0, fase: 'attesa' });
    stato.coda.push({ voce, file }); stato.codaTotale++;
    n++;
  }
  if (!n) return avvisa('Le foto da leggere non sono su questo dispositivo.');
  if (!location.hash.startsWith('#/scontrino/')) disegnaElenco();
  elaboraCoda();
}

let elaborando = false;
async function elaboraCoda() {
  if (elaborando) return;
  elaborando = true;
  while (stato.coda.length) {
    const { voce, file, rilettura } = stato.coda.shift();
    const indice = stato.codaTotale - stato.coda.length;
    mostraCoda(indice, file.name, 0);
    try {
      const { testo, testi, immagine, originale, qualita } = await leggiDocumento(file, p => {
        const valore = p.fase === 'lettura' || p.fase === 'rilettura' ? 0.15 + p.valore * 0.85 : p.valore * 0.15;
        stato.inLettura.set(voce.id, { valore, fase: p.fase });
        mostraCoda(indice, file.name, valore);
        aggiornaLetturaScheda(voce.id);
      });
      await salvaFile({ id: voce.id, immagine, originale: originale || undefined, nomeOriginale: file.name });
      if (stato.anteprime.has(voce.id)) { URL.revokeObjectURL(stato.anteprime.get(voce.id)); stato.anteprime.delete(voce.id); }
      voce.qualitaFoto = qualita?.problemi?.length ? qualita.problemi : null;
      let scontrini = unisciLetture(testi);
      const ia = await forseConIa(voce, immagine, scontrini, p => {
        stato.inLettura.set(voce.id, { valore: p, fase: 'ia' });
        mostraCoda(indice, file.name, p);
        aggiornaLetturaScheda(voce.id);
      });
      if (ia?.length) scontrini = ia;
      applicaLettura(voce, testo, scontrini);
      voce.erroreLettura = null;
      delete voce.daLeggere;
      await calcolaEuro(voce).catch(() => {});
      if (!rilettura && scontrini.length > 1) await separaScontrini(voce, scontrini.slice(1), { immagine, originale, nome: file.name });
    } catch (err) {
      console.error(err);
      voce.erroreLettura = 'Non sono riuscito a leggere il documento. Compila i campi a mano oppure tocca «Rileggi».';
    }
    voce.inLettura = false;
    stato.inLettura.delete(voce.id);
    await salvaVoce(voce);
    ridisegnaDopoLettura(voce);
  }
  stato.codaTotale = 0;
  $('#coda').hidden = true;
  elaborando = false;
}

/**
 * Lettura con Claude quando c'è una chiave: sempre, o solo se la lettura locale non è affidabile.
 * Se fallisce (rete, chiave, credito) restano i dati letti sul dispositivo e la scheda lo dice.
 */
async function forseConIa(voce, immagine, scontrini, onProgresso) {
  voce.lettoDa = 'dispositivo'; voce.erroreIa = null;
  const { chiave, modo } = await impostazioniIa();
  if (!chiave || modo === 'spenta' || !immagine) return null;
  if (modo === 'dubbi' && letturaAffidabile(scontrini)) return null;
  if (!navigator.onLine) { voce.erroreIa = 'nessuna connessione a internet'; return null; }
  let valore = 0.9; onProgresso(valore);
  const timer = setInterval(() => onProgresso(valore = Math.min(0.99, valore + 0.01)), 400);
  try {
    const r = await leggiConIa(chiave, immagine, oggiIso());
    if (!r.scontrini.length) return null;
    voce.lettoDa = 'ia';
    if (r.leggibile && r.scontrini.every(s => s.data && (s.importoEur ?? s.importoChf) != null)) voce.qualitaFoto = null;
    return r.scontrini;
  } catch (e) {
    console.error(e);
    voce.erroreIa = await descriviErrore(e);
    return null;
  } finally { clearInterval(timer); }
}

/** Compila solo i campi ancora vuoti: quello che la persona ha già scritto non si tocca. */
function applicaLettura(voce, testo, scontrini) {
  compila(voce, scontrini[0] || {});
  voce.testoOcr = testo;
  return scontrini;
}

function compila(voce, c) {
  voce.ricevutaPos = !!c.ricevutaPos;
  if (c.partitaIva) voce.partitaIva = c.partitaIva;
  const noto = negozioNoto(voce, c);
  if (noto) {
    // Negozio già confermato in passato: nome e categoria di allora valgono più di quanto letto ora.
    c = { ...c, ragioneSociale: noto.ragioneSociale || c.ragioneSociale, categoria: noto.categoria || c.categoria };
    voce.negozioNoto = noto.id;
    if (!voce.partitaIva && noto.partitaIva) voce.partitaIva = noto.partitaIva;
  }
  voce.daConfermare = voce.daConfermare || [];
  for (const k of CAMPI_TESTO) {
    const vuoto = voce[k] == null || voce[k] === '';
    if (vuoto && c[k] != null && c[k] !== '') {
      voce[k] = c[k];
      if (!voce.daConfermare.includes(k)) voce.daConfermare.push(k);
    }
  }
  voce.possibileDoppione = trovaDoppione(voce)?.id || null;
}

/**
 * Memoria dei negozi: gli scontrini già confermati insegnano nome e categoria.
 * Si riconosce prima dalla partita IVA (solo cifre, con controllo), poi dal nome letto uguale.
 * Non serve salvare nulla a parte: la memoria viaggia con gli scontrini (anche con «Invia all'ufficio»).
 */
function negozioNoto(voce, c) {
  const confermati = stato.voci.filter(v => v.confermato && v.id !== voce.id).sort((a, b) => momentoModifica(b) - momentoModifica(a));
  const piva = c.partitaIva || voce.partitaIva;
  if (piva) { const v = confermati.find(v => v.partitaIva === piva); if (v) return v; }
  const chiave = s => String(s || '').toLowerCase().replace(/[^a-zà-ÿ]/g, '');
  const nome = chiave(c.ragioneSociale);
  if (nome.length >= 5) return confermati.find(v => chiave(v.ragioneSociale) === nome) || null;
  return null;
}

/** Stessa data e stesso importo di un altro scontrino: di solito la ricevuta della carta pinzata allo scontrino. */
function trovaDoppione(voce) {
  const imp = voce.importoEur ?? voce.importoChf;
  if (!voce.data || imp == null) return null;
  const parole = s => new Set(String(s || '').toLowerCase().match(/[a-zà-ÿ]{4,}/g) || []);
  const mie = parole(voce.ragioneSociale);
  return stato.voci.find(v => {
    if (v.id === voce.id || v.data !== voce.data) return false;
    const diff = Math.abs((v.importoEur ?? v.importoChf ?? -1) - imp);
    if (diff < 0.005) return true;
    // Ricevuta POS dello stesso negozio con un importo letto male di qualche centesimo.
    return (voce.ricevutaPos || v.ricevutaPos) && diff <= 0.1 && [...parole(v.ragioneSociale)].some(p => mie.has(p));
  }) || null;
}

/** Più scontrini nella stessa foto: uno scontrino a testa, con la stessa foto allegata. */
async function separaScontrini(prima, altri, { immagine, originale, nome }) {
  for (const c of altri) {
    const voce = {
      id: crypto.randomUUID(), creato: Date.now(),
      data: null, ragioneSociale: '', numeroDocumento: '', categoria: null, motivazione: '',
      importoEur: null, importoChf: null, inseritoDa: prima.inseritoDa, confermato: false, daConfermare: [],
      haOriginale: !!originale, nomeOriginale: nome || '', testoOcr: prima.testoOcr, stessaFotoDi: prima.id, lettoDa: prima.lettoDa
    };
    compila(voce, c);
    await salvaFile({ id: voce.id, immagine, originale: originale || undefined, nomeOriginale: nome });
    await calcolaEuro(voce).catch(() => {});
    await salvaVoce(voce);
    stato.voci.push(voce);
  }
  prima.stessaFotoDi = prima.id;
  avvisa(`Nella foto c'erano ${altri.length + 1} scontrini: li ho separati. Controllali uno per uno.`);
}

function mostraCoda(i, nome, valore) {
  const solo = stato.codaTotale === 1 && location.hash.startsWith('#/scontrino/');
  $('#coda').hidden = solo;
  $('#coda-testo').textContent = stato.codaTotale > 1
    ? `Lettura ${i} di ${stato.codaTotale}: ${nome || 'documento'}`
    : `Lettura di ${nome || 'scontrino'}`;
  $('#coda-progresso').style.width = Math.round(valore * 100) + '%';
}

function ridisegnaDopoLettura(voce) {
  const h = location.hash;
  if (h === `#/scontrino/${voce.id}`) aggiornaSchedaDopoLettura(voce);
  else if (!h.replace(/^#\/?/, '')) { disegnaCartello(); disegnaElenco(); }
  else disegnaCartello();
}

/* ---------------- Scheda dello scontrino ---------------- */

let salvataggioRitardato;
const salvaPresto = voce => { clearTimeout(salvataggioRitardato); salvataggioRitardato = setTimeout(() => salvaVoce(voce), 400); };

async function disegnaScheda(id) {
  const voce = stato.voci.find(v => v.id === id) || (stato.bozza?.id === id ? stato.bozza : null);
  const el = $('#vista-scheda');
  if (!voce) { el.innerHTML = `<div class="scheda-form"><p>Scontrino non trovato.</p><a class="bottone secondario" href="#/">Torna all'elenco</a></div>`; return; }
  const numeri = numeriDelMese(stato.voci.filter(v => meseDi(dataVoce(v)) === meseDi(dataVoce(voce))));
  const n = numeri.get(voce.id);
  const verifica = k => (voce.daConfermare || []).includes(k) ? ' da-verificare' : '';
  const segno = `<span class="segno-verifica" title="Letto dallo scontrino: da verificare">${icona('attenzione')}<span class="vh">(da verificare)</span></span>`;
  const imp = v => v == null ? '' : fmt.format(v);

  el.innerHTML = `
    <div class="scheda-testa">
      <a class="bottone-icona" href="#/" aria-label="Torna all'elenco">${icona('indietro')}</a>
      <h2 id="titolo-scheda">${n != null ? `<span class="protocollo${voce.confermato ? '' : ' in-vaschetta'}">${n}</span>Scontrino` : 'Nuovo scontrino'}</h2>
      <button class="bottone-icona" type="button" id="elimina" aria-label="Elimina scontrino">${icona('cestino')}</button>
    </div>
    <div class="foto" id="foto"><div class="foto-pdf">${icona('fotocamera')}<span>Caricamento…</span></div></div>
    <form class="scheda-form" id="form-scheda" novalidate>
      <div id="messaggio-ocr"></div>
      <div class="campo${verifica('ragioneSociale')}" data-campo="ragioneSociale">
        <label class="etichetta" for="f-rs">Ragione sociale ${segno}</label>
        <input type="text" id="f-rs" name="ragioneSociale" autocomplete="off" autocapitalize="words" value="${esc(voce.ragioneSociale)}">
      </div>
      <div class="due-colonne">
        <div class="campo${verifica('data')}" data-campo="data">
          <label class="etichetta" for="f-data">Data ${segno}</label>
          <input type="date" id="f-data" name="data" value="${esc(voce.data || '')}" max="${oggiIso()}">
        </div>
        <div class="campo${verifica('numeroDocumento')}" data-campo="numeroDocumento">
          <label class="etichetta" for="f-doc">N. documento ${segno}</label>
          <input type="text" id="f-doc" name="numeroDocumento" autocomplete="off" value="${esc(voce.numeroDocumento)}">
        </div>
      </div>
      <div class="due-colonne">
        <div class="campo${verifica('importoEur')}" data-campo="importoEur">
          <label class="etichetta" for="f-eur">Importo € ${segno}</label>
          <div class="importo-campo"><input type="text" inputmode="decimal" id="f-eur" name="importoEur" autocomplete="off" value="${imp(voce.importoEur)}" placeholder="0,00"><span class="valuta">€</span></div>
        </div>
        <div class="campo${verifica('importoChf')}" data-campo="importoChf">
          <label class="etichetta" for="f-chf">Importo CHF ${segno}</label>
          <div class="importo-campo"><input type="text" inputmode="decimal" id="f-chf" name="importoChf" autocomplete="off" value="${imp(voce.importoChf)}" placeholder="0,00"><span class="valuta">CHF</span></div>
        </div>
      </div>
      <fieldset class="campo conversione" id="conversione" hidden>
        <legend>Euro da rimborsare</legend>
        <div class="segmenti" role="radiogroup">
          <label><input type="radio" name="origineEur" value="bce"><span>Cambio BCE del giorno</span></label>
          <label><input type="radio" name="origineEur" value="carta"><span>Addebito carta</span></label>
        </div>
        <div class="cambio-info" id="cambio-info" aria-live="polite"></div>
      </fieldset>
      <fieldset class="campo${verifica('categoria')}" data-campo="categoria">
        <legend>Categoria ${segno}</legend>
        <div class="categorie">
          ${CATEGORIE.map(c => `<label data-cat="${c.id}"><input type="radio" name="categoria" value="${c.id}"${voce.categoria === c.id ? ' checked' : ''}>${icona(c.id)}<span>${esc(c.nome)}</span></label>`).join('')}
        </div>
      </fieldset>
      <div class="campo" data-campo="motivazione">
        <label class="etichetta" for="f-mot">Motivazione</label>
        <textarea id="f-mot" name="motivazione" rows="3" placeholder="Es. trasferta dal cliente a Lugano, pranzo con il fornitore">${esc(voce.motivazione)}</textarea>
      </div>
      <div class="campo" data-campo="inseritoDa">
        <label class="etichetta" for="f-chi">Inserito da</label>
        <select id="f-chi" name="inseritoDa">
          ${['Titolare', 'Amministrativa'].map(p => `<option${voce.inseritoDa === p ? ' selected' : ''}>${p}</option>`).join('')}
        </select>
      </div>
      <details class="testo-letto" id="testo-letto"${voce.testoOcr ? '' : ' hidden'}>
        <summary>Testo letto dallo scontrino</summary>
        <pre>${esc(voce.testoOcr || '')}</pre>
      </details>
      <p class="errore-campo" id="errore-scheda" role="alert"></p>
    </form>
    <div class="scheda-piede">
      <button class="bottone primario" type="submit" form="form-scheda" id="conferma">${icona('spunta')}${voce.confermato ? 'Salva modifiche' : 'Conferma'}</button>
      <button class="bottone pericolo-pieno" type="button" id="elimina-conferma" hidden>${icona('cestino')}Sì, elimina</button>
      <button class="bottone secondario" type="button" id="elimina-annulla" hidden>Annulla</button>
    </div>`;

  aggiornaMessaggioOcr(voce);
  aggiornaLetturaScheda(voce.id);
  mostraFoto(voce);
  aggiornaConversione(voce);
  if (stato.bozza === voce) $('#f-rs').focus();

  const form = $('#form-scheda');
  form.addEventListener('input', e => {
    const k = e.target.name;
    if (!k) return;
    if (k === 'importoEur' || k === 'importoChf') voce[k] = e.target.value.trim() ? parseImporto(e.target.value) : null;
    else if (k === 'data') { voce.data = e.target.value || null; delete voce.dataPredefinita; }
    else voce[k] = e.target.value;
    if (k === 'origineEur' && voce.origineEur === 'carta') { voce.cambio = null; if (voce.importoEur != null) { voce.importoEur = null; $('#f-eur').value = ''; } $('#f-eur').focus(); }
    if (k === 'importoEur' && voce.importoChf != null && voce.origineEur === 'carta') voce.cambio = null;
    promuovi(voce);
    togliVerifica(voce, k);
    if (k === 'importoChf' || k === 'data' || k === 'origineEur') aggiornaConversione(voce);
    salvaPresto(voce);
  });
  form.addEventListener('change', e => {
    if (e.target.name === 'importoEur' || e.target.name === 'importoChf') {
      const v = voce[e.target.name];
      e.target.value = v == null ? '' : fmt.format(v);
    }
  });
  form.addEventListener('submit', async e => {
    e.preventDefault();
    if (voce.importoChf != null && voce.importoEur == null && origine(voce) === 'bce' && voce.data) {
      $('#errore-scheda').textContent = '';
      $('#conferma').disabled = true;
      try { await calcolaEuro(voce); $('#f-eur').value = fmt.format(voce.importoEur); } catch { /* segnalato sotto */ }
      $('#conferma').disabled = false;
    }
    const err = [];
    if (!voce.data) err.push('la data');
    if (voce.importoEur == null && voce.importoChf == null) err.push('un importo in € o CHF');
    else if (voce.importoEur == null) err.push(voce.origineEur === 'carta' ? 'l\'importo in euro addebitato sulla carta' : 'l\'importo in euro (attendi il cambio BCE o scegli «Addebito carta»)');
    if (!voce.categoria) err.push('la categoria');
    if (err.length) {
      $('#errore-scheda').textContent = 'Per confermare manca ' + err.join(', ') + '.';
      return;
    }
    clearTimeout(salvataggioRitardato);
    promuovi(voce);
    const prima = totali(stato.voci.filter(v => v.id !== voce.id && v.categoria === voce.categoria && meseDi(dataVoce(v)) === meseDi(voce.data)));
    voce.confermato = true;
    voce.daConfermare = [];
    delete voce.dataPredefinita;
    await salvaVoce(voce);
    stato.mese = meseDi(voce.data);
    stato.filtro = null;
    stato.animazione = { categoria: voce.categoria, da: prima };
    vai('#/');
    avvisa('Scontrino confermato.');
  });
  const modoElimina = attivo => {
    $('#conferma').hidden = attivo;
    $('#elimina-conferma').hidden = !attivo;
    $('#elimina-annulla').hidden = !attivo;
    $('#elimina').setAttribute('aria-pressed', attivo);
    if (attivo) $('#elimina-annulla').focus();
  };
  $('#elimina').addEventListener('click', () => modoElimina($('#conferma').hidden === false));
  $('#elimina-annulla').addEventListener('click', () => modoElimina(false));
  $('#elimina-conferma').addEventListener('click', async () => {
    clearTimeout(salvataggioRitardato);
    if (stato.bozza === voce) { stato.bozza = null; vai('#/'); return; }
    stato.coda = stato.coda.filter(c => c.voce.id !== voce.id);
    await eliminaVoce(voce.id);
    stato.voci = stato.voci.filter(v => v.id !== voce.id);
    vai('#/');
    avvisa('Scontrino eliminato.');
  });
}

/* ---------------- Cambio CHF → € ---------------- */

const fmtTasso = new Intl.NumberFormat('it-IT', { minimumFractionDigits: 4, maximumFractionDigits: 4 });
const fmtData = iso => iso ? iso.split('-').reverse().join('/') : '';

/** Origine dell'importo in euro: dallo scontrino, dal cambio BCE o dall'addebito della carta. */
function origine(voce) {
  if (voce.importoChf == null) return 'scontrino';
  if (voce.origineEur === 'bce' || voce.origineEur === 'carta') return voce.origineEur;
  return voce.importoEur != null && !voce.cambio ? 'carta' : 'bce';
}

/** Calcola gli euro col cambio BCE del giorno della spesa (o del giorno precedente più vicino). */
async function calcolaEuro(voce) {
  voce.origineEur = origine(voce);
  if (voce.origineEur === 'scontrino') { voce.cambio = null; return 'scontrino'; }
  if (voce.origineEur !== 'bce') return 'carta';
  if (!voce.data) return 'senza-data';
  if (!voce.cambio || voce.cambio.richiesta !== voce.data) {
    const r = await cambioBce(voce.data);
    voce.cambio = { ...r, richiesta: voce.data };
  }
  voce.importoEur = daFranchi(voce.importoChf, voce.cambio.tasso);
  return 'ok';
}

let richiestaCambio = 0;
async function aggiornaConversione(voce) {
  const box = $('#conversione');
  if (!box) return;
  const o = origine(voce);
  box.hidden = o === 'scontrino';
  const inputEur = $('#f-eur');
  inputEur.readOnly = o === 'bce';
  inputEur.placeholder = o === 'carta' ? 'da estratto conto' : '0,00';
  if (o === 'scontrino') {
    if (voce.cambio) { voce.cambio = null; voce.importoEur = null; inputEur.value = ''; }
    voce.origineEur = 'scontrino';
    return;
  }
  box.querySelectorAll('input[name="origineEur"]').forEach(i => { i.checked = i.value === o; });
  const info = $('#cambio-info');
  if (o === 'carta') {
    voce.origineEur = 'carta';
    info.innerHTML = '<p>Scrivi in <strong>Importo €</strong> quanto ti è stato addebitato in euro sull\'estratto conto, commissioni comprese.</p>';
    return;
  }
  if (!voce.data) { info.innerHTML = '<p>Inserisci la data dello scontrino: serve per il cambio di quel giorno.</p>'; return; }
  const mia = ++richiestaCambio;
  if (!voce.cambio || voce.cambio.richiesta !== voce.data) info.innerHTML = '<p>Recupero il cambio BCE…</p>';
  try {
    await calcolaEuro(voce);
    if (mia !== richiestaCambio || !document.body.contains(info)) return;
    inputEur.value = fmt.format(voce.importoEur);
    togliVerifica(voce, 'importoEur');
    if (/importo in euro/.test($('#errore-scheda').textContent)) $('#errore-scheda').textContent = '';
    const c = voce.cambio;
    info.innerHTML = `<p class="cambio-riga"><strong>1 € = ${fmtTasso.format(c.tasso)} CHF</strong>, cambio di riferimento BCE del ${fmtData(c.data)}</p>
      <p>${fmt.format(voce.importoChf)} CHF ÷ ${fmtTasso.format(c.tasso)} = <strong>${fmt.format(voce.importoEur)} €</strong>${c.data !== voce.data ? `. Il ${fmtData(voce.data)} la BCE non ha pubblicato il cambio: si usa il giorno precedente più vicino.` : ''}</p>`;
    salvaPresto(voce);
  } catch (err) {
    if (mia !== richiestaCambio) return;
    info.innerHTML = `<p class="cambio-errore">${esc(navigator.onLine ? err.message : 'Senza connessione non posso scaricare il cambio BCE.')} Riprova più tardi oppure scegli «Addebito carta». <button type="button" class="bottone secondario bottone-mini" id="riprova-cambio">Riprova</button></p>`;
    $('#riprova-cambio').addEventListener('click', () => aggiornaConversione(voce));
  }
}

function togliVerifica(voce, k) {
  if (!(voce.daConfermare || []).includes(k)) return;
  voce.daConfermare = voce.daConfermare.filter(x => x !== k);
  document.querySelector(`[data-campo="${k}"]`)?.classList.remove('da-verificare');
}

function aggiornaMessaggioOcr(voce) {
  const m = $('#messaggio-ocr');
  if (!m) return;
  const lettura = stato.inLettura.get(voce.id);
  if (voce.daLeggere && !lettura && !voce.erroreLettura) {
    m.innerHTML = `<p class="avviso">Foto archiviata senza lettura: di solito la legge l'ufficio. <button type="button" class="bottone secondario bottone-mini" id="leggi-ora">Leggi ora</button></p>`;
    $('#leggi-ora').addEventListener('click', async () => { await leggiArchiviate([voce]); aggiornaMessaggioOcr(voce); aggiornaLetturaScheda(voce.id); });
  } else if (voce.erroreLettura && !lettura) {
    m.innerHTML = `<p class="messaggio-ocr">${esc(voce.erroreLettura)} <button type="button" class="bottone secondario bottone-mini" id="rileggi">Rileggi</button></p>`;
    $('#rileggi').addEventListener('click', () => rileggi(voce));
  } else if (((voce.daConfermare || []).length || voce.qualitaFoto?.length) && !lettura) {
    const gialli = (voce.daConfermare || []).length ? 'I campi in giallo sono stati letti dallo scontrino: confrontali con la foto, correggi se serve e conferma.' : '';
    const foto = avvisoFoto(voce), nota = notaLettura(voce);
    m.innerHTML = `<p class="messaggio-ocr">${foto}${foto && gialli ? '<br>' : ''}${gialli}${nota && (foto || gialli) ? '<br>' : ''}${nota}</p>`;
    m.querySelector('[data-apri]')?.addEventListener('click', e => vai(`#/scontrino/${e.currentTarget.dataset.apri}`));
    m.querySelector('[data-rifai]')?.addEventListener('change', e => { const f = e.target.files[0]; if (f) aggiungiFoto(voce, f, { sostituisci: true }); });
  } else m.innerHTML = '';
}

const PROBLEMI_FOTO = { buia: 'è buia', sbiadita: 'ha poco contrasto', mossa: 'è mossa o sfocata' };
function avvisoFoto(voce) {
  if (!voce.qualitaFoto?.length || voce.confermato) return '';
  const cosa = voce.qualitaFoto.map(p => PROBLEMI_FOTO[p]).filter(Boolean).join(' e ');
  return `La foto ${cosa}: i dati letti potrebbero essere sbagliati. Rifalla con più luce (vicino a una finestra o sotto una lampada, senza flash diretto), lo scontrino disteso su un piano scuro e il telefono fermo.
    <label class="bottone secondario bottone-mini">${icona('fotocamera')}Rifai la foto<input type="file" accept="image/*" capture="environment" data-rifai hidden></label>`;
}

function notaLettura(voce) {
  const parti = [];
  if (voce.lettoDa === 'ia' && !voce.confermato) parti.push('Letto con l\u2019intelligenza artificiale.');
  if (voce.erroreIa && !voce.confermato) parti.push(`Lettura con l\u2019intelligenza artificiale non riuscita (${esc(voce.erroreIa)}): restano i dati letti sul dispositivo.`);
  const noto = voce.negozioNoto && stato.voci.find(v => v.id === voce.negozioNoto);
  if (noto) parti.push(`Negozio riconosciuto da uno scontrino già confermato: nome e categoria vengono da lì.`);
  if (voce.stessaFotoDi) parti.push('Nella stessa foto c\u2019erano più scontrini: questo è uno di quelli.');
  if (voce.ricevutaPos) parti.push('Sembra la ricevuta della carta (POS), non lo scontrino.');
  const altro = voce.possibileDoppione && stato.voci.find(v => v.id === voce.possibileDoppione);
  if (altro) parti.push(`C\u2019è già uno scontrino dello stesso giorno con un importo uguale o quasi (${esc(altro.ragioneSociale || 'senza nome')}): se è lo stesso acquisto, tienine uno solo. <button type="button" class="link" data-apri="${altro.id}">Apri l\u2019altro</button>`);
  return parti.join(' ');
}

async function rileggi(voce) {
  const f = await leggiFile(voce.id);
  const sorgente = f?.originale || f?.immagine;
  if (!sorgente) return avvisa('Il file di questo scontrino non è disponibile su questo dispositivo.');
  const file = sorgente instanceof File ? sorgente : new File([sorgente], voce.haOriginale ? 'scontrino.pdf' : 'scontrino.jpg', { type: sorgente.type });
  voce.erroreLettura = null; voce.inLettura = true;
  stato.inLettura.set(voce.id, { valore: 0, fase: 'attesa' });
  stato.coda.push({ voce, file, rilettura: true }); stato.codaTotale++;
  aggiornaMessaggioOcr(voce); aggiornaLetturaScheda(voce.id);
  elaboraCoda();
}

function aggiornaLetturaScheda(id) {
  if (location.hash !== `#/scontrino/${id}`) return;
  const foto = $('#foto');
  if (!foto) return;
  const l = stato.inLettura.get(id);
  let barra = foto.querySelector('.lettura');
  if (!l) { barra?.remove(); return; }
  if (!barra) {
    barra = document.createElement('div');
    barra.className = 'lettura';
    barra.innerHTML = '<span class="lettura-testo"></span><span class="lettura-pct"></span><span class="lettura-barra"></span>';
    foto.appendChild(barra);
  }
  const pct = Math.round(l.valore * 100);
  barra.querySelector('.lettura-testo').textContent = l.fase === 'attesa' ? 'In coda per la lettura…' : l.fase === 'lettura' ? 'Lettura dello scontrino…' : l.fase === 'rilettura' ? 'Rileggo con più attenzione…' : l.fase === 'ia' ? 'Leggo con l\u2019intelligenza artificiale…' : 'Preparo la lettura…';
  barra.querySelector('.lettura-pct').textContent = l.fase === 'attesa' ? '' : pct + '%';
  barra.querySelector('.lettura-barra').style.width = pct + '%';
}

function aggiornaSchedaDopoLettura(voce) {
  const form = $('#form-scheda');
  if (!form) return;
  const valori = {
    ragioneSociale: voce.ragioneSociale, data: voce.data || '', numeroDocumento: voce.numeroDocumento,
    importoEur: voce.importoEur == null ? '' : fmt.format(voce.importoEur),
    importoChf: voce.importoChf == null ? '' : fmt.format(voce.importoChf)
  };
  for (const [k, v] of Object.entries(valori)) {
    const input = form.elements[k];
    if (input && document.activeElement !== input && !input.value) input.value = v ?? '';
  }
  if (voce.categoria) { const r = form.querySelector(`input[name="categoria"][value="${voce.categoria}"]`); if (r && !form.querySelector('input[name="categoria"]:checked')) r.checked = true; }
  for (const k of CAMPI_TESTO) form.querySelector(`[data-campo="${k}"]`)?.classList.toggle('da-verificare', (voce.daConfermare || []).includes(k));
  const det = $('#testo-letto');
  if (voce.testoOcr && det) { det.hidden = false; det.querySelector('pre').textContent = voce.testoOcr; }
  aggiornaMessaggioOcr(voce);
  aggiornaLetturaScheda(voce.id);
  mostraFoto(voce);
  aggiornaConversione(voce);
}

let urlFoto = [];
async function mostraFoto(voce) {
  const foto = $('#foto');
  if (!foto) return;
  urlFoto.forEach(u => URL.revokeObjectURL(u)); urlFoto = [];
  let src = stato.anteprime.get(voce.id);
  const f = await leggiFile(voce.id);
  foto.classList.toggle('senza', !!voce.senzaFoto && !f);
  if (voce.senzaFoto && !f) {
    foto.innerHTML = `<div class="foto-vuota">${icona('penna')}<span>Inserito a mano, senza foto.</span>
      <label class="bottone secondario bottone-mini">${icona('fotocamera')}Aggiungi foto o PDF<input type="file" accept="image/*,application/pdf" hidden></label></div>`;
    foto.querySelector('input').addEventListener('change', e => { const file = e.target.files[0]; if (file) aggiungiFoto(voce, file); });
    return;
  }
  if (!src && f?.immagine) { src = URL.createObjectURL(f.immagine); urlFoto.push(src); }
  let pdfUrl = null;
  if (f?.originale) { pdfUrl = URL.createObjectURL(f.originale); urlFoto.push(pdfUrl); }
  const lettura = foto.querySelector('.lettura');
  foto.innerHTML = src
    ? `<img src="${src}" alt="Foto dello scontrino" id="foto-img">`
    : `<div class="foto-pdf">${icona(pdfUrl ? 'pdf' : 'fotocamera')}<span>${pdfUrl ? 'Documento PDF' : 'Nessuna immagine su questo dispositivo'}</span></div>`;
  if (pdfUrl) foto.insertAdjacentHTML('beforeend', `<div class="foto-azioni"><a href="${pdfUrl}" target="_blank" rel="noopener">${icona('pdf')}Apri PDF</a></div>`);
  if (lettura) foto.appendChild(lettura);
  $('#foto-img')?.addEventListener('click', () => {
    $('#foto-grande').querySelector('img')?.remove();
    const img = new Image(); img.alt = 'Scontrino a schermo intero'; img.src = src;
    $('#foto-grande').appendChild(img);
    $('#foto-grande').hidden = false;
  });
}

$('#foto-chiudi').addEventListener('click', () => { $('#foto-grande').hidden = true; });
document.addEventListener('keydown', e => { if (e.key === 'Escape') $('#foto-grande').hidden = true; });

/* ---------------- Esporta, importa, profilo ---------------- */

const formEsporta = $('#form-esporta');

function selezioneEsporta() {
  const f = new FormData(formEsporta);
  const periodo = f.get('periodo'), chi = f.get('chi');
  let filtro, titolo;
  if (periodo === 'mese') { filtro = v => meseDi(dataVoce(v)) === stato.mese; titolo = stato.mese; }
  else if (periodo === 'anno') { const a = stato.mese.slice(0, 4); filtro = v => dataVoce(v).startsWith(a); titolo = a; }
  else {
    const dal = f.get('dal') || '0000-01-01', al = f.get('al') || '9999-12-31';
    filtro = v => dataVoce(v) >= dal && dataVoce(v) <= al;
    titolo = `${f.get('dal') || 'inizio'}_${f.get('al') || oggiIso()}`;
  }
  const voci = stato.voci.filter(v => filtro(v) && (!chi || v.inseritoDa === chi));
  return { voci, titolo: titolo + (chi ? '_' + chi : ''), conFile: f.get('confile') === 'on' };
}

function disegnaEsporta() {
  const [a, m] = stato.mese.split('-').map(Number);
  $('#etichetta-mese').textContent = maiuscola(fmtMese.format(new Date(a, m - 1, 1)));
  $('#etichetta-anno').textContent = 'Anno ' + a;
  $('#intervallo').hidden = new FormData(formEsporta).get('periodo') !== 'intervallo';
  const { voci, conFile } = selezioneEsporta();
  const t = totali(voci);
  const daConf = voci.filter(v => !v.confermato).length;
  $('#riepilogo-esporta').textContent = voci.length
    ? `${voci.length} ${voci.length === 1 ? 'scontrino' : 'scontrini'}: ${fmt.format(t.eur)} €${t.chf ? ` (di cui ${fmt.format(t.chf)} CHF in origine, convertiti)` : ''}`
    : 'Nessuno scontrino nel periodo scelto.';
  const avv = $('#avviso-esporta');
  const senzaEuro = voci.filter(v => v.importoChf != null && v.importoEur == null).length;
  const avvisi = [];
  if (daConf) avvisi.push(`${daConf} ${daConf === 1 ? 'scontrino è ancora' : 'scontrini sono ancora'} da confermare: ${daConf === 1 ? 'finisce' : 'finiscono'} nell'Excel con stato «Da confermare».`);
  if (senzaEuro) avvisi.push(`${senzaEuro} ${senzaEuro === 1 ? 'scontrino in franchi non ha' : 'scontrini in franchi non hanno'} ancora l'importo in euro e non ${senzaEuro === 1 ? 'entra' : 'entrano'} nel totale.`);
  avv.hidden = !avvisi.length;
  avv.textContent = avvisi.join(' ');
  const b = $('#bottone-esporta');
  b.disabled = !voci.length;
  b.innerHTML = `${icona('esporta')}${conFile ? 'Crea ZIP e condividi' : 'Crea Excel e condividi'}`;
  document.querySelectorAll('input[name="profilo"]').forEach(i => { i.checked = i.value === stato.profilo; });
  aggiornaNotaArchivio();
  disegnaInvii();
  disegnaIa();
  leggiImpostazione('modoFoto').then(m => document.querySelectorAll('input[name="modoFoto"]').forEach(i => { i.checked = i.value === (m || 'subito'); }));
}

$('#modo-foto').addEventListener('change', async e => {
  await salvaImpostazione('modoFoto', e.target.value);
  avvisa(e.target.value === 'archivio' ? 'Le foto di questo dispositivo vengono solo archiviate: le legge l\u2019ufficio.' : 'Le foto di questo dispositivo vengono lette subito.');
});

$('#bottone-taratura').addEventListener('click', async () => {
  const b = $('#bottone-taratura'); b.disabled = true;
  $('#stato-taratura').textContent = 'Preparo il pacchetto…';
  try {
    const { creaPacchettoTaratura, condividiOScarica } = await import('./esporta.js');
    const r = await creaPacchettoTaratura(stato.voci);
    if (!r) { $('#stato-taratura').textContent = 'Nessuno scontrino confermato con foto su questo dispositivo.'; return; }
    const esito = await condividiOScarica(r.file);
    $('#stato-taratura').textContent = esito === 'annullato' ? '' : `Pacchetto con ${r.quanti} scontrini ${esito === 'condiviso' ? 'condiviso' : 'scaricato'}: ${r.file.name}.`;
  } catch (e) {
    console.error(e); $('#stato-taratura').textContent = 'Non sono riuscito a creare il pacchetto.';
  } finally { b.disabled = false; }
});

/* ---------------- Impostazioni della lettura con IA ---------------- */

async function disegnaIa(messaggio) {
  const { chiave, modo } = await impostazioniIa();
  const input = $('#chiave-ia');
  input.value = '';
  input.placeholder = chiave ? `${chiaveMascherata(chiave)} (salvata)` : 'sk-ant-…';
  document.querySelectorAll('input[name="modoIa"]').forEach(i => { i.checked = i.value === (chiave ? modo : 'spenta'); i.disabled = !chiave; });
  $('#salva-ia').textContent = chiave ? 'Prova la chiave' : 'Salva e prova la chiave';
  $('#rimuovi-ia').hidden = !chiave;
  $('#stato-ia').textContent = messaggio ?? (chiave
    ? { spenta: 'Chiave salvata, lettura con IA spenta.', dubbi: 'Attiva solo quando la lettura sul dispositivo è incerta.', sempre: 'Attiva per ogni foto.' }[modo]
    : 'Nessuna chiave: si usa solo la lettura sul dispositivo.');
}

$('#salva-ia').addEventListener('click', async () => {
  const nuova = $('#chiave-ia').value.trim();
  const { chiave } = await impostazioniIa();
  const daProvare = nuova || chiave;
  if (!daProvare) { $('#stato-ia').textContent = 'Incolla prima la chiave API.'; $('#chiave-ia').focus(); return; }
  const b = $('#salva-ia'); b.disabled = true;
  $('#stato-ia').textContent = 'Provo la chiave e leggo uno scontrino di prova (costa circa un centesimo)…';
  try {
    const letto = await provaChiave(daProvare);
    if (nuova) await salvaImpostazioniIa({ chiave: nuova });
    await disegnaIa(letto === 12 ? 'Chiave valida: ho letto uno scontrino di prova (12,00 €). Salvata su questo dispositivo.' : 'Chiave valida e salvata, ma lo scontrino di prova non è stato letto bene: controlla i primi scontrini.');
  } catch (e) {
    await disegnaIa(`Chiave non salvata: ${await descriviErrore(e)}.`);
  } finally { b.disabled = false; }
});
$('#rimuovi-ia').addEventListener('click', async () => {
  await salvaImpostazioniIa({ chiave: '' });
  await disegnaIa('Chiave rimossa da questo dispositivo.');
});
$('#modo-ia').addEventListener('change', async e => { await salvaImpostazioniIa({ modo: e.target.value }); disegnaIa(); });

async function aggiornaNotaArchivio() {
  let testo = `${stato.voci.length} scontrini salvati su questo dispositivo.`;
  try {
    const s = await navigator.storage?.estimate?.();
    if (s?.usage) testo += ` Spazio usato: ${(s.usage / 1048576).toFixed(1).replace('.', ',')} MB.`;
  } catch { /* facoltativo */ }
  $('#nota-archivio').textContent = testo + ' I dati restano qui finché non li esporti: esporta regolarmente su OneDrive come copia di sicurezza.';
}

formEsporta.addEventListener('change', disegnaEsporta);
formEsporta.addEventListener('submit', async e => {
  e.preventDefault();
  const sel = selezioneEsporta();
  if (!sel.voci.length) return;
  const b = $('#bottone-esporta');
  b.disabled = true; b.textContent = 'Preparo il file…';
  try {
    const { creaEsportazione, condividiOScarica } = await import('./esporta.js');
    const file = await creaEsportazione(sel.voci, sel);
    const esito = await condividiOScarica(file);
    if (esito === 'condiviso') avvisa(`${file.name} condiviso.`);
    else if (esito === 'scaricato') avvisa(`${file.name} scaricato.`);
  } catch (err) {
    console.error(err);
    avvisa('Esportazione non riuscita: ' + (err.message || 'errore sconosciuto'));
  } finally { disegnaEsporta(); }
});

$('#input-importa').addEventListener('change', async e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (file) importaFile(file);
});

/** Pacchetto «Invia all'ufficio» o Excel esportato da un altro dispositivo. */
async function importaFile(file) {
  try {
    const inv = await moduloInvii();
    const pacchetto = await inv.leggiPacchetto(file);
    if (pacchetto) {
      const esito = await inv.applicaPacchetto(pacchetto);
      avvisa(esito.proprio ? 'Questo invio è partito da questo dispositivo: niente da unire.' : testoArrivi(esito) || 'Niente di nuovo in questo invio.');
      await ricaricaVoci();
      return;
    }
    const { leggiImportazione } = await import('./esporta.js');
    const righe = await leggiImportazione(file);
    let nuovi = 0, aggiornati = 0;
    for (const { voce, file: f } of righe) {
      const esistente = stato.voci.find(v => v.id === voce.id);
      if (esistente) { Object.assign(esistente, voce, { creato: esistente.creato, testoOcr: esistente.testoOcr, haOriginale: f ? voce.haOriginale : esistente.haOriginale }); await salvaVoce(esistente); aggiornati++; }
      else { stato.voci.push(voce); await salvaVoce(voce); nuovi++; }
      if (f) await salvaFile({ id: voce.id, ...f });
    }
    avvisa(`Uniti: ${nuovi} nuovi, ${aggiornati} aggiornati.`);
    disegnaCartello(); disegnaEsporta();
  } catch (err) {
    console.error(err);
    avvisa(err.message || 'File non riconosciuto.');
  }
}

$('#scelta-profilo').addEventListener('change', e => { impostaProfilo(e.target.value); avvisa(`Questo dispositivo è di: ${e.target.value}.`); disegnaInvii(); });

/* ---------------- Invio all'ufficio e ricezione dal telefono ---------------- */

const moduloInvii = () => import('./invii.js');
const fmtQuando = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const plurale = (n, uno, molti) => `${n} ${n === 1 ? uno : molti}`;

function testoArrivi({ nuovi, aggiornati, eliminati, profilo, profili }) {
  const parti = [];
  if (nuovi) parti.push(plurale(nuovi, 'nuovo', 'nuovi'));
  if (aggiornati) parti.push(plurale(aggiornati, 'aggiornato', 'aggiornati'));
  if (eliminati) parti.push(plurale(eliminati, 'cancellato', 'cancellati'));
  if (!parti.length) return '';
  const da = (profili || [profilo]).filter(Boolean).join(' e ');
  return `Scontrini arrivati${da ? ' da ' + da : ''}: ${parti.join(', ')}.`;
}

/** Ricarica l'archivio e ridisegna la vista aperta senza spostare la pagina. */
async function ricaricaVoci() {
  stato.voci = await tutteLeVoci();
  disegnaCartello();
  if (!$('#vista-elenco').hidden) disegnaElenco();
  if (!$('#vista-esporta').hidden) disegnaEsporta();
}

async function disegnaInvii() {
  const inv = await moduloInvii();
  const conInvio = stato.profilo !== 'Amministrativa';
  $('#sezione-invio').hidden = !conInvio;
  if (conInvio) {
    const { voci, eliminati } = await inv.daInviare();
    const n = voci.length, e = eliminati.length, ultimo = inv.ultimoInvio();
    const quando = ultimo ? ` Ultimo invio: ${fmtQuando.format(ultimo)}.` : '';
    const cosa = [n && plurale(n, 'scontrino nuovo o modificato', 'scontrini nuovi o modificati'), e && plurale(e, 'cancellazione', 'cancellazioni')].filter(Boolean).join(' e ');
    $('#stato-invio').textContent = cosa ? `Da inviare: ${cosa}.${quando}` : `Niente di nuovo da inviare.${quando}`;
    const b = $('#bottone-invia');
    if (!b.dataset.occupato) { b.disabled = !cosa; b.innerHTML = `${icona('invia')}Invia all'ufficio`; }
    $('#reinvia-tutto').hidden = !ultimo;
  }
  const conRicezione = inv.cartellaSupportata();
  $('#sezione-ricevi').hidden = !conRicezione;
  if (!conRicezione) return;
  const cartella = await inv.cartellaCollegata();
  const bc = $('#bottone-cartella'), bk = $('#bottone-controlla');
  if (!cartella) {
    $('#stato-ricevi').textContent = 'Scegli la cartella di OneDrive, sincronizzata su questo PC, in cui il telefono salva gli invii (per esempio Nota spese › Invii). L\'app la controlla da sola quando la apri e ogni pochi minuti.';
    bc.innerHTML = `${icona('cartella')}Scegli la cartella`;
    bk.hidden = true;
    return;
  }
  const permesso = await inv.permessoCartella(cartella);
  const ultimo = await leggiImpostazione('ultimoControllo');
  $('#stato-ricevi').textContent = `Cartella collegata: «${cartella.name}».` + (permesso === 'granted'
    ? (ultimo ? ` Ultimo controllo: ${fmtQuando.format(ultimo)}.` : '')
    : ' Il browser chiede di nuovo il permesso di leggerla: tocca «Controlla ora».');
  bc.innerHTML = `${icona('cartella')}Cambia cartella`;
  bk.hidden = false;
  bk.innerHTML = `${icona('importa')}Controlla ora`;
}

function barraInvii(testo) {
  const barra = $('#barra-invii');
  barra.hidden = !testo;
  if (testo) $('#barra-invii-testo').textContent = testo;
}

let controlloInCorso = false;
/** Importa i pacchetti nuovi dalla cartella collegata. Senza permesso mostra la barra sopra l'elenco. */
async function controllaInvii({ chiedi = false, silenzioso = true } = {}) {
  if (controlloInCorso) return;
  const inv = await moduloInvii();
  if (!inv.cartellaSupportata()) return;
  const cartella = await inv.cartellaCollegata();
  if (!cartella) return;
  controlloInCorso = true;
  try {
    const permesso = await inv.permessoCartella(cartella, chiedi);
    if (permesso !== 'granted') {
      barraInvii('Per ricevere gli scontrini dal telefono il browser chiede di nuovo il permesso di leggere la cartella degli invii.');
      if (!silenzioso) avvisa('Permesso non concesso: la cartella degli invii non è stata letta.');
      return;
    }
    barraInvii('');
    const esito = await inv.controllaCartella(cartella);
    const testo = testoArrivi(esito);
    if (testo) { await ricaricaVoci(); avvisa(testo); }
    else if (esito.errori.length && !silenzioso) avvisa('Un invio non si è potuto leggere (forse OneDrive lo sta ancora scaricando): riprovo al prossimo controllo.');
    else if (!silenzioso) avvisa('Nessun invio nuovo.');
  } catch (err) {
    console.error(err);
    if (!silenzioso) avvisa('Non riesco a leggere la cartella degli invii: ' + (err.message || 'errore sconosciuto'));
  } finally {
    controlloInCorso = false;
    if (!$('#vista-esporta').hidden) disegnaInvii();
  }
}

document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') controllaInvii(); });
setInterval(() => { if (document.visibilityState === 'visible') controllaInvii(); }, 3 * 60 * 1000);
$('#barra-invii-bottone').addEventListener('click', () => controllaInvii({ chiedi: true, silenzioso: false }));
$('#bottone-controlla').addEventListener('click', () => controllaInvii({ chiedi: true, silenzioso: false }));

$('#bottone-cartella').addEventListener('click', async () => {
  const inv = await moduloInvii();
  try { await inv.scegliCartella(); }
  catch (err) { if (err.name !== 'AbortError') avvisa('Cartella non collegata: ' + (err.message || 'errore sconosciuto')); return; }
  await disegnaInvii();
  controllaInvii({ silenzioso: false });
});

$('#bottone-invia').addEventListener('click', async () => {
  const b = $('#bottone-invia');
  b.disabled = true; b.dataset.occupato = '1'; b.textContent = 'Preparo il pacchetto…';
  try {
    const inv = await moduloInvii();
    const pacchetto = await inv.creaPacchetto(stato.profilo);
    if (!pacchetto) { avvisa('Niente di nuovo da inviare.'); return; }
    const esito = await inv.condividiOScarica(pacchetto.file);
    const cosa = plurale(pacchetto.quanti, 'scontrino', 'scontrini') + (pacchetto.eliminati ? ` e ${plurale(pacchetto.eliminati, 'cancellazione', 'cancellazioni')}` : '');
    if (esito === 'annullato') { avvisa('Invio annullato: gli scontrini restano da inviare.'); return; }
    inv.segnaInviato(pacchetto.momento);
    avvisa(esito === 'condiviso' ? `Inviati ${cosa}.` : `Pacchetto scaricato (${cosa}): salvalo nella cartella degli invii su OneDrive.`);
  } catch (err) {
    console.error(err);
    avvisa('Invio non riuscito: ' + (err.message || 'errore sconosciuto'));
  } finally {
    delete b.dataset.occupato;
    disegnaInvii();
  }
});

$('#reinvia-tutto').addEventListener('click', async () => {
  (await moduloInvii()).reinviaTutto();
  await disegnaInvii();
  avvisa('Al prossimo invio partono tutti gli scontrini di questo dispositivo.');
});


/* ---------------- Avviso rapido ---------------- */

let timerAvviso;
function avvisa(testo) {
  const a = $('#avviso-rapido');
  a.textContent = testo;
  a.hidden = false;
  a.style.animation = 'none'; void a.offsetWidth; a.style.animation = '';
  clearTimeout(timerAvviso);
  timerAvviso = setTimeout(() => { a.hidden = true; }, 3200);
}

avvia();
