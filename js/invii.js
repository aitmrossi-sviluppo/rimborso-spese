// Invio all'ufficio: il telefono prepara un pacchetto ZIP con gli scontrini nuovi o modificati
// (e le cancellazioni) dall'ultimo invio; l'utente lo salva su OneDrive con Condividi.
// Il PC tiene collegata la cartella OneDrive sincronizzata e importa da solo i pacchetti nuovi.
// Nessun server e nessuna registrazione: OneDrive fa solo da cassetta della posta.

import { zipSync, unzipSync } from '../vendor/fflate.js';
import {
  tutteLeVoci, leggiVoce, salvaVoce, eliminaVoce, salvaFile, leggiFile,
  tuttiGliEliminati, leggiEliminato, segnaEliminato, momentoModifica,
  leggiImpostazione, salvaImpostazione
} from './db.js';

const FORMATO = 'scontrini-invio';
const NOME_PACCHETTO = /^Scontrini_invio_.*\.zip$/i;

/** Condivide il file (es. verso OneDrive su Android); se non si può, lo scarica. */
export async function condividiOScarica(file) {
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: file.name });
      return 'condiviso';
    } catch (e) {
      if (e.name === 'AbortError') return 'annullato';
    }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url; a.download = file.name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return 'scaricato';
}

export function idDispositivo() {
  let id = localStorage.getItem('dispositivo');
  if (!id) { id = crypto.randomUUID(); localStorage.setItem('dispositivo', id); }
  return id;
}

export const ultimoInvio = () => Number(localStorage.getItem('ultimoInvio') || 0);

/** Cosa partirebbe con il prossimo invio. Le voci ancora in lettura aspettano il giro dopo. */
export async function daInviare() {
  const dopo = ultimoInvio();
  const voci = (await tutteLeVoci()).filter(v => !v.inLettura && momentoModifica(v) > dopo);
  const eliminati = (await tuttiGliEliminati()).filter(e => e.quando > dopo);
  return { voci, eliminati };
}

const due = n => String(n).padStart(2, '0');
function marcaTempo(d) {
  return `${d.getFullYear()}-${due(d.getMonth() + 1)}-${due(d.getDate())}_${due(d.getHours())}${due(d.getMinutes())}${due(d.getSeconds())}`;
}

/** @returns {Promise<{file: File, quanti: number, eliminati: number, momento: number} | null>} */
export async function creaPacchetto(profilo) {
  const momento = Date.now();
  const { voci, eliminati } = await daInviare();
  if (!voci.length && !eliminati.length) return null;
  const contenuto = {};
  const file = {};
  for (const v of voci) {
    const f = await leggiFile(v.id);
    if (!f) continue;
    const voceFile = {};
    if (f.immagine) { const p = `file/${v.id}.jpg`; contenuto[p] = [new Uint8Array(await f.immagine.arrayBuffer()), { level: 0 }]; voceFile.immagine = p; }
    if (f.originale) { const p = `file/${v.id}.pdf`; contenuto[p] = [new Uint8Array(await f.originale.arrayBuffer()), { level: 0 }]; voceFile.originale = p; }
    if (f.nomeOriginale) voceFile.nomeOriginale = f.nomeOriginale;
    file[v.id] = voceFile;
  }
  const manifesto = { formato: FORMATO, versione: 1, dispositivo: idDispositivo(), profilo: profilo || '', creato: momento, voci, eliminati, file };
  contenuto['invio.json'] = new TextEncoder().encode(JSON.stringify(manifesto));
  const zip = zipSync(contenuto);
  const chi = (profilo || 'dispositivo').toLowerCase();
  return {
    file: new File([zip], `Scontrini_invio_${chi}_${marcaTempo(new Date(momento))}.zip`, { type: 'application/zip' }),
    quanti: voci.length, eliminati: eliminati.length, momento
  };
}

export function segnaInviato(momento) {
  localStorage.setItem('ultimoInvio', String(momento));
}

export function reinviaTutto() {
  localStorage.setItem('ultimoInvio', '0');
}

/** Se il file è un pacchetto di invio ne restituisce contenuto e manifesto, altrimenti null. */
export async function leggiPacchetto(file) {
  const byte = new Uint8Array(await file.arrayBuffer());
  if (!(byte[0] === 0x50 && byte[1] === 0x4b)) return null;
  let tutto;
  try { tutto = unzipSync(byte, { filter: f => f.name === 'invio.json' || f.name.startsWith('file/') }); } catch { return null; }
  if (!tutto['invio.json']) return null;
  const manifesto = JSON.parse(new TextDecoder().decode(tutto['invio.json']));
  if (manifesto.formato !== FORMATO) return null;
  return { manifesto, tutto };
}

