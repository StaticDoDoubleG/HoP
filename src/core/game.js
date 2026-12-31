// 게임 규칙 엔진. 화면이나 통신과 따로 돌아가고 운이 없다. 같은 상태에 같은 명령을 내리면 결과도 늘 같다.
//   ctx   = createContext({ map, rules, options })   바뀌지 않는 것
//   state = JSON으로 저장 가능한 값                   바뀌는 것
//   apply(ctx, state, seat, cmd) → { state, events } 또는 { error }
import { compileMap, distanceKm, distances, mergeRules, modernize, relayOf, startTech } from './map.js'
import { harmOf, hasRelay, joinRegion, mend, moveStandby, reached, renew, setFresh, setHarm, startLines, startRelay, workError } from './relay.js'

export { baseOf, baseSite, circuits, harmOf, hasRelay, joining, lineReach, linkTargets, regionOf, serviceArea, stationLinks, stations, workError, workGain, worksCap, worksFor } from './relay.js'

export const NEUTRAL = -1
/** 저장한 판의 형식. 다르면 이어하지 않는다. */
export const FORMAT = 'hop-state/7'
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
  const all = mergeRules(mergeRules(rules, modernize(map, rules).rules), scenario?.rules)
  return {
    map: compiled, scenario, relay: relayOf(compiled, all), options: { tech: opt.tech, air: opt.air, scenario: scenario?.id ?? false, first: opt.first, sandbox: opt.sandbox },
    rules: all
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
    relay: startRelay(ctx),            // 통신소와 회선. relay.js에 적었다
    moved: map.nodes.map(() => false), // 이번 턴에 병력이 나가거나 들어온 곳
    sent: map.nodes.map(() => false),  // 이번 턴에 부대가 나간 곳. 남은 병력은 포격하지 못한다
    dug: map.nodes.map(() => false),   // 방어 진지가 된 곳
    cleared: map.nodes.map(() => false), // 지금 차례인 세력의 공군이 이번 턴에 비운 곳
    bridges: map.bridges.map(() => ({ up: true, by: null, left: 0 })),
    seats: Array.from({ length: count }, (_, i) => ({
      name: scenario?.factions[i].name ?? `세력 ${i + 1}`, alive: true, capital: null, standby: null,
      pool: 0, carry: 0, points: 0, tech: {}, ban: options.sandbox === i ? [] : [...map.ban],
      // 비행단마다 { at, all, ready, alert }. 가진 비행기, 이번 턴에 더 뜰 비행기, 지금 차례에 더 요격할 비행기의 수다.
      wings: [],
      corps: [],   // 군단이 있는 곳
      works: [],   // 이번 턴에 정한 통신 공사. 다음 자기 턴이 시작될 때 끝난다
      refuge: null, // 수도를 잃을 때 통신이 되던 땅. 새 수도는 여기서만 고른다
      unbuilt: 0,  // 아직 짓지 않은 비행단
      flown: 0,    // 이번 턴에 띄운 편대
      fired: false, // 이번 턴에 미사일을 쐈는지
      fuel: null,  // 한 턴에 띄울 수 있는 편대. null이면 제한이 없다
      limit: {}    // 기술마다 연구할 수 있는 가장 높은 단계. 없으면 끝까지다
    }))
  }
  if (!scenario) return state
  scenario.factions.forEach((f, seat) => {
    Object.assign(state.seats[seat], {
      fuel: options.sandbox === seat ? null : f.fuel ?? null, limit: options.sandbox === seat ? {} : { ...f.limit },
      capital: at(f.capital), standby: f.standby ? at(f.standby) : null, points: f.points ?? 0, corps: (f.corps ?? []).map(at),
      tech: options.tech ? startTech(f) : {}, ban: options.sandbox === seat ? [] : [...map.ban, ...(f.ban ?? [])]
    })
    for (const [id, troops] of Object.entries(f.holds)) { state.owner[at(id)] = seat; state.troops[at(id)] = troops }
    if (options.air && (options.sandbox === seat || can(state, seat, 'air'))) state.seats[seat].wings = (f.wings ?? []).map(id => fullWing(ctx, state, seat, at(id)))
  })
  for (const ends of scenario.bridgesDown ?? []) state.bridges[map.near[at(ends[0])].get(at(ends[1])).bridge].up = false
  startLines(ctx, state)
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

/** 기능 → 그것을 여는 [기술, 단계]들. 규칙마다 한 번만 모은다. */
const perkSources = new WeakMap()
function sourcesOf({ rules: { tech } }, id) {
  let all = perkSources.get(tech)
  if (!all) {
    perkSources.set(tech, all = {})
    for (const [name, { levels }] of Object.entries(tech)) levels.forEach(({ perks = [] }, k) => { for (const x of perks) (all[x] ??= []).push([name, k + 1]) })
  }
  return all[id] ?? []
}

/** 연구로 여는 기능을 쓸 수 있는지. 1단계부터 지금 단계까지 적힌 것을 모두 쓴다. 기술을 끈 게임에는 기능이 없다. */
export const perk = (ctx, state, seat, id) => state.options.tech && sourcesOf(ctx, id).some(([tech, at]) => level(state, seat, tech) >= at)

/** 고지나 깊은 바다, 통신소 건설처럼, 기술을 끈 게임에서는 맵이 막은 세력만 못 하는 일을 할 수 있는지 */
export function allowed(ctx, state, seat, id) {
  const { ban, limit } = state.seats[seat]
  return state.options.tech ? perk(ctx, state, seat, id) : sourcesOf(ctx, id).some(([tech, at]) => !ban.includes(tech) && (limit[tech] ?? at) >= at)
}

/** 공군과 방공망을 뺀 기술들이 지금 단계에 적은 숫자 효과 [기술, 값]. 어느 기술에 적어도 된다. */
const effects = (ctx, state, seat, item) => Object.keys(ctx.rules.tech).flatMap(tech => {
  const value = tech === 'air' || tech === 'airdef' ? undefined : effect(ctx, state, seat, tech, item)
  return value === undefined ? [] : [[tech, value]]
})
export const added = (ctx, state, seat, item) => sum(effects(ctx, state, seat, item).map(([, v]) => v))
const times = (ctx, state, seat, item, use = () => true) => effects(ctx, state, seat, item).reduce((n, [tech, v]) => use(tech) ? n * v : n, 1)

