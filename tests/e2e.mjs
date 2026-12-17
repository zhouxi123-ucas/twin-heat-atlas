import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = process.env.MAP_TEST_URL || 'http://127.0.0.1:4173/';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const SHOTS = path.join(ROOT, 'work', 'screenshots'); fs.mkdirSync(SHOTS, { recursive: true });
const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'] });
const results = [];
function check(name, condition, detail = '') { results.push({ name, ok: !!condition, detail }); console.log(`${condition ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`); }
function attach(page, bucket) {
  page.on('console', (msg) => { if (msg.type() === 'error') bucket.consoleErrors.push(msg.text()); });
  page.on('pageerror', (error) => bucket.pageErrors.push(error.message));
  page.on('response', (response) => { if (response.status() >= 400) bucket.httpErrors.push(`${response.status()} ${response.url()}`); });
  page.on('requestfailed', (request) => {
    const reason = request.failure()?.errorText || '';
    // MapLibre 快速跳转/切层时会主动取消过时的底图瓦片请求；取消不是 404 或加载失败。
    if (reason === 'net::ERR_ABORTED') bucket.aborted = (bucket.aborted || 0) + 1;
    else bucket.failed.push(`${request.url()} ${reason}`);
  });
}

const desktop = { consoleErrors: [], pageErrors: [], httpErrors: [], failed: [] };
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN', deviceScaleFactor: 1 });
const page = await context.newPage(); attach(page, desktop);
const networkCdp = await context.newCDPSession(page); await networkCdp.send('Network.enable');
const cdpRequestUrls = new Map(), cdpResponseBytes = new Map();
networkCdp.on('Network.responseReceived', (event) => cdpRequestUrls.set(event.requestId, event.response.url));
networkCdp.on('Network.loadingFinished', (event) => { const url = cdpRequestUrls.get(event.requestId); if (url) cdpResponseBytes.set(event.requestId, { url, bytes: event.encodedDataLength }); });
const initialNetworkResponses = [];
page.on('response', (response) => { const length = Number(response.headers()['content-length']); if (response.status() >= 200 && response.status() < 400 && Number.isFinite(length)) initialNetworkResponses.push({ url: response.url(), length }); });
const openFreeMapResponses = []; page.on('response', (r) => { if (r.url().startsWith('https://tiles.openfreemap.org/')) openFreeMapResponses.push({ url: r.url(), status: r.status() }); });
const terrainResponses = []; page.on('response', (r) => { if (r.url().includes('elevation-tiles-prod/terrarium/')) terrainResponses.push({ url: r.url(), status: r.status() }); });
const naturalEarthResponses = []; page.on('response', (r) => { if (r.url().includes('/natural_earth/')) naturalEarthResponses.push({ url: r.url(), status: r.status() }); });
const tiandituResponses = []; page.on('response', (r) => { if (/tianditu\.gov\.cn/i.test(r.url())) tiandituResponses.push({ url: r.url(), status: r.status() }); });
await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
const landingText = await page.locator('#landing').innerText();
check('首页首屏展示放大的标题、精确核心问题、空间范围与时间跨度，且不再出现“选项一/二”', await page.locator('#landing').isVisible() && landingText.includes('双生热场') && landingText.includes('温室气体穹顶与城市局地热岛的多尺度交互图集') && landingText.includes('核心问题') && landingText.includes('不同国家、行业和气体的温室气体排放呈现怎样的全球分布与时空变化') && landingText.includes('全球 9345 个城市的昼间与夜间热岛强度') && landingText.includes('在不同指标和年份间存在哪些差异') && !landingText.includes('同一片天空下') && !landingText.includes('相互映照') && landingText.includes('空间范围') && landingText.includes('219 个国家/地区统计单元') && landingText.includes('9345 个城市') && landingText.includes('时间跨度') && landingText.includes('1970—2024') && landingText.includes('2001—2020') && landingText.includes('中国科学院大学《现代地图学》课程作品') && !landingText.includes('选项一') && !landingText.includes('选项二') && landingText.includes('温室气体排放') && landingText.includes('城市热岛强度') && await page.locator('#app').isHidden());
check('首页两个入口说明明确年份边界、指标和可查看内容', landingText.includes('覆盖 1970—2024 年（含氟气体自 1990 年起）') && landingText.includes('七级自然断点专题图（I—VII）') && landingText.includes('全部温室气体、化石燃料二氧化碳、甲烷和氧化亚氮的全球格网面积密度') && landingText.includes('覆盖 2001—2020 年，具体年份因指标而异') && landingText.includes('切换八类指标及昼间/夜间') && landingText.includes('点击城市可查看 2001—2020 年逐年变化折线') && !landingText.includes('点击城市可查看逐年序列') && !landingText.includes('城市面积、气候区和逐年序列') && !landingText.includes('温室气体栅格年际演进') && !landingText.includes('八类城市热岛指标、昼夜独立对比'));
check('首页“图集说明”限定图集呈现内容与比较边界', landingText.includes('图集说明') && !landingText.includes('研究意义与可解决的问题') && !landingText.includes('从排放到热暴露') && landingText.includes('为什么同时研究两个“热场”') && !landingText.includes('减缓关注从源头减少温室气体排放') && !landingText.includes('适应关注通过城市降温、遮阴、绿地和热健康防护等措施') && landingText.includes('本图集用国家、行业和气体统计呈现排放来源、构成及变化') && landingText.includes('物理含义、时空尺度和政策用途不同') && landingText.includes('图集并列展示，不据此推断因果关系') && !landingText.includes('全球尺度、长期累积的减缓问题') && !landingText.includes('局地尺度、直接影响居民热暴露的适应问题') && landingText.includes('本图集可以解决') && landingText.includes('识别不同国家和行业温室气体的排放特征与长期变化。') && !landingText.includes('识别不同国家、气体和行业的排放特征与长期变化。') && landingText.includes('为国家和行业排放来源筛查、城市热环境诊断与降温措施选址提供可追溯信息') && landingText.includes('如何正确读图') && landingText.includes('国家面按人均排放作七级自然断点着色（各选择动态断点）') && landingText.includes('温室气体直观呈现使用全球格网面积密度，颜色越亮表示单位面积年排放量越高') && !landingText.includes('D281 栅格按面积密度分级') && landingText.includes('城市热岛强度以 0 °C 为临界，红色表示城市比农村更暖') && !landingText.includes('农村背景') && landingText.includes('灰色或透明表示该对象、气体或年份无数据') && landingText.includes('周熙') && landingText.includes('中国科学院地理科学与资源研究所'));
const landingBottom = (await page.locator('.landing-foot').innerText()).replace(/\s+/g, ' ').trim();
check('首页最下方改为完整作品名称', landingBottom === '双生热场 温室气体穹顶与城市局地热岛的多尺度交互图集' && !landingText.includes('真实数据 · 可追溯预处理'), landingBottom);
const landingLayout = await page.evaluate(() => {
  const box = (sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, center: (r.left + r.right) / 2 }; };
  const grid = document.querySelector('.research-grid'), articles = [...grid.children].map((item) => { const r = item.getBoundingClientRect(); return { left: r.left, top: r.top, width: r.width, height: r.height }; });
  return {
    orbit: !!document.querySelector('.landing-orbit'), topline: !!document.querySelector('.landing-topline'), diagram: !!document.querySelector('.field-diagram'), lobes: document.querySelectorAll('.thermal-lobe').length,
    options: box('.landing-options'), research: box('.landing-research'), colophon: box('.landing-colophon'), author: box('.landing-author'), foot: box('.landing-foot'),
    researchColumns: getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length, articles, viewportCenter: innerWidth / 2,
    authorAlign: getComputedStyle(document.querySelector('.landing-author')).textAlign, footAlign: getComputedStyle(document.querySelector('.landing-foot')).textAlign,
  };
});
check('首页右上双热区图片及旧封面装饰均已删除', !landingLayout.orbit && !landingLayout.topline && !landingLayout.diagram && landingLayout.lobes === 0, JSON.stringify({ orbit: landingLayout.orbit, topline: landingLayout.topline, diagram: landingLayout.diagram, lobes: landingLayout.lobes }));
check('“图集说明”单独占通栏，内部三竖栏等高并列', landingLayout.research.top > landingLayout.options.bottom && landingLayout.researchColumns === 3 && landingLayout.articles.length === 3 && landingLayout.articles.every((item) => Math.round(item.top) === Math.round(landingLayout.articles[0].top) && item.height >= 130) && landingLayout.articles[0].left < landingLayout.articles[1].left && landingLayout.articles[1].left < landingLayout.articles[2].left, JSON.stringify({ columns: landingLayout.researchColumns, articles: landingLayout.articles }));
check('作者署名和完整作品名称位于首页最底部并共同居中', landingLayout.colophon.top > landingLayout.research.bottom && landingLayout.foot.top > landingLayout.author.bottom && landingLayout.authorAlign === 'center' && landingLayout.footAlign === 'center' && Math.abs(landingLayout.author.center - landingLayout.viewportCenter) < 2 && Math.abs(landingLayout.foot.center - landingLayout.viewportCenter) < 2 && landingLayout.foot.bottom > landingLayout.author.bottom, JSON.stringify({ author: landingLayout.author, foot: landingLayout.foot, center: landingLayout.viewportCenter }));
await page.locator('#enter-emissions').click();
await page.waitForFunction(() => window.__map && window.__map.isStyleLoaded(), null, { timeout: 45000 });
await page.waitForFunction(() => window.__map.getLayer('country-fill'), null, { timeout: 45000 });
await page.waitForFunction(() => window.__map.loaded(), null, { timeout: 45000 }).catch(() => {});
await page.waitForFunction(() => document.querySelector('#mode-status')?.textContent.includes('自然断点七级'), null, { timeout: 30000 });
const onboardingVisible = await page.locator('#hint-modal').evaluate((el) => getComputedStyle(el).display !== 'none');
const guideText = await page.locator('#hint-modal').innerText();
await page.locator('#hint-go').click();
const projection = await page.evaluate(() => ({ type: window.__map.getProjection?.().type || window.__map.transform?.camera?.projection || null, version: window.__map.version || null, layers: window.__map.getStyle().layers.map((x) => x.id), styleName: window.__map.getStyle().name, metadata: window.__map.getStyle().metadata, sources: window.__map.getStyle().sources }));
check('从首页进入后自动弹出与当前界面同步的三步读图指南', onboardingVisible && guideText.includes('读图指南') && guideText.includes('先看尺度，再读颜色') && guideText.includes('按下面三步读图') && !guideText.includes('按下面四步读图') && !guideText.includes('先读图例再看地图') && guideText.includes('“温室气体排放”为 1970—2024') && guideText.includes('“城市热岛强度”为 2001—2020') && guideText.includes('并可勾选“直接显示热岛强度（不聚合）”查看全球城市热岛强度。') && !guideText.includes('查看全部单个城市') && guideText.includes('搜索或点击对象') && !guideText.includes('苏丹与南苏丹的 EDGAR 合并报告单元') && guideText.includes('支持Ctrl+滚轮或双指缩放、拖动 Globe，“复位视图”可回到全球。') && guideText.includes('操作时间与视图') && guideText.includes('开始读图') && await page.locator('#hint-modal').evaluate((el) => getComputedStyle(el).display === 'none') && await page.evaluate(() => localStorage.getItem('eeh_hint_seen') === '1'));
check('MapLibre 版本为 v5', String(projection.version || '').startsWith('5.'), JSON.stringify(projection.version));
check('Globe 明确启用', String(projection.type).toLowerCase().includes('globe'), JSON.stringify(projection.type));
check('OpenFreeMap Liberty 低饱和地理参照底图已加载，Natural Earth、AWS Terrarium 与天地图请求均为 0', openFreeMapResponses.some((r) => r.url === 'https://tiles.openfreemap.org/styles/liberty') && openFreeMapResponses.length >= 4 && openFreeMapResponses.every((r) => r.status >= 200 && r.status < 400) && terrainResponses.length === 0 && naturalEarthResponses.length === 0 && tiandituResponses.length === 0 && ['openmaptiles', 'country-fill'].every((x) => x in (projection.sources || {})) && !('ne2_shaded' in (projection.sources || {})), `openFreeMap=${openFreeMapResponses.length}; terrain=${terrainResponses.length}; naturalEarth=${naturalEarthResponses.length}; tianditu=${tiandituResponses.length}; sources=${Object.keys(projection.sources || {}).join(',')}`);
const figureGround = await page.evaluate(() => {
  const m = window.__map;
  return {
    background: m.getPaintProperty('background', 'background-color'),
    naturalEarthLayer: !!m.getLayer('natural_earth'),
    naturalEarthSource: 'ne2_shaded' in (m.getStyle().sources || {}),
    water: m.getPaintProperty('water', 'fill-color'),
    park: m.getPaintProperty('park', 'fill-color'),
    road: m.getPaintProperty('road_minor', 'line-color'),
    boundariesHidden: ['boundary_2', 'boundary_3', 'boundary_disputed'].every((id) => (m.getLayoutProperty(id, 'visibility') || 'visible') === 'none'),
    label: m.getPaintProperty('label_country_1', 'text-color'),
    labelHalo: m.getPaintProperty('label_country_1', 'text-halo-color'),
    worldCopies: m.getRenderWorldCopies?.(),
  };
});
check('图底分离：底图低饱和深蓝灰、无 Natural Earth、Liberty 边界隐藏、图名浅色', figureGround.background === '#0b1622' && !figureGround.naturalEarthLayer && !figureGround.naturalEarthSource && figureGround.boundariesHidden && figureGround.water === '#112533' && figureGround.park === '#182a31' && figureGround.road === '#263844' && figureGround.label === '#d6e1e7' && figureGround.labelHalo === '#0b1622' && figureGround.worldCopies === false, JSON.stringify(figureGround));
const hoverAudit = await page.evaluate(async () => {
  const m = window.__map, original = m.queryRenderedFeatures.bind(m), durations = [];
  m.queryRenderedFeatures = (...args) => { const started = performance.now(), result = original(...args); durations.push(performance.now() - started); return result; };
  const eventsPerRound = 30, rounds = 12, warmupRounds = 2;
  for (let round = 0; round < rounds; round++) {
    for (let i = 0; i < eventsPerRound; i++) m.fire('mousemove', { point: { x: 430 + i % 36, y: 310 + i % 24 }, originalEvent: {} });
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }
  m.queryRenderedFeatures = original;
  const measured = durations.slice(warmupRounds).sort((a, b) => a - b);
  return { events: eventsPerRound * rounds, calls: durations.length, measuredCalls: measured.length, medianMs: measured[Math.floor(measured.length / 2)] || 0, p90Ms: measured[Math.floor(measured.length * 0.9)] || 0 };
});
check('连续悬停事件按动画帧合并，热身后要素查询中位数与 P90 均 <16 ms', hoverAudit.events === 360 && hoverAudit.calls === 12 && hoverAudit.measuredCalls === 10 && hoverAudit.medianMs < 16 && hoverAudit.p90Ms < 16, JSON.stringify(hoverAudit));
const libertyPolicy = await page.evaluate(() => {
  const m = window.__map, layers = m.getStyle().layers, ids = layers.map((x) => x.id);
  const boundaryLayers = layers.filter((x) => x['source-layer'] === 'boundary');
  const symbolLayers = layers.filter((x) => x.type === 'symbol');
  const localLineLayers = layers.filter((x) => x.source === 'country-fill' && x.type === 'line');
  return {
    boundaryLayers: boundaryLayers.map((x) => ({ id: x.id, visibility: m.getLayoutProperty(x.id, 'visibility') || 'visible' })),
    symbolLayers: symbolLayers.map((x) => ({ id: x.id, source: x.source, visibility: m.getLayoutProperty(x.id, 'visibility') || 'visible' })),
    countryLabelText: ['label_country_1', 'label_country_2', 'label_country_3'].map((id) => ({ id, hasChina: JSON.stringify(m.getLayoutProperty(id, 'text-field')).includes('中华人民共和国'), hasUsa: JSON.stringify(m.getLayoutProperty(id, 'text-field')).includes('美国'), hasFrance: JSON.stringify(m.getLayoutProperty(id, 'text-field')).includes('法国') })),
    countryLabelFilters: ['label_country_1', 'label_country_2', 'label_country_3'].map((id) => JSON.stringify(m.getFilter(id))),
    order: ids,
    localLineLayers: localLineLayers.map((x) => x.id),
    hasOfficialOverlay: ids.some((id) => id.startsWith('official-boundary-') || id === 'country-fill-outline'),
    countryOutline: m.getLayoutProperty('official-country-outline', 'visibility') || 'visible',
    supplementsVisible: ['official-nine-dash-line', 'official-island-shoreline', 'official-island-labels'].every((id) => (m.getLayoutProperty(id, 'visibility') || 'visible') !== 'none'),
    baseConflictHidden: ['water', 'park', 'landcover_wood', 'landuse_residential'].every((id) => (m.getLayoutProperty(id, 'visibility') || 'visible') === 'none'),
  };
});
const boundaryOrderOk = ['boundary_3', 'boundary_2', 'boundary_disputed'].every((id) => libertyPolicy.order.indexOf(id) > libertyPolicy.order.indexOf('country-fill'));
check('Liberty 所有行政边界隐藏，Liberty 符号仅三个国名注记层显示并改用官方中文名称', libertyPolicy.boundaryLayers.length === 3 && libertyPolicy.boundaryLayers.every((x) => x.visibility === 'none') && libertyPolicy.symbolLayers.length > 20 && libertyPolicy.symbolLayers.filter((x) => x.source === 'openmaptiles' && x.visibility !== 'none').map((x) => x.id).sort().join(',') === 'label_country_1,label_country_2,label_country_3' && libertyPolicy.countryLabelText.every((x) => x.hasChina && x.hasUsa && x.hasFrance) && libertyPolicy.countryLabelFilters.every((filter) => filter.includes('TW') && filter.includes('HK') && filter.includes('MO')) && libertyPolicy.symbolLayers.some((x) => x.id === 'label_state' && x.visibility === 'none'), JSON.stringify({ boundaries: libertyPolicy.boundaryLayers, visibleOpenMap: libertyPolicy.symbolLayers.filter((x) => x.source === 'openmaptiles' && x.visibility !== 'none'), labels: libertyPolicy.countryLabelText }));
check('方案 A：国界与填色共用官方派生面，冲突的 Liberty 陆海轮廓隐藏，九段线与岛礁标注显示', boundaryOrderOk && !libertyPolicy.hasOfficialOverlay && libertyPolicy.localLineLayers.join(',') === 'official-country-outline' && libertyPolicy.countryOutline === 'visible' && libertyPolicy.baseConflictHidden && libertyPolicy.supplementsVisible, JSON.stringify({ order: libertyPolicy.order.slice(-12), localLines: libertyPolicy.localLineLayers, outline: libertyPolicy.countryOutline, supplements: libertyPolicy.supplementsVisible, baseConflictHidden: libertyPolicy.baseConflictHidden }));
check('Natural Earth 与 AWS Terrarium 地形图层及数据源已彻底移除', await page.locator('#terrain-toggle').count() === 0 && !projection.layers.includes('terrain-hillshade') && !projection.layers.includes('natural_earth') && !('aws-terrain' in (projection.sources || {})) && !('ne2_shaded' in (projection.sources || {})) && terrainResponses.length === 0 && naturalEarthResponses.length === 0);
const initialText = await page.locator('#panel').innerText();
const removedUi = await page.evaluate(() => { const h = document.querySelector('#hud-title')?.innerText || ''; return { oldAuthor: document.body.innerText.includes('现代地图学课程作业作者'), standardsButton: !!document.querySelector('#open-standards'), standardsDialog: !!document.querySelector('#standards-dialog'), approval: !!document.querySelector('.approval-banner'), backButton: !!document.querySelector('#back-home'), headerText: h, chartTitle: document.querySelector('.chart-title')?.textContent || '', chartSubtitleCount: document.querySelectorAll('.chart-subtitle').length, newAuthor: h.includes('周熙') && h.includes('中国科学院地理科学与资源研究所') }; });
check('地图左上角保留作品信息与返回首页选项，整行年份已移出页眉，数据详情副标题已直接删除', !removedUi.oldAuthor && !removedUi.standardsButton && !removedUi.standardsDialog && !removedUi.approval && removedUi.backButton && removedUi.newAuthor && removedUi.headerText.includes('双生热场') && removedUi.headerText.includes('温室气体穹顶与城市局地热岛') && !removedUi.headerText.includes('1970—2024') && !removedUi.headerText.includes('2001—2020') && removedUi.headerText.includes('温室气体排放') && removedUi.headerText.includes('返回首页') && removedUi.chartTitle === '数据详情' && removedUi.chartSubtitleCount === 0, JSON.stringify(removedUi));
const modeTabLabels = (await page.locator('.mode-tab').allInnerTexts()).map((label) => label.replace(/\s+/g, ' ').trim());
check('顶部模式选择旁分别显示时间跨度', modeTabLabels.join('|') === '温室气体排放 1970—2024|城市热岛强度 2001—2020', modeTabLabels.join('|'));
const emissionSubtabLabels = (await page.locator('.emission-subtab').allInnerTexts()).map((label) => label.trim());
check('排放模式二级选项改为“温室气体分级专题”和“温室气体直观呈现”', emissionSubtabLabels.join('|') === '温室气体分级专题|温室气体直观呈现' && !emissionSubtabLabels.join('|').includes('国家与行业') && !emissionSubtabLabels.join('|').includes('全球温室气体直观呈现'), emissionSubtabLabels.join('|'));
const hud = await page.evaluate(() => { const box = (sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return { x: r.x, y: r.y, right: r.right, bottom: r.bottom, width: r.width, height: r.height }; }; return { viewport: [innerWidth, innerHeight], map: box('#map'), title: box('#hud-title'), controls: box('.hud-controls'), legend: box('.hud-legend'), time: box('.hud-time'), method: box('#method-panel'), chart: box('#details') }; });
check('参考站同款全屏地图与五块悬浮 HUD 布局成立', hud.map.width === hud.viewport[0] && hud.map.height === hud.viewport[1] && hud.title.x < 30 && hud.title.y < 30 && hud.controls.right > hud.viewport[0] - 30 && hud.controls.y < 30 && hud.legend.x < 30 && hud.time.bottom > hud.viewport[1] - 30 && hud.method.bottom > hud.viewport[1] - 30);
const regionLabels = (await page.locator('.region-btn').allInnerTexts()).map((x) => x.trim());
const regionBarBox = await page.locator('#region-bar').boundingBox();
check('放大的顶部栏按中国、全球、亚洲、欧洲、北美洲、南美洲、非洲、大洋洲排列', regionLabels.join('|') === '中国|全球|亚洲|欧洲|北美洲|南美洲|非洲|大洋洲' && await page.locator('.region-btn.active').getAttribute('data-region') === 'global' && regionBarBox.width >= 650 && (await page.locator('.region-btn').first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize))) >= 11, `${regionLabels.join('|')} · ${regionBarBox.width}px`);
await page.locator('#country-opacity').evaluate((el) => { el.value = '0.55'; el.dispatchEvent(new Event('input', { bubbles: true })); });
const fillOpacity = await page.evaluate(() => window.__map.getPaintProperty('country-fill', 'fill-opacity'));
check('国家分级填色透明度可独立调整并更新 fill-opacity', JSON.stringify(fillOpacity).includes('0.55') && (await page.locator('#country-opacity-output').innerText()) === '55%', JSON.stringify(fillOpacity));
const legendRows = await page.locator('#legend .legend-grid .legend-row').evaluateAll((rows) => rows.map((row) => Math.round(row.getBoundingClientRect().top)));
const countryLegendMeaning = await page.locator('#legend').innerText();
const countryLegendLevels = await page.locator('#legend .legend-level').allInnerTexts();
check('动态图例单列竖行，标明七级罗马数字、人均单位、颜色含义与无数据规则', legendRows.length === 7 && new Set(legendRows).size === legendRows.length && countryLegendLevels.join('|') === 'I|II|III|IV|V|VI|VII' && countryLegendMeaning.includes('t CO2e / 人 / 年') && countryLegendMeaning.includes('颜色越深表示人均排放越高') && countryLegendMeaning.includes('灰色：无数据或人口分母缺失') && countryLegendMeaning.includes('自然断点法分为七级'), `${countryLegendLevels.join('|')} · ${countryLegendMeaning.slice(0, 180)}`);
await page.locator('.method-toggle').click();
const methodExpanded = await page.locator('#sources').evaluate((el) => ({ display: getComputedStyle(el).display, text: el.innerText }));
check('“地图说明”已精简合并，包含方案 A 版图口径、ODbL 与来源年份', methodExpanded.display !== 'none' && (await page.locator('#method-toggle').innerText()).includes('地图说明') && methodExpanded.text.includes('地图说明') && methodExpanded.text.includes('研究方法：') && methodExpanded.text.includes('数据来源：') && methodExpanded.text.includes('读图与单位：') && !methodExpanded.text.includes('可解决的问题：') && !methodExpanded.text.includes('D281') && methodExpanded.text.includes('温室气体直观呈现（全球格网面积密度）：') && methodExpanded.text.includes('中文名称：') && !methodExpanded.text.includes('城市中文名：') && !methodExpanded.text.includes('国家中文名与中文搜索：') && !methodExpanded.text.includes('国家统计分级几何：') && !methodExpanded.text.includes('147,779') && methodExpanded.text.includes('底图与版图：') && methodExpanded.text.includes('1. 底图参照：') && methodExpanded.text.includes('底图无国界，仅供地理参照，不作国界表达') && methodExpanded.text.includes('自带的三组行政边界始终隐藏') && methodExpanded.text.includes('避免出现第二套边界') && methodExpanded.text.includes('2. 国家分级：') && methodExpanded.text.includes('填色面与可见国界共用同一 GS(2016)1666号官方派生几何') && methodExpanded.text.includes('GS(2016)1666号是来源标准地图的审图号') && methodExpanded.text.includes('3. 南海诸岛与岛礁：') && methodExpanded.text.includes('九段线、钓鱼岛、赤尾屿和南海诸岛来自同一官方 SHP 包的附件并在各模式显示') && methodExpanded.text.includes('455 条岛礁岸线') && methodExpanded.text.includes('不会被栅格或城市点遮挡') && methodExpanded.text.includes('4. 天地图预留：') && methodExpanded.text.includes('当前不请求天地图') && methodExpanded.text.includes('支持换用天地图/自然资源部标准底图并标注审图号') && methodExpanded.text.includes('Referer 域名白名单') && methodExpanded.text.includes('台湾、香港、澳门与大陆同色') && methodExpanded.text.includes('不构成官方审图结论') && !methodExpanded.text.includes('不绘制国界线或轮廓') && methodExpanded.text.includes('OpenFreeMap Liberty') && methodExpanded.text.includes('中国外交部') && methodExpanded.text.includes('ODbL') && methodExpanded.text.includes('2026-12-16') && methodExpanded.text.includes('周熙 · 中国科学院地理科学与资源研究所') && !methodExpanded.text.includes('中国外交部官方国家中文名') && !methodExpanded.text.includes('中文国家与城市搜索定位') && !/AWS|Terrarium|地形晕渲|Natural Earth|geoBoundaries/.test(methodExpanded.text));
const methodLayout = await page.evaluate(() => {
  const panel = document.querySelector('#method-panel'), card = document.querySelector('#sources'), header = document.querySelector('#hud-title'), pr = panel.getBoundingClientRect(), hr = header.getBoundingClientRect(), style = getComputedStyle(card);
  card.scrollTop = card.scrollHeight;
  const bottomReached = card.scrollTop + card.clientHeight >= card.scrollHeight - 2;
  card.scrollTop = 0;
  return { panel: { left: pr.left, right: pr.right, top: pr.top, bottom: pr.bottom, width: pr.width }, headerBottom: hr.bottom, card: { clientWidth: card.clientWidth, scrollWidth: card.scrollWidth, clientHeight: card.clientHeight, scrollHeight: card.scrollHeight }, fontSize: parseFloat(style.fontSize), lineHeight: parseFloat(style.lineHeight), overflowY: style.overflowY, bottomReached, viewport: [innerWidth, innerHeight] };
});
check('桌面“地图说明”展开面板完整显示、字号可读且可纵向滚动到底', methodLayout.panel.width >= 640 && methodLayout.panel.left >= 0 && methodLayout.panel.right <= methodLayout.viewport[0] && methodLayout.panel.top >= methodLayout.headerBottom && methodLayout.panel.bottom <= methodLayout.viewport[1] && methodLayout.card.scrollWidth <= methodLayout.card.clientWidth + 1 && methodLayout.card.scrollHeight > methodLayout.card.clientHeight && methodLayout.fontSize >= 12 && methodLayout.lineHeight >= 20 && methodLayout.overflowY === 'auto' && methodLayout.bottomReached, JSON.stringify(methodLayout));
const sourceCreditRows = await page.locator('#sources .source-credit-rows .source-tag').evaluateAll((rows) => rows.map((row) => { const rect = row.getBoundingClientRect(); return { text: row.innerText, top: rect.top, bottom: rect.bottom }; }));
check('地图说明中的作者署名与技术底图信息分两行展示', sourceCreditRows.length === 2 && sourceCreditRows[0].text.startsWith('作者：周熙') && sourceCreditRows[1].text.startsWith('技术与底图：MapLibre GL JS v5 Adaptive Globe · OpenFreeMap Liberty') && sourceCreditRows[0].bottom < sourceCreditRows[1].top, JSON.stringify(sourceCreditRows));
await page.locator('.method-toggle').click();
const preSelection = await page.locator('#details').innerText();
check('点击前详情不列国家名称，仅提示点击或搜索查看', preSelection.includes('尚未选择国家') && !preSelection.includes('中华人民共和国') && await page.locator('#details .rank-item').count() === 0, preSelection.slice(0, 150));
await page.locator('#play-btn').click();
await page.waitForFunction(() => document.querySelector('#year-output')?.textContent !== '2024', null, { timeout: 10000 });
const playbackYear = await page.locator('#year-output').innerText();
await page.locator('#play-btn').click();
check('底部时间轴播放/暂停由真实年份控件驱动', playbackYear === '1970' && await page.locator('#play-btn').getAttribute('aria-label') === '播放年份', playbackYear);
await page.locator('#year-slider').evaluate((el) => { el.value = '2024'; el.dispatchEvent(new Event('input', { bubbles: true })); });
await page.waitForFunction(() => document.querySelector('#mode-status')?.textContent.includes('2024'), null, { timeout: 20000 });
const regionChecks = [];
for (const key of ['china', 'global', 'asia', 'europe', 'north-america', 'south-america', 'africa', 'oceania']) {
  await page.locator(`.region-btn[data-region="${key}"]`).click();
  await page.waitForFunction((key) => document.querySelector('.region-btn.active')?.dataset.region === key, key);
  await page.waitForTimeout(key === 'global' || key === 'asia' ? 1000 : 850);
  regionChecks.push({ key, active: await page.locator('.region-btn.active').getAttribute('data-region'), ...(await page.evaluate(() => ({ center: window.__map.getCenter().toArray(), zoom: window.__map.getZoom() }))) });
}
const regionByKey = Object.fromEntries(regionChecks.map((item) => [item.key, item]));
check('八个顶部区域按钮均驱动 Globe 相机聚焦到对应区域', regionChecks.length === 8 && regionChecks.every((x) => x.active === x.key) && regionByKey.china.center[0] > 90 && regionByKey.china.center[0] < 120 && regionByKey.global.zoom < 1.4 && regionByKey.asia.center[0] > 55 && regionByKey.asia.center[0] < 130 && regionByKey.europe.center[0] > -10 && regionByKey.europe.center[0] < 35 && regionByKey['north-america'].center[0] < -75 && regionByKey['south-america'].center[0] < -35 && regionByKey.africa.center[0] > 0 && regionByKey.oceania.center[0] > 125, JSON.stringify(regionChecks));
const choropleth = await page.evaluate(() => {
  const m = window.__map, layer = m.getStyle().layers.find((x) => x.id === 'country-fill');
  const features = m.querySourceFeatures('country-fill');
  return {
    layerType: layer?.type,
    classValues: [...new Set(features.map((f) => f.properties.class))].sort((a, b) => a - b),
    legend: document.querySelector('#legend').innerText,
    levels: [...document.querySelectorAll('#legend .legend-level')].map((el) => el.textContent),
    swatchCount: document.querySelectorAll('#legend .legend-swatch').length,
    colorExpr: layer?.paint?.['fill-color'],
  };
});
check('温室气体分级专题使用国家面分级图而非点符号', choropleth.layerType === 'fill' && Array.isArray(choropleth.colorExpr) && choropleth.colorExpr[0] === 'match' && choropleth.swatchCount === 8, choropleth.layerType);
check('自然断点法分为七级，以 I—VII 标注并显示七组动态断点', [0,1,2,3,4,5,6].every((c) => choropleth.classValues.includes(c)) && choropleth.classValues.every((c) => c >= -1 && c <= 6) && choropleth.legend.includes('自然断点法分为七级') && choropleth.levels.join('|') === 'I|II|III|IV|V|VI|VII' && (choropleth.legend.split('断点：')[1]?.split('。')[0].split('/').length === 7), JSON.stringify(choropleth.classValues));
const initialTransfer = await page.evaluate(() => performance.getEntriesByType('resource').reduce((s, r) => s + (r.transferSize || r.encodedBodySize || 0), 0));
const initialHeaderTransfer = [...new Map(initialNetworkResponses.map((r) => [r.url, r])).values()].reduce((sum, r) => sum + r.length, 0);
const initialEncodedTransfer = [...cdpResponseBytes.values()].reduce((sum, item) => sum + item.bytes, 0);
check('进入排放模式后的真实网络传输 ≤ 10 MB（官方 SHP、MapLibre 与 Liberty 首屏资源）', initialTransfer <= 10 * 1024 * 1024 && initialEncodedTransfer <= 10 * 1024 * 1024, `performance=${(initialTransfer / 1024 / 1024).toFixed(2)} MB, Network.loadingFinished=${(initialEncodedTransfer / 1024 / 1024).toFixed(2)} MB, content-length=${(initialHeaderTransfer / 1024 / 1024).toFixed(2)} MB`);

