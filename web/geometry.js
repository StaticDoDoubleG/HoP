// 맵의 겉모양. 경계 파일(hop-shape/1)이 있으면 쓰고, 없는 곳은 표시 위치(at)로 나눈 칸을 그린다.
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1])

/** 경계 파일이 맵에 맞는지 검사한다. 문제 목록을 돌려준다. */
export function checkShape(file, map) {
  if (file?.format !== 'hop-shape/1') return ['format은 "hop-shape/1"만 지원합니다']
  const errors = [], ids = new Set(map.regions.map(n => n.id)), shapes = file.shapes
  const good = rings => Array.isArray(rings) && rings.every(r => Array.isArray(r) && r.length > 2 && r.every(p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)))
  if (!file.source) errors.push('source에 자료의 출처를 적어야 합니다')
  if (file.map !== map.id) errors.push(`맵 "${file.map}"의 경계 파일입니다`)
  if (typeof shapes !== 'object' || !shapes || Array.isArray(shapes)) return [...errors, 'shapes에 지역 id마다 고리의 목록을 적어야 합니다']
  for (const [id, rings] of Object.entries(shapes)) {
    if (!ids.has(id)) errors.push(`맵에 없는 지역 "${id}"`)
    if (!good(rings) || !rings.length) errors.push(`${id}: 고리의 목록으로 적어야 합니다. 고리 하나에 점이 3개 이상 필요합니다`)
  }
  if (file.backdrop !== undefined && !good(file.backdrop)) errors.push('backdrop은 고리의 목록으로 적어야 합니다. 고리 하나에 점이 3개 이상 필요합니다')
  return errors
}

/** 상자를 가장 가까운 점끼리 나눈 칸(보로노이) 중 i번째. 이웃한 칸끼리 꼭짓점 값이 똑같아야 topology가 함께 쓰는 선을 찾으므로 끝자리를 맞춘다. */
function cell(points, i, [x0, y0, x1, y1]) {
  const p = points[i], unit = 10 ** (9 - Math.ceil(Math.log10(Math.max(x1 - x0, y1 - y0))))
  return points.reduce((ring, q, j) => {
    if (i === j || (p[0] === q[0] && p[1] === q[1])) return ring
    const n = [q[0] - p[0], q[1] - p[1]], c = (q[0] ** 2 + q[1] ** 2 - p[0] ** 2 - p[1] ** 2) / 2
    const side = v => v[0] * n[0] + v[1] * n[1] - c
    return ring.flatMap((a, k) => {
      const b = ring[(k + 1) % ring.length], sa = side(a), sb = side(b), t = sa / (sa - sb)
      return [...(sa <= 0 ? [a] : []), ...((sa < 0) !== (sb < 0) && sa !== 0 && sb !== 0 ? [[a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]] : [])]
    })
  }, [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]).map(v => v.map(x => Math.round(x * unit) / unit))
}
export const cells = (points, box) => points.map((_, i) => cell(points, i, box))

/** 모든 지역과 바다의 고리. 경계 파일에 없는 곳은 칸으로 채운다. 칸은 맨 끝의 표시 위치에서 반 칸쯤 더 나간다. */
export function outlines(map, file) {
  const at = map.nodes.map(n => n.at), xs = at.map(p => p[0]), ys = at.map(p => p[1])
  const [x0, y0, x1, y1] = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], pad = Math.max(x1 - x0, y1 - y0) / Math.sqrt(at.length) / 2 || 1
  return map.nodes.map((n, i) => file?.shapes[n.id] ?? [cell(at, i, [x0 - pad, y0 - pad, x1 + pad, y1 + pad])])
}

/**
 * 경계를 지역끼리 나눠 쓰는 선(arc) 단위로 쪼갠다. 이웃한 두 지역은 같은 선을 쓰므로 어느 배율에서 그려도 틈이 생기지 않는다.
 * → { arcs: [{ points, nodes, loop }], rings: [지역마다 고리의 목록, 고리는 [선 번호, 뒤집힘]의 목록] }
 */
