import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { loadTiandituBasemap } from './tianditu.js';

const $ = (id) => document.getElementById(id);
const assetUrl = (relative) => new URL(relative.replace(/^\/+/, ''), document.baseURI).href;
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const nf = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 });
const fmt = (value, digits = 2) => Number.isFinite(value) ? Number(value).toLocaleString('zh-CN', { maximumFractionDigits: digits, minimumFractionDigits: 0 }) : '—';
const fmtSig = (value) => !Number.isFinite(value) ? '—' : Math.abs(value) >= 1000 ? nf.format(Math.round(value)) : fmt(value, Math.abs(value) < 0.01 ? 4 : 2);
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let jsonWorker = null, jsonWorkerRequestId = 0;
const jsonWorkerPending = new Map();
function fetchJsonInWorker(relative) {
  if (typeof Worker === 'undefined') return fetchChecked(relative, 'json');
  try {
    if (!jsonWorker) {
      jsonWorker = new Worker(new URL('./json-worker.js', import.meta.url), { type: 'module' });
      jsonWorker.onmessage = (event) => {
        const pending = jsonWorkerPending.get(event.data.id); if (!pending) return;
        jsonWorkerPending.delete(event.data.id);
        if (event.data.ok) pending.resolve(event.data.value);
        else pending.reject(new Error(`${pending.relative}：Worker JSON 解析失败（${event.data.error}）。请重新生成或检查该派生文件。`));
      };
      jsonWorker.onerror = (event) => {
        const error = new Error(`${relative}：JSON Worker 运行异常（${event.message || '未知错误'}）。请刷新后重试。`);
        for (const pending of jsonWorkerPending.values()) pending.reject(error);
        jsonWorkerPending.clear(); jsonWorker.terminate(); jsonWorker = null;
      };
    }
    const id = ++jsonWorkerRequestId;
    return new Promise((resolve, reject) => {
      jsonWorkerPending.set(id, { resolve, reject, relative });
      jsonWorker.postMessage({ id, url: assetUrl(relative) });
    });
  } catch { return fetchChecked(relative, 'json'); }
}
function preferredPixelRatio(width = window.innerWidth, height = window.innerHeight) {
  const pixels = width * height, cap = pixels >= 6_000_000 ? 1 : pixels >= 3_000_000 ? 1.25 : 2;
  return Math.min(window.devicePixelRatio || 1, cap);
}

async function fetchChecked(relative, kind = 'json') {
  const full = assetUrl(relative);
  let response;
  try { response = await fetch(full); } catch (error) { throw new Error(`${relative}：网络请求失败（${error.message}）。请确认本地预览仍在运行，然后刷新。`); }
  if (!response.ok) throw new Error(`${relative}：HTTP ${response.status}。请运行对应的 npm run prepare:* 恢复派生文件后重新构建。`);
  try { return kind === 'json' ? await response.json() : kind === 'text' ? await response.text() : await response.arrayBuffer(); }
  catch (error) { throw new Error(`${relative}：响应不是有效的 ${kind}（${error.message}）。请重新生成该派生文件。`); }
}

const COUNTRY_COLORS = ['#ffffd4', '#fee391', '#fec44f', '#fe9929', '#ec7014', '#cc4c02', '#993404'];
const COUNTRY_LEVELS = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];
const NO_DATA_COLOR = '#aeb8b8';
const GAS_LABELS = { ghg: '全部温室气体', co2: '化石燃料二氧化碳', ch4: '甲烷', n2o: '氧化亚氮', fgas: '含氟气体（二氧化碳当量）', co2bio: '生物源二氧化碳' };
const INDUSTRY_ZH = {
  '1.A.1.a':'主要活动：电力和热力生产','1.A.1.bc':'石油炼制：固体燃料制造及其他能源工业','1.A.2':'制造业和建筑业','1.A.3.a':'民用航空','1.A.3.b_noRES':'道路运输（不含再悬浮）','1.A.3.c':'铁路运输','1.A.3.d':'水路运输','1.A.3.e':'其他运输','1.A.4':'居民和其他部门','1.B.1':'固体燃料','1.B.2':'石油和天然气','2.A.1':'水泥生产','2.A.2':'石灰生产','2.A.3':'玻璃生产','2.A.4':'碳酸盐的其他工艺用途','2.B':'化学工业','2.C':'金属工业','2.D':'燃料和溶剂的非能源产品使用','2.E':'电子工业','2.F':'消耗臭氧层物质替代品的产品使用','2.G':'其他产品制造和使用','3.A.1':'肠道发酵','3.A.2':'粪便管理','3.C.1':'生物质燃烧排放','3.C.2':'施用石灰','3.C.3':'施用尿素','3.C.4':'管理土壤的直接氧化亚氮排放','3.C.5':'管理土壤的间接氧化亚氮排放','3.C.6':'粪便管理的间接氧化亚氮排放','3.C.7':'水稻种植','4.A':'固体废物处置','4.B':'固体废物的生物处理','4.C':'废物焚烧与露天焚烧','4.D':'废水处理和排放','4.E':'其他','5.A':'氮氧化物和氨的大气沉降引起的间接氧化亚氮排放','5.B':'化石燃料火灾'
};
const EXCLUDED_INDUSTRY_CODES = new Set(['1.A.5']);
const visibleIndustries = () => meta.industries.filter((item) => !EXCLUDED_INDUSTRY_CODES.has(item.code));
const industryZh = (code) => INDUSTRY_ZH[code] || '未翻译行业';
const HEAT_FALLBACK_LABELS = { amod2:'全天候地表温度 MOD11A2（AMod2）',smod2:'无缝晴空地表温度 MOD11A2（SMod2）',mod1:'晴空地表温度 MOD11A1（Mod1）',mod2:'晴空地表温度 MOD11A2（Mod2）',smyd1:'无缝晴空地表温度 MYD11A1（SMyd1）',myd1:'晴空地表温度 MYD11A1（Myd1）',myd2:'晴空地表温度 MYD11A2（Myd2）',sat:'地表气温冠层热岛强度（SAT）' };
const RASTER_GASES = ['ghg', 'co2', 'ch4', 'n2o'];
const HEAT_LAYER_IDS = ['heat-clusters-layer', 'heat-clusters-count-layer', 'heat-cities-layer', 'heat-all-layer'];
const RASTER_DISPLAY_NAME = 'D281 全球温室气体栅格';
const OPENFREEMAP_LIBERTY_STYLE = 'https://tiles.openfreemap.org/styles/liberty';
const BASEMAP_ATTRIBUTION = '地理参照底图：OpenFreeMap Liberty · © OpenMapTiles · © OpenStreetMap contributors；填色、国界与九段线/岛礁：GS(2016)1666号官方 SHP 及其同包附件；专题：EDGAR_2025_GHG · 世界银行 WDI / 联合国 WPP 2024';
const LIBERTY_BOUNDARY_LAYER_IDS = new Set(['boundary_2', 'boundary_3', 'boundary_disputed']);
const LIBERTY_COUNTRY_CONFLICT_LAYERS = new Set([
  'park', 'park_outline', 'landuse_residential', 'landcover_wood', 'landcover_grass', 'landcover_ice',
  'landcover_wetland', 'landuse_pitch', 'landuse_track', 'landuse_cemetery', 'landuse_hospital',
  'landuse_school', 'water', 'landcover_sand', 'aeroway_fill',
]);
const FIGURE_GROUND_PALETTE = Object.freeze({
  background: '#0b1622', water: '#112533', vegetation: '#182a31', land: '#172630', built: '#1d2d38',
  aeroway: '#20313d', road: '#263844', roadCasing: '#192a35', rail: '#2a3944',
  boundary: '#81929d', boundaryMinor: '#536775', label: '#d6e1e7', labelHalo: '#0b1622',
});
const REGIONS = {
  china: { label: '中国', bounds: [[73, 17.5], [136, 54.5]] },
  global: { label: '全球', bounds: null, center: [18, 22], zoom: 1.15 },
  asia: { label: '亚洲', bounds: [[25, -12], [180, 80]] },
  europe: { label: '欧洲', bounds: [[-25, 34], [45, 72]] },
  'north-america': { label: '北美洲', bounds: [[-170, 7], [-50, 75]] },
  'south-america': { label: '南美洲', bounds: [[-82, -56], [-34, 13]] },
  africa: { label: '非洲', bounds: [[-19, -36], [53, 38]] },
  oceania: { label: '大洋洲', bounds: [[110, -50], [180, 10]] },
};
const OFFICIAL_BOUNDARY_APPROVAL = 'GS(2016)1666号';
const HEAT_STOPS = [-4, -2, -1, 0, 1, 2, 4];
const HEAT_COLORS = ['#2166ac', '#67a9cf', '#d1e5f0', '#f7f7f7', '#fddbc7', '#ef8a62', '#b2182b'];
const state = { mode: 'country', emissionView: 'country', gas: 'ghg', industry: 'all', year: 2024, period: 'Day', heatIndicator: 'amod2', heatDirect: false, opacity: 0.9, countryOpacity: 0.72, selectedCode: null, selectedCity: null, countryBreaks: [] };
let meta, countryInfo, population, populationByIso, totals, boundaryStatus, countryPolygons, officialBoundaryMeta, officialSupplements, map;
let countryRanking = [], detailToken = 0;
let countryZhDocument, countryZhByCode = new Map(), countryZhByIso2 = new Map();
let countrySearchRecords = [], citySearchRecords = [];
let countryLocationByCode = new Map();
const industryCache = new Map();
let heat = null, heatSource = null, heatAllSource = null, heatFeatures = [];
let rasterSourceId = null, rasterLayerId = null, rasterToken = 0;
let rasterPendingSourceId = null, rasterPendingLayerId = null;
let rasterProtocol = null, rasterPendingProtocol = null;
let userLocationWatchId = null, userHeadingHandler = null, userPosition = null, userHeading = null, userHeadingFrame = 0;
let playbackTimer = null, toastTimer = null;
let hintNeedsShow = false, hintBound = false, appBootPromise = null;

function showError(error) {
  const message = error?.message || String(error);
  const banner = $('error-banner');
  banner.hidden = false; banner.textContent = `加载失败：${message}`;
  $('mode-status').className = 'status error'; $('mode-status').textContent = message;
  $('map-loading').hidden = true;
}
function clearError() { $('error-banner').hidden = true; }
function setStatus(text, loading = false) { const el = $('mode-status'); el.className = `status${loading ? ' loading' : ''}`; el.textContent = text; }
function setChartCollapsed(collapsed) {
  const panel = $('details'), button = $('chart-collapse');
  panel.classList.toggle('collapsed', collapsed);
  button.setAttribute('aria-expanded', String(!collapsed));
  button.textContent = collapsed ? '▴' : '▾';
  button.title = collapsed ? '展开详情' : '收起详情';
}
function setLegendCollapsed(collapsed) {
  const panel = document.querySelector('.hud-legend'), button = $('legend-toggle');
  panel.classList.toggle('collapsed', collapsed);
  button.setAttribute('aria-expanded', String(!collapsed));
  button.setAttribute('aria-label', collapsed ? '展开动态图例' : '收起动态图例');
  const chevron = button.querySelector('.legend-chevron'); if (chevron) chevron.textContent = collapsed ? '▾' : '▴';
}
function setPanelCollapsed(collapsed) {
  const panel = $('panel'), button = $('panel-toggle');
  panel.classList.toggle('collapsed', collapsed);
  button.setAttribute('aria-expanded', String(!collapsed));
  button.textContent = collapsed ? '控制面板 ▸' : '控制面板 ▾';
}
function setMethodCollapsed(collapsed) {
  const panel = $('method-panel'), button = $('method-toggle');
  panel.classList.toggle('collapsed', collapsed);
  button.setAttribute('aria-expanded', String(!collapsed));
  button.textContent = collapsed ? '地图说明 ▾' : '地图说明 ▴';
}
function mobileAccordion(except) {
  if (window.innerWidth > 768) return;
  if (except !== 'panel') setPanelCollapsed(true);
  if (except !== 'legend') setLegendCollapsed(true);
  if (except !== 'details') setChartCollapsed(true);
  if (except !== 'method') setMethodCollapsed(true);
}
function detailBody(hasSelection) {
  const panel = $('details');
  panel.classList.toggle('has-selection', !!hasSelection);
  if (hasSelection) { mobileAccordion('details'); setChartCollapsed(false); }
  return $('detail-body');
}
function fitHudPanels() {
  const chart = $('details'), controls = $('panel');
  if (!chart || !controls || window.innerWidth <= 768) { if (chart) { chart.style.removeProperty('top'); chart.style.removeProperty('bottom'); chart.style.removeProperty('height'); chart.style.removeProperty('max-height'); } return; }
  const scale = Math.min(1.55, Math.max(1, Math.min(window.innerWidth / 1440, window.innerHeight / 900)));
  const controlsBottom = controls.getBoundingClientRect().bottom;
  const bottomReserve = Math.round(116 * scale), top = Math.min(window.innerHeight - Math.round(230 * scale), Math.max(Math.round(64 * scale), Math.ceil(controlsBottom) + Math.round(10 * scale)));
  const maxHeight = Math.max(Math.round(120 * scale), window.innerHeight - top - bottomReserve);
  chart.style.top = `${top}px`; chart.style.bottom = 'auto'; chart.style.maxHeight = `${maxHeight}px`; chart.style.height = `${Math.min(Math.round(420 * scale), maxHeight)}px`;
}

