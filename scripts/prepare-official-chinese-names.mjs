#!/usr/bin/env node
// 以中国外交部官网“国家（地区）”栏目为建交国家中文名称依据，为统计分级面生成中文搜索与地图注记名称。
// 非主权领地不在外交部建交国家清单中，使用中国通用译名补齐，并在输出中显式标记来源，不能冒充外交部清单条目。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { values: args } = parseArgs({ options: {
  'source-dir': { type: 'string', default: path.join(ROOT, 'data', 'official-chinese-names', 'mfa') },
  countries: { type: 'string', default: path.join(ROOT, 'data', 'ghg', 'countries.json') },
  population: { type: 'string', default: path.join(ROOT, 'data', 'ghg', 'population.json') },
  polygons: { type: 'string', default: path.join(ROOT, 'data', 'boundaries', 'official-world.geojson') },
  output: { type: 'string', default: path.join(ROOT, 'data', 'names', 'countries-zh.json') },
  refresh: { type: 'boolean', default: false },
  force: { type: 'boolean', default: false },
} });

const SOURCE_DIR = path.resolve(args['source-dir']);
const OUTPUT = path.resolve(args.output);
const log = (...items) => console.log('[names-zh]', ...items);
const PAGES = [
  ['asia', '亚洲', 'https://www.mfa.gov.cn/web/gjhdq_676201/gj_676203/yz_676205/'],
  ['africa', '非洲', 'https://www.mfa.gov.cn/web/gjhdq_676201/gj_676203/fz_677316/'],
  ['europe', '欧洲', 'https://www.mfa.gov.cn/web/gjhdq_676201/gj_676203/oz_678770/'],
  ['north-america', '北美洲', 'https://www.mfa.gov.cn/web/gjhdq_676201/gj_676203/bmz_679954/'],
  ['south-america', '南美洲', 'https://www.mfa.gov.cn/web/gjhdq_676201/gj_676203/nmz_680924/'],
  ['oceania', '大洋洲', 'https://www.mfa.gov.cn/web/gjhdq_676201/gj_676203/dyz_681240/'],
];
const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex');

if (!args.force && fs.existsSync(OUTPUT)) {
  try {
    const previous = JSON.parse(fs.readFileSync(OUTPUT, 'utf8'));
    if (previous.schemaVersion === 1 && previous.counts?.statisticalPolygons === 219 && previous.counts?.missing === 0) {
      log('SKIP existing verified countries-zh.json');
      process.exit(0);
    }
  } catch {}
}

fs.mkdirSync(SOURCE_DIR, { recursive: true });
async function download(url) {
  let last;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const response = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (modern-cartography-course)' } });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return Buffer.from(await response.arrayBuffer());
    } catch (error) {
      last = error;
      await new Promise((resolve) => setTimeout(resolve, attempt * 800));
    }
  }
  throw new Error(`无法下载 ${url}: ${last?.message || 'unknown error'}`);
}

const sourceRecords = [];
const mfaNames = new Set(['中国']);
for (const [key, continent, url] of PAGES) {
  const file = path.join(SOURCE_DIR, `mfa-${key}.html`);
  let bytes;
  if (args.refresh || !fs.existsSync(file)) {
    log('download', continent, url);
    bytes = await download(url);
    fs.writeFileSync(file, bytes);
  } else {
    bytes = fs.readFileSync(file);
  }
  const html = bytes.toString('utf8');
  const start = html.indexOf('linkList2');
  const end = html.indexOf('</ul>', start);
  const part = html.slice(start, end);
  const entries = [...part.matchAll(/<li><a href="([^"]+)"[^>]*>([^<]+)<\/a><\/li>/g)].map((match) => ({
    name: match[2].trim(),
    href: new URL(match[1], url).href,
  }));
  if (entries.length < 10) throw new Error(`${file}: 外交部国家清单解析失败，仅得到 ${entries.length} 条`);
  for (const entry of entries) mfaNames.add(entry.name);
  sourceRecords.push({ key, continent, url, file: path.relative(ROOT, file).replaceAll('\\', '/'), bytes: bytes.length, sha256: sha256(bytes), entries: entries.length });
}