/** 점수나 순서와 상관없이 이 판에서 아예 연구할 수 없는 까닭 */
function closedError(ctx, state, seat, tech) {
  if (!Object.hasOwn(ctx.rules.tech, tech)) return '없는 기술입니다'
  if (!state.options.tech) return '기술을 끄고 시작한 게임입니다'
  if (!state.options.air && ['air', 'airdef'].includes(tech)) return '공군을 끄고 시작한 게임입니다'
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

export const holdings = (state, seat) => state.owner.flatMap((o, i) => o === seat ? [i] : [])

/**
 * 통신이 되어 움직일 수 있는 곳. 맡은 통신소가 회선을 따라 수도나 임시 수도까지 이어져야 한다(relay.js).
 * 통신소가 하나도 없는 맵에서는 수도나 임시 수도와 내 땅, 내 바다로 이어진 곳이다.
 * 통신이 끊긴 병력은 제자리 방어만 하고, 충원·연구·영토 계산에서 빠진다.
 */
export function commanded(ctx, state, seat) {
  if (isFree(state, seat)) return new Set(holdings(state, seat))
  if (hasRelay(ctx)) return reached(ctx, state, seat)
  const { capital, standby } = state.seats[seat]
  if (capital === null) return new Set()
  const paths = [capital, standby].filter(i => i !== null).map(from => distances(ctx.map, from, i => state.owner[i] === seat))
  return new Set(holdings(state, seat).filter(i => paths.some(dist => dist[i] < Infinity)))
}

/** 수도와 통신이 되는 땅의 목록. 통신소가 있는 맵에서는 임시 수도까지만 이어진 곳을 뺀다. */
export const homeland = (ctx, state, seat) => landOf(ctx, hasRelay(ctx) && !isFree(state, seat) ? reached(ctx, state, seat, false) : commanded(ctx, state, seat))

/** 수도를 빼앗기면 지는지. home은 수도와 통신이 되는 땅이다. 끊긴 땅이 더 많거나 수도 말고는 통신이 되는 땅이 없으면 진다. */
const falls = (ctx, state, seat, home) => home.length <= 1 || landOf(ctx, holdings(state, seat)).length > home.length * 2

/** 지금 수도를 빼앗기면 바로 지는지. 임시 수도가 있어도 같다. */
export const doomed = (ctx, state, seat) => state.seats[seat].alive && state.seats[seat].capital !== null && falls(ctx, state, seat, homeland(ctx, state, seat))

/** 새 수도로 정할 수 있는 곳인지. 수도를 잃을 때 통신이 되던 땅이어야 한다. */
export const canCapital = (ctx, state, seat, i) => ctx.map.land.includes(i) && state.owner[i] === seat && (state.seats[seat].refuge?.includes(i) ?? true)

/** after에서 새로 통신이 끊긴 땅의 수를 세력마다 센다 [{ seat, count }]. 수도를 잃는 세력은 뺀다. */
function lostLinks(ctx, before, after, skip, held) {
  return before.seats.flatMap((s, i) => {
    if (i === skip || !s.alive || !after.seats[i].alive || s.capital === null || after.owner[s.capital] !== i) return []
    const now = commanded(ctx, after, i), count = landOf(ctx, held?.[i] ?? commanded(ctx, before, i)).filter(j => after.owner[j] === i && !now.has(j)).length
    return count ? [{ seat: i, count }] : []
  })
}

/** seat가 b를 차지하면 통신이 끊기는 세력마다 [{ seat, count }]. count는 b를 뺀, 새로 끊길 땅의 수다. */
export const cutBy = (ctx, state, seat, b, held) => state.owner[b] === seat ? [] : lostLinks(ctx, state, { ...state, owner: state.owner.with(b, seat) }, seat, held)

/** seat가 b의 산 통신소를 부수면 통신이 끊기는 세력마다 [{ seat, count }] */
export const cutByBreak = (ctx, state, seat, b, held) => state.owner[b] === seat || !state.relay.up[b] ? [] : lostLinks(ctx, state, { ...state, relay: { ...state.relay, up: state.relay.up.with(b, false) } }, seat, held)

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
export const moveReach = (ctx, state, seat) => ctx.rules.march.reach + added(ctx, state, seat, 'reach')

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

/** 한 턴에 띄울 수 있는 편대 수. null이면 제한이 없다. 항공유 비축은 정해진 수를 늘린다. */
export function fuelOf(ctx, state, seat) {
  const { fuel } = state.seats[seat]
  return fuel === null ? null : fuel + (perk(ctx, state, seat, 'reserve') ? ctx.rules.air.reserve : 0)
}

/** 이번 턴에 더 띄울 수 있는 편대 수. 비행기가 모자란 편대도 하나로 센다. */
export function sorties(ctx, state, seat) {
  const { wings, flown } = state.seats[seat], fuel = fuelOf(ctx, state, seat), flights = sum(wings.map(w => state.troops[w.at] ? Math.ceil(w.ready / ctx.rules.air.size) : 0))
  return fuel === null ? flights : Math.min(flights, Math.max(0, fuel - flown))
}

/** i의 비행단을 지금 운용할 수 없는 까닭. 없으면 null이다. 지키는 병력이 없으면 비행기는 남아도 뜨지도, 요격하지도 못한다. */
export function wingError(ctx, state, seat, i, held = commanded(ctx, state, seat)) {
  if (!wingAt(state, seat, i)) return '비행단이 없는 곳입니다'
  if (!state.troops[i]) return '지키는 병력이 없어 비행단이 쉽니다'
  return held.has(i) ? null : '수도와 통신이 끊겨 비행단이 쉽니다'
}

/** 비행단을 둘 수 있는 곳: 병력이 있고 통제하는 지역, 또는 항모를 띄울 수 있는 내 바다. 이미 비행단이 있는지는 보지 않는다. */
export function canBase(ctx, state, seat, i, held = commanded(ctx, state, seat)) {
  const n = ctx.map.nodes[i]
  return held.has(i) && state.troops[i] > 0 && (!n.sea || (n.allow.includes('carrier') && (isFree(state, seat) || allowed(ctx, state, seat, 'carrier'))))
}

/** 이번 턴에 움직인 병력을 뺀, 지금 출발할 수 있는 최대 병력 */
export function movable({ rules }, state, i) {
  return Math.max(0, state.troops[i] - Math.max(rules.march.garrison, state.tired[i]))
}

/** 샌드박스에서 한곳에 둘 수 있는 병력 */
export const MAX_FILL = 99999

/** 샌드박스에서 비행단을 놓거나 뺄 수 있는 곳: 내 지역과, 맵이 항모를 허용한 내 바다 */
export function canWing(ctx, state, seat, i) {
  const n = Number.isInteger(i) && ctx.map.nodes[i]
  return isFree(state, seat) && state.options.air && !!n && state.owner[i] === seat && state.troops[i] > 0 && (!n.sea || n.allow.includes('carrier'))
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
    if (!n.allow.includes('submarine') && !(n.allow.includes('carrier') && allowed(ctx, state, seat, 'carrier'))) return '이 바다에 띄울 함대가 없습니다'
  }
  if ((n.highland || link.type === 'pass') && !allowed(ctx, state, seat, 'highland')) return `통신이나 화력 기술이 있어야 ${n.highland ? '고지를 점령할' : '고개를 넘을'} 수 있습니다`
  return null
}

// ── 폭격과 공중전 ───────────────────────────────────────

