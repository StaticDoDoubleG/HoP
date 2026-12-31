// 맵을 고치는 계산. 화면과 떨어져 있고, 넘겨받은 맵을 그 자리에서 고친다.
// 어떤 것을 고쳐도 없는 지역을 가리키는 연결, 다리, 시나리오가 남지 않게 한다.
import { COLORS, checkMap, hasCarrier, postsOf, startTech } from '../src/core/map.js'
import { dissolve, middle } from './geometry.js'

const joins = (ends, a, b) => (ends[0] === a && ends[1] === b) || (ends[0] === b && ends[1] === a)
const fresh = (taken, stem) => { for (let n = 1; ; n++) if (!taken.has(`${stem}-${n}`)) return `${stem}-${n}` }
const places = map => new Set([...map.regions, ...(map.seas ?? [])].map(n => n.id))
const round = p => p.map(v => Math.round(v * 100) / 100)
/** 비었으면 항목을 지운다. 파일에 빈 목록을 남기지 않는다. */
const trim = (object, key) => { if (object[key] && !Object.keys(object[key]).length) delete object[key] }

// ── 지역 ────────────────────────────────────────────────

/** 연결, 다리, 회선, 시나리오에서 이 지역을 뺀다. */
function forget(map, id) {
  map.links = map.links.filter(l => !l.slice(0, 2).includes(id))
  if (map.bridges) map.bridges = map.bridges.filter(b => !b.between.includes(id))
  if (map.circuits) { map.circuits = map.circuits.filter(c => !c.includes(id)); trim(map, 'circuits') }
  moveSights(map, x => x === id ? null : x)
  for (const s of map.scenarios ?? []) {
    if (s.bridgesDown) s.bridgesDown = s.bridgesDown.filter(e => !e.includes(id))
    for (const f of s.factions) drop(f, id)
  }
}
function drop(f, id) {
  delete f.holds[id]
  for (const key of ['capital', 'standby']) if (f[key] === id) delete f[key]
  setWing(f, id, false)
  setCorps(f, id, false)
}
/** 서로 보이는 곳에 적힌 지역을 바꾼다. peak은 산, seat은 지역의 자리를 옮길 곳이고, null을 돌려주면 뺀다. */
function moveSights(map, peak, seat = peak) {
  for (const [key, from] of [['peaks', peak], ['seats', seat]]) if (map.sights?.[key]) map.sights[key] = Object.fromEntries(Object.entries(map.sights[key]).flatMap(([a, list]) => {
    const to = from(a), next = [...new Set(list.map(peak))].filter(b => b !== null && b !== to)
    return to !== null && next.length ? [[to, next]] : []
  }))
}

/**
 * 여러 지역을 keep 하나로 합치고 새 경계를 돌려준다. 이름과 등급은 keep의 것을 쓴다.
 * 산은 가장 높은 것을 남기고 회선은 합친 지역으로 옮긴다.
 * 바깥 이웃과는 가장 건너기 쉬운 길로 잇고, 병력과 연구 거점은 더하고 비행단은 하나만 남긴다. 한 이웃과 다리가 여럿이면 하나만 남기고, 모두 끊긴 시나리오에서만 끊는다. 두 세력이 나눠 가진 곳은 수도가 있거나 더 많이 가진 쪽이 갖는다.
 */
