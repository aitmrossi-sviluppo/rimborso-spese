// Cambio di riferimento BCE franco svizzero / euro.
// Regola (art. 9 c. 2 TUIR): cambio del giorno della spesa o, se manca (festivi, weekend,
// non ancora pubblicato), del giorno precedente più vicino. La BCE quota quanti CHF vale 1 €.

const SERIE = 'https://data-api.ecb.europa.eu/service/data/EXR/D.CHF.EUR.SP00.A';
const CHIAVE = 'cambiBce';

function memoria() {
  try { return JSON.parse(localStorage.getItem(CHIAVE) || '{}'); } catch { return {}; }
}

function isoMeno(iso, giorni) {
  const d = new Date(iso + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() - giorni);
  return d.toISOString().slice(0, 10);
}

/**
 * @param {string} dataIso data della spesa (AAAA-MM-GG)
 * @returns {Promise<{tasso:number, data:string, fonte:string}>} tasso = CHF per 1 €; data = giorno del cambio usato
 */
export async function cambioBce(dataIso) {
  const cache = memoria();
  if (cache[dataIso]) return cache[dataIso];
  const url = `${SERIE}?startPeriod=${isoMeno(dataIso, 12)}&endPeriod=${dataIso}&format=csvdata`;
  const r = await fetch(url, { headers: { Accept: 'text/csv' } });
  if (!r.ok) throw new Error(r.status === 404 ? 'Nessun cambio BCE per questa data.' : 'Servizio BCE non raggiungibile.');
  const righe = (await r.text()).trim().split(/\r?\n/);
  const intest = righe[0].split(',');
  const iData = intest.indexOf('TIME_PERIOD'), iValore = intest.indexOf('OBS_VALUE');
  const osservazioni = righe.slice(1)
    .map(l => l.split(','))
    .map(c => ({ data: c[iData], tasso: Number(c[iValore]) }))
    .filter(o => o.data <= dataIso && Number.isFinite(o.tasso) && o.tasso > 0)
    .sort((a, b) => a.data.localeCompare(b.data));
  const ultimo = osservazioni[osservazioni.length - 1];
  if (!ultimo) throw new Error('Nessun cambio BCE nei giorni precedenti.');
  const risultato = { tasso: ultimo.tasso, data: ultimo.data, fonte: 'BCE' };
  // Il cambio di oggi può non essere ancora pubblicato: non lo memorizziamo finché non è definitivo.
  if (ultimo.data === dataIso || dataIso < new Date().toISOString().slice(0, 10)) {
    cache[dataIso] = risultato;
    localStorage.setItem(CHIAVE, JSON.stringify(cache));
  }
  return risultato;
}

/** Importo in euro dai franchi, arrotondato al centesimo. */
export const daFranchi = (chf, tasso) => Math.round((chf / tasso) * 100) / 100;
