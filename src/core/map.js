// 맵 규약(hop-map/2) 검증과 컴파일. 규약 설명은 docs/MAP_FORMAT.md.
// 엔진 안에서는 지역과 바다를 한 줄로 세운 번호(node)를 쓰고, 파일에는 문자열 id만 쓴다.

const isNum = x => typeof x === 'number' && Number.isFinite(x)
const isGrade = x => Number.isInteger(x) && x >= 0 && x <= 5
const pair = (a, b) => [a, b].sort().join('|')
const NAVY = ['submarine', 'carrier']
/** 세력을 나타내는 색. 화면은 색마다 고유한 모양을 함께 쓴다. 시나리오가 정하지 않으면 이 순서대로 쓴다. */
export const COLORS = ['blue', 'red', 'yellow', 'green', 'purple', 'teal']

/** 기본 규칙 위에 맵이나 시나리오가 바꾼 값만 덮어쓴다. 없는 항목이나 다른 종류의 값은 거절한다. */
export function mergeRules(base, change = {}, where = 'rules') {
  const out = { ...base }
  for (const [key, value] of Object.entries(change)) {
    const at = `${where}.${key}`, old = base[key]
    if (!Object.hasOwn(base, key) || key === 'format' || key === 'id') throw new Error(`${at}: 바꿀 수 없는 규칙이다`)
    if (Array.isArray(old) !== Array.isArray(value) || typeof old !== typeof value || value === null) throw new Error(`${at}: 값의 종류가 다르다`)
    if (typeof value === 'number' && !(isNum(value) && value >= 0)) throw new Error(`${at}: 0 이상의 수여야 한다`)
    out[key] = typeof old === 'object' && !Array.isArray(old) ? mergeRules(old, value, at) : value
  }
  return out
}

