#!/usr/bin/env node
// 官方标准世界地图行政区划 SHP → WGS84 精简 GeoJSON。
// 简化在 TopoJSON 共享弧段上进行，再导出 GeoJSON，避免逐面独立简化造成共享边界裂缝。
// 本脚本默认只写 official-world.*，不自动覆盖当前可视化底图；核验后再显式切换。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import * as shapefile from 'shapefile';
import proj4 from 'proj4';
import { topology } from 'topojson-server';
import { filter, filterAttached, filterWeight, presimplify, simplify } from 'topojson-simplify';
import { feature as topojsonFeature } from 'topojson-client';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { values: args } = parseArgs({ options: {
  input: { type: 'string', default: path.join(ROOT, 'data', '标准世界地图行政区划 GS(2016)1666号', '标准世界地图行政区划 GS(2016)1666号', '期刊出图版', 'shp') },
  output: { type: 'string', default: path.join(ROOT, 'data', 'boundaries') },
  totals: { type: 'string', default: path.join(ROOT, 'data', 'ghg', 'totals', 'ghg.json') },
  tolerance: { type: 'string', default: '0.02' },
  quantization: { type: 'string', default: '0' },
  'code-field': { type: 'string', default: 'SOC' },
  'code-map': { type: 'string', default: path.join(ROOT, 'scripts', 'config', 'gs2016-1666-code-map.json') },
  encoding: { type: 'string', default: 'auto' },
  basename: { type: 'string', default: 'world' },
  'prj-file': { type: 'string', default: '' },
  'source-proj': { type: 'string', default: 'GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS_1984",6378137,298.257223563]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]]' },
  'min-ring-area': { type: 'string', default: '0' },
  decimals: { type: 'string', default: '5' },
  'name-field': { type: 'string', default: 'FENAME' },
  force: { type: 'boolean', default: false },
  'allow-missing-codes': { type: 'boolean', default: false },
} });
const INPUT = path.resolve(args.input), OUTPUT = path.resolve(args.output), TOTALS = path.resolve(args.totals);
const log = (...x) => console.log(`[${new Date().toISOString()}]`, ...x);
const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const cleanCode = (value) => String(value ?? '').trim().toUpperCase().replace(/\s+/g, '_');
const CHINA = ['CHN', 'HKG', 'MAC', 'TWN'];
function locateSingle(dir, extension) {
  if (args.basename) {
    const file = path.join(dir, args.basename + extension);
    if (!fs.existsSync(file)) throw new Error(`${dir}: 缺少指定数据集 ${path.basename(file)}`);
    return file;
  }
  const found = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile() && e.name.toLowerCase().endsWith(extension)).map((e) => path.join(dir, e.name));
  if (!found.length) throw new Error(`${dir}: 缺少 ${extension} 文件`);
  if (found.length > 1) throw new Error(`${dir}: 找到多个 ${extension} 文件，请把输入整理为单一数据集：\n${found.join('\n')}`);
  return found[0];
}
function detectEncoding(shp) {
  if (args.encoding !== 'auto') return args.encoding;
  const cpg = shp.replace(/\.shp$/i, '.cpg');
  if (!fs.existsSync(cpg)) return 'utf8';
  const value = fs.readFileSync(cpg, 'utf8').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  if (['utf8', '65001', 'utf8bom'].includes(value)) return 'utf8';
  if (['gbk', '936', 'cp936', 'gb2312'].includes(value)) return 'gbk';
  if (['gb18030', '54936'].includes(value)) return 'gb18030';
  throw new Error(`无法识别 ${cpg} 的编码“${value}”；请用 --encoding 显式指定。`);
}
function geometryKind(geometry) { return geometry?.type === 'Polygon' || geometry?.type === 'MultiPolygon'; }
function eachCoord(geometry, fn) {
  const walk = (x) => { if (typeof x[0] === 'number') fn(x); else x.forEach(walk); };
  if (geometry?.coordinates) walk(geometry.coordinates);
}
function polygonsOf(geometry) {
  if (geometry?.type === 'Polygon') return [geometry.coordinates];
  if (geometry?.type === 'MultiPolygon') return geometry.coordinates;
  return [];
}
function ringArea(ring) { let a = 0; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1]; return Math.abs(a / 2); }
function geometryAudit(features) {
  let vertices = 0, rings = 0, openRings = 0, shortRings = 0, zeroAreaRings = 0, totalArea = 0;
  for (const feature of features) for (const polygon of polygonsOf(feature.geometry)) for (const ring of polygon) {
    rings++; vertices += ring.length;
    if (ring.length && (ring[0][0] !== ring.at(-1)[0] || ring[0][1] !== ring.at(-1)[1])) openRings++;
    if (ring.length < 4) shortRings++;
    if (ringArea(ring) === 0) zeroAreaRings++;
  }
  for (const feature of features) for (const polygon of polygonsOf(feature.geometry)) totalArea += ringArea(polygon[0]);
  return { features: features.length, rings, vertices, openRings, shortRings, zeroAreaRings, planarOuterAreaSquareDegrees: Number(totalArea.toFixed(6)) };
}
const coordinateDecimals = Math.min(7, Math.max(3, Math.round(Number(args.decimals) || 5)));
const coordinateFactor = 10 ** coordinateDecimals;
const roundCoordinate = (point) => [Math.round(point[0] * coordinateFactor) / coordinateFactor, Math.round(point[1] * coordinateFactor) / coordinateFactor];
const sameCoordinate = (a, b) => a[0] === b[0] && a[1] === b[1];
function cleanOpenLine(points) {
  const rounded = points.map(roundCoordinate), out = [rounded[0]];
  for (let i = 1; i < rounded.length - 1; i++) if (!sameCoordinate(rounded[i], out.at(-1))) out.push(rounded[i]);
  const last = rounded.at(-1);
  if (out.length > 1 && sameCoordinate(out.at(-1), last)) out.pop();
  out.push(last);
  return out;
}
function cleanRing(ring) {
  const out = [];
  for (const point of ring) { const rounded = roundCoordinate(point); if (!out.length || !sameCoordinate(rounded, out.at(-1))) out.push(rounded); }
  if (out.length > 1 && sameCoordinate(out[0], out.at(-1))) out.pop();
  if (out.length < 3) return out;
  out.push([...out[0]]);
  return out;
}
function orientation(a, b, c) { return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]); }
function pointOnSegment(a, b, p) { return p[0] >= Math.min(a[0], b[0]) && p[0] <= Math.max(a[0], b[0]) && p[1] >= Math.min(a[1], b[1]) && p[1] <= Math.max(a[1], b[1]); }
function segmentsIntersect(a, b, c, d) {
  const o1 = orientation(a, b, c), o2 = orientation(a, b, d), o3 = orientation(c, d, a), o4 = orientation(c, d, b);
  if (((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0))) return true;
  return (o1 === 0 && pointOnSegment(a, b, c)) || (o2 === 0 && pointOnSegment(a, b, d)) || (o3 === 0 && pointOnSegment(c, d, a)) || (o4 === 0 && pointOnSegment(c, d, b));
}
function ringSelfIntersection(ring) {
  const edgeCount = ring.length - 1;
  if (edgeCount < 3) return null;
  const segments = [];
  for (let i = 0; i < edgeCount; i++) {
    const a = ring[i], b = ring[i + 1];
    if (sameCoordinate(a, b)) return { a: i, b: i };
    segments.push({ i, a, b, minX: Math.min(a[0], b[0]), maxX: Math.max(a[0], b[0]), minY: Math.min(a[1], b[1]), maxY: Math.max(a[1], b[1]) });
  }
  segments.sort((a, b) => a.minX - b.minX);
  const active = [];
  for (const current of segments) {
    for (let k = active.length - 1; k >= 0; k--) if (active[k].maxX < current.minX) active.splice(k, 1);
    for (const other of active) {
      if (Math.abs(other.i - current.i) === 1 || (other.i === 0 && current.i === edgeCount - 1) || (current.i === 0 && other.i === edgeCount - 1)) continue;
      if (other.maxY < current.minY || other.minY > current.maxY) continue;
      if (segmentsIntersect(other.a, other.b, current.a, current.b)) return { a: other.i, b: current.i };
    }
    active.push(current);
  }
  return null;
}
function topologyRings(topologyDocument) {
  const rings = [], geometries = topologyDocument.objects.countries.geometries;
  for (const geometry of geometries) {
    const polygons = geometry.type === 'Polygon' ? [geometry.arcs] : geometry.arcs;
    for (const polygon of polygons) for (const refs of polygon) {
      const { coordinates, segmentArcs } = expandTopologyRing(topologyDocument, refs);
      rings.push({ code: geometry.properties.code, refs, coordinates, segmentArcs });
    }
  }
  return rings;
}
function expandTopologyRing(topologyDocument, refs) {
  const coordinates = [], segmentArcs = [];
  for (const ref of refs) {
    const arcIndex = ref < 0 ? ~ref : ref, source = topologyDocument.arcs[arcIndex], arc = ref < 0 ? [...source].reverse() : source;
    for (let k = coordinates.length ? 1 : 0; k < arc.length; k++) {
      if (coordinates.length) segmentArcs.push(arcIndex);
      coordinates.push(arc[k]);
    }
  }
  return { coordinates, segmentArcs };
}
function topologySelfIntersections(topologyDocument) {
  const problems = [];
  for (const ring of topologyRings(topologyDocument)) {
    const hit = ringSelfIntersection(ring.coordinates);
    if (hit) problems.push({ code: ring.code, a: hit.a, b: hit.b, points: [ring.coordinates[hit.a], ring.coordinates[hit.a + 1], ring.coordinates[hit.b], ring.coordinates[hit.b + 1]], arcIndexes: [ring.segmentArcs[hit.a], ring.segmentArcs[hit.b]].filter(Number.isInteger), refs: ring.refs });
  }
  return problems;
}
function topologyArcUses(topologyDocument) {
  const uses = Array.from({ length: topologyDocument.arcs.length }, () => new Set());
  for (const geometry of topologyDocument.objects.countries.geometries) {
    const code = geometry.properties.code, polygons = geometry.type === 'Polygon' ? [geometry.arcs] : geometry.arcs;
    for (const polygon of polygons) for (const refs of polygon) for (const ref of refs) uses[ref < 0 ? ~ref : ref].add(code);
  }
  return uses;
}
function adjacentPairsFromUses(uses) {
  const pairs = new Set();
  for (const codes of uses) {
    const list = [...codes].sort();
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) pairs.add(`${list[i]}|${list[j]}`);
  }
  return pairs;
}
function reconstructedTopologyAudit(features) {
  const rebuilt = topology({ countries: { type: 'FeatureCollection', features } }), uses = topologyArcUses(rebuilt), counts = uses.map((set) => set.size), pairSet = adjacentPairsFromUses(uses);
  return { arcs: rebuilt.arcs.length, sharedArcs: counts.filter((count) => count > 1).length, maxSharedArcUses: Math.max(0, ...counts), adjacentPairs: pairSet.size, pairSet };
}
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const outFile = path.join(OUTPUT, 'official-world.geojson'), outMeta = path.join(OUTPUT, 'official-world-meta.json');
if (!fs.existsSync(INPUT)) throw new Error(`输入目录不存在：${INPUT}\n请把 GS(2016)1666 原始 SHP 数据放入该目录，或用 --input 指定实际目录。原始文件不会被修改。`);
const shp = locateSingle(INPUT, '.shp'), dbf = locateSingle(INPUT, '.dbf'), shx = locateSingle(INPUT, '.shx');
const prj = args['prj-file'] ? path.resolve(args['prj-file']) : fs.existsSync(shp.replace(/\.shp$/i, '.prj')) ? shp.replace(/\.shp$/i, '.prj') : null;
const tolerance = Math.max(0, Number(args.tolerance) || 0), quantization = Number(args.quantization) === 0 ? 0 : Math.max(1000, Math.round(Number(args.quantization) || 100000));
const fingerprints = Object.fromEntries([shp, shx, dbf, ...(prj ? [prj] : [])].map((f) => [path.basename(f), sha256(f)]));
const settingsHash = sha(JSON.stringify({ fingerprints, tolerance, quantization, coordinateDecimals, codeField: args['code-field'], encoding: args.encoding, sourceProj: args['source-proj'], nameField: args['name-field'] }));
if (!args.force && fs.existsSync(outFile) && fs.existsSync(outMeta)) {
  try { const m = JSON.parse(fs.readFileSync(outMeta, 'utf8')); if (m.settingsHash === settingsHash && fs.statSync(outFile).size > 100) { log(`SKIP official world SHP: 输入哈希与参数一致，${m.output.features} 个要素`); process.exit(0); } } catch {}
}
log(`READ ${shp}`);
const encoding = detectEncoding(shp);
const raw = await shapefile.read(shp, dbf, { encoding });
const source = raw.features.filter((f) => geometryKind(f.geometry));
if (!source.length) throw new Error('SHP 中未读到 Polygon/MultiPolygon 要素。');
if (source.length !== raw.features.length) log(`WARN 跳过 ${raw.features.length - source.length} 个非面要素`);

