// 게임 규칙 엔진. 화면·네트워크·시계를 모르는 순수 함수만 둔다.
//   ctx   = { map: compileMap(...), rules }   바뀌지 않는 것
//   state = JSON으로 저장 가능한 값            바뀌는 것
//   apply(ctx, state, seat, cmd) → { state, events } 또는 { error }
import { distances } from './map.js'
import { next } from './rng.js'

export const NEUTRAL = -1
const sum = list => list.reduce((a, b) => a + b, 0)

export function createGame(ctx, { seats, seed }) {
  const { map, rules } = ctx
  if (!Number.isInteger(seats) || seats < 2 || seats > map.regions.length) throw new Error('세력 수가 잘못됐다')
  return {
    format: 'hop-state/1', map: `${map.id}@${map.rev}`, rules: rules.id,
    phase: 'pick', round: 1, turn: 0, opsLeft: 0, winner: null, reason: null,
    owner: map.regions.map(() => NEUTRAL),
    troops: map.regions.map(r => Math.round(r.recruit * rules.neutral.perWeight)),
    tired: map.regions.map(() => 0), // 이번 턴에 이미 움직인 병력
    seats: Array.from({ length: seats }, () => ({ capital: null, alive: true, pool: 0, carry: 0 })),
    rng: seed >>> 0
  }
}

// ── 조회 ────────────────────────────────────────────────

export const regionsOf = (state, seat) => state.owner.flatMap((o, i) => o === seat ? [i] : [])

/** 수도에서 내 땅만 밟고 갈 수 있는 지역. 여기서 벗어나면 고립이다. */
export function supplied(ctx, state, seat) {
  const { capital, alive } = state.seats[seat]
  if (!alive || capital === null) return new Set()
  const dist = distances(ctx.map, capital, i => state.owner[i] === seat)
  return new Set(regionsOf(state, seat).filter(i => dist[i] < Infinity))
}

export function income(ctx, state, seat) {
  const { map, rules: { recruit } } = ctx, held = supplied(ctx, state, seat)
  const weight = i => map.regions[i].recruit
  let total = sum([...held].map(weight)) * recruit.perWeight
  for (const zone of map.zones) {
    if (!zone.regions.length) continue
    const share = zone.regions.filter(i => held.has(i)).length / zone.regions.length
    const tier = Math.max(0, ...recruit.zoneTiers.filter(([need]) => share >= need).map(([, gain]) => gain))
    total += sum(zone.regions.map(weight)) * recruit.zoneRate * tier
  }
  return Math.max(recruit.min, total)
}

export function opsPerTurn({ map, rules: { ops } }) {
  return Math.min(ops.max, Math.max(ops.min, 1 + Math.ceil(map.regions.length / ops.regionsPerOp)))
}

export function pickable(ctx, state) {
  const { minDistance } = ctx.rules.start
  const free = state.owner.flatMap((o, i) => o === NEUTRAL ? [i] : [])
  const taken = state.seats.flatMap(s => s.capital === null ? [] : [distances(ctx.map, s.capital)])
  // 맵이 작아 간격을 지킬 수 없으면 간격을 한 칸씩 줄인다.
  for (let d = minDistance; d > 0; d--) {
    const ok = free.filter(i => taken.every(dist => dist[i] >= d))
    if (ok.length) return ok
  }
  return free
}

export function stepCost({ map, rules }, a, b) {
  const r = map.regions[b]
  return Math.max(1, rules.terrain[r.terrain].cost + rules.link[map.near[a].get(b)].cost + (r.cost ?? 0))
}

/** 교전 한 번에서 공격 쪽이 이길 확률. 모든 보정은 승산(odds)에 곱한다. */
export function hitChance(ctx, state, seat, a, b, inSupply) {
  const { map, rules } = ctx, r = map.regions[b]
  let odds = rules.combat.baseOdds * rules.terrain[r.terrain].odds * rules.link[map.near[a].get(b)].odds * (r.odds ?? 1)
  if (!inSupply) odds *= rules.supply.odds
  if (state.owner[b] !== NEUTRAL && state.seats[state.owner[b]].capital === b) odds *= rules.capital.odds
  return odds / (1 + odds)
}

