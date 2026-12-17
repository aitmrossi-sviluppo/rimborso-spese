// Funzionamento offline: l'app e le librerie restano in cache dopo il primo uso.
const VERSIONE = 'scontrini-v8';
const GUSCIO = [
  './', 'index.html', 'styles.css', 'manifest.webmanifest',
  'js/main.js', 'js/parse.js', 'js/db.js', 'js/ocr.js', 'js/icone.js', 'js/esporta.js', 'js/cambi.js', 'js/invii.js', 'js/ia.js',
  'fonts/barlow-400-latin-ext.woff2', 'fonts/barlow-400-latin.woff2', 'fonts/barlow-500-latin-ext.woff2', 'fonts/barlow-500-latin.woff2', 'fonts/barlow-600-latin-ext.woff2', 'fonts/barlow-600-latin.woff2', 'fonts/barlow-700-latin-ext.woff2', 'fonts/barlow-700-latin.woff2', 'fonts/barlow-condensed-600-latin-ext.woff2', 'fonts/barlow-condensed-600-latin.woff2', 'fonts/barlow-condensed-700-latin-ext.woff2', 'fonts/barlow-condensed-700-latin.woff2',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png',
  'vendor/xlsx.mjs', 'vendor/fflate.js',
  'vendor/tesseract/tesseract.min.js', 'vendor/tesseract/worker.min.js', 'vendor/tesseract/lang/ita.traineddata.gz',
  'vendor/pdfjs/pdf.min.mjs', 'vendor/pdfjs/pdf.worker.min.mjs'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSIONE).then(c => c.addAll(GUSCIO)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(chiavi => Promise.all(chiavi.filter(k => k !== VERSIONE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  const percorso = new URL(req.url).pathname;
  const salva = r => { if (r.ok) { const copia = r.clone(); caches.open(VERSIONE).then(c => c.put(req.mode === 'navigate' ? 'index.html' : req, copia)); } return r; };
  // Librerie, caratteri e icone non cambiano: prima la cache.
  if (/\/(vendor|fonts|icons)\//.test(percorso)) {
    e.respondWith(caches.match(req, { ignoreSearch: true }).then(hit => hit || fetch(req).then(salva)));
    return;
  }
  // Pagina, stile e codice dell'app: prima la rete (così gli aggiornamenti arrivano subito), poi la cache.
  e.respondWith(fetch(req).then(salva).catch(() =>
    caches.match(req.mode === 'navigate' ? 'index.html' : req, { ignoreSearch: true })));
});
