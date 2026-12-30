// 게임 규칙 엔진. 화면이나 통신과 따로 돌아가고 운이 없다. 같은 상태에 같은 명령을 내리면 결과도 늘 같다.
//   ctx   = createContext({ map, rules, options })   바뀌지 않는 것
//   state = JSON으로 저장 가능한 값                   바뀌는 것
//   apply(ctx, state, seat, cmd) → { state, events } 또는 { error }
import { compileMap, distances, mergeRules, startTech } from './map.js'

export const NEUTRAL = -1
/** 저장한 판의 형식. 다르면 이어하지 않는다. */
export const FORMAT = 'hop-state/5'
const sum = list => list.reduce((a, b) => a + b, 0)

/**
 * 시작 전에 플레이어가 고르는 설정. scenario에는 true(첫 번째 권장 시나리오), false, 시나리오 id를 쓴다.
 * first에는 먼저 움직이는 자리 번호를 쓴다. 나머지는 그다음 번호부터 차례로 움직인다.
 * sandbox에는 샌드박스로 하는 자리 번호를 쓴다. 그 자리에는 충원, 움직임, 연구, 비행단 수, 통제, 금지의 제한이 없다.
 */
export const defaultOptions = { tech: true, air: true, scenario: false, first: 0, sandbox: null }

export function createContext({ map, rules, options }) {
  const compiled = compileMap(map, rules), opt = { ...defaultOptions, ...options }
  const scenario = opt.scenario === false ? null
    : compiled.scenarios.find(s => opt.scenario === true || s.id === opt.scenario)
  if (scenario === undefined) throw new Error('맵에 없는 시나리오입니다')
  return {
    map: compiled, scenario, options: { tech: opt.tech, air: opt.air, scenario: scenario?.id ?? false, first: opt.first, sandbox: opt.sandbox },
    rules: mergeRules(mergeRules(rules, map.rules), scenario?.rules)
  }
}

export function createGame(ctx, { seats } = {}) {
  const { map, rules, scenario, options } = ctx
  const count = scenario ? scenario.factions.length : seats
  if (!Number.isInteger(count) || count < 2 || count > map.land.length || (scenario && seats !== undefined && seats !== count)) throw new Error('세력 수가 맞지 않습니다')
  if (!Number.isInteger(options.first) || options.first < 0 || options.first >= count) throw new Error('먼저 움직일 세력이 없습니다')
  const at = id => map.index.get(id)
  const state = {
    format: FORMAT, map: `${map.id}@${map.rev}`, rules: rules.id, options,
    phase: 'pick', round: 1, turn: options.first, winner: null, reason: null,
    owner: map.nodes.map(() => NEUTRAL),
    troops: map.nodes.map(n => n.sea ? 0 : n.garrison ?? rules.start.neutralTroops),
    tired: map.nodes.map(() => 0),     // 이번 턴에 이미 움직인 병력
    loose: map.nodes.map(() => false), // 수도를 잃어 통제가 끊긴 잔류 세력
    cleared: map.nodes.map(() => false), // 지금 차례인 세력의 공군이 이번 턴에 비운 곳
    bridges: map.bridges.map(() => ({ up: true, by: null, left: 0 })),
    seats: Array.from({ length: count }, (_, i) => ({
      name: scenario?.factions[i].name ?? `세력 ${i + 1}`, alive: true, capital: null, standby: null,
      pool: 0, carry: 0, points: 0, tech: {}, ban: options.sandbox === i ? [] : [...map.ban],
      // 비행단마다 { at, all, ready, alert }. 가진 비행기, 이번 턴에 더 뜰 비행기, 지금 차례에 더 요격할 비행기의 수다.
      wings: [],
      unbuilt: 0,  // 아직 짓지 않은 비행단
      flown: 0,    // 이번 턴에 띄운 편대
      fuel: null,  // 한 턴에 띄울 수 있는 편대. null이면 제한이 없다
      limit: {}    // 기술마다 연구할 수 있는 가장 높은 단계. 없으면 끝까지다
    }))
  }
  if (!scenario) return state
  scenario.factions.forEach((f, seat) => {
    Object.assign(state.seats[seat], {
      fuel: options.sandbox === seat ? null : f.fuel ?? null, limit: options.sandbox === seat ? {} : { ...f.limit },
      capital: at(f.capital), standby: f.standby ? at(f.standby) : null, points: f.points ?? 0,
      tech: options.tech ? startTech(f) : {}, ban: options.sandbox === seat ? [] : [...map.ban, ...(f.ban ?? [])]
    })
    for (const [id, troops] of Object.entries(f.holds)) { state.owner[at(id)] = seat; state.troops[at(id)] = troops }
    if (options.air && (options.sandbox === seat || can(state, seat, 'air'))) state.seats[seat].wings = (f.wings ?? []).map(id => fullWing(ctx, state, seat, at(id)))
  })
  for (const ends of scenario.bridgesDown ?? []) state.bridges[map.near[at(ends[0])].get(at(ends[1])).bridge].up = false
  beginTurn(ctx, state, [])
  return state
}

/** 샌드박스로 하는 자리인지 */
export const isFree = (state, seat) => state.options.sandbox === seat

// ── 기술과 자격 ─────────────────────────────────────────

/** 연구한 단계. 없으면 0이다. */
export const level = (state, seat, tech) => state.options.tech ? state.seats[seat].tech[tech] ?? 0 : 0

/** 1단계 이상 연구했는지 */
export const has = (state, seat, tech) => level(state, seat, tech) > 0

/** 공군의 단계. 기술을 끈 게임에서는 마지막 단계로 보고, 샌드박스에서는 연구하지 않아도 1단계로 본다. */
function airLevel(ctx, state, seat) {
  if (!state.options.air) return 0
  if (!state.options.tech) return can(state, seat, 'air') ? ctx.rules.tech.air.levels.length : 0
  return Math.max(level(state, seat, 'air'), isFree(state, seat) ? 1 : 0)
}

