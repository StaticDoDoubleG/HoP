// 컴퓨터 세력. 사람과 같은 상태(view)를 보고 같은 명령만 낸다. 난이도는 profiles의 숫자로만 조절한다.
// 난이도 'idle'은 샌드박스에서 상대를 세워 둘 때 쓴다. 충원 병력만 수도에 놓고 턴을 마친다.
import { distances } from '../core/map.js'
import { NEUTRAL, canBase, commandMap, entryError, has, holdings, marchPlan, marcher, movable, opsPerTurn, researchError } from '../core/game.js'

export const profiles = {
  // guard: 수도 수비량(1이면 가장 큰 위협을 겨우 막는 병력). noise: 판단 흔들림. ops: 한 턴에 쓰는 작전의 비율.
  // plan: 충원을 나누고 수도 공략, 임시 수도, 다리까지 챙기는가.
  easy:   { guard: 0.3, noise: 0.8,  ops: 0.4,  plan: false },
  normal: { guard: 0.5, noise: 0.6,  ops: 0.88, plan: true },
  hard:   { guard: 1,   noise: 0.05, ops: 1,    plan: true }
}

export function decide(ctx, view, seat, level, random) {
  const held = commandMap(ctx, view)
  const w = { ctx, view, seat, random, held, mine: held[seat], me: view.seats[seat], profile: profiles[level], advance: marcher(ctx, view, seat, held), values: new Map() }
  // 상대가 하나만 남으면 그 수도로 병력을 모은다. 여럿이 겨룰 때 한쪽에 힘을 쏟으면 다른 세력이 이득을 본다.
  w.duel = view.seats.filter(s => s.alive).length === 2
  if (view.phase === 'pick') return pick(w)
  if (level === 'idle' && view.phase !== 'capital') return view.phase === 'deploy' ? { type: 'deploy', region: w.me.capital, troops: w.me.pool } : { type: 'end' }
  if (view.phase === 'capital') return { type: 'capital', region: newCapital(w) }
  return research(w) ?? air(w) ?? (view.phase === 'deploy' ? deploy(w) : operate(w))
}

const max = (list, score) => list.reduce((best, x) => { const s = score(x); return best && best.s >= s ? best : { x, s } }, null)?.x
const neighbors = (w, i) => [...w.ctx.map.near[i].keys()]
const node = (w, i) => w.ctx.map.nodes[i]
const isEnemy = (w, i) => w.view.owner[i] !== w.seat && w.view.owner[i] !== NEUTRAL
/** 새로 차지하거나 되찾을 곳인가 */
const isTarget = (w, i) => w.view.owner[i] !== w.seat || w.view.loose[i]
const worth = n => n.sea ? 0 : 1 + n.grain * 0.3 + n.industry * 0.3

/** 몇 칸 안에 좋은 땅이 많은 곳에서 시작한다. 다른 세력의 수도와는 진격 거리보다 멀리 떨어지고, 세력이 많아 사이에 끼기 쉬우면 더 떨어진다. */
function pick(w) {
  const { ctx, view } = w, { dist, land } = ctx.map, { reach } = ctx.rules.march, taken = view.seats.flatMap(s => s.capital ?? [])
  const good = i => land.reduce((s, j) => s + (dist[i][j] <= 3 ? worth(node(w, j)) / (1 + dist[i][j]) : 0), 0)
  const room = i => Math.min(1, ...taken.map(c => dist[i][c] / (reach + view.seats.length / 2)))
  return { type: 'pick', region: max(land.filter(i => view.owner[i] === NEUTRAL), i => good(i) * room(i) * (0.8 + w.random() * 0.4)) }
}

function newCapital(w) {
  const own = holdings(w.view, w.seat).filter(i => !node(w, i).sea)
  const near = i => [i, ...neighbors(w, i).filter(j => w.view.owner[j] === w.seat)]
  return max(own, i => near(i).reduce((s, j) => s + w.view.troops[j] + worth(node(w, j)), 0) - threat(w, i))
}

// ── 연구 ────────────────────────────────────────────────