/** to를 지키러 맞서 뜰 비행단. 스텔스처럼 숨는 편대는 숨는 편대를 띄울 수 있는 세력만 요격한다. */
function interceptor(ctx, state, seat, kind, to, held) {
  const def = state.owner[to], { air } = ctx.rules, { dist } = ctx.map
  if (def === NEUTRAL || fuelOf(ctx, state, def) === 0 || !held[def].has(to)) return null
  if (air.kinds[kind].hidden && !kindsOf(ctx, state, def).some(k => air.kinds[k].hidden)) return null
  return state.seats[def].wings.filter(w => w.alert > 0 && !wingError(ctx, state, def, w.at, held[def]) && dist[w.at][to] <= air.range).sort((a, b) => dist[a.at][to] - dist[b.at][to])[0] ?? null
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

/**
 * seat이 at을 칠 때 상대 방공망이 줄이는 피해의 비율. 방공망은 통제하는 지역과 함대만 지킨다.
 * 이지스 함대가 있는 바다와 그 해안은 한 단계 높게, 전자전을 하는 세력이 칠 때는 한 단계 낮게 본다.
 */
export function blockOf(ctx, state, seat, at, kind, held) {
  const def = state.owner[at], { levels } = ctx.rules.tech.airdef
  if (def === NEUTRAL || def === seat) return 0
  const mine = held?.[def] ?? commanded(ctx, state, def)
  if (!mine.has(at)) return 0
  let step = level(state, def, 'airdef')
  if (perk(ctx, state, def, 'aegis') && [at, ...ctx.map.near[at].keys()].some(i => ctx.map.nodes[i].sea && mine.has(i))) step = Math.min(levels.length, step + 1)
  if (perk(ctx, state, seat, 'jamming')) step--
  return levels[step - 1]?.block?.[kind] ?? 0
}

/** 비행기 planes기의 kind 편대가 at에 주는 피해 */
function blow(ctx, state, seat, kind, at, planes, held) {
  const { air } = ctx.rules
  return Math.max(1, Math.round(air.strike * air.kinds[kind].strike * (1 - blockOf(ctx, state, seat, at, kind, held)) * planes / air.size + 1e-9))
}

/** 폭격, 포격, 미사일로 없앨 수 없는 마지막 1명이 있는 까닭. 없으면 null이다. */
function shelter(ctx, state, at) {
  const def = state.owner[at], s = state.seats[def]
  if (!s) return null
  if (ctx.map.nodes[at].highland && perk(ctx, state, def, 'tunnel')) return '갱도'
  return (s.capital === at || s.standby === at) && perk(ctx, state, def, 'bunker') ? '지하 지휘소' : null
}

/** 그곳의 지상 병력을 damage만큼 줄인 결과 { at, def, lost, left } */
function wound(ctx, state, at, damage) {
  const troops = state.troops[at], lost = Math.min(troops - (shelter(ctx, state, at) ? 1 : 0), damage)
  return { at, def: state.owner[at], lost, left: troops - lost }
}

/** 칠 병력이 없는 까닭. weapon은 '폭격', '포격', '미사일' 가운데 하나다. */
function targetError(ctx, state, seat, to, weapon) {
  if (!Number.isInteger(to) || !ctx.map.nodes[to]) return '맵에 없는 지역입니다'
  if (state.owner[to] === seat) return `내 지역은 ${weapon === '미사일' ? '미사일로 칠' : `${weapon}할`} 수 없습니다`
  if (!state.troops[to]) return '칠 병력이 없습니다'
  const place = state.troops[to] === 1 && shelter(ctx, state, to)
  return place ? `${place}에 있는 마지막 1명은 ${weapon}${weapon === '미사일' ? '로' : '으로'} 없앨 수 없습니다` : null
}

/** 산 통신소를 친 결과. total은 이번까지 쌓인 피해이고 need에 닿으면 부서진다. 병력은 피해를 입지 않는다. */
function shatter(ctx, state, at, damage) {
  const total = harmOf(state, at) + damage, need = ctx.rules.relay.strength
  return { at, damage, total, need, broken: total >= need }
}

/** 통신소를 칠 수 없는 까닭. 부대 통신소는 부술 수 없다. */
export function stationError(ctx, state, seat, to) {
  if (!Number.isInteger(to) || !ctx.map.nodes[to]) return '맵에 없는 지역입니다'
  if (state.owner[to] === seat) return '내 통신소는 부술 수 없습니다'
  return state.relay.up[to] ? null : '부술 산 통신소가 없습니다'
}
const aimError = (ctx, state, seat, to, weapon, target) => target === 'station' ? stationError(ctx, state, seat, to) : targetError(ctx, state, seat, to, weapon)

/**
 * 폭격의 결과. from 비행단의 kind 편대가 to를 쳤을 때 { hits: [{ at, def, lost, left }], duel }을 돌려준다.
 * target이 'station'이면 병력 대신 산 통신소를 치고 hits는 비며 station: { at, damage, total, need, broken }이 붙는다. 편대가 모두 격추되면 station이 null이다.
 * lost와 left는 지상 병력이다. duel은 공중전이 있을 때 { seat, at, lost, killed }이고 비행기 수다. 실행도 이 결과를 그대로 쓴다.
 */
export function strikePlan(ctx, state, seat, kind, from, to, held = commandMap(ctx, state), target = 'troops') {
  const wing = wingAt(state, seat, from), { air } = ctx.rules, { nodes, dist } = ctx.map, fuel = fuelOf(ctx, state, seat), { flown } = state.seats[seat]
  if (!kindsOf(ctx, state, seat).includes(kind)) return { error: '아직 띄울 수 없는 편대입니다' }
  if (!wing) return { error: '비행단이 없는 곳입니다' }
  const { name, spread = 0 } = air.kinds[kind], range = strikeRange(ctx, kind)
  const wrong = aimError(ctx, state, seat, to, '폭격', target)
  if (nodes[to] && state.owner[to] !== seat && dist[from][to] > range) return { error: `${name} 편대는 ${range}칸 안만 칠 수 있습니다` }
  if (wrong) return { error: wrong }
  if (fuel === 0) return { error: '항공유가 없어 편대를 띄울 수 없습니다' }
  if (fuel !== null && flown >= fuel) return { error: '이번 턴에 쓸 항공유를 다 썼습니다' }
  const idle = wingError(ctx, state, seat, from, held[seat])
  if (idle) return { error: idle }
  if (!wing.ready) return { error: wing.all ? '이번 턴에 이미 모두 뜬 비행단입니다' : '아직 비행기가 없는 비행단입니다' }
  const guard = interceptor(ctx, state, seat, kind, to, held), n = Math.min(air.size, wing.ready), duel = guard && dogfight(ctx, state, seat, n, state.owner[to], guard)
  const left = n - (duel?.lost ?? 0)
  if (target === 'station') return { hits: [], duel, station: left ? shatter(ctx, state, to, blow(ctx, state, seat, kind, to, left, held)) : null }
  const area = !left ? [] : !spread ? [to] : [to, ...nodes.flatMap((x, i) => i !== to && !x.sea && dist[to][i] <= spread && state.owner[i] !== seat && state.troops[i] > (shelter(ctx, state, i) ? 1 : 0) ? [i] : [])]
  const hits = area.map(at => wound(ctx, state, at, blow(ctx, state, seat, kind, at, left, held)))
  return { hits, duel }
}

/** 지금 kind 편대로 to를 칠 수 있는 비행단. 가까운 것부터다. */
export function strikers(ctx, state, seat, kind, to, held = commandMap(ctx, state), target = 'troops') {
  return state.seats[seat].wings.filter(w => !strikePlan(ctx, state, seat, kind, w.at, to, held, target).error).map(w => w.at).sort((a, b) => ctx.map.dist[a][to] - ctx.map.dist[b][to])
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
    const score = !hit ? 0 : hit.left ? hit.lost : 1e6 - blow(ctx, state, seat, kind, to, planes, held)
    if (!best || score > best.score) best = { kind, from, score }
  }
  return best && { kind: best.kind, from: best.from }
}

