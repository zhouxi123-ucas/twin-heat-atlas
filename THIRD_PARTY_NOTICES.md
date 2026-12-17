# Third-party notices

## Global Station Explorer

The floating-HUD information architecture and selected interface interaction patterns in this project were adapted with reference to:

- Website: <https://wenan302.github.io/global-station-explorer/>
- Source: <https://github.com/wenan302/global-station-explorer>

The reference repository's code is distributed under the following license. Its observational data are not included or reused by this project.

```text
MIT License

Copyright (c) 2026 互联网地图学课程作业作者

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Typhoon Concern Map

The information sequence for the research brief and reading guide—theme introduction, map exploration, methods/read-guide cards, and an explicit author signature—was studied with reference to:

<https://christina0077.github.io/typhoon-concern-map/>

No typhoon data, imagery, scripts, or stylesheet code from that site are included in this project. The implementation and all map data remain specific to this project’s EDGAR, D281, and urban heat-island datasets.

## China Water & Heat Atlas

The project compared the information design and cover treatment of:

<https://heyuxi2004.github.io/China-Water-Heat-Atlas-1901-2025/>

The final homepage deliberately avoids that site’s deep-teal cover, concentric era orbit, top brand strip, centered oversized title, and right-side illustration. It uses a no-image information layout with a separate three-column research section and a centered author/work-name colophon. No data, photographs, scripts, or CSS from that site are copied into this project.

## OpenFreeMap Liberty

The interactive map loads the public Liberty style from OpenFreeMap:

`https://tiles.openfreemap.org/styles/liberty`

The Liberty style supplies the geographic background, roads, water and all visible administrative boundary lines (`boundary_2`, `boundary_3`, `boundary_disputed`). Only its three country-label layers remain visible, with their text replaced by the project’s official Chinese country-name mapping; all other symbol layers are hidden. The local GS(2016)1666号 SHP derivative is retained only as a statistical fill and click-hit geometry; it does not add a separate visible boundary line or outline.

Attribution shown in the application:

`OpenFreeMap Liberty · © OpenMapTiles · © OpenStreetMap contributors`

OpenFreeMap: <https://openfreemap.org/>  
OpenMapTiles: <https://openmaptiles.org/>  
OpenStreetMap copyright: <https://www.openstreetmap.org/copyright>

## Chinese place names

Sovereign-country Chinese names are derived from the Ministry of Foreign Affairs of the People’s Republic of China “国家（地区）” pages. The retrieved HTML snapshots and SHA-256 hashes are recorded in `public/data/names/countries-zh.json`. Non-sovereign territories not appearing in that list are explicitly tagged as common Chinese names rather than MFA list entries.

City display names use GeoNames Chinese aliases where available. For GeoNames IDs lacking a Chinese alias, `scripts/enrich-city-names-wikidata.mjs` queries Wikidata by property P1566 and uses `zh-hans`/`zh-cn` labels. Wikidata data is CC0 1.0; remaining machine/dictionary fallbacks are recorded in `public/data/heat/city-names.json`.

## Urban heat-island unit note

The unit interpretation for the Version 2 CSV (floating-point °C urban–rural mean temperature difference; do not multiply already-scaled values by 0.01) was checked against the published data note:

<https://mp.weixin.qq.com/s/O8Gb42CbGlD31VKhKT-YIw>