export function mergeRegions(map, shape, ids, keep = ids[0]) {
  const all = new Set(ids), ways = new Map(), ease = ['land', 'river', 'pass']
  for (const [a, b, type = 'land'] of map.links) if (all.has(a) !== all.has(b)) {
    const out = all.has(a) ? b : a
    if (!ways.has(out) || ease.indexOf(type) < ease.indexOf(ways.get(out))) ways.set(out, type)
  }
  const spans = new Map()
  for (const b of map.bridges ?? []) { const out = b.between.filter(id => !all.has(id)); if (out.length === 1 && ways.get(out[0]) === 'river') spans.set(out[0], [...spans.get(out[0]) ?? [], b]) }
  const wars = (map.scenarios ?? []).map(s => {
    const parts = s.factions.map(f => ids.filter(id => Object.hasOwn(f.holds, id))), weight = (f, k) => parts[k].length && parts[k].length + (all.has(f.capital) ? ids.length : 0)
    const best = s.factions.reduce((b, f, k) => weight(f, k) > (b < 0 ? 0 : weight(s.factions[b], b)) ? k : b, -1), f = s.factions[best]
    return { s, f, troops: f && parts[best].reduce((n, id) => n + f.holds[id], 0), capital: f && all.has(f.capital), standby: f && all.has(f.standby), wing: f?.wings?.some(id => all.has(id)), corps: f?.corps?.some(id => all.has(id)), down: [...spans].filter(([, list]) => list.every(b => (s.bridgesDown ?? []).some(e => joins(e, ...b.between)))).map(([out]) => out) }
  })
  const inside = map.regions.filter(r => all.has(r.id)), top = inside.filter(r => r.peak).sort((a, b) => (b.peak.height ?? 0) - (a.peak.height ?? 0))[0], station = inside.some(r => r.station)
  const wires = new Map((map.circuits ?? []).map(c => c.map(id => all.has(id) ? keep : id)).filter(([a, b]) => a !== b).map(c => [[...c].sort().join(), c]))
  moveSights(map, id => !all.has(id) ? id : id === top?.id ? '' : null, id => !all.has(id) ? id : id === keep ? '' : null)
  for (const id of ids) forget(map, id)
  moveSights(map, id => id || keep)
  if (wires.size) map.circuits = [...wires.values()]
  const hubs = new Set(map.regions.filter(r => all.has(r.id)).flatMap(r => r.hub ?? []))
  map.regions = map.regions.filter(r => r.id === keep || !all.has(r.id))
  for (const tech of hubs) setHub(map, [keep], tech, true)
  if (top) Object.assign(map.regions.find(r => r.id === keep), { peak: top.peak, ...(station ? { station } : {}) })
  for (const [out, type] of ways) map.links.push(type === 'land' ? [keep, out] : [keep, out, type])
  for (const [out, [b]] of spans) map.bridges.push({ ...b, between: [keep, out] })
  for (const { s, f, troops, capital, standby, wing, corps, down } of wars) {
    for (const out of down) s.bridgesDown.push([keep, out])
    if (!f) continue
    f.holds[keep] = troops
    if (capital) f.capital = keep
    if (standby && !capital) f.standby = keep
    if (wing) setWing(f, keep, true)
    if (corps) setCorps(f, keep, true)
  }
  const parts = shape ? ids.flatMap(id => Object.hasOwn(shape.shapes, id) ? [shape.shapes[id]] : []) : []
  if (!parts.length) return
  const whole = dissolve(parts)
  map.regions.find(r => r.id === keep).at = round(middle(whole))
  return { ...shape, shapes: { ...Object.fromEntries(Object.entries(shape.shapes).filter(([id]) => !all.has(id))), [keep]: whole } }
}

/** 지역을 맵에서 뺀다. 땅의 모양은 게임에 쓰지 않는 주변 땅으로 남긴다. */
export function removeRegions(map, shape, ids) {
  const gone = new Set(ids)
  for (const id of ids) forget(map, id)
  map.regions = map.regions.filter(r => !gone.has(r.id))
  if (!shape) return
  const kept = Object.entries(shape.shapes).filter(([id]) => !gone.has(id))
  return { ...shape, backdrop: [...(shape.backdrop ?? []), ...ids.flatMap(id => shape.shapes[id] ?? [])], shapes: Object.fromEntries(kept) }
}

/** 등급을 바꾼다. value가 null이면 지방의 등급을 따른다. */
export function setGrade(map, ids, key, value) {
  for (const r of map.regions) if (ids.includes(r.id)) { if (value === null && map.zones?.some(z => z.id === r.zone && z[key] !== undefined)) delete r[key]; else if (value !== null) r[key] = value }
}

