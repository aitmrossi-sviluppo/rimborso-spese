// Pittogrammi disegnati nello stile dei cartelli: tratto 2, angoli arrotondati, griglia 24.

const P = {
  // categorie
  pernottamento: '<path d="M3 18V6"/><path d="M3 14h18v4"/><path d="M21 14v-2a3 3 0 0 0-3-3h-7v5"/><circle cx="7" cy="10.5" r="1.8"/>',
  cibo: '<path d="M7 3v8"/><path d="M4.5 3v5a2.5 2.5 0 0 0 5 0V3"/><path d="M7 11v10"/><path d="M17 21V3c-2.2 1.2-3.5 3.8-3.5 7.5V13H17"/>',
  abbigliamento: '<path d="M8.5 3.5 4 6l1.5 4.5L7.5 10V20.5h9V10l2 .5L20 6l-4.5-2.5a3.5 3.5 0 0 1-7 0Z"/>',
  parcheggi: '<rect x="3.5" y="3.5" width="17" height="17" rx="3"/><path d="M9.5 17V7h3.25a3 3 0 0 1 0 6H9.5"/>',
  trasporti: '<rect x="5" y="3" width="14" height="14" rx="2.5"/><path d="M5 11h14"/><path d="M8 20.5v-3.5M16 20.5v-3.5"/><circle cx="8.5" cy="14" r=".6"/><circle cx="15.5" cy="14" r=".6"/><path d="M9 6h6"/>',
  fiere: '<path d="M3 9.5 12 4l9 5.5"/><path d="M5 9.5v10.5M19 9.5v10.5"/><path d="M3 20h18"/><path d="M9 20v-5h6v5"/>',
  rappresentanza: '<path d="M6 3h5l-.4 5a2.1 2.1 0 0 1-4.2 0Z"/><path d="M8.5 10.2V19M6 19h5"/><path d="M13 3h5l-.4 5a2.1 2.1 0 0 1-4.2 0Z"/><path d="M15.5 10.2V19M13 19h5"/>',
  varie: '<rect x="3.5" y="3.5" width="17" height="17" rx="3"/><circle cx="8" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="16" cy="12" r="1"/>',
  // interfaccia
  fotocamera: '<path d="M4 8.5A1.5 1.5 0 0 1 5.5 7h2.2l1.6-2.5h5.4L16.3 7h2.2A1.5 1.5 0 0 1 20 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5Z"/><circle cx="12" cy="12.5" r="3.5"/>',
  penna: '<path d="M4 20h4L19.5 8.5a2.1 2.1 0 0 0-4-4L4 16Z"/><path d="m13.5 6.5 4 4"/>',
  carica: '<path d="M12 15V4"/><path d="m7.5 8.5 4.5-4.5 4.5 4.5"/><path d="M4 15v3.5A1.5 1.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5V15"/>',
  esporta: '<path d="M14 4h6v6"/><path d="M20 4 11 13"/><path d="M18 14v4.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H10"/>',
  elenco: '<path d="M8 6h12M8 12h12M8 18h12"/><circle cx="4" cy="6" r=".8"/><circle cx="4" cy="12" r=".8"/><circle cx="4" cy="18" r=".8"/>',
  cestino: '<path d="M4 7h16"/><path d="M9.5 7V4.5h5V7"/><path d="M6 7l1 13h10l1-13"/><path d="M10 11v5M14 11v5"/>',
  indietro: '<path d="M19 12H5"/><path d="m11 6-6 6 6 6"/>',
  sinistra: '<path d="m14.5 6-6 6 6 6"/>',
  destra: '<path d="m9.5 6 6 6-6 6"/>',
  spunta: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  chiudi: '<path d="M6 6l12 12M18 6 6 18"/>',
  pdf: '<path d="M14 3H7a1.5 1.5 0 0 0-1.5 1.5v15A1.5 1.5 0 0 0 7 21h10a1.5 1.5 0 0 0 1.5-1.5V7.5Z"/><path d="M14 3v4.5h4.5"/><path d="M9 13h6M9 16.5h4"/>',
  persona: '<circle cx="12" cy="8" r="3.5"/><path d="M5 20a7 7 0 0 1 14 0"/>',
  importa: '<path d="M12 4v11"/><path d="m7.5 10.5 4.5 4.5 4.5-4.5"/><path d="M4 15v3.5A1.5 1.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5V15"/>',
  invia: '<path d="M20.5 3.5 3.5 10.5l7 3 3 7Z"/><path d="m10.5 13.5 10-10"/>',
  cartella: '<path d="M3.5 7A1.5 1.5 0 0 1 5 5.5h4.2l2 2.5H19A1.5 1.5 0 0 1 20.5 9.5V18a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 18Z"/>',
  cerca: '<circle cx="10.5" cy="10.5" r="6"/><path d="m15 15 5 5"/>',
  attenzione: '<path class="riempi" d="M10.3 4.2a2 2 0 0 1 3.4 0l7.6 13.3a2 2 0 0 1-1.7 3H4.4a2 2 0 0 1-1.7-3Z"/><path d="M12 9.5v4.5"/><circle cx="12" cy="17" r=".5"/>'
};

export function icona(nome, classe = '') {
  return `<svg class="ico ${classe}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[nome] || ''}</svg>`;
}