async function loadCore() {
  setStatus('正在加载国家元数据、人口分母与统计分级几何…', true);
  const [m, c, p, status, polygons, boundaryMeta, supplements, namesZh] = await Promise.all([
    fetchChecked('data/ghg/meta.json'), fetchChecked('data/ghg/countries.json'), fetchChecked('data/ghg/population.json'),
    fetchChecked('data/boundaries/status.json'), fetchJsonInWorker('data/boundaries/official-world.geojson'), fetchChecked('data/boundaries/official-world-meta.json'), fetchJsonInWorker('data/boundaries/official-supplements.geojson'),
    fetchJsonInWorker('data/names/countries-zh.json'),
  ]);
  meta = m; countryInfo = new Map(c.map((x) => [x.id, x])); population = p;
  populationByIso = new Map(p.countries.map((x) => [x.iso3, x])); populationByIso.set('CHN', { ...populationByIso.get('CHN'), name: '中华人民共和国', values: p.values, isAggregate: true });
  if (!Array.isArray(p.aggregateValues?.SDN) || p.aggregateValues.SDN.length !== 55) throw new Error('data/ghg/population.json：缺少苏丹与南苏丹同年合并人口序列，请运行 npm run prepare:population -- --recompute-only。');
  populationByIso.set('SDN', { ...populationByIso.get('SDN'), name: '苏丹', values: p.aggregateValues.SDN, isAggregate: true, components: ['SDN', 'SSD'] });
  boundaryStatus = status; countryPolygons = polygons; officialBoundaryMeta = boundaryMeta; officialSupplements = supplements; countryZhDocument = namesZh;
  if (officialBoundaryMeta.sourceApprovalNumber !== OFFICIAL_BOUNDARY_APPROVAL || officialBoundaryMeta.counts?.output?.openRings !== 0 || officialBoundaryMeta.counts?.output?.shortRings !== 0 || officialBoundaryMeta.counts?.output?.zeroAreaRings !== 0 || officialBoundaryMeta.topology?.selfIntersections !== 0 || officialBoundaryMeta.topology?.missingAdjacentPairs !== 0 || !(officialBoundaryMeta.topology?.reconstructedSharedArcs > 0) || !polygons.features?.some((f) => f.properties.code === 'CHN')) throw new Error('官方世界地图 SHP 派生元数据或几何审计不通过，请重新运行 prepare:official-world-shp。');
  if (officialBoundaryMeta.supplements?.nineDashLines !== 10 || officialBoundaryMeta.supplements?.islandLines !== 455 || officialBoundaryMeta.supplements?.diaoyuFound !== true || officialBoundaryMeta.supplements?.chiweiFound !== true || supplements.features?.length !== 468) throw new Error('official-supplements.geojson：九段线、钓鱼岛、赤尾屿或南海诸岛附件不完整，请重新运行 npm run prepare:official-world-shp。');
  const sudanAggregate = officialBoundaryMeta.aggregateUnits?.find((item) => item.code === 'SDN');
  if (!sudanAggregate || sudanAggregate.components?.join(',') !== 'SDN,SSD' || !polygons.features.some((f) => f.properties.code === 'SDN' && f.properties.components?.includes('SDN') && f.properties.components?.includes('SSD'))) throw new Error('official-world.geojson：苏丹与南苏丹合并报告单元不完整，请重新运行 npm run prepare:official-world-shp。');
  countryZhByCode = new Map(Object.entries(countryZhDocument.countries || {}));
  countryZhByIso2 = new Map([...countryZhByCode.values()].filter((entry) => entry.iso2).map((entry) => [entry.iso2, entry]));
  const missingZh = polygons.features.map((feature) => feature.properties.code).filter((code) => !countryZhByCode.get(code)?.nameZh);
  if (countryZhDocument.counts?.missing !== 0 || missingZh.length || countryZhByCode.size !== polygons.features.length) throw new Error(`data/names/countries-zh.json 未覆盖全部统计面（缺少 ${missingZh.join('、') || countryZhByCode.size}），请运行 npm run prepare:names-zh。`);
  countrySearchRecords = polygons.features.map((feature) => {
    const code = feature.properties.code, entry = countryZhByCode.get(code);
    return { code, nameZh: entry.nameZh, aliases: entry.aliases || [entry.nameZh], normalizedNames: [...new Set((entry.aliases || [entry.nameZh]).map(normalizeSearchText).filter(Boolean))] };
  }).sort((a, b) => a.nameZh.localeCompare(b.nameZh, 'zh-CN'));
  countryLocationByCode = new Map(polygons.features.map((feature) => [feature.properties.code, countryLocationForFeature(feature)]));
  const pairs = await Promise.all(meta.gases.map(async (g) => [g.key, await fetchChecked(`data/ghg/totals/${g.key}.json`)]));
  totals = Object.fromEntries(pairs);
  for (const t of Object.values(totals)) t.lookup = new Map(t.countryIds.map((id, i) => [id, t.values[i]]));
}