function research(w) {
  if (!w.view.options.tech) return null
  const { ctx, view, seat, me } = w, tree = ctx.rules.tech
  // 고지에 막혀 있으면 고지를 여는 기술부터, 아니면 전투력과 공군을 먼저 연구한다.
  const blocked = [...w.mine].some(i => neighbors(w, i).some(j => view.owner[j] !== seat && (node(w, j).highland || ctx.map.near[i].get(j).type === 'pass')))
  const order = blocked && !has(view, seat, 'signals') && !has(view, seat, 'artillery')
    ? ['signals', 'artillery', 'armor', 'air'] : ['armor', 'signals', 'air', 'network', 'artillery', 'carrier']
  const possible = tech => {
    const rich = { ...view, seats: view.seats.map((s, i) => i === seat ? { ...me, points: Infinity } : s) }
    return Object.hasOwn(tree, tech) && !researchError(ctx, rich, seat, tech)
  }
  const goal = order.find(possible)
  return goal && me.points >= tree[goal].cost ? { type: 'research', tech: goal } : null
}

// ── 공군 ────────────────────────────────────────────────

/** 가장 많은 적을 사거리에 두는 기지로 옮긴다. 전선에 바로 붙은 곳은 빼앗기기 쉬워 덜 고른다. */
function air(w) {
  const { ctx, view, me } = w, { range } = ctx.rules.air
  const wing = me.wings.findIndex(x => !x.moved && x.at === null)
  const index = wing >= 0 ? wing : me.wings.findIndex(x => !x.moved)
  if (index < 0) return null
  const enemies = view.owner.flatMap((_, i) => isEnemy(w, i) ? [i] : [])
  const score = i => enemies.reduce((s, j) => s + (ctx.map.dist[i][j] <= range ? 1 + view.troops[j] * 0.2 : 0), 0)
    - (neighbors(w, i).some(j => isEnemy(w, j)) ? 2 : 0) + view.troops[i] * 0.05
  const best = max([...w.mine].filter(i => canBase(ctx, view, w.seat, i, w.mine)), score), now = me.wings[index].at
  return best !== undefined && best !== now && (now === null || score(best) > score(now) + 2) ? { type: 'air', wing: index, region: best } : null
}

// ── 병력 ────────────────────────────────────────────────

/** 진격 거리 안에 있는 가장 큰 적 병력 */
function threat(w, i) {
  const { dist } = w.ctx.map, { reach } = w.ctx.rules.march
  return w.view.owner.reduce((most, _, j) => isEnemy(w, j) && dist[i][j] <= reach && w.held[w.view.owner[j]].has(j) ? Math.max(most, w.view.troops[j]) : most, 0)
}

function guardNeed(w) {
  const { combat } = w.ctx.rules
  return Math.max(1, Math.ceil(threat(w, w.me.capital) / (combat.defense * combat.capital) * w.profile.guard))
}

function spare(w, i) {
  const keep = i === w.me.capital ? guardNeed(w) : 1
  return Math.min(movable(w.ctx, w.view, i), w.view.troops[i] - keep)
}

/** 지방을 많이 차지할수록 나머지도 값지다. 한 번 판단하는 동안은 값이 같으므로 기억해 둔다. */
function targetValue(w, i) {
  if (!isTarget(w, i)) return 0
  if (!w.values.has(i)) w.values.set(i, measure(w, i))
  return w.values.get(i)
}

function measure(w, i) {
  const { view, seat, ctx } = w, n = node(w, i), owner = view.owner[i]
  if (n.sea) return 0.4 + neighbors(w, i).filter(j => !node(w, j).sea && isTarget(w, j)).length * 0.25 + (owner === NEUTRAL ? 0 : 1)
  w.shares ??= new Map(ctx.map.zones.map(z => [z.id, z.regions.filter(j => view.owner[j] === seat).length / z.regions.length]))
  if (!isEnemy(w, i)) return worth(n) + (w.shares.get(n.zone) ?? 0)
  // 상대가 하나면 그 수도에 가까울수록 값지다. 그래야 병력이 한 방향으로 모여 전선을 뚫는다.
  const { capital } = view.seats[owner], near = capital === null || !w.duel ? 0 : Math.max(0, 1 - ctx.map.dist[capital][i] / 8)
  return worth(n) + (w.shares.get(n.zone) ?? 0) + 1.5 + near * 4 + (capital === i ? 8 : 0)
}

