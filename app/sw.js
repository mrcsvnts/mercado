// Service worker do Mercado: guarda o app no aparelho para abrir sem internet.
// A publicação (.github/workflows/pages.yml) troca o marcador abaixo pelo identificador do commit:
// o nome do cache muda a cada publicação e os celulares oferecem "Atualização pronta — Recarregar".
// Publicando à mão, troque o marcador por um texto novo a cada vez.
const VERSAO = 'mercado-__VERSAO__';

// Arquivos sem os quais o app não abre.
const ESSENCIAIS = [
  './',
  'index.html',
  'config.js',
  'css/base.css',
  'css/m3-cores.css',
  'css/m3.css',
  'css/ios.css',
  'js/main.js',
  'js/pele.js',
  'js/icones.js',
  'js/util.js',
  'js/api.js',
  'js/ops.js',
  'js/inicio.js',
  'js/store.js',
  'js/ui-lista.js',
  'js/ui-item.js',
  'js/ui-config.js',
  'js/ui-entrada.js',
  'js/ui-convite.js',
  'js/ui-cupom.js',
  'js/ui-hist.js',
  'js/ui-resumo.js',
  'js/sugestao.js',
  'js/ui-sug.js',
  'manifest.webmanifest',
];
// Bons de ter; se algum faltar, a instalação segue.
const EXTRAS = [
  'vendor/jsQR.js',
  'vendor/qrcode.js',
  'icons/favicon.png',
  'icons/apple-touch-icon.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
];

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const cache = await caches.open(VERSAO);
    await cache.addAll(ESSENCIAIS.map(u => new Request(u, { cache: 'reload' })));
    await Promise.allSettled(EXTRAS.map(u => cache.add(new Request(u, { cache: 'reload' }))));
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    const nomes = await caches.keys();
    await Promise.all(nomes.filter(n => n.startsWith('mercado-') && n !== VERSAO).map(n => caches.delete(n)));
    await self.clients.claim();
  })());
});

// O app pede para a versão nova assumir quando a pessoa toca em "Recarregar".
self.addEventListener('message', e => { if (e.data === 'pular') self.skipWaiting(); });

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;                         // POST (a API) nunca passa por aqui
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;          // outras origens: direto na rede
  if (!url.pathname.startsWith(new URL('./', self.location).pathname)) return;
  if (/\/api(\/|$)/.test(url.pathname)) return;             // API do servidor local de desenvolvimento

  // Entrega o que está guardado e atualiza por trás (stale-while-revalidate).
  e.respondWith((async () => {
    const cache = await caches.open(VERSAO);
    const navegacao = req.mode === 'navigate';
    const guardado = await cache.match(navegacao ? 'index.html' : req, { ignoreSearch: navegacao });
    const rede = fetch(navegacao ? 'index.html' : req).then(resp => {
      if (resp && resp.ok && resp.type === 'basic') cache.put(navegacao ? 'index.html' : req, resp.clone()).catch(() => {});
      return resp;
    });
    if (guardado) { e.waitUntil(rede.catch(() => {})); return guardado; }
    try { return await rede; }
    catch (_) {
      const reserva = navegacao ? await cache.match('index.html') : null;
      return reserva || new Response('Sem internet e este arquivo ainda não foi guardado.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    }
  })());
});
