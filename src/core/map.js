// 맵 규약(hop-map/2) 검증과 컴파일. 규약 설명은 docs/MAP_FORMAT.md.
// 엔진 안에서는 지역과 바다를 한 줄로 세운 번호(node)를 쓰고, 파일에는 문자열 id만 쓴다.

const isNum = x => typeof x === 'number' && Number.isFinite(x)
const isObj = x => x !== null && typeof x === 'object' && !Array.isArray(x)
const isText = x => typeof x === 'string' && x.trim() !== ''
const isEnds = x => Array.isArray(x) && x.slice(0, 2).filter(isText).length === 2
const isGrade = x => Number.isInteger(x) && x >= 0 && x <= 5
const pair = (a, b) => [a, b].sort().join('|')
/** 지역에 적은 등급이 먼저고, 없으면 지방의 등급을 따른다. */
const grade = (map, region, key) => region[key] ?? map.zones?.find(z => z.id === region.zone)?.[key]
const NAVY = ['submarine', 'carrier']
/** 세력색. 시나리오에 적혀 있지 않으면 이 순서대로 쓴다. */
export const COLORS = ['blue', 'red', 'yellow', 'green', 'purple', 'teal']

/** 적을 수 있는 항목. note는 어디에나 적을 수 있다. */
const KEYS = {
  map: ['format', 'id', 'rev', 'name', 'rules', 'zones', 'seas', 'regions', 'links', 'bridges', 'scenarios', 'ban', 'shape'],
  zones: ['id', 'name', 'grain', 'industry'],
  regions: ['id', 'name', 'zone', 'at', 'grain', 'industry', 'highland', 'garrison', 'hub'],
  seas: ['id', 'name', 'at', 'allow'],
  bridges: ['name', 'between'],
  scenarios: ['id', 'name', 'rules', 'bridgesDown', 'factions'],
  factions: ['name', 'color', 'capital', 'standby', 'tech', 'points', 'ban', 'holds', 'wings', 'fuel', 'limit']
}

/** 0 이상이라는 조건만으로는 모자란 규칙. 여기 없는 값은 0 이상이면 된다. 기본 규칙에 없는 항목은 보지 않는다. */
const LIMITS = [
  [x => Number.isInteger(x) && x >= 1, '1 이상의 정수로 적어야 합니다', ['victory.maxRounds', 'start.capitalTroops', 'march.reach', 'march.garrison', 'bridge.rebuildTurns', 'air.size']],
  [x => Number.isInteger(x), '0 이상의 정수로 적어야 합니다', ['start.neutralTroops', 'start.lateTroops', 'air.maxWings', 'air.refill']],
  [x => x >= 1, '1 이상으로 적어야 합니다', ['recruit.min']],
  [x => x > 0, '0보다 크게 적어야 합니다', ['air.industryPerWing', 'air.strike', 'combat.defense', 'combat.capital']],
  [x => x > 0 && x <= 1, '0보다 크고 1 이하로 적어야 합니다', ['victory.share', 'air.intercept']],
  [x => x <= 1, '0~1 사이의 수로 적어야 합니다', ['research.hub', 'research.hubMax', 'air.kill', 'air.killStep']]
]

/** 기술 단계에 적을 수 있는 항목. cost만 꼭 적는다. */
const FLAG = [x => x === 0 || x === 1, '0이나 1로 적어야 합니다']
const POSITIVE = [x => isNum(x) && x > 0, '0보다 큰 수로 적어야 합니다'], COUNT = [x => Number.isInteger(x) && x >= 0, '0 이상의 정수로 적어야 합니다']
const EFFECTS = {
  cost: [x => isNum(x) && x >= 0, '0 이상의 수로 적어야 합니다'], power: POSITIVE, highland: POSITIVE, sea: POSITIVE, strike: POSITIVE,
  reach: COUNT, wings: COUNT, range: COUNT, afterFall: COUNT, free: FLAG,
  flights: [x => Number.isInteger(x) && x >= 1, '1 이상의 정수로 적어야 합니다']
}
/** 비행 편대의 종류에 적을 수 있는 항목. name과 strike는 꼭 적는다. */
const KIND = { name: [isText, '이름을 적어야 합니다'], strike: POSITIVE, range: COUNT, spread: COUNT, hidden: FLAG }
/** 기술마다 엔진이 쓰는 효과. 다른 효과를 적으면 게임에서 아무 일도 하지 않는다. */
const USES = { signals: ['reach'], artillery: ['highland', 'power'], armor: ['power'], air: ['wings', 'flights', 'kinds', 'strike', 'range'], airdef: ['block'], network: ['afterFall', 'free'], carrier: ['sea'] }
export const MAX_LEVEL = 5

