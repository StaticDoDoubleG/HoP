// 맵 편집 화면. 한 번에 한 가지만 다룬다: 지역, 연결, 바다, 시나리오, 맵 전체.
// 고치는 계산은 edit.js가 하고, 여기서는 무엇을 골랐는지와 되돌리기, 저장을 맡는다.
import { COLORS, hasRelay, mergeRules, pickScenario, siteAt, sketchMap, startTech } from '../src/core/map.js'
import * as ops from './edit.js'
import { exportMap, rename } from './library.js'
import { $, aside, esc, form, group, head, josa, main } from './panel.js'
import { RULES } from './rules.js'
import { banned, holds } from './tech.js'
import { colorName } from './theme.js'

const TABS = [['region', '지역'], ['link', '연결'], ['sea', '바다'], ['war', '시나리오'], ['map', '맵']]
const WAYS = { land: '육로', river: '강', pass: '고개' }
const DEPTH = [['', '막힘'], ['submarine', '잠수함'], ['carrier', '항모'], ['submarine,carrier', '모두']]

/** look은 지도에 쓰는 색, leave는 편집을 마쳤을 때, play는 편집 중인 시나리오로 시험 플레이를 시작할 때 부른다. */
export function createEditor({ map, rules, library, look, accent, redraw, leave, play }) {
  let doc = null, sketch = null, past = [], later = [], last = null, touched = false, wrong = null, timer = 0, note = '', bad = false, strokes = 0, stroke = null, seen = ''
  const fresh = () => ({ tab: 'region', view: 'zone', zone: null, picks: [], many: false, a: null, b: null, sea: null, war: null, seat: null, spot: null, mode: null, erase: false, troops: 2, whole: false, rules: null, cap: false })
  let at = fresh()

  const index = id => sketch.index.get(id), node = id => sketch.nodes[index(id)], zoneOf = id => doc.map.zones?.find(z => z.id === id), region = id => doc.map.regions.find(r => r.id === id)
  /** 편집 중인 시나리오. 고르지 않았으면 권장 시나리오다. */
  const war = (m = doc.map) => pickScenario(m, at.war), wars = () => doc.map.scenarios ?? [], rule = path => path.split('.').reduce((o, k) => o[k], rules)
  const ruleNow = path => path.split('.').reduce((o, k) => o?.[k], doc.map.rules) ?? rule(path)

  // ── 고치기와 저장 ─────────────────────────────────────

  /** 이어서 고칠 때는 처음 연 맵의 id를 그대로 쓰고, 함께 배포하는 맵은 사본을 고친다. */
  async function open(next) {
    doc = library.isBuilt(next.map.id) ? rename(next, { id: await library.fresh(`${next.map.id}-2`), name: `${next.map.name} 사본`, rev: 1 }) : next
    ;[past, later, last, touched, note, at] = [[], [], null, false, '', fresh()]
    sketch = sketchMap(doc.map)
    wrong = null
    map.load(sketch, doc.shape)
  }

  function put(next) {
    const moved = next.shape !== doc.shape || !next.shape
    doc = next
    sketch = sketchMap(doc.map)
    wrong = null
    touched = true
    note = ''
    moved ? map.load(sketch, doc.shape, { stay: true }) : map.update(sketch)
    // 되돌리거나 합쳐서 없어진 것은 고른 채로 두지 않는다.
    const alive = id => id !== null && sketch.index.has(id) ? id : null
    at.picks = at.picks.filter(alive)
    for (const key of ['a', 'b', 'sea', 'spot']) at[key] = alive(at[key])
    if (!zoneOf(at.zone)) at.zone = null
    if (!wars().some(s => s.id === at.war)) at.war = null
    if (at.view === 'net' && !hasRelay(sketch)) at.view = 'zone'
    if (!at.war) at.spot = null
    if (at.tab === 'war' && !at.war) { at.picks = []; at.many = false }
    if (at.tab === 'war' && !at.war) at.rules = null
    if (at.seat === null) at.cap = false
    if (!at.war || !war().factions[at.seat]) at.seat = null
    if (at.mode === 'zone' && !at.zone || at.mode === 'coast' && !at.sea || at.mode === 'give' && at.seat === null || at.mode === 'move' && !at.sea && !at.picks.length || at.mode === 'wire' && !region(at.picks[0])?.station) at.mode = null
    clearTimeout(timer)
    timer = setTimeout(save, 500)
    redraw()
  }

  /** 한 번 고친다. key가 같은 동안 이어서 고친 것은 한 번에 되돌린다. */
  function change(work, key = null) {
    const draft = structuredClone(doc.map), out = work(draft)
    if (key === null || key !== last) { past.push(doc); if (past.length > 60) past.shift() }
    last = key
    later = []
    put({ map: draft, shape: out?.format === 'hop-shape/1' ? out : doc.shape })
  }
  function step(from, to) {
    if (!from.length) return
    to.push(doc)
    last = null
    const next = from.pop()
    put({ map: { ...next.map, rev: doc.map.rev }, shape: next.shape })
  }
  const undo = () => step(past, later), redo = () => step(later, past)

  async function save() {
    clearTimeout(timer)
    if (!touched) return
    try { await library.save(doc); if (!await library.lasts()) tell('이 브라우저에는 맵을 보관할 수 없습니다. 나가기 전에 내보내세요', true) } catch { tell('이 브라우저에 맵을 저장하지 못했습니다. 내보내기로 보관하세요', true) }
  }
  /** 고친 내용을 확정한다. rev가 오르면 고치기 전의 판은 이어할 수 없다. */
  let sealed = null
  async function seal() {
    if (touched && sealed !== doc) { doc = { ...doc, map: { ...doc.map, rev: doc.map.rev + 1 } }; sealed = doc; await save() }
    return doc
  }
  const tell = (text, isBad = false) => { note = text; bad = isBad; redraw() }
  const faults = () => wrong ??= ops.problems(doc.map, sketch, rules)

  // ── 지도에서 고르기 ───────────────────────────────────

  const BRUSH = ['zone', 'coast', 'give']
  function brush(id) {
    const key = `stroke ${strokes}`, sea = node(id).sea
    if (at.mode === 'zone') { if (!sea && region(id).zone !== at.zone) change(m => ops.setZone(m, [id], at.zone), key) }
    else if (at.mode === 'coast') {
      if (id === at.sea) return
      const on = ops.linkOf(doc.map, at.sea, id) !== null
      stroke.on ??= !on
      if (on !== stroke.on) change(m => ops.setLink(m, at.sea, id, stroke.on ? 'land' : null), key)
    } else if (at.mode === 'give') {
      const zone = !sea && at.whole && region(id).zone, ids = zone ? doc.map.regions.filter(r => r.zone === zone).map(r => r.id) : [id], { holds } = war().factions[at.seat]
      const rest = at.erase ? ids.filter(x => Object.hasOwn(holds, x)) : ids.filter(x => holds[x] !== at.troops)
      if (rest.length) change(m => at.erase ? rest.forEach(x => ops.release(war(m).factions[at.seat], x)) : ops.give(m, war(m), at.seat, rest, at.troops), key)
    } else if (!sea) {
      const rest = bundle(id).filter(x => !at.picks.includes(x))
      if (rest.length) { at.picks = [...at.picks, ...rest]; redraw() }
    }
  }
  /** 함께 고를 때 한 번에 다루는 곳. '지방 통째로'를 켜면 같은 지방의 지역 모두다. */
  const bundle = id => { const zone = at.many && at.whole && !node(id).sea && region(id).zone; return zone ? doc.map.regions.filter(r => r.zone === zone).map(r => r.id) : [id] }
  /** 고른 것에 넣거나, 이미 다 들어 있으면 뺀다. */
  function toggle(id) { const ids = bundle(id); at.picks = ids.every(x => at.picks.includes(x)) ? at.picks.filter(x => !ids.includes(x)) : [...new Set([...at.picks, ...ids])] }

  function tap(i, { at: where, more }) {
    const id = i === null ? null : sketch.nodes[i].id, sea = i !== null && sketch.nodes[i].sea
    note = ''
    if (at.mode === 'newsea') { let made; at.mode = null; change(m => { made = ops.addSea(m, where) }); at.sea = made }
    else if (at.mode === 'move') {
      const me = at.tab === 'sea' ? at.sea : at.picks[0]
      if (at.tab !== 'sea' && id !== me) return tell('그 지역 안에서 고르세요', true)
      at.mode = null
      change(m => ops.setAt(m, me, where))
    } else if (at.mode === 'wire') {
      const [me] = at.picks
      if (id === null || id === me) return redraw()
      if (!node(id).station) return tell('통신소가 있는 곳을 누르세요', true)
      change(m => ops.setCircuit(m, me, id, !ops.circuitOf(m, me, id)))
    } else if (BRUSH.includes(at.mode)) { if (id !== null) { strokes++; stroke = {}; brush(id) } }
    else if (at.tab === 'region') {
      if (id === null || sea) { if (at.picks.length) at.picks = []; else at.zone = null }
      else if (more || at.many) toggle(id)
      else at.picks = at.picks.length === 1 && at.picks[0] === id ? [] : [id]
    } else if (at.tab === 'link') {
      if (id === null) at.a = at.b = null
      else if (at.a === null) at.a = id
      else if (id === at.a) { if (at.b) at.b = null; else at.a = null }
      else at.b = id === at.b ? null : id
    } else if (at.tab === 'sea') at.sea = sea && id !== at.sea ? id : null
    else if (at.tab === 'war' && at.war) {
      if (id !== null && (more || at.many)) {
        if (at.spot) at.picks = [at.spot]
        at.spot = null
        toggle(id)
        if (!at.many && at.picks.length < 2) single()
      } else if (id === null && at.picks.length) at.picks = []
      else { at.picks = []; at.spot = id === at.spot ? null : id }
    }
    redraw()
    if (i !== null && focus() === i) map.reveal(i)
  }
  /** 시나리오에서 한 곳만 남으면 그 지역의 화면으로 바꾼다. */
  function single() { at.spot = at.picks[0] ?? null; at.picks = []; at.many = false }
  const canTrace = i => BRUSH.includes(at.mode) || (at.tab === 'region' || at.tab === 'war' && at.war) && at.many && !sketch.nodes[i].sea
  /** 훑어서 칠한다. 두 손가락을 대면 지도를 움직이려는 것이므로 방금 칠한 것을 되돌린다. */
  function trace(move) {
    if (!move) { if (stroke?.from !== undefined && past.length > stroke.from) undo(); return }
    if (move.start !== undefined) { strokes++; stroke = { from: past.length }; brush(sketch.nodes[move.start].id) }
    else if (move.over !== undefined) brush(sketch.nodes[move.over].id)
    return false
  }
  /** 조작부가 커져도 가리지 말아야 할 곳 */
  const focus = () => { const id = at.mode || at.many ? null : { region: at.picks.length === 1 ? at.picks[0] : null, link: at.b ?? at.a, sea: at.sea, war: at.spot }[at.tab]; return id ? index(id) : null }

  /** 한 단계 위로 올라간다. 맨 위면 편집을 마친다. */
  function back(only = false) {
    note = ''
    if (at.mode) at.mode = null
    else if (['region', 'war'].includes(at.tab) && (at.picks.length || at.many)) { at.picks = []; at.many = false }
    else if (at.tab === 'region' && at.zone) at.zone = null
    else if (at.tab === 'link' && at.a) { if (at.b) at.b = null; else at.a = null }
    else if (at.tab === 'sea' && at.sea) at.sea = null
    else if (at.tab === 'war' && at.spot) at.spot = null
    else if (at.tab === 'war' && at.cap) at.cap = false
    else if (at.tab === 'war' && at.seat !== null) at.seat = null
    else if (at.rules) at.rules = null
    else if (at.tab === 'war' && at.war) at.war = null
    else if (!only) return finish()
    redraw()
  }
  async function finish() { if (touched) leave(await seal()); else { clearTimeout(timer); leave(null) } }

  // ── 지도 그림 ─────────────────────────────────────────

  function picture() {
    const plain = () => sketch.nodes.map(() => ({ troops: null, quiet: true, role: '' })), bridges = sketch.bridges.map(() => ({ up: true, fixing: false }))
    const titles = () => sketch.zones.map(z => { const p = z.regions.map(i => sketch.nodes[i].at), c = [0, 1].map(k => p.reduce((s, q) => s + q[k], 0) / p.length), far = q => Math.hypot(q[0] - c[0], q[1] - c[1]); return { at: p.reduce((a, b) => far(b) < far(a) ? b : a), text: z.name } })
    const nodes = plain(), mark = (id, more) => Object.assign(nodes[index(id)], more), chosen = id => mark(id, { role: 'from', tag: node(id).name })
    if (at.tab === 'region') {
      const { grades } = look()
      if (['grain', 'industry'].includes(at.view) && !at.zone) sketch.land.forEach(i => Object.assign(nodes[i], { tint: grades[sketch.nodes[i][at.view]], troops: sketch.nodes[i][at.view], quiet: false }))
      if (at.zone) for (const r of doc.map.regions) if (r.zone === at.zone) mark(r.id, { color: accent() })
      const base = ruleNow('start.neutralTroops'), plainView = !['grain', 'industry'].includes(at.view)
      for (const id of at.picks) mark(id, { role: 'from', ...at.picks.length < 2 ? { tag: node(id).name } : plainView ? { troops: region(id).garrison ?? base, crowd: true } : { tag: '' } })
      return { nodes, bridges, titles: at.view === 'zone' && !at.zone ? titles() : [], net: at.view === 'net' || at.mode === 'wire' || at.picks.some(id => node(id).station) ? net() : null }
    }
    if (at.tab === 'link') {
      const seams = []
      doc.map.links.forEach(([a, b, type]) => { const i = index(a), j = index(b); if (type === 'pass') seams.push({ a: i, b: j, ink: 'pass' }); else if (!node(a).sea && !node(b).sea && !map.touching(i).includes(j)) seams.push({ a: i, b: j, ink: 'river' }) })
      for (const [i, j] of closed()) seams.push({ a: i, b: j, ink: 'broken' })
      if (at.a) {
        for (const [j] of sketch.near[index(at.a)]) { nodes[j].color = accent(); if (sketch.nodes[j].sea || node(at.a).sea) { if (sketch.nodes[j].sea) { nodes[j].tag = sketch.nodes[j].name; delete nodes[j].color } seams.push({ a: index(at.a), b: j, ink: 'river' }) } }
        chosen(at.a)
        if (at.b) { chosen(at.b); seams.push({ a: index(at.a), b: index(at.b), ink: 'primary' }) }
      }
      return { nodes, bridges, seams }
    }
    if (at.tab === 'sea') {
      sketch.nodes.forEach((n, i) => { if (n.sea) nodes[i].tag = n.name })
      const seams = []
      if (at.sea) {
        mark(at.sea, { role: 'from' })
        for (const [j] of sketch.near[index(at.sea)]) if (sketch.nodes[j].sea) seams.push({ a: index(at.sea), b: j, ink: 'river' }); else nodes[j].color = accent()
      }
      return { nodes, bridges, seams }
    }
    if (at.tab === 'war' && at.war) {
      const scene = ops.territory(sketch, war())
      for (const id of at.picks) { const p = scene.nodes[index(id)]; Object.assign(p, { role: 'from', crowd: true, troops: p.troops ?? (node(id).sea ? null : region(id).garrison ?? ruleNow('start.neutralTroops')) }); if (node(id).sea) p.tag = `${node(id).name}${p.troops ? ` ${p.troops}` : ''}` }
      if (at.spot) { const spot = scene.nodes[index(at.spot)]; spot.role = 'from'; if (!spot.troops) spot.tag = node(at.spot).name }
      return scene
    }
    return { nodes, bridges, titles: titles() }
  }
  /** 처음에 있는 통신소와 회선. 고른 통신소는 색을 달리한다. */
  function net() {
    const count = new Map()
    for (const i of sketch.circuits.flat()) count.set(i, (count.get(i) ?? 0) + 1)
    return {
      posts: sketch.land.filter(i => sketch.nodes[i].station).map(i => ({ i, major: count.get(i) >= 3, cut: false, picked: at.picks.includes(sketch.nodes[i].id) })),
      wires: sketch.circuits.filter(([a, b]) => [a, b].every(x => x >= sketch.nodes.length || sketch.nodes[x].peak)).map(([a, b]) => ({ a: siteAt(sketch, a), b: siteAt(sketch, b), cut: false }))
    }
  }
  /** 맞닿아 있지만 이어지지 않은 곳 */
  const closed = () => map.borders().filter(([a, b]) => !sketch.near[a].has(b))

  // ── 조작부 ────────────────────────────────────────────

  const chip = (icon, label, run, on) => ({ icon, label, run, on })
  const go = more => () => { Object.assign(at, more); note = ''; redraw() }
  const grades = [0, 1, 2, 3, 4, 5].map(n => [n, n])

  /** 지금 보여 줄 제목, 설명, 입력칸 */
  function panel() {
    return { region: regionPanel, link: linkPanel, sea: seaPanel, war: warPanel, map: mapPanel }[at.tab]()
  }

  /** 함께 고르는 동안 지방을 한 번에 넣고 뺄지 */
  const wholeField = () => at.many && doc.map.zones?.length ? [{ id: 'whole', type: 'switch', label: '지방 통째로', value: at.whole, set: on => go({ whole: on })() }] : []
  /** 지금 병력에서 늘리고 줄이는 칩. 한 번 누를 때마다 따로 되돌릴 수 있다. */
  const growField = run => ({ id: 'grow', type: 'chips', items: [['−10%', { rate: -0.1 }], ['−1', { add: -1 }], ['+1', { add: 1 }], ['+10%', { rate: 0.1 }]].map(([label, step]) => ({ label, run: () => run(step) })) })

  function regionPanel() {
    const { map: m } = doc
    if (at.mode === 'zone') return { title: zoneOf(at.zone).name, text: '넣을 지역을 누르거나 훑으세요', fields: [] }
    if (at.mode === 'wire') return { title: `${node(at.picks[0]).name} 회선`, text: '이을 통신소를 누르세요. 이어진 곳을 누르면 끊습니다', fields: [] }
    if (at.mode === 'move') return { title: node(at.picks[0]).name, text: '이름과 병력을 쓸 자리를 누르세요', fields: [] }
    if (at.picks.length || at.many) {
      const ids = at.picks, list = ids.map(region), one = list.length === 1, all = pick => list.every(r => pick(r) === pick(list[0])) ? pick(list[0]) : undefined
      if (!list.length) return { title: '함께 고르기', text: '고칠 지역을 누르거나 훑으세요', fields: wholeField() }
      const zone = all(r => r.zone ?? ''), inherit = list.every(r => zoneOf(r.zone)), key = ids.join(), first = node(ids[0])
      const grade = (id, label) => ({ id, type: 'group', label, items: inherit ? [['', '지방'], ...grades] : grades, value: all(r => r[id] ?? ''), set: v => change(x => ops.setGrade(x, ids, id, v === '' ? null : v)) })
      return {
        title: one ? first.name : `${list.length}곳`,
        text: one ? [zoneOf(list[0].zone)?.name, `곡창 ${first.grain}`, `산업 ${first.industry}`].filter(Boolean).join(', ') : `합치면 ${josa(first.name, '이라는', '라는')} 한 지역이 됩니다`,
        fields: [
          ...wholeField(),
          ...one ? [{ id: 'name', type: 'text', label: '이름', value: list[0].name, set: v => change(x => { x.regions.find(r => r.id === ids[0]).name = v }, `name ${key}`) }] : [],
          { id: 'zone', type: 'select', label: '지방', value: zone ?? '*', items: [...zone === undefined ? [['*', '여러 지방']] : [], ['', '없음'], ...(m.zones ?? []).map(z => [z.id, z.name])], set: v => v !== '*' && change(x => ops.setZone(x, ids, v || null)) },
          grade('grain', '곡창'), grade('industry', '산업'),
          { id: 'garrison', type: 'number', label: '중립 병력', value: all(r => r.garrison), hint: all(r => r.garrison ?? '') === undefined ? '여러 값' : `기본 ${ruleNow('start.neutralTroops')}`, set: v => change(x => ops.setGarrison(x, ids, v), `garrison ${key}`) },
          ...one ? [] : [growField(step => change(x => ops.growGarrison(x, ids, step, ruleNow('start.neutralTroops'))))],
          { id: 'highland', type: 'switch', label: '고지', sub: '통신이나 화력 기술이 있어야 점령합니다', value: list.every(r => r.highland), set: on => change(x => { for (const r of x.regions) if (ids.includes(r.id)) { if (on) r.highland = true; else delete r.highland } }) },
          { id: 'station', type: 'switch', label: '통신소', sub: '둘레의 지역이 수도와 통신하게 합니다', value: list.every(r => r.station), set: on => change(x => ops.setStation(x, ids, on)) },
          ...one && list[0].station ? [{ id: 'peak', type: 'text', label: '산 이름', blank: true, hint: first.name, value: list[0].peak.name, set: v => change(x => { const { peak } = x.regions.find(r => r.id === ids[0]); if (v) peak.name = v; else delete peak.name }, `peak ${key}`) }] : [],
          { id: 'hub', type: 'chips', label: '연구 거점', items: Object.entries(rules.tech).map(([id, t]) => { const on = list.every(r => r.hub?.includes(id)); return { label: t.name, on, run: () => change(x => ops.setHub(x, ids, id, !on)) } }) },
          { id: 'acts', type: 'chips', items: [chip('select', '함께 고르기', go({ many: !at.many, whole: false, picks: at.many ? ids.slice(0, 1) : ids }), at.many), ...one ? [chip('move', '표시 위치 옮기기', go({ mode: 'move' })), ...list[0].station ? [chip('link', '회선 잇기', go({ mode: 'wire' }))] : []] : [chip('merge', '합치기', () => { at.many = false; at.picks = [ids[0]]; change(x => ops.mergeRegions(x, doc.shape, ids, ids[0])) })],
            ...m.regions.length - ids.length > 1 ? [chip('delete', '맵에서 빼기', () => { at.many = false; at.picks = []; change(x => ops.removeRegions(x, doc.shape, ids)) })] : []] }
        ]
      }
    }
    if (at.zone) {
      const z = zoneOf(at.zone), count = m.regions.filter(r => r.zone === z.id).length, set = (key, tag) => v => change(x => { x.zones.find(q => q.id === z.id)[key] = v }, tag)
      return { title: z.name, text: `지역 ${count}곳`, fields: [
        { id: 'name', type: 'text', label: '이름', value: z.name, set: set('name', `zone ${z.id}`) },
        { id: 'grain', type: 'group', label: '곡창', items: grades, value: z.grain, set: set('grain') }, { id: 'industry', type: 'group', label: '산업', items: grades, value: z.industry, set: set('industry') },
        { id: 'acts', type: 'chips', items: [chip('brush', '지역 넣기', go({ mode: 'zone' })), chip('delete', '지방 지우기', () => { const id = z.id; at.zone = null; change(x => ops.removeZone(x, id)) })] }
      ] }
    }
    return { title: '지역', text: '지도에서 고칠 지역을 고르세요', fields: [
      { id: 'view', type: 'group', label: '지도에 보일 것', bare: true, items: [['zone', '지방'], ['grain', '곡창'], ['industry', '산업'], ...hasRelay(sketch) ? [['net', '통신']] : []], value: at.view, set: v => go({ view: v })() },
      { id: 'acts', type: 'chips', items: [chip('select', '함께 고르기', go({ many: true, whole: false })), chip('add', '지방 추가', () => { let id; change(x => { id = ops.addZone(x, '새 지방') }); Object.assign(at, { zone: id }); redraw() })] },
      ...at.view === 'net' ? [] : [{ id: 'zones', type: 'rows', pick: z => { at.zone = z.id; redraw(); map.frame(doc.map.regions.flatMap(r => r.zone === z.id ? [index(r.id)] : [])) }, items: (m.zones ?? []).map(z => ({ id: z.id, name: z.name, end: at.view === 'zone' ? `${m.regions.filter(r => r.zone === z.id).length}곳` : `${z[at.view] ?? 0}등급` })) }]
    ] }
  }

  const wayText = (a, b) => { const kind = ops.linkOf(doc.map, a, b), bridge = ops.bridgeOf(doc.map, a, b); return kind === null ? '막힘' : node(a).sea || node(b).sea ? '이어짐' : bridge ? bridge.name : WAYS[kind] }
  function linkPanel() {
    const m = doc.map, ink = look()
    if (!at.a) {
      const count = kind => m.links.filter(l => l[2] === kind).length, apart = m.links.filter(([a, b]) => !node(a).sea && !node(b).sea && !map.touching(index(a)).includes(index(b))).length, shut = closed().length
      return { title: '연결', text: '지역을 고르면 이웃과 이어진 길을 바꿀 수 있습니다', fields: [{ id: 'key', type: 'legend', items: [['강', count('river'), ink.river], ['고개', count('pass'), ink.pass], ['맞닿았지만 막힌 곳', shut, ink.broken], ['떨어져 있지만 이어진 곳', apart, ink.river, true]] }] }
    }
    if (at.b) {
      const { a, b } = at, kind = ops.linkOf(m, a, b), bridge = ops.bridgeOf(m, a, b), sea = node(a).sea || node(b).sea
      const down = s => !!s.bridgesDown?.some(e => e.includes(a) && e.includes(b)), cut = ({ id }, on) => change(x => ops.setDown(pickScenario(x, id), a, b, on)), [s, ...more] = wars()
      return { title: `${josa(node(a).name, '과', '와')} ${node(b).name}`, text: map.touching(index(a)).includes(index(b)) || sea ? '' : '두 지역은 맞닿아 있지 않습니다', fields: [
        sea ? { id: 'way', type: 'switch', label: '잇기', sub: '바다를 거쳐 오갈 수 있습니다', value: kind !== null, set: on => change(x => ops.setLink(x, a, b, on ? 'land' : null)) }
          : { id: 'kind', type: 'group', label: '길', bare: true, items: [['', '막힘'], ...Object.entries(WAYS)], value: kind ?? '', set: v => change(x => ops.setLink(x, a, b, v || null)) },
        ...kind === 'river' ? [{ id: 'bridge', type: 'switch', label: '다리', sub: '없으면 보병만 건널 수 있습니다', value: !!bridge, set: on => change(x => ops.setBridge(x, a, b, on ? `${node(b).name} 다리` : null)) }] : [],
        ...bridge ? [{ id: 'name', type: 'text', label: '이름', value: bridge.name, set: v => change(x => ops.setBridge(x, a, b, v), `bridge ${a} ${b}`) }] : [],
        ...!bridge || !s ? [] : more.length ? [{ id: 'downs', type: 'chips', label: '끊긴 채로 시작할 시나리오', items: wars().map(w => ({ label: w.name, on: down(w), run: () => cut(w, !down(w)) })) }]
          : [{ id: 'down', type: 'switch', label: '끊긴 채로 시작', sub: `${s.name} 시나리오에서만 적용됩니다`, value: down(s), set: on => cut(s, on) }]
      ] }
    }
    const me = index(at.a), list = [...new Set([...map.touching(me), ...sketch.near[me].keys()])].sort((x, y) => sketch.nodes[x].sea - sketch.nodes[y].sea || sketch.nodes[x].name.localeCompare(sketch.nodes[y].name, 'ko'))
    return { title: node(at.a).name, text: '이을 곳을 지도나 목록에서 고르세요', fields: [{ id: 'near', type: 'rows', pick: x => go({ b: x.id })(), items: list.map(i => ({ id: sketch.nodes[i].id, name: sketch.nodes[i].name, end: wayText(at.a, sketch.nodes[i].id) })) }] }
  }

  function seaPanel() {
    const m = doc.map
    if (at.mode === 'newsea') return { title: '바다 추가', text: '바다의 이름을 쓸 자리를 누르세요', fields: [] }
    if (!at.sea) return { title: '바다', text: m.seas?.length ? '제해권을 다툴 바다입니다' : '바다를 넣으면 해안끼리 상륙할 수 있습니다', fields: [
      { id: 'seas', type: 'rows', pick: s => { go({ sea: s.id })(); map.reveal(index(s.id)) }, items: (m.seas ?? []).map(s => ({ id: s.id, name: s.name, sub: `이어진 곳 ${sketch.near[index(s.id)].size}`, end: (DEPTH.find(([v]) => v === [...s.allow].sort().reverse().join()) ?? DEPTH[0])[1] })) },
      { id: 'acts', type: 'chips', items: [chip('add', '바다 추가', go({ mode: 'newsea' }))] }
    ] }
    const s = m.seas.find(x => x.id === at.sea), find = x => x.seas.find(q => q.id === s.id)
    if (at.mode === 'coast') return { title: s.name, text: '이을 해안과 바다를 누르거나 훑으세요. 이어진 곳에서 시작하면 끊습니다', fields: [] }
    if (at.mode === 'move') return { title: s.name, text: '옮길 자리를 누르세요', fields: [] }
    return { title: s.name, text: `이어진 곳 ${sketch.near[index(s.id)].size}`, fields: [
      { id: 'name', type: 'text', label: '이름', value: s.name, set: v => change(x => { find(x).name = v }, `sea ${s.id}`) },
      { id: 'allow', type: 'group', label: '운용', items: DEPTH, value: [...s.allow].sort().reverse().join(), set: v => change(x => { find(x).allow = v ? v.split(',') : [] }) },
      { id: 'acts', type: 'chips', items: [chip('link', '해안 잇기', go({ mode: 'coast' })), chip('move', '위치 옮기기', go({ mode: 'move' })), chip('delete', '지우기', () => { const id = s.id; at.sea = null; change(x => ops.removeSea(x, id)) })] }
    ] }
  }

  /** 시나리오를 새로 만들고 바로 연다. */
  const enter = make => () => { let id; change(x => { id = make(x) }); Object.assign(at, { war: id, seat: null, spot: null }); redraw() }
  const seatInk = k => look().seats[war().factions[k].color ?? COLORS[k]].strong
  function warPanel() {
    const m = doc.map, s = war()
    if (!at.war) return { title: '시나리오', text: `처음부터 영토를 나눠 갖고 시작하는 상황입니다${s ? '' : '. 없으면 한 곳을 골라 시작합니다'}`, fields: [
      ...s ? [{ id: 'wars', type: 'rows', pick: x => go({ war: x.id })(), items: wars().map((x, k) => ({ id: x.id, name: x.name, sub: x.factions.map(f => f.name).join(', '), end: k || wars().length < 2 ? 'next' : '권장' })) }] : [],
      { id: 'acts', type: 'chips', items: [chip('add', '시나리오 만들기', enter(ops.addScenario))] }
    ] }
    if (at.mode === 'give') {
      const f = s.factions[at.seat]
      return { title: f.name, text: at.erase ? '중립으로 돌릴 지역을 누르거나 훑으세요' : '차지할 지역을 누르거나 훑으세요', fields: [
        { id: 'erase', type: 'group', label: '붓', bare: true, items: [['', '넣기'], ['1', '빼기']], value: at.erase ? '1' : '', set: v => go({ erase: !!v })() },
        ...at.erase ? [] : [{ id: 'troops', type: 'number', label: '병력', min: 1, value: at.troops, set: v => { at.troops = v } }],
        ...m.zones?.length ? [{ id: 'whole', type: 'switch', label: '지방 통째로', value: at.whole, set: on => go({ whole: on })() }] : []
      ] }
    }
    if (at.many || at.picks.length) return at.picks.length === 1 ? spotPanel(s, at.picks[0]) : picksPanel(s)
    if (at.spot) return spotPanel(s, at.spot)
    if (at.seat !== null) return seatPanel(s)
    if (at.rules) return rulesPanel(war, `${s.name} 시나리오에만 적용됩니다. 비워 두면 맵의 값을 씁니다`, ruleNow)
    const first = s.rules?.recruit?.firstRound ?? ruleNow('recruit.firstRound')
    return { title: s.name, text: '세력을 고르면 영토와 기술을 정할 수 있습니다', fields: [
      { id: 'name', type: 'text', label: '이름', value: s.name, set: v => change(x => { war(x).name = v }, `war ${s.id}`) },
      { id: 'pick', type: 'chips', items: [together()] },
      { id: 'seats', type: 'rows', pick: (_, k) => go({ seat: k })(), items: s.factions.map((f, k) => { const own = Object.entries(f.holds).filter(([id]) => !node(id).sea); return { name: f.name, sub: `지역 ${own.length}곳, 병력 ${own.reduce((n, [, t]) => n + t, 0)}명`, dot: seatInk(k), end: 'next' } }) },
      { id: 'first', type: 'switch', label: '1라운드 충원', sub: '끄면 처음 놓인 병력으로 바로 움직입니다', value: first > 0, set: on => change(x => ops.setRule(war(x), 'recruit.firstRound', on ? 1 : 0, ruleNow('recruit.firstRound'))) },
      moreRules(),
      { id: 'acts', type: 'chips', items: [...s.factions.length < COLORS.length ? [chip('add', '세력 추가', () => change(x => ops.addFaction(war(x))))] : [], chip('copy', '복사', enter(x => ops.copyScenario(x, s.id))), ...s === wars()[0] ? [] : [chip('first', '권장으로 정하기', () => change(x => ops.promoteScenario(x, s.id)))], chip('delete', '시나리오 지우기', () => change(x => ops.removeScenario(x, s.id)))] }
    ] }
  }
  function seatPanel(s) {
    const k = at.seat, f = s.factions[k], me = x => war(x).factions[k], own = Object.keys(f.holds).filter(id => !node(id).sea)
    const now = rulesNow(s), all = Object.entries(now.tech), tech = startTech(f)
    if (at.cap) return capPanel(f, now, me)
    const capital = f.capital && node(f.capital).name
    return { title: f.name, text: own.length ? `지역 ${own.length}곳${capital ? `, 수도 ${capital}` : ''}` : '영토를 칠하면 처음 칠한 곳이 수도가 됩니다', fields: [
      { id: 'acts', type: 'chips', items: [chip('brush', '영토 칠하기', go({ mode: 'give', erase: false })), ...own.length ? [chip('capital', '영토 모두 고르기', () => { go({ many: true, whole: false, picks: own })(); map.frame(own.map(index)) })] : [], together(), ...s.factions.length > 2 ? [chip('delete', '세력 지우기', () => { at.seat = null; change(x => war(x).factions.splice(k, 1)) })] : []] },
      { id: 'name', type: 'text', label: '이름', value: f.name, set: v => change(x => { me(x).name = v }, `seat ${s.id} ${k}`) },
      { id: 'color', type: 'group', label: '색', bare: true, colors: true, items: COLORS.map(c => [c, `<span class="sr">${colorName[c]}</span>`, `--seat: ${look().seats[c].strong}`]), value: f.color ?? COLORS[k], set: c => change(x => ops.setColor(war(x), k, c)) },
      { id: 'tech', type: 'title', label: '시작 기술' },
      ...all.map(([id, t]) => techField(id, t, tech[id] ?? 0, me, now)),
      { id: 'points', type: 'number', label: '연구 점수', value: f.points ?? null, hint: '0', set: v => change(x => { if (v) me(x).points = v; else delete me(x).points }, `points ${s.id} ${k}`) },
      { id: 'fuel', type: 'number', label: '한 턴에 띄울 편대', value: f.fuel ?? null, hint: '제한 없음', set: v => change(x => ops.setFuel(me(x), v), `fuel ${s.id} ${k}`) },
      { id: 'cap', type: 'rows', pick: () => go({ cap: true })(), items: [{ name: '연구 한계', sub: [f.ban?.length && `금지 ${f.ban.length}`, f.limit && `한계 ${Object.keys(f.limit).length}`].filter(Boolean).join(', ') || '모두 끝까지 연구합니다', end: 'next' }] }
    ] }
  }
  /** 맵과 시나리오가 덮어쓴 규칙. 틀린 규칙은 '고칠 곳'에서 따로 알리므로 여기서는 기본 규칙을 쓴다. */
  function rulesNow(s) { try { return mergeRules(mergeRules(rules, doc.map.rules), s.rules) } catch { return rules } }
  /** 시작 기술 한 줄. 맵이 금지한 기술은 고르지 못한다. 이미 가지고 있으면 뺄 수는 있다. */
  function techField(id, t, now, me, rules) {
    const ban = doc.map.ban ?? [], shut = banned(id, rules.tech, { bans: ban, map: ban })
    const levels = t.levels.map((_, n) => [n + 1, n + 1]).filter(([n]) => !shut || !now || n === now)
    return { id: `tech-${id}`, type: 'group', label: t.name, sub: shut ?? (id === 'airdef' ? holds(id, t, now, rules.air.kinds) : ''), off: !!shut && !now, items: [[0, '없음'], ...levels], value: now, set: n => change(x => ops.setTech(me(x), id, n, rules)) }
  }
  /** 세력마다 기술을 어디까지 연구할 수 있는지. 0이면 금지고, 마지막 단계면 제한이 없다. */
  function capPanel(f, rules, me) {
    const ban = doc.map.ban ?? []
    return { title: `${f.name}의 연구 한계`, text: '마지막 단계를 고르면 끝까지 연구합니다', fields: [
      ...Object.entries(rules.tech).map(([id, t]) => {
        const shut = banned(id, rules.tech, { bans: ban, map: ban }), top = t.levels.length
        return { id: `tech-${id}`, type: 'group', label: t.name, sub: shut ?? '', off: !!shut, items: [[0, '금지'], ...t.levels.map((_, n) => [n + 1, n + 1])], value: shut || f.ban?.includes(id) ? 0 : f.limit?.[id] ?? top, set: n => change(x => {
          ops.setBan(x, me(x), id, !n, rules)
          if (n) ops.setLimit(me(x), id, n, rules)
        }) }
      }),
      ...ban.includes('navy') ? [] : [{ id: 'navy', type: 'switch', label: '해군', sub: '끄면 바다로 나가지 못합니다', value: !f.ban?.includes('navy'), set: on => change(x => ops.setBan(x, me(x), 'navy', !on, rules)) }]
    ] }
  }
  /** 시나리오에서 여러 곳을 함께 고르기 시작하거나 그만둔다. 그만두면 처음 고른 곳만 남긴다. */
  const together = () => chip('select', '함께 고르기', () => { note = ''; if (at.many) single(); else Object.assign(at, { many: true, whole: false, picks: at.spot ? [at.spot] : at.picks, spot: null }); redraw() }, at.many)
  /** 시나리오에서 함께 고른 여러 곳 */
  function picksPanel(s) {
    const ids = at.picks
    if (!ids.length) return { title: '함께 고르기', text: '고칠 지역을 누르거나 훑으세요', fields: wholeField() }
    const { seats, neutral, troops } = ops.tally(s, ids), key = ids.join(), have = ids.flatMap(id => s.factions.flatMap(f => Object.hasOwn(f.holds, id) ? [f.holds[id]] : [])), same = have.every(n => n === have[0])
    const owner = seats.length + !!neutral > 1 ? '*' : neutral ? '' : String(seats[0].k)
    return { title: `${ids.length}곳`, text: [...seats.map(x => `${s.factions[x.k].name} ${x.count}곳`), ...neutral ? [`중립 ${neutral}곳`] : [], ...have.length ? [`병력 ${troops}명`] : []].join(', '), fields: [
      ...have.length ? [
        { id: 'troops', type: 'number', label: '병력', min: 1, value: same ? have[0] : null, hint: same ? undefined : '여러 값', set: v => v !== null && change(x => ops.setTroops(war(x), ids, v), `troops ${s.id} ${key}`) },
        growField(step => change(x => ops.growTroops(war(x), ids, step))),
        ...neutral ? [{ id: 'still', type: 'say', text: `중립 ${neutral}곳은 바뀌지 않습니다` }] : []
      ] : [],
      { id: 'owner', type: 'select', label: '세력', value: owner, items: [...owner === '*' ? [['*', '여러 세력']] : [], ['', '중립'], ...s.factions.map((f, i) => [String(i), f.name])], set: v => v !== '*' && change(x => ops.assign(x, war(x), v === '' ? null : +v, ids, at.troops)) },
      ...wholeField(),
      { id: 'pick', type: 'chips', items: [together()] }
    ] }
  }
  function spotPanel(s, id) {
    const k = s.factions.findIndex(f => Object.hasOwn(f.holds, id)), f = s.factions[k], owner = [['', '중립'], ...s.factions.map((x, i) => [String(i), x.name])]
    return { title: node(id).name, text: f ? f.capital === id ? `${f.name}의 수도` : f.standby === id ? `${f.name}의 임시 수도` : '' : node(id).sea ? '아무도 차지하지 않은 바다입니다' : '중립 지역입니다', fields: [
      ...wholeField(),
      { id: 'owner', type: owner.length > 4 ? 'select' : 'group', label: '세력', items: owner.map(([v, n]) => owner.length > 4 ? [v, n] : [v, esc(n)]), value: k < 0 ? '' : String(k), set: v => change(x => v === '' ? ops.release(war(x).factions[k], id) : ops.give(x, war(x), +v, [id], f?.holds[id] ?? at.troops)) },
      ...f ? [{ id: 'troops', type: 'number', label: '병력', min: 1, value: f.holds[id], set: v => change(x => { war(x).factions[k].holds[id] = v }, `troops ${s.id} ${id}`) }] : [],
      ...f && (!node(id).sea || node(id).allow.includes('carrier')) ? [{ id: 'acts', type: 'chips', items: [
        ...f.capital === id || node(id).sea ? [] : [chip('capital', '수도로 정하기', () => change(x => ops.setCapital(war(x).factions[k], id)))],
        ...f.capital === id || node(id).sea ? [] : [chip('standby', '임시 수도', () => change(x => { const g = war(x).factions[k]; if (g.standby === id) delete g.standby; else g.standby = id }), f.standby === id)],
        ...node(id).sea ? [] : [chip('armor', '군단', () => change(x => ops.setCorps(war(x).factions[k], id, !f.corps?.includes(id))), !!f.corps?.includes(id))],
        chip('wing', '비행단', () => { const on = !f.wings?.includes(id), error = on && ops.wingError(doc.map, f, id, rulesNow(s)); error ? tell(error, true) : change(x => ops.setWing(war(x).factions[k], id, on)) }, !!f.wings?.includes(id))
      ] }] : [],
      { id: 'pick', type: 'chips', items: [together()] }
    ] }
  }

  const moreRules = () => ({ id: 'more', type: 'rows', pick: () => go({ rules: true })(), items: [{ name: '규칙', sub: '충원, 폭격, 승리 조건', end: 'next' }] })
  /** 덮어쓸 규칙. owner는 맵이나 시나리오를, base는 비워 두었을 때의 값을 돌려준다. */
  function rulesPanel(owner, text, base) {
    return { title: '규칙', text, fields: RULES.map(([path, label, { percent, ...limits }]) => {
      const own = path.split('.').reduce((o, k) => o?.[k], owner(doc.map).rules), shown = v => percent ? Math.round(v * 100) : v
      return { id: path, type: 'number', label, ...limits, value: own === undefined ? null : shown(own), hint: `기본 ${shown(base(path))}`, set: v => change(x => ops.setRule(owner(x), path, v === null ? null : percent ? v / 100 : v, base(path)), `rule ${at.tab === 'war' ? at.war : ''} ${path}`) }
    }) }
  }

  function mapPanel() {
    const m = doc.map, list = faults()
    if (at.rules) return rulesPanel(x => x, wars().some(s => s.rules) ? '비워 두면 기본값을 씁니다. 시나리오에서 따로 정한 값이 있으면 그 값이 먼저입니다' : '비워 두면 기본값을 씁니다', rule)
    const count = (n, name) => n ? [`${name} ${n}`] : []
    return { title: m.name, text: [...count(m.regions.length, '지역'), ...count(m.seas?.length, '바다'), ...count(m.links.length, '연결'), ...count(m.bridges?.length, '다리')].join(', '), fields: [
      ...list.length ? [{ id: 'wrong', type: 'rows', label: '고칠 곳', pick: visit, items: list.map(x => ({ ...x, name: x.text, ...x.ids || x.scenario ? { end: 'next' } : {} })) }] : [],
      { id: 'name', type: 'text', label: '이름', value: m.name, set: v => change(x => { x.name = v }, 'map name') },
      ...doc.shape ? [{ id: 'source', type: 'long', label: '출처', value: doc.shape.source, set: v => { last === 'source' || past.push(doc); last = 'source'; later = []; doc = { ...doc, shape: { ...doc.shape, source: v } }; touched = true; clearTimeout(timer); timer = setTimeout(save, 500); redraw() } }] : [],
      { id: 'ban', type: 'chips', label: '이 맵에서 쓸 수 없는 것', items: [...Object.entries(rules.tech).map(([id, t]) => [id, t.name]), ['navy', '해군']].map(([id, name]) => ({ label: name, on: !!m.ban?.includes(id), run: () => change(x => ops.setBan(x, x, id, !m.ban?.includes(id), rules)) })) },
      ...m.geo?.km ? [{ id: 'km', type: 'number', label: '지도 좌표 1의 거리(km)', min: 0.01, step: 'any', value: m.geo.km, set: v => v > 0 && change(x => { x.geo.km = v }, 'geo km') }] : [],
      moreRules()
    ] }
  }
  /** 고칠 곳으로 데려간다. */
  function visit({ ids, scenario, seat = null }) {
    if (scenario !== undefined) return go({ tab: 'war', war: scenario, seat, spot: null, picks: [], many: false, mode: null, rules: null, cap: false })()
    if (!ids) return
    go({ tab: 'link', a: ids[0], b: null, mode: null })()
    // 외딴 바다만 비추면 어디인지 알 수 없으므로 전체를 보여 준다.
    ids.some(id => node(id).sea) ? map.fit({ smooth: true }) : map.frame(ids.map(index))
  }

  function draw() {
    const { title, text, fields } = panel(), wrongs = faults().length
    // 다른 것을 고르면 처음부터 보여 준다. 여러 곳을 고르는 동안에는 보던 자리를 지킨다.
    const now = [at.tab, at.zone, at.picks.length === 1 ? at.picks[0] : at.many, at.a, at.b, at.sea, at.war, at.seat, at.spot, at.mode, at.rules, at.cap].join()
    if (now !== seen) { seen = now; $('content').scrollTop = 0 }
    group('tabs', TABS, at.tab)
    $('undo').disabled = !past.length
    $('redo').disabled = !later.length
    head(title, note || text, !!note && bad)
    form(fields)
    if (at.mode) return main({ label: '마치기', look: 'tonal', run: go({ mode: null }) })
    if (at.many) return main({ label: '고르기 마치기', look: 'tonal', run: go({ many: false, picks: [] }) })
    aside({ label: '내보내기', run: async () => { const error = await exportMap(await seal()); tell(error ?? '맵과 경계를 파일 하나로 내보냈습니다', !!error) } })
    if (wrongs) main({ label: `고칠 곳 ${wrongs}개`, look: 'tonal', run: go({ tab: 'map', rules: null }) })
    else main({ label: '시험 플레이', run: async () => { const next = touched ? await seal() : doc; play(next, war(next.map)) } })
  }

  $('tabs').addEventListener('change', e => { e.stopPropagation(); Object.assign(at, { tab: e.target.value, mode: null, many: false, picks: [], spot: null, rules: null, cap: false }); if (at.tab === 'war' && wars().length === 1) at.war = wars()[0].id; note = ''; redraw() })
  $('undo').addEventListener('click', undo)
  $('redo').addEventListener('click', redo)
  document.addEventListener('visibilitychange', () => { if (document.hidden) save() })

  /** 되돌리기 글쇠. 글을 적는 중에는 입력칸의 되돌리기를 그대로 둔다. */
  function key(e) {
    if (e.key === 'Escape') return back(true)
    if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z' && e.key.toLowerCase() !== 'y' || e.target.matches?.('input[type=text], input[type=number], textarea')) return
    e.preventDefault()
    e.shiftKey || e.key.toLowerCase() === 'y' ? redo() : undo()
  }
  return { open, draw, picture, tap, trace, canTrace, focus, back, key, get doc() { return doc }, get at() { return at } }
}
