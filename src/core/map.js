// 맵 규약(hop-map/1) 검증과 컴파일. 규약 설명은 docs/MAP_FORMAT.md.

const isNum = x => typeof x === 'number' && Number.isFinite(x)

/** 맵이 규약과 규칙표에 맞는지 검사한다. errors가 비어야 게임에 쓸 수 있다. */
export function checkMap(map, rules) {
  const errors = [], warnings = []
  if (map?.format !== 'hop-map/1') return { errors: ['format은 "hop-map/1"이어야 한다'], warnings }
  for (const key of ['zones', 'regions', 'links']) if (!Array.isArray(map[key])) errors.push(`${key} 배열이 없다`)
  if (!map.id) errors.push('id가 없다')
  if (!Number.isInteger(map.rev)) errors.push('rev는 정수여야 한다')
  if (errors.length) return { errors, warnings }

  const zones = new Set(map.zones.map(z => z.id)), ids = new Set(), names = new Set()
  if (zones.size !== map.zones.length) errors.push('zone id가 중복된다')
  for (const r of map.regions) {
    const at = `지역 ${r.id ?? '(id 없음)'}`
    if (!r.id || ids.has(r.id)) errors.push(`${at}: id가 없거나 중복된다`)
    if (names.has(r.name)) warnings.push(`${at}: 이름 "${r.name}"이 중복된다`)
    ids.add(r.id)
    names.add(r.name)
    if (!zones.has(r.zone)) errors.push(`${at}: 없는 zone "${r.zone}"`)
    if (!Object.hasOwn(rules.terrain, r.terrain)) errors.push(`${at}: 규칙에 없는 terrain "${r.terrain}"`)
    if (!isNum(r.recruit) || r.recruit < 0) errors.push(`${at}: recruit는 0 이상의 수여야 한다`)
    if (!Array.isArray(r.at) || r.at.length !== 2 || !r.at.every(isNum)) errors.push(`${at}: at은 [x, y]여야 한다`)
    if (r.odds !== undefined && !(isNum(r.odds) && r.odds > 0)) errors.push(`${at}: odds는 0보다 커야 한다`)
    if (r.cost !== undefined && !Number.isInteger(r.cost)) errors.push(`${at}: cost는 정수여야 한다`)
  }
  const seen = new Set(), near = new Map([...ids].map(id => [id, []]))
  for (const [a, b, type = 'land'] of map.links) {
    const key = [a, b].sort().join('|')
    if (!ids.has(a) || !ids.has(b) || a === b) { errors.push(`연결 ${a}-${b}: 잘못된 지역`); continue }
    if (seen.has(key)) errors.push(`연결 ${a}-${b}: 중복 (한 번만 적는다)`)
    if (!Object.hasOwn(rules.link, type)) errors.push(`연결 ${a}-${b}: 규칙에 없는 종류 "${type}"`)
    seen.add(key)
    near.get(a).push(b)
    near.get(b).push(a)
  }
  if (!map.regions.length) errors.push('지역이 없다')
  if (errors.length) return { errors, warnings }

  const reached = new Set([map.regions[0].id])
  for (const id of reached) for (const n of near.get(id)) reached.add(n)
  const cut = [...ids].filter(id => !reached.has(id))
  if (cut.length) errors.push(`나머지와 이어지지 않은 지역: ${cut.join(', ')}`)
  const mean = map.regions.reduce((s, r) => s + r.recruit, 0) / map.regions.length
  if (Math.abs(mean - 1) > 0.05) warnings.push(`recruit 평균이 ${mean.toFixed(2)}이다 (규약은 1.0 ± 0.05)`)
  return { errors, warnings }
}

/** 엔진용 색인. 상태에는 배열 번호만 쓰고, 맵 파일에는 문자열 id만 쓴다. */
export function compileMap(map, rules) {
  const { errors } = checkMap(map, rules)
  if (errors.length) throw new Error(`맵 ${map?.id}: ${errors.join(' / ')}`)
  const index = new Map(map.regions.map((r, i) => [r.id, i]))
  const near = map.regions.map(() => new Map())
  for (const [a, b, type = 'land'] of map.links) {
    near[index.get(a)].set(index.get(b), type)
    near[index.get(b)].set(index.get(a), type)
  }
  const zones = map.zones.map(z => ({ ...z, regions: map.regions.flatMap((r, i) => r.zone === z.id ? [i] : []) }))
  return { id: map.id, rev: map.rev, regions: map.regions, index, near, zones }
}

/** from에서 각 지역까지의 칸 수. pass(i)가 거짓인 지역은 지나지 않는다. */
export function distances(map, from, pass = () => true) {
  const dist = Array(map.regions.length).fill(Infinity), queue = [from]
  dist[from] = 0
  for (const u of queue) for (const v of map.near[u].keys()) {
    if (dist[v] === Infinity && pass(v)) { dist[v] = dist[u] + 1; queue.push(v) }
  }
  return dist
}