// 点击 Liberty 上实际渲染的中国多边形，而不是调用应用内部选择函数。
await page.evaluate(() => window.__map.jumpTo({ center: [110, 36], zoom: 3.2 }));
await page.waitForTimeout(1800);
const chinaLabelPoint = await page.evaluate(() => window.__map.project([105, 35]));
const canvas = await page.locator('#map canvas').boundingBox();
if (chinaLabelPoint) await page.mouse.move(canvas.x + chinaLabelPoint.x, canvas.y + chinaLabelPoint.y);
await page.waitForTimeout(350);
const hoverCountry = await page.evaluate(() => ({ tooltipCount: document.querySelectorAll('#tooltip,.tooltip').length, detail: document.querySelector('#details').innerText }));
check('悬停不弹出光标提示，点击前详情仍未选择', hoverCountry.tooltipCount === 0 && !hoverCountry.detail.includes('中华人民共和国') && hoverCountry.detail.includes('尚未选择国家'), JSON.stringify(hoverCountry));
if (chinaLabelPoint) await page.mouse.click(canvas.x + chinaLabelPoint.x, canvas.y + chinaLabelPoint.y);
await page.waitForFunction(() => document.querySelector('#details')?.textContent.includes('中华人民共和国') && document.querySelector('#details')?.textContent.includes('人均排名'), null, { timeout: 20000 }).catch(() => {});
let detailText = await page.locator('#details').innerText();
check('地图上点击中国分级面并显示具体国家排放数字与罗马数字等级', !!chinaLabelPoint && detailText.includes('中华人民共和国') && detailText.includes('CHN+HKG+MAC+TWN') && /kt CO2e\/年/.test(detailText) && /自然断点分级等级：(I|II|III|IV|V|VI|VII)/.test(detailText), detailText.slice(0, 180));
check('详情由数据驱动且无 NaN/undefined', !/\bNaN\b|\bundefined\b/.test(detailText) && detailText.includes('人均排放') && detailText.includes('原始排放总量') && detailText.includes('该年气体构成') && detailText.includes('人均排放趋势'));
check('中国聚合说明包含四部分制图单元与口径边界', detailText.includes('CHN + HKG + MAC + TWN') && detailText.includes('不是官方国家统计总量'));
await page.locator('#chart-collapse').click();
const chartCollapsed = await page.locator('#detail-body').evaluate((el) => getComputedStyle(el).display === 'none');
await page.locator('#chart-collapse').click();
check('右下图表面板可收起并重新展开', chartCollapsed && await page.locator('#detail-body').evaluate((el) => getComputedStyle(el).display !== 'none'));
await page.screenshot({ path: path.join(SHOTS, 'desktop-country.png'), fullPage: false });
const breaksBeforeIndustry = await page.locator('#legend').innerText();
await page.locator('#industry-select').selectOption('1.A.1.a');
await page.waitForFunction(() => document.querySelector('#detail-body')?.textContent.includes('主要活动：电力和热力生产') && document.querySelector('#mode-status')?.textContent.includes('主要活动：电力和热力生产'), null, { timeout: 20000 });
const industryText = await page.locator('#details').innerText();
const industryOptions = await page.locator('#industry-select option').allInnerTexts();
check('行业使用本土化中文译名并删除“未明确指定”，切换后重算七级自然断点与详情等级', industryOptions.length === 38 && industryOptions.every((label) => !/未明确指定|Non-Specified/.test(label)) && industryText.includes('主要活动：电力和热力生产') && industryText.includes('人均排放') && /自然断点分级等级：(I|II|III|IV|V|VI|VII)/.test(industryText) && !industryText.includes('1.A.1.a') && !/\bNaN\b|\bundefined\b/.test(industryText) && industryOptions.slice(1).every((label) => !/^[0-9]|Main Activity|Manufacturing|Energy|Transport/i.test(label)) && await page.locator('#legend').innerText() !== breaksBeforeIndustry && await page.locator('#legend .legend-level').count() === 7, `${industryOptions.length - 1} industries`);
await page.locator('#industry-select').selectOption('all');
await page.waitForFunction(() => document.querySelector('#details')?.textContent.includes('全部行业（官方国家总计）'), null, { timeout: 20000 });
await page.locator('#gas-select').selectOption('co2');
await page.waitForFunction(() => document.querySelector('#mode-status')?.textContent.startsWith('化石燃料二氧化碳 · 2024') && document.querySelector('#mode-status')?.textContent.includes('自然断点七级'), null, { timeout: 20000 });
const co2Choropleth = await page.evaluate(() => ({ classes: [...new Set(window.__map.querySourceFeatures('country-fill').map((f) => f.properties.class))], levels: [...document.querySelectorAll('#legend .legend-level')].map((el) => el.textContent), breaks: document.querySelector('#legend').innerText.split('断点：')[1]?.split('。')[0].split('/').length }));
check('切换气体后重新执行七级自然断点并保留 I—VII 等级', [0,1,2,3,4,5,6].every((c) => co2Choropleth.classes.includes(c)) && co2Choropleth.classes.every((c) => c >= -1 && c <= 6) && co2Choropleth.levels.join('|') === 'I|II|III|IV|V|VI|VII' && co2Choropleth.breaks === 7, JSON.stringify(co2Choropleth));
await page.locator('#year-slider').evaluate((el) => { el.value = '1970'; el.dispatchEvent(new Event('input', { bubbles: true })); });
await page.waitForFunction(() => document.querySelector('#mode-status')?.textContent.startsWith('化石燃料二氧化碳 · 1970') && document.querySelector('#mode-status')?.textContent.includes('自然断点七级'), null, { timeout: 20000 });
const yearChoropleth = await page.evaluate(() => ({ classes: [...new Set(window.__map.querySourceFeatures('country-fill').map((f) => f.properties.class))], breaks: document.querySelector('#legend').innerText.split('断点：')[1]?.split('。')[0].split('/').length }));
check('切换年份后重新执行七级自然断点且不产生第八级', [0,1,2,3,4,5,6].every((c) => yearChoropleth.classes.includes(c)) && yearChoropleth.classes.every((c) => c >= -1 && c <= 6) && yearChoropleth.breaks === 7, JSON.stringify(yearChoropleth));
await page.locator('#gas-select').selectOption('ghg');
await page.locator('#year-slider').evaluate((el) => { el.value = '2024'; el.dispatchEvent(new Event('input', { bubbles: true })); });
await page.waitForFunction(() => document.querySelector('#mode-status')?.textContent.startsWith('全部温室气体 · 2024') && document.querySelector('#mode-status')?.textContent.includes('自然断点七级'), null, { timeout: 20000 });