/**
 * Applica un pacchetto all'archivio locale. Vince la versione modificata per ultima;
 * una cancellazione vince sulle versioni precedenti a essa.
 * @returns {Promise<{nuovi:number, aggiornati:number, eliminati:number, profilo:string, proprio:boolean}>}
 */
export async function applicaPacchetto({ manifesto, tutto }) {
  const esito = { nuovi: 0, aggiornati: 0, eliminati: 0, profilo: manifesto.profilo || '', proprio: manifesto.dispositivo === idDispositivo() };
  if (esito.proprio) return esito;
  for (const voce of manifesto.voci || []) {
    const quando = momentoModifica(voce);
    const tomba = await leggiEliminato(voce.id);
    if (tomba && tomba.quando >= quando) continue;
    const locale = await leggiVoce(voce.id);
    if (locale && momentoModifica(locale) >= quando) continue;
    const rif = manifesto.file?.[voce.id];
    if (rif) {
      const f = { id: voce.id };
      if (rif.immagine && tutto[rif.immagine]) f.immagine = new Blob([tutto[rif.immagine]], { type: 'image/jpeg' });
      if (rif.originale && tutto[rif.originale]) f.originale = new Blob([tutto[rif.originale]], { type: 'application/pdf' });
      if (rif.nomeOriginale) f.nomeOriginale = rif.nomeOriginale;
      if (f.immagine || f.originale) await salvaFile(f);
    }
    voce.inLettura = false;
    await salvaVoce(voce, { timbro: false });
    if (locale) esito.aggiornati++; else esito.nuovi++;
  }
  for (const e of manifesto.eliminati || []) {
    const locale = await leggiVoce(e.id);
    if (locale && momentoModifica(locale) <= e.quando) { await eliminaVoce(e.id, e.quando); esito.eliminati++; }
    else if (!locale) await segnaEliminato(e.id, e.quando);
  }
  return esito;
}

/* ---------------- Cartella OneDrive sul PC ---------------- */

export const cartellaSupportata = () => typeof window.showDirectoryPicker === 'function';

export async function cartellaCollegata() {
  return (await leggiImpostazione('cartellaInvii')) || null;
}

export async function scegliCartella() {
  const cartella = await window.showDirectoryPicker({ id: 'invii-scontrini', mode: 'read' });
  await salvaImpostazione('cartellaInvii', cartella);
  return cartella;
}

export async function scollegaCartella() {
  await salvaImpostazione('cartellaInvii', null);
}

/** 'granted' | 'prompt' | 'denied'. Con chiedi=true serve un gesto dell'utente (un clic). */
export async function permessoCartella(cartella, chiedi = false) {
  const opz = { mode: 'read' };
  let p = await cartella.queryPermission(opz);
  if (p !== 'granted' && chiedi) p = await cartella.requestPermission(opz);
  return p;
}

/**
 * Importa i pacchetti nuovi presenti nella cartella. Ricorda quelli già letti (nome, dimensione, data).
 * @returns {Promise<{pacchetti:number, nuovi:number, aggiornati:number, eliminati:number, profili:string[], errori:string[]}>}
 */
export async function controllaCartella(cartella) {
  const letti = new Set((await leggiImpostazione('pacchettiImportati')) || []);
  const totale = { pacchetti: 0, nuovi: 0, aggiornati: 0, eliminati: 0, profili: [], errori: [] };
  const daLeggere = [];
  for await (const voce of cartella.values()) {
    if (voce.kind !== 'file' || !NOME_PACCHETTO.test(voce.name)) continue;
    const file = await voce.getFile();
    const chiave = `${file.name}|${file.size}|${file.lastModified}`;
    if (!letti.has(chiave)) daLeggere.push({ file, chiave });
  }
  // In ordine di nome, cioè di data di creazione: le modifiche si applicano nell'ordine in cui sono nate.
  daLeggere.sort((a, b) => a.file.name.localeCompare(b.file.name));
  for (const { file, chiave } of daLeggere) {
    try {
      const pacchetto = await leggiPacchetto(file);
      if (pacchetto) {
        const e = await applicaPacchetto(pacchetto);
        if (!e.proprio) {
          totale.pacchetti++; totale.nuovi += e.nuovi; totale.aggiornati += e.aggiornati; totale.eliminati += e.eliminati;
          if (e.profilo && !totale.profili.includes(e.profilo)) totale.profili.push(e.profilo);
        }
      }
      letti.add(chiave);
    } catch (err) {
      // OneDrive può non aver ancora finito di scaricare il file: si riprova al prossimo controllo.
      totale.errori.push(`${file.name}: ${err.message || err}`);
    }
  }
  await salvaImpostazione('pacchettiImportati', [...letti]);
  await salvaImpostazione('ultimoControllo', Date.now());
  return totale;
}
