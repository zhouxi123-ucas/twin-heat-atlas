#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import unzipper from 'unzipper';
import ExcelJS from 'exceljs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { values: args } = parseArgs({ options: {
  input: { type: 'string', default: path.join(ROOT, 'data', 'D281全国及全球温室气体数据集(1970-2024)', '按行业和国家年度总计_1970-2024') },
  output: { type: 'string', default: path.join(ROOT, 'data', 'ghg') },
  force: { type: 'boolean', default: false },
  'skip-industries': { type: 'boolean', default: false },
} });
const INPUT = path.resolve(args.input);
const OUTPUT = path.resolve(args.output);
const YEARS = Array.from({ length: 55 }, (_, i) => 1970 + i);
const CN_COMPONENTS = ['CHN', 'HKG', 'MAC', 'TWN'];
const GASES = [
  { key: 'ghg', label: '全部温室气体', zip: 'EDGAR_AR5_GHG_1970_2024.zip', factor: 1, rawUnit: 'kt CO2e', note: '采用官方 TOTALS BY COUNTRY 的 GWP_100_AR5_GHG 总量，不重建。' },
  { key: 'co2', label: '化石 CO2', zip: 'IEA_EDGAR_CO2_1970_2024.zip', factor: 1, rawUnit: 'kt CO2', note: 'IEA-EDGAR 化石与工业 CO2。' },
  { key: 'ch4', label: 'CH4', zip: 'EDGAR_CH4_1970_2024.zip', factor: 28, rawUnit: 'kt CH4', note: '原表为 CH4 质量；展示值乘 AR5 GWP100=28 后为 kt CO2e。' },
  { key: 'n2o', label: 'N2O', zip: 'EDGAR_N2O_1970_2024.zip', factor: 265, rawUnit: 'kt N2O', note: '原表为 N2O 质量；展示值乘 AR5 GWP100=265 后为 kt CO2e。' },
  { key: 'fgas', label: 'AR5g 含氟气体', zip: 'EDGAR_AR5g_F-gases_1990_2024.zip', factor: 1, rawUnit: 'kt CO2e', startYear: 1990, note: '原始物种按国家代码和年份汇总官方 AR5g CO2e 分组；1990 年前缺失，不补零。' },
  { key: 'co2bio', label: '生物源 CO2', zip: 'EDGAR_CO2bio_1970_2024.zip', factor: 1, rawUnit: 'kt CO2', note: '单独的生物源 CO2，不并入全部温室气体总量。' },
];
const RAW_FGAS = 'EDGAR_F-gases_1990_2024.zip';
const log = (...x) => console.log(`[${new Date().toISOString()}]`, ...x);
const clean = (v) => v && typeof v === 'object' && 'result' in v ? v.result : v;
const num = (v) => { v = clean(v); const n = typeof v === 'number' ? v : Number(v); return v !== null && v !== '' && Number.isFinite(n) ? n : null; };
const outNum = (n) => n === null ? null : Number(n.toPrecision(11));
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
function atomicJson(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj), 'utf8');
  fs.renameSync(tmp, file);
}
function validJson(file, predicate) {
  if (args.force || !fs.existsSync(file)) return false;
  try { return predicate(JSON.parse(fs.readFileSync(file, 'utf8'))); } catch { return false; }
}
async function readWorkbook(fileName) {
  const zip = await unzipper.Open.file(path.join(INPUT, fileName));
  const entry = zip.files.find((x) => x.path.toLowerCase().endsWith('.xlsx'));
  if (!entry) throw new Error(`${fileName}: ZIP 内找不到 XLSX`);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await entry.buffer());
  return { wb, entry: entry.path };
}
function readMeta(ws) {
  const m = {};
  for (let r = 1; r <= 9; r++) { const k = clean(ws.getRow(r).getCell(1).value); const v = clean(ws.getRow(r).getCell(2).value); if (k) m[String(k).replace(/:$/, '')] = v; }
  return m;
}
function rowsOf(ws, headerRow, yearCol, startYear = 1970) {
  const headers = []; for (let c = 1; c <= ws.columnCount; c++) headers[c] = clean(ws.getRow(headerRow).getCell(c).value);
  const nYears = 2025 - startYear;
  if (headers[yearCol] !== `Y_${startYear}` || headers[yearCol + nYears - 1] !== 'Y_2024') throw new Error(`${ws.name}: 年份列结构不符合 Y_${startYear}…Y_2024`);
  return { headers, count: ws.rowCount - headerRow };
}