/** 지금 단계의 효과 값. 그 단계에 적혀 있지 않으면 none이다. 기술을 끈 게임에서 공군은 마지막 단계로 보고 나머지는 효과가 없다. */
export function effect(ctx, state, seat, tech, item, none) {
  return ctx.rules.tech[tech].levels[(tech === 'air' ? airLevel(ctx, state, seat) : level(state, seat, tech)) - 1]?.[item] ?? none
}

/** 해도 되는지. 기술을 끈 게임에서는 맵 제작자가 금지한 것만 막힌다. */
export function can(state, seat, tech) {
  const s = state.seats[seat]
  return !s.ban.includes(tech) && (!state.options.tech || has(state, seat, tech))
}

/** 점수나 순서와 상관없이 이 판에서 아예 연구할 수 없는 까닭 */
function closedError(ctx, state, seat, tech) {
  if (!Object.hasOwn(ctx.rules.tech, tech)) return '없는 기술입니다'
  if (!state.options.tech) return '기술을 끄고 시작한 게임입니다'
  if (!state.options.air && ['air', 'carrier', 'airdef'].includes(tech)) return '공군을 끄고 시작한 게임입니다'
  if (state.seats[seat].ban.includes(tech)) return '이 세력은 연구할 수 없는 기술입니다'
  return null
}

/** 다음 단계를 연구하는 데 드는 점수. 통제하는 연구 거점마다 싸진다. 마지막 단계면 null이다. */
export function techCost(ctx, state, seat, tech, held = commanded(ctx, state, seat)) {
  const { rules: { research, tech: tree }, map: { nodes } } = ctx, next = tree[tech].levels[level(state, seat, tech)]
  if (!next) return null
  const hubs = [...held].filter(i => nodes[i].hub?.includes(tech)).length
  return Math.ceil(next.cost * (1 - Math.min(research.hubMax, hubs * research.hub)) - 1e-9)
}

/** 다음 단계를 연구할 수 없는 까닭. 먼저 필요한 기술과 고지는 1단계에서만 본다. */
export function researchError(ctx, state, seat, tech) {
  const closed = closedError(ctx, state, seat, tech)
  if (closed) return closed
  const { needs, holdHighland = 0, levels } = ctx.rules.tech[tech], now = level(state, seat, tech)
  if (now >= levels.length) return '끝까지 연구한 기술입니다'
  if (isFree(state, seat)) return null
  const limit = state.seats[seat].limit[tech] ?? levels.length
  if (now >= limit) return `이 세력은 ${limit}단계까지만 연구할 수 있습니다`
  if (!now) {
    const need = needs.find(n => !has(state, seat, n))
    if (need) return `${ctx.rules.tech[need].name} 기술을 먼저 연구해야 합니다`
    if (holdHighland && highlandsHeld(ctx, state, seat) < holdHighland) return `고지를 ${holdHighland}곳 이상 확보해야 합니다`
  }
  if (state.seats[seat].points < techCost(ctx, state, seat, tech)) return '연구 점수가 모자랍니다'
  return null
}

const highlandsHeld = (ctx, state, seat) => [...commanded(ctx, state, seat)].filter(i => ctx.map.nodes[i].highland).length

// ── 조회 ────────────────────────────────────────────────

/** 수도를 잃거나 길이 끊겨도 모두 통제하는지 */
const isUnbound = (ctx, state, seat) => isFree(state, seat) || !!effect(ctx, state, seat, 'network', 'free', 0)

export const holdings = (state, seat) => state.owner.flatMap((o, i) => o === seat ? [i] : [])

/**
 * 중앙의 통제를 받는 곳. 수도나 준비한 임시 수도에서 내 땅과 내 바다로 이어져 있고 잔류 세력이 아니어야 한다.
 * 그래서 수도가 포위되어도 임시 수도를 준비했으면 나머지 땅은 계속 싸운다.
 * 통제 밖의 병력은 제자리 방어만 하고, 충원·연구·영토 계산에서 빠진다.
 * 지휘 통신망을 free가 있는 단계까지 연구하면 떨어져 있어도 모두 통제한다.
 */
export function commanded(ctx, state, seat) {
  const mine = holdings(state, seat), { capital, standby } = state.seats[seat]
  if (isUnbound(ctx, state, seat)) return new Set(mine)
  if (capital === null) return new Set()
  const reach = [capital, standby].filter(i => i !== null).map(from => distances(ctx.map, from, i => state.owner[i] === seat && !state.loose[i]))
  return new Set(mine.filter(i => reach.some(dist => dist[i] < Infinity)))
}

const landOf = (ctx, set) => [...set].filter(i => !ctx.map.nodes[i].sea)

export function income(ctx, state, seat) {
  const { map, rules: { recruit, research } } = ctx, held = commanded(ctx, state, seat), land = landOf(ctx, held)
  const yields = i => recruit.perRegion + map.nodes[i].grain * recruit.perGrain
  let troops = sum(land.map(yields))
  for (const { regions } of map.zones) {
    const share = regions.filter(i => held.has(i)).length / regions.length
    troops += sum(regions.map(yields)) * Math.max(0, ...recruit.zoneTiers.filter(([need]) => share >= need).map(([, gain]) => gain))
  }
  return {
    troops: Math.max(recruit.min, troops),
    points: state.options.tech ? Math.max(research.min, sum(land.map(i => map.nodes[i].industry)) * research.perIndustry) : 0
  }
}

/** 내 땅과 내 바다로 옮길 수 있는 칸 수. 상륙할 때 지나는 바다도 여기까지다. */
export const moveReach = (ctx, state, seat) => ctx.rules.march.reach + effect(ctx, state, seat, 'signals', 'reach', 0)

/** 둘 수 있는 비행단 수. 산업에 따라 늘고, 공군 단계와 맵이 정한 상한(0이면 없음)에서 멈춘다. */
export function wingCap(ctx, state, seat) {
  const { air } = ctx.rules
  if (!state.options.air) return 0
  if (isFree(state, seat)) return Infinity
  if (!can(state, seat, 'air')) return 0
  const industry = sum(landOf(ctx, commanded(ctx, state, seat)).map(i => ctx.map.nodes[i].industry))
  const limits = [effect(ctx, state, seat, 'air', 'wings', 0), air.maxWings].filter(n => n > 0)
  return Math.min(...limits, 1 + Math.floor(industry / air.industryPerWing))
}

