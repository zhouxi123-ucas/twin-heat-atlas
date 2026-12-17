#!/usr/bin/env node
// 将 9345 个 UrbanId 坐标匹配到 GeoNames cities500 最近居民点，并从 alternateNamesV2 取中文名。
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import ExcelJS from 'exceljs';
import unzipper from 'unzipper';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { values: args } = parseArgs({ options: {
  cityInfo: { type: 'string', default: path.join(ROOT, 'data', '2001-2020年全球9345个城市热岛强度数据', 'CityInfo.xlsx') },
  cities: { type: 'string', default: path.join(ROOT, 'work', 'cities500.zip') },
  alternate: { type: 'string', default: path.join(ROOT, 'work', 'alternateNamesV2.zip') },
  output: { type: 'string', default: path.join(ROOT, 'data', 'heat', 'city-names.json') }, force: { type: 'boolean', default: false },
} });
const log = (...x) => console.log(`[${new Date().toISOString()}]`, ...x), OUTPUT = path.resolve(args.output);
if (!args.force && fs.existsSync(OUTPUT)) {
  try { const x = JSON.parse(fs.readFileSync(OUTPUT, 'utf8')); if (x.schemaVersion === 1 && x.counts?.cities === 9345 && x.counts?.matched === 9345 && x.counts?.chineseNames === 9345) { log('SKIP city names: 9345/9345 matched Chinese names'); process.exit(0); } } catch {}
}
const clean = (v) => v && typeof v === 'object' && 'result' in v ? v.result : v, wb = new ExcelJS.Workbook(); await wb.xlsx.readFile(path.resolve(args.cityInfo));
const ws = wb.getWorksheet('Sheet1'), urban = [];
for (let r = 2; r <= ws.rowCount; r++) { const id = clean(ws.getRow(r).getCell(1).value); if (!Number.isInteger(id)) continue; const lon = +clean(ws.getRow(r).getCell(3).value), lat = +clean(ws.getRow(r).getCell(4).value); if (!Number.isFinite(lon) || !Number.isFinite(lat)) throw new Error(`CityInfo row ${r} 坐标异常`); urban.push({ id, lon, lat }); }
if (urban.length !== 9345) throw new Error(`CityInfo 城市数 ${urban.length}`);