function populationValues(code) { return populationByIso.get(code)?.values || null; }
function populationAt(code, year) { const v = populationValues(code); return v ? v[year - 1970] ?? null : null; }
function rawFromTotal(code, gas, year) { return totals[gas]?.lookup.get(code)?.[year - 1970] ?? null; }
function rawFromIndustry(ind, code, industry, year) {
  if (!ind || industry === 'all') return null;
  const pairs = ind.values?.[industry]?.[code]; if (!pairs) return null;
  const yi = year - 1970;
  for (let i = 0; i < pairs.length; i += 2) { if (pairs[i] === yi) return pairs[i + 1]; if (pairs[i] > yi) break; }
  return null;
}
async function getIndustries(gas) {
  if (industryCache.has(gas)) return industryCache.get(gas);
  const promise = fetchChecked(`data/ghg/industries/${gas}.json`).catch((error) => { industryCache.delete(gas); throw error; });
  industryCache.set(gas, promise); return promise;
}
async function rawValue(code, gas, industry, year) {
  if (industry === 'all') return rawFromTotal(code, gas, year);
  const ind = await getIndustries(gas); return rawFromIndustry(ind, code, industry, year);
}
async function normalizedValue(code, gas, industry, year) {
  const raw = await rawValue(code, gas, industry, year), pop = populationAt(code, year);
  return { raw, pop, percap: raw != null && pop > 0 ? raw * 1000 / pop : null };
}
function normalizeSearchText(value) { return String(value ?? '').normalize('NFKC').toLowerCase().replace(/[\s·•・,，.。'’"“”()（）\-—/]/g, ''); }
function countryName(code) { return countryZhByCode.get(code)?.nameZh || code; }
function countryDetailName(code) { return code === 'SDN' ? '苏丹和南苏丹' : countryName(code); }
function ringBounds(ring) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const point of ring) { const x = point[0], y = point[1]; if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
  return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
}
function countryLocationForFeature(feature) {
  const code = feature.properties.code, geometry = feature.geometry;
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.type === 'MultiPolygon' ? geometry.coordinates : [];
  let largest = null, largestArea = -1;
  for (const polygon of polygons) {
    const bounds = ringBounds(polygon[0] || []);
    const area = Math.max(0, bounds.width) * Math.max(0, bounds.height);
    if (area > largestArea) { largest = bounds; largestArea = area; }
  }
  const span = largest ? Math.max(largest.width, largest.height) : 20;
  const zoom = span > 80 ? 1.9 : span > 45 ? 2.3 : span > 20 ? 2.9 : span > 8 ? 3.8 : span > 3 ? 4.8 : 5.6;
  const populationRow = populationByIso.get(code);
  const center = Number.isFinite(populationRow?.longitude) && Number.isFinite(populationRow?.latitude)
    ? [populationRow.longitude, populationRow.latitude]
    : largest && Number.isFinite(largest.minX) ? [(largest.minX + largest.maxX) / 2, (largest.minY + largest.maxY) / 2] : [0, 0];
  return { center, zoom };
}
function searchChineseRecords(records, query, limit = 12) {
  const q = normalizeSearchText(query);
  if (!q) return [];
  const matches = [];
  for (const record of records) {
    let score = Infinity;
    for (const candidate of record.normalizedNames) {
      if (candidate === q) score = Math.min(score, 0);
      else if (candidate.startsWith(q)) score = Math.min(score, 10 + candidate.length - q.length);
      else if (candidate.includes(q)) score = Math.min(score, 30 + candidate.indexOf(q));
    }
    if (Number.isFinite(score)) matches.push({ record, score });
  }
  return matches.sort((a, b) => a.score - b.score || a.record.nameZh.length - b.record.nameZh.length || a.record.nameZh.localeCompare(b.record.nameZh, 'zh-CN')).slice(0, limit).map((item) => item.record);
}
function eventColor(gas) { return { ghg: '#3b6d75', co2: '#996128', ch4: '#7b5b93', n2o: '#b5534d', fgas: '#3c7a58', co2bio: '#677c60' }[gas] || '#3b6d75'; }

function firstLibertyBoundaryLayerId() {
  return map.getStyle().layers.find((layer) => LIBERTY_BOUNDARY_LAYER_IDS.has(layer.id) || layer['source-layer'] === 'boundary')?.id;
}
function officialCountryLabelExpression() {
  const cases = [];
  for (const [iso2, entry] of countryZhByIso2) if (entry?.nameZh && /^[A-Z]{2}$/.test(iso2)) cases.push(iso2, entry.nameZh);
  return ['match', ['get', 'iso_a2'], ...cases, ['coalesce', ['get', 'name:zh-Hans'], ['get', 'name:zh'], '']];
}
function configureLibertyLabels() {
  const hidden = [];
  const countryLayerIds = new Set(['label_country_1', 'label_country_2', 'label_country_3']);
  const countryText = officialCountryLabelExpression();
  for (const layer of map.getStyle().layers) {
    if (LIBERTY_BOUNDARY_LAYER_IDS.has(layer.id) || layer['source-layer'] === 'boundary') {
      map.setLayoutProperty(layer.id, 'visibility', 'none');
      continue;
    }
    if (layer.type !== 'symbol') continue;
    if (countryLayerIds.has(layer.id)) {
      map.setLayoutProperty(layer.id, 'visibility', 'visible');
      map.setLayoutProperty(layer.id, 'text-field', countryText);
      map.setPaintProperty(layer.id, 'text-color', FIGURE_GROUND_PALETTE.label);
      map.setPaintProperty(layer.id, 'text-halo-color', FIGURE_GROUND_PALETTE.labelHalo);
      map.setPaintProperty(layer.id, 'text-halo-width', 1.4);
      map.setPaintProperty(layer.id, 'text-opacity', 0.88);
      const excludeChinaComponents = ['!', ['in', ['get', 'iso_a2'], ['literal', ['TW', 'HK', 'MO']]]];
      map.setFilter(layer.id, layer.filter ? ['all', layer.filter, excludeChinaComponents] : excludeChinaComponents);
      // 全球低缩放只请求主要国名所需字形；放大后逐级显示其余国家，避免首屏加载全部中文国名的字形区间。
      if (layer.id === 'label_country_2') map.setLayerZoomRange(layer.id, Math.max(2.2, layer.minzoom || 0), layer.maxzoom ?? 24);
      if (layer.id === 'label_country_3') map.setLayerZoomRange(layer.id, Math.max(4.2, layer.minzoom || 0), layer.maxzoom ?? 24);
    } else {
      map.setLayoutProperty(layer.id, 'visibility', 'none');
      hidden.push(layer.id);
    }
  }
  return hidden;
}
function configureLibertyFigureGround() {
  // 图底分离：Liberty 只保留低饱和深蓝灰地形、道路与水系，把高对比色完全留给专题面、栅格与城市点。
  for (const layer of map.getStyle().layers) {
    if (layer.type === 'background') {
      map.setPaintProperty(layer.id, 'background-color', FIGURE_GROUND_PALETTE.background);
      continue;
    }
    if (layer.source !== 'openmaptiles') continue;
    if (layer.type === 'fill') {
      let color = FIGURE_GROUND_PALETTE.land;
      if (layer['source-layer'] === 'water' || layer.id === 'water') color = FIGURE_GROUND_PALETTE.water;
      else if (layer.id === 'park' || /wood|grass|wetland/.test(layer.id)) color = FIGURE_GROUND_PALETTE.vegetation;
      else if (layer.id === 'building' || /landuse_/.test(layer.id)) color = FIGURE_GROUND_PALETTE.built;
      else if (layer.id === 'aeroway_fill') color = FIGURE_GROUND_PALETTE.aeroway;
      map.setPaintProperty(layer.id, 'fill-color', color);
      map.setPaintProperty(layer.id, 'fill-opacity', layer.paint?.['fill-pattern'] ? 0.12 : layer.id === 'water' ? 0.96 : 0.56);
      continue;
    }
    if (layer.type === 'fill-extrusion') {
      map.setPaintProperty(layer.id, 'fill-extrusion-color', FIGURE_GROUND_PALETTE.built);
      map.setPaintProperty(layer.id, 'fill-extrusion-opacity', 0.34);
      continue;
    }
    if (layer.type === 'line') {
      if (LIBERTY_BOUNDARY_LAYER_IDS.has(layer.id)) {
        map.setPaintProperty(layer.id, 'line-color', layer.id === 'boundary_3' ? FIGURE_GROUND_PALETTE.boundaryMinor : FIGURE_GROUND_PALETTE.boundary);
        map.setPaintProperty(layer.id, 'line-opacity', layer.id === 'boundary_3' ? 0.7 : 0.82);
        continue;
      }
      const sourceLayer = layer['source-layer'];
      const casing = /casing|outline/.test(layer.id);
      const color = sourceLayer === 'waterway' ? '#1b3747'
        : /rail/.test(layer.id) ? FIGURE_GROUND_PALETTE.rail
        : sourceLayer === 'aeroway' ? FIGURE_GROUND_PALETTE.aeroway
        : casing ? FIGURE_GROUND_PALETTE.roadCasing : FIGURE_GROUND_PALETTE.road;
      map.setPaintProperty(layer.id, 'line-color', color);
      map.setPaintProperty(layer.id, 'line-opacity', casing || /rail/.test(layer.id) ? 0.58 : 0.72);
    }
  }
}
function removeLibertyNaturalEarth() {
  if (map.getLayer('natural_earth')) map.removeLayer('natural_earth');
  if (map.getSource('ne2_shaded')) map.removeSource('ne2_shaded');
}

function initMap() {
  map = new maplibregl.Map({
    container: 'map',
    style: OPENFREEMAP_LIBERTY_STYLE,
    center: [18, 22], zoom: 1.05, minZoom: 0.55, maxZoom: 7.5,
    attributionControl: false, projection: { type: 'globe' }, antialias: true, fadeDuration: 0,
    renderWorldCopies: false, pixelRatio: preferredPixelRatio(), cooperativeGestures: true,
  });
  map.addControl(new maplibregl.NavigationControl({ visualizePitch: true, showCompass: true }), 'bottom-left');
  map.addControl(new maplibregl.ScaleControl({ maxWidth: 120, unit: 'metric' }), 'bottom-left');
  map.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: BASEMAP_ATTRIBUTION }), 'bottom-right');
  map.on('style.load', () => {
    map.setProjection({ type: 'globe' });
    removeLibertyNaturalEarth();
    configureLibertyFigureGround();
    configureLibertyLabels();
    const beforeId = firstLibertyBoundaryLayerId();
    let tiandituSlot;
    try { tiandituSlot = loadTiandituBasemap(map, { beforeId }); } catch (error) { showError(error); tiandituSlot = { enabled: false, error: error.message }; }
    map.addSource('country-fill', { type: 'geojson', data: countryPolygons, promoteId: 'code' });
    // 国家填色与可见轮廓共用同一份官方派生面，避免放大后出现两套边界错位。
    map.addLayer({
      id: 'country-fill', type: 'fill', source: 'country-fill', paint: {
        'fill-color': ['match', ['get', 'class'], 0, COUNTRY_COLORS[0], 1, COUNTRY_COLORS[1], 2, COUNTRY_COLORS[2], 3, COUNTRY_COLORS[3], 4, COUNTRY_COLORS[4], 5, COUNTRY_COLORS[5], 6, COUNTRY_COLORS[6], NO_DATA_COLOR],
        'fill-opacity': ['case', ['==', ['get', 'class'], -1], Math.min(0.55, state.countryOpacity * 0.7), state.countryOpacity],
      },
    }, beforeId);
    // 方案 A：填色与可见国界共用同一个官方派生面，不再使用 Liberty 的第二套陆地/海岸轮廓。
    map.addLayer({
      id: 'official-country-outline', type: 'line', source: 'country-fill',
      paint: {
        'line-color': '#dce8ed',
        'line-opacity': 0.9,
        'line-width': ['interpolate', ['linear'], ['zoom'], 0.55, 0.45, 4, 0.8, 7.5, 1.25],
      },
    }, beforeId);
    map.addSource('official-supplements', { type: 'geojson', data: officialSupplements });
    map.addLayer({
      id: 'official-nine-dash-line', type: 'line', source: 'official-supplements',
      filter: ['==', ['get', 'kind'], 'nine-dash-line'],
      paint: {
        'line-color': '#e4eff4', 'line-opacity': 0.95,
        'line-width': ['interpolate', ['linear'], ['zoom'], 0.55, 1, 4, 1.4, 7.5, 2],
      },
    });
    map.addLayer({
      id: 'official-island-shoreline', type: 'line', source: 'official-supplements',
      filter: ['==', ['get', 'kind'], 'island-shore'],
      paint: {
        'line-color': '#c9d8df', 'line-opacity': 0.95,
        'line-width': ['interpolate', ['linear'], ['zoom'], 0.55, 0.8, 4, 1.1, 7.5, 1.55],
      },
    });
    map.addLayer({
      id: 'official-island-labels', type: 'symbol', source: 'official-supplements',
      filter: ['==', ['get', 'kind'], 'official-island-label'],
      layout: {
        'text-field': ['get', 'label'], 'text-font': ['Noto Sans Regular'],
        'text-size': ['interpolate', ['linear'], ['zoom'], 0.55, 10, 4, 12, 7.5, 15],
        'text-allow-overlap': true, 'text-ignore-placement': true,
        'text-offset': ['match', ['get', 'label'], '钓鱼岛', ['literal', [-2.1, -0.9]], '赤尾屿', ['literal', [2.1, 0.9]], ['literal', [0, -1.1]]],
      },
      paint: { 'text-color': '#ffe0a3', 'text-halo-color': '#0b1622', 'text-halo-width': 1.8 },
    });
    bindMapInteractions();
    $('map-loading').hidden = true;
    window.__map = map;
    window.__tiandituSlot = tiandituSlot;
    // style.load 可能晚于首次 setMode；图层创建后补一次当前模式的数据绑定。
    if (state.mode === 'country') refreshCountry();
    else if (state.mode === 'heat' && heat) updateHeat();
    else if (state.mode === 'raster') updateRaster();
  });
  map.on('error', (event) => {
    const message = event?.error?.message || 'MapLibre 渲染/瓦片错误';
    if (/tiles\.openfreemap\.org/.test(message) || event?.sourceId === 'openmaptiles') {
      showError(new Error('OpenFreeMap Liberty 底图资源加载失败。请检查网络后刷新页面；本地专题数值与统计分级面文件本身未被修改。'));
      return;
    }
    if (!/Failed to load image|AJAXError|tile/i.test(message)) console.warn('MapLibre:', message);
    if (state.mode === 'raster') showError(new Error(`当前栅格瓦片加载失败：${message}。请检查对应 gas/year 的 4 张 PNG 是否存在。`));
  });
}

function naturalBreaks(values, classCount = 7) {
  const data = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b), n = data.length, k = Math.min(classCount, n);
  if (!n) return [];
  if (k === 1) return [data[n - 1]];
  const lower = Array.from({ length: k + 1 }, () => new Float64Array(n + 1));
  const variance = Array.from({ length: k + 1 }, () => new Float64Array(n + 1));
  const prefix = new Float64Array(n + 1), prefixSq = new Float64Array(n + 1);
  for (let i = 1; i <= n; i++) { prefix[i] = prefix[i - 1] + data[i - 1]; prefixSq[i] = prefixSq[i - 1] + data[i - 1] * data[i - 1]; }
  const sse = (start, end) => { const w = end - start + 1, sum = prefix[end] - prefix[start - 1]; return prefixSq[end] - prefixSq[start - 1] - (sum * sum) / w; };
  for (let i = 1; i <= k; i++) { lower[i][1] = 1; variance[i][1] = 0; }
  for (let l = 2; l <= n; l++) variance[1][l] = sse(1, l);
  for (let classNo = 2; classNo <= k; classNo++) {
    for (let l = 2; l <= n; l++) {
      let currentMin = Infinity;
      for (let m = classNo; m <= l; m++) { const current = variance[classNo - 1][m - 1] + sse(m, l); if (current < currentMin) { lower[classNo][l] = m; variance[classNo][l] = current; currentMin = current; } }
    }
  }
  const breaks = Array(k); let count = k, end = n;
  while (count > 0) { const start = lower[count][end]; breaks[count - 1] = data[Math.max(0, end - 1)]; end = start - 1; count--; }
  return breaks;
}
function countryClassFor(value, breaks) {
  if (!Number.isFinite(value)) return -1;
  let i = 0; while (i < breaks.length && value > breaks[i]) i++;
  return Math.min(COUNTRY_COLORS.length - 1, i);
}
function countryLevelLabel(index) {
  return COUNTRY_LEVELS[index] || '—';
}
function updateCountryChoropleth(ranking) {
  state.countryBreaks = naturalBreaks(ranking.map((r) => r.percap), 7);
  const classByCode = new Map();
  for (const row of ranking) { row.class = countryClassFor(row.percap, state.countryBreaks); classByCode.set(row.code, row.class); }
  const source = map.getSource('country-fill');
  if (source) source.setData({ type: 'FeatureCollection', features: countryPolygons.features.map((f) => ({ ...f, properties: { ...f.properties, class: classByCode.has(f.properties.code) ? classByCode.get(f.properties.code) : -1 } })) });
  for (const feature of countryPolygons.features) map.setFeatureState({ source: 'country-fill', id: feature.properties.code }, { selected: feature.properties.code === state.selectedCode });
  return state.countryBreaks;
}
function buildRankingSync() {
  const source = totals[state.gas]; if (!source) return [];
  return source.countryIds.map((code) => {
    const raw = rawFromTotal(code, state.gas, state.year), pop = populationAt(code, state.year);
    return { code, raw, pop, percap: raw != null && pop > 0 ? raw * 1000 / pop : null };
  }).sort((a, b) => (b.percap ?? -Infinity) - (a.percap ?? -Infinity));
}
function buildRankingFromIndustry(ind) {
  if (!ind) return buildRankingSync();
  const rows = [];
  for (const code of totals[state.gas].countryIds) {
    const raw = rawFromIndustry(ind, code, state.industry, state.year);
    const pop = populationAt(code, state.year);
    rows.push({ code, raw, pop, percap: pop > 0 ? raw * 1000 / pop : null });
  }
  return rows.sort((a, b) => (b.percap ?? -Infinity) - (a.percap ?? -Infinity));
}
async function refreshCountry() {
  if (state.mode !== 'country') return;
  setStatus('正在按自然断点法计算七级人均排放分类…', true);
  try {
    const ind = state.industry === 'all' ? null : await getIndustries(state.gas);
    countryRanking = state.industry === 'all' ? buildRankingSync() : buildRankingFromIndustry(ind);
    updateCountryChoropleth(countryRanking);
    $('legend').innerHTML = countryLegend();
    const valid = countryRanking.filter((r) => r.percap != null);
    setStatus(`${GAS_LABELS[state.gas]} · ${state.year} · ${state.industry === 'all' ? '全部行业' : industryZh(state.industry)} · ${valid.length} 个国家/地区 · 自然断点七级`);
    if (state.selectedCode) await renderCountryDetails(state.selectedCode);
    else renderCountryIntro();
  } catch (error) { showError(error); }
}

function renderCountryIntro() {
  const body = detailBody(false);
  const valid = countryRanking.filter((r) => r.percap != null).length;
  body.innerHTML = `<h2>温室气体分级专题 · ${state.year}</h2>
    <p class="muted">地图显示中文国名。可输入中文国家名称搜索定位，也可点击地图上的国家分级区域；国家名称、原始排放总量、人均指标、排名、历史趋势和构成将在此处显示。</p>
    <p class="empty-state">尚未选择国家 · 当前 ${valid} 个国家/地区具有可计算的人均排放记录。</p>`;
}
function selectCountry(code, fly = true) {
  if (!code) return; state.selectedCode = code;
  for (const feature of countryPolygons.features) map.setFeatureState({ source: 'country-fill', id: feature.properties.code }, { selected: feature.properties.code === code });
  const location = countryLocationByCode.get(code);
  if (fly && location) map.flyTo({ center: location.center, zoom: location.zoom, speed: 1.25, essential: true });
  renderCountryDetails(code);
}