/** 그곳의 비행단. 없으면 null이다. */
export const wingAt = (state, seat, i) => state.seats[seat]?.wings.find(w => w.at === i) ?? null

/** 비행단 하나의 정원. 편대 수다. */
export const flightCap = (ctx, state, seat) => effect(ctx, state, seat, 'air', 'flights', airLevel(ctx, state, seat) ? 1 : 0)

/** 비행단 하나가 가질 수 있는 비행기 수 */
const planeCap = (ctx, state, seat) => flightCap(ctx, state, seat) * ctx.rules.air.size

/** 정원을 채운 비행단 */
const fullWing = (ctx, state, seat, at) => { const all = planeCap(ctx, state, seat); return { at, all, ready: all, alert: all } }

/** 지금 띄울 수 있는 편대의 종류 */
export const kindsOf = (ctx, state, seat) => effect(ctx, state, seat, 'air', 'kinds', airLevel(ctx, state, seat) ? Object.keys(ctx.rules.air.kinds).slice(0, 1) : []).filter(k => Object.hasOwn(ctx.rules.air.kinds, k))

/** 이 종류의 편대가 닿는 칸 수 */
export const strikeRange = (ctx, kind) => ctx.rules.air.range + (ctx.rules.air.kinds[kind].range ?? 0)

/** 이번 턴에 더 띄울 수 있는 편대 수. 비행기가 모자란 편대도 하나로 센다. */
export function sorties(ctx, state, seat) {
  const { wings, fuel, flown } = state.seats[seat], flights = sum(wings.map(w => Math.ceil(w.ready / ctx.rules.air.size)))
  return fuel === null ? flights : Math.min(flights, Math.max(0, fuel - flown))
}

/** 비행단을 둘 수 있는 곳: 통제하는 지역, 또는 항모를 띄울 수 있는 내 바다. 이미 비행단이 있는지는 보지 않는다. */
export function canBase(ctx, state, seat, i, held = commanded(ctx, state, seat)) {
  const n = ctx.map.nodes[i]
  return held.has(i) && (!n.sea || (n.allow.includes('carrier') && (isFree(state, seat) || can(state, seat, 'carrier'))))
}

/** 이번 턴에 움직인 병력을 뺀, 지금 출발할 수 있는 최대 병력 */
export function movable({ rules }, state, i) {
  return Math.max(0, state.troops[i] - Math.max(rules.march.garrison, state.tired[i]))
}

/** 샌드박스에서 한곳에 둘 수 있는 병력 */
export const MAX_FILL = 999

/** 샌드박스에서 비행단을 놓거나 뺄 수 있는 곳: 내 지역과, 맵이 항모를 허용한 내 바다 */
export function canWing(ctx, state, seat, i) {
  const n = Number.isInteger(i) && ctx.map.nodes[i]
  return isFree(state, seat) && state.options.air && !!n && state.owner[i] === seat && (!n.sea || n.allow.includes('carrier'))
}

/** 샌드박스에서 병력을 바꿀 수 있는 곳: 모든 지역과 함대가 있는 바다 */
export function canFill(ctx, state, seat, i) {
  return isFree(state, seat) && Number.isInteger(i) && !!ctx.map.nodes[i] && (!ctx.map.nodes[i].sea || state.owner[i] !== NEUTRAL)
}

/** 샌드박스에서 내 것으로 바꿀 수 있는 곳. 바다는 맵이 함대를 허용해야 한다. */
export function canTake(ctx, state, seat, i) {
  const n = Number.isInteger(i) && ctx.map.nodes[i]
  return isFree(state, seat) && !!n && state.owner[i] !== seat && (!n.sea || (n.allow.length > 0 && !state.seats[seat].ban.includes('navy')))
}

// ── 진격과 전투 ─────────────────────────────────────────

/** a에서 b로 들어갈 수 있는지. 지형은 들어갈 수 있는지만 정하고 병력을 더 쓰게 하지 않는다. */
export function entryError(ctx, state, seat, a, b) {
  const link = ctx.map.near[a].get(b), n = ctx.map.nodes[b]
  if (!link) return '이어지지 않은 곳입니다'
  if (state.owner[b] === seat) return null
  if (n.sea) {
    if (state.seats[seat].ban.includes('navy')) return '해군을 가질 수 없는 세력입니다'
    if (!n.allow.includes('submarine') && !(n.allow.includes('carrier') && can(state, seat, 'carrier'))) return '이 바다에 띄울 함대가 없습니다'
  }
  if ((n.highland || link.type === 'pass') && !canTakeHighland(state, seat)) return `통신이나 화력 기술이 있어야 ${n.highland ? '고지를 점령할' : '고개를 넘을'} 수 있습니다`
  return null
}

function canTakeHighland(state, seat) {
  if (!state.options.tech) return !(state.seats[seat].ban.includes('signals') && state.seats[seat].ban.includes('artillery'))
  return has(state, seat, 'signals') || has(state, seat, 'artillery')
}

// ── 폭격과 공중전 ───────────────────────────────────────

/** to를 지키러 맞서 뜰 비행단. 스텔스처럼 숨는 편대는 숨는 편대를 띄울 수 있는 세력만 요격한다. */
function interceptor(ctx, state, seat, kind, to, held) {
  const def = state.owner[to], { air } = ctx.rules, { dist } = ctx.map
  if (def === NEUTRAL || state.seats[def].fuel === 0 || !held[def].has(to)) return null
  if (air.kinds[kind].hidden && !kindsOf(ctx, state, def).some(k => air.kinds[k].hidden)) return null
  return state.seats[def].wings.filter(w => w.alert > 0 && held[def].has(w.at) && dist[w.at][to] <= air.range).sort((a, b) => dist[a.at][to] - dist[b.at][to])[0] ?? null
}

