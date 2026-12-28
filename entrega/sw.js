// Entrega InFoccus — transforma o ZIP que a página monta num download normal do navegador,
// gravado direto no disco (sem passar pela memória). Não guarda nada e não mexe em outras páginas.
const pedidos = new Map();

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (ev) => ev.waitUntil(self.clients.claim()));

self.addEventListener('message', (ev) => {
  const m = ev.data || {};
  if (m.tipo !== 'novo' || !ev.ports[0]) return; // 'vivo' só mantém o serviço acordado
  pedidos.set(m.id, { nome: String(m.nome), porta: ev.ports[0] });
  ev.ports[0].postMessage({ tipo: 'pronto' });
});

self.addEventListener('fetch', (ev) => {
  const m = new URL(ev.request.url).pathname.match(/\/__baixar\/([a-z0-9]+)$/);
  if (!m) return;
  const p = pedidos.get(m[1]);
  pedidos.delete(m[1]);
  if (!p) { ev.respondWith(new Response('Download expirado.', { status: 404 })); return; }
  let chegou = null;
  p.porta.onmessage = (e) => { if (chegou) chegou(e.data); };
  const corpo = new ReadableStream({
    pull(c) {
      return new Promise((ok) => {
        chegou = (d) => {
          chegou = null;
          if (d.tipo === 'dados') c.enqueue(new Uint8Array(d.dados));
          else if (d.tipo === 'fim') c.close();
          else c.error(new Error('interrompido'));
          ok();
        };
        p.porta.postMessage({ tipo: 'puxa' });
      });
    },
    cancel() { p.porta.postMessage({ tipo: 'cancelou' }); },
  }, { highWaterMark: 0 });
  // sem Content-Length: se uma foto não vier, o ZIP fecha certo, só menor
  ev.respondWith(new Response(corpo, {
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(p.nome).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16)),
      'Cache-Control': 'no-store',
    },
  }));
});
