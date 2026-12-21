const CACHE_NAME = 'docpilot-shell-v2';
const SHARE_CACHE = 'docpilot-share-v1';

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(['./', './manifest.webmanifest', './icon.svg']))
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      // Purge any stale unencrypted shared medical files and old app caches
      await caches.delete(SHARE_CACHE);
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((k) => k !== CACHE_NAME && k !== SHARE_CACHE)
          .map((k) => caches.delete(k))
      );
      await self.clients.claim();
    })()
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  // Intercept Android Web Share Target POST requests
  if (event.request.method === 'POST' && url.searchParams.has('share-target')) {
    event.respondWith(
      (async () => {
        try {
          const formData = await event.request.formData();
          const files = formData.getAll('media');
          const title = formData.get('title') || '';
          const text = formData.get('text') || '';
          const shareCache = await caches.open(SHARE_CACHE);

          const manifest = {
            title: String(title),
            text: String(text),
            files: [],
          };

          for (let i = 0; i < files.length; i++) {
            const file = files[i];
            if (file && typeof file.arrayBuffer === 'function') {
              const key = `./__shared_file_${Date.now()}_${i}`;
              const buf = await file.arrayBuffer();
              await shareCache.put(
                key,
                new Response(buf, {
                  headers: {
                    'Content-Type': file.type || 'application/octet-stream',
                    'X-File-Name': encodeURIComponent(file.name || `shared_${i}`),
                  },
                })
              );
              manifest.files.push({ key, name: file.name || `shared_${i}`, type: file.type || 'application/octet-stream' });
            }
          }

          await shareCache.put(
            './__shared_manifest',
            new Response(JSON.stringify(manifest), {
              headers: { 'Content-Type': 'application/json' },
            })
          );
        } catch (err) {
          console.error('Share target cache error:', err);
        }
        return Response.redirect('./?incoming-share=1', 303);
      })()
    );
    return;
  }
});
