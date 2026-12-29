// 게임 규칙 엔진. 화면·네트워크·시계를 모르고, 운도 없다. 같은 상태와 명령이면 결과가 늘 같다.
//   ctx   = createContext({ map, rules, options })   바뀌지 않는 것
//   state = JSON으로 저장 가능한 값                   바뀌는 것
//   apply(ctx, state, seat, cmd) → { state, events } 또는 { error }
import { compileMap, distances, mergeRules } from './map.js'

export const NEUTRAL = -1
const sum = list => list.reduce((a, b) => a + b, 0)

/** 시작 전에 플레이어가 켜고 끄는 것. scenario는 true(첫 권장 시나리오), false, 시나리오 id 중 하나다. */
export const defaultOptions = { tech: true, air: true, scenario: false }

export function createContext({ map, rules, options }) {
  const compiled = compileMap(map, rules), opt = { ...defaultOptions, ...options }
  const scenario = opt.scenario === false ? null
    : compiled.scenarios.find(s => opt.scenario === true || s.id === opt.scenario)
  if (scenario === undefined) throw new Error('이 맵에 없는 시나리오다')
  return {
    map: compiled, scenario, options: { tech: opt.tech, air: opt.air, scenario: scenario?.id ?? false },
    rules: mergeRules(mergeRules(rules, map.rules), scenario?.rules)
  }
}

