// 목적지만 눌러도 되도록 길을 찾는다. 이기는지, 얼마나 잃는지는 엔진의 계산(marcher)을 그대로 따른다.
import { commandMap, marchPlan, marcher, movable, moveReach, runKey } from '../src/core/game.js'

/**
 * from에서 갈 수 있는 모든 곳 → { path, win, lost }. 이기는 길, 짧은 길, 병력이 많이 남는 길 순으로 고른다.
 * 한 칸씩 넓혀 가며 칸마다 병력이 가장 많이 남는 길만 이어 가므로, 진격 거리가 길어도 금방 끝난다.
 */
export function routes(ctx, view, seat, from, troops = movable(ctx, view, from)) {
  const held = commandMap(ctx, view), best = new Map()
  if (troops < 1 || !held[seat].has(from)) return best
  const advance = marcher(ctx, view, seat, held)
  const better = (a, b) => !b || (a.win !== b.win ? a.win : a.path.length !== b.path.length ? a.path.length < b.path.length : a.n > b.n)
  let edge = [{ path: [from], run: { n: troops, heavy: true }, lost: 0 }]
  // 공군이 비운 곳은 칸에 세지 않으므로, 더 갈 곳이 없을 때까지 넓힌다.
  while (edge.length) {
    const next = new Map()
    for (const { path, run, lost } of edge) for (const to of ctx.map.near[path.at(-1)].keys()) {
      if (path.includes(to)) continue
      const step = advance(run, path.at(-1), to)
      if (step.error) continue
      const found = { path: [...path, to], win: step.win, lost: lost + step.lost[0], n: step.n }
      if (better(found, best.get(to))) best.set(to, found)
      if (!step.next) continue
      // 같은 곳에 닿아도 남은 칸이나 기갑이 다르면 따로 이어 간다.
      const key = `${to} ${runKey(step.next)}`
      if (!(next.get(key)?.run.n >= step.next.n)) next.set(key, { path: found.path, run: step.next, lost: found.lost })
    }
    edge = [...next.values()]
  }
  return best
}

/** 갈 수 없는 까닭 */
export function whyNot(ctx, view, seat, from, to) {
  const { dist, near } = ctx.map, reach = moveReach(ctx, view, seat)
  if (!movable(ctx, view, from)) return '움직일 수 있는 병력이 없습니다'
  if (view.owner[to] === seat && dist[from][to] > reach) return `한 번에 ${reach}칸까지 옮길 수 있습니다`
  if (dist[from][to] === Infinity) return '이어지지 않은 곳입니다'
  const path = [from]
  while (path.at(-1) !== to) path.push([...near[path.at(-1)].keys()].find(n => dist[n][to] === dist[path.at(-1)][to] - 1))
  return marchPlan(ctx, view, seat, path, movable(ctx, view, from)).error ?? '병력이 모자라 끝까지 갈 수 없습니다'
}