fs.mkdirSync(OUTPUT, { recursive: true });
const countries = new Map();
const industryMap = new Map();
const audit = { unitPolicy: 'Gg 数值等于 kt；CH4 展示乘 28、N2O 展示乘 265；其他因子为 1。', sources: [], chinaComponents: {}, rawFgasPolicy: '原始物种文件仅核验和作为审计，不与 AR5g 混用。' };

for (const g of GASES) {
  const totalFile = path.join(OUTPUT, 'totals', `${g.key}.json`);
  const countryFile = path.join(OUTPUT, 'countries.json');
  const metaFile = path.join(OUTPUT, 'meta.json');
  if (validJson(totalFile, (x) => x.gas === g.key && x.values?.length > 0 && x.years?.[0] === 1970 && x.years?.at(-1) === 2024) &&
      validJson(metaFile, (x) => x.gases?.some((q) => q.key === g.key)) && (!args['skip-industries'] || args.skipIndustries)) {
    log(`SKIP ${g.key}: 已存在且结构校验通过`);
    const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
    for (const c of JSON.parse(fs.readFileSync(countryFile, 'utf8'))) countries.set(c.id, c);
    for (const i of meta.industries || []) industryMap.set(i.code, i);
    continue;
  }
  log(`READ ${g.zip}`);
  const { wb, entry } = await readWorkbook(g.zip);
  const totalWs = wb.getWorksheet('TOTALS BY COUNTRY');
  const industryWs = wb.getWorksheet('IPCC 2006');
  if (!totalWs || !industryWs) throw new Error(`${g.zip}: 缺少 TOTALS BY COUNTRY 或 IPCC 2006`);
  const tm = readMeta(totalWs), im = readMeta(industryWs);
  if (String(tm.Unit).toLowerCase() !== 'gg' || String(im.Unit).toLowerCase() !== 'gg') throw new Error(`${g.zip}: 单位不是 Gg，实际 ${tm.Unit}/${im.Unit}`);
  const startYear = g.startYear || 1970, yearOffset = startYear - 1970;
  const tshape = rowsOf(totalWs, 10, 6, startYear), ishape = rowsOf(industryWs, 10, 9, startYear);
  const sparse = new Map(); // code -> array years raw sum
  const add = (code, yearIndex, v) => { if (v === null || code === 'CO2bio') { if (code === 'CO2bio') { /* legitimate gas code */ } else return; } let a = sparse.get(code); if (!a) { a = Array(55).fill(null); sparse.set(code, a); } a[yearIndex] = (a[yearIndex] ?? 0) + v; };
  let tRows = 0, tMissing = 0;
  for (let r = 11; r <= totalWs.rowCount; r++) {
    const row = totalWs.getRow(r), code = clean(row.getCell(3).value);
    if (typeof code !== 'string' || !/^[A-Z0-9]{3}$/.test(code)) continue;
    countries.set(code, { id: code, name: code === 'CHN' ? '中华人民共和国' : String(clean(row.getCell(4).value) || code), edgarName: String(clean(row.getCell(4).value) || code) });
    tRows++;
    for (let j = 0; j < 2025 - startYear; j++) { const v = num(row.getCell(6 + j).value); if (v === null) { tMissing++; continue; } add(code, yearOffset + j, v); }
  }
  const rawUnits = new Map(sparse);
  // 中华人民共和国制图单元：保留四部分原始值，主值只汇总存在的部分，缺失不填零。
  const componentData = {};
  for (const code of CN_COMPONENTS) componentData[code] = rawUnits.get(code) || Array(55).fill(null);
  const cn = Array(55).fill(null);
  for (let y = 0; y < 55; y++) { const vals = CN_COMPONENTS.map((c) => rawUnits.get(c)?.[y]).filter((x) => x != null); if (vals.length) cn[y] = vals.reduce((a, b) => a + b, 0); }
  rawUnits.set('CHN', cn);
  audit.chinaComponents[g.key] = componentData;
  const ids = [...rawUnits.keys()].sort();
  const values = ids.map((id) => (rawUnits.get(id) || Array(55).fill(null)).map((v) => v === null ? null : outNum(v * g.factor)));
  const nonNull = values.flat().filter((v) => v != null).length;
  atomicJson(totalFile, {
    schemaVersion: 1, gas: g.key, unit: 'kt CO2e', rawUnit: g.rawUnit, factor: g.factor,
    years: YEARS, countryIds: ids, values, counts: { rows: tRows, countries: ids.length, nonNull, missingCells: ids.length * 55 - nonNull, rawMissingCells: tMissing },
  });
  atomicJson(countryFile, [...countries.values()].sort((a, b) => a.id.localeCompare(b.id)));
  log(`TOTALS ${g.key}: ${tRows} rows → ${ids.length} units; non-null ${nonNull}; missing ${ids.length * 55 - nonNull}`);

  // 行业数据独立、按需加载。每个类别只取表中同一叶子代码的官方行，不把父项与子项相加。
  if (!args['skip-industries']) {
    const indFile = path.join(OUTPUT, 'industries', `${g.key}.json`);
    const codesHere = new Set();
    const cells = new Map(); // code -> Map(country -> Float64Array
    let iRows = 0, iNull = 0;
    for (let r = 11; r <= industryWs.rowCount; r++) {
      const row = industryWs.getRow(r), code = clean(row.getCell(5).value), label = clean(row.getCell(6).value), cc = clean(row.getCell(3).value);
      if (typeof code !== 'string' || typeof cc !== 'string' || !/^[A-Z0-9]{3}$/.test(cc)) continue;
      if (cc === 'CHN' || cc === 'HKG' || cc === 'MAC' || cc === 'TWN') { /* aggregate below */ } else { /* direct */ }
      codesHere.add(code); industryMap.set(code, { code, label: String(label || code) });
      let byCode = cells.get(code); if (!byCode) cells.set(code, byCode = new Map());
      let arr = byCode.get(cc); if (!arr) byCode.set(cc, arr = Array(55).fill(null));
      iRows++;
      for (let j = 0; j < 2025 - startYear; j++) { const v = num(row.getCell(9 + j).value); if (v === null) { iNull++; continue; } arr[yearOffset + j] = (arr[yearOffset + j] ?? 0) + v; }
    }
    const out = {};
    for (const code of [...codesHere].sort()) {
      const by = cells.get(code);
      const cnParts = CN_COMPONENTS.map((c) => by.get(c)).filter(Boolean);
      const cnArr = Array(55).fill(null);
      for (let y = 0; y < 55; y++) { const a = cnParts.map((x) => x[y]).filter((x) => x != null); if (a.length) cnArr[y] = a.reduce((p, q) => p + q, 0); }
      by.delete('HKG'); by.delete('MAC'); by.delete('TWN'); by.set('CHN', cnArr);
      const units = {};
      for (const [cc, arr] of [...by.entries()].sort()) { const pairs = []; for (let y = 0; y < 55; y++) if (arr[y] != null) pairs.push(y, outNum(arr[y] * g.factor)); if (pairs.length) units[cc] = pairs; }
      out[code] = units;
    }
    atomicJson(indFile, { schemaVersion: 1, gas: g.key, unit: 'kt CO2e', factor: g.factor, years: YEARS, layout: '单位数组为[年份索引, 值, 年份索引, 值,…]，仅保存非缺失记录', values: out, counts: { rows: iRows, nulls: iNull, categories: codesHere.size } });
    log(`INDUSTRY ${g.key}: ${codesHere.size} categories, ${iRows} rows, ${iNull} null cells`);
  }
  audit.sources.push({ gas: g.key, file: path.basename(g.zip), workbook: entry, totalSheet: { meta: tm, rows: tshape.count }, industrySheet: { meta: im, rows: ishape.count } });
}

