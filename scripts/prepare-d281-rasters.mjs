#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import unzipper from 'unzipper';
import { fromArrayBuffer } from 'geotiff';
import sharp from 'sharp';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { values: args } = parseArgs({ options: {
  input: { type: 'string', default: path.join(ROOT, 'data', 'D281全国及全球温室气体数据集(1970-2024)', '全球与中国Tif格式', '全球') },
  output: { type: 'string', default: path.join(ROOT, 'data', 'rasters') },
  gases: { type: 'string', default: 'ghg,co2,ch4,n2o' }, years: { type: 'string', default: '' },
  'tile-size': { type: 'string', default: '1024' }, force: { type: 'boolean', default: false }, 'sample-only': { type: 'boolean', default: false },
} });
const INPUT = path.resolve(args.input), OUTPUT = path.resolve(args.output), TILE = +args['tile-size'];
const GASES = [
  { key: 'ghg', zip: 'GHG.zip', raw: 'GHG', factor: 1, factorLabel: '已是 AR5 CO2e' },
  { key: 'co2', zip: 'CO2.zip', raw: 'CO2', factor: 1, factorLabel: 'CO2 与 CO2e 数值因子 1' },
  { key: 'ch4', zip: 'CH4.zip', raw: 'CH4', factor: 28, factorLabel: 'CH4 × AR5 GWP100(28) → CO2e' },
  { key: 'n2o', zip: 'N2O.zip', raw: 'N2O', factor: 265, factorLabel: 'N2O × AR5 GWP100(265) → CO2e' },
].filter((g) => args.gases.split(',').includes(g.key));
const REQUESTED_YEARS = args.years ? new Set(args.years.split(',').map(Number)) : null;
const BREAKS = [0.03, 0.3, 3, 30, 300, 3000, 30000];
// 8 个 Viridis 感知顺序色；第 0 色表示 (0, 0.03)，其后每级覆盖 [下限, 下一断点)。
const COLORS = ['#440154','#46327e','#365c8d','#277f8e','#1fa187','#4ac16d','#a0da39','#fde725'].map((h) => [1,3,5].map((i) => parseInt(h.slice(i,i+2),16)));
const EARTH_R = 6371008.8, CELL_DEG = 0.1, DW = 3600, DH = 1800;
const rowAreaKm2 = new Float64Array(DH);
for (let r = 0; r < DH; r++) { const north = (90 - r * CELL_DEG) * Math.PI / 180, south = north - CELL_DEG * Math.PI / 180; rowAreaKm2[r] = EARTH_R * EARTH_R * (CELL_DEG * Math.PI / 180) * (Math.sin(north) - Math.sin(south)) / 1e6; }
const log = (...x) => console.log(`[${new Date().toISOString()}]`, ...x);
fs.mkdirSync(OUTPUT, { recursive: true });
const validationFile = path.join(OUTPUT, 'validation.json');
let validation = { schemaVersion: 1, unit: '源值 ton substance/cell/year', policy: '负值不取绝对值、不截断为 0、不着色，作为源数据异常记录并透明显示。', entries: {} };
try { validation = JSON.parse(fs.readFileSync(validationFile, 'utf8')); } catch {}
function writeValidation() { fs.writeFileSync(validationFile + '.tmp', JSON.stringify(validation)); fs.renameSync(validationFile + '.tmp', validationFile); }
function atomicMeta() {
  const gasStats = {};
  for (const g of GASES) {
    const dir = path.join(OUTPUT, g.key); if (!fs.existsSync(dir)) continue;
    const years = [];
    for (const name of fs.readdirSync(dir).sort()) { const year = +name; if (!Number.isInteger(year)) continue; const tiles = []; for (const x of [0,1]) for (const y of [0,1]) { const f = path.join(dir,name,'1',String(x),`${y}.png`); if (fs.existsSync(f)) tiles.push({ x,y,bytes:fs.statSync(f).size }); } if (tiles.length === 4) years.push(year); }
    gasStats[g.key] = { years, entries: years.length };
  }
  const meta = { schemaVersion: 1, displayName: 'D281 全球温室气体栅格', projection: 'MapLibre GL JS Adaptive Globe + OpenFreeMap Liberty 无国界地理参照底图（渲染）；数据输入为 WGS84 经纬度，浏览器端无需投影参数', source: 'D281 全球 TIF，EDGAR_2025_GHG，全行业 TOTALS，1970—2024', coverage: { gases: ['ghg','co2','ch4','n2o'], startYear: 1970, endYear: 2024, yearsPerGas: 55, totalGasYears: 220 }, valueMethod: '源值 ton substance/cell/year；先乘 GWP 因子统一为 CO2e，再除以该纬度带每个 0.1°×0.1° 球面格网真实面积(km²)，得到 t CO2e km⁻² yr⁻¹', densityFormula: 'value × factor / (R² Δλ [sin φ₂ − sin φ₁] / 1e6), R=6371008.8 m, Δλ=0.1°', breaks: BREAKS, colors: COLORS.map((c)=>'#'+c.map(x=>x.toString(16).padStart(2,'0')).join('')), classIntervals: ['(0, 0.03)','[0.03, 0.3)','[0.3, 3)','[3, 30)','[30, 300)','[300, 3000)','[3000, 30000)','≥ 30000'], unit: 't CO2e km⁻² yr⁻¹', gasFactors: Object.fromEntries(GASES.map((g)=>[g.key,{factor:g.factor,label:g.factorLabel}])), fixedThresholdsAcrossYearsAndGases: true, nodataRule: '源 NoData=-9999、非有限值、负源异常及源值 0 均透明；不得把海洋/缺失当零排放着色', quantization: { sourcePrecision: 'Float32', deliveredPrecision: '每气体/年份仅 4 张 1024×1024 8 位调色 PNG 瓦片；颜色为 8 个离散密度区间，不保留 Float32 精度，浏览器原始 TIF 不参与渲染', tileGrid: 'Web Mercator z=1, x=0..1, y=0..1；源格网按目标像素经纬度最近邻取样', maxMercatorLatitude: 85.05112878 }, gases: gasStats, deferredLoading: '浏览器按当前 gas/year 单独加载 4 张 PNG；不加载原始 TIF 或其他年份', generation: { inputFolder: 'D281.../全球', excluded: ['CO2bio（不并入总图）','F-gases（无合并 CO2e 全球 TIF，不合成）','中国 TIF（全球空间裁剪，不重复加载）','原始 NC（未使用）'] } };
  fs.writeFileSync(path.join(OUTPUT,'meta.json')+'.tmp',JSON.stringify(meta)); fs.renameSync(path.join(OUTPUT,'meta.json')+'.tmp',path.join(OUTPUT,'meta.json'));
  return meta;
}
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
function sampleRaw(raw, tileX, tileY) {
  const rgba = Buffer.alloc(TILE * TILE * 4);
  for (let py = 0; py < TILE; py++) {
    const yg = (tileY + (py + 0.5) / TILE) / 2;
    const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * yg))) * 180 / Math.PI;
    const row = clamp(Math.floor((90 - lat) / CELL_DEG), 0, DH - 1);
    for (let px = 0; px < TILE; px++) {
      const lon = -180 + (tileX + (px + 0.5) / TILE) * 180;
      const col = clamp(Math.floor((lon + 180) / CELL_DEG), 0, DW - 1), cls = raw[row * DW + col];
      if (cls === 255) continue; const o = (py * TILE + px) * 4, c = COLORS[cls]; rgba[o]=c[0];rgba[o+1]=c[1];rgba[o+2]=c[2];rgba[o+3]=255;
    }
  }
  return rgba;
}
async function writeTile(raw, gas,year,x,y,force) {
  const dir=path.join(OUTPUT,gas,String(year),'1',String(x)), file=path.join(dir,`${y}.png`); fs.mkdirSync(dir,{recursive:true});
  if(!force&&fs.existsSync(file)&&fs.statSync(file).size>100) return { skipped:true,bytes:fs.statSync(file).size };
  const rgba=sampleRaw(raw,x,y), tmp=file+'.tmp'; await sharp(rgba,{raw:{width:TILE,height:TILE,channels:4}}).png({compressionLevel:9,adaptiveFiltering:false,palette:false}).toFile(tmp); fs.renameSync(tmp,file); return {skipped:false,bytes:fs.statSync(file).size};
}
for (const g of GASES) {
  log(`OPEN ${g.zip} (${g.factorLabel})`);
  const zip = await unzipper.Open.file(path.join(INPUT, g.zip)); const entries = zip.files.map((f) => { const m = f.path.match(new RegExp(`_${g.raw}_(\\d{4})\\.tif$`)); return m ? { entry:f, year:+m[1] } : null; }).filter(Boolean).filter((e)=>!REQUESTED_YEARS||REQUESTED_YEARS.has(e.year)).sort((a,b)=>a.year-b.year);
  if (entries.length !== (REQUESTED_YEARS ? REQUESTED_YEARS.size : 55)) throw new Error(`${g.zip}: TIF 年份数量 ${entries.length}，预期 ${REQUESTED_YEARS?.size||55}`);
  for (const {entry,year} of entries) {
    const complete=[0,1].every(x=>[0,1].every(y=>{const f=path.join(OUTPUT,g.key,String(year),'1',String(x),`${y}.png`);return fs.existsSync(f)&&fs.statSync(f).size>100;}));
    if(complete&&!args.force){log(`SKIP ${g.key} ${year}: 4 tiles 存在`);continue;}
    const buf=await entry.buffer(), ab=buf.buffer.slice(buf.byteOffset,buf.byteOffset+buf.byteLength), tiff=await fromArrayBuffer(ab), image=await tiff.getImage();
    const w=image.getWidth(),h=image.getHeight(),bbox=image.getBoundingBox(),bands=image.getSamplesPerPixel();
    if(w!==DW||h!==DH||bands!==1||bbox[0]!==-180||bbox[1]!==-90||bbox[2]!==180||bbox[3]!==90) throw new Error(`${g.key} ${year}: 栅格元数据异常 ${w}x${h} ${bbox} bands=${bands}`);
    const raster=(await image.readRasters({samples:[0]}))[0], raw=new Uint8Array(DW*DH); let nodata=0,zero=0,positive=0,negative=0,negativeSum=0,negativeMin=0,negativeSample=null,min=Infinity,max=-Infinity;
    for(let r=0;r<DH;r++){const denom=rowAreaKm2[r];for(let c=0;c<DW;c++){const i=r*DW+c,v=Number(raster[i]);if(!Number.isFinite(v)||v===-9999){raw[i]=255;nodata++;continue;}if(v<0){raw[i]=255;negative++;negativeSum+=v;if(v<negativeMin)negativeMin=v;if(!negativeSample)negativeSample={value:v,col:c,row:r};continue;}if(v===0){raw[i]=255;zero++;continue;}const density=v*g.factor/denom;let cls=0;while(cls<BREAKS.length&&density>=BREAKS[cls])cls++;raw[i]=cls;positive++;if(density<min)min=density;if(density>max)max=density;}}
    if(args['sample-only']){log(`SAMPLE ${g.key} ${year}: nodata=${nodata}, zero=${zero}, positive=${positive}, min=${min}, max=${max}`);break;}
    let totalBytes=0;for(const x of [0,1])for(const y of [0,1]){const out=await writeTile(raw,g.key,year,x,y,args.force);totalBytes+=out.bytes;}
    validation.entries[`${g.key}/${year}`]={sourceFile:entry.path,nodata,zero,positive,negative,negativeMean:negative?negativeSum/negative:null,negativeMin,negativeSample,positiveDensityMin:min,positiveDensityMax:max};writeValidation();
    log(`TILE ${g.key} ${year}: nodata ${nodata}, zero ${zero}, positive ${positive}, negative ${negative}${negative?` (min ${negativeMin}, sample col ${negativeSample.col} row ${negativeSample.row}, treated transparent as anomaly)`:''}, density ${min.toPrecision(5)}..${max.toPrecision(5)} t CO2e/km²/yr, 4 tiles ${totalBytes} B`);
  }
  if(!args['sample-only']) atomicMeta();
}
if(!args['sample-only']){const meta=atomicMeta();log('DONE raster manifest '+Object.entries(meta.gases).map(([k,g])=>`${k}:${g.entries}`).join(', '));}
