import { readFileSync } from 'node:fs'
const read = path => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'))
export const loadRules = (id = 'draft') => read(`rules/${id}.json`)
export const loadMap = (id = 'korea-draft') => read(`maps/${id}.json`)

/** 구획 수가 게임 길이에 주는 영향을 보려고 만드는 격자 맵. 규약을 지키므로 실제 맵과 똑같이 쓴다. */
export function gridMap(w, h) {
  const regions = [], links = [], zones = [], bridges = [], river = Math.floor(w / 2)
  const mix = (x, y) => ((x * 73856093) ^ (y * 19349663)) >>> 0
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const zone = `z${Math.floor(x / 5)}-${Math.floor(y / 5)}`, id = `${x},${y}`
    if (!zones.some(z => z.id === zone)) zones.push({ id: zone, name: zone })
    regions.push({ id, name: id, zone, at: [x, y], grain: mix(x, y) % 6, industry: mix(y + 7, x) % 6, highland: mix(x + 3, y + 5) % 6 === 0 })
    if (x) links.push(x === river ? [`${x - 1},${y}`, id, 'river'] : [`${x - 1},${y}`, id])
    if (x === river && y % 2) bridges.push({ name: `다리 ${y}`, between: [`${x - 1},${y}`, id] })
    if (y) links.push([`${x},${y - 1}`, id])
    if (x && y && x !== river && (x + y) % 2) links.push([`${x - 1},${y - 1}`, id])
  }
  return { format: 'hop-map/2', id: `grid-${w}x${h}`, rev: 1, name: '격자', zones, regions, links, bridges }
}