/** 이 지역에서 지금 출발할 수 있는 최대 병력. 이번 턴에 움직인 병력은 다시 움직이지 못한다. */
export function movable({ rules }, state, i) {
  return Math.max(0, state.troops[i] - Math.max(rules.march.garrison, state.tired[i]))
}

/** 진격 경로가 규칙에 맞는지. 첫 칸은 비용과 관계없이 항상 갈 수 있다. */
export function marchError(ctx, state, seat, path, troops) {
  const { map, rules: { march } } = ctx
  if (!Array.isArray(path) || path.length < 2 || new Set(path).size !== path.length) return '경로가 잘못됐다'
  if (!path.every(i => Number.isInteger(i) && i >= 0 && i < map.regions.length)) return '없는 지역이다'
  if (state.owner[path[0]] !== seat) return '내 지역에서 출발해야 한다'
  if (!Number.isInteger(troops) || troops < 1 || troops > movable(ctx, state, path[0])) return '병력 수가 잘못됐다'
  let cost = 0
  for (let k = 1; k < path.length; k++) {
    if (!map.near[path[k - 1]].has(path[k])) return '이어지지 않은 지역이다'
    cost += stepCost(ctx, path[k - 1], path[k])
    if (k > 1 && cost > march.reach) return '진격 거리를 넘는다'
  }
  return null
}

/**
 * 진격 예측. 실행 전에 화면과 AI가 같은 수치를 본다.
 * steps[k].chance = 그 지역까지 차지할 확률, left = 끝까지 갔을 때 남는 병력의 기댓값.
 */
export function forecast(ctx, state, seat, path, troops) {
  const inSupply = supplied(ctx, state, seat).has(path[0]), { garrison } = ctx.rules.march
  let dist = new Map([[troops, 1]])
  const steps = []
  for (let k = 1; k < path.length; k++) {
    const b = path[k], after = new Map()
    const own = state.owner[b] === seat, d = own ? 0 : state.troops[b]
    const p = own ? 1 : hitChance(ctx, state, seat, path[k - 1], b, inSupply)
    for (const [n, chance] of dist) {
      // 적 d명을 없앨 때까지 k명을 잃을 확률: 음이항 분포. 큰 병력에서도 0이 되지 않게 로그로 더한다.
      let log = d * Math.log(p)
      for (let lost = 0; lost < n; lost++) {
        const left = n - lost
        after.set(left, (after.get(left) ?? 0) + chance * Math.exp(log))
        if (!d) break
        log += Math.log((d + lost) / (lost + 1)) + Math.log(1 - p)
      }
    }
    const chance = sum([...after.values()])
    steps.push({ region: b, chance, left: chance ? sum([...after].map(([n, c]) => n * c)) / chance : 0 })
    dist = new Map()
    for (const [n, c] of after) {
      const go = own ? n : n - garrison
      if (go > 0) dist.set(go, (dist.get(go) ?? 0) + c)
    }
  }
  return steps
}

/** 한 세력에게 보여 줄 상태. 난수를 숨겨 온라인에서 다음 결과를 미리 알 수 없게 한다. 전장의 안개도 여기에 넣는다. */
export function viewFor(state) {
  const { rng, ...visible } = state
  return structuredClone(visible)
}

// ── 진행 ────────────────────────────────────────────────

function finish(state, winner, reason, events) {
  Object.assign(state, { phase: 'over', winner, reason })
  events.push({ type: 'over', winner, reason })
}

function checkVictory(ctx, state, events) {
  const alive = state.seats.flatMap((s, i) => s.alive ? [i] : [])
  if (alive.length === 1) return finish(state, alive[0], 'last', events)
  const goal = Math.ceil(ctx.map.regions.length * ctx.rules.victory.share)
  const seat = alive.find(s => regionsOf(state, s).length >= goal)
  if (seat !== undefined) finish(state, seat, 'share', events)
}