log('reading GeoNames cities500');
const cz = await unzipper.Open.file(path.resolve(args.cities)), cr = readline.createInterface({ input: cz.files[0].stream() });
const geoCities = [], grid = new Map(), cell = 0.25, key = (x, y) => `${x}:${y}`;
for await (const line of cr) {
  if (!line) continue; const c = line.split('\t'), lat = +c[4], lon = +c[5]; if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
  const rec = { id: +c[0], name: c[1], ascii: c[2], alt: c[3], lat, lon, code: c[7], cc: c[8], population: +c[14] || 0 }; geoCities.push(rec);
  if (rec.code === 'PPLX') continue; // 城市内部街区/分区，不作为整座城市名称
  const k = key(Math.floor(lon / cell), Math.floor(lat / cell)); let a = grid.get(k); if (!a) grid.set(k, a = []); a.push(rec);
}
function distKm(a, b) { const R = 6371.0088, p1 = a.lat * Math.PI / 180, p2 = b.lat * Math.PI / 180, dp = (b.lat - a.lat) * Math.PI / 180, dl = (b.lon - a.lon) * Math.PI / 180; const h = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); }
let matched = 0, farthest = 0, maxDist = 0;
for (const u of urban) {
  let best = null, bestD = Infinity, bestScore = Infinity, cx = Math.floor(u.lon / cell), cy = Math.floor(u.lat / cell);
  // 在城市群内排除 PPLX 街区后，按“距离 − 40·log10(人口)”偏向独立建制城市/区域中心。
  for (let radius = 1; radius <= 40 && (!best || radius <= 6); radius++) for (let dx = -radius; dx <= radius; dx++) for (let dy = -radius; dy <= radius; dy++) {
    if (radius > 6 && Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue;
    if (radius > 1 && radius <= 6 && Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue;
    for (const c of grid.get(key(cx + dx, cy + dy)) || []) { const d = distKm(u, c), score = d - 40 * Math.log10(c.population + 10); if (score < bestScore || (score === bestScore && c.population > (best?.population || 0))) { best = c; bestD = d; bestScore = score; } }
  }
  if (!best) throw new Error(`UrbanId ${u.id}: 10°内无 GeoNames 居民点`); u.geoId = best.id; u.geoName = best.name; u.distanceKm = bestD; u.geoAlt = best.alt; u.cc = best.cc; matched++; maxDist = Math.max(maxDist, bestD); if (bestD > farthest) farthest = bestD;
}
log(`matched ${matched}/${urban.length}; farthest nearest-place ${maxDist.toFixed(1)} km`);
const wanted = new Set(urban.map((u) => u.geoId)), zh = new Map();
log('reading alternateNamesV2 Chinese entries');
const az = await unzipper.Open.file(path.resolve(args.alternate)), entry = az.files.find((f) => f.path === 'alternateNamesV2.txt');
if (!entry) throw new Error('alternateNamesV2.zip 缺少 alternateNamesV2.txt');
const ar = readline.createInterface({ input: entry.stream() }); const langs = new Map([['zh-Hans', 6], ['zh-CN', 6], ['zh-SG', 5], ['zh', 5], ['zh-Hant', 3], ['zh-TW', 2], ['zh-HK', 2], ['yue', 1]]); let scanned = 0, picks = 0;
for await (const line of ar) {
  if (!line) continue; scanned++; const c = line.split('\t'), id = +c[1], rank = langs.get(c[2]); if (!rank || !wanted.has(id)) continue;
  const name = c[3] || ''; if (!/\p{Script=Han}/u.test(name) || /[A-Za-z]{3,}/.test(name)) continue;
  const score = rank * 2 + (c[4] === '1' ? 2 : 0) + (c[5] === '1' ? 1 : 0); const old = zh.get(id);
  if (!old || score > old.score || (score === old.score && name.length < old.name.length)) { zh.set(id, { name, score }); picks++; }
}
const names = {}; let chinese = 0; const unresolved = [];
for (const u of urban) {
  const chosenId = u.geoId, name = zh.get(chosenId)?.name;
  if (!name) unresolved.push(u.id); else chinese++;
  names[u.id] = { nameZh: name || null, nameOriginal: u.geoName, geonameId: chosenId, distanceKm: +u.distanceKm.toFixed(2), countryCode: u.cc, matchMethod: name ? 'geonames-zh-alias' : 'pending-translation' };
}
const out = { schemaVersion: 1, method: 'UrbanId WGS84 坐标匹配 GeoNames cities500 独立居民点（排除 PPLX 街区并按人口加权）；优先使用 alternateNamesV2 的官方中文别名；不是原始数据自带字段', source: 'GeoNames cities500 + alternateNamesV2', sourceUrls: ['https://download.geonames.org/export/dump/cities500.zip', 'https://download.geonames.org/export/dump/alternateNamesV2.zip'], license: 'GeoNames Creative Commons Attribution 4.0 License', retrievalDate: new Date().toISOString().slice(0, 10), counts: { cities: urban.length, matched, chineseNames: chinese, translationPending: unresolved.length, geonamesLoaded: geoCities.length, alternateRowsScanned: scanned, alternateChinesePicks: zh.size, maxMatchDistanceKm: +Math.max(...Object.values(names).map((x) => x.distanceKm)).toFixed(2) }, names };
fs.mkdirSync(path.dirname(OUTPUT), { recursive: true }); fs.writeFileSync(OUTPUT + '.tmp', JSON.stringify(out)); fs.renameSync(OUTPUT + '.tmp', OUTPUT);
log(`DONE city names: ${chinese}/9345 Chinese; unresolved ${unresolved.length}; max distance ${maxDist.toFixed(1)} km${unresolved.length ? `; first unresolved ${unresolved.slice(0, 20).join(',')}` : ''}`);