/** 단계에 적은 효과 하나가 왜 틀렸는지. kinds는 비행 편대의 종류다. */
function checkEffect(key, value, kinds, here) {
  const known = id => Object.hasOwn(kinds, id)
  if (key === 'kinds') {
    if (!Array.isArray(value) || !value.every(isText)) return [`${here} kinds: 편대 종류의 목록으로 적어야 합니다`]
    return [...value.filter(id => !known(id)).map(id => `${here} kinds: 모르는 편대 종류 "${id}"`), ...(new Set(value).size < value.length ? [`${here} kinds: 같은 종류를 두 번 적었습니다`] : [])]
  }
  if (key === 'block') {
    if (!isObj(value)) return [`${here} block: { "편대 종류": 비율 }로 적어야 합니다`]
    return Object.entries(value).flatMap(([id, part]) => !known(id) ? [`${here} block: 모르는 편대 종류 "${id}"`] : isNum(part) && part >= 0 && part <= 1 ? [] : [`${here} block.${id}: 0~1 사이의 수로 적어야 합니다`])
  }
  if (!Object.hasOwn(EFFECTS, key)) return [`${here}: 모르는 효과 "${key}"`]
  return EFFECTS[key][0](value) ? [] : [`${here} ${key}: ${EFFECTS[key][1]}`]
}

function checkLevels(levels, kinds, at) {
  if (!Array.isArray(levels) || levels.length < 1 || levels.length > MAX_LEVEL) return [`${at}: 단계를 1~${MAX_LEVEL}개 적어야 합니다`]
  return levels.flatMap((level, i) => {
    const here = `${at}의 ${i + 1}단계`
    if (!isObj(level)) return [`${here}: { }로 적어야 합니다`]
    const wrong = Object.entries(level).filter(([key]) => key !== 'note').flatMap(([key, value]) => checkEffect(key, value, kinds, here))
    return Object.hasOwn(level, 'cost') ? wrong : [`${here}: cost가 필요합니다`, ...wrong]
  })
}

/** 덮어쓴 규칙으로 게임이 끝까지 돌아가는지 본다. */
function checkRules(rules, at) {
  const { kinds = {} } = rules.air, value = path => path.split('.').reduce((o, key) => o[key], rules)
  const errors = LIMITS.flatMap(([ok, why, paths]) => paths.filter(path => value(path) !== undefined && !ok(value(path))).map(path => `${at}.${path}: ${why}`))
  if (!rules.recruit.zoneTiers.every(t => Array.isArray(t) && t.length === 2 && t.every(x => isNum(x) && x >= 0))) errors.push(`${at}.recruit.zoneTiers: [차지한 비율, 더 받는 비율]의 목록으로 적어야 합니다`)
  for (const [id, kind] of Object.entries(kinds)) for (const [key, [ok, why]] of Object.entries(KIND)) if ((Object.hasOwn(kind, key) || key === 'strike' || key === 'name') && !ok(kind[key])) errors.push(`${at}.air.kinds.${id}.${key}: ${why}`)
  for (const [id, { name, needs, levels }] of Object.entries(rules.tech)) {
    if (!isText(name)) errors.push(`${at}.tech.${id}: name이 필요합니다`)
    for (const need of needs) if (!Object.hasOwn(rules.tech, need)) errors.push(`${at}.tech.${id}.needs: 모르는 기술 "${need}"`)
    errors.push(...checkLevels(levels, kinds, `${at}.tech.${id}.levels`))
  }
  return errors
}

/** 맵이나 시나리오의 규칙을 덮어쓰고 검사한다. 틀렸으면 이유를 남기고 원래 규칙을 돌려준다. */
function applyRules(base, change, at, errors, warnings) {
  try {
    const rules = mergeRules(base, change, at), wrong = checkRules(rules, at)
    errors.push(...wrong)
    if (wrong.length) return base
    for (const id of Object.keys(change?.tech ?? {})) if (change.tech[id].levels) rules.tech[id].levels.forEach((level, i) => {
      for (const key of Object.keys(level)) if (key !== 'cost' && key !== 'note' && !USES[id]?.includes(key)) warnings.push(`${at}: ${rules.tech[id].name} ${i + 1}단계의 "${key}" 효과는 쓰이지 않습니다`)
    })
    return rules
  } catch (e) {
    errors.push(e.message)
    return base
  }
}