// 原始 F-gases 物种文件：核验它确实一国家/年多物种，仅保存元数据审计，不当作 CO2e。
if (!validJson(path.join(OUTPUT, 'raw-fgas-audit.json'), (x) => x.speciesRows > 1000)) {
  const { wb, entry } = await readWorkbook(RAW_FGAS);
  const ws = wb.getWorksheet('TOTALS BY COUNTRY'), meta = readMeta(ws);
  let rows = 0; const species = new Set(), units = new Set();
  for (let r = 11; r <= ws.rowCount; r++) { const s = clean(ws.getRow(r).getCell(5).value), c = clean(ws.getRow(r).getCell(3).value); if (typeof s === 'string' && typeof c === 'string') { rows++; species.add(s); units.add(c); } }
  atomicJson(path.join(OUTPUT, 'raw-fgas-audit.json'), { source: RAW_FGAS, workbook: entry, sheet: 'TOTALS BY COUNTRY', meta, speciesRows: rows, uniqueSpecies: [...species].sort(), countryYearMultiplicity: true, policy: '仅核验与物种明细；地图 CO2e 使用 EDGAR_AR5g_F-gases，一国家一年份多物种不得直接当合并总量。' });
  log(`RAW FGAS audit: ${rows} rows, ${species.size} species`);
}

