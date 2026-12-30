// 게임 규칙 엔진. 화면이나 통신과 따로 돌아가고 운이 없다. 같은 상태에 같은 명령을 내리면 결과도 늘 같다.
//   ctx   = createContext({ map, rules, options })   바뀌지 않는 것
//   state = JSON으로 저장 가능한 값                   바뀌는 것
//   apply(ctx, state, seat, cmd) → { state, events } 또는 { error }
import { compileMap, distances, mergeRules } from './map.js'

export const NEUTRAL = -1
const sum = list => list.reduce((a, b) => a + b, 0)

/**
 * 시작 전에 플레이어가 고르는 설정. scenario에는 true(첫 번째 권장 시나리오), false, 시나리오 id를 쓴다.
 * first에는 먼저 움직이는 자리 번호를 쓴다. 나머지는 그다음 번호부터 차례로 움직인다.
 * sandbox에는 샌드박스로 하는 자리 번호를 쓴다. 그 자리에는 충원, 작전, 연구 점수, 통제의 제한이 없다.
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
    format: 'hop-state/2', map: `${map.id}@${map.rev}`, rules: rules.id, options,
    phase: 'pick', round: 1, turn: options.first, opsLeft: 0, winner: null, reason: null,
    owner: map.nodes.map(() => NEUTRAL),
    troops: map.nodes.map(n => n.sea ? 0 : n.garrison ?? rules.start.neutralTroops),
    tired: map.nodes.map(() => 0),     // 이번 턴에 이미 움직인 병력
    loose: map.nodes.map(() => false), // 수도를 잃어 통제가 끊긴 잔류 세력
    bridges: map.bridges.map(() => ({ up: true, by: null, left: 0 })),
    seats: Array.from({ length: count }, (_, i) => ({
      name: scenario?.factions[i].name ?? `세력 ${i + 1}`, alive: true, capital: null, standby: null,
      pool: 0, carry: 0, points: 0, tech: [], ban: [...map.ban], wings: []
    }))
  }
  if (!scenario) return state
  scenario.factions.forEach((f, seat) => {
    Object.assign(state.seats[seat], {
      capital: at(f.capital), standby: f.standby ? at(f.standby) : null, points: f.points ?? 0,
      tech: options.tech ? [...(f.tech ?? [])] : [], ban: [...map.ban, ...(f.ban ?? [])]
    })
    for (const [id, troops] of Object.entries(f.holds)) { state.owner[at(id)] = seat; state.troops[at(id)] = troops }
  })
  for (const ends of scenario.bridgesDown ?? []) state.bridges[map.near[at(ends[0])].get(at(ends[1])).bridge].up = false
  beginTurn(ctx, state, [])
  return state
}

/** 샌드박스로 하는 자리인지 */
export const isFree = (state, seat) => state.options.sandbox === seat

// ── 기술과 자격 ─────────────────────────────────────────

/** 기술을 연구했는지. 전투력 보너스를 매길 때 쓴다. 기술을 끈 게임에는 보너스도 없다. */
export const has = (state, seat, tech) => state.options.tech && state.seats[seat].tech.includes(tech)

/** 해도 되는지. 기술을 끈 게임에서는 맵 제작자가 금지한 것만 막힌다. */
export function can(state, seat, tech) {
  const s = state.seats[seat]
  return !s.ban.includes(tech) && (!state.options.tech || s.tech.includes(tech))
}