// ── 포격과 미사일 ───────────────────────────────────────

/** 이번 턴에 움직이지 않은 병력 */
const resting = (state, i) => state.troops[i] - state.tired[i]

/** 포격의 결과 { from, hit }. target이 'station'이면 hit 대신 station: { at, damage, total, need, broken }이다. 자주포와 다연장로켓은 땅에서, 함포는 바다에서 쏜다. */
export function shellPlan(ctx, state, seat, from, to, held = commanded(ctx, state, seat), target = 'troops') {
  const { nodes, dist } = ctx.map, gun = nodes[from]
  if (!Number.isInteger(from) || !gun || state.owner[from] !== seat) return { error: '내 부대가 있는 곳에서 쏘아야 합니다' }
  const rocket = perk(ctx, state, seat, 'rocket'), range = !gun.sea && rocket ? 2 : 1
  if (gun.sea ? !perk(ctx, state, seat, 'broadside') : !rocket && !perk(ctx, state, seat, 'shell')) return { error: `아직 ${gun.sea ? '함포' : '자주포'} 기술이 없습니다` }
  const wrong = aimError(ctx, state, seat, to, '포격', target)
  if (wrong) return { error: wrong }
  if (nodes[to].sea) return { error: '바다는 포격할 수 없습니다' }
  if (dist[from][to] > range) return { error: `포격은 ${range}칸 안만 칠 수 있습니다` }
  if (!held.has(from)) return { error: '수도와 통신이 끊긴 부대는 방어만 합니다' }
  if (state.sent[from]) return { error: '이번 턴에 부대가 나간 곳입니다. 남은 병력은 포격하지 못합니다' }
  if (resting(state, from) < 1) return { error: '이번 턴에 이미 움직인 부대입니다' }
  const damage = Math.max(1, Math.floor(resting(state, from) * ctx.rules.fire.shell + 1e-9))
  return target === 'station' ? { from, station: shatter(ctx, state, to, damage) } : { from, hit: wound(ctx, state, to, damage) }
}

/** 지금 to를 포격할 수 있는 곳. 피해가 큰 것부터고, 같으면 가까운 것부터다. */
export function shellers(ctx, state, seat, to, held = commanded(ctx, state, seat), target = 'troops') {
  const { dist } = ctx.map
  if (!['shell', 'rocket', 'broadside'].some(id => perk(ctx, state, seat, id)) || !dist[to]) return []
  return [...held].filter(i => dist[i][to] <= 2).map(i => shellPlan(ctx, state, seat, i, to, held, target)).filter(x => !x.error)
    .sort((a, b) => (target === 'station' ? b.station.damage - a.station.damage : b.hit.lost - a.hit.lost) || dist[a.from][to] - dist[b.from][to]).map(x => x.from)
}

/** 전술 미사일의 결과 { from, hit }. target이 'station'이면 hit 대신 station이다. 가장 가까운 내 땅에서 쏜다. 방공망은 고고도 폭격과 같은 비율로 막는다. */
export function missilePlan(ctx, state, seat, to, held = commandMap(ctx, state), target = 'troops') {
  const { missile, missileRange } = ctx.rules.fire, { nodes, dist } = ctx.map
  if (!perk(ctx, state, seat, 'missile')) return { error: '아직 미사일 기술이 없습니다' }
  if (state.seats[seat].fired) return { error: '미사일은 한 턴에 한 번만 쏩니다' }
  const wrong = aimError(ctx, state, seat, to, '미사일', target)
  if (wrong) return { error: wrong }
  if (nodes[to].sea) return { error: '바다에는 미사일을 쏠 수 없습니다' }
  const from = [...held[seat]].filter(i => !nodes[i].sea).reduce((best, i) => best === undefined || dist[i][to] < dist[best][to] ? i : best, undefined)
  if (from === undefined || dist[from][to] > missileRange) return { error: `미사일은 ${missileRange}칸 안만 칠 수 있습니다` }
  const damage = Math.max(1, Math.round(missile * (1 - blockOf(ctx, state, seat, to, 'high', held)) + 1e-9))
  return target === 'station' ? { from, station: shatter(ctx, state, to, damage) } : { from, hit: wound(ctx, state, to, damage) }
}

// ── 지상 전투 ───────────────────────────────────────────

/** 병력 1명의 전투력. 공격과 방어를 같은 기준으로 매긴다. heavy는 기갑이 함께 가는지를 뜻한다. */
export function strength(ctx, state, seat, from, target, heavy) {
  const { nodes } = ctx.map
  if (nodes[target].sea) return nodes[target].allow.includes('carrier') ? times(ctx, state, seat, 'sea') : 1
  let power = times(ctx, state, seat, 'power', tech => heavy || tech !== 'armor')
  if (nodes[from].highland) power *= times(ctx, state, seat, 'highland')
  return power
}

/** 맞닿은 땅이 모두 seat의 땅인지. 맞닿은 땅이 없는 섬은 포위되지 않는다. */
function encircled(ctx, state, seat, b) {
  const around = [...ctx.map.near[b].keys()].filter(i => !ctx.map.nodes[i].sea)
  return !ctx.map.nodes[b].sea && around.length > 0 && around.every(i => state.owner[i] === seat)
}

/** b를 지키는 병력 1명의 전투력. 합동 공격(joint)과 포위 섬멸은 방어 배율을 없앤다. */
function defensePower(ctx, state, seat, b, held, joint = false) {
  const def = state.owner[b], { combat } = ctx.rules, trapped = perk(ctx, state, seat, 'encircle') && encircled(ctx, state, seat, b)
  const base = (joint || trapped ? 1 : combat.defense) * (state.dug[b] ? combat.entrench : 1)
  if (def === NEUTRAL) return base
  // 통신이 끊긴 병력은 기갑과 포병의 지원을 받지 못한다.
  const support = held[def].has(b) ? strength(ctx, state, def, b, b, true) : 1
  return base * support * (state.seats[def].capital === b && !trapped ? combat.capital : 1)
}

/** 병력 n명이 지키는 병력 m명을 칠 때의 결과. ratio는 지키는 쪽 전투력 ÷ 치는 쪽 전투력이다. */
function battle(n, m, ratio) {
  const cost = Math.max(0, Math.ceil(m * ratio - 1e-9))
  return cost >= n ? { win: false, lost: [n, Math.min(m - 1, Math.floor(n / ratio))] } : { win: true, lost: [cost, m] }
}

/** 다리가 없거나 끊긴 강인지 */
const cutOff = (state, link) => link.type === 'river' && !(link.bridge >= 0 && state.bridges[link.bridge].up)

export const commandMap = (ctx, state) => state.seats.map((_, seat) => commanded(ctx, state, seat))

