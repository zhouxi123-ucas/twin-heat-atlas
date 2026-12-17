const CACHE = 'shuang-sheng-rechang-v3';
const MAX_RUNTIME_ENTRIES = 360;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(['./', './index.html', './manifest.webmanifest', './icon.svg'])));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.endsWith('/sw.js')) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const store = async (response) => {
      if (!response.ok || response.type !== 'basic') return;
      await cache.put(request, response.clone());
      const keys = await cache.keys();
      for (let i = 0; i < keys.length - MAX_RUNTIME_ENTRIES; i++) await cache.delete(keys[i]);
    };
    // 栅格瓦片按“气体/年份”分成 220 组不可变年度资源，访问后缓存优先，回放已看年份无需等待网络。
    if (/\/data\/rasters\/(?:ghg|co2|ch4|n2o)\/\d{4}\/1\/[01]\/[01]\.png$/.test(url.pathname)) {
      const cached = await cache.match(request);
      if (cached) return cached;
      const response = await fetch(request);
      event.waitUntil(store(response.clone()).catch(() => null));
      return response;
    }
    // 页面导航与其他未加哈希的数据文件优先联网，避免部署后继续显示旧版几何或元数据；离线时再回退缓存。
    if (request.mode === 'navigate' || /\/data(?:\/|$)/.test(url.pathname)) {
      try {
        const response = await fetch(request);
        event.waitUntil(store(response).catch(() => null));
        return response;
      } catch (error) {
        const cached = await cache.match(request);
        if (cached) return cached;
        throw error;
      }
    }
    const cached = await cache.match(request);
    const network = fetch(request).then(async (response) => { await store(response); return response; });
    if (cached) { event.waitUntil(network.catch(() => null)); return cached; }
    return network;
  })());
});
