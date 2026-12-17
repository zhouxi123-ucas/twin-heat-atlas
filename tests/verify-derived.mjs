import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import unzipper from 'unzipper';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pub = (...p) => p[0] === 'data' ? path.join(ROOT, ...p) : path.join(ROOT, 'public', ...p);
const read = (...p) => JSON.parse(fs.readFileSync(pub(...p), 'utf8'));
const tests = [];
const test = (name, fn) => { try { fn(); tests.push({ name, ok: true }); console.log(`PASS ${name}`); } catch (error) { tests.push({ name, ok: false, error: error.message }); console.log(`FAIL ${name} — ${error.message}`); } };
const bytes = (dir) => { let n = 0, files = 0; for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) { const r = bytes(p); n += r.bytes; files += r.files; } else { n += fs.statSync(p).size; files++; } } return { bytes: n, files }; };
const mib = (n) => `${(n / 1024 / 1024).toFixed(2)} MiB`;

test('MapLibre GL JS 本地依赖为 v5 且 Vite base 使用相对路径', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.match(pkg.dependencies['maplibre-gl'], /^5\./);
  assert.match(fs.readFileSync(path.join(ROOT, 'vite.config.js'), 'utf8'), /base:\s*['"]\.\//);
});
test('EDGAR 派生总量、行业与 6 个气体齐全', () => {
  const meta = read('data', 'ghg', 'meta.json'); assert.equal(meta.gases.length, 6); assert.equal(meta.industries.length, 38);
  for (const key of ['ghg', 'co2', 'ch4', 'n2o', 'fgas', 'co2bio']) { assert(fs.existsSync(pub('data', 'ghg', 'totals', `${key}.json`))); assert(fs.existsSync(pub('data', 'ghg', 'industries', `${key}.json`))); }
});
test('GWP 与含氟气体年份/物种处理正确', () => {
  assert.equal(read('data','ghg','totals','ch4.json').factor, 28); assert.equal(read('data','ghg','totals','n2o.json').factor, 265);
  const f = read('data','ghg','totals','fgas.json'); for (const row of f.values) assert(row.slice(0,20).every((v)=>v===null));
  assert.equal(fs.existsSync(pub('data','ghg','raw-fgas-audit.json')),false);
  assert.equal(fs.existsSync(pub('data','ghg','audit-china-components.json')),false);
});
test('真实人口分母、中华人民共和国四部分与苏丹南苏丹合并口径', () => {
  const p = read('data','ghg','population.json'); assert(p.counts.matchedEconomies >= 200); assert.equal(p.counts.chinaCompleteYears, 55); assert.equal(p.counts.sudanCompleteYears, 55); assert.equal(p.supplement.iso3, 'TWN');
  const by = new Map(p.countries.map((x)=>[x.iso3,x])); assert.equal(by.get('TWN').longitude, null);
  for (const y of [0,30,54]) assert.equal(p.values[y], ['CHN','HKG','MAC','TWN'].reduce((s,c)=>s+by.get(c).values[y],0));
  assert.deepEqual(p.aggregation.SDN.components,['SDN','SSD']);for (const y of [0,30,54]) assert.equal(p.aggregateValues.SDN[y], by.get('SDN').values[y] + by.get('SSD').values[y]);
});
test('八类热岛指标均为 9345×40 条真实动态等面积法序列，负值与缺失保留', () => {
  const m=read('data','heat','meta.json');assert.equal(m.indicators.length,8);assert.equal(m.method,'Intensity_DEA');assert.equal(m.unitStatus,'verified_version2_celsius_difference');assert(m.unit.includes('°C')&&m.unit.includes('农村区')&&!m.unit.includes('农村背景'));assert.equal(m.colors.center,'0 °C');assert.equal(m.unitEvidence.url,'https://mp.weixin.qq.com/s/O8Gb42CbGlD31VKhKT-YIw');assert(m.unitEvidence.statement.includes('Version 2 CSV文件已经以带小数的浮点值存储'));assert.deepEqual(m.indicators.map(x=>x.key).sort(),['amod2','mod1','mod2','myd1','myd2','sat','smod2','smyd1']);
  assert.equal(m.schemaVersion,3);assert.equal(m.cityGeometry.coordinateDecimals,5);assert.equal(m.cityGeometry.areasFile,'areas.bin');assert.equal(fs.statSync(pub('data','heat','areas.bin')).size,9345*4);
  const cities=read('data','heat','cities.geojson');assert.equal(cities.features.length,9345);for(const f of cities.features){assert.deepEqual(Object.keys(f.properties),['id']);assert(f.geometry.coordinates.every(v=>/^-?\d+(\.\d{1,5})?$/.test(String(v))));}
  for(const ind of m.indicators){const raw=fs.readFileSync(pub('data','heat',ind.file));assert.equal(raw.length,9345*40*4);const f=new Float32Array(raw.buffer,raw.byteOffset,raw.byteLength/4);let negative=0,missing=0;for(const v of f){if(Number.isNaN(v))missing++;else if(v<0)negative++;}const absent=9345*(40-ind.coverage.years.length*2);assert.equal(negative,ind.counts.negative,ind.key);assert.equal(missing,ind.counts.missing+absent,ind.key);}
});
test('9345 个城市均有中文名，GeoNames 匹配、Wikidata 规范标签与回退审计字段齐全', () => {
  const n=read('data','heat','city-names.json');assert.equal(n.counts.cities,9345);assert.equal(n.counts.chineseNames,9345);assert.equal(n.counts.translationPending,0);assert(Object.values(n.names).every(x=>/\p{Script=Han}/u.test(x.nameZh)&&x.geonameId&&Number.isFinite(x.distanceKm)));const allowedName=/^[\p{Script=Han}0-9·\-－—、，,／/（）]+$/u;assert(Object.values(n.names).every(x=>allowedName.test(x.nameZh)));assert.equal(n.names[1].nameZh,'纽约');assert.equal(n.names[6826].nameZh,'北镇市');assert.equal(n.names[916].nameZh,'西冷');assert.equal(n.names[2038].nameZh,'卡舒埃鲁-迪伊塔佩米林');assert.equal(n.names[8469].nameZh,'卡舒埃鲁-迪伊塔佩米林');assert.equal(n.names[4568].nameZh,'克利夫顿帕克（纽约州）');assert.equal(n.normalization.schemaVersion,1);assert.equal(n.normalization.invalidCount,0);assert.deepEqual(n.normalization.overrides,['2038','4568','8469']);assert(!Object.values(n.names).some(x=>/[\p{Script=Arabic}\p{Script=Cyrillic}A-Za-z_]|农村背景/u.test(x.nameZh)));assert.equal(n.counts.wikidataEnriched,1750);assert.equal(n.wikidataEnrichment.source,'Wikidata Query Service');assert(n.wikidataEnrichment.note.includes('不是中国政府发布的逐城官方译名清单'));
});
test('219 个国家/地区统计面均有中文名；中国使用完整国名，主权国家以中国外交部清单为准', () => {
  const n=read('data','names','countries-zh.json'),g=read('data','boundaries','official-world.geojson');assert.equal(n.counts.statisticalPolygons,219);assert.equal(n.counts.mapped,219);assert.equal(n.counts.missing,0);assert.equal(n.counts.mfaOfficial,188);assert.equal(n.counts.territoryCommon,30);assert.equal(n.counts.compositeUnits,1);assert.equal(Object.keys(n.countries).length,219);assert.equal(n.countries.CHN.nameZh,'中华人民共和国');assert.deepEqual(n.countries.CHN.aliases,['中华人民共和国','中国']);assert.equal(n.countries.USA.nameZh,'美国');assert.equal(n.countries.ARE.nameZh,'阿联酋');assert.equal(n.countries.COD.nameZh,'刚果(金)');assert.equal(n.countries.COG.nameZh,'刚果(布)');assert.equal(n.countries.FLK.origin,'territory-common-standard');assert.equal(n.countries.AFG.origin,'mfa-official-country-list');assert.equal(n.countries.SDN.nameZh,'苏丹');assert.equal(n.countries.SDN.origin,'edgar-composite-reporting-unit');assert.equal(n.countries.SDN.edgarReportLabel,'Sudan and South Sudan');assert.deepEqual(n.countries.SDN.aliases,['苏丹','南苏丹','苏丹和南苏丹']);assert.equal(n.countries.TWN,undefined);assert.equal(g.features.length,219);for(const f of g.features)assert(/\p{Script=Han}/u.test(n.countries[f.properties.code].nameZh));assert.equal(n.sources.length,6);for(const s of n.sources)assert(s.sha256.length===64&&s.file.startsWith('data/official-chinese-names/mfa/'));
});
test('未使用的标准地图网页派生件、manifest 与生成脚本均已删除', () => {
  assert.equal(fs.existsSync(pub('standard-maps')),false); assert.equal(fs.existsSync(path.join(ROOT,'dist','standard-maps')),false);
  assert.equal(fs.existsSync(path.join(ROOT,'scripts','prepare-official-maps.mjs')),false);
  const pkg=JSON.parse(fs.readFileSync(path.join(ROOT,'package.json'),'utf8')); assert.equal(pkg.scripts['prepare:official-maps'],undefined); assert(!pkg.scripts['prepare:all'].includes('prepare:official-maps'));
});
test('官方 EPS 专题矢量仍 blocked；GS(2016)1666号 SHP 已处理并接入', () => {
  const s=read('data','boundaries','status.json'); assert.equal(s.schemaVersion,8); assert.equal(s.status,'blocked'); assert.equal(s.vectorGeoJsonWritten,false); assert.equal(s.basemapPolicy.provider,'OpenFreeMap Liberty'); assert.equal(s.basemapPolicy.styleUrl,'https://tiles.openfreemap.org/styles/liberty'); assert.equal(s.basemapPolicy.onlineMapBasemapLoaded,true); assert.equal(s.basemapPolicy.terrain.enabled,false); assert.equal(s.basemapPolicy.terrain.naturalEarthLayerRemoved,true); assert.deepEqual(s.basemapPolicy.hiddenAdministrativeBoundaryLayers,['boundary_2','boundary_3','boundary_disputed']); assert.deepEqual(s.basemapPolicy.visibleAdministrativeBoundaryLayers,['official-country-outline']); assert.equal(s.basemapPolicy.administrativeBoundaryProvider,'GS(2016)1666号 SHP（国家分级模式同源轮廓）'); assert.equal(s.basemapPolicy.tianditu.enabled,false); assert.equal(s.basemapPolicy.tianditu.tokenPlaceholder,true); assert(s.basemapPolicy.labelPolicy.includes('label_country_1')&&s.basemapPolicy.labelPolicy.includes('官方中文名称')); assert(s.basemapPolicy.statisticalFillGeometry.includes('official-country-outline')&&s.basemapPolicy.statisticalFillGeometry.includes('supplements')); assert(s.basemapPolicy.boundaryStyle.includes('official-country-outline'));
  assert.equal(s.officialWorldShpStatus.status,'processed'); assert.equal(s.officialWorldShpStatus.sourceApprovalNumber,'GS(2016)1666号');
  const files=fs.readdirSync(pub('data','boundaries')); assert.deepEqual(files.sort(),['official-supplements.geojson','official-world-meta.json','official-world.geojson','status.json']); assert.equal(fs.existsSync(path.join(ROOT,'scripts','prepare-country-boundaries.mjs')),false);
  const b=read('data','boundaries','official-world-meta.json'),g=read('data','boundaries','official-world.geojson'); assert.equal(b.sourceApprovalNumber,'GS(2016)1666号'); assert.equal(b.schemaVersion,3); assert.equal(g.features.length,219); assert.equal(b.counts.input.vertices,1902042); assert.equal(b.counts.output.vertices,148142); assert.equal(b.counts.output.openRings+b.counts.output.shortRings+b.counts.output.zeroAreaRings,0); assert.equal(b.chinaUnit.representation,'unified CHN polygon already contains Taiwan, Hong Kong and Macao'); assert.deepEqual(b.chinaUnit.verifiedInternalAnchors,['台北','香港','澳门']); assert.equal(b.chinaUnit.postSimplificationVerified,true); assert(g.features.some(f=>f.properties.code==='CHN'&&f.properties.auditComponents.includes('TWN'))); const sdn=g.features.find(f=>f.properties.code==='SDN');assert(sdn&&sdn.properties.name==='Sudan and South Sudan');assert.deepEqual(sdn.properties.components,['SDN','SSD']);let sdnMinY=90,sdnMaxY=-90;for(const poly of sdn.geometry.coordinates)for(const ring of poly)for(const p of ring){sdnMinY=Math.min(sdnMinY,p[1]);sdnMaxY=Math.max(sdnMaxY,p[1]);}assert(sdnMaxY>22&&sdnMinY<4&&!g.features.some(f=>f.properties.code==='SSD'));assert.equal(b.codeCorrections.length,2);assert(b.codeCorrections.every(x=>x.targetCode==='SDN'));assert.deepEqual(b.aggregateUnits,[{code:'SDN',label:'Sudan and South Sudan',components:['SDN','SSD'],rule:'多个官方源几何合并为同一 EDGAR 报告单元；保留全部组成面与来源审计，按合并人口分母计算人均值。'}]);assert.equal(b.topology.quantization,0); assert.equal(b.topology.coordinateDecimals,5); assert.equal(b.topology.simplificationWeight,0.02); assert.equal(b.topology.selfIntersections,0); assert.equal(b.topology.missingAdjacentPairs,0); assert(b.topology.repairedArcs>0); assert(b.topology.reconstructedSharedArcs>0); assert(b.topology.reconstructedMaxSharedArcUses>=2); assert(fs.statSync(pub('data','boundaries','official-world.geojson')).size<3.2*1024*1024);
  const pkg=JSON.parse(fs.readFileSync(path.join(ROOT,'package.json'),'utf8')); assert.equal(pkg.scripts['prepare:country-boundaries'],undefined); assert(!pkg.scripts['prepare:all'].includes('prepare:country-boundaries'));
  const sup=read('data','boundaries','official-supplements.geojson'),smeta=b.supplements; assert.equal(sup.features.length,468); assert.equal(smeta.nineDashLines,10); assert.equal(smeta.islandLines,455); assert.equal(smeta.southSeaIslands,410); assert.equal(smeta.diaoyuFound,true); assert.equal(smeta.chiweiFound,true); const labels=sup.features.filter(f=>f.properties.kind==='official-island-label').map(f=>f.properties.label); assert(labels.includes('钓鱼岛')&&labels.includes('赤尾屿')&&labels.includes('南海诸岛')); assert.equal(sup.features.filter(f=>f.properties.kind==='nine-dash-line').length,10);
});
test('UrbanRuralArea 局部掩膜派生数据与脚本已完全移除，原始离线 data 保持不动', () => {
  assert.equal(fs.existsSync(pub('data','masks')),false); assert.equal(fs.existsSync(path.join(ROOT,'scripts','prepare-urban-rural-masks.mjs')),false); const pkg=JSON.parse(fs.readFileSync(path.join(ROOT,'package.json'),'utf8')); assert(!JSON.stringify(pkg.scripts).includes('masks')); const html=fs.readFileSync(path.join(ROOT,'index.html'),'utf8')+fs.readFileSync(path.join(ROOT,'src','main.js'),'utf8'); assert(!/UrbanRuralArea|局部小地图|局部掩膜/.test(html));
});
test('D281 四个气体 × 55 年 × 4 张瓦片齐全，全部 880 张头部为 1024²，抽检像素仅透明或 8 个 Viridis 色', () => {
  assert.equal(fs.existsSync(pub('data','rasters','meta.json')),false); assert.equal(fs.existsSync(pub('data','rasters','validation.json')),false);
  const gases=['ghg','co2','ch4','n2o'], years=Array.from({length:55},(_,i)=>1970+i), allowed=new Set(['#440154','#46327e','#365c8d','#277f8e','#1fa187','#4ac16d','#a0da39','#fde725']); let count=0;
  for(const gas of gases)for(const year of years)for(const x of [0,1])for(const y of [0,1]){const p=pub('data','rasters',gas,String(year),'1',String(x),`${y}.png`),b=fs.readFileSync(p);assert(b.subarray(1,4).toString()==='PNG');assert.equal(b.readUInt32BE(16),1024);assert.equal(b.readUInt32BE(20),1024);assert(b.length>100);if([1970,2024].includes(year)){const png=PNG.sync.read(b);for(let i=0;i<png.data.length;i+=4){const a=png.data[i+3];assert(a===0||a===255);if(a){const hex='#'+[i,i+1,i+2].map((j)=>png.data[j].toString(16).padStart(2,'0')).join('');assert(allowed.has(hex),`${gas}/${year} invalid ${hex}`);}}}count++;}
  assert.equal(count,880);
});
test('D281 每个气体 55 个年份的年度四瓦片内容哈希均不完全相同，未复用同一套年度栅格', () => {
  for(const gas of ['ghg','co2','ch4','n2o']){
    const signatures=[];
    for(let year=1970;year<=2024;year++){
      const hash=crypto.createHash('sha256');
      for(const x of [0,1])for(const y of [0,1])hash.update(fs.readFileSync(pub('data','rasters',gas,String(year),'1',String(x),`${y}.png`)));
      signatures.push(hash.digest('hex'));
    }
    assert.equal(signatures.length,55);assert.equal(new Set(signatures).size,55,`${gas} has reused year rasters`);
  }
});
test('OpenFreeMap Liberty、中文国名、两套搜索、八区域、透明度与移除项固化在源码', () => {
  const source=fs.readFileSync(path.join(ROOT,'src','main.js'),'utf8')+fs.readFileSync(path.join(ROOT,'index.html'),'utf8'),css=fs.readFileSync(path.join(ROOT,'src','style.css'),'utf8');
  const tianditu=fs.readFileSync(path.join(ROOT,'src','tianditu.js'),'utf8');
  const pkg=JSON.parse(fs.readFileSync(path.join(ROOT,'package.json'),'utf8'));assert(pkg.scripts['normalize:city-names']&&pkg.scripts['prepare:all'].includes('normalize:city-names'));
  for(const text of ['https://tiles.openfreemap.org/styles/liberty','configureLibertyLabels','officialCountryLabelExpression','firstLibertyBoundaryLayerId',"id: 'country-fill', type: 'fill'",'id="country-search-input"','id="city-search-input"','searchChineseRecords','EXCLUDED_INDUSTRY_CODES','landing-research','landing-colophon','id="section-indicator"','id="back-home"','地图说明','研究方法：','数据来源：','读图指南 · 双生热场','先看尺度，再读颜色','按下面三步读图','直接显示热岛强度（不聚合）','maybeShowHint(push)','图例单位：t CO2e / 人 / 年','颜色越深表示人均排放越高','周熙','中国科学院地理科学与资源研究所','GS(2016)1666号','自然断点法分为七级','COUNTRY_LEVELS','各选择动态断点']) assert(source.includes(text),text);
  for(const text of ['configureLibertyFigureGround','removeLibertyNaturalEarth','FIGURE_GROUND_PALETTE','preferredPixelRatio','requestAnimationFrame(processHover)','renderWorldCopies: false','中文名称：','底图与版图：','1. 底图参照：','底图无国界，仅供地理参照，不作国界表达','2. 国家分级：','来源标准地图的审图号','3. 南海诸岛与岛礁：','4. 天地图预留：','默认关闭的天地图 WMTS 接入位','支持换用天地图/自然资源部标准底图并标注审图号','有效浏览器端 token','Referer 域名白名单','温室气体排放 · 温室气体直观呈现：可选择查看全部温室气体、化石燃料二氧化碳、甲烷和氧化亚氮四类气体情况。','ODbL','2026-12-16','fetchJsonInWorker','cluster: true','clusterMaxZoom: 4','heat-clusters-layer']) assert(source.includes(text),text);
  assert(fs.existsSync(path.join(ROOT,'src','json-worker.js')));
  for(const text of ['cooperativeGestures: true','watchPosition','deviceorientationabsolute','serviceWorker.register','locate-btn']) assert(source.includes(text),text);
  for(const text of ['heat-direct-toggle','heat-all-layer','heat-all-cities','heatDirect']) assert(source.includes(text),text);
  for(const text of ['official-supplements.geojson','official-country-outline','official-nine-dash-line','official-island-shoreline','official-island-labels','setCountryModeVisibility']) assert(source.includes(text),text);
  assert(!source.includes('setHoveredCountry')&&!source.includes('setHoveredHeat')&&!source.includes("['feature-state', 'hovered']")&&!source.includes("'fill-outline-color'"));
  for(const file of ['manifest.webmanifest','sw.js','icon.svg']) assert(fs.existsSync(pub(file)),file);
  const sw=fs.readFileSync(pub('sw.js'),'utf8'); assert(sw.includes("shuang-sheng-rechang-v3")&&sw.includes('/\\/data\\/rasters\\/')&&sw.includes('cached')&&sw.includes('return cached'));
  assert(tianditu.includes('enabled: false')&&tianditu.includes('REPLACE_WITH_TIANDITU_TOKEN')&&tianditu.includes('loadTiandituBasemap')&&tianditu.includes('buildTiandituTileUrls'));
  assert(!source.includes('raster-saturation')&&!source.includes("map.setPaintProperty(layer.id, 'raster-contrast'"));
  for(const text of ["id: 'official-boundary-line'","id: 'official-boundary-casing'","id: 'country-fill-outline'",'未明确指定','field-diagram','landing-orbit','landing-topline','现代地图学课程作业作者','open-standards','standards-dialog','approval-banner']) assert(!source.includes(text),text);
  assert(!/GS\(2021\)5443号|GS\(2023\)2767号/.test(source));assert(!/elevation-tiles-prod|terrarium|raster-dem|terrain-hillshade|terrain-toggle|AWS Open Data/i.test(source));
  for(const text of ['.landing-research','grid-template-columns: repeat(3, minmax(0, 1fr))','.landing-colophon','.landing-hero-copy','.work-title','.section-indicator','.back-home-link','.legend-topic']) assert(css.includes(text),text);
  for(const text of ['@media (min-width: 1800px)','@media (min-width: 3000px)','.hud-controls { top: 34px','width: min(1280px']) assert(css.includes(text),text);
  assert(source.includes('class="hud-dock"')&&source.includes('id="legend-toggle"')&&source.includes('id="time-panel"')&&source.includes('function setLegendCollapsed')&&source.includes('function mobileAccordion'));
  for(const text of ['chart-close','dismissed','展开控制面板','展开图例']) assert(!source.includes(text),text);
  for(const text of ['.hud-dock, .hud-controls, .hud-legend, .hud-method { display: contents; }','#panel-content { position: absolute; top: 174px; right: 6px','#legend { position: absolute; top: 174px; left: 6px','#sources { position: absolute; top: 174px; left: 6px; right: 6px; z-index: 41; width: auto','.hud-time { position: absolute; left: 6px; right: 6px; bottom: calc(16px + env','.hud-chart { position: absolute; left: 6px; right: 6px; bottom: calc(83px','.hud-chart.collapsed { height: 48px !important','height: 60px','top: 70px']) assert(css.includes(text),text);
  assert(!css.includes('.hud-chart.dismissed'));
  for(const text of ['.field-diagram','.thermal-lobe','.landing-orbit','.landing-topline','.research-eyebrow']) assert(!css.includes(text),text);
  const labels=[...source.matchAll(/data-region="[^"]+" type="button">([^<]+)<\/button>/g)].map(x=>x[1]);assert.deepEqual(labels,['中国','全球','亚洲','欧洲','北美洲','南美洲','非洲','大洋洲']);
});
test('最新文案：图集说明、放大首屏、无选项序号、新二级名称、精简指南与°C单位', () => {
  const source=fs.readFileSync(path.join(ROOT,'src','main.js'),'utf8')+fs.readFileSync(path.join(ROOT,'index.html'),'utf8'),css=fs.readFileSync(path.join(ROOT,'src','style.css'),'utf8');
  assert(!source.includes('>选项一<')&&!source.includes('>选项二<')&&!source.includes('option-index'));
  assert(source.includes('<h2 id="research-brief-title">图集说明</h2>')&&!source.includes('研究意义与可解决的问题')&&!source.includes('从排放到热暴露'));
  assert(source.includes('不同国家、行业和气体的温室气体排放呈现怎样的全球分布与时空变化')&&source.includes('全球 9345 个城市的昼间与夜间热岛强度')&&!source.includes('同一片天空下')&&!source.includes('相互映照'));
  assert(source.includes('并可勾选“直接显示热岛强度（不聚合）”查看全球城市热岛强度。')&&!source.includes('苏丹与南苏丹的 EDGAR 合并报告单元在地图显示为“苏丹”')&&source.includes('支持Ctrl+滚轮或双指缩放、拖动 Globe，“复位视图”可回到全球。'));
  assert(source.includes("function countryDetailName(code) { return code === 'SDN' ? '苏丹和南苏丹' : countryName(code); }"));
  assert(source.includes('覆盖 1970—2024 年（含氟气体自 1990 年起）')&&source.includes('覆盖 2001—2020 年，具体年份因指标而异'));
  assert(source.includes('本图集用国家、行业和气体统计呈现排放来源、构成及变化')&&source.includes('图集并列展示，不据此推断因果关系')&&!source.includes('减缓关注从源头减少温室气体排放')&&!source.includes('适应关注通过城市降温、遮阴、绿地和热健康防护等措施')&&!source.includes('全球尺度、长期累积的减缓问题'));
  assert(source.includes('识别不同国家和行业温室气体的排放特征与长期变化。')&&!source.includes('识别不同国家、气体和行业的排放特征与长期变化。'));
  assert(source.includes('点击城市可查看 2001—2020 年逐年变化折线')&&source.includes('2001—2020 年逐年变化折线')&&source.includes('城市较农村')&&!source.includes('城市较农村背景')&&!source.includes('点击城市可查看逐年序列')&&!source.includes('城市面积、气候区和逐年序列')&&!source.includes('城市编号 ${id}')&&!source.includes('气候区 ${fmt(p.zone, 0)}'));
  assert(!source.includes('chart-subtitle')&&!source.includes('国家、行业与城市热岛强度'));
  assert(!source.includes('id="tooltip"')&&!source.includes('class="tooltip"')&&!source.includes('hideTooltip'));
  assert(source.includes('温室气体直观呈现使用全球格网面积密度，颜色越亮表示单位面积年排放量越高')&&!source.includes('D281 栅格按面积密度分级'));
  assert(source.includes('温室气体直观呈现（全球格网面积密度）：')&&!source.includes('<strong>可解决的问题：</strong>')&&!source.includes('<strong>城市中文名：</strong>')&&!source.includes('<strong>国家中文名与中文搜索：</strong>')&&!source.includes('中国外交部官方国家中文名</p>')&&!source.includes('中文国家与城市搜索定位</p>'));
  assert(!source.includes('header-years')&&!source.includes('温室气体排放 1970—2024 / 城市热岛强度 2001—2020')&&source.includes('温室气体排放 <span class="mode-years">1970—2024</span>')&&source.includes('城市热岛强度 <span class="mode-years">2001—2020</span>')&&source.includes('中国科学院大学《现代地图学》课程作品'));
  assert(source.includes('填色面与可见国界共用同一 GS(2016)1666号官方派生几何')&&source.includes('九段线、钓鱼岛、赤尾屿和南海诸岛来自同一官方 SHP 包的附件并在各模式显示')&&!source.includes('不绘制国界线或轮廓'));
  assert(source.includes('>温室气体分级专题</button>')&&source.includes('>温室气体直观呈现</button>'));
  assert(!source.includes('>国家与行业</button>')&&!source.includes('>全球温室气体直观呈现</button>'));
  assert(!source.includes('先读图例再看地图'));
  assert(source.includes('图例单位：°C（城市区与农村区的平均地表温度差）')&&source.includes('Version 2 CSV 已经是带小数的浮点摄氏度温差')&&source.includes('不再乘以 0.01')&&!source.includes('农村背景')&&!source.includes('等于背景')&&!source.includes('城市序列'));
  assert(source.includes('圆内数字为聚合城市数；放大后显示单个城市热岛强度。'));
  assert(!source.includes('原始说明中的“摄氏度”换算尚未完成')&&!source.includes('单位待核验，不乘 0.01')&&!source.includes('负值保留'));
  assert(!source.includes('更冷（负值保留）')&&source.includes('负温差直接显示为蓝色'));
  assert(source.includes('function configureTimelineForMode')&&source.includes('const start = heatMode ? 2001 : 1970, end = heatMode ? 2020 : 2024')&&source.includes('[2001, 2005, 2010, 2015, 2020]')&&source.includes('年份 · 2001—2020'));
  assert(source.includes('温室气体排放 · 温室气体直观呈现：可选择查看全部温室气体、化石燃料二氧化碳、甲烷和氧化亚氮四类气体情况。')&&!source.includes('当前只读取${GAS_LABELS[state.gas]} ${state.year} 的四张瓦片'));
  assert(source.includes('function waitForRasterReady')&&source.includes('双缓冲')&&source.includes('rasterPendingSourceId')&&source.includes("$('details').hidden = mode === 'raster'")&&source.includes('pollSourceLoaded')&&source.includes('map.getZoom() > 4.2 || map.getZoom() < 1.55')&&source.includes('addProtocol')&&source.includes('removeProtocol')&&!source.includes('preloadRasterTiles')&&!source.includes('createImageBitmap(blob)'));
  assert(css.includes('.hud-method:not(.collapsed)')&&css.includes('width: min(680px, calc(100vw - 32px))')&&css.includes('font-size: 12px; line-height: 1.75')&&css.includes('font-size: 11.5px; line-height: 1.72'));
  assert(css.includes('font-size: clamp(64px, 10vw, 126px)')&&css.includes('font-size: clamp(16px, 1.55vw, 21px)'));
});
test('源码无随机假数据、无 EPSG 编号、无替换地图引擎库', () => {
  const files=[]; const walk=(d)=>{for(const e of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,e.name);if(e.isDirectory())walk(p);else if(/\.(js|css|html)$/.test(e.name))files.push(p);}}; walk(path.join(ROOT,'src')); walk(path.join(ROOT,'scripts'));
  const text=files.map((f)=>fs.readFileSync(f,'utf8')).join('\n'); assert(!/Math\.random\s*\(/.test(text)); assert(!/mockData/.test(text)); assert(!/EPSG\s*:?\s*\d{4,6}/i.test(text)); assert(!/(leaflet|openlayers|echarts)/i.test(JSON.stringify(JSON.parse(fs.readFileSync(path.join(ROOT,'package.json'),'utf8')).dependencies)));
});
test('dist 若存在则不含原始大数据，仅含网页派生资源', () => {
  const dist=path.join(ROOT,'dist'); if(!fs.existsSync(dist))return; assert(fs.existsSync(path.join(dist,'index.html'))); const bad=[]; let total={bytes:0,files:0};
  const walk=(d)=>{for(const e of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,e.name);if(e.isDirectory())walk(p);else{if(/\.(zip|xlsx|xls|tif|tiff|nc|rar|eps)$/i.test(e.name))bad.push(p);total.bytes+=fs.statSync(p).size;total.files++;}}};walk(dist);assert.deepEqual(bad,[]);assert(total.bytes<300*1024*1024,`dist ${mib(total.bytes)}`);
});

const sizes={}; for(const name of ['ghg','heat','rasters','boundaries','names'])sizes[name]=bytes(pub('data',name)); sizes.dist=fs.existsSync(path.join(ROOT,'dist'))?bytes(path.join(ROOT,'dist')):{bytes:0,files:0}; sizes.source=bytes(path.join(ROOT,'src'));
fs.mkdirSync(path.join(ROOT,'work'),{recursive:true});
fs.writeFileSync(path.join(ROOT,'work','artifact-sizes.json'),JSON.stringify(sizes,null,2)); console.log('\nSIZES'); for(const [k,v] of Object.entries(sizes))console.log(`${k.padEnd(14)} ${String(v.files).padStart(5)} files  ${mib(v.bytes)}`);
fs.writeFileSync(path.join(ROOT,'work','verify-results.json'),JSON.stringify({testedAt:new Date().toISOString(),tests,sizes},null,2));
const failed=tests.filter((t)=>!t.ok); console.log(`SUMMARY ${tests.length-failed.length}/${tests.length} passed`); if(failed.length)process.exit(1);
