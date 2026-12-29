// 지도 그리기와 손짓. 게임 규칙은 모르고, main.js가 넘긴 그림 정보를 그대로 그린다.
import { border, crossing, outlines } from './geometry.js'
import { iconPath } from './icons.js'
import { morpher, seatShape, shapes, spring, stopSpring, stretch } from './morph.js'

const el = (parent, name, attrs = {}) => {
  const node = parent.appendChild(document.createElementNS('http://www.w3.org/2000/svg', name))
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v)
  return node
}
const ringPath = rings => rings.map(r => `M${r.map(p => p.join(' ')).join('L')}Z`).join('')
const linePath = points => `M${points.map(p => p.join(' ')).join('L')}`
const clamp = (x, a, b) => Math.min(Math.max(x, a), Math.max(a, b))
const outlined = { circle: shapes.circle }
for (const kind of Object.values(seatShape)) outlined[kind] = stretch(shapes[kind], 1.7)

export function createMap(svg, { onTap, onTrace, canTrace }) {
  let map = null, parts = null, cam = { x: 0, y: 0, k: 1 }, inset = { top: 0, right: 0, bottom: 0, left: 0 }, limits = null, drawn = null

  // ── 만들기 ────────────────────────────────────────────
  function load(compiled, file) {
    map = compiled
    svg.replaceChildren()
    const rings = outlines(map, file), tokens = map.nodes.map(n => n.at), landRings = map.land.map(i => rings[i])
    const defs = el(svg, 'defs'), ridge = el(defs, 'pattern', { id: 'ridge', width: 2.6, height: 2.2, patternUnits: 'userSpaceOnUse' })
    el(ridge, 'path', { d: 'M.3 1.1 1 .2 1.7 1.1M1.6 2.1 2.2 1.3 2.8 2.1M-1 2.1-.4 1.3.2 2.1', class: 'ridge' })
    const world = el(svg, 'g'), sea = el(world, 'g'), under = el(world, 'g'), land = el(world, 'g'), lines = el(world, 'g', { class: 'lines' })
    const screen = el(svg, 'g')
    if (file?.backdrop) el(under, 'path', { d: ringPath(file.backdrop), class: 'backdrop' })
    if (file) el(under, 'path', { d: landRings.map(ringPath).join(''), class: 'shelf' })
    const areas = map.nodes.map((n, i) => el(n.sea ? sea : land, 'path', { d: ringPath(rings[i]), class: 'area', 'data-node': i }))
    map.land.filter(i => map.nodes[i].highland).forEach(i => el(land, 'path', { d: ringPath(rings[i]), fill: 'url(#ridge)', class: 'relief' }))
    // 강, 고개, 맞닿지 않은 연결
    const spans = map.bridges.map(() => null)
    map.near.forEach((links, a) => links.forEach(({ type, bridge }, b) => {
      if (a > b || map.nodes[a].sea || map.nodes[b].sea) return
      if (type === 'land') { if (!file) return; const e = border(rings[a], rings[b]); if (!e.touching) el(lines, 'path', { d: linePath([tokens[a], tokens[b]]), class: 'link' }); return }
      const edge = border(rings[a], rings[b])
      if (type === 'pass') ridgeLine(lines, edge.line)
      else if (edge.touching) el(lines, 'path', { d: linePath(edge.line), class: 'river' })
      if (bridge >= 0) spans[bridge] = crossing(edge, tokens)
    }))
    const bridges = map.bridges.map((b, i) => {
      const g = el(screen, 'g', { class: 'bridge' }), body = el(g, 'g', { transform: `rotate(${(spans[i].angle * 180 / Math.PI).toFixed(1)})` })
      el(body, 'rect', { x: -10, y: -3.5, width: 10.2, height: 7, rx: 1.5, class: 'left' })
      el(body, 'rect', { x: -0.2, y: -3.5, width: 10.2, height: 7, rx: 1.5, class: 'right' })
      el(g, 'title').textContent = b.name
      return { g, at: spans[i].at }
    })
    const arrow = el(screen, 'g', { class: 'arrow' })
    const nodes = map.nodes.map((n, i) => {
      const g = el(screen, 'g', { class: 'node', 'data-node': i, role: 'button', tabindex: 0 })
      el(g, 'circle', { class: 'halo', r: 19 })
      const body = el(g, 'g'), path = el(body, 'path', { class: 'mark' })
      const num = el(body, 'text', { class: 'num', dy: '.36em' })
      const badge = el(g, 'svg', { class: 'badge', x: 5, y: -23, width: 17, height: 17, viewBox: '0 -960 960 960' })
      el(badge, 'circle', { cx: 480, cy: -480, r: 470 })
      const badgeIcon = el(badge, 'path', { transform: 'translate(150 -150) scale(.69)' })
      const label = el(g, 'g', { class: 'label' }), name = el(label, 'text', { class: 'name', dy: '.36em' }), tags = el(label, 'g', { class: 'tags' })
      name.textContent = n.name
      return { g, body, morph: morpher(path), num, badge, badgeIcon, label, tags, tagKey: null, width: [...n.name].reduce((s, c) => s + (c > '\u0fff' ? 13 : 6), 0) }
    })
    const xs = tokens.map(p => p[0]), ys = tokens.map(p => p[1])
    limits = { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) }
    limits.gap = Math.min(...tokens.flatMap((p, i) => tokens.slice(i + 1).map(q => Math.hypot(p[0] - q[0], p[1] - q[1]))))
    parts = { world, areas, bridges, nodes, arrow, tokens }
    drawn = null
    fit()
  }

  function ridgeLine(parent, line) {
    let d = '', gap = 0.8
    line.slice(1).forEach((q, i) => {
      const p = line[i], length = Math.hypot(q[0] - p[0], q[1] - p[1])
      for (; gap < length; gap += 1.7) {
        const x = p[0] + (q[0] - p[0]) * gap / length, y = p[1] + (q[1] - p[1]) * gap / length
        d += `M${(x - .5).toFixed(2)} ${(y + .4).toFixed(2)}L${x.toFixed(2)} ${(y - .5).toFixed(2)}L${(x + .5).toFixed(2)} ${(y + .4).toFixed(2)}Z`
      }
      gap -= length
    })
    el(parent, 'path', { d, class: 'pass' })
  }

  // ── 카메라 ────────────────────────────────────────────
  const toScreen = ([x, y]) => [(x - cam.x) * cam.k, (y - cam.y) * cam.k]
  const size = () => { const r = svg.getBoundingClientRect(); return [r.width, r.height] }
  const room = () => { const [w, h] = size(); return { w: Math.max(80, w - inset.left - inset.right), h: Math.max(80, h - inset.top - inset.bottom) } }
  const fitScale = () => { const { w, h } = room(); return Math.min((w - 64) / Math.max(1, limits.x1 - limits.x0), (h - 72) / Math.max(1, limits.y1 - limits.y0)) }

  function place() {
    const f = fitScale(), { w, h } = room()
    cam.k = clamp(cam.k, Math.min(f, 6) * 0.8, Math.max(f, 30 / limits.gap) * 3)
    // 지도의 끝이 화면 가운데를 넘어가지 않게 한다.
    cam.x = clamp(cam.x, limits.x0 - (inset.left + w / 2) / cam.k, limits.x1 - (inset.left + w / 2) / cam.k)
    cam.y = clamp(cam.y, limits.y0 - (inset.top + h / 2) / cam.k, limits.y1 - (inset.top + h / 2) / cam.k)
    parts.world.setAttribute('transform', `matrix(${cam.k} 0 0 ${cam.k} ${-cam.x * cam.k} ${-cam.y * cam.k})`)
    // 멀리서 볼 때는 병력 표시를 줄여 겹치지 않게 한다.
    const shrink = clamp(limits.gap * cam.k / 24, 0.5, 1)
    parts.nodes.forEach((n, i) => n.g.setAttribute('transform', `translate(${toScreen(parts.tokens[i]).map(v => v.toFixed(1)).join(' ')}) scale(${shrink.toFixed(3)})`))
    parts.bridges.forEach(b => b.g.setAttribute('transform', `translate(${toScreen(b.at).map(v => v.toFixed(1)).join(' ')})`))
    drawArrow()
    labels()
  }

  /** 이름을 겹치지 않는 자리에 놓는다. 고른 곳과 수도가 먼저다. 자리가 없으면 숨기고, 가까이 보면 다시 나타난다. */
  function labels() {
    if (!drawn) return
    const shrink = limits.gap * cam.k / 24
    const spots = parts.tokens.map(toScreen), taken = spots.map(([x, y], i) => drawn.nodes[i].color || !map.nodes[i].sea ? [x - 14, y - 14, x + 14, y + 14] : [x, y, x, y])
    const rank = i => { const p = drawn.nodes[i]; return p.role === 'from' || p.role === 'win' || p.role === 'lose' ? 0 : p.capital ? 1 : map.nodes[i].sea ? 3 : 2 }
    for (const i of spots.map((_, i) => i).sort((a, b) => rank(a) - rank(b))) {
      const n = parts.nodes[i], [x, y] = spots[i], width = n.width + n.tags.childElementCount * 14, half = width / 2
      const places = !drawn.nodes[i].color && map.nodes[i].sea ? [[0, 0]] : [[0, 24], [0, -25], [half + 18, 0], [-half - 18, 0]]
      const box = ([dx, dy]) => [x + dx - half, y + dy - 8, x + dx + half, y + dy + 8]
      const free = shrink > 0.7 && places.find(p => { const b = box(p); return taken.every((t, j) => j === i || b[2] < t[0] || b[0] > t[2] || b[3] < t[1] || b[1] > t[3]) })
      n.label.style.display = free ? '' : 'none'
      if (!free) continue
      taken.push(box(free))
      n.label.setAttribute('transform', `translate(${free.join(' ')})`)
      n.label.firstChild.setAttribute('x', (n.width - width) / 2)
      n.tags.setAttribute('transform', `translate(${(n.width - half + 2).toFixed(1)} 0)`)
    }
  }

  function glide(goal) {
    const from = { ...cam }
    spring('camera', t => { cam = { x: from.x + (goal.x - from.x) * t, y: from.y + (goal.y - from.y) * t, k: from.k + (goal.k - from.k) * t }; place() })
  }
  const centered = (x, y, k) => { const { w, h } = room(); return { k, x: x - (inset.left + w / 2) / k, y: y - (inset.top + h / 2) / k } }

  /** 지도 전체를 보여 준다. readable이면 병력 표시가 겹치지 않을 만큼은 확대한다. */
  function fit({ smooth = false, readable = false, focus } = {}) {
    if (!parts) return
    const f = fitScale(), k = readable ? clamp(27 / limits.gap, f, f * 2.2) : f
    const [x, y] = k > f * 1.05 && focus !== undefined ? parts.tokens[focus] : [(limits.x0 + limits.x1) / 2, (limits.y0 + limits.y1) / 2]
    const goal = centered(x, y, k)
    if (smooth) glide(goal)
    else { stopSpring('camera'); cam = goal; place() }
  }

  /** 가려진 곳이면 보이는 자리로 옮긴다. */
  function reveal(i) {
    const [x, y] = toScreen(parts.tokens[i]), { w, h } = room(), pad = 44
    const dx = x - clamp(x, inset.left + pad, inset.left + w - pad), dy = y - clamp(y, inset.top + pad, inset.top + h - pad)
    if (dx || dy) glide({ k: cam.k, x: cam.x + dx / cam.k, y: cam.y + dy / cam.k })
  }

  // ── 그리기 ────────────────────────────────────────────
  // picture = { nodes: [{ color, troops, loose, capital, standby, wings, level, role, dim, label }], bridges: [{ up, fixing }], path: { nodes, lose } | null }
  function draw(picture) {
    drawn = picture
    picture.nodes.forEach((p, i) => {
      const n = parts.nodes[i], sea = map.nodes[i].sea, empty = !p.color && sea
      const tone = p.color ? `s-${p.color}` : 'free'
      parts.areas[i].setAttribute('class', `area ${sea ? 'sea' : 'land'} ${tone}${p.loose ? ' loose' : ''}${p.role === 'from' ? ' picked' : ''}`)
      n.g.setAttribute('class', `node ${tone}${p.loose ? ' loose' : ''}${p.role ? ` ${p.role}` : ''}${p.dim ? ' dim' : ''}${empty ? ' empty' : ''}`)
      n.g.setAttribute('aria-label', p.label)
      const own = p.color ? seatShape[p.color] : 'circle', base = p.capital ? 16.5 : p.color ? 14 : 11.5
      // 고른 곳은 모양이 또렷해지고, 진격 경로에서는 이기는 칸이 둥글게, 막히는 칸이 뾰족하게 바뀐다.
      const [kind, shape, radius] = p.role === 'win' ? ['win', shapes.circle, 17] : p.role === 'lose' ? ['lose', shapes.burst, 17]
        : p.role === 'from' ? ['from', outlined[own], base + 3] : p.loose ? ['loose', stretch(shapes[own], 0.15), 13] : ['own', shapes[own], base]
      n.morph.to(shape, radius, `${kind} ${own} ${radius}`, 'default')
      n.num.textContent = empty ? '' : p.troops
      n.num.classList.toggle('long', p.troops > 99)
      n.badge.style.display = p.capital || p.standby ? '' : 'none'
      if (p.capital || p.standby) n.badgeIcon.setAttribute('d', iconPath(p.capital ? 'capital' : 'standby'))
      drawTags(n, i, p)
    })
    picture.bridges.forEach((b, i) => parts.bridges[i].g.setAttribute('class', `bridge${b.up ? '' : ' down'}${b.fixing ? ' fixing' : ''}`))
    drawArrow()
    labels()
  }

  /** 이름 옆의 작은 표시: 으뜸가는 곡창과 산업지, 비행대 */
  function drawTags(n, i, p) {
    const list = [...(p.wings ? Array(p.wings).fill('wing') : []), ...(map.nodes[i].grain >= 4 ? ['grain'] : []), ...(map.nodes[i].industry >= 4 ? ['industry'] : [])], tagKey = list.join()
    if (tagKey === n.tagKey) return
    n.tagKey = tagKey
    n.tags.replaceChildren()
    list.forEach((name, k) => el(el(n.tags, 'svg', { x: k * 14, y: -6.5, width: 13, height: 13, viewBox: '0 -960 960 960', class: name }), 'path', { d: iconPath(name) }))
  }

  function drawArrow() {
    const { arrow, tokens } = parts, path = drawn?.path
    arrow.replaceChildren()
    if (!path || path.nodes.length < 2) return
    path.nodes.slice(1).forEach((to, k) => {
      const [ax, ay] = toScreen(tokens[path.nodes[k]]), [bx, by] = toScreen(tokens[to]), length = Math.hypot(bx - ax, by - ay) || 1
      const ux = (bx - ax) / length, uy = (by - ay) / length, ex = bx - ux * 21, ey = by - uy * 21, last = k === path.nodes.length - 2
      const cls = path.lose && last ? 'lose' : ''
      if (length > 34) el(arrow, 'path', { d: `M${ax} ${ay}L${ex} ${ey}`, class: `shaft ${cls}` })
      el(arrow, 'path', { d: `M${ex + ux * 8} ${ey + uy * 8}L${ex - ux * 4 - uy * 8} ${ey - uy * 4 + ux * 8}L${ex - ux * 4 + uy * 8} ${ey - uy * 4 - ux * 8}Z`, class: `head ${cls}` })
    })
  }

  /** 싸움이 난 곳을 튕겨 보여 준다. */
  function bump(i) {
    const { body } = parts.nodes[i]
    spring(body, t => body.setAttribute('transform', t === 1 ? '' : `scale(${(1.55 - 0.55 * t).toFixed(3)})`), 'slow')
  }

  // ── 손짓 ──────────────────────────────────────────────
  const fingers = new Map()
  let gesture = null
  const local = e => { const r = svg.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top] }

  /** 손끝에서 가장 가까운 병력 표시를 먼저 보고, 없으면 그 아래의 땅을 고른다. */
  function hit([x, y], reach = 24) {
    let best = null, near = reach
    parts.tokens.forEach((p, i) => { const [a, b] = toScreen(p), d = Math.hypot(a - x, b - y); if (d < near) { near = d; best = i } })
    if (best !== null) return best
    const r = svg.getBoundingClientRect(), under = document.elementsFromPoint(x + r.left, y + r.top).find(n => n.dataset?.node !== undefined)
    return under && svg.contains(under) ? +under.dataset.node : null
  }
  function zoom([x, y], by) {
    stopSpring('camera')
    const k = cam.k, mx = x / k + cam.x, my = y / k + cam.y
    cam.k *= by
    place()
    cam.x = mx - x / cam.k
    cam.y = my - y / cam.k
    place()
  }

  svg.addEventListener('pointerdown', e => {
    if (!parts || e.button > 0) return
    svg.setPointerCapture(e.pointerId)
    const p = local(e)
    fingers.set(e.pointerId, p)
    if (fingers.size > 1) { if (gesture?.kind === 'trace') onTrace(null); gesture = { kind: 'pinch' }; return }
    const from = hit(p)
    gesture = { kind: 'press', start: p, from, trace: from !== null && canTrace(from) }
  })
  svg.addEventListener('pointermove', e => {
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
        stopSpring('camera')
        if (gesture.trace) onTrace({ start: gesture.from })
      }
      if (gesture.kind === 'trace') { const over = hit(p, 20); if (over !== null) onTrace({ over }) }
      if (gesture.kind === 'pan') { cam.x -= (p[0] - old[0]) / cam.k; cam.y -= (p[1] - old[1]) / cam.k; place() }
    }
    fingers.set(e.pointerId, p)
  })
  const release = e => {
    if (!fingers.delete(e.pointerId)) return
    if (e.type === 'pointerup' && gesture?.kind === 'press') onTap(gesture.from)
    if (!fingers.size) gesture = null
  }
  svg.addEventListener('pointerup', release)
  svg.addEventListener('pointercancel', release)
  svg.addEventListener('wheel', e => { e.preventDefault(); if (parts) zoom(local(e), Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015))) }, { passive: false })
  svg.addEventListener('keydown', e => {
    const node = e.target.closest?.('[data-node]')
    if (node && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onTap(+node.dataset.node) }
  })

  return { load, draw, fit, reveal, bump, setInset: next => { inset = next }, where: i => toScreen(parts.tokens[i]) }
}