// 外交部署名与 CLDR 中文名的常见简称/全称差异；值必须实际出现在外交部页面名称集合中。
const MFA_CODE_ALIASES = {
  ARE: '阿联酋', BIH: '波黑', CAF: '中非', COG: '刚果(布)', COD: '刚果(金)',
  DOM: '多米尼加', COK: '库克群岛', FSM: '密克罗尼西亚联邦', NIU: '纽埃',
  VAT: '梵蒂冈', PSE: '巴勒斯坦',
};
// 19 个不在世界银行人口表中、但出现在 219 个统计分级面中的代码。
const EXTRA_ISO2 = {
  AIA: 'AI', ANT: 'AN', COK: 'CK', ESH: 'EH', FLK: 'FK', GLP: 'GP', GUF: 'GF',
  MSR: 'MS', MTQ: 'MQ', MYT: 'YT', NFK: 'NF', NIU: 'NU', PCN: 'PN', REU: 'RE',
  SCG: 'RS', SHN: 'SH', SPM: 'PM', TKL: 'TK', WLF: 'WF',
};
// 非主权领地通用中文名；主数据明确标记 origin=territory-common，而非外交部建交国家条目。
const TERRITORY_NAMES = {
  AIA: '安圭拉', ANT: '荷属安的列斯', COK: '库克群岛', ESH: '西撒哈拉',
  FLK: '马尔维纳斯群岛（福克兰群岛）', GLP: '瓜德罗普', GUF: '法属圭亚那',
  MSR: '蒙特塞拉特', MTQ: '马提尼克', MYT: '马约特', NFK: '诺福克岛',
  NIU: '纽埃', PCN: '皮特凯恩群岛', REU: '留尼汪', SCG: '塞尔维亚',
  SHN: '圣赫勒拿', SPM: '圣皮埃尔和密克隆', TKL: '托克劳', WLF: '瓦利斯和富图纳',
  ABW: '阿鲁巴', ASM: '美属萨摩亚', BMU: '百慕大', CUW: '库拉索',
  CYM: '开曼群岛', FRO: '法罗群岛', GGY: '根西岛', GIB: '直布罗陀', GRL: '格陵兰',
  GUM: '关岛', IMN: '马恩岛', JEY: '泽西岛', MAF: '法属圣马丁', MNP: '北马里亚纳群岛',
  NCL: '新喀里多尼亚', PRI: '波多黎各', PYF: '法属波利尼西亚', SXM: '荷属圣马丁',
  TCA: '特克斯和凯科斯群岛', VGB: '英属维尔京群岛', VIR: '美属维尔京群岛',
  SAH: '西撒哈拉', XKX: '科索沃', CHI: '海峡群岛',
};
const COMMON_ALIASES = {
  CHN: ['中国', '中华人民共和国'], USA: ['美国', '美利坚合众国'],
  GBR: ['英国', '大不列颠及北爱尔兰联合王国'], RUS: ['俄罗斯', '俄罗斯联邦'],
  KOR: ['韩国', '大韩民国'], PRK: ['朝鲜', '朝鲜民主主义人民共和国'],
  ARE: ['阿联酋', '阿拉伯联合酋长国'], COD: ['刚果（金）', '刚果民主共和国'],
  COG: ['刚果（布）', '刚果共和国'], CAF: ['中非', '中非共和国'],
  BIH: ['波黑', '波斯尼亚和黑塞哥维那'], DOM: ['多米尼加', '多米尼加共和国'],
  FSM: ['密克罗尼西亚联邦', '密克罗尼西亚'], VAT: ['梵蒂冈', '梵蒂冈城国'],
  PSE: ['巴勒斯坦', '巴勒斯坦国'], FLK: ['马尔维纳斯群岛', '福克兰群岛'],
};
// EDGAR_2025_GHG 报告将苏丹与南苏丹列为同一合并报告单元 “Sudan and South Sudan”。
const COMPOSITE_UNITS = {
  SDN: {
    nameZh: '苏丹',
    aliases: ['苏丹', '南苏丹', '苏丹和南苏丹'],
    origin: 'edgar-composite-reporting-unit',
    edgarReportLabel: 'Sudan and South Sudan',
  },
};