/** 지역이 맡는 연구 분야를 더하거나 뺀다. tech는 기술 id다. */
export function setHub(map, ids, tech, on) {
  for (const r of map.regions) if (ids.includes(r.id)) {
    r.hub = [...(r.hub ?? []).filter(x => x !== tech), ...(on ? [tech] : [])]
    trim(r, 'hub')
  }
}

/** 지방에 넣는다. zone이 null이면 지방에서 빼고, 물려받던 등급을 지역에 적어 둔다. */
export function setZone(map, ids, zone) {
  for (const r of map.regions) if (ids.includes(r.id)) {
    const old = map.zones?.find(z => z.id === r.zone)
    if (zone) { r.zone = zone; continue }
    delete r.zone
    for (const key of ['grain', 'industry']) r[key] ??= old?.[key] ?? 2
  }
}

export function addZone(map, name) {
  const id = fresh(new Set((map.zones ?? []).map(z => z.id)), 'zone')
  ;(map.zones ??= []).push({ id, name, grain: 2, industry: 2 })
  return id
}
export function removeZone(map, id) {
  setZone(map, map.regions.filter(r => r.zone === id).map(r => r.id), null)
  map.zones = map.zones.filter(z => z.id !== id)
}

// ── 연결과 바다 ─────────────────────────────────────────

export const linkOf = (map, a, b) => { const l = map.links.find(l => joins(l, a, b)); return l ? l[2] ?? 'land' : null }
export const bridgeOf = (map, a, b) => map.bridges?.find(x => joins(x.between, a, b))

/** 두 곳을 잇는 방법을 바꾼다. kind가 null이면 끊는다. 강이 아니게 되면 다리도 없앤다. */
export function setLink(map, a, b, kind) {
  const k = map.links.findIndex(l => joins(l, a, b)), ends = k < 0 ? [a, b] : map.links[k].slice(0, 2)
  if (kind === null) { if (k >= 0) map.links.splice(k, 1) }
  else map.links[k < 0 ? map.links.length : k] = kind === 'land' ? ends : [...ends, kind]
  if (kind !== 'river') setBridge(map, a, b, null)
}

/** 다리를 놓거나 이름을 바꾼다. name이 null이면 없앤다. */
export function setBridge(map, a, b, name) {
  const old = bridgeOf(map, a, b)
  if (name !== null) { if (old) old.name = name; else (map.bridges ??= []).push({ name, between: [a, b] }); return }
  if (!old) return
  map.bridges = map.bridges.filter(x => x !== old)
  for (const s of map.scenarios ?? []) setDown(s, a, b, false)
}

/** 시나리오를 다리가 끊긴 채로 시작할지 정한다. */
export function setDown(s, a, b, on) {
  s.bridgesDown = (s.bridgesDown ?? []).filter(e => !joins(e, a, b))
  if (on) s.bridgesDown.push([a, b])
  trim(s, 'bridgesDown')
}

export function addSea(map, at) {
  const id = fresh(places(map), 'sea')
  ;(map.seas ??= []).push({ id, name: '새 바다', at: round(at), allow: ['submarine'] })
  return id
}
export function removeSea(map, id) {
  forget(map, id)
  map.seas = map.seas.filter(s => s.id !== id)
}
export function setAt(map, id, at) { [...map.regions, ...(map.seas ?? [])].find(n => n.id === id).at = round(at) }

// ── 통신소 ──────────────────────────────────────────────