/** 맵이 규약과 규칙에 맞는지 검사한다. errors가 비어야 게임에 쓸 수 있다. */
export function checkMap(map, rules) {
  const errors = [], warnings = []
  if (map?.format !== 'hop-map/2') return { errors: ['format은 "hop-map/2"여야 한다'], warnings }
  if (!map.id) errors.push('id가 없다')
  if (!Number.isInteger(map.rev)) errors.push('rev는 정수여야 한다')
  for (const key of ['regions', 'links']) if (!Array.isArray(map[key]) || !map[key].length) errors.push(`${key} 배열이 비었다`)
  for (const key of ['zones', 'seas', 'bridges', 'scenarios', 'ban']) if (map[key] !== undefined && !Array.isArray(map[key])) errors.push(`${key}는 배열이어야 한다`)
  if (errors.length) return { errors, warnings }

  const { regions, seas = [], links, bridges = [], scenarios = [] } = map
  const zones = new Set((map.zones ?? []).map(z => z.id)), land = new Set(regions.map(r => r.id)), sea = new Set(seas.map(s => s.id))
  const ids = new Set([...land, ...sea]), names = new Set()
  if (zones.size !== (map.zones ?? []).length) errors.push('zone id가 중복된다')
  if (ids.size !== regions.length + seas.length || ids.has(undefined)) errors.push('지역·바다의 id가 없거나 중복된다')
  for (const n of [...regions, ...seas]) {
    if (names.has(n.name)) warnings.push(`${n.id}: 이름 "${n.name}"이 중복된다`)
    names.add(n.name)
    if (!Array.isArray(n.at) || n.at.length !== 2 || !n.at.every(isNum)) errors.push(`${n.id}: at은 [x, y]여야 한다`)
  }
  for (const r of regions) {
    if (r.zone !== undefined && !zones.has(r.zone)) errors.push(`${r.id}: 없는 zone "${r.zone}"`)
    for (const key of ['grain', 'industry']) if (!isGrade(r[key])) errors.push(`${r.id}: ${key}는 0~5 등급이어야 한다`)
    if (r.highland !== undefined && typeof r.highland !== 'boolean') errors.push(`${r.id}: highland는 true나 false여야 한다`)
    if (r.garrison !== undefined && !(Number.isInteger(r.garrison) && r.garrison >= 0)) errors.push(`${r.id}: garrison은 0 이상의 정수여야 한다`)
  }
  for (const s of seas) if (!Array.isArray(s.allow) || !s.allow.every(x => NAVY.includes(x))) errors.push(`${s.id}: allow에는 ${NAVY.join(', ')}만 쓴다`)

  const kinds = new Map(), near = new Map([...ids].map(id => [id, []]))
  for (const [a, b, type] of links) {
    if (!ids.has(a) || !ids.has(b) || a === b) { errors.push(`연결 ${a}-${b}: 잘못된 지역`); continue }
    if (kinds.has(pair(a, b))) errors.push(`연결 ${a}-${b}: 중복 (한 번만 적는다)`)
    if ((sea.has(a) || sea.has(b)) && type !== undefined) errors.push(`연결 ${a}-${b}: 바다 연결에는 종류를 적지 않는다`)
    if (type !== undefined && !['land', 'river', 'pass'].includes(type)) errors.push(`연결 ${a}-${b}: 모르는 종류 "${type}"`)
    kinds.set(pair(a, b), type ?? 'land')
    near.get(a).push(b)
    near.get(b).push(a)
  }
  const spans = new Set()
  for (const b of bridges) {
    const key = pair(...(b.between ?? [])), at = `다리 ${b.name ?? key}`
    if (kinds.get(key) !== 'river') errors.push(`${at}: 강(river) 연결에만 놓을 수 있다`)
    if (spans.has(key)) errors.push(`${at}: 같은 곳에 다리가 둘이다`)
    spans.add(key)
  }
  checkBan(map.ban, 'map', rules, errors)
  try { rules = mergeRules(rules, map.rules, '맵 rules') } catch (e) { errors.push(e.message) }
  for (const s of scenarios) checkScenario(s, { land, sea, spans, rules, mapBan: map.ban ?? [], errors })
  if (new Set(scenarios.map(s => s.id)).size !== scenarios.length) errors.push('시나리오 id가 중복된다')
  if (errors.length) return { errors, warnings }

  const reached = new Set([regions[0].id])
  for (const id of reached) for (const n of near.get(id)) reached.add(n)
  const cut = [...ids].filter(id => !reached.has(id))
  if (cut.length) errors.push(`나머지와 이어지지 않은 곳: ${cut.join(', ')}`)
  for (const [key, label] of [['grain', '곡창'], ['industry', '산업']]) {
    const mean = regions.reduce((s, r) => s + r[key], 0) / regions.length
    if (mean < 1.5 || mean > 3) warnings.push(`${label} 등급 평균이 ${mean.toFixed(1)}이다 (권장 1.5~3)`)
  }
  return { errors, warnings }
}

function checkBan(ban = [], at, rules, errors) {
  for (const x of ban) if (x !== 'navy' && !Object.hasOwn(rules.tech, x)) errors.push(`${at}: ban에 모르는 항목 "${x}"`)
}