export function researchError(ctx, state, seat, tech) {
  const t = Object.hasOwn(ctx.rules.tech, tech) && ctx.rules.tech[tech], s = state.seats[seat]
  if (!t) return '없는 기술입니다'
  if (!state.options.tech) return '기술을 끄고 시작한 게임입니다'
  if (!state.options.air && (tech === 'air' || tech === 'carrier')) return '공군을 끄고 시작한 게임입니다'
  if (s.ban.includes(tech)) return '이 세력은 연구할 수 없는 기술입니다'
  if (s.tech.includes(tech)) return '이미 연구한 기술입니다'
  if (isFree(state, seat)) return null
  const need = t.needs.find(n => !s.tech.includes(n))
  if (need) return `${ctx.rules.tech[need].name} 기술을 먼저 연구해야 합니다`
  if (highlandsHeld(ctx, state, seat) < (t.holdHighland ?? 0)) return `고지를 ${t.holdHighland}곳 이상 확보해야 합니다`
  if (s.points < t.cost) return '연구 점수가 모자랍니다'
  return null
}

const highlandsHeld = (ctx, state, seat) => [...commanded(ctx, state, seat)].filter(i => ctx.map.nodes[i].highland).length

// ── 조회 ────────────────────────────────────────────────

export const holdings = (state, seat) => state.owner.flatMap((o, i) => o === seat ? [i] : [])

/**
 * 중앙의 통제를 받는 곳. 수도나 준비한 임시 수도에서 내 땅과 내 바다로 이어져 있고 잔류 세력이 아니어야 한다.
 * 그래서 수도가 포위되어도 임시 수도를 준비했으면 나머지 땅은 계속 싸운다.
 * 통제 밖의 병력은 제자리 방어만 하고, 충원·연구·영토 계산에서 빠진다.
 * 지휘 통신망이 있으면 떨어져 있어도 모두 통제한다.
 */
