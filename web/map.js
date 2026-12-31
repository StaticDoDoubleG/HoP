// 지도 그리기와 손짓. 게임 규칙은 모르고, main.js가 넘긴 그림 정보를 그대로 그린다.
// 지역이 수백 곳이어도 끌고 확대하는 동안 끊기지 않도록 캔버스에 그리고, 배율에 맞는 굵기의 경계만 쓴다.
import { clearance, crossing, nearest, outlines, seams, topology, weights } from './geometry.js'
import { iconPath } from './icons.js'
import { spring, stopSpring } from './motion.js'

const clamp = (x, a, b) => Math.min(Math.max(x, a), Math.max(a, b))
const mix = (a, b, t) => a + (b - a) * t
/** 배율이 k일 때 화면에서 0.3픽셀보다 작은 굴곡은 눈에 보이지 않으므로 뺀다. */
const DETAIL = [0.16, 0.08, 0.04, 0.02, 0.01, 0]
const detailFor = k => { const i = DETAIL.findIndex(d => d * k <= 0.3); return i < 0 ? DETAIL.length - 1 : i }
const NAME = 14, COUNT = 14 // 지도 글자의 크기(픽셀)

export function createMap(canvas, { onTap, onTrace, canTrace, onFocus }) {
  const c2d = canvas.getContext('2d')
  let map = null, geo = null, cam = { x: 0, y: 0, k: 1 }, going = null, inset = { top: 0, right: 0, bottom: 0, left: 0 }
  let view = { w: 0, h: 0, dpr: 1 }, drawn = null, theme = null, dirty = false, cursor = null
  const fades = new Map() // 주인이 바뀐 지역 → { from, t }
  const pulses = new Map()

  // ── 만들기 ────────────────────────────────────────────

  /** stay를 켜면 보고 있던 자리를 그대로 둔다. */
  function load(compiled, file, { stay = false } = {}) {
    map = compiled
    const rings = outlines(map, file), land = map.land.map(i => rings[i]), topo = topology(land), shared = seams(topo)
    const heavy = topo.arcs.map(a => weights(a.points)), back = (file?.backdrop ?? []).map(r => [...r, r[0]]), far = back.map(weights)
    const box = list => list.reduce((b, r) => r.reduce((c, [x, y]) => [Math.min(c[0], x), Math.min(c[1], y), Math.max(c[2], x), Math.max(c[3], y)], b), [Infinity, Infinity, -Infinity, -Infinity])
    const all = box(land.flat())
    geo = {
      rings, topo, shared, heavy, back, far, boxes: rings.map(box), known: new Map(),
      limits: { x0: all[0], y0: all[1], x1: all[2], y1: all[3] },
      levels: DETAIL.map(() => null)
    }
    settle()
    stay && view.w ? keep() : fit()
  }

  /** 경계는 그대로이고 이름, 연결, 표시 위치만 바뀌었을 때 쓴다. */
  function update(compiled) { map = compiled; settle(); ask() }

  /** 표시 위치와 연결에서 나오는 값. 바뀌지 않은 것은 다시 재지 않는다. */
  function settle() {
    const { rings, shared, topo } = geo, once = (key, make) => { if (!geo.known.has(key)) geo.known.set(key, make()); return geo.known.get(key) }
    geo.tokens = map.nodes.map(n => n.at)
    geo.room = map.nodes.map((n, i) => n.sea ? 0 : once(`${i} ${n.at}`, () => clearance(n.at, rings[i])))
    geo.sizes = geo.room.filter(Boolean).sort((a, b) => a - b)
    geo.middle = geo.sizes[geo.sizes.length >> 1]
    geo.spans = map.bridges.map(({ ends }) => {
      const [a, b] = [...ends].sort((x, y) => x - y)
      return once(`${a},${b}`, () => {
        const arcs = shared.get(`${a},${b}`)
        if (arcs) return crossing(topo.arcs[arcs[0]].points)
        const [p, q] = nearest(rings[a], rings[b])
        return { at: [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], angle: Math.atan2(q[1] - p[1], q[0] - p[0]), over: [p, q] }
      })
    })
    geo.rivers = geo.groups = drawn = cursor = null
    fades.clear(); pulses.clear()
    ground.stale = true
  }

  /** 한 배율에서 쓸 경로. 이웃한 지역은 같은 선에서 같은 점을 빼므로 틈이 생기지 않는다. */
  function level(k) {
    if (geo.levels[k]) return geo.levels[k]
    const least = DETAIL[k], arcs = geo.topo.arcs.map((a, i) => a.points.filter((_, j) => geo.heavy[i][j] >= least))
    const line = points => { const p = new Path2D(); points.forEach(([x, y], i) => i ? p.lineTo(x, y) : p.moveTo(x, y)); return p }
    const areas = geo.topo.rings.map(list => {
      const p = new Path2D()
      for (const ring of list) {
        let first = true
        for (const [k, flip] of ring) {
          const points = arcs[k], n = points.length
          for (let i = first ? 0 : 1; i < n; i++) { const [x, y] = points[flip ? n - 1 - i : i]; first ? p.moveTo(x, y) : p.lineTo(x, y); first = false }
        }
        p.closePath()
      }
      return p
    })
    const back = new Path2D()
    geo.back.forEach((r, i) => { r.filter((_, j) => geo.far[i][j] >= least).forEach(([x, y], j) => j ? back.lineTo(x, y) : back.moveTo(x, y)); back.closePath() })
    return geo.levels[k] = { areas, lines: arcs.map(line), back }
  }

  // ── 카메라 ────────────────────────────────────────────

  const toScreen = ([x, y]) => [(x - cam.x) * cam.k, (y - cam.y) * cam.k]
  const room = () => ({ w: Math.max(80, view.w - inset.left - inset.right), h: Math.max(80, view.h - inset.top - inset.bottom) })
  const fitScale = () => { const { w, h } = room(), l = geo.limits; return Math.min((w - 32) / (l.x1 - l.x0), (h - 32) / (l.y1 - l.y0)) }
  /** 가장 작은 지역의 이름까지 읽을 수 있는 배율 */
  const maxScale = () => Math.max(fitScale() * 2, 30 / geo.sizes[0])

  function keep() {
    const { w, h } = room(), l = geo.limits
    cam.k = clamp(cam.k, fitScale() * 0.85, maxScale())
    // 지도의 끝이 화면 가운데를 넘어가지 않게 한다.
    cam.x = clamp(cam.x, l.x0 - (inset.left + w / 2) / cam.k, l.x1 - (inset.left + w / 2) / cam.k)
    cam.y = clamp(cam.y, l.y0 - (inset.top + h / 2) / cam.k, l.y1 - (inset.top + h / 2) / cam.k)
    ask()
  }
  const halt = () => { going = null; stopSpring('camera') }
  function glide(goal) {
    const from = { ...cam }
    going = goal
    spring('camera', t => { if (t === 1) going = null; cam = { x: mix(from.x, goal.x, t), y: mix(from.y, goal.y, t), k: mix(from.k, goal.k, t) }; keep() })
  }
  const centered = (x, y, k) => { const { w, h } = room(); return { k, x: x - (inset.left + w / 2) / k, y: y - (inset.top + h / 2) / k } }

  /** 지도 전체를 보여 준다. */
  function fit({ smooth = false } = {}) {
    if (!geo || !view.w) return
    const l = geo.limits, goal = centered((l.x0 + l.x1) / 2, (l.y0 + l.y1) / 2, fitScale())
    if (smooth) glide(goal)
    else { halt(); cam = goal; keep() }
  }

  /** 고른 곳들이 한눈에 들어오게 다가간다. 지역 이름이 읽히는 거리보다 더 다가가지는 않는다. */
  function frame(nodes, { smooth = true } = {}) {
    if (!geo || !nodes.length || !view.w) return fit({ smooth })
    const p = nodes.map(i => geo.tokens[i]), xs = p.map(q => q[0]), ys = p.map(q => q[1]), { w, h } = room()
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
    const k = clamp(Math.min(w * 0.7 / (x1 - x0 + 0.1), h * 0.7 / (y1 - y0 + 0.1)), fitScale(), Math.max(fitScale(), Math.min(21 / geo.middle, maxScale())))
    const goal = centered((x0 + x1) / 2, (y0 + y1) / 2, k)
    if (smooth) glide(goal)
    else { halt(); cam = goal; keep() }
  }

  /** 가려진 곳이면 보이는 자리로 옮긴다. 손가락이 지도를 움직이거나 길을 그리는 동안에는 건드리지 않는다. */
  function reveal(i) {
    if (!geo || gesture && gesture.kind !== 'press') return
    // 숫자도 읽기 어려울 만큼 멀리 있으면 그 둘레로 다가간다.
    if (!map.nodes[i].sea && geo.room[i] * (going ?? cam).k < 8) return frame([i, ...map.near[i].keys()].filter(j => !map.nodes[j].sea))
    const c = going ?? cam, [x, y] = [(geo.tokens[i][0] - c.x) * c.k, (geo.tokens[i][1] - c.y) * c.k], { w, h } = room(), pad = 56
    const dx = x - clamp(x, inset.left + pad, inset.left + w - pad), dy = y - clamp(y, inset.top + pad, inset.top + h - pad)
    if (dx || dy) glide({ k: c.k, x: c.x + dx / c.k, y: c.y + dy / c.k })
  }

  // ── 그리기 ────────────────────────────────────────────
  // picture = { fast, nodes: [{ color, troops, quiet, major, far, loose, capital, standby, wings, flown, bombed, rest, cleared, role }], bridges: [{ up, fixing }], paths: [{ nodes, lose }] }
  // role: from 고른 곳, open 진격할 수 있는 곳, via 지나는 곳, win·lose 진격 결과. far는 이번에 닿지 못하는 남의 땅, quiet는 병력이 남겨 두는 수와 같아 숫자를 쓰지 않는 곳
  // wings는 비행단이 있는 곳(1), bombed는 고른 편대가 함께 칠 곳, flown은 그 비행단이 이번 턴에 이미 뜬 것, rest는 지금 움직일 일이 없는 내 부대(숫자를 옅게 쓴다), cleared는 공군이 비운 곳(빗금)
  // net은 통신망이다: { posts: [{ i, major, cut, picked }], wires: [{ a, b, cut, text }] }. posts는 산 통신소가 있는 지역(major는 거점), wires의 a와 b는 지도 좌표다.
  // 편집할 때는 더 넣는다: 지역마다 tint [바탕색, 글자색]와 tag(작은 지역을 골랐을 때 숫자 대신, 바다에는 늘 쓸 말)와 crowd(여러 곳을 고른 것이라, 숫자가 겹치면 하나만 쓴다), 그리고 seams [{ a, b, ink }](두 곳을 잇는 선)와 titles [{ at, text }](멀리서 볼 때 쓸 이름)

  function ask() { if (!dirty) { dirty = true; requestAnimationFrame(paint) } }

  function draw(picture) {
    const before = drawn
    drawn = picture
    if (before && before.nodes.length === picture.nodes.length && !picture.fast) picture.nodes.forEach((p, i) => {
      const old = before.nodes[i]
      if (old.color === p.color && old.loose === p.loose || p.tint || old.tint || map.nodes[i].sea || p.role || old.role) return
      fades.set(i, { from: old, t: 0 })
      spring(`fade ${i}`, t => { t === 1 ? fades.delete(i) : fades.set(i, { from: old, t: clamp(t, 0, 1) }); ground.stale = true; ask() }, 'slow')
    })
    geo.groups = null
    ground.stale = true
    ask()
  }

  function bump(i) { spring(`pulse ${i}`, t => { t === 1 ? pulses.delete(i) : pulses.set(i, t); ask() }, 'slow') }

  const fillOf = p => p.tint ? p.tint[0] : !p.color ? theme.land : p.loose ? theme.seats[p.color].loose : theme.seats[p.color].fill
  const inkOf = p => p.tint ? p.tint[1] : !p.color ? theme.onLand : p.loose ? theme.seats[p.color].onLoose : theme.seats[p.color].on

  const softOf = p => !p.color ? theme.onLand : p.loose ? theme.seats[p.color].softLoose : theme.seats[p.color].soft

  /** 색이 같은 지역을 한 경로로 묶는다. 경계선은 같은 편 사이, 지방 사이, 다른 편 사이로 나눈다. */
  function group(k) {
    if (geo.groups?.k === k) return geo.groups
    const { areas, lines } = level(k), fills = new Map(), inner = new Path2D(), zone = new Path2D(), front = new Path2D()
    map.land.forEach(i => { const f = fillOf(drawn.nodes[i]); if (!fills.has(f)) fills.set(f, new Path2D()); fills.get(f).addPath(areas[i]) })
    geo.topo.arcs.forEach(({ nodes }, n) => {
      if (nodes.length < 2) return
      const [a, b] = nodes.map(i => drawn.nodes[i]), split = a.color !== b.color || a.loose !== b.loose
      ;(split ? front : map.nodes[nodes[0]].zone !== map.nodes[nodes[1]].zone ? zone : inner).addPath(lines[n])
    })
    return geo.groups = { k, fills, inner, zone, front }
  }

  /**
   * 땅은 화면보다 조금 넓게 그려 두고, 지도를 끄는 동안에는 그 그림을 옮겨 쓴다.
   * 움직이는 동안에는 거칠게, 멈추면 다시 또렷하게 그린다.
   */
  const ground = { canvas: document.createElement('canvas'), cam: null, w: 0, h: 0, sharp: false, stale: true }
  let rest = 0
  const MARGIN = 0.3
  function terrain(moving) {
    const { w, h, dpr } = view, g = ground, ratio = g.cam ? cam.k / g.cam.k : 0
    const covers = g.cam && g.cam.x <= cam.x + 1e-9 && g.cam.y <= cam.y + 1e-9 && g.cam.x + g.w / g.cam.k >= cam.x + w / cam.k - 1e-9 && g.cam.y + g.h / g.cam.k >= cam.y + h / cam.k - 1e-9
    const usable = !g.stale && covers && ratio > 0.7 && ratio < 1.6
    if (usable && (moving || g.sharp && ratio === 1)) return
    const scale = moving ? Math.min(dpr, 1.25) : dpr, pad = moving || !fades.size ? MARGIN : 0
    const at = { k: cam.k, x: cam.x - w * pad / cam.k, y: cam.y - h * pad / cam.k }
    Object.assign(g, { cam: at, w: w * (1 + 2 * pad), h: h * (1 + 2 * pad), sharp: !moving, stale: false })
    const [cw, ch] = [Math.round(g.w * scale), Math.round(g.h * scale)]
    if (g.canvas.width !== cw || g.canvas.height !== ch) { g.canvas.width = cw; g.canvas.height = ch }
    const c = g.canvas.getContext('2d', { alpha: false }), k = detailFor(at.k * scale), { areas, lines, back } = level(k), groups = group(k)
    const stroke = strokeOn(c)
    c.setTransform(1, 0, 0, 1, 0, 0)
    c.fillStyle = theme.sea
    c.fillRect(0, 0, cw, ch)
    c.setTransform(at.k * scale, 0, 0, at.k * scale, -at.x * at.k * scale, -at.y * at.k * scale)
    c.lineJoin = c.lineCap = 'round'
    c.fillStyle = theme.outside
    c.fill(back)
    // 같은 색으로 가늘게 둘러 이웃한 면 사이의 실금을 없앤다. 멀리서 1픽셀이 안 되는 섬도 이 선 덕분에 보인다.
    for (const [color, path] of groups.fills) { c.fillStyle = color; c.fill(path, 'evenodd'); stroke(path, color, 0.8) }
    for (const [i, { from, t }] of fades) { c.globalAlpha = 1 - t; c.fillStyle = fillOf(from); c.fill(areas[i], 'evenodd') }
    c.globalAlpha = 1
    const near = closeness()
    stroke(groups.inner, theme.line, mix(0.6, 1.1, near))
    stroke(groups.zone, theme.zone, mix(0.9, 1.6, near))
    stroke(groups.front, theme.front, mix(1.8, 2.6, near))
    rivers(lines, stroke, near)
  }
  const strokeOn = c => (path, color, width) => { c.strokeStyle = color; c.lineWidth = width / cam.k; c.stroke(path) }
  /** 얼마나 가까이 보고 있는지. 0이면 전체, 1이면 시군 이름이 다 보이는 거리다. */
  const closeness = () => clamp((cam.k * geo.middle - 7) / 12, 0, 1)

  function paint() {
    dirty = false
    if (!geo || !drawn || !theme || !view.w) return
    const { w, h, dpr } = view, moving = gesture?.kind === 'pan' || gesture?.kind === 'pinch' || going !== null || rolling
    terrain(moving)
    c2d.setTransform(dpr, 0, 0, dpr, 0, 0)
    c2d.fillStyle = theme.sea
    c2d.fillRect(0, 0, w, h)
    const g = ground, r = cam.k / g.cam.k
    c2d.drawImage(g.canvas, (g.cam.x - cam.x) * cam.k, (g.cam.y - cam.y) * cam.k, g.w * r, g.h * r)
    c2d.setTransform(cam.k * dpr, 0, 0, cam.k * dpr, -cam.x * cam.k * dpr, -cam.y * cam.k * dpr)
    c2d.lineJoin = c2d.lineCap = 'round'
    const { areas, lines } = level(detailFor(cam.k * dpr))
    marks(areas, strokeOn(c2d))
    if (drawn.seams) joints(lines, strokeOn(c2d))
    if (drawn.net) wires(strokeOn(c2d))
    for (const path of drawn.paths ?? []) route(path, 1 / cam.k)
    c2d.setTransform(dpr, 0, 0, dpr, 0, 0)
    labels()
    clearTimeout(rest)
    if (moving) rest = setTimeout(() => { rolling = false; ask() }, 140)
  }
  let rolling = false // 휠로 확대하는 중

  /** 큰 강이 가르는 경계와 바다를 건너는 다리 */
  function rivers(lines, stroke, close) {
    geo.rivers ??= map.near.flatMap((links, a) => [...links].filter(([b, l]) => a < b && l.type === 'river' && geo.shared.has(`${a},${b}`)).flatMap(([b]) => geo.shared.get(`${a},${b}`)))
    for (const n of geo.rivers) stroke(lines[n], theme.river, mix(1.5, 3.5, close))
    const long = clamp(cam.k * 0.28, 5, 12)
    geo.spans.forEach((s, i) => {
      const { up, fixing } = drawn.bridges[i]
      if (s.over && (!up || close > 0.2)) { const p = new Path2D(); p.moveTo(...s.over[0]); p.lineTo(...s.over[1]); stroke(p, up ? theme.bridge : theme.broken, 2) }
      if (close < 0.35 && up || s.over) return
      const p = new Path2D(), dx = Math.cos(s.angle) * long / 2 / cam.k, dy = Math.sin(s.angle) * long / 2 / cam.k
      if (up) { p.moveTo(s.at[0] - dx, s.at[1] - dy); p.lineTo(s.at[0] + dx, s.at[1] + dy) }
      else for (const e of [-1, 1]) { p.moveTo(s.at[0] + dx * e * 1.2, s.at[1] + dy * e * 1.2); p.lineTo(s.at[0] + dx * e * 0.45, s.at[1] + dy * e * 0.45) }
      stroke(p, theme.halo, 5.5)
      stroke(p, up ? theme.bridge : fixing ? theme.primary : theme.broken, 3)
    })
  }

  /** 고른 곳, 갈 수 있는 곳, 싸움이 난 곳 */
  function marks(areas, stroke) {
    const role = name => map.land.filter(i => drawn.nodes[i].role === name)
    const from = role('from')
    // 진격할 곳을 고르는 동안에는 갈 수 없는 남의 땅을 흐리게 한다.
    if (drawn.nodes.some(n => n.far)) { const p = new Path2D(); map.land.forEach(i => { if (drawn.nodes[i].far) p.addPath(areas[i]) }); c2d.fillStyle = theme.veil; c2d.fill(p, 'evenodd') }
    hatch(areas)
    for (const i of map.land) if (drawn.nodes[i].bombed) { stroke(areas[i], theme.halo, 3.5); stroke(areas[i], theme.primary, 2) }
    // 여러 곳을 함께 골랐으면 멀리서는 테두리가 뭉치지 않게 가늘게 그린다.
    for (const i of from) { const thin = drawn.nodes[i].crowd ? mix(0.3, 1, closeness()) : 1; if (thin > 0.5) stroke(areas[i], theme.halo, 5 * thin); stroke(areas[i], theme.primary, 3 * thin) }
    for (const i of role('lose')) stroke(areas[i], theme.error, 3)
    for (const [i, t] of pulses) { c2d.globalAlpha = clamp(1 - t, 0, 1) * 0.6; c2d.fillStyle = theme.primary; if (!map.nodes[i].sea) c2d.fill(areas[i], 'evenodd') }
    c2d.globalAlpha = 1
    if (cursor !== null && !map.nodes[cursor].sea) { c2d.setLineDash([4 / cam.k, 4 / cam.k]); stroke(areas[cursor], theme.primary, 2); c2d.setLineDash([]) }
  }

  /** 공군이 비운 곳은 빗금으로 덮는다. 빗금의 간격은 배율과 상관없이 화면에서 같다. */
  let stripes = null
  function hatch(areas) {
    const cleared = map.land.filter(i => drawn.nodes[i].cleared)
    if (!cleared.length) return
    if (stripes?.ink !== theme.primary) {
      const size = 16, tile = Object.assign(document.createElement('canvas'), { width: size, height: size }), t = tile.getContext('2d')
      t.strokeStyle = theme.primary
      t.lineWidth = 4
      t.beginPath()
      for (const x of [-size, 0, size]) { t.moveTo(x - 2, size + 2); t.lineTo(x + size + 2, -2) }
      t.stroke()
      stripes = { ink: theme.primary, fill: c2d.createPattern(tile, 'repeat') }
    }
    const p = new Path2D()
    for (const i of cleared) p.addPath(areas[i])
    stripes.fill.setTransform(new DOMMatrix([1 / cam.k / 2, 0, 0, 1 / cam.k / 2, 0, 0]))
    c2d.globalAlpha = 0.38
    c2d.fillStyle = stripes.fill
    c2d.fill(p, 'evenodd')
    c2d.globalAlpha = 1
  }

  /** 두 곳을 잇는 선. 맞닿은 곳은 함께 쓰는 경계를, 떨어진 곳은 표시 위치 사이를 점선으로 긋는다. */
  function joints(lines, stroke) {
    const width = mix(2, 4, closeness())
    for (const { a, b, ink } of drawn.seams) {
      const arcs = geo.shared.get(a < b ? `${a},${b}` : `${b},${a}`)
      if (arcs) { for (const n of arcs) stroke(lines[n], theme[ink], width); continue }
      const p = new Path2D()
      p.moveTo(...geo.tokens[a]); p.lineTo(...geo.tokens[b])
      c2d.setLineDash([1 / cam.k, 5 / cam.k])
      stroke(p, theme[ink], 2.5)
      c2d.setLineDash([])
    }
  }

  /** 통신소를 잇는 회선. 끊긴 것은 회색 점선이다. */
  function wires(stroke) {
    const live = new Path2D(), dead = new Path2D()
    for (const { a, b, cut } of drawn.net.wires) { const p = cut ? dead : live; p.moveTo(...a); p.lineTo(...b) }
    stroke(live, theme.halo, 4)
    stroke(live, theme.primary, 1.5)
    c2d.setLineDash([4 / cam.k, 4 / cam.k])
    stroke(dead, theme.neutral, 1.5)
    c2d.setLineDash([])
  }

  /** 진격로. 지나는 곳을 부드럽게 잇고 끝에 화살촉을 단다. */
  function route(path, px) {
    if (path.nodes.length < 2) return
    const p = path.nodes.map(i => geo.tokens[i]), color = path.lose ? theme.error : theme.primary, tip = p.at(-1), prev = p.at(-2)
    const len = Math.hypot(tip[0] - prev[0], tip[1] - prev[1]) || 1, u = [(tip[0] - prev[0]) / len, (tip[1] - prev[1]) / len], stop = Math.min(len * 0.45, 16 * px)
    const end = [tip[0] - u[0] * stop, tip[1] - u[1] * stop], line = new Path2D(), head = new Path2D(), a = 7 * px
    const start = [mix(p[0][0], p[1][0], Math.min(0.4, 14 * px / (Math.hypot(p[1][0] - p[0][0], p[1][1] - p[0][1]) || 1))), mix(p[0][1], p[1][1], Math.min(0.4, 14 * px / (Math.hypot(p[1][0] - p[0][0], p[1][1] - p[0][1]) || 1)))]
    line.moveTo(...start)
    for (let i = 1; i < p.length - 1; i++) { const m = i === p.length - 2 ? end : [(p[i][0] + p[i + 1][0]) / 2, (p[i][1] + p[i + 1][1]) / 2]; line.quadraticCurveTo(...p[i], ...m) }
    if (p.length === 2) line.lineTo(...end)
    head.moveTo(end[0] - u[0] * a - u[1] * a, end[1] - u[1] * a + u[0] * a); head.lineTo(...end); head.lineTo(end[0] - u[0] * a + u[1] * a, end[1] - u[1] * a - u[0] * a)
    for (const [ink, extra] of [[theme.halo, 4], [color, 0]]) for (const path2 of [line, head]) { c2d.strokeStyle = ink; c2d.lineWidth = (3.5 + extra) * px; c2d.stroke(path2) }
  }

  const widths = new Map()
  const textWidth = (text, font) => { const key = font + text; if (!widths.has(key)) { c2d.font = font; widths.set(key, c2d.measureText(text).width) } return widths.get(key) }

  /**
   * 숫자와 이름은 자기 지역 안에 들어갈 때만 쓰므로 서로 겹치지 않는다.
   * 멀리서 볼 때는 수도와 큰 부대만 쓴다. 고른 곳과 진격할 곳은 언제나 쓴다.
   */
  function labels() {
    c2d.textAlign = 'center'
    c2d.textBaseline = 'middle'
    const nameFont = `500 ${NAME}px ${theme.font}`, countFont = `600 ${COUNT}px ${theme.font}`, close = cam.k * geo.middle >= 10, taken = []
    const free = (x, y, w, h) => { const b = [x - w / 2, y - h / 2, x + w / 2, y + h / 2]; if (taken.some(t => b[0] < t[2] && b[2] > t[0] && b[1] < t[3] && b[3] > t[1])) return false; taken.push(b); return true }
    const order = map.nodes.map((_, i) => i).sort((a, b) => rank(b) - rank(a) || drawn.nodes[b].troops - drawn.nodes[a].troops)
    const later = [], inked = [], write = (x, y, w, h) => inked.push([x - w / 2, y - h / 2, x + w / 2, y + h / 2]), based = new Set(drawn.net?.posts.map(x => x.i))
    if (!close) for (const { at, text: name } of drawn.titles ?? []) { const [x, y] = toScreen(at); if (free(x, y, textWidth(name, nameFont) + 8, 18)) later.push(() => text(name, x, y, nameFont, theme.onLand)) }
    for (const i of order) {
      const n = map.nodes[i], p = drawn.nodes[i], [x, y] = toScreen(geo.tokens[i])
      if (x < -80 || x > view.w + 80 || y < -40 || y > view.h + 40) continue
      if (n.sea) { sea(i, x, y, nameFont, countFont, free); continue }
      const r = geo.room[i] * cam.k, count = String(p.troops ?? ''), tally = { text: count, dim: p.rest }, picked = ['from', 'win', 'lose'].includes(p.role), ink = inkOf(p)
      const wide = textWidth(n.name, nameFont) / 2, named = r >= 19 && wide <= r * 1.25
      if (p.capital || p.standby) { const crew = close ? wingsOf(p) : []; free(x, y, 60 + rowWidth(crew, countFont), 30); write(x, y - (named ? 10 : 0), 60 + rowWidth(crew, countFont), 30); if (named) write(x, y + 15, wide * 2, 15); later.push(() => { badge(x, y - (named ? 10 : 0), p, crew); if (named) text(n.name, x, y + 15, nameFont, ink) }); continue }
      const inside = close && r >= 8.5 && textWidth(count, countFont) / 2 <= r * 1.25
      if (picked && !named && p.tag !== '') { if (!free(x, y, 40, 26) && p.crowd) continue; write(x, y, 50, 26); later.push(() => p.tag ? pill(p.tag, x, y, p, nameFont) : pill(tally, x, y, p, countFont, wingsOf(p))); continue }
      // 한 명만 지키는 곳은 숫자를 쓰지 않는다. 숫자가 보이면 부대가 있는 곳이다.
      const counted = (inside || !close && p.major && cam.k * geo.middle >= 8) && (!p.quiet || p.wings || picked) && count !== '', dim = p.far ? 0.5 : 1, own = counted ? [tally] : []
      // 병력 옆에 비행단을, 비행단이 없으면 고지를 표시한다. 통신소가 있는 고지는 통신소만 그린다. 병력 없이 비행단만 보이면 빈 기지로 읽히므로 숫자가 먼저다. 지역 안에 들어가지 않으면 다가갔을 때 보인다.
      const crew = [...own, ...own.length || count === '' ? wingsOf(p) : []], hill = [...own, { glyph: 'highland' }]
      const low = p.wings && r >= 19 && rowWidth(crew, countFont) / 2 <= r * 1.25 ? crew : !p.wings && n.highland && !based.has(i) && r >= 28 ? hill : own
      if (!low.length && !named || !free(x, y, Math.max(2, rowWidth(low, countFont)), 14)) continue
      if (named) { text(n.name, x, y - (low.length ? 9 : 0), nameFont, ink, 0.85 * dim); write(x, y - (low.length ? 9 : 0), wide * 2, 15) }
      if (low.length) write(x, y + (named ? 8 : 0.5), rowWidth(low, countFont), 15)
      row(low, x, y + (named ? 8 : 0.5), countFont, ink, softOf(p), fillOf(p), dim)
    }
    if (drawn.net) {
      for (const { a, b, text: label, cut } of drawn.net.wires) if (label) {
        const [p, q] = [toScreen(a), toScreen(b)], w = textWidth(label, nameFont) / 2 + 2, on = t => [mix(p[0], q[0], t), mix(p[1], q[1], t)]
        const open = t => { const [x, y] = on(t); return !inked.some(b => x - w < b[2] && x + w > b[0] && y - 8 < b[3] && y + 8 > b[1]) }, [x, y] = on([0.6, 0.5, 0.7, 0.4, 0.8, 0.3].find(open) ?? 0.6)
        write(x, y, w * 2, 16)
        c2d.font = nameFont; c2d.lineJoin = 'round'; c2d.lineWidth = 4; c2d.strokeStyle = theme.halo; c2d.strokeText(label, x, y)
        text(label, x, y, nameFont, cut ? theme.neutral : theme.primary)
      }
      posts(inked)
    }
    // 수도와 고른 곳은 맨 위에 그린다.
    later.reverse().forEach(f => f())
  }
  /** 산 통신소는 산이 있는 자리에 세모로 그린다. 글자나 배지와 겹치면 바로 옆으로 비킨다. 멀리서 볼 때는 거점만 그린다. */
  function posts(taken) {
    const close = cam.k * geo.middle >= 10
    for (const { i, major, cut, picked } of drawn.net.posts.toSorted((a, b) => b.picked - a.picked || b.major - a.major)) {
      if (!close && !major && !picked) continue
      const [x, y] = toScreen(map.nodes[i].peak.at), size = major ? 13 : 10
      if (x < -20 || x > view.w + 20 || y < -20 || y > view.h + 20) continue
      const box = ([dx, dy]) => [x + dx - size / 2 - 1, y + dy - size / 2 - 1, x + dx + size / 2 + 1, y + dy + size / 2 + 1]
      const clear = b => !taken.some(t => b[0] < t[2] && b[2] > t[0] && b[1] < t[3] && b[3] > t[1])
      const spot = [[0, 0], ...[10, 16, 24].flatMap(d => [[0, -d], [d, 0], [-d, 0], [0, d], [d, -d], [-d, -d], [d, d], [-d, d]])].find(d => clear(box(d)))
      // 비킬 자리도 없으면 다가갔을 때 보인다.
      if (!spot) continue
      taken.push(box(spot))
      const [cx, cy] = [x + spot[0], y + spot[1]], p = new Path2D()
      p.moveTo(cx, cy - size / 2); p.lineTo(cx + size / 2, cy + size / 2); p.lineTo(cx - size / 2, cy + size / 2); p.closePath()
      c2d.lineJoin = 'round'
      c2d.strokeStyle = theme.halo; c2d.lineWidth = 3.5; c2d.stroke(p)
      c2d.fillStyle = cut ? theme.neutral : picked ? theme.primary : theme.bridge; c2d.fill(p)
    }
  }
  const rank = i => { const p = drawn.nodes[i]; return p.role === 'from' || p.role === 'lose' || p.role === 'win' ? 3 : p.capital || p.standby ? 2 : map.nodes[i].sea ? 0 : 1 }
  const text = (s, x, y, font, color, alpha = 1) => { c2d.font = font; c2d.globalAlpha = alpha; c2d.fillStyle = color; c2d.fillText(s, x, y); c2d.globalAlpha = 1 }
  /** 비행단은 고정된 시설이라 네모난 표지로 그린다. 이번 턴에 모두 떴으면 옅게 그린다. */
  const wingsOf = p => p.wings ? [{ glyph: 'wing', plate: true, dim: p.flown }] : []
  /** 글자(text)와 표시(glyph)를 한 줄로 놓는다. 표시 앞은 조금 띄우고, dim이 있으면 옅게 쓴다. */
  const GLYPH = 15
  const spans = (parts, font) => parts.map((q, k) => q.glyph ? { gap: k ? 3 : 0, w: GLYPH } : { gap: k ? 2 : 0, w: textWidth(q.text, font) })
  const rowWidth = (parts, font) => spans(parts, font).reduce((sum, { gap, w }) => sum + gap + w, 0)
  function row(parts, x, y, font, color, soft, back, alpha = 1) {
    let left = x - rowWidth(parts, font) / 2
    spans(parts, font).forEach(({ gap, w }, k) => {
      left += gap
      if (parts[k].plate) plate(parts[k].glyph, left + w / 2, y - 0.5, parts[k].dim ? soft : color, back, alpha)
      else if (parts[k].glyph) glyph(parts[k].glyph, left + w / 2, y - 0.5, GLYPH, parts[k].dim ? soft : color, alpha)
      else text(parts[k].text, left + w / 2, y, font, parts[k].dim ? soft : color, alpha)
      left += w
    })
  }
  const round = (x, y, w, h, r, color) => { c2d.beginPath(); c2d.roundRect(x - w / 2, y - h / 2, w, h, r); c2d.fillStyle = color; c2d.fill() }
  const glyphs = new Map()
  function glyph(name, x, y, size, color, alpha = 1) {
    if (!glyphs.has(name)) glyphs.set(name, new Path2D(iconPath(name)))
    c2d.save(); c2d.globalAlpha = alpha; c2d.translate(x - size / 2, y + size / 2); c2d.scale(size / 960, size / 960); c2d.fillStyle = color; c2d.fill(glyphs.get(name)); c2d.restore()
  }
  function plate(name, x, y, color, back, alpha) {
    c2d.globalAlpha = alpha
    round(x, y, GLYPH, GLYPH, 4, color)
    c2d.globalAlpha = 1
    glyph(name, x, y, 12, back, alpha)
  }
  const pillWidth = (parts, font) => Math.max(24, rowWidth(parts, font) + 14)
  function pill(label, x, y, p, font, crew = []) {
    const parts = [label.text === undefined ? { text: label } : label, ...crew], w = pillWidth(parts, font), s = p.color ? theme.seats[p.color] : null
    round(x, y, w + 3, 25, 13, theme.halo)
    round(x, y, w, 22, 11, s ? s.strong : theme.neutral)
    row(parts, x, y + 0.5, font, s ? s.onStrong : theme.onNeutral, s?.softStrong, s?.strong)
  }
  /** 수도와 임시 수도: 세력색 알약에 표시와 병력, 비행단을 함께 담는다. */
  function badge(x, y, p, crew) {
    const s = theme.seats[p.color], font = `600 ${COUNT}px ${theme.font}`, parts = [{ text: String(p.troops), dim: p.rest }, ...crew], w = rowWidth(parts, font) + 34
    round(x, y, w + 3, 29, 14.5, theme.halo)
    round(x, y, w, 26, 13, s.strong)
    glyph(p.capital ? 'capital' : 'standby', x - w / 2 + 14, y, 16, s.onStrong)
    row(parts, x + 9, y + 0.5, font, s.onStrong, s.softStrong, s.strong)
  }
  function sea(i, x, y, nameFont, countFont, free) {
    const n = map.nodes[i], p = drawn.nodes[i], near = cam.k * geo.middle >= 12, tally = { text: String(p.troops), dim: p.rest }
    if (p.tag) {
      const w = textWidth(p.tag, nameFont) + 20, on = p.role === 'from'
      // 자리가 모자라면 점만 찍는다. 다가가면 이름이 보인다.
      if (!free(x, y, w, 26)) { round(x, y, 13, 13, 6.5, theme.halo); return round(x, y, 10, 10, 5, theme.river) }
      round(x, y, w + 3, 29, 14.5, on ? theme.halo : theme.river)
      round(x, y, w, 26, 13, on ? theme.primary : theme.halo)
      return text(p.tag, x, y + 0.5, nameFont, on ? theme.onPrimary : theme.onSea)
    }
    if (!near && !p.role) return
    // 고른 바다와 갈 수 있는 바다는 병력이나 이름을 테두리로 감싼다.
    const ring = p.role === 'from' ? 3 : p.role === 'open' ? 1.5 : 0, crew = wingsOf(p)
    if (ring) {
      const w = p.color ? pillWidth([tally, ...crew], countFont) + 10 : textWidth(n.name, nameFont) + 24
      c2d.beginPath(); c2d.roundRect(x - w / 2, y - 16, w, 32, 16); c2d.strokeStyle = theme.primary; c2d.lineWidth = ring; c2d.stroke()
    }
    text(n.name, x, y - (!p.color ? 0 : ring ? 27 : 20), nameFont, theme.onSea)
    if (p.color) pill(tally, x, y, p, countFont, crew)
  }

  // ── 손짓과 글쇠 ───────────────────────────────────────

  const fingers = new Map()
  let gesture = null
  const local = e => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top] }

  /** 누른 자리의 지역. 바다는 표시 근처를 눌러야 고른다. 작은 지역과 섬은 조금 빗나가도 받아 준다. */
  function hit([x, y]) {
    const at = [x / cam.k + cam.x, y / cam.k + cam.y], full = level(DETAIL.length - 1).areas
    const near = (list, reach) => list.reduce((best, i) => { const [a, b] = toScreen(geo.tokens[i]), d = Math.hypot(a - x, b - y); return d < (best?.d ?? reach) ? { i, d } : best }, null)?.i
    const badge = drawn && near(map.land.filter(i => drawn.nodes[i].capital || drawn.nodes[i].standby), 16)
    if (badge !== undefined && badge !== null) return badge
    c2d.setTransform(1, 0, 0, 1, 0, 0)
    const over = map.land.find(i => { const b = geo.boxes[i]; return at[0] >= b[0] && at[0] <= b[2] && at[1] >= b[1] && at[1] <= b[3] && c2d.isPointInPath(full[i], at[0], at[1], 'evenodd') })
    if (over !== undefined) return over
    const small = near(map.land.filter(i => geo.room[i] * cam.k < 14), 18)
    if (small !== undefined) return small
    // 해안 바로 앞을 누르면 땅을, 그보다 멀면 바다를 고른다.
    return near(map.nodes.flatMap((n, i) => n.sea ? [i] : []), 44) ?? null
  }

  function zoom([x, y], by) {
    halt()
    const mx = x / cam.k + cam.x, my = y / cam.k + cam.y
    cam.k = clamp(cam.k * by, fitScale() * 0.85, maxScale())
    cam.x = mx - x / cam.k
    cam.y = my - y / cam.k
    keep()
  }

  canvas.addEventListener('pointerdown', e => {
    if (!geo || e.button > 0) return
    canvas.setPointerCapture(e.pointerId)
    cursor = null
    const p = local(e)
    fingers.set(e.pointerId, p)
    if (fingers.size > 1) { if (gesture?.kind === 'trace') onTrace(null); gesture = { kind: 'pinch' }; return }
    const from = hit(p)
    gesture = { kind: 'press', start: p, from, trace: from !== null && canTrace(from) }
  })
  canvas.addEventListener('pointermove', e => {
    const old = fingers.get(e.pointerId)
    if (!old || !gesture) return
    const p = local(e)
    if (gesture.kind === 'pinch') {
      const other = [...fingers].find(([id]) => id !== e.pointerId)?.[1]
      if (!other) return
      cam.x -= (p[0] - old[0]) / cam.k / 2
      cam.y -= (p[1] - old[1]) / cam.k / 2
      zoom([(p[0] + other[0]) / 2, (p[1] + other[1]) / 2], Math.hypot(p[0] - other[0], p[1] - other[1]) / Math.max(1, Math.hypot(old[0] - other[0], old[1] - other[1])))
    } else {
      if (gesture.kind === 'press' && Math.hypot(p[0] - gesture.start[0], p[1] - gesture.start[1]) > 9) {
        gesture.kind = gesture.trace ? 'trace' : 'pan'
        halt()
        if (gesture.trace) onTrace({ start: gesture.from })
      }
      if (gesture.kind === 'trace') {
        // 빠르게 훑어도 사이에 있는 지역을 빠뜨리지 않는다.
        const steps = Math.ceil(Math.hypot(p[0] - old[0], p[1] - old[1]) / 8)
        for (let i = 1; i <= steps; i++) { const over = hit([mix(old[0], p[0], i / steps), mix(old[1], p[1], i / steps)]); if (over !== null && over !== gesture.over) { gesture.over = over; onTrace({ over }) } }
      }
      if (gesture.kind === 'pan') { cam.x -= (p[0] - old[0]) / cam.k; cam.y -= (p[1] - old[1]) / cam.k; keep() }
    }
    fingers.set(e.pointerId, p)
  })
  const release = e => {
    if (!fingers.delete(e.pointerId)) return
    if (e.type === 'pointerup' && gesture?.kind === 'press') { const [x, y] = gesture.start; onTap(gesture.from, { at: [x / cam.k + cam.x, y / cam.k + cam.y], more: e.shiftKey || e.ctrlKey || e.metaKey }) }
    if (fingers.size) return
    const traced = gesture?.kind === 'trace' ? gesture.over : undefined
    gesture = null
    ask()
    // 칠하는 동안에는 화면을 옮기지 않는다.
    if (traced !== undefined && onTrace({ end: true }) !== false) reveal(traced)
  }
  canvas.addEventListener('pointerup', release)
  canvas.addEventListener('pointercancel', release)
  canvas.addEventListener('wheel', e => { e.preventDefault(); rolling = true; if (geo) zoom(local(e), Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015))) }, { passive: false })

  // 화살표로 그 방향의 이웃을 짚고 Enter로 고른다.
  const ways = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }
  canvas.addEventListener('keydown', e => {
    if (!geo || !drawn) return
    if (e.key === '+' || e.key === '=' || e.key === '-') { zoom([view.w / 2, view.h / 2], e.key === '-' ? 0.8 : 1.25); return e.preventDefault() }
    if (e.key === 'Enter' || e.key === ' ') { if (cursor !== null) onTap(cursor, { at: geo.tokens[cursor], more: e.shiftKey || e.ctrlKey || e.metaKey }); return e.preventDefault() }
    const way = ways[e.key]
    if (!way) return
    e.preventDefault()
    const at = cursor ?? Math.max(0, drawn.nodes.findIndex(p => p.role === 'from')), [x, y] = geo.tokens[at]
    const next = cursor === null ? at : [...map.near[at].keys()].map(i => { const dx = geo.tokens[i][0] - x, dy = geo.tokens[i][1] - y, d = Math.hypot(dx, dy); return { i, cos: (dx * way[0] + dy * way[1]) / d } }).sort((a, b) => b.cos - a.cos)[0]
    cursor = typeof next === 'number' ? next : next && next.cos > 0.2 ? next.i : at
    onFocus?.(cursor)
    reveal(cursor)
    ask()
  })
  canvas.addEventListener('blur', () => { cursor = null; ask() })

  new ResizeObserver(() => {
    const r = canvas.getBoundingClientRect(), dpr = Math.min(3, devicePixelRatio || 1), first = !view.w
    view = { w: r.width, h: r.height, dpr }
    canvas.width = Math.round(r.width * dpr)
    canvas.height = Math.round(r.height * dpr)
    ground.stale = true
    if (geo) first ? fit() : keep()
    if (geo && drawn) paint()
  }).observe(canvas)

  return {
    load, update, draw, fit, frame, reveal, bump, zoom: by => { const { w, h } = room(); zoom([inset.left + w / 2, inset.top + h / 2], by) },
    setInset(next) { inset = next }, setTheme(next) { theme = next; widths.clear(); if (geo) { geo.groups = null; ground.stale = true; ask() } }, where: i => toScreen(geo.tokens[i]),
    /** 맞닿은 두 지역의 목록과, 한 지역에 맞닿은 곳 */
    borders: () => geo.borders ??= [...geo.shared.keys()].map(k => k.split(',').map(Number)),
    touching(i) { geo.beside ??= this.borders().reduce((m, [a, b]) => { m[a].push(b); m[b].push(a); return m }, geo.rings.map(() => [])); return geo.beside[i] ?? [] }
  }
}