/**
 * 공중전에서 살아남는 비행기 [왼쪽, 오른쪽]. 한쪽은 [비행기 수, 한 대의 점수]다.
 * 점수의 합이 작은 쪽은 모두 격추되고, 같으면 둘 다 격추된다. 큰 쪽은 남은 점수만큼 살아남고, 한 대에 못 미치는 나머지는 survive 이상이어야 한 대로 친다.
 */
export function clash([n, a], [m, b], survive) {
  const lead = n * a - m * b, tiny = 1e-9
  if (Math.abs(lead) < tiny) return [0, 0]
  const left = Math.abs(lead) / (lead > 0 ? a : b), whole = Math.floor(left + tiny), rest = left - whole
  const alive = whole + (rest > tiny && rest >= survive - tiny ? 1 : 0)
  return lead > 0 ? [alive, 0] : [0, alive]
}

/** 요격당했을 때 양쪽이 잃는 비행기 */
function dogfight(ctx, state, seat, n, def, wing) {
  const { size, survive } = ctx.rules.air, m = Math.min(size, wing.alert), score = who => effect(ctx, state, who, 'air', 'score', 1)
  const [mine, theirs] = clash([n, score(seat)], [m, score(def)], survive)
  return { seat: def, at: wing.at, lost: n - mine, killed: m - theirs }
}

/** 비행기 planes기의 kind 편대가 at에 주는 피해. 방공망은 통제하는 지역과 함대만 지킨다. */
function blow(ctx, state, kind, at, planes, held) {
  const { air } = ctx.rules, def = state.owner[at], block = def !== NEUTRAL && held[def].has(at) ? effect(ctx, state, def, 'airdef', 'block', {})[kind] ?? 0 : 0
  return Math.max(1, Math.round(air.strike * air.kinds[kind].strike * (1 - block) * planes / air.size + 1e-9))
}

/**
 * 폭격의 결과. from 비행단의 kind 편대가 to를 쳤을 때 { hits: [{ at, def, lost, left }], duel }을 돌려준다.
 * lost와 left는 지상 병력이다. duel은 공중전이 있을 때 { seat, at, lost, killed }이고 비행기 수다. 실행도 이 결과를 그대로 쓴다.
 */
export function strikePlan(ctx, state, seat, kind, from, to, held = commandMap(ctx, state)) {
  const wing = wingAt(state, seat, from), { air } = ctx.rules, { nodes, dist } = ctx.map, { fuel, flown } = state.seats[seat]
  if (!kindsOf(ctx, state, seat).includes(kind)) return { error: '아직 띄울 수 없는 편대입니다' }
  if (!wing) return { error: '비행단이 없는 곳입니다' }
  if (!Number.isInteger(to) || !nodes[to]) return { error: '맵에 없는 지역입니다' }
  if (state.owner[to] === seat) return { error: '내 지역은 폭격할 수 없습니다' }
  const { name, spread = 0 } = air.kinds[kind], range = strikeRange(ctx, kind)
  if (dist[from][to] > range) return { error: `${name} 편대는 ${range}칸 안만 칠 수 있습니다` }
  if (!state.troops[to]) return { error: '칠 병력이 없습니다' }
  if (fuel === 0) return { error: '항공유가 없어 편대를 띄울 수 없습니다' }
  if (fuel !== null && flown >= fuel) return { error: '이번 턴에 쓸 항공유를 다 썼습니다' }
  if (!held[seat].has(from)) return { error: '수도와 끊긴 비행단은 뜨지 못합니다' }
  if (!wing.ready) return { error: wing.all ? '이번 턴에 이미 모두 뜬 비행단입니다' : '아직 비행기가 없는 비행단입니다' }
  const guard = interceptor(ctx, state, seat, kind, to, held), n = Math.min(air.size, wing.ready), duel = guard && dogfight(ctx, state, seat, n, state.owner[to], guard)
  const left = n - (duel?.lost ?? 0), area = !left ? [] : !spread ? [to] : [to, ...nodes.flatMap((x, i) => i !== to && !x.sea && dist[to][i] <= spread && state.owner[i] !== seat && state.troops[i] ? [i] : [])]
  const hits = area.map(at => {
    const troops = state.troops[at], lost = Math.min(troops, blow(ctx, state, kind, at, left, held))
    return { at, def: state.owner[at], lost, left: troops - lost }
  })
  return { hits, duel }
}

/** 지금 kind 편대로 to를 칠 수 있는 비행단. 가까운 것부터다. */
export function strikers(ctx, state, seat, kind, to, held = commandMap(ctx, state)) {
  return state.seats[seat].wings.filter(w => !strikePlan(ctx, state, seat, kind, w.at, to, held).error).map(w => w.at).sort((a, b) => ctx.map.dist[a][to] - ctx.map.dist[b][to])
}

/**
 * to를 칠 가장 알맞은 편대 { kind, from }. 비울 수 있으면 그 가운데 힘이 가장 덜 남는 것, 없으면 병력을 가장 많이 줄이는 것이다.
 * 같으면 앞에 적은 종류와 가까운 비행단을 고른다. 칠 수 없으면 null이다.
 */
export function bestStrike(ctx, state, seat, to, held = commandMap(ctx, state)) {
  const { size } = ctx.rules.air
  let best = null
  for (const kind of kindsOf(ctx, state, seat)) for (const from of strikers(ctx, state, seat, kind, to, held)) {
    const { hits: [hit], duel } = strikePlan(ctx, state, seat, kind, from, to, held), planes = Math.min(size, wingAt(state, seat, from).ready) - (duel?.lost ?? 0)
    const score = !hit ? 0 : hit.left ? hit.lost : 1e6 - blow(ctx, state, kind, to, planes, held)
    if (!best || score > best.score) best = { kind, from, score }
  }
  return best && { kind: best.kind, from: best.from }
}

// ── 지상 전투 ───────────────────────────────────────────

