import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';

/**
 * Gera o service worker (sw.js) no build, com a lista exata dos arquivos publicados.
 * - Arquivos com hash no nome (assets/) e ícones: do cache primeiro (nunca mudam).
 * - Página (index.html) e manifesto: da rede quando houver conexão (para as atualizações
 *   chegarem), do cache quando estiver offline.
 * O nome do cache muda a cada build; a versão antiga é apagada quando a nova assume.
 */
function offlineServiceWorker(): Plugin {
  return {
    name: 'canyon-strike-sw',
    apply: 'build',
    generateBundle(_, bundle) {
      const built = Object.keys(bundle).filter((f) => !f.endsWith('.map') && !f.endsWith('.woff'));
      const fromPublic = readdirSync('public').filter((f) => !f.startsWith('.'));
      const files = ['./', ...[...built, ...fromPublic].filter((f) => f !== 'index.html').map((f) => `./${f}`)];
      const version = createHash('sha256').update(files.join('\n')).digest('hex').slice(0, 12);
      const source = `// Gerado no build (vite.config.ts). Não editar.
const CACHE = 'canyon-strike-${version}';
const FILES = ${JSON.stringify(files, null, 2)};
const FRESH = new Set(['./', './index.html', './manifest.webmanifest']);

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('canyon-strike-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  const rel = './' + url.pathname.slice(new URL(self.registration.scope).pathname.length);
  if (req.mode === 'navigate' || FRESH.has(rel)) {
    // Rede primeiro (atualizações), cache se estiver offline.
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req.mode === 'navigate' ? './' : req, copy));
          }
          return res;
        })
        .catch(() => caches.match(req.mode === 'navigate' ? './' : req, { ignoreSearch: true, ignoreVary: true })),
    );
    return;
  }
  event.respondWith(caches.match(req, { ignoreSearch: true, ignoreVary: true }).then((hit) => hit || fetch(req)));
});
`;
      this.emitFile({ type: 'asset', fileName: 'sw.js', source });
    },
  };
}

// Caminhos relativos: o mesmo build funciona no GitHub Pages (em /canyon-strike/) e localmente.
const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };

export default defineConfig({
  base: './',
  // Versão do jogo (package.json), mostrada no menu.
  define: { __APP_VERSION__: JSON.stringify(version) },
  plugins: [offlineServiceWorker()],
});