/** 이 병력으로 갈 수 있는 가장 좋은 진격로. 한 칸씩 늘리며 이득이 있을 때만 더 간다. */
function bestMarch(w, from, troops) {
  const { ctx, advance } = w, { reach } = ctx.rules.march
  const extend = (march, to) => {
    if (!march.run || march.path.includes(to)) return null
    const step = advance(march.run, march.path.at(-1), to)
    if (step.error || !step.win) return null
    const lost = march.lost + step.lost[0], value = march.value + targetValue(w, to)
    return { path: [...march.path, to], troops, run: step.next, lost, value, score: value - lost * 0.15 + (w.random() - 0.5) * w.profile.noise * 6 }
  }
  // 후방에 있으면 내 땅과 내 바다를 지나 전선까지 간 다음 공격한다.
  const starts = [], seen = new Set([from])
  let edge = [{ path: [from], run: { n: troops, heavy: true }, lost: 0, value: 0 }]
  for (let k = 0; k < reach && edge.length; k++) {
    const next = []
    for (const now of edge) for (const to of neighbors(w, now.path.at(-1))) {
      if (isTarget(w, to)) starts.push(extend(now, to))
      else if (!seen.has(to)) { seen.add(to); next.push({ ...now, path: [...now.path, to], run: advance(now.run, now.path.at(-1), to).next }) }
    }
    edge = next
  }
  let best = null
  for (let now of starts) while (now) {
    if (!best || now.score > best.score) best = now
    if (now.path.length > reach) break
    const next = max(neighbors(w, now.path.at(-1)).filter(b => isTarget(w, b) && !node(w, b).sea).map(b => extend(now, b)).filter(Boolean), x => x.score)
    now = next && next.score > now.score ? next : null
  }
  return best
}

const isFront = (w, i) => neighbors(w, i).some(j => isTarget(w, j) && (isEnemy(w, j) || !entryError(w.ctx, w.view, w.seat, i, j)))

/**
 * 병력을 더해 진격의 값이 가장 많이 오르는 전선에 놓는다. 먼저 작전 수로 나눈 만큼 놓아 보고, 그걸로 모자라면 한곳에 모은다.
 * 둘이 겨루면서 전선이 충원보다 길면, 나눈 병력으로는 뚫지 못하므로 처음부터 모은다.
 */
function deploy(w) {
  const { capital, pool } = w.me, lack = guardNeed(w) - w.view.troops[capital]
  const blow = w.profile.plan && w.duel && siege(w, pool)
  if (blow) return { type: 'deploy', region: blow.near, troops: pool }
  if (lack > 0) return { type: 'deploy', region: capital, troops: Math.min(lack, pool) }
  const front = [...w.mine].filter(i => isFront(w, i)), score = (i, troops) => troops > 0 ? bestMarch(w, i, troops)?.score ?? 0 : 0
  const now = new Map(front.map(i => [i, Math.max(0, score(i, spare(w, i)))])), part = w.profile.plan && !(w.duel && front.length > pool) ? Math.ceil(pool / w.view.opsLeft) : pool
  for (const troops of new Set([part, pool])) {
    const best = max(front.map(i => ({ i, gain: score(i, spare(w, i) + troops) - now.get(i) })).filter(x => x.gain > 0), x => x.gain)
    if (best) return { type: 'deploy', region: best.i, troops }
  }
  return { type: 'deploy', region: max(front.filter(i => !node(w, i).sea), i => threat(w, i)) ?? capital, troops: pool }
}

function operate(w) {
  const { mine, profile } = w, all = opsPerTurn(w.ctx), left = Math.round(all * profile.ops) - (all - w.view.opsLeft)
  if (left <= 0) return { type: 'end' }
  const first = profile.plan && w.duel && siege(w)?.march
  if (first) return first
  const best = max([...mine].flatMap(i => {
    const troops = spare(w, i), found = troops > 0 && bestMarch(w, i, troops)
    return found ? [found] : []
  }), x => x.score)
  // 진격이 먼저다. 다리는 그 턴의 마지막 작전이거나 칠 곳이 없을 때 끊고, 지금 건너려는 다리는 두어야 한다.
  const path = best?.score > 0 ? best.path : [], cut = profile.plan && (left === 1 || !path.length) && cutBridge(w, path)
  if (cut) return cut
  if (best && best.score > 0) return { type: 'march', path: best.path, troops: best.troops }
  return (profile.plan && (prepareCapital(w) ?? repairBridge(w))) || regroup(w) || { type: 'end' }
}

/**
 * 남은 작전 안에 여러 부대가 차례로 쳐서 적의 수도를 빼앗을 수 있으면 첫 공격(march)과 가장 가까운 부대의 자리(near)를 돌려준다.
 * extra는 아직 배치하지 않은 병력이다. 가장 가까운 부대에 더해서 따진다.
 */