/** 병력 1명의 전투력. 공격과 방어를 같은 기준으로 매긴다. heavy는 기갑이 함께 가는지를 뜻한다. */
export function strength(ctx, state, seat, from, target, heavy) {
  const { map: { nodes }, } = ctx, bonus = (tech, item) => effect(ctx, state, seat, tech, item, 1)
  if (nodes[target].sea) return nodes[target].allow.includes('carrier') ? bonus('carrier', 'sea') : 1
  let power = bonus('artillery', 'power')
  if (heavy) power *= bonus('armor', 'power')
  if (nodes[from].highland) power *= bonus('artillery', 'highland')
  return power
}

function defensePower(ctx, state, b, held) {
  const def = state.owner[b], { combat } = ctx.rules
  if (def === NEUTRAL) return combat.defense
  // 잔류 세력과 고립된 병력은 기갑과 포병의 지원을 받지 못한다.
  const support = held[def].has(b) ? strength(ctx, state, def, b, b, true) : 1
  return combat.defense * support * (state.seats[def].capital === b ? combat.capital : 1)
}

export const commandMap = (ctx, state) => state.seats.map((_, seat) => commanded(ctx, state, seat))

/**
 * 진격을 한 칸씩 계산하는 함수를 만든다. 같은 상황에서 여러 길을 비교할 때 쓴다. 한 번 구한 전투력은 다시 구하지 않는다.
 * advance({ n, heavy }, a, b) → { error } 또는 { own, cleared, def, power, lost, win, n, next }
 * n은 b에 닿은 병력, next는 더 나아갈 때 넘길 상태다. 거기서 멈춰야 하면 next가 null이다.
 * 상태에는 지나온 내 땅의 칸 수(moved), 내 땅을 밟았는지(walked), 진격했는지(out), 1칸을 썼는지(spent)도 담긴다. 처음에는 비워 둔다.
 */
export function marcher(ctx, state, seat, held = commandMap(ctx, state)) {
  const { map: { nodes, near }, rules: { march } } = ctx, attack = new Map(), defense = new Map(), size = nodes.length
  const recall = (memo, key, make) => { let v = memo.get(key); if (v === undefined) memo.set(key, v = make()); return v }
  const reach = moveReach(ctx, state, seat)
  return ({ n, heavy, moved = 0, walked = false, out = false, spent = false }, a, b) => {
    const own = state.owner[b] === seat, cleared = !own && state.cleared[b], error = entryError(ctx, state, seat, a, b)
    if (error) return { error }
    if (own && out) return { error: '진격한 부대는 내 땅으로 돌아올 수 없습니다' }
    if (own && moved >= reach) return { error: `한 번에 ${reach}칸까지 옮길 수 있습니다` }
    if (!own && walked) return { error: '옮긴 부대는 이번 턴에 진격할 수 없습니다. 맞닿은 곳에서 진격하세요' }
    if (!own && !cleared && spent) return { error: '한 턴에 1칸만 진격합니다. 더 가려면 공군으로 먼저 비워야 합니다' }
    const link = near[a].get(b)
    // 다리가 끊긴 강은 보병만 건넌다. 그 진격이 끝날 때까지 기갑은 따라오지 못한다.
    if (link.type === 'river' && !(link.bridge >= 0 && state.bridges[link.bridge].up)) heavy = false
    if (own) return { own, cleared, lost: [0, 0], win: true, n, next: { n, heavy, moved: moved + 1, walked: walked || !nodes[b].sea, out, spent } }
    const def = state.owner[b], m = state.troops[b]
    const power = [recall(attack, ((a * size) + b) * 2 + heavy, () => strength(ctx, state, seat, a, b, heavy)), recall(defense, b, () => defensePower(ctx, state, b, held))]
    const ratio = power[1] / power[0], cost = Math.max(0, Math.ceil(m * ratio - 1e-9))
    if (cost >= n) return { own, cleared, def, power, lost: [n, Math.min(m - 1, Math.floor(n / ratio))], win: false, n: 0, next: null }
    n -= cost
    const stop = nodes[b].sea || n <= march.garrison || (def !== NEUTRAL && state.seats[def].capital === b)
    return { own, cleared, def, power, lost: [cost, m], win: true, n, next: stop ? null : { n: n - march.garrison, heavy, moved, walked, out: true, spent: spent || !cleared } }
  }
}

/** 진격 상태에서 병력을 뺀 나머지를 나타내는 글자. 같은 곳에 닿아도 이것이 다르면 앞으로 갈 수 있는 곳이나 손실이 다르다. */
export const runKey = ({ heavy, moved = 0, walked = false, out = false, spent = false }) => [heavy, walked, out, spent].map(Number).join('') + moved

/**
 * 진격 계획. 실행도 이 결과를 그대로 적용하므로 미리 본 결과와 실제 결과가 항상 같다.
 * steps[k] = { to, own, def, power: [공격, 방어], lost: [공격, 방어], win, stay }
 * 공군이 비운 칸에는 cleared: true가 붙는다. power는 병력 1명당 전투력, stay는 그곳에 남는 병력이다. 내 땅을 지나는 칸에는 def와 power가 없다.
 */
export function marchPlan(ctx, state, seat, path, troops, held = commandMap(ctx, state)) {
  const { map, rules: { march } } = ctx
  if (!Array.isArray(path) || path.length < 2 || new Set(path).size !== path.length) return { error: '갈 수 없는 길입니다' }
  if (!path.every(i => Number.isInteger(i) && i >= 0 && i < map.nodes.length)) return { error: '맵에 없는 지역입니다' }
  if (state.owner[path[0]] !== seat) return { error: '내 지역에서 출발해야 합니다' }
  if (!held[seat].has(path[0])) return { error: '수도와 끊긴 병력은 방어만 합니다' }
  if (!Number.isInteger(troops) || troops < 1 || troops > movable(ctx, state, path[0])) return { error: '보낼 수 없는 병력입니다' }
  const steps = [], advance = marcher(ctx, state, seat, held)
  let run = { n: troops, heavy: true }, halted = false
  for (let k = 1; k < path.length; k++) {
    const to = path[k], last = k === path.length - 1
    // 이미 멈췄으면 남은 길은 갈 수 있는 길인지만 확인한다. 병력은 넉넉하다고 본다.
    const { error, own, cleared, def, power, lost, win, n, next } = advance(run, path[k - 1], to)
    if (error) return { error }
    if (map.nodes[to].sea && !last && !own) return { error: '내 함대가 있는 바다만 지나갈 수 있습니다' }
    if (!halted) {
      const go = last ? null : next, stay = own ? (last ? n : 0) : go ? march.garrison : n
      steps.push({ to, own, ...(cleared ? { cleared } : {}), ...(own ? {} : { def, power }), lost, win, stay })
    }
    if (next) run = next
    else { halted = true; run = { ...run, n: 1e9, out: true, spent: run.spent || !cleared } }
  }
  return { steps }
}

