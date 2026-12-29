// 컴퓨터 세력. 사람과 같은 상태(view)를 보고 같은 명령만 낸다. 난이도는 profiles의 숫자로만 조절한다.
import { distances } from '../core/map.js'
import { NEUTRAL, forecast, hitChance, marchError, movable, pickable, regionsOf } from '../core/game.js'

export const profiles = {
  // minChance: 첫 칸 승률이 이보다 낮으면 공격하지 않는다. guard: 수도 수비량(1이면 가장 큰 위협과 비기는 병력). noise: 판단 흔들림.
  easy:   { minChance: 0.45, guard: 0.3, noise: 0.8 },
  normal: { minChance: 0.6,  guard: 1.2, noise: 0.25 },
  hard:   { minChance: 0.65, guard: 2.5, noise: 0.05 }
}

const weight = (ctx, i) => ctx.map.regions[i].recruit

/** 진격 거리 안에 있는 가장 큰 적 병력 */
function threat(ctx, view, seat, i) {
  const seen = new Set([i])
  let ring = [i], most = 0
  for (let step = 0; step < ctx.rules.march.reach; step++) {
    ring = ring.flatMap(u => [...ctx.map.near[u].keys()]).filter(j => !seen.has(j) && seen.add(j))
    for (const j of ring) if (view.owner[j] !== seat && view.owner[j] !== NEUTRAL) most = Math.max(most, view.troops[j])
  }
  return most
}

/** 수도에 필요한 수비 병력. 수도로 들어오는 가장 유리한 길의 승산으로 위협을 환산한다. */
function guardNeed(ctx, view, seat, profile) {
  const { capital } = view.seats[seat]
  const p = Math.max(...[...ctx.map.near[capital].keys()].map(a => hitChance(ctx, view, seat, a, capital, true)))
  return Math.max(1, Math.ceil(threat(ctx, view, seat, capital) * p / (1 - p) * profile.guard))
}

function regionValue(ctx, view, seat, i) {
  const owner = view.owner[i]
  if (owner === seat) return 0
  const zone = ctx.map.zones.find(z => z.regions.includes(i))
  const held = zone.regions.filter(j => view.owner[j] === seat).length / zone.regions.length
  let value = 1 + weight(ctx, i) + held
  if (owner !== NEUTRAL) value += 1 + (view.seats[owner].capital === i ? 12 : 0)
  return value
}

/** 이 병력으로 갈 수 있는 가장 좋은 진격로. 한 칸씩 늘리며 이득이 있을 때만 더 간다. */
function bestMarch(ctx, view, seat, from, troops, profile, random) {
  let best = null
  for (const first of ctx.map.near[from].keys()) {
    if (view.owner[first] === seat) continue
    let path = [from, first], score = -Infinity
    while (path) {
      const steps = forecast(ctx, view, seat, path, troops)
      if (steps[0].chance < profile.minChance) break
      const now = steps.reduce((s, x) => s + x.chance * regionValue(ctx, view, seat, x.region), 0)
        - (troops - steps[0].left) * 0.25 + random() * profile.noise * 3
      if (now <= score) break
      score = now
      if (!best || score > best.score) best = { path, troops, score }
      const here = path.at(-1)
      const nextSteps = [...ctx.map.near[here].keys()]
        .filter(b => view.owner[b] !== seat && !path.includes(b) && view.troops[b] < steps.at(-1).left)
        .map(b => [...path, b]).filter(p => !marchError(ctx, withTroops(view, from, troops), seat, p, troops))
      path = nextSteps.sort((p, q) => regionValue(ctx, view, seat, q.at(-1)) / (1 + view.troops[q.at(-1)])
        - regionValue(ctx, view, seat, p.at(-1)) / (1 + view.troops[p.at(-1)]))[0]
    }
  }
  return best
}

// 아직 배치하지 않은 병력까지 있다고 보고 경로를 검사할 때 쓴다.
function withTroops(view, i, troops) {
  const list = view.troops.slice()
  list[i] = Math.max(list[i], troops + view.tired[i] + 1)
  return { ...view, troops: list }
}

function spare(ctx, view, seat, i, profile) {
  const keep = view.seats[seat].capital === i ? guardNeed(ctx, view, seat, profile) : 1
  return Math.min(movable(ctx, view, i), view.troops[i] - keep)
}

function pick(ctx, view, random) {
  const score = i => weight(ctx, i) + [...ctx.map.near[i].keys()].reduce((s, j) => s + weight(ctx, j) * 0.3, 0) + random() * 2
  return { type: 'pick', region: pickable(ctx, view).map(i => [score(i), i]).sort((a, b) => b[0] - a[0])[0][1] }
}

function deploy(ctx, view, seat, profile, random) {
  const { capital, pool } = view.seats[seat]
  const lack = guardNeed(ctx, view, seat, profile) - view.troops[capital]
  if (lack > 0) return { type: 'deploy', region: capital, troops: Math.min(lack, pool) }
  const front = regionsOf(view, seat).filter(i => [...ctx.map.near[i].keys()].some(j => view.owner[j] !== seat))
  let best = null
  for (const i of front) {
    const troops = spare(ctx, view, seat, i, profile) + pool
    const found = troops > 0 && bestMarch(ctx, view, seat, i, troops, profile, random)
    if (found && (!best || found.score > best.score)) best = { ...found, from: i }
  }
  const region = best?.from ?? front.sort((a, b) => threat(ctx, view, seat, b) - threat(ctx, view, seat, a))[0] ?? capital
  return { type: 'deploy', region, troops: pool }
}

function march(ctx, view, seat, profile, random) {
  const mine = regionsOf(view, seat)
  let best = null
  for (const i of mine) {
    const troops = spare(ctx, view, seat, i, profile)
    const found = troops > 0 && bestMarch(ctx, view, seat, i, troops, profile, random)
    if (found && (!best || found.score > best.score)) best = found
  }
  if (best) return { type: 'march', path: best.path, troops: best.troops }
  return regroup(ctx, view, seat, mine, profile) ?? { type: 'end' }
}

/** 공격할 곳이 없으면 후방의 큰 부대를 전선 쪽으로 옮긴다. */
function regroup(ctx, view, seat, mine, profile) {
  const isFront = i => [...ctx.map.near[i].keys()].some(j => view.owner[j] !== seat)
  const rear = mine.filter(i => !isFront(i) && spare(ctx, view, seat, i, profile) > 1)
    .sort((a, b) => view.troops[b] - view.troops[a])[0]
  if (rear === undefined) return null
  const dist = distances(ctx.map, rear, i => view.owner[i] === seat)
  const goal = mine.filter(i => isFront(i) && dist[i] < Infinity).sort((a, b) => dist[a] - dist[b])[0]
  if (goal === undefined) return null
  const back = distances(ctx.map, goal, i => view.owner[i] === seat)
  const troops = spare(ctx, view, seat, rear, profile), path = [rear]
  while (path.at(-1) !== goal) {
    const step = [...ctx.map.near[path.at(-1)].keys()].find(j => back[j] === back[path.at(-1)] - 1)
    if (marchError(ctx, view, seat, [...path, step], troops)) break
    path.push(step)
  }
  return path.length > 1 ? { type: 'march', path, troops } : null
}

export function decide(ctx, view, seat, level, random) {
  const profile = profiles[level]
  if (view.phase === 'pick') return pick(ctx, view, random)
  if (view.phase === 'deploy') return deploy(ctx, view, seat, profile, random)
  return march(ctx, view, seat, profile, random)
}