// 坐标系：仅当 .prj 明确为 WGS84 时做恒等；其他投影用 proj4 转换，并由回算报告误差。
let crsMode = 'wgs84-identity', transform = null, sourceDescription = args['source-proj'] ? '显式 --source-proj 指定 WGS84 经纬度；原始 PRJ 文件未修改，哈希保留在报告中' : 'PRJ 明确为 WGS84 经纬度';
if (!prj && !args['source-proj']) throw new Error('缺少 .prj 且未提供 --source-proj；拒绝假定 SHP 为 WGS84。');
const crsText = args['source-proj'] || fs.readFileSync(prj, 'utf8').trim();
const looksWgs84 = /WGS[ _-]?(19)?84/i.test(crsText) && /GEOGCS|GEOGRAPHICCRS|GEODCRS/i.test(crsText);
if (!looksWgs84) {
  try {
    const converter = proj4(crsText, 'WGS84');
    transform = (coord) => converter.forward(coord);
    crsMode = 'proj4-reprojected-to-wgs84';
    sourceDescription = 'PRJ/--source-proj 投影坐标经 proj4 离线转换到 WGS84';
  } catch (error) { throw new Error(`无法为该坐标系建立转换：${error.message}。若它是专用制图坐标，必须先提供官方经纬网控制点反演，本脚本不会猜测。`); }
}
let transformed = 0;
for (const feature of source) eachCoord(feature.geometry, (coord) => {
  const next = transform ? transform(coord) : coord;
  if (!Number.isFinite(next[0]) || !Number.isFinite(next[1])) throw new Error('坐标转换得到非有限值。');
  coord[0] = next[0]; coord[1] = next[1]; transformed++;
});
const inputAudit = geometryAudit(source);
log(`SHP ${source.length} features, ${inputAudit.vertices} vertices, CRS=${crsMode}`);