/** 산 통신소를 놓거나 뺀다. 산을 적지 않은 지역은 표시 위치를 산으로 본다. 거리를 모르는 맵은 좌표 1을 10km로 적어 둔다. 뺀 곳의 회선도 없앤다. */
export function setStation(map, ids, on) {
  for (const r of map.regions) if (ids.includes(r.id)) {
    delete r.station
    if (on) { r.peak ??= { at: [...r.at] }; r.station = true }
  }
  if (on) map.geo ??= { km: 10 }
  else if (map.circuits) { const posts = postsOf(map); map.circuits = map.circuits.filter(c => !c.some(id => ids.includes(id) && !posts.has(id))); trim(map, 'circuits') }
}
export const circuitOf = (map, a, b) => map.circuits?.some(c => joins(c, a, b)) ?? false
/** 처음부터 이어진 회선을 놓거나 뺀다. */
export function setCircuit(map, a, b, on) {
  map.circuits = (map.circuits ?? []).filter(c => !joins(c, a, b))
  if (on) map.circuits.push([a, b])
  trim(map, 'circuits')
}
/** 군단급 부대를 두거나 뺀다. f는 시나리오의 세력이다. */
export function setCorps(f, id, on) {
  f.corps = [...(f.corps ?? []).filter(x => x !== id), ...(on ? [id] : [])]
  trim(f, 'corps')
}

// ── 시나리오 ────────────────────────────────────────────

/** 이미 쓰는 이름이면 뒤에 번호를 붙인다. */
const unused = (list, name) => { const taken = new Set(list.map(x => x.name)); for (let n = 1; ; n++) { const next = n > 1 ? `${name} ${n}` : name; if (!taken.has(next)) return next } }

/** 빈 시나리오를 맨 뒤에 더하고 id를 돌려준다. */
export function addScenario(map) {
  const list = map.scenarios ??= [], id = fresh(new Set(list.map(s => s.id)), 'scenario')
  list.push({ id, name: unused(list, '새 시나리오'), factions: [{ name: '1세력', color: 'blue', holds: {} }, { name: '2세력', color: 'red', holds: {} }] })
  return id
}
/** 시나리오를 바로 뒤에 복사하고 새 id를 돌려준다. */
export function copyScenario(map, id) {
  const list = map.scenarios, k = list.findIndex(s => s.id === id), old = list[k], copy = { ...structuredClone(old), id: fresh(new Set(list.map(s => s.id)), `${id}-copy`), name: unused(list, `${old.name} 사본`) }
  list.splice(k + 1, 0, copy)
  return copy.id
}
/** 권장 시나리오로 정한다. 맨 앞에 있는 것이 권장이다. */
export function promoteScenario(map, id) { map.scenarios = [...map.scenarios.filter(s => s.id === id), ...map.scenarios.filter(s => s.id !== id)] }
export function removeScenario(map, id) {
  map.scenarios = map.scenarios.filter(s => s.id !== id)
  trim(map, 'scenarios')
}

/** 색을 비워 둔 세력에 순서대로 색을 적는다. 하나만 바꾸려 해도 모두 적혀 있어야 한다. */
export function fillColors(s) {
  const used = new Set(s.factions.map(f => f.color))
  for (const f of s.factions) if (!f.color) used.add(f.color = COLORS.find(c => !used.has(c)))
}
/** 색을 바꾼다. 다른 세력이 쓰던 색이면 서로 맞바꾼다. */
export function setColor(s, k, color) {
  fillColors(s)
  const other = s.factions.find(f => f.color === color)
  if (other) other.color = s.factions[k].color
  s.factions[k].color = color
}
export function addFaction(s) {
  fillColors(s)
  s.factions.push({ name: `${s.factions.length + 1}세력`, color: COLORS.find(c => s.factions.every(f => f.color !== c)), holds: {} })
}

/** 지역을 k번째 세력에게 주고 병력을 놓는다. 수도가 없으면 처음 받은 땅이 수도가 된다. */
export function give(map, s, k, ids, troops) {
  const land = new Set(map.regions.map(r => r.id)), f = s.factions[k]
  for (const id of ids) {
    s.factions.forEach((x, i) => { if (i !== k) drop(x, id) })
    f.holds[id] = troops
    if (!f.capital && land.has(id)) f.capital = id
  }
}
/** 가진 땅을 내놓는다. 수도였으면 수도도 비운다. */
export const release = drop