function siege(w, extra = 0) {
  const { ctx, view, seat, mine, advance } = w, { reach } = ctx.rules.march
  for (const [enemy, { capital, alive }] of view.seats.entries()) {
    if (enemy === seat || !alive || capital === null) continue
    const dist = distances(ctx.map, capital, i => mine.has(i))
    const near = [...mine].filter(i => dist[i] <= reach).sort((a, b) => dist[a] - dist[b])
    if (!near.length) continue
    const units = near.map((i, k) => ({ i, n: spare(w, i) + (k ? 0 : extra) })).filter(u => u.n > 0).flatMap(({ i, n }) => {
      const path = [i]
      while (path.at(-1) !== capital) path.push(neighbors(w, path.at(-1)).find(j => dist[j] === dist[path.at(-1)] - 1))
      let run = { n, heavy: true }
      for (let k = 1; run && k < path.length - 1; k++) run = advance(run, path[k - 1], path[k]).next
      const hit = run && advance(run, path.at(-2), capital)
      return hit && !hit.error ? [{ path, troops: n, each: hit.power[0] / hit.power[1] }] : []
    }).sort((a, b) => b.troops * b.each - a.troops * a.each).slice(0, view.opsLeft).reverse()
    let left = view.troops[capital]
    for (const u of units) {
      if (Math.ceil(left / u.each - 1e-9) < u.troops) return { near: near[0], march: { type: 'march', path: units[0].path, troops: units[0].troops } }
      left = Math.max(1, left - Math.floor(u.troops * u.each))
    }
  }
  return null
}

/** 수도가 위협받고 잃으면 흩어질 땅이 많으면, 남는 작전으로 적에게서 가장 먼 곳을 임시 수도로 정해 둔다. */
function prepareCapital(w) {
  const { ctx, view, me, mine } = w
  if (me.standby !== null || has(view, w.seat, 'network') || !threat(w, me.capital)) return null
  if ([...mine].filter(i => !node(w, i).sea && ctx.map.dist[me.capital][i] > 1).length < 3) return null
  const enemies = view.owner.flatMap((_, i) => isEnemy(w, i) ? [i] : [])
  const region = max([...mine].filter(i => !node(w, i).sea && i !== me.capital), i => Math.min(...enemies.map(j => ctx.map.dist[i][j])))
  return region === undefined ? null : { type: 'standby', region }
}

// ── 다리 ────────────────────────────────────────────────

function bridgesOf(w, up) {
  return w.ctx.map.bridges.flatMap((b, i) => {
    const s = w.view.bridges[i]
    return s.up === up && s.by === null && b.ends.some(e => w.mine.has(e)) ? [i] : []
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

function cutBridge(w, path) {
  const crossed = i => w.ctx.map.bridges[i].ends.every(e => path.includes(e))
  const best = max(bridgesOf(w, true).filter(i => !crossed(i)).map(i => ({ i, risk: pressure(w, i) })).filter(x => x.risk > 0), x => x.risk)
  return best ? { type: 'demolish', link: w.ctx.map.bridges[best.i].ends } : null
}

/** 할 일이 없을 때 기갑이 건널 다리를 복구한다. 건너편이 적이면 곧 다시 끊기므로, 보병으로 건너편을 차지한 다음에 잇는다. */
function repairBridge(w) {
  if (!has(w.view, w.seat, 'armor')) return null
  const { bridges } = w.ctx.map, link = bridgesOf(w, false).find(i => !bridges[i].ends.some(e => isEnemy(w, e)))
  return link === undefined ? null : { type: 'rebuild', link: bridges[link].ends }
}

/** 공격할 곳이 없으면 후방의 큰 부대를 전선 쪽으로 옮긴다. */
function regroup(w) {
  const { ctx, view, seat, mine } = w, inside = i => mine.has(i)
  for (const rear of [...mine].filter(i => !node(w, i).sea && !isFront(w, i) && spare(w, i) > 1).sort((a, b) => view.troops[b] - view.troops[a])) {
    const dist = distances(ctx.map, rear, inside)
    const goal = [...mine].filter(i => !node(w, i).sea && isFront(w, i) && dist[i] < Infinity).sort((a, b) => dist[a] - dist[b])[0]
    if (goal === undefined) continue
    const back = distances(ctx.map, goal, inside), troops = spare(w, rear), path = [rear]
    while (path.at(-1) !== goal && path.length <= ctx.rules.march.reach) path.push(neighbors(w, path.at(-1)).find(j => back[j] === back[path.at(-1)] - 1))
    while (path.length > 1 && node(w, path.at(-1)).sea) path.pop() // 바다에서 멈추면 함대가 된다
    if (path.length > 1 && !marchPlan(ctx, view, seat, path, troops, w.held).error) return { type: 'march', path, troops }
  }
  return null
}
