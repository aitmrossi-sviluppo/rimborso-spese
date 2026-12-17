// Archivio locale su IndexedDB: le voci e i file (foto, PDF) in due store separati,
// così l'elenco si carica senza leggere le immagini. «eliminati» ricorda le cancellazioni
// (per inviarle all'altra postazione), «impostazioni» la cartella degli invii e cosa è già stato importato.

const NOME = 'scontrini';
const VERSIONE = 2;
let dbPromise;

function apri() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(NOME, VERSIONE);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('voci')) {
          const s = db.createObjectStore('voci', { keyPath: 'id' });
          s.createIndex('data', 'data');
        }
        if (!db.objectStoreNames.contains('file')) db.createObjectStore('file', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('eliminati')) db.createObjectStore('eliminati', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('impostazioni')) db.createObjectStore('impostazioni');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

function esegui(store, modo, fn) {
  return apri().then(db => new Promise((resolve, reject) => {
    const tx = db.transaction(store, modo);
    fn(tx.objectStore(store));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  }));
}

const req2p = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export async function tutteLeVoci() {
  const db = await apri();
  return req2p(db.transaction('voci').objectStore('voci').getAll());
}

export async function leggiVoce(id) {
  const db = await apri();
  return req2p(db.transaction('voci').objectStore('voci').get(id));
}

/** Momento dell'ultima modifica: decide quale versione vince quando le due postazioni si scambiano i dati. */
export const momentoModifica = v => v?.modificato || v?.creato || 0;

/** Salva la voce e ne aggiorna il momento di modifica; con { timbro: false } lo lascia com'è (voci arrivate da un'altra postazione). */
export function salvaVoce(voce, { timbro = true } = {}) {
  if (timbro) voce.modificato = Math.max(Date.now(), momentoModifica(voce) + 1);
  return esegui('voci', 'readwrite', s => { s.put(voce); });
}

export function eliminaVoce(id, quando = Date.now()) {
  return apri().then(db => new Promise((resolve, reject) => {
    const tx = db.transaction(['voci', 'file', 'eliminati'], 'readwrite');
    tx.objectStore('voci').delete(id);
    tx.objectStore('file').delete(id);
    tx.objectStore('eliminati').put({ id, quando });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  }));
}

/** file: { id, immagine: Blob (jpeg per anteprima), originale?: Blob (es. PDF), nomeOriginale?: string } */
export function salvaFile(file) {
  return esegui('file', 'readwrite', s => { s.put(file); });
}

export async function leggiFile(id) {
  const db = await apri();
  return req2p(db.transaction('file').objectStore('file').get(id));
}

export async function tuttiGliEliminati() {
  const db = await apri();
  return req2p(db.transaction('eliminati').objectStore('eliminati').getAll());
}

export async function leggiEliminato(id) {
  const db = await apri();
  return req2p(db.transaction('eliminati').objectStore('eliminati').get(id));
}

export function segnaEliminato(id, quando) {
  return esegui('eliminati', 'readwrite', s => { s.put({ id, quando }); });
}

export async function leggiImpostazione(chiave) {
  const db = await apri();
  return req2p(db.transaction('impostazioni').objectStore('impostazioni').get(chiave));
}

export function salvaImpostazione(chiave, valore) {
  return esegui('impostazioni', 'readwrite', s => { s.put(valore, chiave); });
}

export async function chiediPersistenza() {
  try { if (navigator.storage?.persist) return await navigator.storage.persist(); } catch { /* facoltativo */ }
  return false;
}