/** 지금 병력을 step만큼 바꾼 값. step은 { add: 1 }이나 { rate: 0.5 }이고 음수면 줄인다. 비율로 바뀌는 수는 반올림하므로 홀수의 절반은 버림이 된다(3은 1). */
const stepped = (n, { add = 0, rate = 0 }, least) => Math.max(least, n + (rate ? Math.sign(rate) * Math.round(n * Math.abs(rate)) : add))
/** 고른 곳 가운데 세력이 가진 곳마다 병력을 바꾼다. 중립은 건너뛴다. */
const eachHeld = (s, ids, change) => { for (const { holds } of s.factions) for (const id of new Set(ids)) if (Object.hasOwn(holds, id)) holds[id] = change(holds[id]) }
/** 세력이 가진 곳의 병력을 모두 같은 수로 맞춘다. 중립은 건너뛴다. */
export function setTroops(s, ids, troops) { eachHeld(s, ids, () => troops) }
/** 세력이 가진 곳의 병력을 저마다 늘리거나 줄인다. 1보다 작아지지 않고, 중립은 건너뛴다. */
export function growTroops(s, ids, step) { eachHeld(s, ids, n => stepped(n, step, 1)) }

/** 여러 곳을 k번째 세력에게 준다. 이미 누가 가진 곳은 병력을 그대로 두고 중립이던 곳에만 troops를 놓는다. k가 null이면 모두 중립으로 돌린다. */
export function assign(map, s, k, ids, troops) {
  for (const id of new Set(ids)) {
    if (k === null) s.factions.forEach(f => release(f, id))
    else give(map, s, k, [id], s.factions.find(f => Object.hasOwn(f.holds, id))?.holds[id] ?? troops)
  }
}

/** 중립일 때 지키는 병력을 정한다. null이면 지워서 규칙의 기본값을 쓴다. */
export function setGarrison(map, ids, troops) {
  for (const r of map.regions) if (ids.includes(r.id)) { if (troops === null) delete r.garrison; else r.garrison = troops }
}
/** 중립 병력을 저마다 늘리거나 줄인다. 적어 둔 값이 없으면 base에서 센다. 0보다 작아지지 않는다. */
export function growGarrison(map, ids, step, base) {
  for (const r of map.regions) if (ids.includes(r.id)) r.garrison = stepped(r.garrison ?? base, step, 0)
}

/** 고른 곳을 세력마다 센다. → { seats: [{ k, count, troops }], neutral, troops }. seats에는 고른 곳이 있는 세력만 넣는다. */
export function tally(s, ids) {
  const picked = [...new Set(ids)]
  const seats = s.factions.map(({ holds }, k) => { const own = picked.filter(id => Object.hasOwn(holds, id)); return { k, count: own.length, troops: own.reduce((sum, id) => sum + holds[id], 0) } }).filter(x => x.count)
  return { seats, neutral: picked.length - seats.reduce((sum, x) => sum + x.count, 0), troops: seats.reduce((sum, x) => sum + x.troops, 0) }
}

export function setCapital(f, id) { f.capital = id; if (f.standby === id) delete f.standby }

/** 공군 단계가 허락하는 비행단 수. 시나리오에서는 이보다 많이 둘 수 있지만, 그러면 게임에서 새로 짓지 못한다. */
export function wingLimit(f, rules) {
  const level = startTech(f).air
  return level ? rules.tech.air.levels[level - 1]?.wings || Infinity : 0
}
/** 항모를 띄우려면 무엇이 있어야 하는지. 맵이 항모를 다른 기술이나 단계로 옮겼을 수 있어 규칙에서 찾는다. */
function carrierError(rules) {
  for (const { name, levels } of Object.values(rules.tech)) {
    const k = levels.findIndex(x => x.perks?.includes('carrier'))
    if (k >= 0) return `항모는 ${name} ${k + 1}단계부터 띄웁니다`
  }
  return '이 맵에서는 항모를 띄울 수 없습니다'
}
/** 이곳에 비행단을 더 둘 수 없는 까닭. 둘 수 있으면 null이다. rules는 맵과 시나리오가 덮어쓴 규칙이다. */
export function wingError(map, f, id, rules) {
  const sea = map.seas?.find(s => s.id === id)
  if (!Object.hasOwn(f.holds, id)) return '이 세력이 가진 곳에만 둘 수 있습니다'
  if (f.wings?.includes(id)) return '비행단은 한곳에 하나만 둘 수 있습니다'
  if (!wingLimit(f, rules)) return '시작 기술에 공군이 있어야 합니다'
  if (sea && !sea.allow.includes('carrier')) return '항모를 띄울 수 없는 바다입니다'
  if (sea && !hasCarrier(startTech(f), rules)) return carrierError(rules)
  return null
}
/** 비행단을 두거나 뺀다. */
export function setWing(f, id, on) {
  if (!on && !f.wings) return
  f.wings = [...(f.wings ?? []).filter(x => x !== id), ...(on ? [id] : [])]
  trim(f, 'wings')
}