/** 한 세력에게 보여 줄 상태. 전장의 안개를 넣게 되면 여기서 가린다. */
export const viewFor = state => structuredClone(state)

// ── 진행 ────────────────────────────────────────────────

function finish(state, winner, reason, events) {
  Object.assign(state, { phase: 'over', winner, reason })
  events.push({ type: 'over', winner, reason })
}

/** 샌드박스는 한 세력만 남을 때까지 이어진다. 샌드박스 자리가 탈락하면 보통 게임처럼 끝난다. */
const endless = state => state.options.sandbox !== null && !!state.seats[state.options.sandbox]?.alive

function checkVictory(ctx, state, events) {
  const alive = state.seats.flatMap((s, i) => s.alive ? [i] : [])
  if (alive.length === 1) return finish(state, alive[0], 'last', events)
  if (endless(state)) return
  const goal = Math.ceil(ctx.map.land.length * ctx.rules.victory.share)
  const seat = alive.find(s => landOf(ctx, commanded(ctx, state, s)).length >= goal)
  if (seat !== undefined) finish(state, seat, 'share', events)
}

/** 몇 번째로 움직이는 자리인지. 첫 번째가 0이다. */
const order = (state, seat) => (seat - state.options.first + state.seats.length) % state.seats.length

function beginTurn(ctx, state, events) {
  const seat = state.turn, s = state.seats[seat]
  state.tired.fill(0)
  state.cleared.fill(false)
  for (const x of state.seats) for (const w of x.wings) w.alert = w.all
  s.flown = 0
  state.bridges.forEach((b, i) => {
    if (b.by !== seat) return
    if (!ctx.map.bridges[i].ends.some(e => state.owner[e] === seat)) Object.assign(b, { by: null, left: 0 })
    else if (!--b.left) { Object.assign(b, { up: true, by: null }); events.push({ type: 'bridge', bridge: i, up: true }) }
  })
  events.push({ type: 'turn', seat, round: state.round })
  if (s.capital === null) state.phase = 'capital'
  else muster(ctx, state, events)
}

/** 충원과 연구 점수를 받고 배치를 시작한다. */
function muster(ctx, state, events) {
  const s = state.seats[state.turn], gain = income(ctx, state, state.turn)
  const troops = gain.troops * (state.round === 1 ? ctx.rules.recruit.firstRound : 1) + s.carry
  s.pool = Math.floor(troops + 1e-9)
  s.carry = Math.max(0, troops - s.pool)
  s.points += gain.points
  refreshWings(ctx, state, state.turn)
  // 샌드박스에서는 병력을 언제든 바꿀 수 있어 배치 단계가 없다.
  if (isFree(state, state.turn)) {
    Object.assign(s, { pool: 0, carry: 0 })
    state.phase = 'ops'
    return
  }
  state.phase = s.pool ? 'deploy' : 'ops'
  events.push({ type: 'muster', seat: state.turn, pool: s.pool, points: gain.points })
}

/** 그곳의 비행단과 비행기를 잃는다. */
const loseWing = (state, seat, i) => { const s = state.seats[seat]; s.wings = s.wings.filter(w => w.at !== i) }

/** 산업과 공군 단계가 허락하는 만큼 새로 지을 수 있다. 허락하는 수가 줄어도 이미 지은 비행단은 그대로 있다. */
function countUnbuilt(ctx, state, seat) {
  const s = state.seats[seat]
  s.unbuilt = isFree(state, seat) ? 0 : Math.max(0, wingCap(ctx, state, seat) - s.wings.length)
}

/** 턴을 시작할 때 비행기를 채우고 다시 띄울 수 있게 한다. 통제가 끊긴 비행단은 쉰다. */
function refreshWings(ctx, state, seat) {
  const s = state.seats[seat], held = commanded(ctx, state, seat), cap = planeCap(ctx, state, seat)
  for (const w of s.wings) {
    const linked = held.has(w.at)
    if (linked) w.all = Math.min(cap, isFree(state, seat) ? cap : w.all + ctx.rules.air.refill)
    w.ready = linked ? w.all : 0
    w.alert = w.all
  }
  countUnbuilt(ctx, state, seat)
}

function endTurn(ctx, state, events) {
  do {
    state.turn = (state.turn + 1) % state.seats.length
    if (!order(state, state.turn)) state.round++
  } while (!state.seats[state.turn].alive)
  if (state.round > ctx.rules.victory.maxRounds && !endless(state)) {
    state.round = ctx.rules.victory.maxRounds
    const alive = state.seats.flatMap((s, i) => s.alive ? [i] : [])
    const score = s => landOf(ctx, commanded(ctx, state, s)).length
    return finish(state, alive.reduce((best, s) => score(s) > score(best) ? s : best), 'rounds', events)
  }
  beginTurn(ctx, state, events)
}

function capture(ctx, state, seat, b, events) {
  const def = state.owner[b]
  state.owner[b] = seat
  state.loose[b] = state.cleared[b] = false
  if (def === NEUTRAL) return
  const d = state.seats[def]
  loseWing(state, def, b)
  if (d.standby === b) d.standby = null
  if (!holdings(state, def).some(i => !ctx.map.nodes[i].sea)) {
    Object.assign(d, { alive: false, capital: null, standby: null, pool: 0, carry: 0, wings: [], unbuilt: 0 })
    for (const i of holdings(state, def)) { state.owner[i] = NEUTRAL; state.troops[i] = 0 }
    events.push({ type: 'eliminated', seat: def })
  } else if (d.capital === b) {
    d.capital = d.standby
    d.standby = null
    if (d.capital !== null) return events.push({ type: 'relocated', seat: def, region: d.capital })
    // 준비한 임시 수도가 없으면 남은 병력은 모두 잔류 세력이 된다. 지휘 통신망의 단계가 높으면 흩어지지 않는다.
    if (!isUnbound(ctx, state, def)) for (const i of holdings(state, def)) state.loose[i] = true
    events.push({ type: 'capital-lost', seat: def })
  }
}

