#!/usr/bin/env node
// 对 GeoNames 官方中文别名缺失的少数居民点，用 MyMemory 公共翻译补中文音译，并固化缓存与来源。
import fs from 'node:fs';import path from 'node:path';import { fileURLToPath } from 'node:url';import { parseArgs } from 'node:util';import * as OpenCC from 'opencc-js';
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const {values:args}=parseArgs({options:{input:{type:'string',default:path.join(ROOT,'data','heat','city-names.json')},output:{type:'string',default:path.join(ROOT,'data','heat','city-names.json')},cache:{type:'string',default:path.join(ROOT,'work','city-name-translations.json')},force:{type:'boolean',default:false}}});
const INPUT=path.resolve(args.input),OUTPUT=path.resolve(args.output),CACHE=path.resolve(args.cache);
const data=JSON.parse(fs.readFileSync(INPUT,'utf8'));let cache={};try{cache=JSON.parse(fs.readFileSync(CACHE,'utf8'));}catch{}
const pending=[...new Set(Object.values(data.names).filter((x)=>!x.nameZh&&!cache[x.nameOriginal]).map((x)=>x.nameOriginal))];
console.log('pending unique names',pending.length);
const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));
let done=0;
for(let i=0;i<pending.length;i+=30){
  const names=pending.slice(i,i+30), q=names.join('\n'), url='https://api.mymemory.translated.net/get?q='+encodeURIComponent(q)+'&langpair=en%7Czh-CN&de=anonymous%40localhost.invalid';
  let j=null,last;
  for(let attempt=1;attempt<=4;attempt++){try{const r=await fetch(url);if(!r.ok)throw new Error('HTTP '+r.status);j=await r.json();if(j.quotaFinished)throw new Error('quota finished');break;}catch(e){last=e;await sleep(1500*attempt);}}
  if(!j||j.quotaFinished){console.log('STOP at',i,last?.message||'quota');break;}
  const lines=String(j.responseData?.translatedText||'').split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
  if(lines.length!==names.length){console.log('batch line mismatch',names.length,lines.length);break;}
  for(let k=0;k<names.length;k++){const zh=lines[k];if(/\p{Script=Han}/u.test(zh))cache[names[k]]={zh,provider:'MyMemory Translation API',langpair:'en|zh-CN',quality:j.responseData.match??null};}
  fs.writeFileSync(CACHE,JSON.stringify(cache,null,2));done+=names.length;console.log(`translated ${done}/${pending.length}`);await sleep(120);
}
for(const name of [...new Set(Object.values(data.names).filter((x)=>!x.nameZh&&!cache[x.nameOriginal]).map((x)=>x.nameOriginal))]){
  for(const query of [name,name+' city']){try{const u='https://api.mymemory.translated.net/get?q='+encodeURIComponent(query)+'&langpair=en%7Czh-CN&de=anonymous%40localhost.invalid',j=await (await fetch(u)).json(),zh=String(j.responseData?.translatedText||'').trim();if(/\p{Script=Han}/u.test(zh)&&!/MYMEMORY WARNING/i.test(zh)){cache[name]={zh,provider:'MyMemory Translation API (single-name retry)',langpair:'en|zh-CN',quality:j.responseData.match??null};break;}}catch{}await sleep(80);}
}
fs.writeFileSync(CACHE,JSON.stringify(cache,null,2));
const afterMemory=[...new Set(Object.values(data.names).filter((x)=>!x.nameZh&&!cache[x.nameOriginal]).map((x)=>x.nameOriginal))];
if(afterMemory.length){console.log('falling back to Youdao dictionary entries',afterMemory.length);let pos=0,ok=0;await Promise.all(Array.from({length:8},async()=>{while(pos<afterMemory.length){const name=afterMemory[pos++],url='https://dict.youdao.com/suggest?q='+encodeURIComponent(name)+'&doctype=json&num=5&le=en&lane=en2zh';try{const r=await fetch(url);if(!r.ok)continue;const j=await r.json(),entries=j.data?.entries||[];const hit=entries.find(e=>String(e.entry).trim().toLowerCase()===name.trim().toLowerCase())||entries[0];const txt=hit?.explain||'';const m=txt.match(/[\p{Script=Han}·]{2,}/u);if(m){cache[name]={zh:m[0],provider:'Youdao dictionary suggest API',sourceEntry:hit.entry};ok++;if(ok%50===0)console.log('Youdao resolved',ok,'/',afterMemory.length);}}catch{}}}));fs.writeFileSync(CACHE,JSON.stringify(cache,null,2));console.log('Youdao finished',ok,'/',afterMemory.length);}
let updated=0,remaining=0;
const toSimplified=OpenCC.Converter({from:'t',to:'cn'});
for(const x of Object.values(data.names)){if(!x.nameZh&&cache[x.nameOriginal]){x.nameZh=cache[x.nameOriginal].zh;x.matchMethod=cache[x.nameOriginal].provider.includes('Youdao')?'geonames-place-plus-youdao-dictionary':'geonames-place-plus-machine-transliteration';updated++;}if(x.nameZh)x.nameZh=toSimplified(x.nameZh);if(!x.nameZh)remaining++;}
if(remaining)console.log('remaining untranslated',remaining);
data.counts.chineseNames=Object.values(data.names).filter((x)=>x.nameZh).length;data.counts.translationPending=remaining;data.counts.officialChineseAliases=Object.values(data.names).filter((x)=>x.matchMethod==='geonames-zh-alias').length;data.counts.machineTransliterations=Object.values(data.names).filter((x)=>x.matchMethod&&x.matchMethod.includes('transliteration')).length;
if(updated||args.force){data.translation={provider:'MyMemory Translation API + Youdao dictionary suggest fallback',scope:'仅 GeoNames 无 zh 别名的居民点名称；音译用于界面识别，不替代官方地名数据库',updated,remaining};fs.writeFileSync(OUTPUT+'.tmp',JSON.stringify(data));fs.renameSync(OUTPUT+'.tmp',OUTPUT);}
console.log('DONE updated',updated,'remaining',remaining);
if(remaining)process.exit(2);