/** 한 턴에 띄울 수 있는 편대 수를 정한다. null이면 제한이 없고, 0이면 뜨지 못한다. */
export function setFuel(f, count) { if (count === null) delete f.fuel; else f.fuel = count }

/**
 * 시작 기술의 단계를 정한다. 0이면 뺀다. 먼저 필요한 기술은 1단계로 함께 넣고, 이 기술이 있어야 하는 기술은 함께 뺀다.
 * 넣은 기술은 이 세력의 금지에서 뺀다. 맵 전체의 금지는 그대로 두므로 화면에서 고르지 못하게 한다.
 * 연구 한계보다 높은 단계를 고르면 한계도 그 단계로 올린다. 공군을 빼면 비행단도 뺀다.
 */
export function setTech(f, tech, level, rules) {
  const own = startTech(f), added = new Set([tech])
  const cut = t => { delete own[t]; for (const x of Object.keys(own)) if (rules.tech[x]?.needs.includes(t)) cut(x) }
  if (level > 0) {
    for (const t of added) for (const need of rules.tech[t].needs) added.add(need)
    for (const t of added) own[t] ??= 1
    own[tech] = Math.min(level, rules.tech[tech].levels.length)
    if (f.ban) f.ban = f.ban.filter(x => !added.has(x))
    trim(f, 'ban')
    if (f.limit?.[tech] < own[tech]) setLimit(f, tech, own[tech], rules)
  } else cut(tech)
  f.tech = Object.fromEntries(Object.keys(rules.tech).filter(t => own[t]).map(t => [t, own[t]]))
  trim(f, 'tech')
  if (!own.air) delete f.wings
}

/** 연구할 수 있는 가장 높은 단계를 정한다. null이나 마지막 단계면 한계를 지운다. 시작 단계가 더 높으면 한계까지 낮춘다. */
export function setLimit(f, tech, top, rules) {
  f.limit = { ...f.limit, [tech]: top }
  if (top === null || top >= rules.tech[tech].levels.length) delete f.limit[tech]
  else if (startTech(f)[tech] > top) setTech(f, tech, top, rules)
  trim(f, 'limit')
}

/** 쓸 수 없는 것을 켜고 끈다. owner는 맵이나 세력이고, 금지한 기술과 바다에 둔 함대는 시작 상황에서도 뺀다. */
export function setBan(map, owner, item, on, rules) {
  owner.ban = [...(owner.ban ?? []).filter(x => x !== item), ...(on ? [item] : [])]
  trim(owner, 'ban')
  if (!on) return
  for (const f of owner === map ? (map.scenarios ?? []).flatMap(s => s.factions) : [owner]) {
    if (item !== 'navy') { if (startTech(f)[item]) setTech(f, item, 0, rules); if (f.limit?.[item]) setLimit(f, item, null, rules) }
    else for (const { id } of map.seas ?? []) drop(f, id)
  }
}

