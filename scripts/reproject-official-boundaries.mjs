#!/usr/bin/env node
// 官方专题矢量边界检查器：只有经纬网反演与拓扑检查全部通过，才允许从官方 EPS 写出矢量边界。
// 当前官网对开 EPS 为 CorelDRAW/Illustrator 版面，混有描边轮廓、渐变、透明栅格和文字轮廓。
// 未经人工分层与官方控制点验证，不能可靠地把全部路径识别成国家多边形，因此显式阻塞而不使用替代边界。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const {values:args}=parseArgs({options:{input:{type:'string',default:path.join(ROOT,'data','official')},output:{type:'string',default:path.join(ROOT,'data','boundaries')},'allow-missing-source':{type:'boolean',default:false}}});
const INPUT=path.resolve(args.input),OUTPUT=path.resolve(args.output);fs.mkdirSync(OUTPUT,{recursive:true});
const required=['world-GS2021-5443.zip','world-GS2021-5443.jpg','china-GS2023-2767.zip','china-GS2023-2767.jpg'];
const files=required.map((name)=>{const f=path.join(INPUT,name);if(!fs.existsSync(f)){if(args['allow-missing-source'])return {name,missing:true,note:'原始下载件当前不在 data/official；网页派生标准地图、manifest 与生成脚本均已删除，历史哈希仅见先前记录'};throw new Error(`缺少从自然资源部官网实际下载的 ${name}：${f}。如原始下载件已离线归档，可用 --allow-missing-source 仅更新状态报告。`);}return {name,bytes:fs.statSync(f).size,sha256:crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')};});
const status={
  schemaVersion:8,
  status:'blocked',
  vectorGeoJsonWritten:false,
  reason:'早期下载的官方 EPS 未可靠分类为唯一国界多边形，因此本状态继续阻止从该 EPS 派生边界；此限制不再代表国家分级面无数据。',
  officialVectorDerivationPolicy:'该 blocked 状态仅约束“从早期 EPS 派生的专题矢量 GeoJSON”。实际国家分级面已由用户提供的 GS(2016)1666号标准世界地图行政区划 SHP 生成。',
  officialWorldShpStatus:{status:'processed',file:'official-world.geojson',meta:'official-world-meta.json',sourceApprovalNumber:'GS(2016)1666号',note:'真实 SHP 经哈希、SOC 字段、代码映射、中国锚点与共享弧段拓扑审计后输出精简件。'},
  basemapPolicy:{
    provider:'OpenFreeMap Liberty',
    styleUrl:'https://tiles.openfreemap.org/styles/liberty',
    onlineMapBasemapLoaded:true,
    terrain:{enabled:false,naturalEarthLayerRemoved:true,note:'AWS Terrarium 与 Liberty 样式中的 Natural Earth 地貌阴影图层、数据源均已移除。'},
    hiddenAdministrativeBoundaryLayers:['boundary_2','boundary_3','boundary_disputed'],
    visibleAdministrativeBoundaryLayers:['official-country-outline'],
    administrativeBoundaryProvider:'GS(2016)1666号 SHP（国家分级模式同源轮廓）',
    labelPolicy:'仅保留 OpenFreeMap Liberty 的 label_country_1、label_country_2、label_country_3 三个国名注记层并改用外交部官方中文名称；州、城市、道路、水系、机场和兴趣点等其他 symbol 图层隐藏。',
    statisticalFillGeometry:'official-world.geojson from GS(2016)1666号 SHP；国家填色与 official-country-outline 共用同一几何，点击命中；supplements 提供同包九段线、岛礁与标注。',
    boundaryStyle:'Liberty 的 boundary_2、boundary_3、boundary_disputed 全部隐藏；国家模式隐藏 Liberty 冲突陆海轮廓，显示与填色同源的 official-country-outline。',
    attribution:'OpenFreeMap Liberty · © OpenMapTiles · © OpenStreetMap contributors',
    note:'OpenFreeMap Liberty 提供道路与中文国名等参照；国家填色、国界、九段线、岛礁来自同一 GS(2016)1666号官方 SHP 包附件。',
    tianditu:{enabled:false,loader:'src/tianditu.js',tokenPlaceholder:true,note:'预留天地图 WMTS loader 与 token 占位，默认关闭，不产生天地图请求。'}
  },
  files,
  requiredAcceptanceBeforeUnblock:['EPS 分层后国家/地区面与文字、描边、渐变、栅格完全区分','使用官方经纬网控制点做数值反演并报告经线/纬线平均误差、最大误差、异常点','逐项拓扑核验中国制图单元、藏南、阿克赛钦、台湾、南海诸岛与归属范围线、钓鱼岛、赤尾屿、港澳','加拿大、俄罗斯、斐济、南极洲跨日期变更线/高纬专题绘制实测'],
  uiBehavior:'交互地图以 OpenFreeMap Liberty 作为地理参照；国家分级模式中填色与国界共用 GS(2016)1666号官方派生几何，并显示同包九段线、钓鱼岛、赤尾屿、南海诸岛；Liberty 行政边界保持隐藏。版图说明明确台湾香港澳门与大陆同色，并预留默认关闭的天地图接入位。'
};
fs.writeFileSync(path.join(OUTPUT,'status.json')+'.tmp',JSON.stringify(status,null,2));fs.renameSync(path.join(OUTPUT,'status.json')+'.tmp',path.join(OUTPUT,'status.json'));console.log('[boundaries] 方案 A：填色与国界共用官方派生几何，九段线/岛礁来自同包附件；Liberty 行政边界与冲突陆海轮廓隐藏。');