/** 기술 단계로 옮겨 간 예전 규칙 */
const MOVED = { 'combat.armor': 'armor', 'combat.artilleryOnHighland': 'artillery', 'combat.airMax': 'air', 'combat.carrier': 'carrier' }
function movedTo(at) {
  const [group, key, last] = at.replace(/^.*?rules\./, '').split('.'), tech = last === 'cost' && group === 'tech' ? key : MOVED[`${group}.${key}`]
  return tech ? `. tech.${tech}.levels에 단계마다 적어야 합니다` : ''
}

/** 없앤 규칙. 예전 맵에 남아 있으면 버린다. */
const RETIRED = ['ops', 'combat.airPerWing'], RETIRED_EFFECTS = ['ops', 'support']
const fitting = levels => levels.map(level => isObj(level) ? Object.fromEntries(Object.entries(level).filter(([key]) => !RETIRED_EFFECTS.includes(key))) : level)

/** 기본 규칙에 적혀 있지 않아도 맵이 더할 수 있는 값: 편대 종류의 거리, 범위, 스텔스 */
const spare = at => /rules\.air\.kinds\.[^.]+\.(range|spread|hidden)$/.test(at)

/** 기본 규칙 위에 맵이나 시나리오가 바꾼 값만 덮어쓴다. 없는 항목이나 종류가 다른 값은 거절한다. */
export function mergeRules(base, change = {}, where = 'rules') {
  if (!isObj(change)) throw new Error(`${where}: 값의 종류가 다릅니다`)
  const out = { ...base }
  for (const [key, value] of Object.entries(change)) {
    const at = `${where}.${key}`, old = base[key]
    if (RETIRED.includes(at.replace(/^.*?rules\./, ''))) continue
    if (!Object.hasOwn(base, key) && spare(at)) { out[key] = value; continue }
    if (!Object.hasOwn(base, key) && at.endsWith('rules.air.intercept')) continue
    if (!Object.hasOwn(base, key) || key === 'format' || key === 'id') throw new Error(`${at}: 바꿀 수 없는 규칙입니다${movedTo(at)}`)
    if (Array.isArray(old) !== Array.isArray(value) || typeof old !== typeof value || value === null) throw new Error(`${at}: 값의 종류가 다릅니다`)
    if (typeof value === 'number' && !(isNum(value) && value >= 0)) throw new Error(`${at}: 0 이상의 수가 필요합니다`)
    out[key] = key === 'levels' ? fitting(value) : typeof old === 'object' && !Array.isArray(old) ? mergeRules(old, value, at) : value
  }
  return out
}

/** 시나리오의 세력이 처음부터 가진 기술을 { 기술: 단계 }로 돌려준다. 이름만 적은 목록은 모두 1단계고, 0단계는 없는 것과 같다. */
export const startTech = ({ tech = {} }) => Object.fromEntries((Array.isArray(tech) ? tech.map(t => [t, 1]) : Object.entries(tech)).filter(([, level]) => level !== 0))

/**
 * 맵이 규약과 규칙에 맞는지 검사한다. errors가 비어 있어야 게임에 쓸 수 있다.
 * broken은 모양이 틀렸거나 없는 것을 가리켜 화면에 그릴 수도 없다는 뜻이다. broken이 아니면 오류가 있어도 편집기에서 열어 고칠 수 있다.
 */