const countries = JSON.parse(fs.readFileSync(path.resolve(args.countries), 'utf8'));
const population = JSON.parse(fs.readFileSync(path.resolve(args.population), 'utf8'));
const polygons = JSON.parse(fs.readFileSync(path.resolve(args.polygons), 'utf8'));
const iso3ByIso2 = new Map(population.countries.map((row) => [row.id, row.iso3]));
const displayNames = new Intl.DisplayNames(['zh-CN'], { type: 'region', fallback: 'none' });
const normalized = (value) => String(value || '').normalize('NFKC').replace(/[\s·・,，.。'’"“”()（）-]/g, '').toLowerCase();
const codeSet = new Set(polygons.features.map((feature) => feature.properties.code));
const entries = {};
const missing = [];
const namesUsed = new Set();

for (const code of [...codeSet].sort()) {
  const populationRow = population.countries.find((row) => row.iso3 === code);
  const iso2 = populationRow?.id || EXTRA_ISO2[code];
  let nameZh = null;
  let origin = null;
  if (code === 'CHN') {
    nameZh = '中华人民共和国'; origin = 'mfa-official-country-list';
  } else if (COMPOSITE_UNITS[code]) {
    nameZh = COMPOSITE_UNITS[code].nameZh; origin = COMPOSITE_UNITS[code].origin;
  } else if (MFA_CODE_ALIASES[code] && mfaNames.has(MFA_CODE_ALIASES[code])) {
    nameZh = MFA_CODE_ALIASES[code]; origin = 'mfa-official-country-list';
  } else if (iso2) {
    const candidate = displayNames.of(iso2);
    if (candidate && mfaNames.has(candidate)) { nameZh = candidate; origin = 'mfa-official-country-list'; }
  }
  if (!nameZh && TERRITORY_NAMES[code]) { nameZh = TERRITORY_NAMES[code]; origin = 'territory-common-standard'; }
  if (!nameZh) { missing.push(`${code}(${populationRow?.name || 'unknown'})`); continue; }
  if (origin === 'mfa-official-country-list') namesUsed.add(nameZh);
  const intlName = iso2 ? displayNames.of(iso2) : null;
  const aliases = [...new Set([nameZh, intlName, ...(COMMON_ALIASES[code] || []), ...(COMPOSITE_UNITS[code]?.aliases || [])].filter(Boolean))]
    .filter((alias, index, list) => list.findIndex((item) => normalized(item) === normalized(alias)) === index);
  entries[code] = {
    code, iso2: iso2 || null, nameZh, aliases,
    origin,
    officialMfaListed: origin === 'mfa-official-country-list',
    ...(COMPOSITE_UNITS[code]?.edgarReportLabel ? { edgarReportLabel: COMPOSITE_UNITS[code].edgarReportLabel } : {}),
  };
}

if (missing.length) throw new Error(`仍有 ${missing.length} 个统计面缺少中文名称：${missing.join('、')}`);
const output = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  purpose: '中国国家/行业分级统计模式的官方中文国家名、地图中文注记与中文搜索别名',
  namePolicy: '主权国家名称以中国外交部官网“国家（地区）”现行清单为准；中国使用完整国名“中华人民共和国”。非主权领地标记 territory-common-standard；EDGAR 将苏丹与南苏丹合并报告，SDN 地图显示名为“苏丹”，edgarReportLabel 为“Sudan and South Sudan”，搜索别名包含“苏丹”“南苏丹”“苏丹和南苏丹”。',
  sources: sourceRecords,
  counts: {
    statisticalPolygons: codeSet.size,
    mapped: Object.keys(entries).length,
    mfaOfficial: Object.values(entries).filter((entry) => entry.officialMfaListed).length,
    territoryCommon: Object.values(entries).filter((entry) => entry.origin === 'territory-common-standard').length,
    compositeUnits: Object.values(entries).filter((entry) => entry.origin === 'edgar-composite-reporting-unit').length,
    mfaNamesParsed: mfaNames.size,
    missing: missing.length,
  },
  countries: entries,
};
fs.mkdirSync(path.dirname(OUTPUT), { recursive: true });
fs.writeFileSync(`${OUTPUT}.tmp`, JSON.stringify(output));
fs.renameSync(`${OUTPUT}.tmp`, OUTPUT);
log(`DONE ${output.counts.mapped}/${codeSet.size}; 外交部官方名单 ${output.counts.mfaOfficial}; 非主权领地通用名 ${output.counts.territoryCommon}; ${fs.statSync(OUTPUT).size} bytes`);