/**
 * 진격을 한 칸씩 계산하는 함수를 만든다. 같은 상황에서 여러 길을 비교할 때 쓴다. 한 번 구한 전투력은 다시 구하지 않는다.
 * advance({ n, heavy }, a, b) → { error } 또는 { own, cleared, def, power, lost, win, n, next }
 * n은 b에 닿은 병력, next는 더 나아갈 때 넘길 상태다. 거기서 멈춰야 하면 next가 null이다.
 * 상태에는 지나온 내 땅의 칸 수(moved), 내 땅을 밟았는지(walked), 진격했는지(out), 1칸을 썼는지(spent), 병력을 절반만 남긴 곳의 수(thin)도 담긴다. 처음에는 비워 둔다.
 * leave는 더 나아갈 때 b에 남기는 병력이다.
 */
export function marcher(ctx, state, seat, held = commandMap(ctx, state)) {
  const { map: { nodes, near }, rules: { march } } = ctx, attack = new Map(), defense = new Map(), size = nodes.length
  const recall = (memo, key, make) => { let v = memo.get(key); if (v === undefined) memo.set(key, v = make()); return v }
  const reach = moveReach(ctx, state, seat), can = Object.fromEntries(['follow', 'ford', 'landing', 'mech'].map(id => [id, perk(ctx, state, seat, id)]))
  return ({ n, heavy, moved = 0, walked = false, out = false, spent = false, thin = 0 }, a, b) => {
    const own = state.owner[b] === seat, cleared = !own && state.cleared[b], error = entryError(ctx, state, seat, a, b)
    if (error) return { error }
    if (own && out) return { error: '진격한 부대는 내 땅으로 돌아올 수 없습니다' }
    if (own && moved >= reach) return { error: `한 번에 ${reach}칸까지 옮길 수 있습니다` }
    if (!own && walked && !(can.follow && moved === 1)) return { error: can.follow ? '내 땅에서 1칸만 옮긴 부대가 이어서 진격할 수 있습니다' : '옮긴 부대는 이번 턴에 진격할 수 없습니다. 맞닿은 곳에서 진격하세요' }
    if (!own && !cleared && spent) return { error: '한 턴에 1칸만 진격합니다. 더 가려면 공군으로 먼저 비워야 합니다' }
    const link = near[a].get(b)
    // 다리가 끊긴 강은 도하, 바다는 상륙함이 있어야 기갑이 건넌다. 못 건너면 그 진격이 끝날 때까지 보병뿐이다.
    if (!can.ford && cutOff(state, link) || !can.landing && (nodes[a].sea || nodes[b].sea)) heavy = false
    if (own) return { own, cleared, lost: [0, 0], win: true, n, next: { n, heavy, moved: moved + 1, walked: walked || !nodes[b].sea, out, spent, thin } }
    const def = state.owner[b], m = state.troops[b]
    const power = [recall(attack, ((a * size) + b) * 2 + heavy, () => strength(ctx, state, seat, a, b, heavy)), recall(defense, b, () => defensePower(ctx, state, seat, b, held))]
    const { win, lost } = battle(n, m, power[1] / power[0])
    if (!win) return { own, cleared, def, power, lost, win, n: 0, next: null }
    n -= lost[0]
    // 기계화 보병은 공군이 비운 곳을 지날 때 절반만 남긴다. 모두 더해 올림하므로 한 곳에는 0명이 남기도 한다.
    const light = cleared && heavy && can.mech, half = k => Math.ceil(k * march.garrison / 2), leave = light ? half(thin + 1) - half(thin) : march.garrison
    const stop = nodes[b].sea || n <= leave || (def !== NEUTRAL && state.seats[def].capital === b)
    return { own, cleared, def, power, lost, win, n, leave, next: stop ? null : { n: n - leave, heavy, moved, walked, out: true, spent: spent || !cleared, thin: thin + light } }
  }
}

/** 진격 상태에서 병력을 뺀 나머지를 나타내는 글자. 같은 곳에 닿아도 이것이 다르면 앞으로 갈 수 있는 곳이나 손실이 다르다. */
export const runKey = ({ heavy, moved = 0, walked = false, out = false, spent = false, thin = 0 }) => [heavy, walked, out, spent, thin % 2].map(Number).join('') + moved

/**
 * 진격 계획. 실행도 이 결과를 그대로 적용하므로 미리 본 결과와 실제 결과가 항상 같다.
 * steps[k] = { to, own, def, power: [공격, 방어], lost: [공격, 방어], win, stay }
 * 공군이 비운 칸에는 cleared: true가 붙는다. power는 병력 1명당 전투력, stay는 그곳에 남는 병력이다. 내 땅을 지나는 칸에는 def와 power가 없다.
 */
export function marchPlan(ctx, state, seat, path, troops, held = commandMap(ctx, state)) {
  const { map } = ctx
  if (!Array.isArray(path) || path.length < 2 || new Set(path).size !== path.length) return { error: '갈 수 없는 길입니다' }
  if (!path.every(i => Number.isInteger(i) && i >= 0 && i < map.nodes.length)) return { error: '맵에 없는 지역입니다' }
  if (state.owner[path[0]] !== seat) return { error: '내 지역에서 출발해야 합니다' }
  if (!held[seat].has(path[0])) return { error: '수도와 통신이 끊긴 병력은 방어만 합니다' }
  if (!Number.isInteger(troops) || troops < 1 || troops > movable(ctx, state, path[0])) return { error: '보낼 수 없는 병력입니다' }
  const steps = [], advance = marcher(ctx, state, seat, held)
  let run = { n: troops, heavy: true }, halted = false
  for (let k = 1; k < path.length; k++) {
    const to = path[k], last = k === path.length - 1
    // 이미 멈췄으면 남은 길은 갈 수 있는 길인지만 확인한다. 병력은 넉넉하다고 본다.
    const { error, own, cleared, def, power, lost, win, n, leave, next } = advance(run, path[k - 1], to)
    if (error) return { error }
    if (map.nodes[to].sea && !last && !own) return { error: '내 함대가 있는 바다만 지나갈 수 있습니다' }
    if (!halted) {
      const go = last ? null : next, stay = own ? (last ? n : 0) : go ? leave : n
      steps.push({ to, own, ...(cleared ? { cleared } : {}), ...(own ? {} : { def, power }), lost, win, stay })
    }
    if (next) run = next
    else { halted = true; run = { ...run, n: 1e9, out: true, spent: run.spent || !cleared } }
  }
  return { steps }
}

/** 합동 공격에 함께할 수 있는 부대 [{ at, troops }]. troops는 보낼 수 있는 가장 많은 병력이다. 바다의 함대는 함께하지 못한다. */
export function joiners(ctx, state, seat, to, held = commanded(ctx, state, seat)) {
  const { nodes, near } = ctx.map
  if (!perk(ctx, state, seat, 'joint') || !near[to] || nodes[to].sea || state.owner[to] === seat) return []
  return [...near[to].keys()].filter(i => !nodes[i].sea && held.has(i) && movable(ctx, state, i) > 0 && !entryError(ctx, state, seat, i, to))
    .map(at => ({ at, troops: movable(ctx, state, at) }))
}

