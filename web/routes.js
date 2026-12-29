// 목적지만 눌러도 되도록 경로를 찾는다. 되는지, 얼마나 잃는지는 모두 엔진의 marchPlan이 정한다.
import { commandMap, marchPlan, movable } from '../src/core/game.js'

/** from에서 닿는 모든 곳 → 가장 좋은 경로. 이기는 길, 짧은 길, 덜 잃는 길 순으로 고른다. */
export function routes(ctx, view, seat, from, troops = movable(ctx, view, from)) {
  const held = commandMap(ctx, view), best = new Map()
  const better = (a, b) => !b || (a.win !== b.win ? a.win : a.path.length !== b.path.length ? a.path.length < b.path.length : a.lost < b.lost)
  const visit = path => {
    for (const next of ctx.map.near[path.at(-1)].keys()) {
      if (path.includes(next)) continue
      const now = [...path, next], { error, steps } = marchPlan(ctx, view, seat, now, troops, held)
      if (error || steps.length < now.length - 1) continue
      const found = { path: now, win: steps.at(-1).win, lost: steps.reduce((s, x) => s + x.lost[0], 0) }
      if (better(found, best.get(next))) best.set(next, found)
      if (found.win && now.length <= ctx.rules.march.reach) visit(now)
    }
  }
  if (troops > 0) visit([from])
  return best
}

/** 갈 수 없는 까닭 */
export function whyNot(ctx, view, seat, from, to) {
  const { dist, near } = ctx.map
  if (!movable(ctx, view, from)) return '움직일 수 있는 병력이 없다'
  if (dist[from][to] > ctx.rules.march.reach) return `한 번에 ${ctx.rules.march.reach}칸까지 간다`
  const path = [from]
  while (path.at(-1) !== to) path.push([...near[path.at(-1)].keys()].find(n => dist[n][to] === dist[path.at(-1)][to] - 1))
  return marchPlan(ctx, view, seat, path, movable(ctx, view, from)).error ?? '가는 길에서 병력이 모두 멈춘다'
}