export function commanded(ctx, state, seat) {
  const mine = holdings(state, seat), { capital, standby } = state.seats[seat]
  if (has(state, seat, 'network') || isFree(state, seat)) return new Set(mine)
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

export function opsPerTurn({ map, rules: { ops } }) {
  return Math.min(ops.max, Math.max(ops.min, 1 + Math.ceil(map.land.length / ops.regionsPerOp)))
}

export function wingCap(ctx, state, seat) {
  const { air } = ctx.rules
  if (!state.options.air || !can(state, seat, 'air')) return 0
  const industry = sum(landOf(ctx, commanded(ctx, state, seat)).map(i => ctx.map.nodes[i].industry))
  return Math.min(air.maxWings, 1 + Math.floor(industry / air.industryPerWing))
}

/** 비행대를 둘 수 있는 곳: 통제하는 지역, 또는 항모를 띄울 수 있는 내 바다 */
export function canBase(ctx, state, seat, i, held = commanded(ctx, state, seat)) {
  const n = ctx.map.nodes[i]
  return held.has(i) && (!n.sea || (n.allow.includes('carrier') && can(state, seat, 'carrier')))
}

/** 이번 턴에 움직인 병력을 뺀, 지금 출발할 수 있는 최대 병력 */
export function movable({ rules }, state, i) {
  return Math.max(0, state.troops[i] - Math.max(rules.march.garrison, state.tired[i]))
}

/** 샌드박스에서 한곳에 둘 수 있는 병력 */
export const MAX_FILL = 999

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

function wingsOver(ctx, state, seat, target) {
  return state.seats[seat].wings.filter(w => w.at !== null && ctx.map.dist[w.at][target] <= ctx.rules.air.range).length
}

/** 병력 1명의 전투력. 공격과 방어를 같은 기준으로 매긴다. heavy는 기갑이 함께 가는지를 뜻한다. */
export function strength(ctx, state, seat, from, target, heavy) {
  const { map: { nodes }, rules: { combat } } = ctx
  let power = 1 + combat.airPerWing * Math.min(combat.airMax, wingsOver(ctx, state, seat, target))
  if (nodes[target].sea) return power * (nodes[target].allow.includes('carrier') && can(state, seat, 'carrier') ? combat.carrier : 1)
  if (heavy && has(state, seat, 'armor')) power *= combat.armor
  if (nodes[from].highland && has(state, seat, 'artillery')) power *= combat.artilleryOnHighland
  return power
}

function defensePower(ctx, state, b, held) {
  const def = state.owner[b], { combat } = ctx.rules
  if (def === NEUTRAL) return combat.defense
  // 잔류 세력과 고립된 병력은 기갑·포병·공군의 지원을 받지 못한다.
  const support = held[def].has(b) ? strength(ctx, state, def, b, b, true) : 1
  return combat.defense * support * (state.seats[def].capital === b ? combat.capital : 1)
}

export const commandMap = (ctx, state) => state.seats.map((_, seat) => commanded(ctx, state, seat))

/**
 * 진격을 한 칸씩 계산하는 함수를 만든다. 같은 상황에서 여러 길을 비교할 때 쓴다. 한 번 구한 전투력은 다시 구하지 않는다.
 * advance({ n, heavy }, a, b) → { error } 또는 { own, def, power, lost, win, n, next }
 * n은 b에 닿은 병력, next는 더 나아갈 때의 { n, heavy }다. 거기서 멈춰야 하면 next가 null이다.
 */
export function marcher(ctx, state, seat, held = commandMap(ctx, state)) {
  const { map: { nodes, near }, rules: { march } } = ctx, attack = new Map(), defense = new Map(), size = nodes.length
  const recall = (memo, key, make) => { let v = memo.get(key); if (v === undefined) memo.set(key, v = make()); return v }
  return ({ n, heavy }, a, b) => {
    const error = entryError(ctx, state, seat, a, b)
    if (error) return { error }
    const link = near[a].get(b)
    // 다리가 끊긴 강은 보병만 건넌다. 그 진격이 끝날 때까지 기갑은 따라오지 못한다.
    if (link.type === 'river' && !(link.bridge >= 0 && state.bridges[link.bridge].up)) heavy = false
    if (state.owner[b] === seat) return { own: true, lost: [0, 0], win: true, n, next: { n, heavy } }
    const def = state.owner[b], m = state.troops[b]
    const power = [recall(attack, ((a * size) + b) * 2 + heavy, () => strength(ctx, state, seat, a, b, heavy)), recall(defense, b, () => defensePower(ctx, state, b, held))]
    const ratio = power[1] / power[0], cost = Math.ceil(m * ratio - 1e-9)
    if (cost >= n) return { own: false, def, power, lost: [n, Math.min(m - 1, Math.floor(n / ratio))], win: false, n: 0, next: null }
    n -= cost
    const stop = nodes[b].sea || n <= march.garrison || (def !== NEUTRAL && state.seats[def].capital === b)
    return { own: false, def, power, lost: [cost, m], win: true, n, next: stop ? null : { n: n - march.garrison, heavy } }
  }
}

/**
 * 진격 계획. 실행도 이 결과를 그대로 적용하므로 미리 본 결과와 실제 결과가 항상 같다.
 * steps[k] = { to, own, def, power: [공격, 방어], lost: [공격, 방어], win, stay }
 * power는 병력 1명당 전투력, stay는 그곳에 남는 병력이다. 내 땅을 지나는 칸에는 def와 power가 없다.
 */
export function marchPlan(ctx, state, seat, path, troops, held = commandMap(ctx, state)) {
  const { map, rules: { march } } = ctx
  if (!Array.isArray(path) || path.length < 2 || new Set(path).size !== path.length) return { error: '갈 수 없는 길입니다' }
  if (!path.every(i => Number.isInteger(i) && i >= 0 && i < map.nodes.length)) return { error: '맵에 없는 지역입니다' }
  if (path.length - 1 > march.reach) return { error: `한 번에 ${march.reach}칸까지 갈 수 있습니다` }
  if (state.owner[path[0]] !== seat) return { error: '내 지역에서 출발해야 합니다' }
  if (!held[seat].has(path[0])) return { error: '수도와 끊긴 병력은 방어만 합니다' }
  if (!Number.isInteger(troops) || troops < 1 || troops > movable(ctx, state, path[0])) return { error: '보낼 수 없는 병력입니다' }
  const steps = [], advance = marcher(ctx, state, seat, held)
  let run = { n: troops, heavy: true }
  for (let k = 1; k < path.length; k++) {
    const to = path[k], last = k === path.length - 1
    const { error, own, def, power, lost, win, n, next } = advance(run ?? { n: 1, heavy: false }, path[k - 1], to)
    if (error) return { error }
    if (map.nodes[to].sea && !last && !own) return { error: '내 함대가 있는 바다만 지나갈 수 있습니다' }
    if (!run) continue // 이미 멈췄다. 남은 길은 갈 수 있는 길인지만 확인한다.
    run = last ? null : next
    const stay = own ? (last ? n : 0) : run ? march.garrison : n
    steps.push({ to, own, ...(own ? {} : { def, power }), lost, win, stay })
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
  state.opsLeft = opsPerTurn(ctx)
  state.tired.fill(0)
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

/** 기지를 잃은 비행대는 대기로 돌아오고, 산업이 늘면 비행대도 늘어난다. */
function refreshWings(ctx, state, seat) {
  const s = state.seats[seat], held = commanded(ctx, state, seat)
  s.wings = Array.from({ length: wingCap(ctx, state, seat) }, (_, i) => {
    const at = s.wings[i]?.at ?? null
    return { at: at !== null && canBase(ctx, state, seat, at, held) ? at : null, moved: false }
  })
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

function useOp(ctx, state, events) {
  if (isFree(state, state.turn)) return
  if (!--state.opsLeft) endTurn(ctx, state, events)
}

function capture(ctx, state, seat, b, events) {
  const def = state.owner[b]
  state.owner[b] = seat
  state.loose[b] = false
  if (def === NEUTRAL) return
  const d = state.seats[def]
  for (const w of d.wings) if (w.at === b) w.at = null
  if (d.standby === b) d.standby = null
  if (!holdings(state, def).some(i => !ctx.map.nodes[i].sea)) {
    Object.assign(d, { alive: false, capital: null, standby: null, pool: 0, carry: 0, wings: [] })
    for (const i of holdings(state, def)) { state.owner[i] = NEUTRAL; state.troops[i] = 0 }
    events.push({ type: 'eliminated', seat: def })
  } else if (d.capital === b) {
    d.capital = d.standby
    d.standby = null
    if (d.capital !== null) return events.push({ type: 'relocated', seat: def, region: d.capital })
    // 준비한 임시 수도가 없으면 남은 병력은 모두 잔류 세력이 된다. 지휘 통신망이 있으면 흩어지지 않는다.
    if (!has(state, def, 'network') && !isFree(state, def)) for (const i of holdings(state, def)) state.loose[i] = true
    events.push({ type: 'capital-lost', seat: def })
  }
}

const turnPhases = ['deploy', 'ops']

function bridgeAt(ctx, state, seat, link) {
  const [a, b] = Array.isArray(link) && link.every(Number.isInteger) ? link : [], id = ctx.map.near[a]?.get(b)?.bridge ?? -1
  if (id < 0) return { error: '다리가 없는 곳입니다' }
  const held = commanded(ctx, state, seat)
  return held.has(a) || held.has(b) ? { id, bridge: state.bridges[id] } : { error: '다리 한쪽을 차지하고 있어야 합니다' }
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
    if (!order(state, state.turn)) beginTurn(ctx, state, events)
  },
  capital(ctx, state, seat, { region }, events) {
    if (state.phase !== 'capital') return '지금은 수도를 정할 수 없습니다'
    if (!ctx.map.land.includes(region) || state.owner[region] !== seat) return '내 지역이 아닙니다'
    state.seats[seat].capital = region
    // 새 수도와 바로 옆의 내 땅만 다시 통제한다. 나머지는 병력을 보내 되찾아야 한다.
    for (const i of holdings(state, seat)) if (ctx.map.dist[region][i] <= ctx.rules.command.afterFall) state.loose[i] = false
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
  research(ctx, state, seat, { tech }, events) {
    if (!turnPhases.includes(state.phase)) return '지금은 연구할 수 없습니다'
    const error = researchError(ctx, state, seat, tech)
    if (error) return error
    const s = state.seats[seat]
    if (!isFree(state, seat)) s.points -= ctx.rules.tech[tech].cost
    s.tech.push(tech)
    if (tech === 'network') for (const i of holdings(state, seat)) state.loose[i] = false
    if (tech === 'air') refreshWings(ctx, state, seat)
    events.push({ type: 'research', seat, tech })
  },
  air(ctx, state, seat, { wing, region }, events) {
    const w = Number.isInteger(wing) ? state.seats[seat].wings[wing] : undefined
    if (!turnPhases.includes(state.phase)) return '지금은 비행대를 옮길 수 없습니다'
    if (!w) return '없는 비행대입니다'
    if (w.moved) return '비행대는 한 턴에 한 번만 옮길 수 있습니다'
    if (!Number.isInteger(region) || !canBase(ctx, state, seat, region)) return '비행대를 둘 수 없는 곳입니다'
    Object.assign(w, { at: region, moved: !isFree(state, seat) })
    events.push({ type: 'air', seat, wing, region })
  },
  march(ctx, state, seat, { path, troops }, events) {
    if (state.phase !== 'ops') return '지금은 작전을 할 수 없습니다'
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
    if (state.phase !== 'over') useOp(ctx, state, events)
  },
  demolish(ctx, state, seat, { link }, events) {
    if (state.phase !== 'ops') return '지금은 작전을 할 수 없습니다'
    const { error, id, bridge } = bridgeAt(ctx, state, seat, link)
    if (error) return error
    if (!bridge.up) return '이미 끊긴 다리입니다'
    Object.assign(bridge, { up: false, by: null, left: 0 })
    events.push({ type: 'bridge', bridge: id, up: false })
    useOp(ctx, state, events)
  },
  rebuild(ctx, state, seat, { link }, events) {
    if (state.phase !== 'ops') return '지금은 작전을 할 수 없습니다'
    const { error, id, bridge } = bridgeAt(ctx, state, seat, link)
    if (error) return error
    if (bridge.up) return '끊기지 않은 다리입니다'
    if (bridge.by !== null) return '이미 복구 중인 다리입니다'
    if (isFree(state, seat)) {
      bridge.up = true
      return void events.push({ type: 'bridge', bridge: id, up: true })
    }
    Object.assign(bridge, { by: seat, left: ctx.rules.bridge.rebuildTurns })
    events.push({ type: 'rebuild', seat, bridge: id })
    useOp(ctx, state, events)
  },
  standby(ctx, state, seat, { region }, events) {
    const s = state.seats[seat]
    if (state.phase !== 'ops') return '지금은 작전을 할 수 없습니다'
    if (!ctx.map.land.includes(region) || !commanded(ctx, state, seat).has(region)) return '수도와 이어진 지역이어야 합니다'
    if (region === s.capital || region === s.standby) return '이미 수도나 임시 수도입니다'
    s.standby = region
    events.push({ type: 'standby', seat, region })
    useOp(ctx, state, events)
  },
  // 아래 둘은 샌드박스에서만 쓴다.
  troops(ctx, state, seat, { region, troops }, events) {
    if (state.phase !== 'ops') return '지금은 병력을 바꿀 수 없습니다'
    if (!canFill(ctx, state, seat, region)) return '병력을 바꿀 수 없는 곳입니다'
    if (!Number.isInteger(troops) || troops < 1 || troops > MAX_FILL) return `병력은 1명부터 ${MAX_FILL}명까지 정할 수 있습니다`
    state.troops[region] = troops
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