let searchControllers = {};
function setupSearchBox({ kind, getRecords, display, onSelect }) {
  const input = $(`${kind}-search-input`), results = $(`${kind}-search-results`), clear = $(`${kind}-search-clear`);
  let matches = [], activeIndex = -1;
  const setExpanded = (open) => { input.setAttribute('aria-expanded', String(open)); results.hidden = !open; };
  const close = () => { matches = []; activeIndex = -1; results.innerHTML = ''; setExpanded(false); };
  const paint = () => {
    if (!results.hidden) results.querySelectorAll('.search-result').forEach((button, index) => button.classList.toggle('active', index === activeIndex));
  };
  const choose = (index) => {
    const record = matches[index];
    if (!record) return;
    input.value = display(record);
    close();
    onSelect(record);
  };
  const update = () => {
    const query = input.value.trim();
    if (!query) { close(); return; }
    matches = searchChineseRecords(getRecords(), query);
    activeIndex = matches.length ? 0 : -1;
    results.innerHTML = matches.length
      ? matches.map((record, index) => `<button type="button" class="search-result${index === 0 ? ' active' : ''}" role="option" data-index="${index}"><strong>${esc(record.nameZh)}</strong>${kind === 'city' && record.countryNameZh ? `<span>${esc(record.countryNameZh)}</span>` : ''}</button>`).join('')
      : '<div class="search-empty">未找到匹配的中文名称</div>';
    setExpanded(true);
  };
  input.addEventListener('input', update);
  input.addEventListener('focus', () => { if (input.value.trim()) update(); });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') { close(); return; }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!matches.length) return;
      event.preventDefault();
      activeIndex = (activeIndex + (event.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length;
      paint();
      results.querySelector('.search-result.active')?.scrollIntoView({ block: 'nearest' });
      return;
    }
    if (event.key === 'Enter') { event.preventDefault(); choose(activeIndex >= 0 ? activeIndex : 0); }
  });
  results.addEventListener('click', (event) => {
    const button = event.target.closest('[data-index]');
    if (button) choose(Number(button.dataset.index));
  });
  clear.addEventListener('click', () => { input.value = ''; close(); input.focus(); });
  return { update, close };
}

function lineChart(values, labels, opts = {}) {
  const width = 320, height = opts.height || 115, left = 30, right = 7, top = 9, bottom = 18;
  const numbers = values.filter(Number.isFinite), zero = opts.zero ? 0 : null;
  let min = Math.min(...numbers, ...(zero != null ? [zero] : [])), max = Math.max(...numbers, ...(zero != null ? [zero] : []));
  if (!Number.isFinite(min) || !Number.isFinite(max)) return '';
  if (min === max) { min -= Math.abs(min || 1) * .1; max += Math.abs(max || 1) * .1; }
  const x = (i) => left + (width - left - right) * i / Math.max(1, values.length - 1), y = (v) => top + (height - top - bottom) * (max - v) / (max - min);
  let segments = [], current = [];
  values.forEach((v, i) => { if (Number.isFinite(v)) current.push(`${x(i).toFixed(1)},${y(v).toFixed(1)}`); else if (current.length) { segments.push(current.join(' ')); current = []; } }); if (current.length) segments.push(current.join(' '));
  const paths = segments.map((s) => `<polyline class="trend-line" points="${s}"/>`).join('');
  const zeroLine = opts.zero ? `<line class="zero" x1="${left}" x2="${width - right}" y1="${y(0)}" y2="${y(0)}"/>` : '';
  const ticks = [min, (min + max) / 2, max].map((v, i) => `<text x="${left - 4}" y="${y(v) + 3}" text-anchor="end">${fmt(v, opts.digits ?? 1)}</text>`).join('');
  const last = values.map((v, i) => Number.isFinite(v) ? [v, i] : null).filter(Boolean).at(-1);
  const point = last ? `<circle class="point" cx="${x(last[1])}" cy="${y(last[0])}" r="3"/>` : '';
  return `<svg class="chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(opts.label || '历史趋势折线图')}"><line class="axis" x1="${left}" x2="${width - right}" y1="${height - bottom}" y2="${height - bottom}"/><line class="axis" x1="${left}" x2="${left}" y1="${top}" y2="${height - bottom}"/>${zeroLine}${ticks}${paths}${point}<text x="${left}" y="${height - 3}">${esc(labels[0])}</text><text x="${width - right}" y="${height - 3}" text-anchor="end">${esc(labels.at(-1))}</text></svg>`;
}

async function renderCountryDetails(code) {
  const token = ++detailToken, box = detailBody(true), detailName = countryDetailName(code);
  box.innerHTML = `<h2>${esc(detailName)}</h2><p class="muted">${state.year} · ${GAS_LABELS[state.gas]} · ${state.industry === 'all' ? '全部行业' : esc(industryZh(state.industry))}</p><div id="country-main"><div class="charts-loading">正在读取总量、人口分母、构成与历史序列…</div></div>`;
  try {
    const current = await normalizedValue(code, state.gas, state.industry, state.year);
    const industryData = await getIndustries(state.gas);
    if (token !== detailToken) return;
    // 刷新国家专题时已把当前气体、行业和年份对应的 class 写回 countryRanking；详情直接复用，避免重新构造行对象后丢失等级。
    const ranked = countryRanking;
    const rankedRow = ranked.find((r) => r.code === code);
    const rank = ranked.findIndex((r) => r.code === code);
    const gasTotals = meta.gases.map((g) => ({ key: g.key, label: g.label, value: rawFromTotal(code, g.key, state.year) }));
    const maxBar = Math.max(...gasTotals.map((x) => x.value ?? 0), 1);
    const bars = gasTotals.map((x) => {
      const separate = x.key === 'co2bio', note = separate ? ' · 不并入总量' : '';
      if (x.value == null) return `<div class="bar-row"><span class="bar-label">${esc(x.label)}${note}</span><span class="bar-value" style="grid-column:2/4">无数据</span></div>`;
      return `<div class="bar-row"><span class="bar-label">${esc(x.label)}${note}</span><div class="bar-track"><div class="bar-fill ${separate ? 'separate' : ''}" style="width:${Math.max(.5, x.value / maxBar * 100).toFixed(2)}%;background:${separate ? '' : eventColor(x.key)}"></div></div><span class="bar-value">${fmtSig(x.value)} kt</span></div>`;
    }).join('');
    const trend = [];
    for (const y of meta.years) { const r = await normalizedValue(code, state.gas, state.industry, y); trend.push(r.percap); }
    if (token !== detailToken) return;
    const categories = visibleIndustries().map((ind) => {
      const raw = rawFromIndustry(industryData, code, ind.code, state.year), pop = populationAt(code, state.year);
      return { ...ind, raw, percap: raw != null && pop > 0 ? raw * 1000 / pop : null };
    }).filter((x) => x.percap != null && x.percap > 0).sort((a, b) => b.percap - a.percap).slice(0, 7);
    const catMax = Math.max(...categories.map((x) => x.percap), 1);
    const catRows = categories.map((x) => `<div class="bar-row"><span class="bar-label" title="${esc(industryZh(x.code))}">${esc(industryZh(x.code))}</span><div class="bar-track"><div class="bar-fill" style="width:${Math.max(.5, x.percap / catMax * 100).toFixed(2)}%;background:#d18a2f"></div></div><span class="bar-value">${fmt(x.percap, 2)}</span></div>`).join('');
    const totalNote = state.gas === 'co2bio' ? ' · 生物源单独口径' : state.gas === 'ch4' ? ' · 原始甲烷质量乘 28' : state.gas === 'n2o' ? ' · 原始氧化亚氮质量乘 265' : '';
    $('country-main').innerHTML = `
      <div class="metric-main">
        <div class="metric-box"><span>人均排放（标准化地图指标）</span><strong>${current.percap == null ? '无数据' : `${fmt(current.percap, 2)} t CO2e/人/年`}</strong></div>
        <div class="metric-box"><span>原始排放总量</span><strong>${current.raw == null ? '无数据' : `${fmtSig(current.raw)} kt CO2e/年`}</strong></div>
      </div>
      <p class="meta-line">${state.year} · ${GAS_LABELS[state.gas]}${totalNote} · ${state.industry === 'all' ? '全部行业（官方国家总计）' : `IPCC 2006 · ${esc(industryZh(state.industry))}`}</p>
      <p class="meta-line">人口分母：${current.pop == null ? '缺失，因此不绘制/不排名' : `${fmt(current.pop, 0)} 人`}${code === 'CHN' ? '（CHN+HKG+MAC+TWN，同年完整才合计）' : code === 'SDN' ? '（SDN+SSD，同年完整才合计）' : ''}</p>
      <p class="meta-line">人均排名：${rank >= 0 && current.percap != null ? `第 ${rank + 1} / ${ranked.filter((r) => r.percap != null).length}` : '无数据或人口缺失，未参与排名'}</p>
      <p class="meta-line">自然断点分级等级：${current.percap != null && rankedRow?.class >= 0 ? `${countryLevelLabel(rankedRow.class)}（${rankedRow.class + 1} / ${COUNTRY_COLORS.length}，由低到高）` : '无数据，不参与七级分级'}</p>
      <div class="section-heading">该年气体构成（kt CO2e；横向长度仅为相对比较）</div>${bars}
      <div class="section-heading">${state.year} 年行业构成 · 人均值 t CO2e/人/年</div>${catRows || '<p class="empty-state">当前气体在该年没有可计算人均值的行业记录。</p>'}
      <div class="section-heading">${state.gas === 'fgas' ? '1990—2024' : '1970—2024'} 人均排放趋势</div>
      ${lineChart(trend, ['1970', '2024'], { label: `${detailName} 人均排放趋势`, digits: 1 })}
      <p class="small">所有柱长和折线均由同一份派生 JSON 计算；缺失值不补零、不插值。</p>`;
    if (code === 'CHN') $('country-main').insertAdjacentHTML('beforeend', `<p class="small">中华人民共和国制图单元 = CHN + HKG + MAC + TWN；本单元仅作课程制图聚合，不是官方国家统计总量。</p>`);
    if (code === 'SDN') $('country-main').insertAdjacentHTML('beforeend', `<p class="small">苏丹和南苏丹合并口径：EDGAR_2025_GHG 报告以 “Sudan and South Sudan” 合并列示该 SDN 序列，人口分母为苏丹（SDN）与南苏丹（SSD）同年人口之和；两国地图区域共用同一合并分级，不表示各自国家的独立排放量。</p>`);
  } catch (error) { if (token === detailToken) { box.innerHTML = `<h2>${esc(countryDetailName(code))}</h2><div class="notice error">${esc(error.message)}</div>`; showError(error); } }
}

function countryLegend() {
  const b = state.countryBreaks.filter(Number.isFinite);
  const labels = COUNTRY_COLORS.map((_, i) => !b[i] ? '—' : i === 0 ? `≤ ${fmtSig(b[i])}` : `${fmtSig(b[i - 1])}–${fmtSig(b[i])}`);
  return `<div class="legend-topic">国家/行业人均排放 · ${esc(GAS_LABELS[state.gas])}</div><div class="legend-grid">${COUNTRY_COLORS.map((c, i) => `<div class="legend-row"><span class="legend-swatch" style="background:${c}"></span><span class="legend-level">${COUNTRY_LEVELS[i]}</span><span>${labels[i] === '—' ? '无有效分级' : `${labels[i]} t CO2e/人/年`}</span></div>`).join('')}</div><div class="legend-row"><span class="legend-swatch" style="background:${NO_DATA_COLOR}"></span><span>灰色：无数据或人口分母缺失</span></div><div class="legend-unit">图例单位：t CO2e / 人 / 年（吨二氧化碳当量/人/年）</div><p class="small"><strong>颜色含义：</strong>由浅黄到深棕，颜色越深表示人均排放越高；无数据统一为中性灰。按当前气体、行业和年份的人均值用自然断点法分为七级，罗马数字 I—VII 表示由低到高的等级，断点：${b.map((x) => fmtSig(x)).join(' / ')}。</p>`;
}
async function updateCountryLegend() { $('legend').innerHTML = countryLegend(); }