const turnPhases = ['deploy', 'ops']

/**
 * 다리를 끊거나 고칠 부대가 있는 곳. 이번 턴에 움직이지 않은 병력이 있는 다리 끝이고, 양쪽 다 되면 병력이 적은 쪽이다.
 * link는 다리 양 끝의 번호다. { error } 또는 { id, at }을 돌려준다.
 */
export function bridgeWork(ctx, state, seat, link) {
  const [a, b] = Array.isArray(link) && link.every(Number.isInteger) ? link : [], id = ctx.map.near[a]?.get(b)?.bridge ?? -1
  if (id < 0) return { error: '다리가 없는 곳입니다' }
  const held = commanded(ctx, state, seat), ends = [a, b].filter(i => held.has(i))
  if (!ends.length) return { error: '다리 한쪽을 차지하고 있어야 합니다' }
  const [at] = ends.filter(i => state.troops[i] > state.tired[i]).sort((x, y) => state.troops[x] - state.troops[y])
  return at === undefined ? { error: '다리 옆에 이번 턴에 움직이지 않은 부대가 있어야 합니다' } : { id, at }
}

/** 다리를 폭파하거나 복구할 수 없는 까닭. 할 수 있으면 null이다. */
export function bridgeError(ctx, state, seat, link) {
  const { error, id } = bridgeWork(ctx, state, seat, link)
  return error ?? (state.bridges[id].by === null ? null : '이미 복구 중인 다리입니다')
}

/** 다리 일을 한 부대는 이번 턴에 움직이지 못한다. */
function busy(state, seat, i) { if (!isFree(state, seat)) state.tired[i] = state.troops[i] }