// 属性表自动选择能同时识别 CHN/HKG/MAC/TWN 的代码字段。
const totals = fs.existsSync(TOTALS) ? JSON.parse(fs.readFileSync(TOTALS, 'utf8')) : { countryIds: [] }, targetCodes = new Set(totals.countryIds || []);
const codeFields = args['code-field'] ? [args['code-field']] : [...new Set(source.flatMap((f) => Object.keys(f.properties || {})))];
const codeField = args['code-field'] || codeFields.map((field) => { const found = new Set(source.map((f) => cleanCode(f.properties?.[field]))); return { field, hits: [...targetCodes].filter((c) => found.has(c)).length, china: found.has('CHN'), four: CHINA.every((c) => found.has(c)) }; }).sort((a, b) => Number(b.four) - Number(a.four) || b.hits - a.hits)[0]?.field;
if (!codeField || !source.some((f) => cleanCode(f.properties?.[codeField]) === 'CHN')) {
  const fields = [...new Set(source.flatMap((f) => Object.keys(f.properties || {})))];
  throw new Error(`无法在属性表中可靠识别 CHN 代码字段。可选字段：${fields.join(', ')}。请用 --code-field 指定；若该 SHP 使用自编代码，需先提供官方代码映射表，本脚本不会按名称猜测。`);
}
const nameField = args['name-field'] || [...new Set(source.flatMap((f) => Object.keys(f.properties || {})))].find((f) => /name|名称/i.test(f)) || codeField;
const codeMapDocument = args['code-map'] ? JSON.parse(fs.readFileSync(path.resolve(args['code-map']), 'utf8')) : {};
const codeMap = Object.fromEntries(Object.entries(codeMapDocument).map(([source, value]) => [cleanCode(source), cleanCode(typeof value === 'string' ? value : value?.code || source)]));
const nameMap = Object.fromEntries(Object.entries(codeMapDocument).filter(([, value]) => typeof value === 'object' && value?.name).map(([source, value]) => [cleanCode(source), String(value.name)]));
const codeCorrections = Object.entries(codeMapDocument).filter(([, value]) => typeof value === 'object').map(([source, value]) => ({ sourceCode: cleanCode(source), targetCode: cleanCode(value.code || source), name: value.name || null, reason: value.reason || null }));
function pointInRing(point, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
    if ((yi > point[1]) !== (yj > point[1]) && point[0] < (xj - xi) * (point[1] - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function pointInPolygons(point, polygons) { return polygons.some((poly) => pointInRing(point, poly[0]) && !poly.slice(1).some((hole) => pointInRing(point, hole))); }
const grouped = new Map();
for (const f of source) {
  const old = cleanCode(f.properties?.[codeField]), mapped = cleanCode(codeMap[old] || old), code = old === 'HKG' || old === 'MAC' || old === 'TWN' ? 'CHN' : mapped;
  if (!/^[A-Z0-9]{3}$/.test(old)) continue;
  let g = grouped.get(code); if (!g) grouped.set(code, g = { code, names: [], components: new Set(), polygons: [] });
  g.names.push(nameMap[old] || String(f.properties?.[nameField] ?? old)); g.components.add(old); g.polygons.push(...polygonsOf(f.geometry));
}
const cnGroup = grouped.get('CHN');
const chinaAnchors = [{ name: '台北', point: [121.565, 25.033] }, { name: '香港', point: [114.169, 22.319] }, { name: '澳门', point: [113.543, 22.187] }];
const chinaSeparate = cnGroup && CHINA.every((code) => cnGroup.components.has(code));
const chinaUnifiedAnchors = cnGroup ? chinaAnchors.filter((x) => pointInPolygons(x.point, cnGroup.polygons)).map((x) => x.name) : [];
const chinaUnified = !chinaSeparate && cnGroup && chinaUnifiedAnchors.length === chinaAnchors.length;
if (!chinaSeparate && !chinaUnified) throw new Error('中国制图单元既不是分开的 CHN/HKG/MAC/TWN 四要素，也未在 CHN 多边形内同时验证到台北、香港、澳门；停止输出。');
const unifiedCovers = chinaUnified ? ['HKG', 'MAC', 'TWN'] : [];
const missingCodes = [...targetCodes].filter((c) => !grouped.has(c) && !unifiedCovers.includes(c)).sort(), nonSpatialMissing = missingCodes.filter((c) => ['AIR', 'SEA'].includes(c)), blockingMissing = missingCodes.filter((c) => !['AIR', 'SEA'].includes(c));
if (blockingMissing.length && !args['allow-missing-codes']) throw new Error(`官方 SHP 缺少 EDGAR 陆域目标代码 ${blockingMissing.join(', ')}（共 ${blockingMissing.length}）。请核对官方代码映射并用 --code-map 指定；确认为已核实缺失或非陆域后才可传 --allow-missing-codes，报告会保留。`);
const merged = [];
for (const g of grouped.values()) {
  if (targetCodes.size && !targetCodes.has(g.code)) continue;
  merged.push({ type: 'Feature', id: merged.length + 1, properties: { code: g.code, name: g.code === 'CHN' ? '中华人民共和国' : g.names[0], sourceName: g.names[0], components: [...g.components].sort(), auditComponents: g.code === 'CHN' ? (chinaUnified ? ['CHN', 'HKG', 'MAC', 'TWN'] : [...g.components].sort()) : undefined, polygonParts: g.polygons.length }, geometry: { type: 'MultiPolygon', coordinates: g.polygons } });
}
merged.sort((a, b) => a.properties.code.localeCompare(b.properties.code));
merged.forEach((f, i) => { f.id = i + 1; });
if (!merged.some((f) => f.properties.code === 'CHN' && f.properties.auditComponents?.length === 4)) throw new Error('中国制图单元审计组成不完整，停止输出。');
const mergedAudit = geometryAudit(merged);
log(`MERGED ${merged.length} target features; China=CHN+HKG+MAC+TWN; missing EDGAR codes=${missingCodes.length}`);

// 共享弧段拓扑简化：先 quantize 建拓扑，再对 arcs 统一简化，最后导出 GeoJSON。
// 对统一 CHN 面中承载台北/香港/澳门锚点的极小独立环原样保护，避免小面在阈值简化时被抹掉；
// 其余国家面及中国主体的共享边界仍在同一拓扑弧段上统一简化。
const protectedChinaPolygons = [];
if (chinaUnified) {
  const cn = merged.find((f) => f.properties.code === 'CHN'), parts = polygonsOf(cn.geometry), used = new Set();
  for (const anchor of chinaAnchors) {
    const candidates = parts.map((poly, index) => ({ poly, index, area: ringArea(poly[0]) })).filter((x) => pointInPolygons(anchor.point, [x.poly])).sort((a, b) => a.area - b.area);
    if (!candidates.length) throw new Error(`保护阶段找不到锚点 ${anchor.name}`);
    if (!used.has(candidates[0].index)) { used.add(candidates[0].index); protectedChinaPolygons.push(candidates[0].poly); }
  }
  cn.properties.protectedAnchorPolygonParts = used.size;
}
const topologyFeatures = merged.map((f) => f.properties.code === 'CHN' && protectedChinaPolygons.length ? { ...f, geometry: { type: 'MultiPolygon', coordinates: polygonsOf(f.geometry).filter((poly) => !protectedChinaPolygons.some((p) => p === poly)) } } : f);
const countriesObject = { countries: { type: 'FeatureCollection', features: topologyFeatures } };
const beforeTopology = quantization ? topology(countriesObject, quantization) : topology(countriesObject);
const sharedArcsBefore = beforeTopology.arcs.length;
const presimplifiedTopology = presimplify(beforeTopology);
let simplifiedTopology = presimplifiedTopology;
const beforeVertices = mergedAudit.vertices;
if (tolerance > 0) simplifiedTopology = simplify(simplifiedTopology, tolerance);
// 统一舍入到固定小数位并清理 TopoJSON 简化产生的重复顶点；共享弧段保持同一对象，不会产生两侧不同的接缝。
const fallbackByArcRef = new Map();
simplifiedTopology.arcs = simplifiedTopology.arcs.map((arc, index) => {
  const cleaned = cleanOpenLine(arc);
  fallbackByArcRef.set(cleaned, cleanOpenLine(presimplifiedTopology.arcs[index].map((point) => [point[0], point[1]])));
  return cleaned;
});
const originalIndexByArcRef = new Map(simplifiedTopology.arcs.map((arc, index) => [arc, index]));
const fallbackArcRefs = new Set(fallbackByArcRef.values());
let repairedArcs = 0;
// 去除简化后退化或小于显示阈值的独立小环；凡是与他国共享弧段的边界环一律保留，避免小邻国先被删除后形成边界缝隙。
const attachedRing = filterAttached(simplifiedTopology);
for (const geometry of simplifiedTopology.objects.countries.geometries) {
  const polygons = geometry.type === 'Polygon' ? [geometry.arcs] : geometry.arcs;
  for (const polygon of polygons) for (const refs of polygon) {
    if (!attachedRing(refs)) continue;
    const { coordinates } = expandTopologyRing(simplifiedTopology, refs);
    if (coordinates.length >= 4 && ringArea(coordinates) > 0) continue;
    for (const ref of refs) {
      const index = ref < 0 ? ~ref : ref, current = simplifiedTopology.arcs[index], fallback = fallbackByArcRef.get(current);
      if (!fallback || fallbackArcRefs.has(current)) continue;
      simplifiedTopology.arcs[index] = fallback;
      originalIndexByArcRef.set(fallback, originalIndexByArcRef.get(current));
      fallbackArcRefs.add(fallback);
      repairedArcs++;
    }
  }
}
const smallRing = filterWeight(simplifiedTopology, Math.max(Number.MIN_VALUE, Number(args['min-ring-area']) || 0));
simplifiedTopology = filter(simplifiedTopology, (ring) => {
  const { coordinates } = expandTopologyRing(simplifiedTopology, ring);
  return coordinates.length >= 4 && ringArea(coordinates) > 0 && (attachedRing(ring) || smallRing(ring));
});
for (let pass = 0; pass < 100; pass++) {
  const problems = topologySelfIntersections(simplifiedTopology);
  if (!problems.length) break;
  let restored = 0;
  for (const problem of problems) {
    let candidates = [...new Set(problem.arcIndexes)];
    if (!candidates.some((index) => !fallbackArcRefs.has(simplifiedTopology.arcs[index]))) {
      candidates = [...new Set(problem.refs.map((ref) => ref < 0 ? ~ref : ref))];
    }
    for (const index of candidates) {
      const current = simplifiedTopology.arcs[index], fallback = fallbackByArcRef.get(current);
      if (!fallback || fallbackArcRefs.has(current)) continue;
      simplifiedTopology.arcs[index] = fallback;
      originalIndexByArcRef.set(fallback, originalIndexByArcRef.get(current));
      fallbackArcRefs.add(fallback);
      restored++; repairedArcs++;
    }
  }
  if (!restored) throw new Error(`拓扑简化后仍有无法通过恢复共享弧段消除的自相交：${JSON.stringify(problems.slice(0, 3).map(({ code, a, b, points, arcIndexes }) => ({ code, a, b, points, arcIndexes })))}`);
}
const originalArcUses = topologyArcUses(beforeTopology), expectedAdjacentPairs = adjacentPairsFromUses(originalArcUses);
const pairKeysByOriginalArc = originalArcUses.map((codes) => {
  const list = [...codes].sort(), pairs = [];
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) pairs.push(`${list[i]}|${list[j]}`);
  return pairs;
});
for (let pass = 0; pass < 20; pass++) {
  const currentPairs = adjacentPairsFromUses(topologyArcUses(simplifiedTopology));
  const missingPairs = [...expectedAdjacentPairs].filter((pair) => !currentPairs.has(pair));
  if (!missingPairs.length) break;
  let restored = 0;
  for (let index = 0; index < simplifiedTopology.arcs.length; index++) {
    const current = simplifiedTopology.arcs[index], originalIndex = originalIndexByArcRef.get(current);
    if (!pairKeysByOriginalArc[originalIndex]?.some((pair) => missingPairs.includes(pair)) || fallbackArcRefs.has(current)) continue;
    const fallback = fallbackByArcRef.get(current);
    if (!fallback) continue;
    simplifiedTopology.arcs[index] = fallback;
    originalIndexByArcRef.set(fallback, originalIndex);
    fallbackArcRefs.add(fallback);
    restored++; repairedArcs++;
  }
  if (!restored) throw new Error(`拓扑简化后相邻单元共享边界缺失，恢复共享弧段后仍无法闭合：${missingPairs.slice(0, 5).join(', ')}`);
}
const exported = topojsonFeature(simplifiedTopology, simplifiedTopology.objects.countries);
const originalByCode = new Map(merged.map((f) => [f.properties.code, f])), restoredSmallFeatures = [];
const finalFeatures = exported.features.map((f, i) => {
  if (!f.geometry || !polygonsOf(f.geometry).length) { const original = originalByCode.get(f.properties.code); restoredSmallFeatures.push(f.properties.code); return { ...original, id: i + 1 }; }
  return { ...f, id: i + 1 };
});
const presentCodes = new Set(finalFeatures.map((f) => f.properties.code));
for (const original of merged) if (!presentCodes.has(original.properties.code)) { restoredSmallFeatures.push(original.properties.code); finalFeatures.push({ ...original, id: finalFeatures.length + 1 }); }
finalFeatures.sort((a, b) => a.properties.code.localeCompare(b.properties.code)).forEach((f, i) => { f.id = i + 1; });
if (protectedChinaPolygons.length) {
  const finalCN = finalFeatures.find((f) => f.properties.code === 'CHN');
  if (!finalCN) throw new Error('拓扑简化后丢失 CHN 主体');
  finalCN.geometry.coordinates.push(...protectedChinaPolygons);
  finalCN.properties = { ...finalCN.properties, polygonParts: finalCN.geometry.coordinates.length };
  finalCN.properties.protectedAnchorPolygonParts = protectedChinaPolygons.length;
}
for (const feature of finalFeatures) for (const polygon of polygonsOf(feature.geometry)) for (let i = 0; i < polygon.length; i++) polygon[i] = cleanRing(polygon[i]);
const outputAudit = geometryAudit(finalFeatures);
if (outputAudit.openRings || outputAudit.shortRings || outputAudit.zeroAreaRings) {
  const invalid = [];
  for (const feature of finalFeatures) for (const polygon of polygonsOf(feature.geometry)) for (const ring of polygon) if (ring.length < 4 || ring[0][0] !== ring.at(-1)[0] || ring[0][1] !== ring.at(-1)[1] || ringArea(ring) === 0) invalid.push({ code: feature.properties.code, length: ring.length, area: ringArea(ring) });
  throw new Error(`精简后拓扑审计失败：open=${outputAudit.openRings}, short=${outputAudit.shortRings}, zeroArea=${outputAudit.zeroAreaRings}; ${JSON.stringify(invalid.slice(0, 12))}`);
}
const selfIntersectionSamples = [];
for (const feature of finalFeatures) for (const polygon of polygonsOf(feature.geometry)) for (const ring of polygon) {
  const hit = ringSelfIntersection(ring);
  if (hit) selfIntersectionSamples.push({ code: feature.properties.code, ...hit });
}
if (selfIntersectionSamples.length) throw new Error(`精简后仍有 ${selfIntersectionSamples.length} 个环自相交：${JSON.stringify(selfIntersectionSamples.slice(0, 5))}`);
const reconstructedAudit = reconstructedTopologyAudit(finalFeatures);
const missingAdjacentPairs = [...expectedAdjacentPairs].filter((pair) => !reconstructedAudit.pairSet.has(pair));
if (missingAdjacentPairs.length) throw new Error(`精简后相邻单元之间缺少共享边界：${missingAdjacentPairs.slice(0, 5).join(', ')}`);
const finalChina = finalFeatures.find((f) => f.properties.code === 'CHN');
if (!finalChina || (chinaUnified && !chinaAnchors.every((anchor) => pointInPolygons(anchor.point, polygonsOf(finalChina.geometry))))) throw new Error('简化后中国多边形丢失台北、香港或澳门锚点，停止输出。');
// 同一 GS(2016)1666 官方 SHP 包内的南海归属范围线与岛礁轮廓附件，原样转换、不换来源。
const supplementFeatures = [];
const supplementStats = { nineDashLines: 0, islandLines: 0, labelPoints: 0, diaoyuFound: false, chiweiFound: false, southSeaIslands: 0 };
const shpDirectory = path.dirname(shp);
const supplementFiles = [['九段线.shp', 'nine-dash-line'], ['south_sea.shp', 'island-shore']];
const islandCandidates = [];
for (const [fileName, kind] of supplementFiles) {
  const sourcePath = path.join(shpDirectory, fileName), dbfPath = sourcePath.replace(/\.shp$/i, '.dbf');
  if (!fs.existsSync(sourcePath) || !fs.existsSync(dbfPath)) continue;
  const parsed = await shapefile.read(sourcePath, dbfPath, { encoding });
  for (const feature of parsed.features) {
    const geometry = feature.geometry;
    if (!geometry || !['LineString', 'MultiLineString', 'Polygon', 'MultiPolygon'].includes(geometry.type)) continue;
    const lines = geometry.type === 'LineString' ? [geometry.coordinates] : geometry.type === 'MultiLineString' ? geometry.coordinates : polygonsOf(geometry).map((polygon) => polygon[0]);
    for (const line of lines) {
      const coords = line.map((coord) => {
        const next = transform ? transform(coord) : coord;
        if (!Number.isFinite(next[0]) || !Number.isFinite(next[1]) || Math.abs(next[0]) > 180 || Math.abs(next[1]) > 90) throw new Error(`${fileName}: 附件坐标转换结果超出 WGS84 经纬度范围：${JSON.stringify(next)}`);
        return roundCoordinate(next);
      });
      const xs = coords.map((p) => p[0]), ys = coords.map((p) => p[1]);
      const bbox = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
      supplementFeatures.push({ type: 'Feature', properties: { kind, sourceFile: fileName, sourceApprovalNumber: 'GS(2016)1666号' }, geometry: { type: 'LineString', coordinates: coords } });
      if (kind === 'nine-dash-line') supplementStats.nineDashLines++;
      else {
        supplementStats.islandLines++;
        const center = [(bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2];
        islandCandidates.push({ center, bbox, area: (bbox[2] - bbox[0]) * (bbox[3] - bbox[1]) });
        if (bbox[0] >= 108 && bbox[2] <= 121 && bbox[1] >= 3 && bbox[3] <= 22) supplementStats.southSeaIslands++;
      }
    }
  }
}
const largestInBounds = (minLon, minLat, maxLon, maxLat) => islandCandidates.filter((item) => item.center[0] >= minLon && item.center[0] <= maxLon && item.center[1] >= minLat && item.center[1] <= maxLat).sort((a, b) => b.area - a.area)[0];
const diaoyu = largestInBounds(123.43, 25.70, 123.52, 25.79);
const chiwei = largestInBounds(124.50, 25.85, 124.65, 25.98);
for (const [label, item] of [['钓鱼岛', diaoyu], ['赤尾屿', chiwei]]) if (item) {
  supplementFeatures.push({ type: 'Feature', properties: { kind: 'official-island-label', label, sourceFile: 'south_sea.shp', sourceApprovalNumber: 'GS(2016)1666号' }, geometry: { type: 'Point', coordinates: item.center } });
  supplementStats.labelPoints++;
  if (label === '钓鱼岛') supplementStats.diaoyuFound = true; else supplementStats.chiweiFound = true;
}
const southSea = islandCandidates.filter((item) => item.bbox[0] >= 108 && item.bbox[2] <= 121 && item.bbox[1] >= 3 && item.bbox[3] <= 22);
if (southSea.length) {
  const center = [0, 1].map((axis) => Number((southSea.reduce((sum, item) => sum + item.center[axis], 0) / southSea.length).toFixed(5)));
  supplementFeatures.push({ type: 'Feature', properties: { kind: 'official-island-label', label: '南海诸岛', sourceFile: 'south_sea.shp', sourceApprovalNumber: 'GS(2016)1666号' }, geometry: { type: 'Point', coordinates: center } });
  supplementStats.labelPoints++;
}
fs.mkdirSync(OUTPUT, { recursive: true });
const supplementFile = path.join(OUTPUT, 'official-supplements.geojson');
fs.writeFileSync(supplementFile + '.tmp', JSON.stringify({ type: 'FeatureCollection', features: supplementFeatures })); fs.renameSync(supplementFile + '.tmp', supplementFile);
const geojson = { type: 'FeatureCollection', features: finalFeatures };
fs.mkdirSync(OUTPUT, { recursive: true });
fs.writeFileSync(outFile + '.tmp', JSON.stringify(geojson)); fs.renameSync(outFile + '.tmp', outFile);
const correctionGroups = new Map();
for (const item of codeCorrections) { if (!correctionGroups.has(item.targetCode)) correctionGroups.set(item.targetCode, []); correctionGroups.get(item.targetCode).push(item); }
const aggregateUnits = [...correctionGroups.entries()].filter(([, items]) => items.length > 1).map(([code, items]) => ({ code, label: items[0].name, components: items.map((item) => item.sourceCode).sort(), rule: '多个官方源几何合并为同一 EDGAR 报告单元；保留全部组成面与来源审计，按合并人口分母计算人均值。' }));
const meta = { schemaVersion: 3, sourceApprovalNumber: 'GS(2016)1666号', source: '用户提供的官方标准世界地图行政区划 SHP；须由原始官方下载包与哈希证明来源', sourceFiles: fingerprints, encoding, coordinateReference: 'WGS84 经纬度（输出）', crsMode, sourceCrsDescription: sourceDescription, rule: '只转换坐标与简化显示几何；原始 SHP 不修改；不更换国界来源；代码纠正与合并报告单元逐项记录在 codeCorrections/aggregateUnits', codeField, codeMap: args['code-map'] ? path.basename(args['code-map']) : null, codeCorrections, aggregateUnits, nameField, chinaUnit: { code: 'CHN', components: CHINA, representation: chinaUnified ? 'unified CHN polygon already contains Taiwan, Hong Kong and Macao' : 'separate CHN/HKG/MAC/TWN source features merged', sourceCodes: chinaUnified ? ['CHN'] : CHINA, verifiedInternalAnchors: chinaUnified ? chinaUnifiedAnchors : [], postSimplificationVerified: true, protectedSmallIslandPolygonParts: protectedChinaPolygons.length, rule: '同一来源的中国面保持完整；不删除重要岛屿，不用第三方几何补齐' }, supplements: { file: 'official-supplements.geojson', sourceFiles: supplementFiles.map(([name]) => name), sourceApprovalNumber: 'GS(2016)1666号', ...supplementStats }, topology: { method: 'TopoJSON shared-arc topology; presimplify and simplify shared arcs, repair invalid simplified arcs from full topology, rebuild topology for validation, convert to GeoJSON, restore whole small-island features that would otherwise disappear', quantization, coordinateDecimals, simplificationWeight: tolerance, minRingAreaSquareDegrees: Math.max(0, Number(args['min-ring-area']) || 0), sharedArcs: sharedArcsBefore, restoredSmallFeatures, repairedArcs, selfIntersections: selfIntersectionSamples.length, missingAdjacentPairs: missingAdjacentPairs.length, reconstructedSharedArcs: reconstructedAudit.sharedArcs, reconstructedMaxSharedArcUses: reconstructedAudit.maxSharedArcUses, reconstructedAdjacentPairs: reconstructedAudit.adjacentPairs, note: '共享边界在统一拓扑弧段上简化；所有输出坐标统一到固定小数位；简化产生自相交或相邻单元共享边界缺失时恢复对应完整共享弧段，并在导出后重建拓扑复核；共享边界含中国主体；台北/香港/澳门所在极小独立环原样保护；若小岛国整体被阈值抹除则恢复其原始几何，确保国家不消失' }, counts: { input: inputAudit, merged: mergedAudit, output: outputAudit, removedVertices: Math.max(0, beforeVertices - outputAudit.vertices), targetCodes: targetCodes.size, matchedTargets: merged.length, missingEdgarCodes: missingCodes, nonSpatialMissing, blockingMissing }, caveats: ['输出是供全球统计分级面使用的精简件，不用于大比例尺边界判断。', '审图号仅对应原始官方标准地图；专题叠加后的课程地图未获自动审核。', '若原始 .prj 非 WGS84 或存在专用制图坐标，proj4 无法替代官方经纬网控制点反演；运行报告必须人工审阅。'], settingsHash };
fs.writeFileSync(outMeta + '.tmp', JSON.stringify(meta, null, 2)); fs.renameSync(outMeta + '.tmp', outMeta);
try { fs.unlinkSync(path.join(OUTPUT, 'official-world.topojson')); } catch {}
log(`DONE ${finalFeatures.length} features, vertices ${beforeVertices} → ${outputAudit.vertices}, ${fs.statSync(outFile).size} bytes`);
log(`SUPPLEMENTS ${supplementStats.nineDashLines} range lines, ${supplementStats.islandLines} island shorelines (${supplementStats.southSeaIslands} South China Sea), ${supplementStats.labelPoints} labels; Diaoyu=${supplementStats.diaoyuFound}, Chiwei=${supplementStats.chiweiFound}`);
log('NEXT 核验 official-world-meta.json 后，显式将输出交由应用使用；不再生成或保留 geoBoundaries 备用边界。');
