/* Treino do Henrique: service worker
   Troque a versão abaixo sempre que publicar mudanças, para o celular pegar a versão nova. */
const CACHE_NAME = 'treino-henrique-v3-1-2026-12-08';
const CORE_ASSETS = ['./', './index.html', './manifest.json', './icon-192.png', './icon-512.png', './icon-512-maskable.png'];
const FONT_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com'];

self.addEventListener('install', function (event) {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      return Promise.all(CORE_ASSETS.map(function (url) {
        return cache.add(new Request(url, { cache: 'reload' })).catch(function () { /* segue mesmo se um arquivo falhar */ });
      }));
    })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== CACHE_NAME; }).map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

function ehPagina(req, url) {
  return req.mode === 'navigate' || (url.origin === self.location.origin && /\/(index\.html)?$/.test(url.pathname));
}

self.addEventListener('fetch', function (event) {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  /* Página: busca na rede primeiro (pega atualizações), cai no cache se estiver offline */
  if (ehPagina(req, url)) {
    event.respondWith(
      fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' }).then(function (res) {
        if (res && res.ok) {
          const copia = res.clone();
          caches.open(CACHE_NAME).then(function (c) { c.put('./index.html', copia); });
        }
        return res;
      }).catch(function () {
        return caches.match('./index.html').then(function (r) { return r || caches.match('./'); });
      })
    );
    return;
  }

  /* Fontes do Google: cache primeiro, para funcionar offline */
  if (FONT_HOSTS.indexOf(url.hostname) !== -1) {
    event.respondWith(
      caches.match(req).then(function (cached) {
        if (cached) return cached;
        return fetch(req).then(function (res) {
          if (res && (res.ok || res.type === 'opaque')) {
            const copia = res.clone();
            caches.open(CACHE_NAME).then(function (c) { c.put(req, copia); });
          }
          return res;
        });
      })
    );
    return;
  }

  /* Demais arquivos do app (ícones, manifest): cache e atualiza em segundo plano */
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.match(req).then(function (cached) {
        const rede = fetch(req).then(function (res) {
          if (res && res.ok) {
            const copia = res.clone();
            caches.open(CACHE_NAME).then(function (c) { c.put(req, copia); });
          }
          return res;
        }).catch(function () { return cached; });
        return cached || rede;
      })
    );
  }
});

/* ==========================================================================
   Cronômetro de descanso fora do app
   O app avisa aqui quando o descanso começa. Enquanto você estiver em outro app
   ou com a tela apagada, aparece uma notificação com o tempo que falta e a hora
   em que termina. No fim, vem outra notificação com som e vibração.
   ========================================================================== */
const TAG_CONTAGEM = 'descanso-contagem';
const TAG_FIM = 'descanso-fim';
let timer = null;   /* { fim, total, rotulo, gen } */
let geracao = 0;

const espera = ms => new Promise(r => setTimeout(r, ms));
const dois = n => String(n).padStart(2, '0');
const mmss = s => Math.floor(s / 60) + ':' + dois(s % 60);
const hora = ms => { const d = new Date(ms); return dois(d.getHours()) + ':' + dois(d.getMinutes()) + ':' + dois(d.getSeconds()); };

async function appNaTela() {
  const cs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  return cs.some(c => c.visibilityState === 'visible');
}
async function fecharNotif(tag) {
  try { const ns = await self.registration.getNotifications({ tag: tag }); ns.forEach(n => n.close()); } catch (e) {}
}
function mostrarContagem(t) {
  const s = Math.max(0, Math.ceil((t.fim - Date.now()) / 1000));
  return self.registration.showNotification('Descanso: ' + mmss(s), {
    body: t.rotulo + '\nTermina às ' + hora(t.fim),
    tag: TAG_CONTAGEM, renotify: false, silent: true,
    icon: 'icon-192.png', data: { abrir: true }
  }).catch(function () {});
}
function alertarFim(rotulo) {
  return self.registration.showNotification('Acabou o descanso', {
    body: 'Próxima série' + (rotulo ? ': ' + rotulo : '') + '!',
    tag: TAG_FIM, renotify: true, silent: false, requireInteraction: false,
    vibrate: [350, 120, 350, 120, 350],
    icon: 'icon-192.png', data: { abrir: true }
  }).catch(function () {});
}

async function acompanhar(meu) {
  let mostrando = false, ultima = 0;
  while (timer && timer.gen === meu) {
    const falta = timer.fim - Date.now();
    if (falta <= 0) break;
    if (await appNaTela()) {
      if (mostrando) { await fecharNotif(TAG_CONTAGEM); mostrando = false; }
    } else if (!mostrando || Date.now() - ultima >= 5000) {
      await mostrarContagem(timer); mostrando = true; ultima = Date.now();
    }
    await espera(Math.min(1000, Math.max(50, falta)));
  }
  if (!timer || timer.gen !== meu) return;
  const rotulo = timer.rotulo;
  timer = null;
  await fecharNotif(TAG_CONTAGEM);
  /* com o app na tela, quem apita é o próprio app */
  if (!(await appNaTela())) await alertarFim(rotulo);
}

self.addEventListener('message', function (event) {
  const m = event.data || {};
  if (m.t === 'timer' && m.fim) {
    geracao++;
    timer = { fim: m.fim, total: m.total, rotulo: m.rotulo || '', gen: geracao };
    event.waitUntil(fecharNotif(TAG_FIM).then(() => acompanhar(geracao)));
  } else if (m.t === 'parar') {
    geracao++; timer = null;
    event.waitUntil(fecharNotif(TAG_CONTAGEM));
  } else if (m.t === 'visivel') {
    event.waitUntil(Promise.all([fecharNotif(TAG_CONTAGEM), fecharNotif(TAG_FIM)]));
  } else if (m.t === 'alertar') {
    event.waitUntil(alertarFim(m.rotulo));
  } else if (m.t === 'teste') {
    event.waitUntil(self.registration.showNotification('Teste do cronômetro', {
      body: 'É assim que o descanso aparece quando você está fora do app.',
      tag: TAG_FIM, renotify: true, vibrate: [200, 100, 200], icon: 'icon-192.png', data: { abrir: true }
    }).catch(function () {}));
  }
});

/* Tocar na notificação abre o app */
self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (cs) {
    for (const c of cs) { if ('focus' in c) return c.focus(); }
    return self.clients.openWindow('./');
  }));
});