const commands = {
  pick(ctx, state, seat, { region }, events) {
    if (state.phase !== 'pick') return '지금은 시작할 곳을 고를 수 없습니다'
    if (!ctx.map.land.includes(region) || state.owner[region] !== NEUTRAL) return '고를 수 없는 지역입니다'
    state.owner[region] = seat
    state.troops[region] = ctx.rules.start.capitalTroops + Math.round(ctx.rules.start.lateTroops * order(state, seat) / (state.seats.length - 1))
    state.seats[seat].capital = region
    events.push({ type: 'pick', seat, region })
    state.turn = (seat + 1) % state.seats.length
    if (!order(state, state.turn)) beginTurn(ctx, state, events)
  },
  capital(ctx, state, seat, { region }, events) {
    if (state.phase !== 'capital') return '지금은 수도를 정할 수 없습니다'
    if (!ctx.map.land.includes(region) || state.owner[region] !== seat) return '내 지역이 아닙니다'
    state.seats[seat].capital = region
    // 새 수도와 가까운 내 땅만 다시 통제한다. 나머지는 병력을 보내 되찾아야 한다.
    const reach = ctx.rules.command.afterFall + effect(ctx, state, seat, 'network', 'afterFall', 0)
    for (const i of holdings(state, seat)) if (ctx.map.dist[region][i] <= reach) state.loose[i] = false
    events.push({ type: 'capital', seat, region })
    muster(ctx, state, events)
  },
  deploy(ctx, state, seat, { region, troops }, events) {
    const s = state.seats[seat]
    if (state.phase !== 'deploy') return '지금은 배치할 수 없습니다'
    if (!Number.isInteger(region) || !commanded(ctx, state, seat).has(region)) return '수도와 이어진 곳에만 배치할 수 있습니다'
    if (!Number.isInteger(troops) || troops < 1 || troops > s.pool) return '배치할 수 없는 병력입니다'
    state.troops[region] += troops
    s.pool -= troops
    events.push({ type: 'deploy', seat, region, troops })
    if (!s.pool) state.phase = 'ops'
  },
  // 다음 단계를 연구한다. 샌드박스에서는 to를 적어 원하는 단계로 바로 정할 수도 있다.
  research(ctx, state, seat, { tech, level: to }, events) {
    if (!turnPhases.includes(state.phase)) return '지금은 연구할 수 없습니다'
    if (to !== undefined && !isFree(state, seat)) return '샌드박스에서만 단계를 바로 정할 수 있습니다'
    const error = to === undefined ? researchError(ctx, state, seat, tech) : closedError(ctx, state, seat, tech)
    if (error) return error
    const s = state.seats[seat], { levels } = ctx.rules.tech[tech], now = level(state, seat, tech), next = to === undefined ? now + 1 : to
    if (!Number.isInteger(next) || next < 0 || next > levels.length) return `0단계부터 ${levels.length}단계까지 정할 수 있습니다`
    if (!isFree(state, seat)) s.points -= techCost(ctx, state, seat, tech)
    if (next) s.tech[tech] = next
    else delete s.tech[tech]
    if (isUnbound(ctx, state, seat)) for (const i of holdings(state, seat)) state.loose[i] = false
    countUnbuilt(ctx, state, seat)
    events.push({ type: 'research', seat, tech, level: next })
  },
  // 비행단을 짓는다. 다음 턴부터 비행기가 들어와 뜬다.
  base(ctx, state, seat, { region }, events) {
    const s = state.seats[seat]
    if (!turnPhases.includes(state.phase)) return '지금은 비행단을 지을 수 없습니다'
    if (!s.unbuilt) return '더 지을 수 있는 비행단이 없습니다'
    if (!Number.isInteger(region) || !canBase(ctx, state, seat, region)) return '비행단을 지을 수 없는 곳입니다'
    if (wingAt(state, seat, region)) return '비행단은 한 지역에 하나만 지을 수 있습니다'
    s.unbuilt--
    s.wings.push({ at: region, all: 0, ready: 0, alert: 0 })
    events.push({ type: 'base', seat, region })
  },
  strike(ctx, state, seat, { kind, from, to }, events) {
    if (state.phase !== 'ops') return '지금은 폭격할 수 없습니다'
    const { error, hits, duel } = strikePlan(ctx, state, seat, kind, from, to)
    if (error) return error
    const wing = wingAt(state, seat, from), { size } = ctx.rules.air
    state.seats[seat].flown++
    wing.ready -= Math.min(size, wing.ready)
    if (duel) {
      const guard = wingAt(state, duel.seat, duel.at)
      guard.alert -= Math.min(size, guard.alert)
      guard.all -= duel.killed
      wing.all -= duel.lost
    }
    if (isFree(state, seat)) wing.ready = wing.all
    for (const { at, def, left } of hits) {
      state.troops[at] = left
      if (left) continue
      state.cleared[at] = true
      if (!ctx.map.nodes[at].sea) continue
      if (def !== NEUTRAL) loseWing(state, def, at)
      state.owner[at] = NEUTRAL
      state.loose[at] = false
    }
    events.push({ type: 'strike', seat, kind, from, to, hits, duel })
  },
  march(ctx, state, seat, { path, troops }, events) {
    if (state.phase !== 'ops') return '지금은 부대를 움직일 수 없습니다'
    const { error, steps } = marchPlan(ctx, state, seat, path, troops)
    if (error) return error
    state.troops[path[0]] -= troops
    for (const step of steps) {
      const { to, own, win, stay, lost } = step
      if (own) { state.loose[to] = false; state.troops[to] += stay }
      else {
        events.push({ type: 'battle', seat, ...step })
        state.troops[to] = win ? stay : state.troops[to] - lost[1]
        if (win) capture(ctx, state, seat, to, events)
      }
      if ((own || win) && !isFree(state, seat)) state.tired[to] += stay
    }
    checkVictory(ctx, state, events)
  },
  demolish(ctx, state, seat, { link }, events) {
    if (state.phase !== 'ops') return '지금은 다리 일을 할 수 없습니다'
    const { error, id, at } = bridgeWork(ctx, state, seat, link), bridge = state.bridges[id]
    if (error) return error
    if (!bridge.up) return '이미 끊긴 다리입니다'
    Object.assign(bridge, { up: false, by: null, left: 0 })
    busy(state, seat, at)
    events.push({ type: 'bridge', bridge: id, up: false })
  },
  rebuild(ctx, state, seat, { link }, events) {
    if (state.phase !== 'ops') return '지금은 다리 일을 할 수 없습니다'
    const { error, id, at } = bridgeWork(ctx, state, seat, link), bridge = state.bridges[id]
    if (error) return error
    if (bridge.up) return '끊기지 않은 다리입니다'
    if (bridge.by !== null) return '이미 복구 중인 다리입니다'
    if (isFree(state, seat)) {
      bridge.up = true
      return void events.push({ type: 'bridge', bridge: id, up: true })
    }
    Object.assign(bridge, { by: seat, left: ctx.rules.bridge.rebuildTurns })
    busy(state, seat, at)
    events.push({ type: 'rebuild', seat, bridge: id })
  },
  standby(ctx, state, seat, { region }, events) {
    const s = state.seats[seat]
    if (state.phase !== 'ops') return '지금은 임시 수도를 정할 수 없습니다'
    if (!ctx.map.land.includes(region) || !commanded(ctx, state, seat).has(region)) return '수도와 이어진 지역이어야 합니다'
    if (region === s.capital || region === s.standby) return '이미 수도나 임시 수도입니다'
    s.standby = region
    events.push({ type: 'standby', seat, region })
  },
  // 아래 셋은 샌드박스에서만 쓴다.
  wings(ctx, state, seat, { region, count }, events) {
    if (state.phase !== 'ops') return '지금은 비행단을 바꿀 수 없습니다'
    if (!canWing(ctx, state, seat, region)) return '비행단을 둘 수 없는 곳입니다'
    if (count !== 0 && count !== 1) return '비행단은 한 지역에 하나만 둘 수 있습니다'
    const s = state.seats[seat]
    loseWing(state, seat, region)
    if (count) s.wings.push(fullWing(ctx, state, seat, region))
    events.push({ type: 'wings', seat, region, count })
  },
  troops(ctx, state, seat, { region, troops }, events) {
    if (state.phase !== 'ops') return '지금은 병력을 바꿀 수 없습니다'
    if (!canFill(ctx, state, seat, region)) return '병력을 바꿀 수 없는 곳입니다'
    if (!Number.isInteger(troops) || troops < 1 || troops > MAX_FILL) return `병력은 1명부터 ${MAX_FILL}명까지 정할 수 있습니다`
    state.troops[region] = troops
    state.cleared[region] = false
    events.push({ type: 'troops', seat, region, troops })
  },
  take(ctx, state, seat, { region }, events) {
    if (state.phase !== 'ops') return '지금은 땅을 바꿀 수 없습니다'
    if (!canTake(ctx, state, seat, region)) return '내 땅으로 바꿀 수 없는 곳입니다'
    events.push({ type: 'take', seat, region })
    capture(ctx, state, seat, region, events)
    state.troops[region] = Math.max(1, state.troops[region])
    checkVictory(ctx, state, events)
  },
  end(ctx, state, seat, _, events) {
    if (state.phase !== 'ops') return '충원 병력을 먼저 배치해야 합니다'
    endTurn(ctx, state, events)
  }
}

export function apply(ctx, state, seat, cmd) {
  if (state.phase === 'over') return { error: '이미 끝난 게임입니다' }
  if (seat !== state.turn) return { error: '내 차례가 아닙니다' }
  if (!cmd || !Object.hasOwn(commands, cmd.type)) return { error: '알 수 없는 명령입니다' }
  const draft = structuredClone(state), events = []
  const error = commands[cmd.type](ctx, draft, seat, cmd, events)
  return error ? { error } : { state: draft, events }
}