/** 합동 공격의 결과. 병력은 더하고 전투력은 병력 수로 평균을 낸다. 상대는 방어 배율을 받지 못한다. */
export function jointPlan(ctx, state, seat, to, from, held = commandMap(ctx, state)) {
  if (!perk(ctx, state, seat, 'joint')) return { error: '아직 합동 공격을 할 수 없습니다' }
  if (!ctx.map.land.includes(to) || state.owner[to] === seat) return { error: '합동 공격은 상대나 중립 지역에만 합니다' }
  if (!state.troops[to]) return { error: '지키는 병력이 없습니다. 한 부대로 들어가면 됩니다' }
  if (!Array.isArray(from) || from.length < 2 || new Set(from.map(x => x?.at)).size !== from.length) return { error: '맞닿은 부대가 둘 이상 있어야 합니다' }
  const ready = new Map(joiners(ctx, state, seat, to, held[seat]).map(x => [x.at, x.troops]))
  if (!from.every(x => ready.has(x.at))) return { error: '함께 칠 수 없는 부대가 있습니다' }
  if (!from.every(x => Number.isInteger(x.troops) && x.troops >= 1 && x.troops <= ready.get(x.at))) return { error: '보낼 수 없는 병력입니다' }
  const n = sum(from.map(x => x.troops)), ford = perk(ctx, state, seat, 'ford')
  const attack = sum(from.map(x => x.troops * strength(ctx, state, seat, x.at, to, ford || !cutOff(state, ctx.map.near[x.at].get(to))))) / n
  const power = [attack, defensePower(ctx, state, seat, to, held, true)], { win, lost } = battle(n, state.troops[to], power[1] / power[0])
  return { def: state.owner[to], power, lost, win, stay: win ? n - lost[0] : 0 }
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
  // 통신이 끊긴 채 수도를 빼앗겨 진 것이면 까닭을 따로 알린다.
  if (alive.length === 1) return finish(state, alive[0], events.findLast(e => e.type === 'eliminated')?.region === undefined ? 'last' : 'capital', events)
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
  state.moved.fill(false)
  state.sent.fill(false)
  for (const x of state.seats) for (const w of x.wings) w.alert = w.all
  mend(state, seat)
  s.flown = 0
  s.fired = false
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
  renew(ctx, state, state.turn, events)
  const s = state.seats[state.turn], gain = income(ctx, state, state.turn)
  const troops = gain.troops * (state.round === 1 ? ctx.rules.recruit.firstRound : 1) + s.carry
  // 배치를 미루고 쓰지 않은 병력은 이번 충원에 더한다.
  const fresh = Math.floor(troops + 1e-9)
  s.pool += fresh
  s.carry = Math.max(0, troops - fresh)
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

/** 턴을 시작할 때 비행기를 채우고 다시 띄울 수 있게 한다. 통제가 끊긴 비행단은 쉰다. 병력이 없으면 채우지 못하지만, 이번 턴에 병력을 두면 있는 비행기는 바로 뜬다. */
function refreshWings(ctx, state, seat) {
  const s = state.seats[seat], held = commanded(ctx, state, seat), cap = planeCap(ctx, state, seat), refill = ctx.rules.air.refill + (perk(ctx, state, seat, 'reserve') ? ctx.rules.air.reserve : 0)
  for (const w of s.wings) {
    const linked = held.has(w.at)
    if (linked && state.troops[w.at]) w.all = Math.min(cap, isFree(state, seat) ? cap : w.all + refill)
    w.ready = linked ? w.all : 0
    w.alert = w.all
  }
  countUnbuilt(ctx, state, seat)
}

/** 이번 턴에 병력이 드나들지 않은 곳은 방어 진지가 된다. */
function digIn(ctx, state, seat) {
  const can = perk(ctx, state, seat, 'entrench')
  for (const i of holdings(state, seat)) state.dug[i] = can && !ctx.map.nodes[i].sea && !state.moved[i]
}

/** 병력이 드나들어 진지를 떠난다. */
function stir(state, i) { state.moved[i] = true; state.dug[i] = false }

/** 부대가 나갔다. 한 부대가 한 턴에 두 번 공격하지 못하게 적어 둔다. */
function depart(state, seat, i) { stir(state, i); if (!isFree(state, seat)) state.sent[i] = true }

function endTurn(ctx, state, events) {
  digIn(ctx, state, state.turn)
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

/** 세력을 탈락시킨다. 남은 땅은 중립이 되고 병력은 그 자리에 남는다. 바다는 비운다. */
function eliminate(ctx, state, def, events, why = {}) {
  Object.assign(state.seats[def], { alive: false, capital: null, standby: null, pool: 0, carry: 0, wings: [], corps: [], works: [], refuge: null, unbuilt: 0 })
  for (const i of holdings(state, def)) {
    state.owner[i] = NEUTRAL
    state.dug[i] = false
    if (ctx.map.nodes[i].sea) state.troops[i] = 0
  }
  for (const x of state.bridges) if (x.by === def) Object.assign(x, { by: null, left: 0 })
  events.push({ type: 'eliminated', seat: def, ...why })
}

function capture(ctx, state, seat, b, events) {
  const def = state.owner[b], fall = def !== NEUTRAL && state.seats[def].capital === b, home = fall && homeland(ctx, state, def), lost = fall && falls(ctx, state, def, home)
  const cut = fall ? landOf(ctx, holdings(state, def)).length - home.length : 0
  state.owner[b] = seat
  state.cleared[b] = state.dug[b] = false
  if (def !== NEUTRAL) {
    const d = state.seats[def]
    loseWing(state, def, b)
    d.corps = d.corps.filter(i => i !== b)
    if (d.standby === b || fall && !home.includes(d.standby)) d.standby = null
    const left = landOf(ctx, holdings(state, def))
    if (!left.length) eliminate(ctx, state, def, events)
    else if (lost) eliminate(ctx, state, def, events, { region: b, cut })
    // 새 수도를 고르기 전에 통신이 되던 땅을 모두 빼앗겨도 진다.
    else if (d.capital === null && !d.refuge.some(i => state.owner[i] === def)) eliminate(ctx, state, def, events, { region: b, cut: left.length })
    else if (fall) {
      d.capital = d.standby
      d.standby = null
      if (d.capital === null) d.refuge = home.filter(i => i !== b)
      events.push(d.capital === null ? { type: 'capital-lost', seat: def } : { type: 'relocated', seat: def, region: d.capital })
    }
  }
  joinRegion(ctx, state, seat, b)
}

/** 두 지역의 표시 위치 사이의 거리(km) */
const landGap = ({ map }, a, b) => distanceKm(map, map.nodes[a].at, map.nodes[b].at)
/** 시작할 때 수도에서 함께 차지하는 거리(km). 거리를 잴 수 없는 맵에서는 0이다. */
const landReach = ({ map, rules }) => map.geo ? rules.start.land ?? 0 : 0

/** 지금 region을 시작할 곳으로 고르면 함께 차지할 중립 땅. 먼저 정해진 수도와 같거나 더 먼 곳은 빼고, 나중에 고르는 세력에게 더 내줄 수 있다. */
export function startLand(ctx, state, seat, region) {
  const reach = landReach(ctx), rivals = state.seats.flatMap((s, i) => i !== seat && s.capital !== null ? [s.capital] : [])
  if (!reach) return []
  return ctx.map.land.filter(i => {
    const km = landGap(ctx, region, i)
    return i !== region && state.owner[i] === NEUTRAL && km <= reach && rivals.every(c => landGap(ctx, c, i) > km)
  })
}

/** 모두 시작할 곳을 고르면 저마다 수도 둘레의 중립 땅을 차지한다. 가장 가까운 수도가, 거리가 같으면 먼저 고른 세력이 가진다. */
function claimLand(ctx, state, events) {
  const reach = landReach(ctx)
  if (!reach) return
  const seats = state.seats.map((s, seat) => ({ seat, capital: s.capital, regions: [] })).sort((a, b) => order(state, a.seat) - order(state, b.seat))
  for (const i of ctx.map.land) {
    if (state.owner[i] !== NEUTRAL) continue
    const best = seats.map(s => ({ s, km: landGap(ctx, s.capital, i) })).filter(x => x.km <= reach).reduce((a, b) => a && a.km <= b.km ? a : b, null)
    best?.s.regions.push(i)
  }
  for (const { seat, regions } of seats) {
    for (const i of regions) { state.owner[i] = seat; if (state.relay.up[i]) setFresh(state, i, true) }
    events.push({ type: 'claim', seat, regions })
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

/** 산 통신소에 피해를 쌓고, 다 쌓이면 부순다. */
function demolishStation(state, station) {
  if (!station) return
  setHarm(state, station.at, station.broken ? 0 : station.total)
  if (station.broken) { state.relay.up[station.at] = false; state.relay.ruin[station.at] = true; setFresh(state, station.at, false) }
}

/** 다리 일을 한 부대는 이번 턴에 움직이지 못한다. */
function busy(state, seat, i) { if (!isFree(state, seat)) state.tired[i] = state.troops[i] }

/** 깊은 바다로 옮긴 함대를 항모의 비행단이 따라간다. 그곳에 이미 비행단이 있으면 남는다. */
function follow(ctx, state, seat, from, { to, win }, events) {
  const wing = wingAt(state, seat, from), { nodes } = ctx.map
  if (!wing || !win || !nodes[from].sea || !nodes[to].sea || !nodes[to].allow.includes('carrier') || wingAt(state, seat, to)) return
  wing.at = to
  events.push({ type: 'carrier', seat, from, to })
}

const commands = {
  pick(ctx, state, seat, { region }, events) {
    if (state.phase !== 'pick') return '지금은 시작할 곳을 고를 수 없습니다'
    if (!ctx.map.land.includes(region) || state.owner[region] !== NEUTRAL) return '고를 수 없는 지역입니다'
    state.owner[region] = seat
    state.troops[region] = ctx.rules.start.capitalTroops + Math.round(ctx.rules.start.lateTroops * order(state, seat) / (state.seats.length - 1))
    state.seats[seat].capital = region
    events.push({ type: 'pick', seat, region })
    state.turn = (seat + 1) % state.seats.length
    if (order(state, state.turn)) return
    claimLand(ctx, state, events)
    startLines(ctx, state)
    beginTurn(ctx, state, events)
  },
  capital(ctx, state, seat, { region }, events) {
    if (state.phase !== 'capital') return '지금은 수도를 정할 수 없습니다'
    if (!ctx.map.land.includes(region) || state.owner[region] !== seat) return '내 지역이 아닙니다'
    if (!canCapital(ctx, state, seat, region)) return '통신이 끊긴 곳은 수도로 정할 수 없습니다'
    Object.assign(state.seats[seat], { capital: region, refuge: null })
    events.push({ type: 'capital', seat, region })
    muster(ctx, state, events)
  },
  deploy(ctx, state, seat, { region, troops }, events) {
    const s = state.seats[seat]
    const late = state.phase === 'ops' && perk(ctx, state, seat, 'forward')
    if (state.phase !== 'deploy' && !late) return '지금은 배치할 수 없습니다'
    if (!Number.isInteger(region) || !commanded(ctx, state, seat).has(region)) return '수도와 통신이 되는 곳에만 배치할 수 있습니다'
    if (!Number.isInteger(troops) || troops < 1 || troops > s.pool) return '배치할 수 없는 병력입니다'
    state.troops[region] += troops
    s.pool -= troops
    // 작전 중에 배치한 병력은 이번 턴에 움직이지 못한다. 그래야 여러 칸을 이어 가지 못한다.
    if (late) state.tired[region] += troops
    events.push({ type: 'deploy', seat, region, troops })
    if (!s.pool) state.phase = 'ops'
  },
  // 충원 병력을 남긴 채 작전을 시작한다.
  hold(ctx, state, seat, _, events) {
    if (state.phase !== 'deploy') return '지금은 배치를 미룰 수 없습니다'
    if (!perk(ctx, state, seat, 'forward')) return '전방 충원을 연구해야 배치를 미룰 수 있습니다'
    state.phase = 'ops'
    events.push({ type: 'hold', seat, pool: state.seats[seat].pool })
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
    countUnbuilt(ctx, state, seat)
    events.push({ type: 'research', seat, tech, level: next })
  },
  // 비행단을 짓는다. 다음 턴부터 비행기가 들어와 뜬다.
  base(ctx, state, seat, { region }, events) {
    const s = state.seats[seat]
    if (!turnPhases.includes(state.phase)) return '지금은 비행단을 지을 수 없습니다'
    if (!s.unbuilt) return '더 지을 수 있는 비행단이 없습니다'
    if (state.owner[region] === seat && !state.troops[region]) return '병력이 있는 곳에만 비행단을 지을 수 있습니다'
    if (!Number.isInteger(region) || !canBase(ctx, state, seat, region)) return '비행단을 지을 수 없는 곳입니다'
    if (wingAt(state, seat, region)) return '비행단은 한 지역에 하나만 지을 수 있습니다'
    s.unbuilt--
    s.wings.push({ at: region, all: 0, ready: 0, alert: 0 })
    events.push({ type: 'base', seat, region })
  },
  // 통신 공사를 정한다. work는 { type: 'link', from, to } 또는 { type: 'station', region }이다. 다음 내 턴이 시작될 때 끝난다.
  work(ctx, state, seat, { work }, events) {
    if (!turnPhases.includes(state.phase)) return '지금은 통신 공사를 할 수 없습니다'
    if (!['link', 'station'].includes(work?.type)) return '알 수 없는 공사입니다'
    const plan = work.type === 'link' ? { type: 'link', from: work.from, to: work.to } : { type: 'station', region: work.region }, error = workError(ctx, state, seat, plan)
    if (error) return error
    state.seats[seat].works.push(plan)
    events.push({ type: 'work', seat, work: plan })
  },
  // target이 'station'이면 병력 대신 산 통신소를 친다. 포격과 미사일도 같다.
  strike(ctx, state, seat, { kind, from, to, target }, events) {
    if (state.phase !== 'ops') return '지금은 폭격할 수 없습니다'
    const { error, hits, duel, station } = strikePlan(ctx, state, seat, kind, from, to, undefined, target)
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
    }
    demolishStation(state, station)
    events.push({ type: 'strike', seat, kind, from, to, hits, duel, ...(target === 'station' ? { station } : {}) })
  },
  // 포격과 미사일로 비운 곳은 공군이 비운 곳(cleared)이 아니다. 그래서 진격할 때 1칸으로 센다.
  shell(ctx, state, seat, { from, to, target }, events) {
    if (state.phase !== 'ops') return '지금은 포격할 수 없습니다'
    const { error, hit, station } = shellPlan(ctx, state, seat, from, to, undefined, target)
    if (error) return error
    if (hit) state.troops[to] = hit.left
    demolishStation(state, station)
    busy(state, seat, from)
    events.push({ type: 'shell', seat, from, to, ...(station ? { station } : { hit }) })
  },
  missile(ctx, state, seat, { to, target }, events) {
    if (state.phase !== 'ops') return '지금은 미사일을 쏠 수 없습니다'
    const { error, from, hit, station } = missilePlan(ctx, state, seat, to, undefined, target)
    if (error) return error
    if (hit) state.troops[to] = hit.left
    demolishStation(state, station)
    state.seats[seat].fired = !isFree(state, seat)
    events.push({ type: 'missile', seat, from, to, ...(station ? { station } : { hit }) })
  },
  joint(ctx, state, seat, { to, from }, events) {
    if (state.phase !== 'ops') return '지금은 부대를 움직일 수 없습니다'
    const { error, def, power, lost, win, stay } = jointPlan(ctx, state, seat, to, from)
    if (error) return error
    const units = from.map(({ at, troops }) => ({ at, troops }))
    for (const { at, troops } of units) { state.troops[at] -= troops; depart(state, seat, at) }
    events.push({ type: 'battle', seat, to, def, power, lost, win, stay, from: units })
    state.troops[to] = win ? stay : state.troops[to] - lost[1]
    if (win) {
      capture(ctx, state, seat, to, events)
      stir(state, to)
      if (!isFree(state, seat)) state.tired[to] = stay
    }
    checkVictory(ctx, state, events)
  },
  march(ctx, state, seat, { path, troops }, events) {
    if (state.phase !== 'ops') return '지금은 부대를 움직일 수 없습니다'
    const { error, steps } = marchPlan(ctx, state, seat, path, troops)
    if (error) return error
    state.troops[path[0]] -= troops
    depart(state, seat, path[0])
    for (const step of steps) {
      const { to, own, win, stay, lost } = step
      if (own) state.troops[to] += stay
      else {
        events.push({ type: 'battle', seat, ...step })
        // 이 진격으로 상대가 탈락해 비운 바다에서는 줄일 병력이 없다.
        state.troops[to] = win ? stay : Math.max(0, state.troops[to] - lost[1])
        if (win) capture(ctx, state, seat, to, events)
      }
      if ((own || win) && !isFree(state, seat)) state.tired[to] += stay
      if ((own || win) && stay) stir(state, to)
    }
    follow(ctx, state, seat, path[0], steps.at(-1), events)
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
    Object.assign(bridge, { by: seat, left: perk(ctx, state, seat, 'repair') ? 1 : ctx.rules.bridge.rebuildTurns })
    busy(state, seat, at)
    events.push({ type: 'rebuild', seat, bridge: id })
  },
  standby(ctx, state, seat, { region }, events) {
    const s = state.seats[seat]
    if (state.phase !== 'ops') return '지금은 임시 수도를 정할 수 없습니다'
    if (!ctx.map.land.includes(region) || !commanded(ctx, state, seat).has(region)) return '수도와 통신이 되는 지역이어야 합니다'
    if (region === s.capital || region === s.standby) return '이미 수도나 임시 수도입니다'
    const old = s.standby
    s.standby = region
    moveStandby(ctx, state, seat, old)
    events.push({ type: 'standby', seat, region })
  },
  // 아래 셋은 샌드박스에서만 쓴다.
  wings(ctx, state, seat, { region, count }, events) {
    if (state.phase !== 'ops') return '지금은 비행단을 바꿀 수 없습니다'
    // 있는 비행단을 빼는 것은 병력이 없어도 된다.
    const removing = count === 0 && isFree(state, seat) && !!wingAt(state, seat, region)
    if (!removing && state.owner[region] === seat && !state.troops[region]) return '병력이 있는 곳에만 비행단을 지을 수 있습니다'
    if (!removing && !canWing(ctx, state, seat, region)) return '비행단을 둘 수 없는 곳입니다'
    if (count !== 0 && count !== 1) return '비행단은 한 지역에 하나만 둘 수 있습니다'
    const s = state.seats[seat]
    loseWing(state, seat, region)
    if (count) s.wings.push(fullWing(ctx, state, seat, region))
    events.push({ type: 'wings', seat, region, count })
  },
  troops(ctx, state, seat, { region, troops }, events) {
    if (state.phase !== 'ops') return '지금은 병력을 바꿀 수 없습니다'
    if (!canFill(ctx, state, seat, region)) return '병력을 바꿀 수 없는 곳입니다'
    if (!Number.isInteger(troops) || troops < 1 || troops > MAX_FILL) return `병력은 1명부터 ${MAX_FILL.toLocaleString('ko-KR')}명까지 정할 수 있습니다`
    state.troops[region] = troops
    state.cleared[region] = false
    if (state.owner[region] === seat) stir(state, region)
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

/**
 * 이 명령으로 통신이 끊긴 세력을 알린다. region은 까닭이 된 곳이고 how는 taken(빼앗김), broken(통신소 파괴), jam(전자전)이다.
 * 수도를 빼앗긴 세력은 그 사건으로 알리므로 뺀다.
 */
function cutEvents(ctx, before, after, seat, events) {
  const taken = events.flatMap(e => e.type === 'battle' && e.win ? [e.to] : e.type === 'take' ? [e.region] : []), broken = events.flatMap(e => e.station?.broken ? [e.to] : [])
  const sunk = events.some(e => e.type === 'strike' && e.hits.some(h => !h.left && ctx.map.nodes[h.at].sea)), learned = events.some(e => e.type === 'research') && perk(ctx, after, seat, 'sever') !== perk(ctx, before, seat, 'sever')
  if (!taken.length && !broken.length && !sunk && !learned) return []
  return lostLinks(ctx, before, after, seat).map(x => {
    const lost = taken.filter(i => before.owner[i] === x.seat), [region = null] = [...broken, ...lost.filter(i => before.relay.up[i]), ...lost, ...taken]
    return { type: 'severed', seat: x.seat, by: seat, region, how: broken.length ? 'broken' : lost.length ? 'taken' : 'jam', count: x.count }
  })
}

export function apply(ctx, state, seat, cmd) {
  if (state.phase === 'over') return { error: '이미 끝난 게임입니다' }
  if (seat !== state.turn) return { error: '내 차례가 아닙니다' }
  if (!cmd || !Object.hasOwn(commands, cmd.type)) return { error: '알 수 없는 명령입니다' }
  const draft = structuredClone(state), events = []
  const error = commands[cmd.type](ctx, draft, seat, cmd, events)
  if (error) return { error }
  if (draft.phase !== 'over') events.push(...cutEvents(ctx, state, draft, seat, events))
  return { state: draft, events }
}
