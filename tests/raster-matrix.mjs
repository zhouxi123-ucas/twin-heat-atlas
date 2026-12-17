import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

// 逐项通过真实 UI 选择 4 气体 × 55 年，等待 MapLibre 当前 raster source 的四张瓦片全部加载。
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = process.env.MAP_TEST_URL || 'http://127.0.0.1:4173/';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const gases = [['ghg', '全部温室气体'], ['co2', '化石燃料二氧化碳'], ['ch4', '甲烷'], ['n2o', '氧化亚氮']];
const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, locale: 'zh-CN' });
const errors = { console: [], page: [], http: [] };
page.on('console', (m) => { if (m.type() === 'error') errors.console.push(m.text()); });
page.on('pageerror', (e) => errors.page.push(e.message));
page.on('response', (r) => { if (r.status() >= 400) errors.http.push(`${r.status()} ${r.url()}`); });
const tileGets = new Map();
page.on('response', (r) => {
  const m = new URL(r.url()).pathname.match(/\/data\/rasters\/(ghg|co2|ch4|n2o)\/(\d{4})\/1\/([01])\/([01])\.png$/);
  if (m && r.request().method() === 'GET') tileGets.set(`${m[1]}/${m[2]}/${m[3]}/${m[4]}`, r.status());
});
await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.locator('#enter-emissions').click();
await page.waitForFunction(() => window.__map && window.__map.isStyleLoaded() && /自然断点七级/.test(document.querySelector('#mode-status')?.textContent || ''), null, { timeout: 45000 });
if (await page.locator('#hint-go').isVisible()) await page.locator('#hint-go').click();
await page.locator('.emission-subtab[data-emission-view="raster"]').click();
await page.waitForFunction(() => document.querySelector('#mode-status')?.textContent.includes('全部温室气体 · 2024 · 当前年度全球格网已加载'), null, { timeout: 30000 });
await page.waitForFunction(() => window.__map.isSourceLoaded(Object.keys(window.__map.getStyle().sources).find((x) => x.startsWith('raster-ghg-2024-'))), null, { timeout: 30000 });
const results = [];
const started = Date.now();
for (const [gas, label] of gases) {
  await page.locator('#gas-select').selectOption(gas);
  for (let year = 1970; year <= 2024; year++) {
    const t = Date.now();
    await page.locator('#year-slider').evaluate((el, value) => { el.value = String(value); el.dispatchEvent(new Event('input', { bubbles: true })); }, year);
    const statusPrefix = `${label} · ${year} · 当前年度全球格网已加载`;
    await page.waitForFunction(({ statusPrefix }) => document.querySelector('#mode-status')?.textContent.startsWith(statusPrefix), { statusPrefix }, { timeout: 20000 });
    await page.waitForFunction(({ gas, year }) => {
      const map = window.__map, sourceId = Object.keys(map.getStyle().sources).find((x) => x.startsWith(`raster-${gas}-${year}-`));
      if (!sourceId || !map.getSource(sourceId) || !map.isSourceLoaded(sourceId)) return false;
      const layer = map.getStyle().layers.find((x) => x.id === `${sourceId}-layer`);
      return layer?.type === 'raster';
    }, { gas, year }, { timeout: 20000 });
    const expected = [0, 1].flatMap((x) => [0, 1].map((y) => `${gas}/${year}/${x}/${y}`));
    // MapLibre 的 isSourceLoaded 在部分场景会早于网络 response 回调；再等待四张 GET 均真实返回 200。
    const tileDeadline = Date.now() + 12000;
    while (Date.now() < tileDeadline && expected.some((key) => tileGets.get(key) !== 200)) await new Promise((resolve) => setTimeout(resolve, 25));
    const tiles = expected.map((key) => ({ key, status: tileGets.get(key) || 0 }));
    const ok = tiles.every((tile) => tile.status === 200) && /当前年度全球格网已加载/.test(await page.locator('#mode-status').innerText());
    results.push({ gas, label, year, ok, tiles, ms: Date.now() - t });
    if (!ok) console.log(`FAIL ${gas} ${year}`, tiles.map((x) => x.status).join(','));
  }
  console.log(`DONE ${gas}: ${results.filter((x) => x.gas === gas && x.ok).length}/55`);
}
await browser.close();
const missing = results.filter((x) => !x.ok);
const report = { schemaVersion: 1, testedAt: new Date().toISOString(), base: BASE, combinations: results.length, passed: results.length - missing.length, durationMs: Date.now() - started, errors, results };
fs.mkdirSync(path.join(ROOT, 'work'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'work', 'raster-matrix-results.json'), JSON.stringify(report, null, 2));
console.log(`SUMMARY ${report.passed}/${report.combinations} gas-years displayed; ${(report.durationMs / 1000).toFixed(1)} s; errors console=${errors.console.length} page=${errors.page.length} http=${errors.http.length}`);
if (missing.length || errors.console.length || errors.page.length || errors.http.length) process.exit(1);