const gases = GASES.map((g) => ({ key: g.key, label: g.label, unit: 'kt CO2e', rawUnit: g.rawUnit, factor: g.factor, note: g.note, startYear: g.key === 'fgas' ? 1990 : 1970, endYear: 2024, lazyIndustry: !args['skip-industries'] }));
const existingMeta = validJson(path.join(OUTPUT, 'meta.json'), () => true) ? JSON.parse(fs.readFileSync(path.join(OUTPUT, 'meta.json'), 'utf8')) : {};
const meta = {
  schemaVersion: 1,
  title: 'EDGAR_2025_GHG 国家与 IPCC 2006 行业年度总计派生数据',
  sourceVersion: 'EDGAR_2025_GHG (2025)', coordinateReference: '输入为 WGS84 经纬度制图；本文件无几何坐标',
  coverage: { startYear: 1970, endYear: 2024, fluorinatedGasesStartYear: 1990 }, years: YEARS,
  unit: 'kt CO2e / year', massEquivalence: '1 Gg = 1 kt', gwp: { version: 'IPCC AR5 GWP100', CH4: 28, N2O: 265, CO2: 1, 'AR5g F-gases': '官方分组，不再乘系数' },
  gases, industries: [...industryMap.values()].sort((a, b) => a.code.localeCompare(b.code)),
  chinaUnit: { id: 'CHN', label: '中华人民共和国', components: CN_COMPONENTS, rule: '按年份相加现有组成部分；保留 components 审计；只用于课程制图单元，不宣称是官方国家统计总量。' },
  missingRule: 'null 表示原表缺失或不适用；不补零、不插值。生物源 CO2 单列且不并入全部温室气体。',
  industryRule: '行业筛选只读取 IPCC 2006；全部行业直接读取 TOTALS BY COUNTRY，不累加行业行。IPCC 1996 未输出，避免混用。',
  fieldTypes: { years: 'integer[]', values: 'number|null (kt CO2e)', factor: 'number', code: 'string', label: 'string' },
  files: { totals: 'totals/{gas}.json', industries: 'industries/{gas}.json (按需加载)', countries: 'countries.json' },
};
atomicJson(path.join(OUTPUT, 'meta.json'), meta);
// 将逐气体 components 审计补并入独立文件；meta 保持首屏轻量。
if (!validJson(path.join(OUTPUT, 'audit-china-components.json'), (x) => Object.keys(x.gases || {}).length === 6)) {
  const previous = fs.existsSync(path.join(OUTPUT, 'audit-china-components.json')) ? JSON.parse(fs.readFileSync(path.join(OUTPUT, 'audit-china-components.json'), 'utf8')) : { gases: {} };
  Object.assign(previous.gases, audit.chinaComponents);
  atomicJson(path.join(OUTPUT, 'audit-china-components.json'), { unit: '原始单位数值（Gg/kt），未乘 CH4/N2O 的 GWP', components: CN_COMPONENTS, gases: previous.gases });
}
log(`DONE meta: ${gases.length} gases, ${industryMap.size} industries, ${countries.size} source codes`);