export function checkMap(map, rules) {
  const errors = [], warnings = []
  let broken = false
  const lost = text => { errors.push(text); broken = true }
  if (map?.format !== 'hop-map/2') return { errors: ['format은 "hop-map/2"만 지원합니다'], warnings, broken: true }
  const named = (x, at) => { if (!isText(x.name)) errors.push(`${at}: name이 필요합니다`) }
  const spell = (x, kind, at) => { for (const key of Object.keys(x)) if (key !== 'note' && !KEYS[kind].includes(key)) warnings.push(`${at}: 모르는 항목 "${key}"`) }
  if (!isText(map.id)) errors.push('id가 없습니다')
  if (!Number.isInteger(map.rev)) errors.push('rev는 정수로 적어야 합니다')
  named(map, '맵')
  spell(map, 'map', '맵')
  for (const key of ['regions', 'links']) if (!Array.isArray(map[key]) || !map[key].length) errors.push(`${key} 배열이 비어 있습니다`)
  for (const key of ['zones', 'seas', 'bridges', 'scenarios', 'ban']) if (map[key] !== undefined && !Array.isArray(map[key])) errors.push(`${key}는 배열로 적어야 합니다`)
  // 모양이 틀린 것이 하나라도 있으면 나머지를 따질 수 없으므로 여기서 멈춘다.
  for (const key of ['zones', 'regions', 'seas', 'bridges', 'scenarios']) if (Array.isArray(map[key])) map[key].forEach((x, i) => {
    const at = `${key}의 ${i + 1}번째`
    if (!isObj(x)) return errors.push(`${at}: { }로 적어야 합니다`)
    if (key !== 'bridges' && !isText(x.id)) errors.push(`${at}: id가 필요합니다`)
    spell(x, key, x.id ?? x.name ?? at)
    if (key !== 'scenarios') named(x, x.id ?? at)
  })
  if (Array.isArray(map.links)) map.links.forEach((x, i) => { if (!isEnds(x)) errors.push(`links의 ${i + 1}번째: ["a", "b"]로 적어야 합니다`) })
  if (errors.length) return { errors, warnings, broken: true }

  const { regions, seas = [], links, bridges = [], scenarios = [] } = map
  const zones = new Set((map.zones ?? []).map(z => z.id)), land = new Set(regions.map(r => r.id)), sea = new Set(seas.map(s => s.id))
  const ids = new Set([...land, ...sea]), names = new Set()
  if (zones.size !== (map.zones ?? []).length) lost('zone id가 중복됩니다')
  for (const z of map.zones ?? []) for (const key of ['grain', 'industry']) if (z[key] !== undefined && !isGrade(z[key])) errors.push(`${z.id}: ${key}는 0~5 등급으로 적어야 합니다`)
  if (ids.size !== regions.length + seas.length) lost('지역이나 바다의 id가 중복됩니다')
  for (const n of [...regions, ...seas]) {
    const label = `${n.zone ?? ''} ${n.name}`
    if (names.has(label)) warnings.push(`${n.id}: 같은 지방에 이름이 "${n.name}"인 곳이 또 있습니다`)
    names.add(label)
    if (!Array.isArray(n.at) || n.at.length !== 2 || !n.at.every(isNum)) lost(`${n.id}: at은 [x, y]로 적어야 합니다`)
  }
  for (const r of regions) {
    if (r.zone !== undefined && !zones.has(r.zone)) lost(`${r.id}: 없는 zone "${r.zone}"`)
    for (const key of ['grain', 'industry']) if (!isGrade(grade(map, r, key))) errors.push(`${r.id}: ${key}는 0~5 등급으로 적어야 합니다`)
    if (r.highland !== undefined && typeof r.highland !== 'boolean') errors.push(`${r.id}: highland는 true나 false로 적어야 합니다`)
    if (r.garrison !== undefined && !(Number.isInteger(r.garrison) && r.garrison >= 0)) errors.push(`${r.id}: garrison은 0 이상의 정수로 적어야 합니다`)
  }
  for (const s of seas) if (!Array.isArray(s.allow) || !s.allow.every(x => NAVY.includes(x))) lost(`${s.id}: allow에는 ${NAVY.join(', ')}만 쓸 수 있습니다`)

  const kinds = new Map(), near = new Map([...ids].map(id => [id, []]))
  for (const [a, b, type] of links) {
    if (!ids.has(a) || !ids.has(b) || a === b) { lost(`연결 ${a}-${b}: 잘못된 지역`); continue }
    if (kinds.has(pair(a, b))) lost(`연결 ${a}-${b}: 중복입니다 (한 번만 적어야 합니다)`)
    if ((sea.has(a) || sea.has(b)) && type !== undefined) errors.push(`연결 ${a}-${b}: 바다 연결에는 종류를 적지 않습니다`)
    if (type !== undefined && !['land', 'river', 'pass'].includes(type)) errors.push(`연결 ${a}-${b}: 모르는 종류 "${type}"`)
    kinds.set(pair(a, b), type ?? 'land')
    near.get(a).push(b)
    near.get(b).push(a)
  }
  const spans = new Set()
  for (const b of bridges) {
    const at = `다리 ${b.name}`
    if (!isEnds(b.between)) { lost(`${at}: between은 ["a", "b"]로 적어야 합니다`); continue }
    const key = pair(...b.between)
    if (kinds.get(key) !== 'river') lost(`${at}: 강(river) 연결에만 놓을 수 있습니다`)
    if (spans.has(key)) lost(`${at}: 같은 곳에 다리가 둘입니다`)
    spans.add(key)
  }
  checkBan(map.ban, 'map', rules, errors)
  rules = applyRules(rules, map.rules, '맵 rules', errors, warnings)
  const water = new Map(seas.map(s => [s.id, Array.isArray(s.allow) ? s.allow : []]))
  for (const r of regions) if (r.hub !== undefined) {
    if (!Array.isArray(r.hub) || !r.hub.every(isText)) { lost(`${r.id}: hub는 ["기술"]처럼 기술의 목록으로 적어야 합니다`); continue }
    for (const t of new Set(r.hub)) if (!Object.hasOwn(rules.tech, t)) errors.push(`${r.id}: hub에 모르는 기술 "${t}"`)
    if (new Set(r.hub).size < r.hub.length) errors.push(`${r.id}: hub에 같은 기술을 두 번 적었습니다`)
  }
  const works = new Map(regions.map(r => [r.id, grade(map, r, 'industry')]))
  for (const s of scenarios) checkScenario(s, { land, water, works, spans, rules, mapBan: map.ban ?? [], errors, warnings, lost, spell })
  if (new Set(scenarios.map(s => s.id)).size !== scenarios.length) lost('시나리오 id가 중복됩니다')
  if (new Set(scenarios.map(s => s.name)).size !== scenarios.length) warnings.push('시나리오 이름이 겹쳐 고를 때 구별할 수 없습니다')
  if (errors.length) return { errors, warnings, broken }

  const reached = new Set([regions[0].id])
  for (const id of reached) for (const n of near.get(id)) reached.add(n)
  const cut = [...ids].filter(id => !reached.has(id))
  if (cut.length) errors.push(`나머지와 이어지지 않은 곳: ${cut.join(', ')}`)
  for (const [key, label] of [['grain', '곡창'], ['industry', '산업']]) {
    const mean = regions.reduce((s, r) => s + grade(map, r, key), 0) / regions.length
    if (mean < 1.5 || mean > 3) warnings.push(`${label} 등급 평균이 ${mean.toFixed(1)}입니다 (권장 1.5~3)`)
  }
  return { errors, warnings, broken }
}