export function topology(rings) {
  const ids = new Map(), points = [], near = []
  const id = p => {
    const k = `${p[0]},${p[1]}`
    let i = ids.get(k)
    if (i === undefined) { ids.set(k, i = points.length); points.push(p); near.push([]) }
    return i
  }
  const meet = (a, b) => { if (!near[a].includes(b)) near[a].push(b) }
  const loops = rings.map(list => list.map(ring => ring.map(id).filter((v, i, all) => v !== all[(i + 1) % all.length])))
  loops.forEach(list => list.forEach(ring => ring.forEach((v, i) => { const w = ring[(i + 1) % ring.length]; meet(v, w); meet(w, v) })))
  const arcs = [], known = new Map()
  const arc = (line, node, loop) => {
    // 양쪽 지역이 반대 방향으로 지나가도 같은 선이 되도록 방향을 하나로 정한다.
    const flip = loop ? false : line[0] > line.at(-1) || (line[0] === line.at(-1) && line[1] > line.at(-2))
    const way = flip ? line.toReversed() : line, key = `${way[0]},${way[1]}`
    let k = known.get(key)
    if (k === undefined) { known.set(key, k = arcs.length); arcs.push({ points: way.map(i => points[i]), nodes: [], loop }) }
    if (!arcs[k].nodes.includes(node)) arcs[k].nodes.push(node)
    return [k, flip]
  }
  return {
    arcs,
    rings: loops.map((list, node) => list.map(ring => {
      const joints = ring.flatMap((v, i) => near[v].length > 2 ? [i] : [])
      if (!joints.length) {
        const start = ring.indexOf(Math.min(...ring)), line = [...ring.slice(start), ...ring.slice(0, start)]
        const flip = line[1] > line.at(-1), way = flip ? [line[0], ...line.slice(1).reverse()] : line
        return [[arc([...way, way[0]], node, true)[0], flip]]
      }
      return joints.map((from, k) => {
        const to = joints[(k + 1) % joints.length], line = [ring[from]]
        for (let i = (from + 1) % ring.length; ; i = (i + 1) % ring.length) { line.push(ring[i]); if (i === to) break }
        return arc(line, node, false)
      })
    }))
  }
}

/** 선의 점마다, 그 점을 빼면 선이 얼마나 어긋나는지. 양 끝은 늘 남는다. */
export function weights(line) {
  const out = new Float64Array(line.length), stack = [[0, line.length - 1, Infinity]]
  out[0] = out[line.length - 1] = Infinity
  while (stack.length) {
    const [a, b, cap] = stack.pop()
    if (b - a < 2) continue
    const [x, y] = line[a], dx = line[b][0] - x, dy = line[b][1] - y, len = dx * dx + dy * dy
    let far = -1, at = a
    for (let i = a + 1; i < b; i++) {
      const px = line[i][0] - x, py = line[i][1] - y, t = len ? Math.min(1, Math.max(0, (px * dx + py * dy) / len)) : 0
      const d = Math.hypot(px - t * dx, py - t * dy)
      if (d > far) { far = d; at = i }
    }
    const value = len ? Math.min(cap, far) : Infinity // 처음과 끝이 같은 고리는 가장 먼 점도 남긴다
    out[at] = value
    stack.push([a, at, value], [at, b, value])
  }
  return out
}

const length = line => line.reduce((s, p, i) => s + (i ? distance(p, line[i - 1]) : 0), 0)

/** 이웃한 두 지역이 함께 쓰는 선. → Map('a,b' → [선 번호], 긴 것부터). a는 b보다 작다. */
export function seams({ arcs }) {
  const shared = new Map()
  arcs.forEach(({ nodes }, k) => {
    if (nodes.length !== 2) return
    const pair = [...nodes].sort((a, b) => a - b).join()
    shared.set(pair, [...(shared.get(pair) ?? []), k])
  })
  for (const list of shared.values()) list.sort((a, b) => length(arcs[b].points) - length(arcs[a].points))
  return shared
}

/** 점에서 고리까지의 거리. 이름과 숫자가 들어갈 자리를 재는 데 쓴다. */
export function clearance([x, y], rings) {
  let best = Infinity
  for (const ring of rings) for (let i = 0; i < ring.length; i++) {
    const [ax, ay] = ring[i], [bx, by] = ring[(i + 1) % ring.length], dx = bx - ax, dy = by - ay, len = dx * dx + dy * dy
    const t = len ? Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / len)) : 0
    best = Math.min(best, Math.hypot(ax + t * dx - x, ay + t * dy - y))
  }
  return best
}

