// 天地图预留接入位。默认关闭，不会产生任何网络请求。
// 启用时把 enabled 改为 true，并填入在天地图控制台申请的浏览器端 token。
export const TIANDITU_CONFIG = Object.freeze({
  enabled: false,
  token: 'REPLACE_WITH_TIANDITU_TOKEN',
  service: 'vector',
});

const TIANDITU_SERVICES = Object.freeze({
  vector: ['vec_w', 'cva_w'],
  imagery: ['img_w', 'cia_w'],
  terrain: ['ter_w', 'cta_w'],
});
const TIANDITU_SUBDOMAINS = ['0', '1', '2', '3', '4', '5', '6', '7'];

export function buildTiandituTileUrls(serviceKey, token) {
  const services = TIANDITU_SERVICES[serviceKey];
  if (!services) throw new Error(`未知天地图服务类型：${serviceKey}`);
  if (!token || token === 'REPLACE_WITH_TIANDITU_TOKEN') throw new Error('天地图已启用，但 token 仍是占位值；请填写有效的浏览器端 token。');
  return services.map((code) => ({
    code,
    urls: TIANDITU_SUBDOMAINS.map((subdomain) => `https://t${subdomain}.tianditu.gov.cn/${code}/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=${code}&STYLE=default&TILEMATRIXSET=w&FORMAT=tiles&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}&tk=${encodeURIComponent(token)}`),
  }));
}

export function loadTiandituBasemap(map, options = {}) {
  const { beforeId = null, ...overrides } = options, config = { ...TIANDITU_CONFIG, ...overrides };
  if (!config.enabled) return { enabled: false, reason: 'disabled-by-default' };
  for (const { code, urls } of buildTiandituTileUrls(config.service, config.token)) {
    const sourceId = `tianditu-${code}`, layerId = `tianditu-${code}-layer`;
    if (!map.getSource(sourceId)) map.addSource(sourceId, {
      type: 'raster', tiles: urls, tileSize: 256, maxzoom: 18,
      attribution: '© 天地图 · 审图号与使用条款以天地图官方底图为准',
    });
    if (!map.getLayer(layerId)) map.addLayer({ id: layerId, type: 'raster', source: sourceId, paint: { 'raster-opacity': 1 } }, beforeId || undefined);
  }
  return { enabled: true, service: config.service, layerIds: TIANDITU_SERVICES[config.service].map((code) => `tianditu-${code}-layer`) };
}
