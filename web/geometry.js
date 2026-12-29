// 맵의 겉모양. 경계 파일(hop-shape/1)이 있으면 쓰고, 없는 곳은 표시 위치(at)로 나눈 칸을 그린다.
const key = p => `${p[0].toFixed(2)},${p[1].toFixed(2)}`
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1])

/** 경계 파일이 맵에 맞는지 검사한다. 문제 목록을 돌려준다. */
export function checkShape(file, map) {
  if (file?.format !== 'hop-shape/1') return ['format은 "hop-shape/1"이어야 한다']
  const errors = [], ids = new Set([...map.regions, ...(map.seas ?? [])].map(n => n.id))
  const good = rings => Array.isArray(rings) && rings.every(r => Array.isArray(r) && r.length > 2 && r.every(p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)))
  if (!file.source) errors.push('source에 자료의 출처를 적어야 한다')
  if (file.map !== map.id) errors.push(`맵 "${file.map}"의 경계 파일이다`)
  for (const [id, rings] of Object.entries(file.shapes ?? {})) {
    if (!ids.has(id)) errors.push(`맵에 없는 지역 "${id}"`)
    if (!good(rings) || !rings.length) errors.push(`${id}: 점이 3개 이상인 고리의 목록이어야 한다`)
  }
  if (file.backdrop !== undefined && !good(file.backdrop)) errors.push('backdrop의 모양이 잘못됐다')
  return errors
}

/** 상자를 가장 가까운 점끼리 나눈 칸(보로노이) */
export function cells(points, [x0, y0, x1, y1]) {
  return points.map((p, i) => points.reduce((ring, q, j) => {
    if (i === j || (p[0] === q[0] && p[1] === q[1])) return ring
    const n = [q[0] - p[0], q[1] - p[1]], c = (q[0] ** 2 + q[1] ** 2 - p[0] ** 2 - p[1] ** 2) / 2
    const side = v => v[0] * n[0] + v[1] * n[1] - c
    return ring.flatMap((a, k) => {
      const b = ring[(k + 1) % ring.length], sa = side(a), sb = side(b), t = sa / (sa - sb)
      return [...(sa <= 0 ? [a] : []), ...((sa < 0) !== (sb < 0) && sa !== 0 && sb !== 0 ? [[a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]] : [])]
    })
  }, [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]))
}

/** 모든 지역과 바다의 고리. 경계 파일에 없는 곳은 칸으로 채운다. */
export function outlines(map, file) {
  const at = map.nodes.map(n => n.at), xs = at.map(p => p[0]), ys = at.map(p => p[1])
  const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), 1), far = file ? 3 : map.nodes.some(n => n.sea) ? 3 : 0.3
  const box = [Math.min(...xs) - span * far, Math.min(...ys) - span * far, Math.max(...xs) + span * far, Math.max(...ys) + span * far]
  const blank = map.nodes.flatMap((n, i) => file?.shapes[n.id] ? [] : [i]), filled = cells(blank.map(i => at[i]), box)
  return map.nodes.map((n, i) => file?.shapes[n.id] ?? [filled[blank.indexOf(i)]])
}

const length = line => line.reduce((s, p, i) => s + (i ? distance(p, line[i - 1]) : 0), 0)

/** 맞닿은 지역끼리 함께 쓰는 선을 모은다. → Map('a,b' → [선], 긴 것부터). a는 b보다 작다. */
export function seams(rings) {
  const first = new Map(), shared = new Map()
  rings.forEach((list, i) => list.forEach(ring => ring.forEach((p, k) => {
    const q = ring[(k + 1) % ring.length], u = key(p), v = key(q), edge = u < v ? `${u} ${v}` : `${v} ${u}`, other = first.get(edge)
    if (u === v) return
    if (other === undefined) return first.set(edge, i)
    if (other === i) return
    const pair = `${other},${i}`
    if (!shared.has(pair)) shared.set(pair, [])
    shared.get(pair).push([u, v, p, q])
  })))
  return new Map([...shared].map(([pair, edges]) => [pair, chain(edges).sort((a, b) => length(b) - length(a))]))
}

/** 토막 난 변을 이어 선으로 만든다. */
function chain(edges) {
  const next = new Map(), lines = []
  edges.forEach(([u, v, p, q], i) => { for (const [s, t, to] of [[u, v, q], [v, u, p]]) next.set(s, [...(next.get(s) ?? []), { i, t, to }]) })
  const used = new Set(), step = at => next.get(at).find(e => !used.has(e.i))
  const ends = edges.flatMap(([u, v, p, q]) => [[u, p], [v, q]]).sort(([a], [b]) => next.get(a).length % 2 === next.get(b).length % 2 ? 0 : next.get(a).length % 2 ? -1 : 1)
  for (const [start, point] of ends) {
    const line = [point]
    for (let at = start, e; (e = step(at)); at = e.t) { used.add(e.i); line.push(e.to) }
    if (line.length > 1) lines.push(line)
  }
  return lines
}

/** 두 지역 사이의 선 하나. 맞닿았으면 가장 긴 선, 떨어졌으면 가장 가까운 두 점을 잇는다. → { line, touching } */
export function border(lines, a, b) {
  if (lines?.length) return { touching: true, line: lines[0] }
  let best = [a[0][0], b[0][0]]
  for (const p of a.flat()) for (const q of b.flat()) if (distance(p, q) < distance(...best)) best = [p, q]
  return { touching: false, line: best }
}

/** 고리가 둘러싼 넓이 */
export const area = rings => rings.reduce((s, ring) => s + Math.abs(ring.reduce((t, p, i) => { const q = ring[(i + 1) % ring.length]; return t + p[0] * q[1] - q[0] * p[1] }, 0)) / 2, 0)

/** 다리를 그릴 자리와 방향. 병력 표시에 가리지 않는 곳을 고른다. */
export function crossing({ line, touching }, tokens) {
  if (!touching) return { at: [(line[0][0] + line[1][0]) / 2, (line[0][1] + line[1][1]) / 2], angle: Math.atan2(line[1][1] - line[0][1], line[1][0] - line[0][0]) }
  const spots = line.slice(1).map((p, i) => ({ at: [(p[0] + line[i][0]) / 2, (p[1] + line[i][1]) / 2], k: i }))
  const room = s => Math.min(4, ...tokens.map(t => distance(t, s.at))) - Math.abs(s.k - spots.length / 2) / spots.length * 0.5
  const { at, k } = spots.reduce((x, y) => room(y) > room(x) ? y : x), a = line[Math.max(0, k - 1)], b = line[Math.min(line.length - 1, k + 2)]
  return { at, angle: Math.atan2(b[1] - a[1], b[0] - a[0]) + Math.PI / 2 }
}