/** 규칙 하나를 덮어쓴다. 기본값과 같거나 null이면 지운다. path는 'march.reach'처럼 적는다. */
export function setRule(owner, path, value, base) {
  const [group, key] = path.split('.')
  owner.rules ??= {}
  owner.rules[group] ??= {}
  if (value === null || value === base) delete owner.rules[group][key]
  else owner.rules[group][key] = value
  trim(owner.rules, group)
  trim(owner, 'rules')
}

// ── 살펴보기 ────────────────────────────────────────────

/** 이어진 곳끼리 묶는다. 큰 묶음부터 돌려준다. */
export function islands(sketch) {
  const seen = new Set(), groups = []
  sketch.nodes.forEach((_, i) => {
    if (seen.has(i)) return
    const group = [i]
    seen.add(i)
    for (const u of group) for (const v of sketch.near[u].keys()) if (!seen.has(v)) { seen.add(v); group.push(v) }
    groups.push(group)
  })
  return groups.sort((a, b) => b.length - a.length)
}

/** 게임에 쓰려면 고쳐야 할 곳. ids가 있으면 지도에서 그곳을, scenario(id)와 seat가 있으면 그 시나리오와 세력을 보여 준다. */
export function problems(map, sketch, rules) {
  const name = id => sketch.nodes[sketch.index.get(id)]?.name ?? id, few = ids => ids.slice(0, 2).map(name).join(', ') + (ids.length > 2 ? ` 외 ${ids.length - 2}곳` : ''), list = []
  for (const part of islands(sketch).slice(1)) list.push({ text: `${few(part.map(i => sketch.nodes[i].id))}: 다른 지역과 이어지지 않았습니다`, ids: part.map(i => sketch.nodes[i].id) })
  // 시나리오가 하나뿐이면 이름을 붙이지 않는다.
  const wars = map.scenarios ?? [], title = wars.length > 1 ? s => s.name : () => ''
  for (const s of wars) s.factions.forEach((f, seat) => { if (!f.capital) list.push({ text: `${[title(s), f.name].filter(Boolean).join(', ')}: 수도를 정하지 않았습니다`, scenario: s.id, seat }) })
  const known = /이어지지 않은 곳|: 수도는 가진 지역/
  const plain = text => sketch.nodes.reduce((t, n) => t.replaceAll(`"${n.id}"`, `"${n.name}"`), text)
  // 검사는 시나리오를 id로 적으므로 이름으로 바꾸고 어느 세력의 문제인지 찾는다.
  const tell = text => {
    const s = wars.find(s => text.startsWith(`시나리오 ${s.id} `) || text.startsWith(`시나리오 ${s.id}:`))
    if (!s) return { text: plain(text) }
    const rest = text.slice(`시나리오 ${s.id}`.length).trimStart(), seat = s.factions.findIndex(f => rest.startsWith(`${f.name}:`)), at = title(s) || (seat < 0 && rest.startsWith(':') ? '시나리오' : '')
    return { text: plain(at && !rest.startsWith(':') ? `${at}, ${rest}` : at + rest), scenario: s.id, ...seat < 0 ? {} : { seat } }
  }
  return [...list, ...checkMap(map, rules).errors.filter(e => !known.test(e)).map(tell)]
}

/** 시나리오의 시작 상황을 지도에 그릴 모양으로 바꾼다. */
export function territory(sketch, s) {
  const nodes = sketch.nodes.map(() => ({ troops: null, quiet: true, role: '' }))
  s?.factions.forEach((f, k) => {
    for (const [id, troops] of Object.entries(f.holds)) { const i = sketch.index.get(id); if (i !== undefined) nodes[i] = { seat: k, color: f.color ?? COLORS[k], troops, quiet: troops === 1, capital: f.capital === id, standby: f.standby === id, wings: f.wings?.includes(id) ? 1 : 0, role: '' } }
  })
  const bridges = sketch.bridges.map(({ ends }) => ({ up: !(s?.bridgesDown ?? []).some(e => joins(e, ...ends.map(i => sketch.nodes[i].id))), fixing: false }))
  return { nodes, bridges, path: null }
}
