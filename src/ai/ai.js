// 컴퓨터 세력. 사람과 같은 상태(view)를 보고 같은 명령만 낸다. 난이도는 profiles의 숫자로만 조절한다.
// 난이도 'idle'은 샌드박스에서 상대를 세워 둘 때 쓴다. 충원 병력만 수도에 놓고 턴을 마친다.
import { distances } from '../core/map.js'
import { NEUTRAL, bestStrike, bridgeError, canBase, canCapital, commandMap, cutBy, cutByBreak, doomed, entryError, fuelOf, harmOf, has, hasRelay, holdings, income, joiners, jointPlan, kindsOf, level, marchPlan, marcher, movable, missilePlan, moveReach, perk, researchError, serviceArea, shellPlan, sorties, strikePlan, strikeRange, strikers, techCost, wingAt, worksFor } from '../core/game.js'

export const profiles = {
  // guard: 수도 수비량(1이면 가장 큰 위협을 겨우 막는 병력). noise: 판단 흔들림. act: 한 턴에 움직이는 부대와 비행단의 비율.
  // plan: 충원을 나누고 여러 부대로 함께 치며 임시 수도와 다리까지 챙기는가.
  easy:   { guard: 0.3, noise: 1.1,  act: 0.4,  plan: false },
  normal: { guard: 0.5, noise: 0.6,  act: 0.88, plan: true },
  hard:   { guard: 1,   noise: 0.05, act: 1,    plan: true }
}

/** salt는 판마다 다른 수다. 한 턴 동안 같은 곳에 대한 판단은 흔들리지 않으면서 판마다는 달라지게 한다. */
export function decide(ctx, view, seat, skill, random, salt = 0) {
  const held = commandMap(ctx, view)
  const w = { ctx, view, seat, random, salt, held, mine: held[seat], me: view.seats[seat], profile: profiles[skill], advance: marcher(ctx, view, seat, held), values: new Map() }
  // 빼앗으면 바로 이기는 상대 수도. 내가 그런 처지면 수도부터 지킨다.
  w.prey = new Set(view.seats.flatMap((s, i) => i !== seat && doomed(ctx, view, i) ? [s.capital] : []))
  w.pinned = doomed(ctx, view, seat) && holdings(view, seat).some(i => i !== w.me.capital && !ctx.map.nodes[i].sea)
  // 상대가 하나만 남으면 그 수도로 병력을 모은다. 여럿이 겨룰 때 한쪽에 힘을 쏟으면 다른 세력이 이득을 본다.
  w.duel = view.seats.filter(s => s.alive).length === 2
  if (view.phase === 'pick') return pick(w)
  if (skill === 'idle' && view.phase !== 'capital') return view.phase === 'deploy' ? { type: 'deploy', region: w.me.capital, troops: w.me.pool } : { type: 'end' }
  if (view.phase === 'capital') return { type: 'capital', region: newCapital(w) }
  return research(w) ?? settle(w) ?? (view.phase === 'deploy' ? deploy(w) : operate(w))
}