// 中文国家搜索：只认中文别名，选择后飞行定位并在详情显示官方中文名。
await page.fill('#country-search-input', '法国');
await page.waitForFunction(() => document.querySelector('#country-search-results')?.innerText.includes('法国'), null, { timeout: 5000 });
const franceSuggestions = await page.locator('#country-search-results .search-result').allInnerTexts();
await page.keyboard.press('Enter');
await page.waitForFunction(() => document.querySelector('#detail-body h2')?.textContent === '法国', null, { timeout: 10000 });
await page.waitForTimeout(1100);
const franceSearch = await page.evaluate(() => ({ center: window.__map.getCenter().toArray(), value: document.querySelector('#country-search-input').value, heading: document.querySelector('#detail-body h2')?.textContent }));
check('国家搜索识别中文名称并在地图上定位到法国且详情显示中文', franceSuggestions.length === 1 && franceSuggestions[0] === '法国' && franceSearch.value === '法国' && franceSearch.heading === '法国' && franceSearch.center[0] > -5 && franceSearch.center[0] < 10 && franceSearch.center[1] > 42 && franceSearch.center[1] < 53, JSON.stringify(franceSearch));
await page.fill('#country-search-input', '中华人民共和国');
await page.waitForFunction(() => document.querySelector('#country-search-results')?.innerText.includes('中华人民共和国'), null, { timeout: 5000 });
await page.keyboard.press('Enter');
await page.waitForFunction(() => document.querySelector('#detail-body h2')?.textContent === '中华人民共和国', null, { timeout: 10000 });
await page.waitForTimeout(1100);
const chinaSearch = await page.evaluate(() => ({ center: window.__map.getCenter().toArray(), heading: document.querySelector('#detail-body h2')?.textContent }));
check('国家全称搜索“中华人民共和国”定位中国并在详情使用完整国名', chinaSearch.heading === '中华人民共和国' && chinaSearch.center[0] > 95 && chinaSearch.center[0] < 120 && chinaSearch.center[1] > 25 && chinaSearch.center[1] < 48, JSON.stringify(chinaSearch));
await page.fill('#country-search-input', '苏丹');
await page.waitForFunction(() => document.querySelector('#country-search-results')?.innerText.includes('苏丹'), null, { timeout: 5000 });
await page.keyboard.press('Enter');
await page.waitForFunction(() => document.querySelector('#detail-body h2')?.textContent === '苏丹和南苏丹', null, { timeout: 10000 });
await page.waitForFunction(() => document.querySelector('#detail-body')?.innerText.includes('SDN+SSD'), null, { timeout: 10000 });
await page.waitForTimeout(1100);
const sudanSearch = await page.evaluate(() => {
  const m = window.__map, source = m.getSource('country-fill'), features = source.serialize().data.features, sudan = features.find((f) => f.properties.code === 'SDN');
  const hits = [[32.5, 15.6], [31.5, 7.5]].map((coord) => m.queryRenderedFeatures(m.project(coord), { layers: ['country-fill'] }).map((f) => f.properties.code));
  const detail = document.querySelector('#detail-body')?.innerText || '';
  return { heading: document.querySelector('#detail-body h2')?.textContent, className: sudan?.properties.class, hits, combinedNote: detail.includes('Sudan and South Sudan') && detail.includes('SDN+SSD') && detail.includes('62,392,371'), center: m.getCenter().toArray() };
});
check('苏丹与南苏丹合并报告单元均可着色并明确合并人口口径', sudanSearch.heading === '苏丹和南苏丹' && Number.isInteger(sudanSearch.className) && sudanSearch.className >= 0 && sudanSearch.hits.every((codes) => codes.includes('SDN')) && sudanSearch.combinedNote && sudanSearch.center[0] > 22 && sudanSearch.center[0] < 39 && sudanSearch.center[1] > 9 && sudanSearch.center[1] < 23, JSON.stringify(sudanSearch));
await page.locator('#back-home').click();
const returnedHome = await page.locator('#landing').isVisible() && await page.locator('#app').isHidden();
await page.locator('#enter-emissions').click();
await page.waitForFunction(() => document.querySelector('#app') && !document.querySelector('#app').hidden && /自然断点七级/.test(document.querySelector('#mode-status')?.textContent || ''), null, { timeout: 30000 });
const reentryGuide = await page.locator('#hint-modal').evaluate((el) => ({ visible: getComputedStyle(el).display !== 'none', text: el.innerText }));
if (reentryGuide.visible) await page.locator('#hint-go').click();
check('左上角返回首页可重新进入，且每次从首页进入都会再次弹出读图指南', returnedHome && await page.locator('#landing').isHidden() && reentryGuide.visible && reentryGuide.text.includes('读图指南') && reentryGuide.text.includes('先看尺度，再读颜色'));