export function createGame(ctx, { seats } = {}) {
  const { map, rules, scenario, options } = ctx
  const count = scenario ? scenario.factions.length : seats
  if (!Number.isInteger(count) || count < 2 || count > map.land.length || (scenario && seats !== undefined && seats !== count)) throw new Error('세력 수가 잘못됐다')
  const at = id => map.index.get(id)
  const state = {
    format: 'hop-state/2', map: `${map.id}@${map.rev}`, rules: rules.id, options,
    phase: 'pick', round: 1, turn: 0, opsLeft: 0, winner: null, reason: null,
    owner: map.nodes.map(() => NEUTRAL),
    troops: map.nodes.map(n => n.sea ? 0 : n.garrison ?? rules.start.neutralTroops),
    tired: map.nodes.map(() => 0),     // 이번 턴에 이미 움직인 병력
    loose: map.nodes.map(() => false), // 수도를 잃어 중앙의 통제가 끊긴 잔류 세력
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

// ── 기술과 자격 ─────────────────────────────────────────

/** 기술을 실제로 가졌는가. 전투력 보너스에 쓴다. 기술 요소를 끄면 보너스도 없다. */
export const has = (state, seat, tech) => state.options.tech && state.seats[seat].tech.includes(tech)

/** 할 자격이 있는가. 기술 요소를 끄면 맵 제작자가 금지한 것만 막힌다. */
export function can(state, seat, tech) {
  const s = state.seats[seat]
  return !s.ban.includes(tech) && (!state.options.tech || s.tech.includes(tech))
}

export function researchError(ctx, state, seat, tech) {
  const t = Object.hasOwn(ctx.rules.tech, tech) && ctx.rules.tech[tech], s = state.seats[seat]
  if (!t) return '없는 기술이다'
  if (!state.options.tech) return '기술 요소를 끈 게임이다'
  if (!state.options.air && (tech === 'air' || tech === 'carrier')) return '공군을 끈 게임이다'
  if (s.ban.includes(tech)) return '이 맵에서 가질 수 없는 기술이다'
  if (s.tech.includes(tech)) return '이미 가진 기술이다'
  if (t.needs.some(n => !s.tech.includes(n))) return '먼저 필요한 기술이 있다'
  if (highlandsHeld(ctx, state, seat) < (t.holdHighland ?? 0)) return '고지를 확보해야 한다'
  if (s.points < t.cost) return '연구 점수가 모자란다'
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
  if (has(state, seat, 'network')) return new Set(mine)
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

// ── 진격과 전투 ─────────────────────────────────────────

/** a에서 b로 들어갈 자격. 시간이나 병력을 더 쓰게 하지 않고, 되는지 안 되는지만 정한다. */
export function entryError(ctx, state, seat, a, b) {
  const link = ctx.map.near[a].get(b), n = ctx.map.nodes[b]
  if (!link) return '이어지지 않은 곳이다'
  if (state.owner[b] === seat) return null
  if (n.sea) {
    if (state.seats[seat].ban.includes('navy')) return '해군을 가질 수 없는 세력이다'
    if (!n.allow.includes('submarine') && !(n.allow.includes('carrier') && can(state, seat, 'carrier'))) return '이 바다에 띄울 수 있는 전력이 없다'
  }
  if ((n.highland || link.type === 'pass') && !canTakeHighland(state, seat)) return '고지를 점령하려면 통신이나 화력 기술이 필요하다'
  return null
}

function canTakeHighland(state, seat) {
  if (!state.options.tech) return !(state.seats[seat].ban.includes('signals') && state.seats[seat].ban.includes('artillery'))
  return has(state, seat, 'signals') || has(state, seat, 'artillery')
}

function wingsOver(ctx, state, seat, target) {
  return state.seats[seat].wings.filter(w => w.at !== null && ctx.map.dist[w.at][target] <= ctx.rules.air.range).length
}

/** 병력 1명의 전투력. 공격과 방어에 같은 기준을 쓴다. heavy는 기갑이 함께 갈 수 있는지다. */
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
  // 잔류 세력과 고립된 병력은 기갑·포병·공군의 지원 없이 버틴다.
  const support = held[def].has(b) ? strength(ctx, state, def, b, b, true) : 1
  return combat.defense * support * (state.seats[def].capital === b ? combat.capital : 1)
}

export const commandMap = (ctx, state) => state.seats.map((_, seat) => commanded(ctx, state, seat))

/**
 * 진격 계획. 실행도 이 결과를 그대로 적용하므로 미리 본 결과와 실제 결과가 항상 같다.
 * steps[k] = { to, own, def, power: [공격, 방어], lost: [공격, 방어], win, stay }
 * power는 병력 1명당 전투력, stay는 그곳에 남는 병력이다. 내 땅을 지나는 칸에는 def와 power가 없다.
 */
export function marchPlan(ctx, state, seat, path, troops, held = commandMap(ctx, state)) {
  const { map, rules: { march } } = ctx
  if (!Array.isArray(path) || path.length < 2 || new Set(path).size !== path.length) return { error: '경로가 잘못됐다' }
  if (!path.every(i => Number.isInteger(i) && i >= 0 && i < map.nodes.length)) return { error: '없는 지역이다' }
  if (path.length - 1 > march.reach) return { error: `한 번에 ${march.reach}칸까지 간다` }
  if (state.owner[path[0]] !== seat) return { error: '내 지역에서 출발해야 한다' }
  if (!held[seat].has(path[0])) return { error: '중앙의 통제가 끊긴 병력은 방어만 한다' }
  if (!Number.isInteger(troops) || troops < 1 || troops > movable(ctx, state, path[0])) return { error: '병력 수가 잘못됐다' }
  const steps = []
  let n = troops, heavy = true, stopped = false
  for (let k = 1; k < path.length; k++) {
    const a = path[k - 1], b = path[k], last = k === path.length - 1, own = state.owner[b] === seat, link = map.near[a].get(b)
    const error = entryError(ctx, state, seat, a, b)
    if (error) return { error }
    if (map.nodes[b].sea && !last && !own) return { error: '제해권이 있는 바다만 지나갈 수 있다' }
    if (stopped) continue
    // 다리가 끊긴 강은 보병만 건넌다. 그 진격이 끝날 때까지 기갑은 따라오지 못한다.
    if (link.type === 'river' && !(link.bridge >= 0 && state.bridges[link.bridge].up)) heavy = false
    if (own) { steps.push({ to: b, own, lost: [0, 0], win: true, stay: last ? n : 0 }); continue }
    const def = state.owner[b], m = state.troops[b]
    const power = [strength(ctx, state, seat, a, b, heavy), defensePower(ctx, state, b, held)], ratio = power[1] / power[0]
    const cost = Math.ceil(m * ratio - 1e-9), win = cost < n
    if (!win) {
      steps.push({ to: b, own, def, power, lost: [n, Math.min(m - 1, Math.floor(n / ratio))], win, stay: 0 })
      stopped = true
      continue
    }
    n -= cost
    const capital = def !== NEUTRAL && state.seats[def].capital === b
    stopped = last || capital || n <= march.garrison
    steps.push({ to: b, own, def, power, lost: [cost, m], win, stay: stopped ? n : march.garrison })
    n -= march.garrison
  }
  return { steps }
}

/** 한 세력에게 보여 줄 상태. 전장의 안개를 넣는다면 여기서 가린다. */
export const viewFor = state => structuredClone(state)

// ── 진행 ────────────────────────────────────────────────

function finish(state, winner, reason, events) {
  Object.assign(state, { phase: 'over', winner, reason })
  events.push({ type: 'over', winner, reason })
}

function checkVictory(ctx, state, events) {
  const alive = state.seats.flatMap((s, i) => s.alive ? [i] : [])
  if (alive.length === 1) return finish(state, alive[0], 'last', events)
  const goal = Math.ceil(ctx.map.land.length * ctx.rules.victory.share)
  const seat = alive.find(s => landOf(ctx, commanded(ctx, state, s)).length >= goal)
  if (seat !== undefined) finish(state, seat, 'share', events)
}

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
  s.pool = Math.floor(gain.troops + s.carry + 1e-9)
  s.carry = Math.max(0, gain.troops + s.carry - s.pool)
  s.points += gain.points
  refreshWings(ctx, state, state.turn)
  state.phase = 'deploy'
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
    if (state.turn === 0) state.round++
  } while (!state.seats[state.turn].alive)
  if (state.round > ctx.rules.victory.maxRounds) {
    state.round = ctx.rules.victory.maxRounds
    const alive = state.seats.flatMap((s, i) => s.alive ? [i] : [])
    const score = s => landOf(ctx, commanded(ctx, state, s)).length
    return finish(state, alive.reduce((best, s) => score(s) > score(best) ? s : best), 'rounds', events)
  }
  beginTurn(ctx, state, events)
}

