// 컴퓨터 세력. 사람과 같은 상태(view)를 보고 같은 명령만 낸다. 난이도는 profiles의 숫자로만 조절한다.
import { distances } from '../core/map.js'
import { NEUTRAL, canBase, commandMap, entryError, has, holdings, marchPlan, movable, researchError } from '../core/game.js'

export const profiles = {
  // guard: 수도 수비량(1이면 가장 큰 위협을 겨우 막는 병력). noise: 판단 흔들림.
  // plan: 임시 수도와 다리까지 챙기는가.
  easy:   { guard: 0.3, noise: 0.8,  plan: false },
  normal: { guard: 1.0, noise: 0.25, plan: true },
  hard:   { guard: 1.5, noise: 0.05, plan: true }
}

export function decide(ctx, view, seat, level, random) {
  const held = commandMap(ctx, view)
  const w = { ctx, view, seat, random, held, mine: held[seat], me: view.seats[seat], profile: profiles[level] }
  if (view.phase === 'pick') return pick(w)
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

function pick(w) {
  const free = w.ctx.map.land.filter(i => w.view.owner[i] === NEUTRAL)
  return { type: 'pick', region: max(free, i => worth(node(w, i)) * (0.5 + w.random())
    + neighbors(w, i).reduce((s, j) => s + (entryError(w.ctx, w.view, w.seat, i, j) ? 0 : worth(node(w, j)) * 0.2), 0)) }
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

function targetValue(w, i) {
  const { view, seat, ctx } = w, n = node(w, i), owner = view.owner[i]
  if (!isTarget(w, i)) return 0
  if (n.sea) return 0.4 + neighbors(w, i).filter(j => !node(w, j).sea && isTarget(w, j)).length * 0.25 + (owner === NEUTRAL ? 0 : 1)
  const zone = ctx.map.zones.find(z => z.regions.includes(i))
  const share = zone ? zone.regions.filter(j => view.owner[j] === seat).length / zone.regions.length : 0
  return worth(n) + share + (owner !== NEUTRAL && owner !== seat ? 1.5 : 0) + (owner >= 0 && view.seats[owner].capital === i ? 8 : 0)
}

/** 이 병력으로 갈 수 있는 가장 좋은 진격로. 한 칸씩 늘리며 이득이 있을 때만 더 간다. */
function bestMarch(w, from, troops) {
  const { ctx, view, seat } = w, list = view.troops.slice()
  list[from] = Math.max(list[from], troops + view.tired[from] + 1) // 아직 배치하지 않은 병력까지 있다고 본다
  const guess = { ...view, troops: list }
  const evaluate = path => {
    const plan = marchPlan(ctx, guess, seat, path, troops, w.held)
    if (plan.error || !plan.steps.every(s => s.win) || plan.steps.length < path.length - 1) return null
    const lost = plan.steps.reduce((s, x) => s + x.lost[0], 0)
    const value = plan.steps.reduce((s, x) => s + targetValue(w, x.to), 0)
    return { path, troops, score: value - lost * 0.15 + (w.random() - 0.5) * w.profile.noise * 6 }
  }
  let best = null
  const starts = neighbors(w, from).flatMap(a => isTarget(w, a) ? [[from, a]]
    : node(w, a).sea ? neighbors(w, a).filter(b => b !== from && isTarget(w, b)).map(b => [from, a, b]) : [])
  for (const start of starts) {
    let now = evaluate(start)
    while (now) {
      if (!best || now.score > best.score) best = now
      if (now.path.length > ctx.rules.march.reach) break
      const more = neighbors(w, now.path.at(-1)).filter(b => isTarget(w, b) && !node(w, b).sea && !now.path.includes(b)).map(b => evaluate([...now.path, b])).filter(Boolean)
      const next = max(more, x => x.score)
      if (!next || next.score <= now.score) break
      now = next
    }
  }
  return best
}

const isFront = (w, i) => neighbors(w, i).some(j => isTarget(w, j) && (isEnemy(w, j) || !entryError(w.ctx, w.view, w.seat, i, j)))

function deploy(w) {
  const { capital, pool } = w.me, lack = guardNeed(w) - w.view.troops[capital]
  if (lack > 0) return { type: 'deploy', region: capital, troops: Math.min(lack, pool) }
  const front = [...w.mine].filter(i => isFront(w, i))
  const best = max(front.flatMap(i => {
    const troops = spare(w, i) + pool, found = troops > 0 && bestMarch(w, i, troops)
    return found ? [{ ...found, from: i }] : []
  }), x => x.score)
  return { type: 'deploy', region: best?.from ?? max(front.filter(i => !node(w, i).sea), i => threat(w, i)) ?? capital, troops: pool }
}

function operate(w) {
  const { mine, profile } = w
  const cut = profile.plan && cutBridge(w)
  if (cut) return cut
  const best = max([...mine].flatMap(i => {
    const troops = spare(w, i), found = troops > 0 && bestMarch(w, i, troops)
    return found ? [found] : []
  }), x => x.score)
  if (best && best.score > 0) return { type: 'march', path: best.path, troops: best.troops }
  return (profile.plan && (prepareCapital(w) ?? repairBridge(w))) || regroup(w) || { type: 'end' }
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

function bridgesOf(w, up) {
  return w.ctx.map.bridges.flatMap((b, i) => {
    const s = w.view.bridges[i]
    return s.up === up && s.by === null && b.ends.some(e => w.mine.has(e)) ? [b.ends] : []
  })
}

/** 기갑을 가진 더 큰 적이 다리 건너에 있고 내게 기갑이 없으면 다리를 끊는다. */
function cutBridge(w) {
  const { view, seat } = w
  if (has(view, seat, 'armor')) return null
  const link = bridgesOf(w, true).find(ends => {
    const mine = ends.find(e => w.mine.has(e)), other = ends.find(e => e !== mine)
    return isEnemy(w, other) && has(view, view.owner[other], 'armor') && view.troops[other] > view.troops[mine]
  })
  return link ? { type: 'demolish', link } : null
}

function repairBridge(w) {
  if (!has(w.view, w.seat, 'armor')) return null
  const link = bridgesOf(w, false)[0]
  return link ? { type: 'rebuild', link } : null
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