function rasterLegend() {
  const labels = ['(0, 0.03)', '[0.03, 0.3)', '[0.3, 3)', '[3, 30)', '[30, 300)', '[300, 3000)', '[3000, 30000)', '≥ 30000'];
  return `<div class="legend-topic">D281 全球温室气体面积密度 · ${esc(GAS_LABELS[state.gas])}</div><div class="legend-unit">图例单位：t CO2e / km² / 年（吨二氧化碳当量/平方千米/年）</div><div class="legend-grid">${['#440154','#46327e','#365c8d','#277f8e','#1fa187','#4ac16d','#a0da39','#fde725'].map((c, i) => `<div class="legend-row"><span class="legend-swatch" style="background:${c}"></span><span>${labels[i]} t CO2e/km²/年</span></div>`).join('')}</div><div class="legend-row"><span class="legend-swatch" style="background:repeating-linear-gradient(45deg,#e8eceb 0 3px,#f8faf9 3px 6px)"></span><span>透明：无数据、非有限值、负异常或源值 0</span></div><div class="legend-unit">${esc(GAS_LABELS[state.gas])} · Viridis 八级固定阈值</div><p class="small"><strong>颜色含义：</strong>深紫色到亮黄色表示单位面积年排放密度由低到高；八个阈值跨气体和年份保持一致，可用于观察年际变化。${state.gas === 'ghg' ? '全部温室气体采用 IPCC 第五次评估报告二氧化碳当量口径。' : state.gas === 'co2' ? '化石燃料二氧化碳的二氧化碳当量因子为 1。' : state.gas === 'ch4' ? '原始格网甲烷质量先乘 28 转为二氧化碳当量。' : '原始格网氧化亚氮质量先乘 265 转为二氧化碳当量。'}着色前已除以真实 0.1°×0.1° 格网面积；PNG 仅保留八个量化密度区间，不含原始 32 位浮点精度。</p>`;
}

function clearPendingRaster() {
  if (rasterPendingLayerId && map.getLayer(rasterPendingLayerId)) map.removeLayer(rasterPendingLayerId);
  if (rasterPendingSourceId && map.getSource(rasterPendingSourceId)) map.removeSource(rasterPendingSourceId);
  rasterPendingLayerId = rasterPendingSourceId = null;
  if (rasterPendingProtocol) { maplibregl.removeProtocol(rasterPendingProtocol); rasterPendingProtocol = null; }
}
async function removeRaster() {
  rasterToken++;
  clearPendingRaster();
  if (rasterLayerId && map.getLayer(rasterLayerId)) map.removeLayer(rasterLayerId);
  if (rasterSourceId && map.getSource(rasterSourceId)) map.removeSource(rasterSourceId);
  rasterLayerId = rasterSourceId = null;
  if (rasterProtocol) { maplibregl.removeProtocol(rasterProtocol); rasterProtocol = null; }
}
function waitForRasterReady(sourceId, token, gas, year, protocolName) {
  return new Promise((resolve) => {
    let finished = false, deadline = null, loadError = null;
    const finish = (ready) => {
      if (finished) return; finished = true;
      clearTimeout(deadline); map.off('sourcedata', onSourceData); map.off('error', onMapError);
      resolve({ ready, error: loadError });
    };
    const onSourceData = (event) => {
      if (token !== rasterToken || state.mode !== 'raster' || !map.getSource(sourceId)) { finish(false); return; }
      // MapLibre 对该源的全部瓦片加载完成时会发出 sourceDataType=idle 且 isSourceLoaded=true。
      // 只等待当前新年份栅格源，不被 Liberty 底图其他仍在加载的瓦片拖住。
      if (event.sourceId === sourceId && event.isSourceLoaded) finish(true);
    };
    const onMapError = (event) => {
      if (token !== rasterToken || state.mode !== 'raster') return;
      const error = event.error || {};
      if (String(error.message || '').startsWith('当前栅格')) { loadError = error; finish(false); return; }
      const failedUrl = String(error.url || error.request?.url || '');
      const prefix = `/data/rasters/${gas}/${year}/`;
      if (event.sourceId !== sourceId && !failedUrl.includes(prefix) && !failedUrl.startsWith(`${protocolName}:`)) return;
      const match = failedUrl.match(/\/data\/rasters\/([^?#]+\.png)/);
      const path = match ? `data/rasters/${match[1]}` : `data/rasters/${gas}/${year}/1/`;
      const reason = error.status ? `HTTP ${error.status}` : (error.message || '网络错误');
      loadError = new Error(`当前栅格缺失：${path}（${reason}）。请检查网络，或运行 npm run prepare:rasters 重新生成对应气体/年份的四张 PNG。`);
      finish(false);
    };
    const pollSourceLoaded = () => {
      if (finished) return;
      if (token !== rasterToken || state.mode !== 'raster' || !map.getSource(sourceId)) { finish(false); return; }
      if (map.isSourceLoaded(sourceId)) { finish(true); return; }
      requestAnimationFrame(pollSourceLoaded);
    };
    map.on('sourcedata', onSourceData);
    map.on('error', onMapError);
    requestAnimationFrame(pollSourceLoaded);
    // 若 MapLibre 因底图持续活动未再发 idle，短暂等待后直接切换；真正的瓦片 404 会被 onMapError 提前捕获。
    deadline = setTimeout(() => finish(token === rasterToken && state.mode === 'raster' && !!map.getSource(sourceId)), 1500);
  });
}
async function updateRaster() {
  if (state.mode !== 'raster') return;
  const token = ++rasterToken, gas = state.gas, year = state.year;
  clearPendingRaster();
  clearError(); setStatus(`正在加载 ${GAS_LABELS[gas]} · ${year} 的当前年度全球格网…`, true); $('legend').innerHTML = rasterLegend();
  try {
    if (token !== rasterToken || state.mode !== 'raster' || gas !== state.gas || year !== state.year) return;
    // MapLibre v5 Globe 在约 1.25 以下可能仅保留球面父级瓦片而不向 z1 raster source 发 GET；
    // 在创建源之前先把全球视图提升到可请求 z1 的缩放级别，避免等到 1.5 秒兜底后才加载。
    if (map.getZoom() > 4.2 || map.getZoom() < 1.55) map.jumpTo({ zoom: 1.55 });
    const protocolName = `rasterbuffer-${token}`;
    const pngSignature = [137, 80, 78, 71, 13, 10, 26, 10];
    maplibregl.addProtocol(protocolName, async ({ url }, abortController) => {
      const match = String(url).match(/\/(\d+)\/(\d+)\/(\d+)\.png(?:\?.*)?$/);
      const path = match ? `data/rasters/${gas}/${year}/${match[1]}/${match[2]}/${match[3]}.png` : `data/rasters/${gas}/${year}/1/`;
      let response;
      try { response = await fetch(assetUrl(path), { signal: abortController?.signal }); }
      catch (error) {
        if (abortController?.signal?.aborted) throw error;
        throw new Error(`当前栅格缺失：${path}（${error.message}）。请检查网络，或运行 npm run prepare:rasters 重新生成对应气体/年份的四张 PNG。`);
      }
      if (!response.ok) throw new Error(`当前栅格缺失：${path}（HTTP ${response.status}）。请断点续跑 npm run prepare:rasters 重新生成对应气体/年份的四张 PNG。`);
      const buffer = await response.arrayBuffer();
      const head = new Uint8Array(buffer, 0, Math.min(8, buffer.byteLength));
      if (head.length !== pngSignature.length || pngSignature.some((value, index) => head[index] !== value)) {
        throw new Error(`当前栅格文件无效：${path}（不是有效 PNG）。请运行 npm run prepare:rasters 重新生成对应气体/年份的四张 PNG。`);
      }
      return { data: buffer };
    });
    rasterPendingProtocol = protocolName;
    const nextSourceId = `raster-${gas}-${year}-${token}`, nextLayerId = `${nextSourceId}-layer`;
    const tileBase = `${protocolName}://tile/{z}/{x}/{y}.png`;
    const readyPromise = waitForRasterReady(nextSourceId, token, gas, year, protocolName);
    map.addSource(nextSourceId, { type: 'raster', tiles: [tileBase], tileSize: 1024, minzoom: 1, maxzoom: 1, bounds: [-180, -85.05112878, 180, 85.05112878] });
    // 双缓冲：新图层先以透明方式加载，旧年份继续保持可见，避免删除/重建之间出现空白闪烁。
    map.addLayer({ id: nextLayerId, type: 'raster', source: nextSourceId, paint: { 'raster-opacity': 0, 'raster-fade-duration': 0, 'raster-resampling': 'nearest' } }, firstLibertyBoundaryLayerId());
    rasterPendingSourceId = nextSourceId; rasterPendingLayerId = nextLayerId;
    const { ready, error: rasterError } = await readyPromise;
    if (rasterError) throw rasterError;
    if (!ready || token !== rasterToken || state.mode !== 'raster' || gas !== state.gas || year !== state.year) {
      if (rasterPendingSourceId === nextSourceId) clearPendingRaster();
      return;
    }
    // 同一个 JavaScript 任务内显示新层并移除旧层，浏览器只绘制切换后的新帧，不会出现空栅格帧。
    map.setPaintProperty(nextLayerId, 'raster-opacity', state.opacity);
    const previousLayerId = rasterLayerId, previousSourceId = rasterSourceId, previousProtocol = rasterProtocol;
    rasterSourceId = nextSourceId; rasterLayerId = nextLayerId; rasterProtocol = protocolName;
    rasterPendingSourceId = rasterPendingLayerId = rasterPendingProtocol = null;
    if (previousLayerId && map.getLayer(previousLayerId)) map.removeLayer(previousLayerId);
    if (previousSourceId && map.getSource(previousSourceId)) map.removeSource(previousSourceId);
    if (previousProtocol) maplibregl.removeProtocol(previousProtocol);
    map.triggerRepaint();
    setStatus(`${GAS_LABELS[gas]} · ${year} · 当前年度全球格网已加载`);
  } catch (error) { clearPendingRaster(); showError(error); }
}

async function ensureHeat() {
  if (heat) return heat;
  setStatus('正在加载 9345 个城市、中文名称与八类热岛指标元数据…', true);
  const [meta, geojson, cityNames, areasRaw] = await Promise.all([fetchChecked('data/heat/meta.json'), fetchJsonInWorker('data/heat/cities.geojson'), fetchJsonInWorker('data/heat/city-names.json'), fetchChecked('data/heat/areas.bin', 'binary')]);
  if (meta.indicators?.length !== 8 || cityNames.counts?.chineseNames !== 9345) throw new Error('data/heat：八类指标或 9345 个中文城市名不完整，请重新运行热岛与城市名预处理。');
  if (areasRaw.byteLength !== 9345 * 4) throw new Error(`data/heat/areas.bin：长度 ${areasRaw.byteLength} 与 9345×Float32 不符，请重新运行 npm run prepare:heat。`);
  const cityAreas = new Float32Array(areasRaw);
  heat = { meta, geojson, cityNames: cityNames.names, cityAreas, values: null, currentIndicator: null, features: geojson.features.map((f) => ({ ...f, properties: { ...f.properties } })), loadedAt: Date.now() };
  const uniqueCandidates = new Map();
  for (const [id, info] of Object.entries(cityNames.names)) {
    const numericId = Number(id), normalizedName = normalizeSearchText(info.nameZh), countryCode = String(info.countryCode || '').toUpperCase();
    const candidate = {
      id: numericId, nameZh: info.nameZh, countryCode,
      countryNameZh: countryZhByIso2.get(countryCode)?.nameZh || '',
      area: Number(cityAreas[numericId - 1]) || 0,
      normalizedNames: [normalizedName],
    };
    const key = `${normalizedName}|${countryCode}`, existing = uniqueCandidates.get(key);
    if (!existing || candidate.area > existing.area) uniqueCandidates.set(key, candidate);
  }
  citySearchRecords = [...uniqueCandidates.values()].sort((a, b) => a.nameZh.localeCompare(b.nameZh, 'zh-CN') || a.id - b.id);
  if (!map.getSource('heat-cities')) {
    map.addSource('heat-cities', { type: 'geojson', data: heat.geojson, promoteId: 'id', cluster: true, clusterMaxZoom: 4, clusterRadius: 48 });
    heatSource = map.getSource('heat-cities');
    const beforeHeat = firstLibertyBoundaryLayerId();
    map.addLayer({
      id: 'heat-clusters-layer', type: 'circle', source: 'heat-cities', filter: ['has', 'point_count'],
      paint: {
        'circle-color': ['step', ['get', 'point_count'], '#dcebf0', 100, '#b9d9e2', 500, '#7fb9c8'],
        'circle-radius': ['step', ['get', 'point_count'], 13, 100, 19, 500, 25],
        'circle-opacity': 0.9, 'circle-stroke-color': '#153d48', 'circle-stroke-width': 1.2,
      },
    }, beforeHeat);
    map.addLayer({
      id: 'heat-clusters-count-layer', type: 'symbol', source: 'heat-cities', filter: ['has', 'point_count'],
      layout: { 'text-field': ['get', 'point_count_abbreviated'], 'text-size': 11, 'text-font': ['Noto Sans Bold'], 'text-allow-overlap': true },
      paint: { 'text-color': '#153d48' },
    }, beforeHeat);
    map.addLayer({
      id: 'heat-cities-layer', type: 'circle', source: 'heat-cities', filter: ['!', ['has', 'point_count']],
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 0.8, 1.6, 2, 3.3, 5, 5.2],
        'circle-color': ['case', ['==', ['typeof', ['get', 'heat']], 'number'], ['interpolate', ['linear'], ['get', 'heat'], HEAT_STOPS[0], HEAT_COLORS[0], HEAT_STOPS[1], HEAT_COLORS[1], HEAT_STOPS[2], HEAT_COLORS[2], HEAT_STOPS[3], HEAT_COLORS[3], HEAT_STOPS[4], HEAT_COLORS[4], HEAT_STOPS[5], HEAT_COLORS[5], HEAT_STOPS[6], HEAT_COLORS[6]], NO_DATA_COLOR],
        'circle-opacity': 0.86,
        'circle-stroke-color': ['case', ['boolean', ['feature-state', 'selected'], false], '#153d48', '#ffffff'],
        'circle-stroke-width': ['case', ['boolean', ['feature-state', 'selected'], false], 2.2, 0.45],
      },
    }, beforeHeat);
    map.addSource('heat-all-cities', { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, promoteId: 'id' });
    heatAllSource = map.getSource('heat-all-cities');
    map.addLayer({
      id: 'heat-all-layer', type: 'circle', source: 'heat-all-cities', layout: { visibility: 'none' },
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 0.8, 1.6, 2, 3.3, 5, 5.2],
        'circle-color': ['case', ['==', ['typeof', ['get', 'heat']], 'number'], ['interpolate', ['linear'], ['get', 'heat'], HEAT_STOPS[0], HEAT_COLORS[0], HEAT_STOPS[1], HEAT_COLORS[1], HEAT_STOPS[2], HEAT_COLORS[2], HEAT_STOPS[3], HEAT_COLORS[3], HEAT_STOPS[4], HEAT_COLORS[4], HEAT_STOPS[5], HEAT_COLORS[5], HEAT_STOPS[6], HEAT_COLORS[6]], NO_DATA_COLOR],
        'circle-opacity': 0.86,
        'circle-stroke-color': ['case', ['boolean', ['feature-state', 'selected'], false], '#153d48', '#ffffff'],
        'circle-stroke-width': ['case', ['boolean', ['feature-state', 'selected'], false], 2.2, 0.45],
      },
    }, beforeHeat);
  }
  return heat;
}
async function ensureHeatIndicator(key) {
  await ensureHeat(); const h = heat;
  if (h.currentIndicator === key && h.values) return h.values;
  const ind = h.meta.indicators.find((x) => x.key === key); if (!ind) throw new Error(`未知热岛指标：${key}`);
  setStatus(`正在按需加载“${ind.label}”年度数据…`, true);
  const raw = await fetchChecked(`data/heat/${ind.file}`, 'binary');
  if (raw.byteLength !== 9345 * 40 * 4) throw new Error(`data/heat/${ind.file}：长度 ${raw.byteLength} 与 9345×40×Float32 不符。`);
  h.values = new Float32Array(raw); h.currentIndicator = key; return h.values;
}
function activeHeatMeta() { return heat.meta.indicators.find((x) => x.key === state.heatIndicator) || heat.meta.indicators[0]; }
function heatCell(index, period, year) { return heat.values[index * 40 + (period === 'Day' ? 0 : 20) + (year - 2001)]; }
async function updateHeat() {
  if (state.mode !== 'heat') return;
  clearError(); $('legend').innerHTML = heatLegend();
  try {
    await ensureHeat(); const indicator = activeHeatMeta(); await ensureHeatIndicator(indicator.key); if (state.mode !== 'heat') return;
    const supported = state.year >= indicator.coverage.startYear && state.year <= indicator.coverage.endYear;
    let finite = 0;
    for (let i = 0; i < heat.features.length; i++) {
      const value = supported ? heatCell(i, state.period, state.year) : NaN;
      const f = heat.features[i]; f.properties.heat = Number.isFinite(value) ? value : null; if (Number.isFinite(value)) finite++;
    }
    heatSource.setData({ type: 'FeatureCollection', features: heat.features });
    heatAllSource?.setData({ type: 'FeatureCollection', features: heat.features });
    for (const feature of heat.features) { const selected = feature.properties.id === state.selectedCity; map.setFeatureState({ source: 'heat-cities', id: feature.properties.id }, { selected }); map.setFeatureState({ source: 'heat-all-cities', id: feature.properties.id }, { selected }); }
    if (!supported) setStatus(`${indicator.label} · ${state.year}：该年无数据（覆盖 ${indicator.coverage.startYear}—${indicator.coverage.endYear}，不外推、不补值）`);
    else setStatus(`${indicator.label} · ${state.period === 'Day' ? '白天' : '夜间'} · ${state.year} · ${fmt(finite, 0)} / 9345 城有值；负值城市 ${fmt(heat.features.filter((f) => Number.isFinite(f.properties.heat) && f.properties.heat < 0).length, 0)} 个`);
    if (state.selectedCity) await renderHeatDetails(state.selectedCity); else renderHeatIntro();
  } catch (error) { showError(error); }
}
function heatLegend() {
  const label = heat ? activeHeatMeta().label : HEAT_FALLBACK_LABELS[state.heatIndicator];
  const modeNote = state.heatDirect ? '全球 9345 个城市均以单个圆点显示。' : '圆内数字为聚合城市数；放大后显示单个城市热岛强度。';
  return `<div class="legend-topic">城市热岛强度 · ${esc(label)} · ${state.period === 'Day' ? '白天' : '夜间'}</div><p class="small legend-note">${modeNote}</p><div class="legend-gradient" style="background:linear-gradient(90deg,${HEAT_COLORS.join(',')})"></div><div class="legend-labels"><span>≤−4 °C</span><span>−2</span><span>−1</span><span>0</span><span>1</span><span>2</span><span>≥4 °C</span></div><div class="legend-row"><span class="legend-swatch" style="background:${NO_DATA_COLOR}"></span><span>灰色：该年或该时段缺失</span></div><div class="legend-unit">图例单位：°C（城市区与农村区的平均地表温度差）</div><p class="small"><strong>颜色含义：</strong>蓝色负值表示城市比农村更冷；接近 0 的浅色表示城乡温差较小；红色正值表示城市更暖。图中数值以 0 为中心，红—蓝七级发散。数据说明中的“乘以 0.01 转为 ℃”针对旧版整数存储；本工程使用的 Version 2 CSV 已经是带小数的浮点摄氏度温差，因此直接以 °C 展示，不再乘以 0.01。</p>`;
}
function renderHeatIntro() {
  const ind = activeHeatMeta();
  detailBody(false).innerHTML = `<h2>城市热岛强度 · ${esc(ind.label)}</h2><p class="muted">当前显示 ${state.period === 'Day' ? '白天' : '夜间'}，指标覆盖 ${ind.coverage.startYear}—${ind.coverage.endYear}。灰色点表示该年或该时段缺失；点击任一圆点查看中文城市名、当前值和强度折线。</p><div class="notice info">单位：°C，表示城市区与农村区的平均地表温度差。Version 2 CSV 已为带小数的浮点值，不再乘以 0.01。</div>`;
}
function selectCity(id, fly = true) { state.selectedCity = Number(id); const city = heat.geojson.features[state.selectedCity - 1]; if (!city) return; for (const feature of heat.features) { if (feature.properties.id === state.selectedCity) { map.setFeatureState({ source: 'heat-cities', id: feature.properties.id }, { selected: true }); map.setFeatureState({ source: 'heat-all-cities', id: feature.properties.id }, { selected: true }); } } if (fly) map.flyTo({ center: city.geometry.coordinates, zoom: Math.max(5, Math.min(7.2, map.getZoom())), speed: 1.2, essential: true }); renderHeatDetails(state.selectedCity); }
function renderHeatDetails(id) {
  const feature = heat.features[id - 1], detail = detailBody(true), ind = activeHeatMeta(), cityName = heat.cityNames[id]?.nameZh || '未命名城市';
  const value = state.year >= ind.coverage.startYear && state.year <= ind.coverage.endYear ? heatCell(id - 1, state.period, state.year) : NaN;
  const values = Array.from({ length: 20 }, (_, y) => heatCell(id - 1, state.period, 2001 + y));
  const periodLabel = state.period === 'Day' ? '白天' : '夜间';
  detail.innerHTML = `<h2>${esc(cityName)}</h2><p class="muted">WGS84 定位 ${fmt(feature.geometry.coordinates[0], 4)}, ${fmt(feature.geometry.coordinates[1], 4)}</p>
    <div class="metric-main"><div class="metric-box"><span>${state.year} · ${periodLabel} · 动态等面积法强度</span><strong>${Number.isFinite(value) ? `${fmt(value, 2)} °C` : '该年无数据'}</strong></div><div class="metric-box"><span>城市较农村</span><strong>${Number.isFinite(value) ? (value < 0 ? '更冷' : value > 0 ? '更暖' : '无城乡温差') : '不外推'}</strong></div></div>
    <div class="section-heading">${esc(ind.label)} · ${periodLabel} · 2001—2020 年逐年变化折线</div>${lineChart(values, ['2001', '2020'], { zero: true, label: `${cityName} ${periodLabel} 2001—2020 年逐年变化折线`, digits: 1 })}
    <p class="small">该指标有效记录为 ${ind.coverage.startYear}—${ind.coverage.endYear}，缺失年份不补零。红—蓝发散色带以 0 为中心。单位：°C；Version 2 浮点值不再乘以 0.01。</p>`;
}