function checkScenario(s, { land, sea, spans, rules, mapBan, errors }) {
  const at = `시나리오 ${s.id ?? '(id 없음)'}`, taken = new Set()
  if (!s.id || !s.name) errors.push(`${at}: id와 name이 필요하다`)
  if (!Array.isArray(s.factions) || s.factions.length < 2) return errors.push(`${at}: 세력이 둘 이상이어야 한다`)
  for (const f of s.factions) {
    const who = `${at} ${f.name}`, tech = f.tech ?? [], ban = [...mapBan, ...(f.ban ?? [])], holds = f.holds ?? {}
    for (const [id, troops] of Object.entries(holds)) {
      if (!land.has(id) && !sea.has(id)) errors.push(`${who}: 없는 지역 "${id}"`)
      if (taken.has(id)) errors.push(`${who}: "${id}"를 다른 세력도 가졌다`)
      if (sea.has(id) && ban.includes('navy')) errors.push(`${who}: 해군이 없는데 바다 "${id}"를 가졌다`)
      if (!Number.isInteger(troops) || troops < 1) errors.push(`${who}: "${id}"의 병력은 1 이상의 정수여야 한다`)
      taken.add(id)
    }
    if (!land.has(f.capital) || !Object.hasOwn(holds, f.capital)) errors.push(`${who}: 수도는 가진 지역이어야 한다`)
    if (f.standby !== undefined && (!land.has(f.standby) || !Object.hasOwn(holds, f.standby) || f.standby === f.capital)) errors.push(`${who}: 임시 수도는 수도가 아닌, 가진 지역이어야 한다`)
    if (f.points !== undefined && !(isNum(f.points) && f.points >= 0)) errors.push(`${who}: points는 0 이상의 수여야 한다`)
    checkBan(f.ban, who, rules, errors)
    for (const t of tech) {
      if (!Object.hasOwn(rules.tech, t)) errors.push(`${who}: 모르는 기술 "${t}"`)
      else if (ban.includes(t)) errors.push(`${who}: 금지된 기술 "${t}"를 가졌다`)
      else for (const need of rules.tech[t].needs) if (!tech.includes(need)) errors.push(`${who}: "${t}"에는 "${need}"가 먼저 필요하다`)
    }
  }
  const colors = s.factions.flatMap(f => f.color ?? [])
  for (const c of colors) if (!COLORS.includes(c)) errors.push(`${at}: 색은 ${COLORS.join(', ')} 중 하나다 ("${c}")`)
  if (new Set(colors).size !== colors.length) errors.push(`${at}: 두 세력의 색이 같다`)
  if (colors.length && colors.length !== s.factions.length) errors.push(`${at}: 색은 모든 세력에 정하거나 모두 비운다`)
  for (const ends of s.bridgesDown ?? []) if (!Array.isArray(ends) || !spans.has(pair(...ends))) errors.push(`${at}: 없는 다리 "${ends}"`)
  try { mergeRules(rules, s.rules, `${at} rules`) } catch (e) { errors.push(e.message) }
}

export function compileMap(map, rules) {
  const { errors } = checkMap(map, rules)
  if (errors.length) throw new Error(`맵 ${map?.id}: ${errors.join(' / ')}`)
  const nodes = [...map.regions.map(r => ({ ...r, sea: false })), ...(map.seas ?? []).map(s => ({ ...s, sea: true }))]
  const index = new Map(nodes.map((n, i) => [n.id, i])), near = nodes.map(() => new Map())
  const bridges = (map.bridges ?? []).map(b => ({ name: b.name, ends: b.between.map(id => index.get(id)) }))
  for (const [a, b, type = 'land'] of map.links) {
    const i = index.get(a), j = index.get(b)
    const link = { type, bridge: bridges.findIndex(x => x.ends.includes(i) && x.ends.includes(j)) }
    near[i].set(j, link)
    near[j].set(i, link)
  }
  const land = map.regions.map((_, i) => i)
  const zones = (map.zones ?? []).map(z => ({ ...z, regions: land.filter(i => nodes[i].zone === z.id) })).filter(z => z.regions.length)
  const compiled = { id: map.id, rev: map.rev, nodes, land, index, near, zones, bridges, ban: map.ban ?? [], scenarios: map.scenarios ?? [] }
  compiled.dist = nodes.map((_, i) => distances(compiled, i))
  return compiled
}

/** from에서 각 곳까지의 칸 수. pass(i)가 거짓인 곳은 지나지 않는다. */
export function distances(map, from, pass = () => true) {
  const dist = Array(map.nodes.length).fill(Infinity), queue = [from]
  dist[from] = 0
  for (const u of queue) for (const v of map.near[u].keys()) {
    if (dist[v] === Infinity && pass(v)) { dist[v] = dist[u] + 1; queue.push(v) }
  }
  return dist
}
