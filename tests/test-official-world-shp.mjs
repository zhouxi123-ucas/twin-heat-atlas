import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import unzipper from 'unzipper';
const require=createRequire(import.meta.url),shpwrite=require('@mapbox/shp-write');
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),work=path.join(ROOT,'work','test-official-shp'),input=path.join(work,'input'),output=path.join(work,'output');fs.rmSync(work,{recursive:true,force:true});fs.mkdirSync(input,{recursive:true});fs.mkdirSync(output,{recursive:true});
const rect=(x1,y1,x2,y2,extraTop=0)=>[[x1,y1],[x2,y1],[x2,y2],...Array.from({length:extraTop},(_,i)=>[x2-(x2-x1)*(i+1)/(extraTop+1),y2]),[x1,y2],[x1,y1]];
const feature=(id,name,ring)=>({type:'Feature',properties:{ISO3:id,NAME:name},geometry:{type:'Polygon',coordinates:[ring]}});
const fc={type:'FeatureCollection',features:[
  feature('CHN','China',rect(70,20,90,40,30)),
  feature('HKG','Hong Kong',rect(113,22,114,23)),
  feature('MAC','Macao',rect(113.1,21.6,113.8,22.1)),
  feature('TWN','Taiwan',rect(120,22,122,25)),
  feature('USA','United States',rect(-100,30,-80,40,30)),
  feature('CAN','Canada',rect(-100,40,-80,50,30)),
]};
const zip=await shpwrite.zip(fc,{folder:'fixture',outputType:'nodebuffer',compression:'DEFLATE',types:{polygon:'world'}});const dir=await unzipper.Open.buffer(zip);for(const entry of dir.files){const target=path.join(input,path.basename(entry.path));fs.writeFileSync(target,await entry.buffer());}
assert(fs.existsSync(path.join(input,'world.prj')));
const totals=path.join(work,'totals.json');fs.writeFileSync(totals,JSON.stringify({countryIds:['CHN','USA','CAN']}));
execFileSync(process.execPath,[path.join(ROOT,'scripts','prepare-official-world-shp.mjs'),'--input',input,'--output',output,'--totals',totals,'--basename','world','--code-field','ISO3','--name-field','NAME','--tolerance','0.00001','--quantization','0','--decimals','5'],{stdio:'pipe'});
const meta=JSON.parse(fs.readFileSync(path.join(output,'official-world-meta.json'),'utf8')),geo=JSON.parse(fs.readFileSync(path.join(output,'official-world.geojson'),'utf8'));
assert.equal(geo.features.length,3);const cn=geo.features.find(f=>f.properties.code==='CHN');assert.deepEqual(cn.properties.components,['CHN','HKG','MAC','TWN']);assert.equal(cn.geometry.coordinates.length,4);
assert(meta.topology.sharedArcs>0);assert.equal(meta.counts.output.openRings,0);assert.equal(meta.counts.output.shortRings,0);assert(meta.counts.output.vertices<meta.counts.input.vertices);
assert.equal(meta.topology.quantization,0);assert.equal(meta.topology.coordinateDecimals,5);assert.equal(meta.topology.selfIntersections,0);assert.equal(meta.topology.missingAdjacentPairs,0);assert(meta.topology.reconstructedSharedArcs>0);
assert(fs.existsSync(path.join(output,'official-supplements.geojson')));assert(meta.supplements&&meta.supplements.file==='official-supplements.geojson');
console.log('PASS official SHP: 6 input features → 3 targets; China merged 4 parts; shared-arc topology; vertices',meta.counts.input.vertices,'→',meta.counts.output.vertices);
