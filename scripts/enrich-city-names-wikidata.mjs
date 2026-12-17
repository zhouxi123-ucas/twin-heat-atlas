#!/usr/bin/env node
// 对 GeoNames 没有中文别名的城市，以 GeoNames ID 匹配 Wikidata，优先采用 zh-hans/zh-cn 中文标签并保留条目与缓存。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { values: args } = parseArgs({ options: {
  input: { type: 'string', default: path.join(ROOT, 'data', 'heat', 'city-names.json') },
  output: { type: 'string', default: path.join(ROOT, 'data', 'heat', 'city-names.json') },
  cache: { type: 'string', default: path.join(ROOT, 'work', 'wikidata-city-labels.json') },
  'batch-size': { type: 'string', default: '60' },
  refresh: { type: 'boolean', default: false },
  force: { type: 'boolean', default: false },
} });
const INPUT = path.resolve(args.input), OUTPUT = path.resolve(args.output), CACHE = path.resolve(args.cache);
const log = (...items) => console.log('[city-wikidata]', ...items);
const data = JSON.parse(fs.readFileSync(INPUT, 'utf8'));
let cache = { schemaVersion: 1, fetchedAt: null, items: {} };
try { const previous = JSON.parse(fs.readFileSync(CACHE, 'utf8')); if (previous.schemaVersion === 1 && previous.items) cache = previous; } catch {}
const pendingIds = [...new Set(Object.values(data.names)
  .filter((entry) => entry.matchMethod !== 'geonames-zh-alias')
  .map((entry) => String(entry.geonameId)))];
const missingIds = pendingIds.filter((id) => !Object.hasOwn(cache.items, id));
const batchSize = Math.max(10, Math.min(100, Number(args['batch-size']) || 60));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function queryBatch(ids) {
  const values = ids.map((id) => `"${id.replace(/[^0-9]/g, '')}"`).join(' ');
  const query = `SELECT ?geonames ?item ?label ?links WHERE { VALUES ?geonames { ${values} } ?item wdt:P1566 ?geonames; wikibase:sitelinks ?links; rdfs:label ?label . FILTER(LANG(?label) IN ("zh-hans","zh-cn","zh")) }`;
  let last;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const response = await fetch('https://query.wikidata.org/sparql', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'ucasmap-course/1.0 (local academic project)' },
        body: new URLSearchParams({ query, format: 'json' }),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return (await response.json()).results.bindings;
    } catch (error) {
      last = error;
      await sleep(attempt * 1500);
    }
  }
  throw new Error(`Wikidata 查询失败：${ids[0]}…${ids.at(-1)} (${last?.message})`);
}

if (args.refresh || missingIds.length) {
  const targets = args.refresh ? pendingIds : missingIds;
  log(`查询 ${targets.length} 个 GeoNames ID，缓存已有 ${Object.keys(cache.items).length}`);
  for (let offset = 0; offset < targets.length; offset += batchSize) {
    const batch = targets.slice(offset, offset + batchSize);
    const rows = await queryBatch(batch);
    const byId = new Map();
    for (const row of rows) {
      const id = row.geonames?.value, item = row.item?.value?.split('/').at(-1), label = row.label?.value?.trim(), links = Number(row.links?.value) || 0;
      if (!id || !item || !label) continue;
      if (!byId.has(id)) byId.set(id, new Map());
      const items = byId.get(id), existing = items.get(item) || { item, links, labels: {} };
      existing.links = Math.max(existing.links, links);
      existing.labels[row.label['xml:lang']] = label;
      items.set(item, existing);
    }
    for (const id of batch) {
      const items = [...(byId.get(id)?.values() || [])];
      items.sort((a, b) => b.links - a.links || a.item.localeCompare(b.item));
      const chosen = items[0];
      cache.items[id] = chosen ? {
        item: chosen.item, sitelinks: chosen.links,
        nameZh: chosen.labels['zh-hans'] || chosen.labels['zh-cn'] || chosen.labels.zh || null,
      } : null;
    }
    cache.fetchedAt = new Date().toISOString();
    fs.mkdirSync(path.dirname(CACHE), { recursive: true });
    fs.writeFileSync(`${CACHE}.tmp`, JSON.stringify(cache));
    fs.renameSync(`${CACHE}.tmp`, CACHE);
    log(`完成 ${Math.min(offset + batch.length, targets.length)}/${targets.length}`);
    await sleep(250);
  }
}

let enriched = 0;
for (const entry of Object.values(data.names)) {
  if (entry.matchMethod === 'geonames-zh-alias') continue;
  const hit = cache.items[String(entry.geonameId)];
  if (hit?.nameZh && /\p{Script=Han}/u.test(hit.nameZh)) {
    entry.nameZh = hit.nameZh;
    entry.matchMethod = 'geonames-id-wikidata-zh-label';
    entry.wikidataItem = hit.item;
    entry.wikidataSitelinks = hit.sitelinks;
    enriched++;
  }
}
data.counts = data.counts || {};
data.counts.chineseNames = Object.values(data.names).filter((entry) => entry.nameZh).length;
data.counts.wikidataEnriched = enriched;
data.counts.wikidataCacheIds = Object.keys(cache.items).length;
data.counts.wikidataResolvedIds = Object.values(cache.items).filter((item) => item?.nameZh).length;
data.counts.machineTransliterations = Object.values(data.names).filter((entry) => String(entry.matchMethod).includes('transliteration')).length;
data.counts.dictionaryFallback = Object.values(data.names).filter((entry) => String(entry.matchMethod).includes('youdao')).length;
data.wikidataEnrichment = {
  source: 'Wikidata Query Service', license: 'CC0 1.0',
  method: '按 GeoNames ID（P1566）匹配 Wikidata 条目，按跨语言链接数选择主条目，优先取 zh-hans、zh-cn、zh 标签',
  cache: path.relative(ROOT, CACHE).replaceAll('\\', '/'),
  fetchedAt: cache.fetchedAt,
  note: '用于纠正 GeoNames 无中文别名时的机器音译；不是中国政府发布的逐城官方译名清单。',
};
fs.writeFileSync(`${OUTPUT}.tmp`, JSON.stringify(data));
fs.renameSync(`${OUTPUT}.tmp`, OUTPUT);
log(`DONE 更新 ${enriched} 城；当前 ${data.counts.chineseNames}/9345 有中文名`);