// D281 GHG 2024：先确认通过 UI 只请求当前气体/年份的 4 张瓦片。
const rasterResponses = []; page.on('response', (r) => { if (r.url().includes('/data/rasters/')) rasterResponses.push({ url: r.url(), status: r.status() }); });
const rasterRequests = []; page.on('request', (r) => { if (r.url().includes('/data/rasters/')) rasterRequests.push(r.url()); });
await page.locator('.emission-subtab[data-emission-view="raster"]').click();
await page.waitForFunction(() => document.querySelector('#mode-status')?.textContent.includes('全部温室气体 · 2024 · 当前年度全球格网已加载'), null, { timeout: 30000 });
const rasterInfo = await page.evaluate(() => {
  const m = window.__map, layers = m.getStyle().layers, ids = layers.map((x) => x.id);
  const rasterId = ids.find((x) => x.startsWith('raster-') && x.endsWith('-layer'));
  return {
    layers: ids,
    sources: Object.keys(m.getStyle().sources),
    legend: document.querySelector('#legend').innerText,
    modeNote: document.querySelector('#mode-note').innerText,
    detailsHidden: document.querySelector('#details').hidden && getComputedStyle(document.querySelector('#details')).display === 'none',
    rasterId,
    boundaryVisibility: { boundary_3: m.getLayoutProperty('boundary_3', 'visibility') || 'visible', boundary_2: m.getLayoutProperty('boundary_2', 'visibility') || 'visible' },
    countryLabelsVisible: ['label_country_1', 'label_country_2', 'label_country_3'].every((id) => (m.getLayoutProperty(id, 'visibility') || 'visible') !== 'none'),
    otherSymbolsHidden: layers.filter((x) => x.type === 'symbol' && x.source === 'openmaptiles' && !x.id.startsWith('label_country_')).every((x) => (m.getLayoutProperty(x.id, 'visibility') || 'visible') === 'none'),
    officialOverlayAbsent: !ids.some((id) => id.startsWith('official-boundary-') || id === 'country-fill-outline'),
    supplementsVisible: ['official-nine-dash-line', 'official-island-shoreline', 'official-island-labels'].every((id) => (m.getLayoutProperty(id, 'visibility') || 'visible') !== 'none'),
    supplementsOnTop: ['official-nine-dash-line', 'official-island-shoreline', 'official-island-labels'].every((id) => ids.indexOf(id) > ids.indexOf(rasterId)),
  };
});
const uniqueRaster = [...new Map(rasterResponses.map((r) => [r.url, r])).values()];
const rasterTimeline = await page.evaluate(() => ({ min: document.querySelector('#year-slider').min, max: document.querySelector('#year-slider').max, step: document.querySelector('#year-slider').step, caption: document.querySelector('#timeline-caption').textContent, ticks: document.querySelector('#year-ticks').innerText }));
check('D281 真实栅格模式启用 MapLibre raster layer', rasterInfo.layers.some((x) => x.includes('raster')) && rasterInfo.sources.some((x) => x.startsWith('raster-')), rasterInfo.layers.join(','));
check('温室气体直观呈现模式隐藏无用的数据详情栏', rasterInfo.detailsHidden);
check('D281 年份条保持 1970—2024 逐年选择', rasterTimeline.min === '1970' && rasterTimeline.max === '2024' && rasterTimeline.step === '1' && rasterTimeline.caption.includes('逐年 1970—2024') && rasterTimeline.ticks.includes('1970') && rasterTimeline.ticks.includes('2024'), JSON.stringify(rasterTimeline));
check('温室气体直观呈现当前仅请求 GHG 2024 的 4 张 PNG，无重复预下载且说明文案准确', uniqueRaster.length === 4 && rasterRequests.length === 4 && uniqueRaster.every((r) => r.status === 200 && r.url.includes('/rasters/ghg/2024/1/')) && rasterInfo.modeNote === '温室气体排放 · 温室气体直观呈现：可选择查看全部温室气体、化石燃料二氧化碳、甲烷和氧化亚氮四类气体情况。', `${uniqueRaster.length} responses / ${rasterRequests.length} requests · ${rasterInfo.modeNote}`);
check('D281 图例写明面积密度单位、颜色含义、固定断点、透明规则和量化说明', rasterInfo.legend.includes('t CO2e / km² / 年') && rasterInfo.legend.includes('颜色含义：') && rasterInfo.legend.includes('深紫色到亮黄色表示单位面积年排放密度由低到高') && rasterInfo.legend.includes('跨气体和年份保持一致') && rasterInfo.legend.includes('[3000, 30000)') && rasterInfo.legend.includes('透明') && rasterInfo.legend.includes('32 位浮点'));
check('D281 模式保留官方九段线、岛礁与中文国名，Liberty 行政边界隐藏', rasterInfo.rasterId && rasterInfo.layers.indexOf(rasterInfo.rasterId) < rasterInfo.layers.indexOf('boundary_3') && rasterInfo.layers.indexOf('boundary_3') < rasterInfo.layers.indexOf('boundary_2') && rasterInfo.boundaryVisibility.boundary_3 === 'none' && rasterInfo.boundaryVisibility.boundary_2 === 'none' && rasterInfo.countryLabelsVisible && rasterInfo.otherSymbolsHidden && rasterInfo.officialOverlayAbsent && rasterInfo.supplementsVisible && rasterInfo.supplementsOnTop, `${rasterInfo.rasterId} < hidden boundary_3 < hidden boundary_2; official supplements on top`);
await page.evaluate(() => {
  const m = window.__map;
  window.__rasterFlicker = { running: true, samples: 0, emptyFrames: 0, maxVisible: 0 };
  const sample = () => {
    if (!window.__rasterFlicker.running) return;
    const ids = m.getStyle().layers.filter((l) => l.id.startsWith('raster-') && l.id.endsWith('-layer')).map((l) => l.id);
    const visible = ids.filter((id) => (m.getLayoutProperty(id, 'visibility') || 'visible') !== 'none' && Number(m.getPaintProperty(id, 'raster-opacity')) > 0);
    if (!visible.length) window.__rasterFlicker.emptyFrames++;
    window.__rasterFlicker.maxVisible = Math.max(window.__rasterFlicker.maxVisible, visible.length);
    window.__rasterFlicker.samples++;
    requestAnimationFrame(sample);
  };
  requestAnimationFrame(sample);
});
await page.locator('#year-slider').evaluate((el) => { el.value = '2023'; el.dispatchEvent(new Event('input', { bubbles: true })); });
await page.waitForFunction(() => document.querySelector('#mode-status')?.textContent.includes('全部温室气体 · 2023 · 当前年度全球格网已加载'), null, { timeout: 20000 });
await page.locator('#year-slider').evaluate((el) => { el.value = '2024'; el.dispatchEvent(new Event('input', { bubbles: true })); });
await page.waitForFunction(() => document.querySelector('#mode-status')?.textContent.includes('全部温室气体 · 2024 · 当前年度全球格网已加载'), null, { timeout: 20000 });
await page.waitForTimeout(120);
const flickerProbe = await page.evaluate(() => { window.__rasterFlicker.running = false; return window.__rasterFlicker; });
check('D281 年份连续切换采用双缓冲，不出现空白栅格帧', flickerProbe.samples >= 5 && flickerProbe.emptyFrames === 0, JSON.stringify(flickerProbe));
await page.screenshot({ path: path.join(SHOTS, 'desktop-raster.png'), fullPage: false });
for (const [gas, label, marker] of [['co2', '化石燃料二氧化碳', '因子为 1'], ['ch4', '甲烷', '原始格网甲烷质量先乘 28'], ['n2o', '氧化亚氮', '原始格网氧化亚氮质量先乘 265']]) {
  await page.locator('#gas-select').selectOption(gas);
  await page.waitForFunction(({ label }) => document.querySelector('#mode-status')?.textContent.includes(`${label} · 2024 · 当前年度全球格网已加载`), { label }, { timeout: 20000 });
  const legendText = await page.locator('#legend').innerText();
  const fetched = [...new Map(rasterResponses.filter((r) => r.url.includes(`/rasters/${gas}/2024/1/`)).map((r) => [r.url, r])).values()];
  check(`D281 ${label} 2024 通过 UI 仅加载四瓦片且图例口径正确`, fetched.length === 4 && fetched.every((r) => r.status === 200) && legendText.includes(marker), `${fetched.length} tiles · ${marker}`);
}
await page.locator('#opacity').evaluate((el) => { el.value = '0.55'; el.dispatchEvent(new Event('input', { bubbles: true })); });
const opacityInfo = await page.evaluate(() => { const id = window.__map.getStyle().layers.find((l) => l.id.startsWith('raster-') && l.id.endsWith('-layer'))?.id; return { id, opacity: id ? window.__map.getPaintProperty(id, 'raster-opacity') : null }; });
check('D281 透明度滑杆实时更新 MapLibre raster-opacity', opacityInfo.opacity === 0.55, JSON.stringify(opacityInfo));

