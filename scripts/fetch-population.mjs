#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { values: args } = parseArgs({ options: { output: { type: 'string', default: path.join(ROOT, 'data', 'ghg', 'population.json') }, force: { type: 'boolean', default: false }, 'recompute-only': { type: 'boolean', default: false } } });
const OUTPUT = path.resolve(args.output);
const log = (...x) => console.log(`[${new Date().toISOString()}]`, ...x);
const STAMP = new Date().toISOString();
function combineValues(rows, components) {
  const parts = components.map((id) => rows.find((row) => row.iso3 === id));
  if (parts.some((part) => !part)) throw new Error(`人口表缺少 ${components.join('/')} 之一`);
  return Array.from({ length: 55 }, (_, y) => {
    const values = parts.map((part) => part.values[y]);
    return values.every((value) => value != null) ? values.reduce((sum, value) => sum + value, 0) : null;
  });
}
function attachAggregateValues(data) {
  const sudan = combineValues(data.countries, ['SDN', 'SSD']);
  data.aggregation = data.aggregation || {};
  data.aggregation.SDN = {
    label: '苏丹和南苏丹（EDGAR 合并口径）',
    components: ['SDN', 'SSD'],
    rule: 'EDGAR_2025_GHG 报告行“Sudan and South Sudan”使用 SDN 序列；人口分母为苏丹与南苏丹同年 World Bank WDI 人口之和，任一部分缺失则为 null。',
  };
  data.aggregateValues = { ...(data.aggregateValues || {}), CHN: data.values, SDN: sudan };
  data.counts = { ...data.counts, sudanCompleteYears: sudan.filter((value) => value != null).length };
  return data;
}
if (args['recompute-only']) {
  const existing = JSON.parse(fs.readFileSync(OUTPUT, 'utf8'));
  attachAggregateValues(existing);
  fs.writeFileSync(OUTPUT + '.tmp', JSON.stringify(existing));
  fs.renameSync(OUTPUT + '.tmp', OUTPUT);
  log(`RECOMPUTED population aggregates: CHN + SDN; Sudan and South Sudan ${existing.counts.sudanCompleteYears}/55 years`);
  process.exit(0);
}
if (!args.force && fs.existsSync(OUTPUT)) {
  try { const x = JSON.parse(fs.readFileSync(OUTPUT, 'utf8')); if (x.schemaVersion === 1 && x.values?.length > 150 && x.indicator === 'SP.POP.TOTL') { log('SKIP population: 已存在且校验通过'); process.exit(0); } } catch {}
}
async function getJson(url) {
  let last;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': 'ucasmap-course-map/1.0 (data provenance retained)' } });
      if (!r.ok) throw new Error(`HTTP ${r.status} ${r.statusText}`);
      return await r.json();
    } catch (e) { last = e; log(`RETRY ${attempt} ${url}: ${e.message}`); await new Promise((r) => setTimeout(r, 1500 * attempt)); }
  }
  throw new Error(`World Bank API 请求失败: ${url}: ${last?.message}`);
}
const countryUrl = 'https://api.worldbank.org/v2/country?format=json&per_page=400';
const countryPages = [];
for (let page = 1, pages = 1; page <= pages; page++) {
  const url = `${countryUrl}&page=${page}`;
  const raw = await getJson(url); if (!Array.isArray(raw) || raw.length < 2) throw new Error(`World Bank 国家元数据格式异常: ${url}`);
  pages = raw[0].pages; countryPages.push(...raw[1]);
}
const countries = new Map(countryPages.filter((c) => c.region?.id !== 'NA' && c.id).map((c) => [c.id, { id: c.iso2Code, iso3: c.id, name: c.name, capital: c.capitalCity || null, longitude: Number.isFinite(+c.longitude) && c.longitude !== '' ? +c.longitude : null, latitude: Number.isFinite(+c.latitude) && c.latitude !== '' ? +c.latitude : null, region: c.region?.value || null, income: c.incomeLevel?.value || null }]));
const indicatorUrl = 'https://api.worldbank.org/v2/country/all/indicator/SP.POP.TOTL?date=1970:2024&format=json&per_page=20000';
const pages = [], first = await getJson(`${indicatorUrl}&page=1`); if (!Array.isArray(first) || first.length < 2) throw new Error('World Bank 人口指标格式异常');
pages.push(...first[1]); for (let p = 2; p <= first[0].pages; p++) { const raw = await getJson(`${indicatorUrl}&page=${p}`); pages.push(...raw[1]); }
const sparse = new Map(); let nulls = 0, observedRows = pages.length;
for (const r of pages) {
  const id = r.countryiso3code; if (!countries.has(id)) continue;
  if (r.value === null) { nulls++; continue; }
  if (!Number.isFinite(r.value) || r.value < 0) throw new Error(`人口值异常 ${id} ${r.date}: ${r.value}`);
  let a = sparse.get(id); if (!a) sparse.set(id, a = Array(55).fill(null)); const yi = +r.date - 1970; if (yi < 0 || yi > 54) continue; a[yi] = r.value;
}
for (const [id, c] of countries) c.values = sparse.get(id) || Array(55).fill(null);
// WDI 不含 TWN；仅对 TWN 补充联合国人口司 WPP 2024 官方公开 CSV，数值单位千人，乘 1000。
const wppUrl = 'https://population.un.org/wpp/assets/Excel%20Files/1_Indicator%20(Standard)/CSV_FILES/WPP2024_TotalPopulationBySex.csv.gz';
let wppResp;
for (let attempt = 1; attempt <= 3; attempt++) { try { wppResp = await fetch(wppUrl); if (!wppResp.ok) throw new Error(`HTTP ${wppResp.status}`); break; } catch (e) { if (attempt === 3) throw new Error(`UN WPP CSV 下载失败: ${wppUrl}: ${e.message}`); await new Promise((r) => setTimeout(r, 1500 * attempt)); } }
const wppText = zlib.gunzipSync(Buffer.from(await wppResp.arrayBuffer())).toString('utf8');
const twn = Array(55).fill(null); let twnRows = 0;
for (const line of wppText.split(/\r?\n/)) {
  if (!line.includes(',158,8,TWN,') || !line.includes(',Medium,')) continue;
  const m = line.match(/,Medium,(\d{4}),[0-9.]+,[0-9.]+,[0-9.]+,([0-9.]+),/);
  if (!m) continue; const year = +m[1], thousands = +m[2]; if (year >= 1970 && year <= 2024) { twn[year - 1970] = Math.round(thousands * 1000); twnRows++; }
}
if (twn.filter((v) => v != null).length !== 55) throw new Error(`UN WPP TWN 年份不完整: ${twnRows}/55`);
countries.set('TWN', { id: 'TW', iso3: 'TWN', name: 'Taiwan, China', capital: null, longitude: null, latitude: null, region: 'East Asia & Pacific（WDI 无该经济体条目）', income: null, values: twn, populationSource: 'United Nations WPP 2024 supplement; 本文件不提供定位点坐标' });
// 中华人民共和国制图单元的汇总分母：四个部分均有时才可计算，避免用不完整分母。
const parts = ['CHN', 'HKG', 'MAC', 'TWN'].map((id) => countries.get(id));
if (parts.some((p) => !p)) throw new Error('World Bank 缺少 CHN/HKG/MAC/TWN 之一，无法建立中华人民共和国聚合人口');
const cn = Array(55).fill(null);
for (let y = 0; y < 55; y++) { const a = parts.map((p) => p.values[y]); if (a.every((v) => v != null)) cn[y] = a.reduce((p, q) => p + q, 0); }
const out = { schemaVersion: 1, indicator: 'SP.POP.TOTL', indicatorName: 'Population, total', source: 'World Bank World Development Indicators (WDI)，TWN 由 United Nations World Population Prospects 2024 补充', sourceUrl: 'https://data.worldbank.org/indicator/SP.POP.TOTL', apiUrls: [countryUrl, indicatorUrl], supplement: { iso3: 'TWN', source: 'United Nations, Department of Economic and Social Affairs, Population Division (2024). World Population Prospects: The 2024 Revision', url: wppUrl, csvVariable: 'PopTotal (thousands)', multiplier: 1000, retrievedAt: STAMP, rows: twnRows }, retrievedAt: STAMP, lastUpdated: first[0].lastupdated || null, license: 'World Bank 数据按 CC BY 4.0；UN WPP 2024 请按来源页引用', years: Array.from({length:55},(_,i)=>1970+i), unit: '人', aggregation: { CHN: { label: '中华人民共和国', components: ['CHN','HKG','MAC','TWN'], rule: '四部分同年均有数值时相加；任一部分缺失则该年聚合人口为 null。' } }, countries: [...countries.values()].sort((a,b)=>a.iso3.localeCompare(b.iso3)), values: cn, counts: { apiRows: observedRows, nullRows: nulls, matchedEconomies: [...sparse.values()].filter((a) => a.some((v) => v != null)).length + 1, chinaCompleteYears: cn.filter((v) => v != null).length } };
attachAggregateValues(out);
fs.mkdirSync(path.dirname(OUTPUT), { recursive: true }); fs.writeFileSync(OUTPUT + '.tmp', JSON.stringify(out)); fs.renameSync(OUTPUT + '.tmp', OUTPUT);
log(`DONE population: ${out.counts.matchedEconomies} economies, ${pages.length} API rows, China summary ${out.counts.chinaCompleteYears}/55 years`);
