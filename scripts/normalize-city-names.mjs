#!/usr/bin/env node
// 统一 9345 个城市显示名：繁体转简体、清理空格与下划线、规范括号，并对异常机译做可审计人工纠正。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import * as OpenCC from 'opencc-js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { values: args } = parseArgs({ options: {
  input: { type: 'string', default: path.join(ROOT, 'data', 'heat', 'city-names.json') },
  output: { type: 'string', default: path.join(ROOT, 'data', 'heat', 'city-names.json') },
  overrides: { type: 'string', default: path.join(ROOT, 'scripts', 'config', 'city-name-overrides.json') },
  force: { type: 'boolean', default: false },
} });
const INPUT = path.resolve(args.input), OUTPUT = path.resolve(args.output), OVERRIDES = path.resolve(args.overrides);
const log = (...items) => console.log('[normalize-city-names]', ...items);
const simplify = OpenCC.Converter({ from: 't', to: 'cn' });
const overrides = JSON.parse(fs.readFileSync(OVERRIDES, 'utf8'));
const data = JSON.parse(fs.readFileSync(INPUT, 'utf8'));

function normalizeName(value) {
  return simplify(String(value ?? ''))
    .replace(/\s+/g, '')
    .replace(/_\(/g, '（')
    .replace(/\(/g, '（')
    .replace(/\)/g, '）')
    .replace(/_/g, '')
    .trim();
}
function invalidCharacters(value) {
  return [...new Set([...value].filter((char) => !/\p{Script=Han}/u.test(char) && !/[0-9·\-－—、，,／/（）]/.test(char)))];
}

const changes = [], invalid = [];
for (const [id, entry] of Object.entries(data.names)) {
  const previous = String(entry.nameZh ?? '');
  const override = overrides[String(entry.geonameId)] || overrides[String(id)];
  const next = normalizeName(override?.nameZh ?? previous);
  const bad = invalidCharacters(next);
  if (!/\p{Script=Han}/u.test(next) || bad.length) {
    invalid.push({ id, geonameId: entry.geonameId, previous, next, invalid: bad });
    continue;
  }
  if (next !== previous) {
    entry.nameZh = next;
    entry.nameZhNormalization = {
      method: override ? 'curated-manual-correction' : 'opencc-simplified-punctuation-cleanup',
      priorNameZh: previous,
      reason: override?.reason || '去除空格和下划线，规范全角括号，繁体转简体',
    };
    changes.push({ id, geonameId: entry.geonameId, from: previous, to: next, manual: !!override });
  }
}
if (invalid.length) throw new Error(`仍有异常城市名：${JSON.stringify(invalid.slice(0, 20))}`);

data.normalization = {
  schemaVersion: 1,
  rule: '全部城市名必须包含汉字，且只允许汉字、数字及中文地名词组标点；清除空格、下划线与外文脚本；繁体统一为简体；异常样本写入人工纠正配置并保留原值审计。',
  overrides: Object.keys(overrides).sort(),
  changedThisRun: changes.length,
  invalidCount: 0,
};

if (changes.length || args.force) {
  fs.mkdirSync(path.dirname(OUTPUT), { recursive: true });
  fs.writeFileSync(OUTPUT + '.tmp', JSON.stringify(data), 'utf8');
  fs.renameSync(OUTPUT + '.tmp', OUTPUT);
} else {
  log('SKIP：9345 个城市中文名已通过规范化与字符集校验');
}
log(`DONE ${changes.length} changed; ${Object.keys(data.names).length} checked; manual overrides ${Object.keys(overrides).length}; invalid 0`);
