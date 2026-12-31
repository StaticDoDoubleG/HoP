// GeoJSON 경계로 새 맵을 만든다. 점은 줄이지 않고 지도 좌표로 옮기기만 한다.
import { sketchMap } from '../src/core/map.js'
import { islands } from './edit.js'
import { area, middle, nearest, seams, topology } from './geometry.js'

const FORMAT = /^(Polygon|MultiPolygon)$/
const usable = geo => (geo?.features ?? []).filter(f => FORMAT.test(f?.geometry?.type))
export const isGeo = file => file?.type === 'FeatureCollection' && usable(file).length > 0

/** 지역마다 적힌 항목. 이름과 지방으로 쓸 것을 고르게 보기와 함께 돌려준다. 값이 다양할수록 이름에 가깝다. */
export function columns(geo) {
  const list = usable(geo), keys = [...new Set(list.flatMap(f => Object.keys(f.properties ?? {})))]
  return keys.flatMap(key => {
    const values = list.map(f => f.properties?.[key]).filter(v => typeof v === 'string' ? v.trim() : typeof v === 'number')
    return values.length ? [{ key, sample: String(values[0]), kinds: new Set(values).size, full: values.length === list.length, text: typeof values[0] === 'string' }] : []
  })
}
/** 이름으로 가장 그럴듯한 항목. 한글 이름이 있으면 그것을 먼저 고른다. */
export function guess(cols) {
  const score = c => (c.full ? 4 : 0) + (c.text ? 2 : 0) + (/[가-힣]/.test(c.sample) ? 3 : 0) + (/name|nm|이름|명/i.test(c.key) ? 2 : 0) + (/eng|_en|code|cd$|iso/i.test(c.key) ? -3 : 0)
  return [...cols].sort((a, b) => score(b) - score(a) || b.kinds - a.kinds)[0]?.key ?? null
}

/** 경계를 읽어 맵과 경계로 만든다. 맞닿은 곳은 육로로 잇고, 떨어진 섬은 가장 가까운 지역과 물길(river)로 잇는다. */
export function fromGeo(geo, { id, name, source, label, zone }) {
  const list = usable(geo), raw = list.map(f => f.geometry.type === 'Polygon' ? f.geometry.coordinates : f.geometry.coordinates.flat())
  const all = raw.flat(2), bound = (k, pick) => all.reduce((v, p) => pick(v, p[k]), pick === Math.min ? Infinity : -Infinity)
  const [x0, x1, y0, y1] = [bound(0, Math.min), bound(0, Math.max), bound(1, Math.min), bound(1, Math.max)]
  if (![x0, x1, y0, y1].every(Number.isFinite)) throw new Error('경계의 좌표를 읽을 수 없습니다')
  // 경위도면 한가운데 위도에 맞춰 가로를 줄인다. 이미 평면으로 옮긴 좌표는 그대로 쓴다.
  const degrees = x0 >= -180 && x1 <= 180 && y0 >= -90 && y1 <= 90, wide = degrees ? Math.cos((y0 + y1) / 2 * Math.PI / 180) : 1
  // 이웃한 지역끼리 2쯤 떨어지게 크기를 맞춘다.
  const scale = 2 / Math.sqrt(raw.reduce((s, rings) => s + area(rings), 0) * wide / raw.length)
  const place = ([x, y]) => [Math.round((x - x0) * wide * scale * 1e4) / 1e4, Math.round((y1 - y) * scale * 1e4) / 1e4]
  const same = (a, b) => a[0] === b[0] && a[1] === b[1]
  const shapes = raw.map(rings => rings.map(r => r.map(place)).map(r => same(r[0], r.at(-1)) ? r.slice(0, -1) : r).filter(r => r.length > 2)), kept = shapes.flatMap((r, i) => r.length ? [i] : [])
  if (kept.length < 2) throw new Error('지역이 둘 이상 필요합니다')

  const zones = new Map(), text = (f, key) => String(f.properties?.[key] ?? '').trim()
  const regions = kept.map((i, n) => {
    const part = zone ? text(list[i], zone) : ''
    if (part && !zones.has(part)) zones.set(part, { id: `zone-${zones.size + 1}`, name: part, grain: 2, industry: 2 })
    return { id: `r${n + 1}`, name: text(list[i], label) || `지역 ${n + 1}`, ...(part ? { zone: zones.get(part).id } : { grain: 2, industry: 2 }), at: middle(shapes[i]).map(v => Math.round(v * 100) / 100) }
  })
  const rings = kept.map(i => shapes[i]), links = [...seams(topology(rings)).keys()].map(k => k.split(',').map(i => regions[i].id)), touching = links.length
  const map = { format: 'hop-map/2', id, rev: 1, name, ...(degrees ? { geo: { west: x0, north: y1, scale, wide } } : {}), ...(zones.size ? { zones: [...zones.values()] } : {}), regions, links }
  for (;;) {
    const parts = islands(sketchMap(map))
    if (parts.length < 2) break
    // 가장 작은 묶음을 가장 가까운 바깥 지역에 잇는다. 표시 위치로 몇 곳을 추린 뒤 해안끼리 잰다.
    const small = parts.at(-1), outside = new Set(parts.slice(0, -1).flat())
    const near = small.flatMap(a => [...outside].map(b => ({ a, b, d: Math.hypot(regions[a].at[0] - regions[b].at[0], regions[a].at[1] - regions[b].at[1]) }))).sort((p, q) => p.d - q.d).slice(0, 6)
    const best = near.map(({ a, b }) => { const [p, q] = nearest(rings[a], rings[b]); return { a, b, d: Math.hypot(p[0] - q[0], p[1] - q[1]) } }).sort((p, q) => p.d - q.d)[0]
    links.push([regions[best.a].id, regions[best.b].id, 'river'])
  }
  return { map, shape: { format: 'hop-shape/1', map: id, source, shapes: Object.fromEntries(regions.map((r, k) => [r.id, rings[k]])) }, touching }
}