function beginTurn(ctx, state, events) {
  const seat = state.seats[state.turn], gain = income(ctx, state, state.turn) + seat.carry
  seat.pool = Math.floor(gain + 1e-9)
  seat.carry = Math.max(0, gain - seat.pool)
  state.phase = 'deploy'
  state.opsLeft = opsPerTurn(ctx)
  state.tired.fill(0)
  events.push({ type: 'turn', seat: state.turn, round: state.round, pool: seat.pool })
}

function endTurn(ctx, state, events) {
  do {
    state.turn = (state.turn + 1) % state.seats.length
    if (state.turn === 0) state.round++
  } while (!state.seats[state.turn].alive)
  if (state.round > ctx.rules.victory.maxRounds) {
    const score = s => sum(regionsOf(state, s).map(i => ctx.map.regions[i].recruit))
    const alive = state.seats.flatMap((s, i) => s.alive ? [i] : [])
    return finish(state, alive.reduce((best, s) => score(s) > score(best) ? s : best), 'rounds', events)
  }
  beginTurn(ctx, state, events)
}

/** 수도가 함락되면 세력이 무너지고, 남은 땅은 병력 일부를 가진 중립이 된다. */
function collapse(ctx, state, seat, events) {
  Object.assign(state.seats[seat], { alive: false, capital: null, pool: 0, carry: 0 })
  for (const i of regionsOf(state, seat)) {
    state.owner[i] = NEUTRAL
    state.troops[i] = Math.ceil(state.troops[i] * ctx.rules.capital.fallKeep)
  }
  events.push({ type: 'collapse', seat })
}

const commands = {
  pick(ctx, state, seat, { region }, events) {
    if (state.phase !== 'pick') return '수도를 고르는 때가 아니다'
    if (!pickable(ctx, state).includes(region)) return '고를 수 없는 지역이다'
    state.owner[region] = seat
    state.troops[region] = ctx.rules.start.capitalTroops
    state.seats[seat].capital = region
    events.push({ type: 'pick', seat, region })
    if (++state.turn === state.seats.length) { state.turn = 0; beginTurn(ctx, state, events) }
  },
  deploy(ctx, state, seat, { region, troops }, events) {
    const me = state.seats[seat]
    if (state.phase !== 'deploy') return '배치할 때가 아니다'
    if (!Number.isInteger(region) || state.owner[region] !== seat) return '내 지역이 아니다'
    if (!Number.isInteger(troops) || troops < 1 || troops > me.pool) return '병력 수가 잘못됐다'
    state.troops[region] += troops
    me.pool -= troops
    events.push({ type: 'deploy', seat, region, troops })
    if (!me.pool) state.phase = 'ops'
  },
  march(ctx, state, seat, { path, troops }, events) {
    if (state.phase !== 'ops') return '작전할 때가 아니다'
    const error = marchError(ctx, state, seat, path, troops)
    if (error) return error
    const inSupply = supplied(ctx, state, seat).has(path[0]), { garrison } = ctx.rules.march
    state.troops[path[0]] -= troops
    state.opsLeft--
    let n = troops, here = path[0]
    for (const b of path.slice(1)) {
      if (state.owner[b] !== seat) {
        const def = state.owner[b], d0 = state.troops[b], n0 = n, p = hitChance(ctx, state, seat, here, b, inSupply)
        while (n && state.troops[b]) next(state) < p ? state.troops[b]-- : n--
        events.push({ type: 'battle', seat, def, from: here, to: b, lost: [n0 - n, d0 - state.troops[b]], win: n > 0 })
        if (!n) break
        const fallen = def !== NEUTRAL && state.seats[def].capital === b
        state.owner[b] = seat
        if (fallen) collapse(ctx, state, def, events)
        // 지나간 점령지에는 수비대를 남긴다. 마지막 칸에는 남은 병력이 모두 머문다.
        if (b !== path.at(-1) && n > garrison) { state.troops[b] = garrison; n -= garrison }
        else { state.troops[b] = state.tired[b] = n; break }
      } else if (b === path.at(-1)) { state.troops[b] += n; state.tired[b] += n }
      here = b
    }
    checkVictory(ctx, state, events)
    if (state.phase !== 'over' && !state.opsLeft) endTurn(ctx, state, events)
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