// 热岛：首次切换才加载 9345 点/二进制。
const heatResponses = []; page.on('response', (r) => { if (r.url().includes('/data/heat/')) heatResponses.push(r.url()); });
await page.locator('.mode-tab[data-mode="heat"]').click();
await page.waitForFunction(() => /AMod2） · 白天 · 2020/.test(document.querySelector('#mode-status')?.textContent || ''), null, { timeout: 30000 });
const heatBasemap = await page.evaluate(() => {
  const m = window.__map, layers = m.getStyle().layers, ids = layers.map((x) => x.id);
  return {
    sectionIndicator: document.querySelector('#section-indicator')?.textContent,
    detailsVisible: !document.querySelector('#details').hidden && getComputedStyle(document.querySelector('#details')).display !== 'none',
    timeline: { min: document.querySelector('#year-slider').min, max: document.querySelector('#year-slider').max, value: document.querySelector('#year-slider').value, caption: document.querySelector('#timeline-caption').textContent, ticks: document.querySelector('#year-ticks').innerText },
    country: m.getLayoutProperty('country-fill', 'visibility'),
    heat: m.getLayoutProperty('heat-cities-layer', 'visibility'),
    heatClusters: m.getLayoutProperty('heat-clusters-layer', 'visibility'),
    clusterSource: m.getSource('heat-cities')?.serialize?.().cluster === true,
    boundary3: m.getLayoutProperty('boundary_3', 'visibility') || 'visible',
    boundary2: m.getLayoutProperty('boundary_2', 'visibility') || 'visible',
    orderOk: ids.indexOf('heat-cities-layer') < ids.indexOf('boundary_3') && ids.indexOf('boundary_3') < ids.indexOf('boundary_2'),
    countryLabelsVisible: ['label_country_1', 'label_country_2', 'label_country_3'].every((id) => (m.getLayoutProperty(id, 'visibility') || 'visible') !== 'none'),
    otherSymbolsHidden: layers.filter((x) => x.type === 'symbol' && x.source === 'openmaptiles' && !x.id.startsWith('label_country_')).every((x) => (m.getLayoutProperty(x.id, 'visibility') || 'visible') === 'none'),
    officialOverlayAbsent: !ids.some((id) => id.startsWith('official-boundary-') || id === 'country-fill-outline'),
    terrainAbsent: !ids.includes('terrain-hillshade') && !ids.includes('natural_earth') && !('aws-terrain' in m.getStyle().sources) && !('ne2_shaded' in m.getStyle().sources),
    tooltipCount: document.querySelectorAll('#tooltip,.tooltip').length,
    supplementsVisible: ['official-nine-dash-line', 'official-island-shoreline', 'official-island-labels'].every((id) => (m.getLayoutProperty(id, 'visibility') || 'visible') !== 'none'),
    supplementsOnTop: ['official-nine-dash-line', 'official-island-shoreline', 'official-island-labels'].every((id) => ids.indexOf(id) > ids.indexOf('heat-cities-layer')),
  };
});
check('热岛模式保留官方九段线、岛礁与中文国名，无光标提示并启用 WebGL 聚类', heatBasemap.sectionIndicator === '城市热岛强度' && heatBasemap.detailsVisible && heatBasemap.country === 'none' && heatBasemap.heat === 'visible' && heatBasemap.heatClusters === 'visible' && heatBasemap.clusterSource && heatBasemap.boundary3 === 'none' && heatBasemap.boundary2 === 'none' && heatBasemap.orderOk && heatBasemap.countryLabelsVisible && heatBasemap.otherSymbolsHidden && heatBasemap.officialOverlayAbsent && heatBasemap.terrainAbsent && heatBasemap.supplementsVisible && heatBasemap.supplementsOnTop && heatBasemap.tooltipCount === 0, JSON.stringify(heatBasemap));
const directBefore = await page.locator('#heat-direct-toggle').isChecked();
await page.locator('#heat-direct-toggle').check();
const directInfo = await page.evaluate(() => ({ checked: document.querySelector('#heat-direct-toggle').checked, clusters: window.__map.getLayoutProperty('heat-clusters-layer', 'visibility'), single: window.__map.getLayoutProperty('heat-all-layer', 'visibility'), legend: document.querySelector('#legend').innerText }));
check('“直接显示热岛强度（不聚合）”默认关闭，开启后显示全部单个城市圆点并更新图例', directBefore === false && directInfo.checked && directInfo.clusters === 'none' && directInfo.single === 'visible' && directInfo.legend.includes('全球 9345 个城市均以单个圆点显示。'), JSON.stringify(directInfo));
await page.locator('#heat-direct-toggle').uncheck();
const indicatorOptions = await page.locator('#indicator-select option').allInnerTexts();
check('城市热岛强度下拉栏提供八类中文指标', indicatorOptions.length === 8 && indicatorOptions.every((x) => /\p{Script=Han}/u.test(x)) && indicatorOptions[0].includes('全天候地表温度') && indicatorOptions[7].includes('地表气温冠层热岛强度'), indicatorOptions.join(' | '));
check('城市热岛强度年份条只显示 2001—2020，进入时自动定位到 2020', heatBasemap.timeline.min === '2001' && heatBasemap.timeline.max === '2020' && heatBasemap.timeline.value === '2020' && heatBasemap.timeline.caption === '年份 · 2001—2020' && heatBasemap.timeline.ticks.includes('2001') && heatBasemap.timeline.ticks.includes('2020') && !heatBasemap.timeline.ticks.includes('1970'), JSON.stringify(heatBasemap.timeline));
await page.locator('#year-slider').evaluate((el) => { el.value = '2020'; el.dispatchEvent(new Event('input', { bubbles: true })); });
await page.waitForFunction(() => /AMod2） · 白天 · 2020/.test(document.querySelector('#mode-status')?.textContent || ''), null, { timeout: 30000 });
const heatStatus = await page.locator('#mode-status').innerText();
check('热岛 2020 显示有值数量与负值数量', heatStatus.includes('9345') && heatStatus.includes('负值城市'), heatStatus);
await page.locator('#indicator-select').selectOption('myd1');
await page.waitForFunction(() => /MYD11A1（Myd1） · 白天 · 2020/.test(document.querySelector('#mode-status')?.textContent || ''), null, { timeout: 30000 });
await page.locator('#year-slider').evaluate((el) => { el.value = '2002'; el.dispatchEvent(new Event('input', { bubbles: true })); });
await page.waitForFunction(() => /2002：该年无数据（覆盖 2003—2020/.test(document.querySelector('#mode-status')?.textContent || ''), null, { timeout: 30000 });
check('Aqua 指标按真实覆盖显示并在 2002 年明确无数据', true);
await page.locator('#year-slider').evaluate((el) => { el.value = '2020'; el.dispatchEvent(new Event('input', { bubbles: true })); });
await page.waitForFunction(() => /MYD11A1（Myd1） · 白天 · 2020/.test(document.querySelector('#mode-status')?.textContent || ''), null, { timeout: 30000 });
await page.locator('#indicator-select').selectOption('amod2');
await page.waitForFunction(() => /AMod2） · 白天 · 2020/.test(document.querySelector('#mode-status')?.textContent || ''), null, { timeout: 30000 });
await page.locator('#period-select').selectOption('Nig');
await page.waitForFunction(() => /AMod2） · 夜间 · 2020/.test(document.querySelector('#mode-status')?.textContent || ''), null, { timeout: 30000 });
const nightLegend = await page.locator('#legend').innerText();
check('白天/夜间独立切换，热岛图例写明聚合数字含义、°C 单位、Version 2 口径和正负颜色含义', nightLegend.includes('夜间') && nightLegend.includes('圆内数字为聚合城市数；放大后显示单个城市热岛强度。') && nightLegend.includes('图例单位：°C') && nightLegend.includes('城市区与农村区的平均地表温度差') && nightLegend.includes('蓝色负值表示城市比农村更冷') && nightLegend.includes('红色正值表示城市更暖') && nightLegend.includes('Version 2 CSV 已经是带小数的浮点摄氏度温差') && nightLegend.includes('不再乘以 0.01') && !nightLegend.includes('农村背景') && nightLegend.includes('负值保留') === false && !nightLegend.includes('尚未完成论文原文核验') && !nightLegend.includes('单位待核验'), nightLegend.slice(-300));
await page.locator('#period-select').selectOption('Day');
await page.waitForFunction(() => /AMod2） · 白天 · 2020/.test(document.querySelector('#mode-status')?.textContent || ''), null, { timeout: 30000 });
check('热岛按需加载城市、面积排序表、中文名、元数据及所选指标二进制', ['/data/heat/cities.geojson','/data/heat/areas.bin','/data/heat/city-names.json','/data/heat/meta.json','/data/heat/values/amod2.bin','/data/heat/values/myd1.bin'].every((suffix) => heatResponses.some((x) => x.endsWith(suffix))));
await page.fill('#city-search-input', '北京');
await page.waitForFunction(() => document.querySelector('#city-search-results')?.innerText.includes('北京'), null, { timeout: 5000 });
const citySuggestions = await page.locator('#city-search-results .search-result').allInnerTexts();
await page.keyboard.press('Enter');
await page.waitForFunction(() => document.querySelector('#detail-body h2')?.textContent === '北京', null, { timeout: 10000 });
await page.waitForFunction(() => { const c = window.__map.getCenter(); return window.__map.getZoom() >= 4.95 && c.lng > 115.8 && c.lng < 116.8 && c.lat > 39.4 && c.lat < 40.3; }, null, { timeout: 10000 });
const citySearch = await page.evaluate(() => ({ center: window.__map.getCenter().toArray(), zoom: window.__map.getZoom(), value: document.querySelector('#city-search-input').value, heading: document.querySelector('#detail-body h2')?.textContent }));
check('城市热岛强度可搜索中文城市“北京”并直接定位，建议与详情使用中文', citySuggestions.length === 1 && citySuggestions[0].includes('北京') && citySuggestions[0].includes('中华人民共和国') && citySearch.value.includes('北京') && citySearch.heading === '北京' && citySearch.center[0] > 114 && citySearch.center[0] < 119 && citySearch.center[1] > 38 && citySearch.center[1] < 42 && citySearch.zoom >= 4.9, JSON.stringify({ citySuggestions, citySearch }));
await page.fill('#city-search-input', '卡舒埃鲁');
await page.waitForFunction(() => document.querySelector('#city-search-results')?.innerText.includes('卡舒埃鲁-迪伊塔佩米林'), null, { timeout: 5000 });
const correctedCitySearch = await page.locator('#city-search-results').innerText();
await page.locator('#city-search-clear').click();
check('异常城市名已修复为纯中文规范名称，旧阿拉伯字母名称不可检出', correctedCitySearch.includes('卡舒埃鲁-迪伊塔佩米林') && !/[\u0600-\u06ff]/.test(correctedCitySearch), correctedCitySearch);
const values = new Float32Array(fs.readFileSync(path.join(ROOT, 'data/heat/values/amod2.bin')).buffer);
const cities = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/heat/cities.geojson'), 'utf8')).features;
const cityNames = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/heat/city-names.json'), 'utf8')).names;
// 选一个 2020 Day 为负的城市，验证负温差按蓝色显示并保留在强度折线中。
let testPeriod = 'Day';
let testCity = cities.find((c) => { const v = values[(c.properties.id - 1) * 40 + 19]; return Number.isFinite(v) && v < 0; });
if (!testCity) { testPeriod = 'Nig'; testCity = cities.find((c) => { const v = values[(c.properties.id - 1) * 40 + 39]; return Number.isFinite(v) && v < 0; }); await page.locator('#period-select').selectOption('Nig'); await page.waitForFunction(() => /AMod2） · 夜间 · 2020/.test(document.querySelector('#mode-status')?.textContent || ''), null, { timeout: 30000 }); }
const coords = cities[testCity.properties.id - 1].geometry.coordinates;
const testCityName = cityNames[testCity.properties.id].nameZh;
await page.evaluate(({ coords }) => window.__map.jumpTo({ center: coords, zoom: 5 }), { coords });
await page.waitForTimeout(1200);
const canvas2 = await page.locator('#map canvas').boundingBox();
await page.mouse.click(canvas2.x + canvas2.width / 2, canvas2.y + canvas2.height / 2);
await page.waitForFunction((name) => document.querySelector('#detail-body')?.textContent.includes(name) && document.querySelector('#detail-body')?.textContent.includes('动态等面积法强度'), testCityName, { timeout: 15000 }).catch(() => {});
detailText = await page.locator('#details').innerText();
const heatDomains = await page.evaluate(() => ({ maskArea: !!document.querySelector('#mask-area'), text: document.querySelector('#details').innerText, rasterRequests: performance.getEntriesByType('resource').filter((r) => r.name.includes('/data/masks/')).length }));
check('点击城市显示中文城市名、°C 当前强度与逐年变化折线，不显示城市面积、气候区或城市编号', detailText.includes(testCityName) && detailText.includes('动态等面积法强度') && detailText.includes('2001—2020 年逐年变化折线') && detailText.includes('城市较农村') && !detailText.includes('农村背景') && !detailText.includes('城市编号') && !detailText.includes('城市面积') && !detailText.includes('气候区') && detailText.includes('更冷') && !detailText.includes('负值保留') && detailText.includes('°C') && detailText.includes('Version 2 浮点值不再乘以 0.01') && !/UrbanArea|ClimateZone|UrbanId|Intensity_DEA|UHII|城市 #/.test(detailText));
check('城市热岛强度详情已删除 UrbanRuralArea 局部小地图、掩膜图例和请求', !heatDomains.maskArea && !/UrbanRuralArea|局部小地图|局部掩膜|城市区（暖色）|农村参考区（冷色）/.test(heatDomains.text) && heatDomains.rasterRequests === 0);
check('热岛详情与状态无 NaN/undefined', !/\bNaN\b|\bundefined\b/.test(detailText + heatStatus));
await page.screenshot({ path: path.join(SHOTS, 'desktop-heat.png'), fullPage: false });

check('桌面无 Console Error', desktop.consoleErrors.length === 0, desktop.consoleErrors.join(' | '));
check('桌面无未捕获页面异常', desktop.pageErrors.length === 0, desktop.pageErrors.join(' | '));
check('桌面无 HTTP ≥ 400', desktop.httpErrors.length === 0, desktop.httpErrors.join(' | '));
check('桌面无失败网络请求', desktop.failed.length === 0, desktop.failed.join(' | '));
await context.close();

// 390×844 竖屏。
const mobile = { consoleErrors: [], pageErrors: [], httpErrors: [], failed: [] };
const mctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'zh-CN', deviceScaleFactor: 1, isMobile: true, hasTouch: true });
const mp = await mctx.newPage(); attach(mp, mobile);
await mp.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
const mobileLandingWidth = await mp.evaluate(() => document.documentElement.scrollWidth);
const mobileLandingBrief = await mp.evaluate(() => {
  const box = (sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return { top: r.top, bottom: r.bottom, height: r.height }; };
  return { title: box('#landing-title'), question: box('.landing-question'), scope: box('.landing-scope'), text: document.querySelector('#landing').innerText, height: innerHeight };
});
check('手机首屏无需滚动即可读到标题、核心问题、空间范围和时间跨度', mobileLandingBrief.title.bottom <= mobileLandingBrief.height && mobileLandingBrief.question.bottom <= mobileLandingBrief.height && mobileLandingBrief.scope.bottom <= mobileLandingBrief.height && mobileLandingBrief.text.includes('核心问题') && mobileLandingBrief.text.includes('219 个国家/地区统计单元') && mobileLandingBrief.text.includes('1970—2024') && mobileLandingBrief.text.includes('2001—2020'), JSON.stringify(mobileLandingBrief));
const mobileLandingScroll = await mp.evaluate(() => { const landing = document.querySelector('#landing'); landing.scrollTop = landing.scrollHeight; const foot = document.querySelector('.landing-foot').getBoundingClientRect(), colophon = document.querySelector('.landing-colophon').getBoundingClientRect(); return { scrollHeight: landing.scrollHeight, clientHeight: landing.clientHeight, scrollTop: landing.scrollTop, bottomReached: landing.scrollTop + landing.clientHeight >= landing.scrollHeight - 2, colophonTop: colophon.top, colophonBottom: colophon.bottom, footBottom: foot.bottom, viewportHeight: innerHeight }; });
check('手机首页自身可纵向滚动并完整到达底部署名与作品名', mobileLandingScroll.scrollHeight > mobileLandingScroll.clientHeight && mobileLandingScroll.scrollTop > 0 && mobileLandingScroll.bottomReached && mobileLandingScroll.colophonTop < mobileLandingScroll.viewportHeight && mobileLandingScroll.footBottom <= mobileLandingScroll.viewportHeight + 1, JSON.stringify(mobileLandingScroll));
await mp.locator('#enter-emissions').click();
await mp.waitForFunction(() => window.__map && window.__map.isStyleLoaded(), null, { timeout: 45000 });
await mp.waitForFunction(() => window.__map.getLayer('country-fill'), null, { timeout: 45000 });
await mp.waitForFunction(() => document.querySelector('#mode-status')?.textContent.includes('自然断点七级'), null, { timeout: 30000 });
if (await mp.locator('#hint-go').isVisible()) await mp.locator('#hint-go').click();
const mobileMetrics = await mp.evaluate(() => {
  const box = (selector) => { const r = document.querySelector(selector).getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }; };
  const text = (selector) => document.querySelector(selector).innerText.replace(/\s+/g, ' ').trim();
  const h = box('.site-header'), r = box('#region-bar'), mb = box('#method-toggle'), lb = box('#legend-toggle'), pb = box('#panel-toggle'), d = box('#details'), tm = box('#time-panel'), rg = box('.region-btn'), dc = getComputedStyle(document.querySelector('#details'));
  return {
    innerWidth, height: innerHeight, scrollWidth: document.documentElement.scrollWidth, bodyWidth: document.body.scrollWidth, mapHeight: box('.map-shell').height,
    header: h, region: r, methodButton: mb, legendButton: lb, panelButton: pb, details: d, time: tm, regionBtn: rg,
    panelCollapsed: document.querySelector('#panel').classList.contains('collapsed'), legendCollapsed: document.querySelector('.hud-legend').classList.contains('collapsed'), detailsCollapsed: document.querySelector('#details').classList.contains('collapsed'),
    legendDisplay: getComputedStyle(document.querySelector('#legend')).display, panelDisplay: getComputedStyle(document.querySelector('#panel-content')).display, sourcesDisplay: getComputedStyle(document.querySelector('#sources')).display,
    detailsDisplay: dc.display, detailsGapToTime: tm.top - d.bottom, chartCloseCount: document.querySelectorAll('#chart-close').length,
    methodText: text('#method-toggle'), legendText: text('#legend-toggle'), panelText: text('#panel-toggle'), headerText: document.querySelector('.site-header').innerText,
  };
});
check('手机 390×844 首页与交互地图均无横向滚动', mobileLandingWidth <= 390 && mobileMetrics.scrollWidth <= 390 && mobileMetrics.bodyWidth <= 390, JSON.stringify(mobileMetrics));
check('手机顶部标题栏与区域栏缩小并紧贴屏幕顶部，主要触控热区仍不小于 44px', mobileMetrics.mapHeight >= 300 && mobileMetrics.header.top <= 8 && mobileMetrics.header.height <= 64 && mobileMetrics.header.bottom < mobileMetrics.region.top && mobileMetrics.region.top - mobileMetrics.header.bottom <= 6 && mobileMetrics.region.bottom <= 124 && mobileMetrics.region.height <= 54 && mobileMetrics.regionBtn.height >= 44 && mobileMetrics.methodButton.height >= 44 && mobileMetrics.legendButton.height >= 44 && mobileMetrics.panelButton.height >= 44 && mobileMetrics.headerText.includes('双生热场') && mobileMetrics.headerText.includes('返回首页') && mobileMetrics.headerText.includes('中国科学院地理科学与资源研究所'), JSON.stringify(mobileMetrics));
check('手机地图说明和动态图例位于左上方区域栏下，控制面板位于右上方，按钮不含“展开”多余字样', mobileMetrics.methodButton.left >= 6 && mobileMetrics.methodButton.top >= mobileMetrics.region.bottom + 4 && Math.abs(mobileMetrics.legendButton.top - mobileMetrics.methodButton.top) <= 1 && mobileMetrics.legendButton.left > mobileMetrics.methodButton.right && mobileMetrics.panelButton.top >= mobileMetrics.region.bottom + 4 && mobileMetrics.panelButton.right <= 384 && mobileMetrics.panelButton.left > mobileMetrics.legendButton.right + 80 && !mobileMetrics.methodText.includes('展开') && !mobileMetrics.legendText.includes('展开图例') && !mobileMetrics.legendText.includes('收起图例') && mobileMetrics.panelText === '控制面板 ▸', JSON.stringify(mobileMetrics));
check('手机默认三项面板均收起，数据详情无关闭叉号且与缩小后的年份条紧贴并避开底部安全区', mobileMetrics.panelCollapsed && mobileMetrics.legendCollapsed && mobileMetrics.detailsCollapsed && mobileMetrics.legendDisplay === 'none' && mobileMetrics.panelDisplay === 'none' && mobileMetrics.sourcesDisplay === 'none' && mobileMetrics.chartCloseCount === 0 && mobileMetrics.detailsDisplay === 'flex' && mobileMetrics.details.height >= 44 && mobileMetrics.details.height <= 52 && mobileMetrics.detailsGapToTime >= 0 && mobileMetrics.detailsGapToTime <= 5 && mobileMetrics.time.height <= 66 && mobileMetrics.height - mobileMetrics.time.bottom >= 12, JSON.stringify(mobileMetrics));
await mp.locator('#panel-toggle').click();
const expanded = await mp.evaluate(() => {
  const box = (selector) => { const r = document.querySelector(selector).getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }; };
  const content = document.querySelector('#panel-content'), details = box('#details'); const c = box('#panel-content');
  return { collapsed: document.querySelector('#panel').classList.contains('collapsed'), contentDisplay: getComputedStyle(content).display, expanded: document.querySelector('#panel-toggle').getAttribute('aria-expanded'), button: document.querySelector('#panel-toggle').innerText.trim(), content: c, clientHeight: content.clientHeight, scrollHeight: content.scrollHeight, detailsTop: details.top, legendCollapsed: document.querySelector('.hud-legend').classList.contains('collapsed'), detailsCollapsed: document.querySelector('#details').classList.contains('collapsed'), locateHeight: document.querySelector('#locate-btn').getBoundingClientRect().height, regionHeight: document.querySelector('.region-btn').getBoundingClientRect().height };
});
check('手机控制面板在右上方展开时完整显示，动态图例和数据详情自动收起', !expanded.collapsed && expanded.contentDisplay !== 'none' && expanded.expanded === 'true' && expanded.button === '控制面板 ▾' && expanded.content.top >= 174 && expanded.content.right <= 390 && expanded.content.bottom <= expanded.detailsTop - 4 && expanded.scrollHeight <= expanded.clientHeight + 1 && expanded.legendCollapsed && expanded.detailsCollapsed && expanded.locateHeight >= 44 && expanded.regionHeight >= 44, JSON.stringify(expanded));
await mp.locator('#panel-toggle').click();
const collapsed = await mp.evaluate(() => ({ collapsed: document.querySelector('#panel').classList.contains('collapsed'), contentDisplay: getComputedStyle(document.querySelector('#panel-content')).display, expanded: document.querySelector('#panel-toggle').getAttribute('aria-expanded'), button: document.querySelector('#panel-toggle').innerText.trim() }));
check('手机控制面板可再次折叠', collapsed.collapsed && collapsed.contentDisplay === 'none' && collapsed.expanded === 'false' && collapsed.button === '控制面板 ▸', JSON.stringify(collapsed));
await mp.locator('#legend-toggle').click();
const mobileLegendExpanded = await mp.evaluate(() => {
  const box = (selector) => { const r = document.querySelector(selector).getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }; };
  const legend = document.querySelector('#legend'), toggle = document.querySelector('#legend-toggle'), rect = box('#legend');
  return { collapsed: document.querySelector('.hud-legend').classList.contains('collapsed'), display: getComputedStyle(legend).display, rect, clientHeight: legend.clientHeight, scrollHeight: legend.scrollHeight, expanded: toggle.getAttribute('aria-expanded'), text: toggle.innerText.replace(/\s+/g, ' ').trim(), aria: toggle.getAttribute('aria-label'), panelCollapsed: document.querySelector('#panel').classList.contains('collapsed'), detailsCollapsed: document.querySelector('#details').classList.contains('collapsed') };
});
check('手机动态图例在左上方展开时完整显示且按钮旁无“展开图例”文字，其余面板自动收起', !mobileLegendExpanded.collapsed && mobileLegendExpanded.display === 'block' && mobileLegendExpanded.rect.top >= 174 && mobileLegendExpanded.rect.left >= 6 && mobileLegendExpanded.rect.right <= 390 && mobileLegendExpanded.scrollHeight <= mobileLegendExpanded.clientHeight + 1 && mobileLegendExpanded.expanded === 'true' && mobileLegendExpanded.text === '动态图例 ▴' && mobileLegendExpanded.aria === '收起动态图例' && mobileLegendExpanded.panelCollapsed && mobileLegendExpanded.detailsCollapsed, JSON.stringify(mobileLegendExpanded));
await mp.locator('#chart-collapse').click();
const mobileDetailsExpanded = await mp.evaluate(() => {
  const panel = document.querySelector('#details'), body = document.querySelector('#detail-body'), rect = panel.getBoundingClientRect(), time = document.querySelector('#time-panel').getBoundingClientRect();
  return { collapsed: panel.classList.contains('collapsed'), display: getComputedStyle(panel).display, bodyDisplay: getComputedStyle(body).display, top: rect.top, bottom: rect.bottom, height: rect.height, timeTop: time.top, expanded: document.querySelector('#chart-collapse').getAttribute('aria-expanded'), button: document.querySelector('#chart-collapse').textContent, legendCollapsed: document.querySelector('.hud-legend').classList.contains('collapsed'), panelCollapsed: document.querySelector('#panel').classList.contains('collapsed'), chartCloseCount: document.querySelectorAll('#chart-close').length };
});
check('手机数据详情展开时完整展示、自动收起其他面板且仍无关闭叉号', !mobileDetailsExpanded.collapsed && mobileDetailsExpanded.display === 'flex' && mobileDetailsExpanded.bodyDisplay !== 'none' && mobileDetailsExpanded.height > 100 && mobileDetailsExpanded.bottom <= mobileDetailsExpanded.timeTop - 2 && mobileDetailsExpanded.expanded === 'true' && mobileDetailsExpanded.button === '▾' && mobileDetailsExpanded.legendCollapsed && mobileDetailsExpanded.panelCollapsed && mobileDetailsExpanded.chartCloseCount === 0, JSON.stringify(mobileDetailsExpanded));
await mp.locator('#legend-toggle').click();
const switchedToLegend = await mp.evaluate(() => ({ legendOpen: !document.querySelector('.hud-legend').classList.contains('collapsed'), detailsCollapsed: document.querySelector('#details').classList.contains('collapsed'), panelCollapsed: document.querySelector('#panel').classList.contains('collapsed') }));
check('手机展开另一个面板时原面板自动收起，避免重叠和反复滑动页面', switchedToLegend.legendOpen && switchedToLegend.detailsCollapsed && switchedToLegend.panelCollapsed, JSON.stringify(switchedToLegend));
await mp.locator('.method-toggle').click();
const mobileMethodLayout = await mp.evaluate(() => {
  const card = document.querySelector('#sources'), rect = card.getBoundingClientRect(), style = getComputedStyle(card), details = document.querySelector('#details').getBoundingClientRect();
  card.scrollTop = card.scrollHeight;
  const bottomReached = card.scrollTop + card.clientHeight >= card.scrollHeight - 2;
  card.scrollTop = 0;
  return { rect: { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width }, detailsTop: details.top, clientWidth: card.clientWidth, scrollWidth: card.scrollWidth, clientHeight: card.clientHeight, scrollHeight: card.scrollHeight, fontSize: parseFloat(style.fontSize), lineHeight: parseFloat(style.lineHeight), overflowY: style.overflowY, bottomReached, legendCollapsed: document.querySelector('.hud-legend').classList.contains('collapsed'), detailsCollapsed: document.querySelector('#details').classList.contains('collapsed'), panelCollapsed: document.querySelector('#panel').classList.contains('collapsed') };
});
check('手机“地图说明”在左上方展开后不越界、不覆盖底部详情与年份条，字号可读且内容可滚动到底', mobileMethodLayout.rect.width >= 360 && mobileMethodLayout.rect.left >= 0 && mobileMethodLayout.rect.right <= 390 && mobileMethodLayout.rect.top >= 174 && mobileMethodLayout.rect.bottom <= mobileMethodLayout.detailsTop - 4 && mobileMethodLayout.scrollWidth <= mobileMethodLayout.clientWidth + 1 && mobileMethodLayout.scrollHeight > mobileMethodLayout.clientHeight && mobileMethodLayout.fontSize >= 11.5 && mobileMethodLayout.lineHeight >= 19 && mobileMethodLayout.overflowY === 'auto' && mobileMethodLayout.bottomReached && mobileMethodLayout.legendCollapsed && mobileMethodLayout.detailsCollapsed && mobileMethodLayout.panelCollapsed, JSON.stringify(mobileMethodLayout));
await mp.locator('.method-toggle').click();
await mp.screenshot({ path: path.join(SHOTS, 'mobile-390x844.png'), fullPage: true });
check('手机无 Console Error', mobile.consoleErrors.length === 0, mobile.consoleErrors.join(' | '));
check('手机无 HTTP ≥ 400', mobile.httpErrors.length === 0, mobile.httpErrors.join(' | '));
check('手机无页面异常', mobile.pageErrors.length === 0, mobile.pageErrors.join(' | '));
await mctx.close();