function checkBan(ban = [], at, rules, errors) {
  for (const x of ban) if (x !== 'navy' && !Object.hasOwn(rules.tech, x)) errors.push(`${at}: ban에 모르는 항목 "${x}"`)
}

function checkScenario(s, { land, water, works, spans, rules, mapBan, errors, warnings, lost, spell }) {
  const at = `시나리오 ${s.id}`, taken = new Set(), { factions, bridgesDown = [] } = s
  if (!isText(s.name)) errors.push(`${at}: name이 필요합니다`)
  if (!Array.isArray(factions) || !factions.every(isObj)) return lost(`${at}: factions는 { }의 목록으로 적어야 합니다`)
  if (factions.length < 2 || factions.length > COLORS.length) return lost(`${at}: 세력은 2~${COLORS.length}개까지 둘 수 있습니다`)
  rules = applyRules(rules, s.rules, `${at} rules`, errors, warnings)
  factions.forEach((f, i) => {
    const who = `${at} ${isText(f.name) ? f.name : `${i + 1}번째 세력`}`, { holds = {} } = f
    if (!isText(f.name)) errors.push(`${who}: name이 필요합니다`)
    spell(f, 'factions', who)
    const badBan = f.ban !== undefined && !Array.isArray(f.ban), badTech = f.tech !== undefined && !isObj(f.tech) && !(Array.isArray(f.tech) && f.tech.every(isText))
    if (badBan) lost(`${who}: ban은 배열로 적어야 합니다`)
    if (badTech) lost(`${who}: tech는 { "기술": 단계 }나 기술의 목록으로 적어야 합니다`)
    if (!isObj(holds)) lost(`${who}: holds는 { "지역": 병력 }으로 적어야 합니다`)
    if (badBan || badTech || !isObj(holds)) return
    const ban = [...mapBan, ...(f.ban ?? [])], tech = startTech(f), owns = t => Object.hasOwn(tech, t)
    for (const [id, troops] of Object.entries(holds)) {
      const allow = water.get(id)
      if (!land.has(id) && !allow) lost(`${who}: 없는 지역 "${id}"`)
      if (taken.has(id)) lost(`${who}: "${id}"를 다른 세력도 가지고 있습니다`)
      if (allow && ban.includes('navy')) errors.push(`${who}: 해군이 없는데 바다 "${id}"를 가지고 있습니다`)
      else if (allow && !allow.includes('submarine') && !(allow.includes('carrier') && owns('carrier'))) errors.push(`${who}: 들어갈 수 없는 바다 "${id}"를 가지고 있습니다`)
      if (!Number.isInteger(troops) || troops < 1) errors.push(`${who}: "${id}"의 병력은 1 이상의 정수로 적어야 합니다`)
      taken.add(id)
    }
    // 수도를 아직 정하지 않은 것은 편집기에서 고칠 수 있다.
    if (!land.has(f.capital) || !Object.hasOwn(holds, f.capital)) (f.capital === undefined ? x => errors.push(x) : lost)(`${who}: 수도는 가진 지역 중에서 정해야 합니다`)
    if (f.standby !== undefined && (!land.has(f.standby) || !Object.hasOwn(holds, f.standby) || f.standby === f.capital)) lost(`${who}: 임시 수도는 가진 지역 중 수도가 아닌 곳으로 정해야 합니다`)
    if (f.points !== undefined && !(isNum(f.points) && f.points >= 0)) errors.push(`${who}: points는 0 이상의 수로 적어야 합니다`)
    if (f.fuel !== undefined && !(Number.isInteger(f.fuel) && f.fuel >= 0)) errors.push(`${who}: fuel은 0 이상의 정수로 적어야 합니다. 제한이 없으면 적지 않습니다`)
    checkBan(f.ban, who, rules, errors)
    if (f.limit !== undefined) checkLimit(f.limit, { who, tech, rules, errors, lost })
    if (f.wings !== undefined) checkWings(f.wings, { who, holds, tech, land, water, works, rules, errors, warnings, lost })
    for (const [t, level] of Object.entries(tech)) {
      if (!Object.hasOwn(rules.tech, t)) { lost(`${who}: 모르는 기술 "${t}"`); continue }
      const { needs, levels } = rules.tech[t]
      if (!Number.isInteger(level) || level < 1 || level > levels.length) errors.push(`${who}: "${t}"의 단계는 1~${levels.length} 중에서 적어야 합니다`)
      if (ban.includes(t)) errors.push(`${who}: 금지된 기술 "${t}"를 가지고 있습니다`)
      else for (const need of needs) if (!owns(need)) errors.push(`${who}: "${t}"보다 "${need}"가 먼저 필요합니다`)
    }
  })
  const colors = factions.flatMap(f => f.color === undefined ? [] : [f.color])
  for (const c of colors) if (!COLORS.includes(c)) lost(`${at}: 색은 ${COLORS.join(', ')} 중에서 골라야 합니다 ("${c}"는 없습니다)`)
  if (new Set(colors).size !== colors.length) errors.push(`${at}: 두 세력의 색이 같습니다`)
  if (colors.length && colors.length !== factions.length) errors.push(`${at}: 색은 모든 세력에 적거나 모두 비워야 합니다`)
  if (!Array.isArray(bridgesDown)) return lost(`${at}: bridgesDown은 배열로 적어야 합니다`)
  for (const ends of bridgesDown) if (!isEnds(ends) || !spans.has(pair(...ends))) lost(`${at}: 없는 다리 "${ends}"`)
}