/** 떨어져 있는 두 지역에서 가장 가까운 두 점 */
export function nearest(a, b) {
  let best = [a[0][0], b[0][0]], least = Infinity
  for (const p of a.flat()) for (const q of b.flat()) { const d = (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2; if (d < least) { least = d; best = [p, q] } }
  return best
}

/** 선의 한가운데와 그곳을 가로지르는 방향. 다리를 그릴 자리다. */
export function crossing(line) {
  let left = length(line) / 2
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1], line[i]], d = distance(a, b)
    if (d >= left) {
      const t = d ? left / d : 0, u = line[Math.max(0, i - 3)], v = line[Math.min(line.length - 1, i + 2)]
      return { at: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], angle: Math.atan2(v[1] - u[1], v[0] - u[0]) + Math.PI / 2 }
    }
    left -= d
  }
}

/** 고리가 둘러싼 넓이 */
export const area = rings => rings.reduce((s, ring) => s + Math.abs(ring.reduce((t, p, i) => { const q = ring[(i + 1) % ring.length]; return t + p[0] * q[1] - q[0] * p[1] }, 0)) / 2, 0)

/** 점이 고리들 안에 있는지. 구멍 안은 바깥이다. */
export const inside = ([x, y], rings) => rings.reduce((n, r) => { for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [ax, ay] = r[j], [bx, by] = r[i]; if ((ay > y) !== (by > y) && x < ax + (bx - ax) * (y - ay) / (by - ay)) n = !n } return n }, false)

/** 안쪽에서 경계와 가장 먼 점. 이름과 병력을 쓸 자리다. */
export function middle(rings) {
  const all = rings.flat(), xs = all.map(p => p[0]), ys = all.map(p => p[1]), low = list => list.reduce((a, b) => Math.min(a, b)), high = list => list.reduce((a, b) => Math.max(a, b))
  const [x0, y0, x1, y1] = [low(xs), low(ys), high(xs), high(ys)], fine = Math.max(x1 - x0, y1 - y0) / 100
  const probe = (x, y, half) => { const d = clearance([x, y], rings) * (inside([x, y], rings) ? 1 : -1); return { x, y, half, d, most: d + half * Math.SQRT2 } }
  const size = Math.min(x1 - x0, y1 - y0) / 2 || fine, queue = []
  for (let x = x0 + size / 2; x < x1 + size / 2; x += size) for (let y = y0 + size / 2; y < y1 + size / 2; y += size) queue.push(probe(x, y, size / 2))
  let best = queue[0]
  while (queue.length) {
    const c = queue.splice(queue.reduce((k, q, i) => q.most > queue[k].most ? i : k, 0), 1)[0]
    if (c.d > best.d) best = c
    if (c.most - best.d <= fine) break
    for (const [i, j] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) queue.push(probe(c.x + i * c.half / 2, c.y + j * c.half / 2, c.half / 2))
  }
  return [best.x, best.y]
}

/** 여러 지역을 하나로 합친 고리. 서로 맞닿은 선만 빼고 남은 선을 이으므로 바깥 경계의 점은 하나도 바뀌지 않는다. */
export function dissolve(shapes) {
  const { arcs } = topology(shapes), rest = arcs.filter(a => a.nodes.length === 1), rings = rest.filter(a => a.loop).map(a => a.points.slice(0, -1))
  const open = rest.filter(a => !a.loop).map(a => a.points), key = p => p.join(), ends = new Map()
  open.forEach((line, i) => { for (const p of [line[0], line.at(-1)]) ends.set(key(p), [...(ends.get(key(p)) ?? []), i]) })
  const used = new Set()
  open.forEach((line, i) => {
    if (used.has(i)) return
    used.add(i)
    const ring = [...line]
    while (key(ring[0]) !== key(ring.at(-1))) {
      const next = ends.get(key(ring.at(-1))).find(k => !used.has(k))
      if (next === undefined) break
      used.add(next)
      ring.push(...(key(open[next][0]) === key(ring.at(-1)) ? open[next] : open[next].toReversed()).slice(1))
    }
    ring.pop()
    if (ring.length > 2) rings.push(ring)
  })
  return rings
}