// 4K 视口：验证流式放大 HUD、等价 1× 画布像素比与无横向溢出。
const wide = { consoleErrors: [], pageErrors: [], httpErrors: [], failed: [] };
const kctx = await browser.newContext({ viewport: { width: 3840, height: 2160 }, deviceScaleFactor: 1, locale: 'zh-CN' });
const kp = await kctx.newPage(); attach(kp, wide);
await kp.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
await kp.locator('#enter-emissions').click();
await kp.waitForFunction(() => window.__map && window.__map.getLayer('country-fill'), null, { timeout: 45000 });
if (await kp.locator('#hint-go').isVisible()) await kp.locator('#hint-go').click();
const wideMetrics = await kp.evaluate(() => {
  const rect = (selector) => { const r = document.querySelector(selector).getBoundingClientRect(); return { width: r.width, height: r.height, right: r.right, bottom: r.bottom }; };
  const css = (selector, property) => parseFloat(getComputedStyle(document.querySelector(selector))[property]);
  const canvas = window.__map.getCanvas();
  return {
    viewport: [innerWidth, innerHeight], scrollWidth: document.documentElement.scrollWidth, map: rect('#map'), mapPixels: [canvas.width, canvas.height], pixelRatio: window.__map.getPixelRatio(),
    header: rect('.site-header'), controls: rect('.hud-controls'), time: rect('.hud-time'), chart: rect('#details'), regionFont: css('.region-btn', 'fontSize'), legendFont: css('.legend-row', 'fontSize'), methodFont: css('.method-toggle', 'fontSize'),
  };
});
check('4K 视口下地图满屏、HUD 随视口放大且无横向溢出', wideMetrics.scrollWidth === 3840 && wideMetrics.map.width === 3840 && wideMetrics.map.height === 2160 && wideMetrics.header.width >= 540 && wideMetrics.controls.width >= 430 && wideMetrics.time.width >= 1200 && wideMetrics.chart.width >= 740 && wideMetrics.regionFont >= 19 && wideMetrics.legendFont >= 15 && wideMetrics.methodFont >= 16 && wideMetrics.controls.right <= 3840 && wideMetrics.time.bottom <= 2160, JSON.stringify(wideMetrics));
check('4K 大画布限制像素比为 1，避免高 DPI 四倍像素填充', wideMetrics.pixelRatio <= 1.05 && wideMetrics.mapPixels[0] <= 4096 && wideMetrics.mapPixels[1] <= 2304, JSON.stringify(wideMetrics));
check('4K 视口无 Console Error、页面异常或 HTTP 错误', wide.consoleErrors.length === 0 && wide.pageErrors.length === 0 && wide.httpErrors.length === 0, [...wide.consoleErrors, ...wide.pageErrors, ...wide.httpErrors].join(' | '));
await kctx.close(); await browser.close();

const failed = results.filter((r) => !r.ok);
fs.writeFileSync(path.join(ROOT, 'work', 'e2e-results.json'), JSON.stringify({ base: BASE, testedAt: new Date().toISOString(), results, initialTransferBytes: initialTransfer, initialEncodedTransferBytes: initialEncodedTransfer, initialHeaderTransferBytes: initialHeaderTransfer, openFreeMapResponses, desktopAbortedRequests: desktop.aborted || 0, projection: { ...projection, sources: Object.keys(projection.sources) } }, null, 2));
console.log(`\nSUMMARY ${results.length - failed.length}/${results.length} passed`);
if (failed.length) process.exit(1);