/** 기술마다 이 세력이 연구할 수 있는 가장 높은 단계. 아예 못 하게 하려면 ban에 적는다. */
function checkLimit(limit, { who, tech, rules, errors, lost }) {
  if (!isObj(limit)) return lost(`${who}: limit은 { "기술": 단계 }로 적어야 합니다`)
  for (const [t, top] of Object.entries(limit)) {
    if (!Object.hasOwn(rules.tech, t)) { errors.push(`${who}: limit에 모르는 기술 "${t}"`); continue }
    const { length } = rules.tech[t].levels
    if (!Number.isInteger(top) || top < 1 || top > length) errors.push(`${who}: limit의 "${t}"는 1~${length} 중에서 적어야 합니다. 아예 막으려면 ban에 적습니다`)
    else if (tech[t] > top) errors.push(`${who}: "${t}": 시작 단계(${tech[t]})가 연구 한계(${top})보다 높습니다`)
  }
}

/** 처음부터 비행단이 있는 기지. 가진 지역이나 항모를 띄울 수 있는 바다에 하나씩만 둔다. */
function checkWings(wings, { who, holds, tech, land, water, works, rules, errors, warnings, lost }) {
  if (!Array.isArray(wings) || !wings.every(isText)) return lost(`${who}: wings는 ["지역"]처럼 id의 목록으로 적어야 합니다`)
  for (const id of new Set(wings)) {
    const allow = water.get(id)
    if (!land.has(id) && !allow) lost(`${who}: wings에 없는 지역 "${id}"`)
    else if (!Object.hasOwn(holds, id)) errors.push(`${who}: 비행단을 둔 "${id}"를 가지고 있지 않습니다`)
    else if (allow && !(allow.includes('carrier') && Object.hasOwn(tech, 'carrier'))) errors.push(`${who}: 항모를 띄울 수 없는 바다 "${id}"에 비행단을 두었습니다`)
    if (wings.indexOf(id) !== wings.lastIndexOf(id)) errors.push(`${who}: "${id}"에 비행단을 두 번 적었습니다`)
  }
  if (!wings.length) return
  // 넘치게 두어도 이미 지은 비행단은 그대로 있다. 그 수 아래로 내려갈 때까지 새로 짓지 못할 뿐이다.
  const spill = why => warnings.push(`${who}: 비행단이 ${wings.length}개인데 ${why}. 게임에서 새로 짓지 못합니다`)
  const limit = rules.tech.air?.levels[tech.air - 1]?.wings ?? 0
  if (!Object.hasOwn(tech, 'air')) errors.push(`${who}: 비행단을 두려면 "air" 기술이 필요합니다`)
  else if (limit && wings.length > limit) spill(`공군 ${tech.air}단계에서는 ${limit}개까지입니다`)
  const { industryPerWing, maxWings } = rules.air, industry = Object.keys(holds).reduce((sum, id) => sum + (works.get(id) ?? 0), 0), most = 1 + Math.floor(industry / industryPerWing)
  if (wings.length > most) spill(`산업으로는 ${most}개까지입니다`)
  if (maxWings && wings.length > maxWings) spill(`air.maxWings는 ${maxWings}입니다`)
}

