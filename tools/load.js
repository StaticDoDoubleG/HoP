import { readFileSync } from 'node:fs'
const read = path => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'))
export const loadRules = (id = 'draft') => read(`rules/${id}.json`)
export const loadMap = (id = 'korea-draft') => read(`maps/${id}.json`)

/** 지역 수가 게임 길이에 주는 영향을 보려고 만드는 격자 맵. 규약을 지키므로 실제 맵과 똑같이 쓴다. */
export function gridMap(w, h) {
  const terrains = ['plain', 'plain', 'hill', 'hill', 'mountain', 'urban'], regions = [], links = [], zones = []
  const mix = (x, y) => ((x * 73856093) ^ (y * 19349663)) >>> 0
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const zone = `z${Math.floor(x / 5)}-${Math.floor(y / 5)}`
    if (!zones.some(z => z.id === zone)) zones.push({ id: zone, name: zone })
    regions.push({ id: `${x},${y}`, name: `${x},${y}`, zone, at: [x, y], terrain: terrains[mix(x, y) % 6], recruit: [0.6, 0.8, 1, 1.2, 1.4][mix(y, x) % 5] })
    if (x) links.push([`${x - 1},${y}`, `${x},${y}`])
    if (y) links.push([`${x},${y - 1}`, `${x},${y}`])
    if (x && y && (x + y) % 2) links.push([`${x - 1},${y - 1}`, `${x},${y}`])
  }
  return { format: 'hop-map/1', id: `grid-${w}x${h}`, rev: 1, name: '격자', zones, regions, links }
}