function bindMapInteractions() {
  let pendingHoverPoint = null, hoverFrame = 0;
  const processHover = () => {
    hoverFrame = 0;
    const point = pendingHoverPoint; pendingHoverPoint = null;
    if (!point) return;
    if (state.mode === 'country') {
      const hit = map.getLayer('country-fill') ? map.queryRenderedFeatures(point, { layers: ['country-fill'] })[0] : null;
      map.getCanvas().style.cursor = hit ? 'pointer' : '';
    } else if (state.mode === 'heat' && map.getLayer('heat-cities-layer')) {
      const hit = map.queryRenderedFeatures(point, { layers: ['heat-clusters-layer', 'heat-cities-layer', 'heat-all-layer'] })[0];
      map.getCanvas().style.cursor = hit ? 'pointer' : '';
    } else map.getCanvas().style.cursor = '';
  };
  map.on('mousemove', (event) => {
    pendingHoverPoint = { x: event.point.x, y: event.point.y };
    if (!hoverFrame) hoverFrame = requestAnimationFrame(processHover);
  });
  map.on('mouseleave', () => { if (hoverFrame) cancelAnimationFrame(hoverFrame); hoverFrame = 0; pendingHoverPoint = null; resetHoverCursor(); });
  map.on('click', (event) => {
    if (state.mode === 'country') {
      const hit = map.getLayer('country-fill') ? map.queryRenderedFeatures(event.point, { layers: ['country-fill'] })[0] : null;
      const code = hit?.properties.code || null;
      if (code) selectCountry(code, false);
    }
    else if (state.mode === 'heat' && map.getLayer('heat-cities-layer')) {
      const hit = map.queryRenderedFeatures(event.point, { layers: ['heat-clusters-layer', 'heat-cities-layer', 'heat-all-layer'] })[0];
      if (!hit) return;
      if (hit.properties.cluster) {
        map.getSource('heat-cities')?.getClusterExpansionZoom(hit.properties.cluster_id).then((zoom) => map.easeTo({ center: hit.geometry.coordinates, zoom: Math.min(6, zoom + 0.2), duration: 450, essential: true })).catch(showError);
      } else selectCity(hit.properties.id, false);
    }
  });
}
function resetHoverCursor() { if (map) map.getCanvas().style.cursor = ''; }
function setCountryModeVisibility(visible) {
  for (const id of ['country-fill', 'official-country-outline']) if (map?.getLayer(id)) map.setLayoutProperty(id, 'visibility', visible ? 'visible' : 'none');
  for (const id of LIBERTY_COUNTRY_CONFLICT_LAYERS) if (map?.getLayer(id)) map.setLayoutProperty(id, 'visibility', visible ? 'none' : 'visible');
}
function setHeatLayersVisibility(visible) {
  const clustered = visible && !state.heatDirect, direct = visible && state.heatDirect;
  for (const id of ['heat-clusters-layer', 'heat-clusters-count-layer', 'heat-cities-layer']) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', clustered ? 'visible' : 'none');
  if (map.getLayer('heat-all-layer')) map.setLayoutProperty('heat-all-layer', 'visibility', direct ? 'visible' : 'none');
}
function updateUserLocationOverlay(location, heading) {
  if (!map) return;
  if (!map.getSource('user-location')) {
    map.addSource('user-location', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    const before = firstLibertyBoundaryLayerId();
    map.addLayer({ id: 'user-location-layer', type: 'circle', source: 'user-location', paint: { 'circle-radius': 8, 'circle-color': '#24d7e5', 'circle-opacity': .95, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 3 } }, before);
    map.addLayer({ id: 'user-heading-layer', type: 'symbol', source: 'user-location', filter: ['==', ['get', 'hasHeading'], true], layout: { 'text-field': '↑', 'text-size': 22, 'text-font': ['Noto Sans Bold'], 'text-allow-overlap': true, 'text-rotate': ['get', 'heading'], 'text-rotation-alignment': 'map' }, paint: { 'text-color': '#ffffff', 'text-halo-color': '#0b1622', 'text-halo-width': 2 } }, before);
  }
  const features = location ? [{ type: 'Feature', properties: { hasHeading: Number.isFinite(heading), heading: Number.isFinite(heading) ? heading : 0 }, geometry: { type: 'Point', coordinates: location } }] : [];
  map.getSource('user-location').setData({ type: 'FeatureCollection', features });
}
function stopUserLocation() {
  if (userLocationWatchId != null && navigator.geolocation) navigator.geolocation.clearWatch(userLocationWatchId);
  userLocationWatchId = null; userPosition = null; userHeading = null;
  if (userHeadingHandler) { window.removeEventListener('deviceorientationabsolute', userHeadingHandler); window.removeEventListener('deviceorientation', userHeadingHandler); userHeadingHandler = null; }
  updateUserLocationOverlay(null, null);
  const button = $('locate-btn'); if (button) button.textContent = '◎ 定位与朝向';
  const status = $('locate-status'); if (status) status.textContent = '定位已停止，位置与朝向未保留。';
}
async function startUserLocation() {
  const button = $('locate-btn'), status = $('locate-status');
  if (userLocationWatchId != null) { stopUserLocation(); return; }
  if (!('geolocation' in navigator)) { status.textContent = '当前浏览器不支持 Geolocation API。'; return; }
  if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
    try { if (await DeviceOrientationEvent.requestPermission() !== 'granted') status.textContent = '已定位；未授予罗盘/朝向权限，仅显示位置。'; } catch {}
  }
  userHeadingHandler = (event) => {
    const raw = Number.isFinite(event.webkitCompassHeading) ? event.webkitCompassHeading : Number.isFinite(event.alpha) ? (event.absolute === false ? null : (360 - event.alpha) % 360) : null;
    if (raw == null) return; userHeading = raw;
    if (!userHeadingFrame) userHeadingFrame = requestAnimationFrame(() => { userHeadingFrame = 0; updateUserLocationOverlay(userPosition, userHeading); });
  };
  window.addEventListener('deviceorientationabsolute', userHeadingHandler);
  window.addEventListener('deviceorientation', userHeadingHandler);
  status.textContent = '正在请求浏览器定位权限…';
  button.textContent = '■ 停止定位';
  userLocationWatchId = navigator.geolocation.watchPosition((position) => {
    userPosition = [position.coords.longitude, position.coords.latitude];
    updateUserLocationOverlay(userPosition, userHeading);
    status.textContent = `已定位（精度约 ${Math.round(position.coords.accuracy)} m）${Number.isFinite(userHeading) ? `，朝向 ${Math.round(userHeading)}°` : '；罗盘朝向暂不可用'}`;
    map?.easeTo({ center: userPosition, zoom: Math.max(5, map.getZoom()), duration: 650, essential: true });
  }, (error) => {
    const message = `定位失败：${error.message || '权限被拒绝或位置不可用'}。`;
    stopUserLocation(); status.textContent = message;
  }, { enableHighAccuracy: true, maximumAge: 15000, timeout: 12000 });
}