export function compileMap(map, rules) {
  const { errors } = checkMap(map, rules)
  if (errors.length) throw new Error(`맵 ${map?.id}: ${errors.join(' / ')}`)
  const compiled = sketchMap(map)
  compiled.dist = compiled.nodes.map((_, i) => distances(compiled, i))
  return compiled
}

/** 검사하지 않고 엮기만 한다. 아직 덜 만든 맵을 편집기에서 그릴 때 쓴다. */
export function sketchMap(map) {
  const nodes = [...map.regions.map(r => ({ ...r, grain: grade(map, r, 'grain'), industry: grade(map, r, 'industry'), sea: false })), ...(map.seas ?? []).map(s => ({ ...s, sea: true }))]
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
  return { id: map.id, rev: map.rev, nodes, land, index, near, zones, bridges, ban: map.ban ?? [], scenarios: map.scenarios ?? [] }
}

/** 고른 시나리오. 고르지 않았거나 맵에 없는 id면 권장 시나리오(첫 번째)를, 시나리오가 없는 맵이면 null을 돌려준다. */
export const pickScenario = (map, id) => map.scenarios?.find(s => s.id === id) ?? map.scenarios?.[0] ?? null

/** from에서 다른 곳까지 몇 칸인지. pass(i)가 거짓인 곳은 지나가지 않는다. */
export function distances(map, from, pass = () => true) {
  const dist = Array(map.nodes.length).fill(Infinity), queue = [from]
  dist[from] = 0
  for (const u of queue) for (const v of map.near[u].keys()) {
    if (dist[v] === Infinity && pass(v)) { dist[v] = dist[u] + 1; queue.push(v) }
  }
  return dist
}