function useOp(ctx, state, events) {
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
    if (!has(state, def, 'network')) for (const i of holdings(state, def)) state.loose[i] = true
    events.push({ type: 'capital-lost', seat: def })
  }
}

const turnPhases = ['deploy', 'ops']

function bridgeAt(ctx, state, seat, link) {
  const [a, b] = Array.isArray(link) && link.every(Number.isInteger) ? link : [], id = ctx.map.near[a]?.get(b)?.bridge ?? -1
  if (id < 0) return { error: '다리가 없는 곳이다' }
  const held = commanded(ctx, state, seat)
  return held.has(a) || held.has(b) ? { id, bridge: state.bridges[id] } : { error: '다리의 한쪽을 통제해야 한다' }
}

const commands = {
  pick(ctx, state, seat, { region }, events) {
    if (state.phase !== 'pick') return '시작 위치를 고르는 때가 아니다'
    if (!ctx.map.land.includes(region) || state.owner[region] !== NEUTRAL) return '고를 수 없는 지역이다'
    state.owner[region] = seat
    state.troops[region] = ctx.rules.start.capitalTroops
    state.seats[seat].capital = region
    events.push({ type: 'pick', seat, region })
    if (++state.turn === state.seats.length) { state.turn = 0; beginTurn(ctx, state, events) }
  },
  capital(ctx, state, seat, { region }, events) {
    if (state.phase !== 'capital') return '수도를 정하는 때가 아니다'
    if (!ctx.map.land.includes(region) || state.owner[region] !== seat) return '내 지역이 아니다'
    state.seats[seat].capital = region
    // 새 수도와 그에 인접한 내 땅만 다시 통제한다. 나머지는 병력을 보내 되찾아야 한다.
    for (const i of holdings(state, seat)) if (ctx.map.dist[region][i] <= ctx.rules.command.afterFall) state.loose[i] = false
    events.push({ type: 'capital', seat, region })
    muster(ctx, state, events)
  },
  deploy(ctx, state, seat, { region, troops }, events) {
    const s = state.seats[seat]
    if (state.phase !== 'deploy') return '배치할 때가 아니다'
    if (!Number.isInteger(region) || !commanded(ctx, state, seat).has(region)) return '통제하는 곳에만 배치한다'
    if (!Number.isInteger(troops) || troops < 1 || troops > s.pool) return '병력 수가 잘못됐다'
    state.troops[region] += troops
    s.pool -= troops
    events.push({ type: 'deploy', seat, region, troops })
    if (!s.pool) state.phase = 'ops'
  },
  research(ctx, state, seat, { tech }, events) {
    if (!turnPhases.includes(state.phase)) return '연구할 때가 아니다'
    const error = researchError(ctx, state, seat, tech)
    if (error) return error
    const s = state.seats[seat]
    s.points -= ctx.rules.tech[tech].cost
    s.tech.push(tech)
    if (tech === 'network') for (const i of holdings(state, seat)) state.loose[i] = false
    if (tech === 'air') refreshWings(ctx, state, seat)
    events.push({ type: 'research', seat, tech })
  },
  air(ctx, state, seat, { wing, region }, events) {
    const w = Number.isInteger(wing) ? state.seats[seat].wings[wing] : undefined
    if (!turnPhases.includes(state.phase)) return '공군을 배치할 때가 아니다'
    if (!w) return '없는 비행대다'
    if (w.moved) return '비행대는 한 턴에 한 번 옮긴다'
    if (!Number.isInteger(region) || !canBase(ctx, state, seat, region)) return '비행대를 둘 수 없는 곳이다'
    Object.assign(w, { at: region, moved: true })
    events.push({ type: 'air', seat, wing, region })
  },
  march(ctx, state, seat, { path, troops }, events) {
    if (state.phase !== 'ops') return '작전할 때가 아니다'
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
      if (own || win) state.tired[to] += stay
    }
    checkVictory(ctx, state, events)
    if (state.phase !== 'over') useOp(ctx, state, events)
  },
  demolish(ctx, state, seat, { link }, events) {
    if (state.phase !== 'ops') return '작전할 때가 아니다'
    const { error, id, bridge } = bridgeAt(ctx, state, seat, link)
    if (error) return error
    if (!bridge.up) return '이미 끊긴 다리다'
    Object.assign(bridge, { up: false, by: null, left: 0 })
    events.push({ type: 'bridge', bridge: id, up: false })
    useOp(ctx, state, events)
  },
  rebuild(ctx, state, seat, { link }, events) {
    if (state.phase !== 'ops') return '작전할 때가 아니다'
    const { error, id, bridge } = bridgeAt(ctx, state, seat, link)
    if (error) return error
    if (bridge.up) return '끊기지 않은 다리다'
    if (bridge.by !== null) return '이미 다시 놓고 있는 다리다'
    Object.assign(bridge, { by: seat, left: ctx.rules.bridge.rebuildTurns })
    events.push({ type: 'rebuild', seat, bridge: id })
    useOp(ctx, state, events)
  },
  standby(ctx, state, seat, { region }, events) {
    const s = state.seats[seat]
    if (state.phase !== 'ops') return '작전할 때가 아니다'
    if (!ctx.map.land.includes(region) || !commanded(ctx, state, seat).has(region)) return '통제하는 지역이어야 한다'
    if (region === s.capital || region === s.standby) return '이미 수도이거나 임시 수도다'
    s.standby = region
    events.push({ type: 'standby', seat, region })
    useOp(ctx, state, events)
  },
  end(ctx, state, seat, _, events) {
    if (state.phase !== 'ops') return '먼저 충원 병력을 배치해야 한다'
    endTurn(ctx, state, events)
  }
}

export function apply(ctx, state, seat, cmd) {
  if (state.phase === 'over') return { error: '끝난 게임이다' }
  if (seat !== state.turn) return { error: '내 차례가 아니다' }
  if (!cmd || !Object.hasOwn(commands, cmd.type)) return { error: '모르는 명령이다' }
  const draft = structuredClone(state), events = []
  const error = commands[cmd.type](ctx, draft, seat, cmd, events)
  return error ? { error } : { state: draft, events }
}
