// 지도 그리기와 손짓. 게임 규칙은 모르고, main.js가 넘긴 그림 정보를 그대로 그린다.
import { area, border, crossing, outlines, seams } from './geometry.js'
import { iconPath } from './icons.js'
import { morpher, seatShape, shapes, spring, still, stopSpring, stretch, toPath } from './morph.js'

const el = (parent, name, attrs = {}) => {
  const node = parent.appendChild(document.createElementNS('http://www.w3.org/2000/svg', name))
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v)
  return node
}
const ringPath = rings => rings.map(r => `M${r.map(p => p.join(' ')).join('L')}Z`).join('')
const linePath = points => `M${points.map(p => p.join(' ')).join('L')}`
const clamp = (x, a, b) => Math.min(Math.max(x, a), Math.max(a, b))
const between = (a, b, t) => a + (b - a) * t
const sharp = { circle: shapes.circle }
for (const kind of Object.values(seatShape)) sharp[kind] = stretch(shapes[kind], 1.5)
/** 병력이 많을수록 0에서 1로. 숫자의 크기, 굵기, 너비가 이 값을 따른다. */
const heft = troops => clamp(Math.log(Math.max(1, troops)) / Math.log(30), 0, 1)

export function createMap(svg, { onTap, onTrace, canTrace }) {
  let map = null, parts = null, cam = { x: 0, y: 0, k: 1 }, inset = { top: 0, right: 0, bottom: 0, left: 0 }, limits = null, drawn = null, going = null

  // ── 만들기 ────────────────────────────────────────────
  function load(compiled, file) {
    map = compiled
    svg.replaceChildren()
    const rings = outlines(map, file), tokens = map.nodes.map(n => n.at), shared = seams(rings), paths = rings.map(ringPath)
    const defs = el(svg, 'defs'), hole = el(el(defs, 'clipPath', { id: 'flood' }), 'path', { 'clip-rule': 'evenodd' })
    const stripes = Object.keys(seatShape).map(color => {
      const p = el(defs, 'pattern', { id: `stripe-${color}`, width: 6, height: 6, patternUnits: 'userSpaceOnUse' }), g = el(p, 'g')
      el(g, 'rect', { width: 6, height: 6, class: 'stripe-0' })
      el(g, 'rect', { width: 2.6, height: 6, class: 'stripe-1' })
      return { color, p, g }
    })
    const world = el(svg, 'g'), screen = el(svg, 'g'), sea = el(world, 'g')
    if (file?.backdrop) el(world, 'path', { d: ringPath(file.backdrop), class: 'far' })
    const land = el(world, 'g'), flood = el(world, 'path', { 'clip-path': 'url(#flood)' }), lines = el(world, 'g', { class: 'lines' })
    const areas = map.nodes.map((n, i) => el(n.sea ? sea : land, 'path', { d: paths[i], class: 'area', 'data-node': i }))
    // 멀리서 1픽셀이 안 되는 섬에는 같은 색의 테를 둘러 사라지지 않게 한다. 땅 전체에 두르면 지도를 끌 때 느려진다.
    const islets = rings.map((list, i) => { const tiny = map.nodes[i].sea ? [] : list.filter(r => area([r]) < 0.12); return tiny.length ? el(land, 'path', { d: ringPath(tiny) }) : null })

    // 경계: 같은 편끼리는 가는 선, 다른 편과는 굵은 전선. 강과 고개는 그 위에 그린다.
    const fronts = [], over = el(world, 'g', { class: 'lines' }), spans = map.bridges.map(() => null)
    for (const [pair, list] of shared) {
      const [a, b] = pair.split(',').map(Number)
      if (map.nodes[a].sea || map.nodes[b].sea) continue
      const d = list.map(linePath).join(''), type = map.near[a].get(b)?.type
      fronts.push({ a, b, wide: type !== undefined && type !== 'land', path: el(lines, 'path', { d }), pass: type === 'pass' ? el(over, 'path', { d }) : null })
    }
    map.near.forEach((links, a) => links.forEach(({ type, bridge }, b) => {
      if (a > b || map.nodes[a].sea || map.nodes[b].sea) return
      const list = shared.get(`${a},${b}`)
      if (type === 'river' && list) el(over, 'path', { d: list.map(linePath).join(''), class: 'river' })
      if (!list && file) el(over, 'path', { d: linePath([tokens[a], tokens[b]]), class: 'link' })
      if (bridge >= 0) spans[bridge] = crossing(border(list, rings[a], rings[b]), tokens)
    }))
    const bridges = map.bridges.map((b, i) => {
      const g = el(screen, 'g', { class: 'bridge' }), body = el(g, 'g', { transform: `rotate(${(spans[i].angle * 180 / Math.PI).toFixed(1)})` })
      for (const side of ['left', 'right']) el(body, 'rect', { x: side === 'left' ? -9 : 0, y: -3, width: 9, height: 6, class: side })
      el(g, 'title').textContent = b.name
      return { g, at: spans[i].at }
    })
    const flow = el(screen, 'g', { class: 'flow' }), sizes = map.land.map(i => area(rings[i])).sort((a, b) => a - b), middle = sizes[sizes.length >> 1]
    const nodes = map.nodes.map((n, i) => {
      const g = el(screen, 'g', { class: 'node', 'data-node': i, role: 'button', tabindex: 0 })
      const body = el(g, 'g'), ring = el(body, 'path', { class: 'ring' }), path = el(body, 'path', { class: 'plate' }), num = el(body, 'text', { class: 'num', dy: '.36em' })
      const label = el(g, 'g', { class: 'label' }), name = el(label, 'text', { class: 'name', dy: '.36em' }), tags = el(label, 'g', { class: 'tags' })
      name.textContent = n.name
      // 좁은 곳(도시)과 바다는 세력 모양 위에, 넓은 땅은 땅 위에 바로 숫자를 쓴다.
      const small = n.sea || area(rings[i]) < middle * 0.4
      return { g, body, ring: morpher(ring), plate: morpher(path), num, label, name, tags, small, half: 12, tone: null, tagKey: null, width: [...n.name].reduce((s, c) => s + (c > '\u0fff' ? 12.5 : 6), 0) }
    })
    const xs = tokens.map(p => p[0]), ys = tokens.map(p => p[1])
    limits = { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) }
    limits.gap = Math.min(...tokens.flatMap((p, i) => tokens.slice(i + 1).map(q => Math.hypot(p[0] - q[0], p[1] - q[1]))))
    parts = { world, areas, islets, paths, rings, shared, stripes, flood, hole, fronts, bridges, nodes, flow, tokens }
    drawn = null
    fit()
  }

  // ── 카메라 ────────────────────────────────────────────
  const toScreen = ([x, y]) => [(x - cam.x) * cam.k, (y - cam.y) * cam.k]
  const size = () => { const r = svg.getBoundingClientRect(); return [r.width, r.height] }
  const room = () => { const [w, h] = size(); return { w: Math.max(80, w - inset.left - inset.right), h: Math.max(80, h - inset.top - inset.bottom) } }
  const fitScale = () => { const { w, h } = room(); return Math.min((w - 56) / Math.max(1, limits.x1 - limits.x0), (h - 64) / Math.max(1, limits.y1 - limits.y0)) }
  const shrink = () => clamp(limits.gap * cam.k / 24, 0.56, 1)

  function place() {
    const f = fitScale(), { w, h } = room()
    cam.k = clamp(cam.k, Math.min(f, 6) * 0.8, Math.max(f, 30 / limits.gap) * 3)
    // 지도의 끝이 화면 가운데를 넘어가지 않게 한다.
    cam.x = clamp(cam.x, limits.x0 - (inset.left + w / 2) / cam.k, limits.x1 - (inset.left + w / 2) / cam.k)
    cam.y = clamp(cam.y, limits.y0 - (inset.top + h / 2) / cam.k, limits.y1 - (inset.top + h / 2) / cam.k)
    parts.world.setAttribute('transform', `matrix(${cam.k} 0 0 ${cam.k} ${-cam.x * cam.k} ${-cam.y * cam.k})`)
    for (const { p } of parts.stripes) p.setAttribute('patternTransform', `rotate(45) scale(${1 / cam.k})`)
    // 멀리서 볼 때는 숫자를 줄여 겹치지 않게 한다.
    const s = shrink().toFixed(3)
    parts.nodes.forEach((n, i) => n.g.setAttribute('transform', `translate(${toScreen(parts.tokens[i]).map(v => v.toFixed(1)).join(' ')}) scale(${s})`))
    parts.bridges.forEach(b => b.g.setAttribute('transform', `translate(${toScreen(b.at).map(v => v.toFixed(1)).join(' ')}) scale(${s})`))
    drawFlow()
    labels()
  }

  /** 이름을 겹치지 않는 자리에 놓는다. 고른 곳과 수도가 먼저다. 자리가 없으면 숨기고, 가까이 보면 다시 나타난다. */
  function labels() {
    if (!drawn) return
    const s = shrink(), spots = parts.tokens.map(toScreen)
    const taken = spots.map(([x, y], i) => { const h = parts.nodes[i].half * s; return [x - h, y - h * 0.8, x + h, y + h * 0.8] })
    const rank = i => { const p = drawn.nodes[i]; return ['from', 'win', 'lose'].includes(p.role) ? 0 : p.capital ? 1 : map.nodes[i].sea ? 3 : 2 }
    for (const i of spots.map((_, i) => i).sort((a, b) => rank(a) - rank(b))) {
      const n = parts.nodes[i], [x, y] = spots[i], width = n.width + n.tags.childElementCount * 14, half = width / 2, h = n.half * (n.small ? 1 : 0.72)
      const places = !n.half ? [[0, 0]] : [[0, h + 9], [half + n.half + 4, 0], [-half - n.half - 4, 0], [0, -h - 9]]
      const box = ([dx, dy]) => [x + (dx - half) * s, y + (dy - 7) * s, x + (dx + half) * s, y + (dy + 7) * s]
      // 아주 멀리서 볼 때는 수도와 고른 곳의 이름만 남긴다.
      const free = (s > 0.62 || rank(i) < 2) && places.find(p => { const b = box(p); return taken.every((t, j) => j === i || b[2] < t[0] || b[0] > t[2] || b[3] < t[1] || b[1] > t[3]) })
      n.label.style.display = free ? '' : 'none'
      if (!free) continue
      taken.push(box(free))
      n.label.setAttribute('transform', `translate(${free.map(v => v.toFixed(1)).join(' ')})`)
      n.name.setAttribute('x', (width - n.width) / 2)
      n.tags.setAttribute('transform', `translate(${(-half - 1).toFixed(1)} 0)`)
    }
  }

  function glide(goal) {
    const from = { ...cam }
    going = goal
    spring('camera', t => { if (t === 1) going = null; cam = { x: between(from.x, goal.x, t), y: between(from.y, goal.y, t), k: between(from.k, goal.k, t) }; place() })
  }
  const halt = () => { going = null; stopSpring('camera') }
  const centered = (x, y, k) => { const { w, h } = room(); return { k, x: x - (inset.left + w / 2) / k, y: y - (inset.top + h / 2) / k } }

  /** 지도 전체를 보여 준다. readable이면 숫자가 겹치지 않을 만큼은 확대한다. */
  function fit({ smooth = false, readable = false, focus } = {}) {
    if (!parts) return
    const f = fitScale(), k = readable ? clamp(27 / limits.gap, f, f * 2) : f
    const [x, y] = k > f * 1.05 && focus !== undefined ? parts.tokens[focus] : [(limits.x0 + limits.x1) / 2, (limits.y0 + limits.y1) / 2]
    const goal = centered(x, y, k)
    if (smooth) glide(goal)
    else { halt(); cam = goal; place() }
  }

  /** 가려진 곳이면 보이는 자리로 옮긴다. 손가락이 지도를 움직이거나 길을 그리는 동안에는 건드리지 않는다. */
  function reveal(i) {
    if (!parts || gesture && gesture.kind !== 'press') return
    const c = going ?? cam, [x, y] = [(parts.tokens[i][0] - c.x) * c.k, (parts.tokens[i][1] - c.y) * c.k], { w, h } = room(), pad = 44
    const dx = x - clamp(x, inset.left + pad, inset.left + w - pad), dy = y - clamp(y, inset.top + pad, inset.top + h - pad)
    if (dx || dy) glide({ k: c.k, x: c.x + dx / c.k, y: c.y + dy / c.k })
  }

  // ── 그리기 ────────────────────────────────────────────
  // picture = { me, fast, hints, nodes: [{ color, troops, loose, capital, standby, wings, role, dim, label }], bridges: [{ up, fixing }], path: { nodes, troops, lose } | null }
  // color는 칠할 색이다. 진격을 미리 볼 때는 이기는 칸을 이미 내 색으로 넘긴다.
  const toneOf = color => color ? `s-${color}${color === drawn.me ? ' me' : ''}` : 'free'

  function draw(picture) {
    const before = drawn
    drawn = picture
    for (const { color, g } of parts.stripes) g.setAttribute('class', toneOf(color))
    picture.nodes.forEach((p, i) => {
      const n = parts.nodes[i], sea = map.nodes[i].sea, tone = toneOf(p.color), flags = `${p.loose ? ' loose' : ''}${p.role ? ` ${p.role}` : ''}${p.dim ? ' dim' : ''}`
      parts.areas[i].setAttribute('class', `area ${sea ? 'sea' : 'land'}${map.nodes[i].highland ? ' high' : ''} ${tone}${flags}`)
      parts.islets[i]?.setAttribute('class', `islet ${tone}${flags}`)
      parts.areas[i].style.fill = p.loose && !sea && p.role !== 'from' ? `url(#stripe-${p.color})` : ''
      if (n.tone && n.tone !== tone && p.color && !picture.fast && before?.me === picture.me && before.nodes[i].role !== 'win') pour(i, n.tone, tone, sea)
      n.tone = tone
      n.g.setAttribute('class', `node ${tone}${flags}${n.small ? ' small' : ''}${sea ? ' sea' : ''}${sea && !p.color ? ' empty' : ''}`)
      n.g.setAttribute('aria-label', p.label)

      const h = heft(p.troops), own = p.color ? seatShape[p.color] : 'circle', hidden = sea && !p.color, plated = (n.small || p.capital || ['from', 'via', 'win', 'lose'].includes(p.role) && picture.path) && !hidden
      // 고른 곳의 모양은 또렷해지고, 막히는 칸은 뾰족해진다.
      const [kind, shape] = p.role === 'lose' ? ['lose', shapes.burst] : p.role === 'from' ? ['from', sharp[own]] : ['own', shapes[own]]
      const radius = plated ? between(12, 17, h) + (p.capital ? 2 : 0) + (p.role === 'lose' ? 2 : 0) : 0
      n.plate.to(shape, radius, `${kind} ${own} ${radius}`)
      n.ring.to(shape, p.capital ? radius + 4.5 : 0, `${kind} ${own} ${radius} ${p.capital}`)
      const font = plated ? between(14, 19, h) : between(17, 32, h)
      n.half = hidden ? 0 : plated ? radius : font * (p.troops > 9 ? 0.72 : 0.46)
      n.num.textContent = hidden ? '' : p.troops
      n.num.style.cssText = `font-size:${font.toFixed(1)}px;font-variation-settings:"ROND" 100,"wght" ${Math.round(between(460, 1000, h))},"wdth" ${Math.round(plated ? between(70, 100, h) : between(76, 132, h))}`
      drawTags(n, i, p)
    })
    for (const { a, b, wide, path, pass } of parts.fronts) {
      const same = n => `${picture.nodes[n].color}${picture.nodes[n].loose}`
      const inner = same(a) === same(b)
      path.setAttribute('class', inner ? `inner ${toneOf(picture.nodes[a].color)}` : `front${wide ? ' wide' : ''}`)
      pass?.setAttribute('class', `pass ${inner ? toneOf(picture.nodes[a].color) : ''}`)
    }
    picture.bridges.forEach((b, i) => parts.bridges[i].g.setAttribute('class', `bridge${b.up ? '' : ' down'}${b.fixing ? ' fixing' : ''}`))
    drawFlow()
    labels()
  }

  /** 점령: 새 주인의 모양이 넘어온 경계에서 번져 나가며 땅을 덮는다. */
  function pour(i, from, to, sea) {
    if (sea || still()) return
    const { flood, hole, paths, rings, shared, tokens, nodes } = parts
    const source = [...map.near[i].keys()].filter(j => toneOf(drawn.nodes[j].color) === to).sort((a, b) => (nodes[a].tone === to ? 0 : 1) - (nodes[b].tone === to ? 0 : 1))[0]
    const line = source === undefined ? null : shared.get(`${Math.min(i, source)},${Math.max(i, source)}`)?.[0]
    const [x, y] = line ? line[line.length >> 1] : tokens[i], shape = shapes[seatShape[drawn.nodes[i].color]]
    const reach = Math.max(...rings[i].flat().map(p => Math.hypot(p[0] - x, p[1] - y))) / Math.min(...shape)
    flood.setAttribute('d', paths[i])
    flood.setAttribute('class', `area land pouring ${from}${map.nodes[i].highland ? ' high' : ''}`)
    hole.setAttribute('transform', `translate(${x} ${y})`)
    spring('flood', t => {
      hole.setAttribute('d', `M-999-999H999V999H-999Z${toPath(shape, Math.max(0.01, reach * t))}`)
      if (t === 1) flood.setAttribute('d', '')
    }, 'pour')
  }

  /** 이름 앞의 작은 표시: 수도, 임시 수도, 비행대. 시작할 곳을 고를 때는 으뜸가는 곡창과 산업지도 알려 준다. */
  function drawTags(n, i, p) {
    const list = [...(p.capital ? ['capital'] : []), ...(p.standby ? ['standby'] : []), ...(p.wings ? Array(p.wings).fill('wing') : []), ...(drawn.hints && map.nodes[i].grain >= 4 ? ['grain'] : []), ...(drawn.hints && map.nodes[i].industry >= 4 ? ['industry'] : [])], tagKey = list.join()
    if (tagKey === n.tagKey) return
    n.tagKey = tagKey
    n.tags.replaceChildren()
    list.forEach((name, k) => el(el(n.tags, 'svg', { x: k * 14, y: -6.5, width: 13, height: 13, viewBox: '0 -960 960 960', class: name }), 'path', { d: iconPath(name) }))
  }

  /** 진격: 고른 곳에서 지나는 곳을 이어 흐르는 줄기. 병력이 많을수록 굵다. */
  function drawFlow() {
    const { flow, tokens } = parts, path = drawn?.path
    flow.replaceChildren()
    if (!path || path.nodes.length < 2) return
    flow.setAttribute('class', `flow ${toneOf(drawn.me)}`)
    const p = path.nodes.map(i => toScreen(tokens[i])), width = between(4, 11, heft(path.troops)) * shrink()
    const pieces = p.slice(1).map((b, k) => ({ d: `M${p[k]}L${b}`, bad: path.lose && k === p.length - 2 }))
    for (const edge of [true, false]) for (const { d, bad } of pieces) el(flow, 'path', { d, 'stroke-width': (width + (edge ? 6 : 0)).toFixed(1), class: `${edge ? 'edge' : 'core'}${bad ? ' bad' : ''}` })
  }

  /** 싸움이 난 곳을 튕겨 보여 준다. */
  function bump(i) {
    const { body } = parts.nodes[i]
    spring(body, t => body.setAttribute('transform', t === 1 ? '' : `scale(${(1.6 - 0.6 * t).toFixed(3)})`), 'slow')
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
    halt()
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
        halt()
        if (gesture.trace) onTrace({ start: gesture.from })
      }
      if (gesture.kind === 'trace') { const over = hit(p, 20); if (over !== null) { gesture.over = over; onTrace({ over }) } }
      if (gesture.kind === 'pan') { cam.x -= (p[0] - old[0]) / cam.k; cam.y -= (p[1] - old[1]) / cam.k; place() }
    }
    fingers.set(e.pointerId, p)
  })
  const release = e => {
    if (!fingers.delete(e.pointerId)) return
    if (e.type === 'pointerup' && gesture?.kind === 'press') onTap(gesture.from)
    if (fingers.size) return
    const traced = gesture?.kind === 'trace' ? gesture.over : undefined
    gesture = null
    if (traced !== undefined) reveal(traced)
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