function setSelectOptions(select, options, value) {
  select.innerHTML = options.map((o) => `<option value="${esc(o.value)}">${esc(o.label)}</option>`).join('');
  select.value = value;
}
function show(el, visible) { el.hidden = !visible; }
function configureTimelineForMode(mode) {
  const slider = $('year-slider'), heatMode = mode === 'heat';
  const start = heatMode ? 2001 : 1970, end = heatMode ? 2020 : 2024;
  const ticks = heatMode ? [2001, 2005, 2010, 2015, 2020] : [1970, 1990, 2001, 2020, 2024];
  slider.min = String(start); slider.max = String(end); slider.step = '1';
  slider.setAttribute('aria-label', heatMode ? '年份 2001 至 2020' : mode === 'raster' ? '年份 1970 至 2024，逐年独立栅格' : '年份 1970 至 2024');
  $('timeline-caption').textContent = heatMode ? '年份 · 2001—2020' : mode === 'raster' ? '年份 · 逐年 1970—2024' : '年份 · 1970—2024';
  $('year-ticks').innerHTML = ticks.map((year) => `<span>${year}</span>`).join('');
  if (state.year < start || state.year > end) state.year = end;
  slider.value = String(state.year); $('year-output').textContent = String(state.year);
}
async function setMode(mode) {
  if (!['country', 'raster', 'heat'].includes(mode)) return; stopPlayback(); state.mode = mode; clearError(); resetHoverCursor();
  configureTimelineForMode(mode);
  $('details').hidden = mode === 'raster';
  $('section-indicator').textContent = mode === 'heat' ? '城市热岛强度' : '温室气体排放';
  searchControllers.country?.close(); searchControllers.city?.close();
  const mainMode = mode === 'heat' ? 'heat' : 'emissions';
  if (mainMode === 'emissions') state.emissionView = mode;
  document.querySelectorAll('.mode-tab').forEach((b) => b.classList.toggle('active', b.dataset.mode === mainMode));
  show($('emission-subtabs'), mainMode === 'emissions');
  document.querySelectorAll('.emission-subtab').forEach((b) => { const active = b.dataset.emissionView === state.emissionView; b.classList.toggle('active', active); b.setAttribute('aria-selected', String(active)); });
  const legend = $('legend');
  if (mode === 'country') {
    if (EXCLUDED_INDUSTRY_CODES.has(state.industry)) state.industry = 'all';
    state.gas = totals[state.gas] ? state.gas : 'ghg';
    setSelectOptions($('gas-select'), meta.gases.map((g) => ({ value: g.key, label: `${g.label}${g.key === 'fgas' ? '（1990—2024）' : ''}` })), state.gas);
    show($('country-search-control'), true); show($('city-search-control'), false);
    show($('gas-select').closest('.control'), true); show($('industry-control'), true); show($('indicator-control'), false); show($('period-control'), false); show($('heat-direct-control'), false); show($('opacity-control'), false); show($('country-opacity-control'), true);
    setSelectOptions($('industry-select'), [{ value: 'all', label: '全部行业（官方国家总计）' }, ...visibleIndustries().map((i) => ({ value: i.code, label: industryZh(i.code) }))], state.industry);
    $('mode-note').className = 'notice info'; $('mode-note').textContent = '温室气体排放 · 温室气体分级专题：可输入中文国家名称直接搜索定位，也可点击国家分级面。地图显示中文国名，数据详情使用中文国家名与中文行业名。';
    $('map-caption').textContent = 'MapLibre GL JS v5 Adaptive Globe · OpenFreeMap Liberty 无国界地理参照底图 · 中文国名注记 · 国家/行业七级自然断点分级统计图。';
    await removeRaster(); setHeatLayersVisibility(false); setCountryModeVisibility(true);
    $('legend').innerHTML = countryLegend(); await refreshCountry();
  } else if (mode === 'raster') {
    show($('country-search-control'), false); show($('city-search-control'), false);
    if (!RASTER_GASES.includes(state.gas)) state.gas = 'ghg';
    setSelectOptions($('gas-select'), RASTER_GASES.map((key) => ({ value: key, label: GAS_LABELS[key] })), state.gas);
    show($('gas-select').closest('.control'), true); show($('industry-control'), false); show($('indicator-control'), false); show($('period-control'), false); show($('heat-direct-control'), false); show($('opacity-control'), true); show($('country-opacity-control'), false);
    $('mode-note').className = 'notice info'; $('mode-note').textContent = '温室气体排放 · 温室气体直观呈现：可选择查看全部温室气体、化石燃料二氧化碳、甲烷和氧化亚氮四类气体情况。';
    $('map-caption').textContent = `${RASTER_DISPLAY_NAME} · OpenFreeMap Liberty 无国界地理参照底图 · 中文国名注记 · 面积密度（四气体、1970—2024）。`;
    setCountryModeVisibility(false); setHeatLayersVisibility(false);
    await updateRaster();
  } else {
    show($('country-search-control'), false); show($('city-search-control'), false);
    show($('gas-select').closest('.control'), false); show($('industry-control'), false); show($('indicator-control'), true); show($('period-control'), true); show($('heat-direct-control'), true); show($('opacity-control'), false); show($('country-opacity-control'), false);
    try { await ensureHeat(); setSelectOptions($('indicator-select'), heat.meta.indicators.map((x) => ({ value: x.key, label: x.label })), state.heatIndicator); } catch (error) { showError(error); return; }
    show($('city-search-control'), true);
    $('mode-note').className = 'notice info'; $('mode-note').textContent = '城市热岛强度：可输入中文城市名称搜索并定位。可选八类指标和白天/夜间，各指标按自身年份覆盖显示；超出覆盖时提示无数据。';
    $('map-caption').textContent = 'MapLibre GL JS v5 Adaptive Globe · 城市热岛强度 · 八类指标 · 9345 个城市 · 中文城市搜索与定位 · 中文国名注记。';
    await removeRaster(); setCountryModeVisibility(false); setHeatLayersVisibility(true);
    await updateHeat();
  }
  requestAnimationFrame(fitHudPanels);
}

function toast(message) {
  const el = $('toast'); el.textContent = message; el.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
}
function applyYear(year) {
  state.year = Number(year); $('year-slider').value = String(state.year); $('year-output').textContent = String(state.year);
  if (state.mode === 'country') refreshCountry();
  else if (state.mode === 'raster') updateRaster();
  else updateHeat();
}
function stopPlayback() {
  if (playbackTimer) clearInterval(playbackTimer); playbackTimer = null;
  const button = $('play-btn'); if (button) { button.classList.remove('playing'); button.textContent = '▶'; button.setAttribute('aria-label', '播放年份'); }
}
function playbackRange() {
  if (state.mode !== 'heat') return [1970, 2024];
  if (heat) { const c = activeHeatMeta().coverage; return [c.startYear, c.endYear]; }
  return [2001, 2020];
}
function togglePlayback() {
  if (playbackTimer) { stopPlayback(); return; }
  const [start, end] = playbackRange();
  if (state.year < start || state.year >= end) applyYear(start);
  const button = $('play-btn'); button.classList.add('playing'); button.textContent = '❚❚'; button.setAttribute('aria-label', '暂停年份');
  toast(state.mode === 'heat' ? '播放城市热岛强度 2001—2020' : '播放温室气体排放 1970—2024');
  playbackTimer = setInterval(() => {
    const [rangeStart, rangeEnd] = playbackRange();
    applyYear(state.year >= rangeEnd ? rangeStart : state.year + 1);
  }, 850);
}
function initHint() {
  if (hintBound) return; hintBound = true;
  let seen = false; try { seen = localStorage.getItem('eeh_hint_seen') === '1'; } catch {}
  hintNeedsShow = !seen;
  const close = () => { $('hint-modal').classList.remove('show'); try { localStorage.setItem('eeh_hint_seen', '1'); } catch {} };
  $('hint-go').addEventListener('click', close);
  $('hint-modal').addEventListener('click', (event) => { if (event.target === $('hint-modal')) close(); });
}
function maybeShowHint(force = false) { if (force || hintNeedsShow) { hintNeedsShow = false; $('hint-modal').classList.add('show'); } }
function focusRegion(key) {
  const region = REGIONS[key]; if (!region || !map) return;
  document.querySelectorAll('.region-btn').forEach((button) => button.classList.toggle('active', button.dataset.region === key));
  if (!region.bounds) map.flyTo({ center: region.center, zoom: region.zoom, pitch: 0, bearing: 0, speed: 1.5, essential: true });
  else map.fitBounds(region.bounds, { padding: innerWidth <= 768 ? { top: 150, bottom: 140, left: 24, right: 24 } : { top: 90, bottom: 120, left: 80, right: 80 }, maxZoom: 4, duration: 750, essential: true });
  toast(`已聚焦${region.label}`);
}