/** 이번 턴에 i에 대해 늘 같은 0~1 사이의 수 */
function whim({ salt, view, seat }, i, kind = 0) {
  let h = Math.imul(salt ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(view.round * 64 + seat * 8 + kind, 0xc2b2ae35) ^ Math.imul(i + 1, 0x27d4eb2f)
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}
/** 이번 턴에 쓰는 부대나 비행단인지. 난이도가 낮으면 일부를 놀린다. */
const acts = (w, i, kind) => whim(w, i, kind) < w.profile.act

const max = (list, score) => list.reduce((best, x) => { const s = score(x); return best && best.s >= s ? best : { x, s } }, null)?.x
const neighbors = (w, i) => [...w.ctx.map.near[i].keys()]
const node = (w, i) => w.ctx.map.nodes[i]
const isEnemy = (w, i) => w.view.owner[i] !== w.seat && w.view.owner[i] !== NEUTRAL
/** 새로 차지할 곳인가 */
const isTarget = (w, i) => w.view.owner[i] !== w.seat
const worth = n => n.sea ? 0 : 1 + n.grain * 0.3 + n.industry * 0.3

/** 몇 칸 안에 좋은 땅이 많은 곳에서 시작한다. 다른 세력의 수도와는 진격 거리보다 멀리 떨어지고, 세력이 많아 사이에 끼기 쉬우면 더 떨어진다. */
function pick(w) {
  const { ctx, view } = w, { dist, land } = ctx.map, { reach } = ctx.rules.march, taken = view.seats.flatMap(s => s.capital ?? [])
  const good = i => land.reduce((s, j) => s + (dist[i][j] <= 3 ? worth(node(w, j)) / (1 + dist[i][j]) : 0), 0)
  const room = i => Math.min(1, ...taken.map(c => dist[i][c] / (reach + view.seats.length / 2)))
  return { type: 'pick', region: max(land.filter(i => view.owner[i] === NEUTRAL), i => good(i) * room(i) * (0.8 + w.random() * 0.4)) }
}

function newCapital(w) {
  const own = holdings(w.view, w.seat).filter(i => canCapital(w.ctx, w.view, w.seat, i))
  const near = i => [i, ...neighbors(w, i).filter(j => w.view.owner[j] === w.seat)]
  return max(own, i => near(i).reduce((s, j) => s + w.view.troops[j] + worth(node(w, j)), 0) - threat(w, i))
}

// ── 연구 ────────────────────────────────────────────────

/** 같은 점수라면 어느 기술이 더 쓸모 있는지 [1단계, 그다음 단계]. 높은 단계는 비용이 커서 저절로 뒤로 밀린다. */
const APPEAL = { armor: [4, 2.5], signals: [1.5, 2.8], air: [4, 4], artillery: [1.5, 2.5], network: [1, 1], fleet: [0.6, 1], airdef: [0.4, 0.4], engineer: [1.2, 1.5], logistics: [1.5, 1.8] }

/** 비용에 견주어 가장 쓸모 있는 다음 단계를 정하고, 점수가 모일 때까지 기다린다. */
function research(w) {
  if (!w.view.options.tech) return null
  const { ctx, view, seat, me } = w, tree = ctx.rules.tech
  const costs = Object.fromEntries(Object.keys(APPEAL).map(tech => [tech, techCost(ctx, view, seat, tech, w.mine)])), cost = tech => costs[tech]
  // 폭격할 수 있는 상대가 있으면 방공망이 급하다.
  const bombed = view.seats.some((s, i) => i !== seat && s.alive && s.wings.length && fuelOf(ctx, view, i) !== 0)
  const severs = tech => tree[tech].levels[level(view, seat, tech)]?.perks?.includes('sever')
  // 통신소가 있는 맵에서는 상대 회선을 줄이는 단계가 값지다.
  // 끊긴 땅이 많으면 통신소를 짓고 회선을 늘리는 연구가 급하다. 그 연구를 여는 통신도 함께 급해진다.
  const land = holdings(view, seat).filter(i => !node(w, i).sea), dark = hasRelay(ctx) && land.filter(i => !w.mine.has(i)).length > land.length * 0.1
  const mends = tech => ['relay', 'relayReach'].some(x => { const now = tree[tech].levels[level(view, seat, tech) - 1], next = tree[tech].levels[level(view, seat, tech)]; return x === 'relay' ? next?.perks?.includes(x) : (next?.[x] ?? 0) > (now?.[x] ?? 0) })
  const opens = tech => mends(tech) || Object.keys(tree).some(t => mends(t) && !has(view, seat, t) && !has(view, seat, tech) && tree[t].needs.includes(tech))
  const appeal = tech => tech === 'airdef' && bombed ? 3 : dark && opens(tech) ? 9 : hasRelay(ctx) && severs(tech) ? 5 : APPEAL[tech][level(view, seat, tech) ? 1 : 0]
  // 가장 싼 단계도 연구할 수 없으면 더 볼 것이 없다.
  if (!Object.keys(APPEAL).some(tech => cost(tech) !== null && cost(tech) <= me.points)) return null
  // 고지에 막혀 있으면 고지를 여는 기술부터 연구한다.
  const blocked = [...w.mine].some(i => neighbors(w, i).some(j => view.owner[j] !== seat && (node(w, j).highland || ctx.map.near[i].get(j).type === 'pass')))
  const closed = blocked && !has(view, seat, 'signals') && !has(view, seat, 'artillery')
  const rich = { ...view, seats: view.seats.with(seat, { ...me, points: Infinity }) }
  const goal = max(Object.keys(APPEAL).filter(tech => !researchError(ctx, rich, seat, tech)), tech => (closed && (tech === 'signals' || tech === 'artillery') ? 100 : 1) * appeal(tech) / cost(tech))
  return goal && me.points >= cost(goal) ? { type: 'research', tech: goal } : null
}

// ── 공군 ────────────────────────────────────────────────

/** 비행단을 짓는다. 적을 많이 사거리에 두면서, 빼앗기면 비행기까지 잃으므로 전선에 바로 붙은 곳은 피한다. */
function settle(w) {
  const { ctx, view, seat, me } = w, { dist } = ctx.map
  if (!me.unbuilt) return null
  const range = Math.max(0, ...kindsOf(ctx, view, seat).map(k => strikeRange(ctx, k))), enemies = view.owner.flatMap((_, i) => isEnemy(w, i) ? [i] : [])
  const score = i => enemies.reduce((s, j) => s + (dist[i][j] <= range ? 1 + view.troops[j] * 0.2 : 0), 0) + view.troops[i] * 0.05 - (neighbors(w, i).some(j => isEnemy(w, j)) ? 6 : 0)
  const region = max([...w.mine].filter(i => canBase(ctx, view, seat, i, w.mine) && !wingAt(view, seat, i)), score)
  return region === undefined ? null : { type: 'base', region }
}

/** 비우면 쉬게 되는 상대 비행기의 값. 지키는 병력이 없는 비행단은 뜨지도, 요격하지도 못한다. */
function grounding(w, to) {
  const owner = w.view.owner[to], wing = owner === NEUTRAL ? null : wingAt(w.view, owner, to)
  return wing && fuelOf(w.ctx, w.view, owner) !== 0 ? wing.all * 0.4 : 0
}

/**
 * 폭격 한 번을 정한다. 지상군이 바로 들어갈 수 있는 곳 가운데, 혼자서는 못 이기거나 많이 잃을 곳과 비우면 더 나아갈 곳을 먼저 친다.
 * 그런 곳이 없으면 전선의 큰 적을 줄인다.
 */
function bombard(w) {
  const { ctx, seat, me, held } = w, { air } = ctx.rules, wings = me.wings.filter(x => x.ready && acts(w, x.at, 1))
  if (!wings.length || !sorties(ctx, w.view, seat)) return null
  const view = { ...w.view, seats: w.view.seats.with(seat, { ...me, wings }) }, most = sorties(ctx, view, seat), options = []
  const plan = (kind, from, to) => ({ kind, from, to, ...strikePlan(ctx, view, seat, kind, from, to, held) })
  /** 폭격하기 전에 모두 격추될 곳은 치지 않는다. */
  const best = to => { const x = view.troops[to] ? bestStrike(ctx, view, seat, to, held) : null, y = x && plan(x.kind, x.from, to); return y?.hits.length ? y : null }
  /** 공중전으로 얻고 잃는 비행기의 값 */
  const duel = x => x.duel ? (x.duel.killed - x.duel.lost) * 0.3 : 0
  const add = (x, gain) => options.push({ x, gain: gain + duel(x) })
  const front = fronts(w)
  for (const [to, units] of front) {
    const x = best(to)
    if (!x) continue
    const left = view.troops[to], damage = x.hits[0].lost, unit = units[0], power = unit.n / unit.ratio
    const can = Math.min(most, wings.reduce((n, a) => n + (ctx.map.dist[a.at][to] <= strikeRange(ctx, x.kind) ? Math.ceil(a.ready / air.size) : 0), 0)), clear = Math.ceil(left / damage)
    // 비우면 1칸을 쓰지 않으므로 그 너머까지 갈 수 있다.
    const beyond = w.profile.plan && clear <= can && !node(w, to).sea ? Math.max(0, ...neighbors(w, to).filter(j => isTarget(w, j) && !node(w, j).sea && view.troops[j] * unit.ratio < unit.n - 2).map(j => targetValue(w, j))) * 0.7 : 0
    if (power > left) add(x, Math.max((beyond + left * unit.ratio * 0.15) / clear, damage * unit.ratio * 0.15))
    else {
      const need = Math.max(1, Math.min(clear, Math.floor((left - power) / damage) + 1))
      if (need <= can && unit.n > ctx.rules.march.garrison) add(x, (targetValue(w, to) + sway(w, to) + (need === clear ? beyond + grounding(w, to) : 0)) / need)
    }
  }
  // 지상군이 닿지 않아도 상대 기지를 비워 비행단을 쉬게 할 수 있다.
  if (w.profile.plan) for (const [owner, s] of view.seats.entries()) if (owner !== seat) for (const { at: to } of s.wings) {
    const worthy = !front.has(to) && grounding(w, to), x = worthy ? best(to) : null
    if (x && Math.ceil(view.troops[to] / x.hits[0].lost) <= most) add(x, worthy / Math.ceil(view.troops[to] / x.hits[0].lost))
  }
  // 광역 폭격은 여러 곳을 한꺼번에 비워 지상군이 길게 나아갈 길을 연다.
  const wide = w.profile.plan ? kindsOf(ctx, view, seat).filter(k => air.kinds[k].spread) : []
  if (wide.length) for (const to of new Set([...front.keys()].flatMap(i => [i, ...neighbors(w, i)]))) for (const kind of wide) {
    if (view.owner[to] === seat || node(w, to).sea) continue
    const from = strikers(ctx, view, seat, kind, to, held)[0]
    if (from === undefined) continue
    const x = plan(kind, from, to)
    if (x.hits.some(h => front.has(h.at))) add(x, x.hits.reduce((s, h) => s + (h.left ? h.lost * 0.15 : targetValue(w, h.at) * 0.6), 0))
  }
  const first = max(options, o => o.gain)
  if (first && first.gain > 0) return order(first.x)
  const rest = view.owner.flatMap((_, to) => isEnemy(w, to) && view.troops[to] && wings.some(a => ctx.map.dist[a.at][to] <= air.range + 2) ? best(to) ?? [] : [])
  const target = max(rest, x => x.hits.reduce((s, h) => s + h.lost, 0) + duel(x) * 3 + view.troops[x.to] * 0.1 + (neighbors(w, x.to).some(j => w.mine.has(j)) ? 3 : 0))
  return target ? order(target) : null
}
const order = ({ kind, from, to }) => ({ type: 'strike', kind, from, to })

// ── 병력 ────────────────────────────────────────────────

/** 다음 턴에 닿을 만큼 가까이 있는 가장 큰 적 병력 */
function threat(w, i) {
  const { dist } = w.ctx.map
  return w.view.owner.reduce((most, _, j) => isEnemy(w, j) && dist[i][j] <= 2 && w.held[w.view.owner[j]].has(j) ? Math.max(most, w.view.troops[j]) : most, 0)
}

function guardNeed(w) {
  const { combat } = w.ctx.rules
  return Math.max(1, Math.ceil(threat(w, w.me.capital) / (combat.defense * combat.capital) * (w.pinned ? 1 : w.profile.guard)))
}

function spare(w, i) {
  const keep = i === w.me.capital ? guardNeed(w) : 1
  return Math.min(movable(w.ctx, w.view, i), w.view.troops[i] - keep)
}

/** 지방을 많이 차지할수록 나머지도 값지다. 한 번 판단하는 동안은 값이 같으므로 기억해 둔다. */
function targetValue(w, i) {
  if (!isTarget(w, i)) return 0
  if (!w.values.has(i)) w.values.set(i, measure(w, i) * signal(w, i))
  return w.values.get(i)
}

/** 상대의 통신을 끊는 값. 끊기는 땅이 많을수록 값지다. */
const severing = list => Math.min(25, list.reduce((n, x) => n + x.count, 0) * 0.25)

/** 차지하면 통신에서 얻는 값. 산 통신소는 빼앗아 내 통신망을 넓히는 데도 쓴다. */
function relayValue(w, i) {
  if (!hasRelay(w.ctx) || !w.profile.plan || node(w, i).sea) return 0
  const station = w.view.relay.up[i]
  return (station ? w.pinned ? 4 : 1.5 : 0) + (isEnemy(w, i) && (station || w.view.seats[w.view.owner[i]].standby === i) ? severing(cutBy(w.ctx, w.view, w.seat, i, w.held)) : 0)
}

/** 차지해도 통신이 되지 않을 땅은 값이 낮다. 그런 곳의 부대는 지키기만 한다. */
function signal(w, i) {
  if (node(w, i).sea || w.prey.has(i)) return 1
  if (w.area === undefined) w.area = serviceArea(w.ctx, w.view, w.seat)
  return !w.area || w.area.now.has(i) ? 1 : w.area.soon.has(i) ? 0.9 : 0.3
}

function measure(w, i) {
  const { view, seat, ctx } = w, n = node(w, i), owner = view.owner[i]
  if (n.sea) return 0.4 + neighbors(w, i).filter(j => !node(w, j).sea && isTarget(w, j)).length * 0.25 + (owner === NEUTRAL ? 0 : 1)
  w.shares ??= new Map(ctx.map.zones.map(z => [z.id, z.regions.filter(j => view.owner[j] === seat).length / z.regions.length]))
  const net = relayValue(w, i)
  if (!isEnemy(w, i)) return worth(n) + (w.shares.get(n.zone) ?? 0) + net
  // 상대가 하나면 그 수도에 가까울수록 값지다. 그래야 병력이 한 방향으로 모여 전선을 뚫는다.
  const { capital } = view.seats[owner], near = capital === null || !w.duel ? 0 : Math.max(0, 1 - ctx.map.dist[capital][i] / 8)
  return worth(n) + (w.shares.get(n.zone) ?? 0) + 1.5 + near * 4 + (capital === i ? (w.prey.has(i) ? 80 : 8) : 0) + net
}

/** 곳마다 이번 턴에 정해지는 판단의 흔들림 */
const sway = (w, i) => (whim(w, i) - 0.5) * w.profile.noise * 6

/** 맞닿은 부대가 바로 칠 수 있는 곳 → 칠 수 있는 부대 [{ i, n, ratio }]. 센 부대부터다. ratio는 지키는 병력 1명을 없애는 데 드는 병력이다. */
function fronts(w) {
  const found = new Map()
  for (const i of w.mine) {
    const n = acts(w, i) ? spare(w, i) : 0
    if (n > 0) for (const to of neighbors(w, i)) if (w.view.owner[to] !== w.seat) {
      const step = w.advance({ n: 1e6, heavy: true }, i, to)
      if (step.error) continue
      if (!found.has(to)) found.set(to, [])
      found.get(to).push({ i, n, ratio: step.power[1] / step.power[0] })
    }
  }
  for (const units of found.values()) units.sort((a, b) => b.n / b.ratio - a.n / a.ratio)
  return found
}

/** 이 병력으로 갈 수 있는 가장 좋은 진격로. 한 칸씩 늘리며 이득이 있을 때만 더 간다. */
function bestMarch(w, from, troops) {
  const { ctx, view, seat, advance } = w, reach = moveReach(ctx, view, seat)
  const extend = (march, to) => {
    if (!march.run || march.path.includes(to)) return null
    const step = advance(march.run, march.path.at(-1), to)
    if (step.error || !step.win) return null
    const lost = march.lost + step.lost[0], value = march.value + targetValue(w, to)
    return { path: [...march.path, to], troops, run: step.next, lost, value, score: value - lost * 0.15 + sway(w, to) }
  }
  // 맞닿은 곳을 치거나, 내 함대가 있는 바다를 지나 상륙한다. 전선 바로 뒤의 부대는 1칸 옮긴 뒤 이어서 진격할 수도 있다.
  const behind = perk(ctx, view, seat, 'follow') && !isFront(w, from)
  const starts = [], seen = new Set([from])
  let edge = [{ path: [from], run: { n: troops, heavy: true }, lost: 0, value: 0 }]
  for (let k = 0; k <= reach && edge.length; k++) {
    const next = []
    for (const now of edge) for (const to of neighbors(w, now.path.at(-1))) {
      if (isTarget(w, to)) starts.push(extend(now, to))
      else if ((node(w, to).sea || behind && !k) && !seen.has(to)) {
        const step = advance(now.run, now.path.at(-1), to)
        seen.add(to)
        if (!step.error) next.push({ ...now, path: [...now.path, to], run: step.next })
      }
    }
    edge = next
  }
  let best = null
  for (let now of starts) while (now) {
    if (!best || now.score > best.score) best = now
    const next = max(neighbors(w, now.path.at(-1)).filter(b => isTarget(w, b) && !node(w, b).sea).map(b => extend(now, b)).filter(Boolean), x => x.score)
    now = next && next.score > now.score ? next : null
  }
  return best
}

const isFront = (w, i) => neighbors(w, i).some(j => isTarget(w, j) && (isEnemy(w, j) || !entryError(w.ctx, w.view, w.seat, i, j)))

/** 진격이나 합동 공격을 명령으로 바꾼다. */
const assault = x => x.from ? { type: 'joint', to: x.to, from: x.from } : { type: 'march', path: x.path, troops: x.troops }

/** 빼앗으면 바로 이기는 수도를 치는 진격. more는 부대에 더할 병력이다. 난이도와 상관없이 모든 부대가 나선다. */
function finishing(w, more = 0) {
  if (!w.prey.size) return null
  const all = { ...w, profile: { ...w.profile, act: 1, guard: 0 }, pinned: false }, reach = moveReach(w.ctx, w.view, w.seat) + 1
  const near = [...w.mine].filter(i => [...w.prey].some(c => w.ctx.map.dist[i][c] <= reach))
  const found = near.flatMap(i => { const n = spare(all, i) + more, x = n > 0 && bestMarch(all, i, n); return x && x.path.some(c => w.prey.has(c)) ? [x] : [] })
  return max(found, x => x.score) ?? (more ? null : gang(all, w.prey))
}

/** 병력이 없어 쉬는 내 비행단이 있는 곳 */
const emptyBase = w => w.me.wings.find(x => !w.view.troops[x.at] && w.mine.has(x.at))?.at

/** 병력을 더해 진격의 값이 가장 많이 오르는 전선에 놓는다. 먼저 셋으로 나눈 만큼 놓아 보고, 그걸로 모자라면 한곳에 모은다. */
function deploy(w) {
  const last = finishing(w, w.me.pool)
  if (last) return { type: 'deploy', region: last.path[0], troops: w.me.pool }
  const base = emptyBase(w)
  if (base !== undefined) return { type: 'deploy', region: base, troops: Math.min(w.me.pool, w.ctx.rules.march.garrison) }
  const { capital, pool } = w.me, lack = guardNeed(w) - w.view.troops[capital]
  if (lack > 0) return { type: 'deploy', region: capital, troops: Math.min(lack, pool) }
  // 마지막 몫은 남겨 두었다가 이번 턴에 점령한 곳을 지킨다.
  if (w.profile.plan && perk(w.ctx, w.view, w.seat, 'forward') && pool <= income(w.ctx, w.view, w.seat).troops / 3) return { type: 'hold' }
  const front = [...w.mine].filter(i => isFront(w, i)), score = (i, troops) => troops > 0 ? bestMarch(w, i, troops)?.score ?? 0 : 0
  const now = new Map(front.map(i => [i, Math.max(0, score(i, spare(w, i)))])), part = w.profile.plan ? Math.max(Math.ceil(pool / 3), Math.min(pool, 4)) : pool
  for (const troops of new Set([part, pool])) {
    const best = max(front.map(i => ({ i, gain: score(i, spare(w, i) + troops) - now.get(i) })).filter(x => x.gain > 0), x => x.gain)
    if (best) return { type: 'deploy', region: best.i, troops }
  }
  return { type: 'deploy', region: max(front.filter(i => !node(w, i).sea), i => threat(w, i) + w.view.troops[i] * 0.5) ?? capital, troops: pool }
}

/** 공습하고, 치고, 다리와 임시 수도를 챙긴 다음 남은 부대를 전선으로 옮긴다. */
function operate(w) {
  const last = finishing(w)
  if (last) return assault(last)
  const { profile } = w, strike = demolishers(w) ?? bombard(w) ?? launch(w) ?? barrage(w, true)
  if (strike) return strike
  const best = max([...w.mine].flatMap(i => {
    const troops = acts(w, i) ? spare(w, i) : 0, found = troops > 0 && bestMarch(w, i, troops)
    return found ? [found] : []
  }), x => x.score)
  const joint = profile.plan ? gang(w) : null, attack = joint && joint.score > (best?.score ?? 0) ? joint : best
  if (attack && attack.score > 0) return assault(attack)
  return barrage(w) ?? reinforce(w) ?? (profile.plan && (cutBridge(w) ?? prepareCapital(w) ?? repairBridge(w)) || null) ?? regroup(w) ?? connectUp(w) ?? { type: 'end' }
}

// ── 통신 ────────────────────────────────────────────────

/** 끊긴 땅이 가장 많이 돌아오는 통신 공사를 정한다. 없으면 빼앗은 통신소를 미리 이어 둔다. 이번 턴에 빼앗은 곳까지 보고 정하려고 턴을 마치기 전에 한다. 난이도가 낮으면 한 턴에 한 곳만 한다. */
function connectUp(w) {
  if (!w.profile.plan && w.me.works.length) return null
  const [best] = worksFor(w.ctx, w.view, w.seat)
  return best ? { type: 'work', work: best.work } : null
}

/** 상대의 거점 통신소를 부순다. 이번 턴 안에 부술 수 있고 많이 끊기는 곳만 친다. */
function demolishers(w) {
  const { ctx, view, seat, held, me } = w
  if (!hasRelay(ctx) || !w.profile.plan) return null
  // 여러 회선을 이어 주는 통신소만 부술 값이 있다.
  const lines = new Map()
  for (const x of view.relay.circuits) for (const s of x.slice(0, 2)) lines.set(s, (lines.get(s) ?? 0) + 1)
  const targets = view.owner.flatMap((_, to) => isEnemy(w, to) && view.relay.up[to] && lines.get(to) > 1 && held[view.owner[to]].has(to) ? [to] : [])
  const guns = ['shell', 'rocket', 'broadside'].some(id => perk(ctx, view, seat, id)) ? [...w.mine].filter(i => (view.troops[i] - view.tired[i]) * ctx.rules.fire.shell >= 2 && spare(w, i) <= 0) : []
  const bases = sorties(ctx, view, seat) ? me.wings.filter(x => x.ready && acts(w, x.at, 1)) : [], kinds = kindsOf(ctx, view, seat)
  /** 이번 턴에 to를 칠 수 있는 공격 [{ cmd, damage }]. 피해가 큰 것부터다. 비행단마다 가장 센 편대로 뜰 수 있는 만큼 센다. */
  const attacks = to => {
    const list = [], add = (cmd, x, times = 1) => { if (x.station) for (let k = 0; k < times; k++) list.push({ cmd: { ...cmd, target: 'station' }, damage: x.station.damage }) }
    for (const { at: from, ready } of bases) {
      const x = max(kinds.filter(kind => ctx.map.dist[from][to] <= strikeRange(ctx, kind)).map(kind => ({ kind, ...strikePlan(ctx, view, seat, kind, from, to, held, 'station') })), x => x.station?.damage ?? 0)
      if (x) add({ type: 'strike', kind: x.kind, from, to }, x, Math.ceil(ready / ctx.rules.air.size))
    }
    list.sort((a, b) => b.damage - a.damage).splice(sorties(ctx, view, seat))
    if (!me.fired && perk(ctx, view, seat, 'missile')) add({ type: 'missile', to }, missilePlan(ctx, view, seat, to, held, 'station'))
    for (const from of guns) if (ctx.map.dist[from][to] <= 2) add({ type: 'shell', from, to }, shellPlan(ctx, view, seat, from, to, w.mine, 'station'))
    return list.sort((a, b) => b.damage - a.damage)
  }
  const best = max(targets.flatMap(to => {
    // 이번 턴 안에 부술 수 있을 때만 친다. 공격 한 번에 끊기는 땅으로 견주므로 치기 시작한 곳을 먼저 끝낸다.
    const list = attacks(to)
    let left = ctx.rules.relay.strength - harmOf(view, to), n = 0
    while (left > 0 && n < list.length) left -= list[n++].damage
    const gain = left > 0 ? 0 : severing(cutByBreak(ctx, view, seat, to, held))
    return gain >= 1 ? [{ cmd: list[0].cmd, gain: gain / n + (harmOf(view, to) ? 100 : 0) }] : []
  }), x => x.gain)
  return best?.cmd ?? null
}

/** 미사일은 지상군이 바로 칠 수 있는 큰 적에게 쏜다. 그런 곳이 없으면 닿는 곳에서 가장 큰 적을 친다. */
function launch(w) {
  const { ctx, view, seat, held } = w
  if (view.seats[seat].fired || !perk(ctx, view, seat, 'missile')) return null
  const front = fronts(w), plans = view.owner.flatMap((_, to) => isEnemy(w, to) && !node(w, to).sea && view.troops[to] > 1 ? [{ to, ...missilePlan(ctx, view, seat, to, held) }] : [])
  const best = max(plans.filter(x => !x.error), x => x.hit.lost * 2 + view.troops[x.to] * 0.1 + (front.has(x.to) ? 3 + targetValue(w, x.to) * 0.3 : 0) + (x.hit.left ? 0 : grounding(w, x.to)))
  return best ? { type: 'missile', to: best.to } : null
}

/**
 * 포격. idle이면 진격에 쓰지 않을 부대(남겨 둘 병력만 있는 곳과 함대)만 먼저 쏘고, 아니면 진격하지 않은 부대가 모두 쏜다.
 * 1명만 줄이는 포격은 그것으로 비울 때만 한다. 사람이 오래 기다리지 않게 하려는 것이다.
 */
function barrage(w, idle = false) {
  const { ctx, view, seat, mine } = w
  if (!['shell', 'rocket', 'broadside'].some(id => perk(ctx, view, seat, id))) return null
  const plans = [...mine].filter(i => view.troops[i] > view.tired[i] && acts(w, i) && (!idle || node(w, i).sea || spare(w, i) <= 0)).flatMap(from => {
    const near = neighbors(w, from), reach = perk(ctx, view, seat, 'rocket') && !node(w, from).sea ? new Set(near.flatMap(i => [i, ...neighbors(w, i)])) : near
    return [...reach].filter(to => isEnemy(w, to) && view.troops[to]).map(to => ({ to, ...shellPlan(ctx, view, seat, from, to, mine) })).filter(x => !x.error && (x.hit.lost > 1 || !x.hit.left))
  })
  const best = max(plans, x => x.hit.lost + (x.hit.left ? 0 : 1 + grounding(w, x.to)) + targetValue(w, x.to) * 0.1)
  return best ? { type: 'shell', from: best.from, to: best.to } : null
}

/** 미뤄 둔 충원 병력을 가장 위태로운 전선에 놓는다. 이번 턴에 점령한 곳도 된다. */
function reinforce(w) {
  const { me, view, mine } = w
  if (!me.pool) return null
  const base = emptyBase(w)
  if (base !== undefined) return { type: 'deploy', region: base, troops: Math.min(me.pool, w.ctx.rules.march.garrison) }
  const land = [...mine].filter(i => !node(w, i).sea), region = max(land.filter(i => isFront(w, i)), i => threat(w, i) - view.troops[i] + (view.moved[i] ? 1 : 0)) ?? me.capital ?? land[0]
  return region === undefined || region === null ? null : { type: 'deploy', region, troops: me.pool }
}

/** 한 부대로는 못 이기는 적을 맞닿은 여러 부대가 차례로 쳐서 이길 수 있으면 첫 공격을 돌려준다. 가장 센 부대가 마지막에 들어간다. only를 적으면 그곳만 친다. */
function gang(w, only) {
  const { ctx, view, seat, held } = w, options = []
  if (perk(ctx, view, seat, 'joint')) return together(w, only)
  for (const [to, units] of fronts(w)) {
    if (only && !only.has(to)) continue
    let left = view.troops[to], lost = 0
    const [last, ...rest] = units, first = []
    if (!isEnemy(w, to) || !rest.length) continue
    for (const u of rest) {
      if (Math.ceil(left * last.ratio - 1e-9) < last.n) break
      first.push(u)
      lost += u.n
      left = Math.max(1, left - Math.floor(u.n / u.ratio))
    }
    const cost = Math.ceil(left * last.ratio - 1e-9)
    if (first.length && cost < last.n) options.push({ path: [first.at(-1).i, to], troops: first.at(-1).n, score: targetValue(w, to) + sway(w, to) - (lost + cost) * 0.15 })
  }
  return max(options, x => x.score) ?? null
}

/** 합동 공격. 센 부대부터 이길 만큼만 모은다. 한 부대로 이기는 곳도 함께 치면 덜 잃을 때가 있다. */
function together(w, only) {
  const { ctx, view, seat, held, mine } = w, options = []
  for (const [to, units] of fronts(w)) {
    if (only && !only.has(to) || units.length < 2 || !view.troops[to]) continue
    const able = new Set(joiners(ctx, view, seat, to, mine).map(x => x.at)), list = units.filter(u => able.has(u.i)).map(u => ({ at: u.i, troops: u.n }))
    for (let k = 2; k <= list.length; k++) {
      const from = list.slice(0, k), { error, win, lost, stay } = jointPlan(ctx, view, seat, to, from, held)
      if (error || !win || stay <= ctx.rules.march.garrison && k < list.length) continue
      options.push({ to, from, score: targetValue(w, to) + sway(w, to) - lost[0] * 0.15 })
      break
    }
  }
  return max(options, x => x.score) ?? null
}

/** 수도가 위협받고 잃으면 흩어질 땅이 많으면, 적에게서 가장 먼 곳을 임시 수도로 정해 둔다. */
function prepareCapital(w) {
  const { ctx, view, me, mine } = w
  if (me.standby !== null || !threat(w, me.capital)) return null
  if ([...mine].filter(i => !node(w, i).sea && ctx.map.dist[me.capital][i] > 1).length < 3) return null
  const enemies = view.owner.flatMap((_, i) => isEnemy(w, i) ? [i] : [])
  const region = max([...mine].filter(i => !node(w, i).sea && i !== me.capital), i => Math.min(...enemies.map(j => ctx.map.dist[i][j])))
  return region === undefined ? null : { type: 'standby', region }
}

// ── 다리 ────────────────────────────────────────────────

/** 지금 다리 일을 할 수 있는 다리 */
function bridgesOf(w, up) {
  return w.ctx.map.bridges.flatMap((b, i) => {
    const s = w.view.bridges[i]
    return s.up === up && b.ends.some(e => w.mine.has(e)) && !bridgeError(w.ctx, w.view, w.seat, b.ends) ? [i] : []
  })
}

/** 기갑이 from에서 한 번에 갈 수 있는 곳. bridge는 없는 셈 친다. */
function tankReach(w, from, bridge) {
  const { nodes, near } = w.ctx.map, seen = new Set([from]), seat = w.view.owner[from]
  let edge = [from]
  for (let k = 0; k < w.ctx.rules.march.reach; k++) edge = edge.flatMap(a => [...near[a]].flatMap(([b, link]) => {
    if (seen.has(b) || link.type === 'river' && (link.bridge < 0 || link.bridge === bridge || !w.view.bridges[link.bridge].up)) return []
    if (nodes[b].sea && w.view.owner[b] !== seat || entryError(w.ctx, w.view, seat, a, b)) return []
    seen.add(b)
    return [b]
  }))
  return seen
}

/**
 * 다리 건너의 기갑에 밀리는 정도. 0이면 밀리지 않는다.
 * 건너편에 이쪽보다 큰 기갑 부대가 있고, 그 부대가 이쪽에 닿는 길이 이 다리뿐일 때 끊을 값이 있다.
 */
function pressure(w, bridge) {
  const { ctx, view } = w, { ends } = ctx.map.bridges[bridge]
  const here = ends.find(e => w.mine.has(e)), there = ends.find(e => e !== here), enemy = view.owner[there]
  if (here === undefined || !isEnemy(w, there) || !has(view, enemy, 'armor') || entryError(ctx, view, enemy, there, here)) return 0
  const mass = w.held[enemy], lines = distances(ctx.map, there, i => mass.has(i))
  const force = max([...mass].filter(i => lines[i] < ctx.rules.march.reach), i => view.troops[i])
  if (force === undefined) return 0
  const size = view.troops[force], own = Math.max(...[here, ...neighbors(w, here).filter(j => w.mine.has(j))].map(i => view.troops[i]))
  if (size <= own || tankReach(w, force, bridge).has(here)) return 0
  return worth(node(w, here)) + 8 / (1 + ctx.map.dist[w.me.capital][here]) + (size - own) * 0.1
}

function cutBridge(w) {
  const best = max(bridgesOf(w, true).map(i => ({ i, risk: pressure(w, i) })).filter(x => x.risk > 0), x => x.risk)
  return best ? { type: 'demolish', link: w.ctx.map.bridges[best.i].ends } : null
}

/** 할 일이 없을 때 기갑이 건널 다리를 복구한다. 건너편이 적이면 곧 다시 끊기므로, 보병으로 건너편을 차지한 다음에 잇는다. */
function repairBridge(w) {
  if (!has(w.view, w.seat, 'armor')) return null
  const { bridges } = w.ctx.map, link = bridgesOf(w, false).find(i => !bridges[i].ends.some(e => isEnemy(w, e)))
  return link === undefined ? null : { type: 'rebuild', link: bridges[link].ends }
}

/** 후방의 부대를 큰 것부터 하나씩 전선 쪽으로 옮긴다. */
function regroup(w) {
  const { ctx, view, seat, mine } = w, inside = i => mine.has(i), reach = moveReach(ctx, view, seat)
  for (const rear of [...mine].filter(i => !node(w, i).sea && acts(w, i) && spare(w, i) > 1 && !isFront(w, i)).sort((a, b) => view.troops[b] - view.troops[a])) {
    const dist = distances(ctx.map, rear, inside)
    const goal = [...mine].filter(i => !node(w, i).sea && isFront(w, i) && dist[i] < Infinity).sort((a, b) => dist[a] - dist[b])[0]
    if (goal === undefined) continue
    const back = distances(ctx.map, goal, inside), troops = spare(w, rear), path = [rear]
    while (path.at(-1) !== goal && path.length <= reach) path.push(neighbors(w, path.at(-1)).find(j => back[j] === back[path.at(-1)] - 1))
    while (path.length > 1 && node(w, path.at(-1)).sea) path.pop() // 바다에서 멈추면 함대가 된다
    if (path.length > 1 && !marchPlan(ctx, view, seat, path, troops, w.held).error) return { type: 'march', path, troops }
  }
  return null
}