function bindUi() {
  document.querySelectorAll('.mode-tab').forEach((button) => button.addEventListener('click', () => {
    const target = button.dataset.mode === 'emissions' ? state.emissionView : 'heat';
    setMode(target).catch(showError);
  }));
  document.querySelectorAll('.emission-subtab').forEach((button) => button.addEventListener('click', () => setMode(button.dataset.emissionView).catch(showError)));
  document.querySelectorAll('.region-btn').forEach((button) => button.addEventListener('click', () => focusRegion(button.dataset.region)));
  $('back-home').addEventListener('click', () => { history.pushState({}, '', location.pathname + location.search); showLanding(); });
  searchControllers.country = setupSearchBox({
    kind: 'country', getRecords: () => countrySearchRecords, display: (record) => record.nameZh,
    onSelect: (record) => { selectCountry(record.code, true); toast(`已定位${record.nameZh}`); },
  });
  searchControllers.city = setupSearchBox({
    kind: 'city', getRecords: () => citySearchRecords,
    display: (record) => record.countryNameZh ? `${record.nameZh} · ${record.countryNameZh}` : record.nameZh,
    onSelect: (record) => { selectCity(record.id, true); toast(`已定位${record.nameZh}`); },
  });
  $('gas-select').addEventListener('change', (event) => { state.gas = event.target.value; state.industry = 'all'; if (state.mode === 'country') { $('industry-select').value = 'all'; refreshCountry(); } else if (state.mode === 'raster') updateRaster(); });
  $('industry-select').addEventListener('change', (event) => { state.industry = event.target.value; refreshCountry(); });
  $('period-select').addEventListener('change', (event) => { state.period = event.target.value; state.selectedCity = state.selectedCity || null; updateHeat(); });
  $('heat-direct-toggle').addEventListener('change', (event) => {
    state.heatDirect = event.target.checked;
    if (state.mode === 'heat') { setHeatLayersVisibility(true); $('legend').innerHTML = heatLegend(); map.triggerRepaint(); }
  });
  $('indicator-select').addEventListener('change', (event) => { state.heatIndicator = event.target.value; updateHeat(); });
  $('year-slider').addEventListener('input', (event) => applyYear(event.target.value));
  $('opacity').addEventListener('input', (event) => { state.opacity = +event.target.value; $('opacity-output').textContent = `${Math.round(state.opacity * 100)}%`; if (rasterLayerId && map.getLayer(rasterLayerId)) map.setPaintProperty(rasterLayerId, 'raster-opacity', state.opacity); });
  $('locate-btn').addEventListener('click', () => { startUserLocation().catch((error) => { $('locate-status').textContent = `定位失败：${error.message}`; }); });
  $('country-opacity').addEventListener('input', (event) => {
    state.countryOpacity = +event.target.value; $('country-opacity-output').textContent = `${Math.round(state.countryOpacity * 100)}%`;
    if (map?.getLayer('country-fill')) map.setPaintProperty('country-fill', 'fill-opacity', ['case', ['==', ['get', 'class'], -1], Math.min(0.55, state.countryOpacity * 0.7), state.countryOpacity]);
  });
  $('panel-toggle').addEventListener('click', () => {
    const willOpen = $('panel').classList.contains('collapsed');
    if (willOpen) mobileAccordion('panel');
    setPanelCollapsed(!willOpen);
    requestAnimationFrame(fitHudPanels);
  });
  $('legend-toggle').addEventListener('click', () => {
    const willOpen = document.querySelector('.hud-legend').classList.contains('collapsed');
    if (willOpen) mobileAccordion('legend');
    setLegendCollapsed(!willOpen);
  });
  window.addEventListener('resize', () => requestAnimationFrame(() => {
    if (map) { const ratio = preferredPixelRatio(); if (Math.abs(map.getPixelRatio() - ratio) > 0.01) map.setPixelRatio(ratio); }
    fitHudPanels();
  }));
  $('play-btn').addEventListener('click', togglePlayback);
  $('reset-btn').addEventListener('click', () => { stopPlayback(); focusRegion('global'); });
  $('chart-collapse').addEventListener('click', () => {
    const willOpen = $('details').classList.contains('collapsed');
    if (willOpen) mobileAccordion('details');
    setChartCollapsed(!willOpen);
  });
  $('method-toggle').addEventListener('click', () => {
    const willOpen = $('method-panel').classList.contains('collapsed');
    if (willOpen) mobileAccordion('method');
    setMethodCollapsed(!willOpen);
  });
}
function renderSources() {
  $('sources').innerHTML = `<h2>地图说明</h2>
    <p><strong>研究方法：</strong>国家/行业把年度排放总量除以同年人口，形成人均排放，再用七级自然断点法分级，并用罗马数字 I—VII 表示由低到高的等级；温室气体直观呈现先把真实格网年排放总量乘以对应 GWP 因子，再除以随纬度变化的格网面积，并用固定八级 Viridis 阈值显示全球面积密度；城市热岛采用动态等面积法强度，按昼夜和八类指标分别展示。不同尺度指标并列比较，不直接等同或推断因果。</p>
    <p><strong>读图与单位：</strong>国家面使用人均排放 t CO2e/人/年，颜色越深人均排放越高；温室气体直观呈现使用面积密度 t CO2e/km²/年，颜色由深紫到亮黄表示密度升高；城市热岛单位为 °C，表示城市区与农村区的平均地表温度差，红色表示城市更暖，蓝色表示更冷。各模式灰色或透明均表示无数据，不补零、不外推。</p>
    <p><strong>数据来源：</strong>国家/行业与全球格网排放数据来自 EDGAR_2025_GHG；人口分母来自 World Bank WDI SP.POP.TOTL，并由 UN WPP 2024 补充中国台湾地区人口；热岛来自 9345 城八类 AMod2 等年度数据；底图为 OpenFreeMap Liberty。</p>
    <p><strong>国家/行业：</strong>EDGAR_2025_GHG（2025）GWP_100_AR5_GHG，1970—2024，含氟 1990—2024。原始 Gg 数值等于 kt；CH4×28、N2O×265；全部行业直接取 TOTALS BY COUNTRY，行业取 IPCC 2006。CO2bio 单独。EDGAR 2025 报告将苏丹与南苏丹合并列示为“Sudan and South Sudan”，本图按 SDN 合并统计单元为两国着同一色级，并用两国同年人口之和计算人均值。</p>
    <p><strong>人口分母：</strong>World Bank WDI SP.POP.TOTL，获取 ${esc(population.retrievedAt?.slice(0, 10))}，${population.counts.matchedEconomies} 个经济体；TWN 由 UN WPP 2024 官方 CSV 补充千人×1000。中华人民共和国四项同年完整才合计；EDGAR 将苏丹与南苏丹合并报告，使用 SDN 与 SSD 同年人口之和。</p>
    <p><strong>温室气体直观呈现（全球格网面积密度）：</strong>本地原始 TIF，3600×1800，0.1°，Float32，WGS84 经纬度，源单位 ton substance/cell/year，NoData=-9999；全部温室气体、化石 CO2、CH4、N2O 均有 1970—2024 共 55 年，按当前气体/年份读取。派生为面积密度与 8 级 Viridis PNG，不含原始 Float32 精度。</p>
    <p><strong>城市热岛强度：</strong>八类真实指标（AMod2、SMod2、Mod1、Mod2、SMyd1、Myd1、Myd2、SAT），每类均取动态等面积法强度，使用白天与夜间的年度平均值；2001—2020（Aqua 两指标从 2003 起），9345 城。单位为 °C：Version 2 CSV 已存储为带小数的浮点摄氏度温差，不再乘以 0.01；负温差直接显示为蓝色。</p>
    <p><strong>中文名称：</strong>9345 个城市按 WGS84 坐标匹配 GeoNames cities500 独立居民点（排除 PPLX 街区、按人口加权），优先采用 alternateNamesV2 中文别名；无别名时按 GeoNames ID 查询 Wikidata 中文标签，并保留来源与回退审计（GeoNames CC BY 4.0，Wikidata CC0），不是 CityInfo.xlsx 原始字段。${countryZhDocument.counts.mfaOfficial} 个国家统计单元采用中国外交部现行“国家（地区）”清单名称，中国使用“中华人民共和国”；${countryZhDocument.counts.territoryCommon} 个非建交清单中的非主权领地使用并单列标记中国通用译名；${countryZhDocument.counts.compositeUnits} 个 EDGAR 合并报告单元地图显示名为“苏丹”，EDGAR 报告名为“Sudan and South Sudan”。地图注记、国家与城市搜索、定位和数据详情共用同一中文名称对象。</p>
    <p><strong>底图与版图：</strong></p>
    <p><strong>1. 底图参照：</strong>底图无国界，仅供地理参照，不作国界表达。OpenFreeMap Liberty 以低饱和道路、水系、建筑、用地和中文国名注记提供地理参照；其自带的三组行政边界始终隐藏。国家分级专题还会隐藏 Liberty 的海岸、植被、水体和用地等冲突轮廓，避免出现第二套边界。</p>
    <p><strong>2. 国家分级：</strong>国家分级专题中，填色面与可见国界共用同一 GS(2016)1666号官方派生几何，点击命中也使用该几何；台湾、香港、澳门与大陆同色。GS(2016)1666号是来源标准地图的审图号；该几何用于全球小比例尺统计展示，不用于大比例尺边界判断，也不构成官方审图结论。</p>
    <p><strong>3. 南海诸岛与岛礁：</strong>九段线、钓鱼岛、赤尾屿和南海诸岛来自同一官方 SHP 包的附件并在各模式显示；同一附件还提供 455 条岛礁岸线。补充线和中文岛名标签始终位于专题层与 Liberty 图层之上，不会被栅格或城市点遮挡。</p>
    <p><strong>4. 天地图预留：</strong>前端仅保留默认关闭的天地图 WMTS 接入位，当前不请求天地图；支持换用天地图/自然资源部标准底图并标注审图号。启用时须自行配置有效浏览器端 token 并在控制台设置 Referer 域名白名单，不得把高权限或付费 API Key 明文写入仓库。</p>
    <p><strong>底图署名与许可：</strong>OpenFreeMap Liberty · © OpenMapTiles · © OpenStreetMap contributors；OpenStreetMap 数据采用 ODbL 许可。本工程于 2026-12-16 核验接入，在线底图版本随 OpenFreeMap 服务更新。</p>
    <div class="source-credit-rows">
      <p class="source-tag">作者：周熙 · 中国科学院地理科学与资源研究所</p>
      <p class="source-tag">技术与底图：MapLibre GL JS v5 Adaptive Globe · OpenFreeMap Liberty 无国界地理参照底图</p>
    </div>`;
}

function sectionFromLocation() { const h = location.hash.replace(/^#\/?/, ''); return h === 'emissions' || h === 'heat' ? h : null; }
function showLanding() {
  stopPlayback(); resetHoverCursor(); $('hint-modal').classList.remove('show'); $('landing').hidden = false; $('app').hidden = true;
  document.title = '双生热场——温室气体穹顶与城市局地热岛的多尺度交互图集';
}
async function ensureAppBoot() {
  if (appBootPromise) return appBootPromise;
  appBootPromise = (async () => {
    await loadCore(); renderSources();
    if (boundaryStatus.status !== 'blocked') console.warn('boundary status:', boundaryStatus.status);
    initMap();
    if (!map.isStyleLoaded()) await new Promise((resolve) => map.once('style.load', resolve));
  })().catch((error) => { appBootPromise = null; throw error; });
  return appBootPromise;
}
async function enterSection(section, push = true) {
  if (!['emissions', 'heat'].includes(section)) return;
  $('landing').hidden = true; $('app').hidden = false;
  document.title = section === 'emissions' ? '温室气体排放 · 双生热场' : '城市热岛强度 · 双生热场';
  if (push) history.pushState({ section }, '', '#/' + section);
  try {
    await ensureAppBoot(); maybeShowHint(push);
    await setMode(section === 'emissions' ? state.emissionView : 'heat');
    requestAnimationFrame(() => { fitHudPanels(); map.resize(); });
  } catch (error) { showError(error); }
}
async function start() {
  bindUi(); initHint();
  if (matchMedia('(max-width: 768px)').matches) {
    setPanelCollapsed(true);
    setChartCollapsed(true);
    setLegendCollapsed(true);
    setMethodCollapsed(true);
  }
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) navigator.serviceWorker.register(assetUrl('sw.js'), { scope: assetUrl('./') }).catch(() => {});
  $('enter-emissions').addEventListener('click', () => enterSection('emissions'));
  $('enter-heat').addEventListener('click', () => enterSection('heat'));
  window.addEventListener('popstate', () => { const section = sectionFromLocation(); if (section) enterSection(section, false); else showLanding(); });
  const initial = sectionFromLocation(); if (initial) await enterSection(initial, false); else showLanding();
}
start();
