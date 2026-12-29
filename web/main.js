// 단독 모드 화면. 이 브라우저 안의 Host에게 명령을 보내고, 받은 상태만 그린다.
import { Host } from '../src/host/host.js'
import { NEUTRAL, canBase, commandMap, createContext, createGame, income, marchPlan, movable, researchError } from '../src/core/game.js'
import { COLORS } from '../src/core/map.js'
import { checkShape } from './geometry.js'
import { icon } from './icons.js'
import { createMap } from './map.js'
import { morpher, seatName, seatShape, shapes, stretch } from './morph.js'
import { routes, whyNot } from './routes.js'

const $ = id => document.getElementById(id)
const file = async path => { const r = await fetch(new URL(`../${path}`, import.meta.url)); return r.ok ? r.json() : null }
const store = { get(key) { try { return JSON.parse(localStorage.getItem(key)) } catch { return null } }, set(key, value) { try { value === null ? localStorage.removeItem(key) : localStorage.setItem(key, JSON.stringify(value)) } catch { /* 저장이 막힌 브라우저에서도 게임은 된다 */ } } }
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)
/** 받침에 맞는 조사. josa('서울', '을', '를') → '서울을' */
const josa = (word, closed, open) => { const c = word.replace(/[^가-힣]/g, '').charCodeAt(word.replace(/[^가-힣]/g, '').length - 1); return word + ((c - 0xac00) % 28 ? closed : open) }
const num = x => String(Math.round(x * 10) / 10)

const mapName = (new URLSearchParams(location.search).get('map') ?? 'korea-draft').replace(/[^\w-]/g, '')
const [mapFile, rules, shapeFile] = await Promise.all([file(`maps/${mapName}.json`), file('rules/draft.json'), file(`maps/${mapName}.shape.json`)])
const shapeErrors = shapeFile ? checkShape(shapeFile, mapFile) : []
if (shapeErrors.length) console.warn('경계 파일을 쓰지 않는다:', shapeErrors)

const settings = { scenario: true, tech: true, air: true, side: 1, rivals: 4, level: 'normal', ...store.get('hop-settings') }
let ctx, view, me = 0, host = null, seq = 0, timer = 0
/** 화면에서만 쓰는 상태: 고른 곳, 진격 경로, 병력, 고른 행동 */
const ui = { sel: null, path: null, troops: 1, action: null, moving: false, panel: false, note: '', news: '', lost: [], hurry: false, home: null }
const clear = () => Object.assign(ui, { sel: null, path: null, action: null, moving: false, note: '' })

const map = createMap($('map'), { onTap: tap, onTrace: trace, canTrace: i => myTurn() && view.phase === 'ops' && !ui.panel && held()[me].has(i) && movable(ctx, view, i) > 0 })
const face = morpher($('face').querySelector('path'))

const node = i => ctx.map.nodes[i]
const color = seat => ctx.scenario?.factions[seat].color ?? COLORS[seat % COLORS.length]
const title = seat => ctx.scenario ? view.seats[seat].name : seat === me ? '나' : seatName[color(seat)]
const myTurn = () => !!host && view.turn === me && view.phase !== 'over'
let heldFor = null, heldMap = null
const held = () => { if (heldFor !== view) { heldFor = view; heldMap = commandMap(ctx, view) } return heldMap }
const landCount = seat => [...held()[seat]].filter(i => !node(i).sea).length
const goal = () => Math.ceil(ctx.map.land.length * ctx.rules.victory.share)

// ── 진행 ────────────────────────────────────────────────

const options = () => ({ tech: settings.tech, air: settings.air, scenario: settings.scenario && !!mapFile.scenarios?.length })

function preview() {
  host = null
  ctx = createContext({ map: mapFile, rules, options: options() })
  me = ctx.scenario ? Math.min(settings.side, ctx.scenario.factions.length - 1) : 0
  view = createGame(ctx, ctx.scenario ? {} : { seats: settings.rivals + 1 })
}

function start(saved) {
  if (saved) me = saved.me
  const count = view.seats.length
  host = new Host({ map: mapFile, rules, options: options(), seed: Date.now() >>> 0, saved: saved?.game, seats: Array.from({ length: count }, (_, i) => i === me ? 'human' : settings.level) })
  ctx = host.ctx
  clear()
  Object.assign(ui, { panel: false, news: '', lost: [], hurry: false, home: null })
  host.join(me, receive)
  prepare()
  document.body.dataset.screen = 'game'
  render()
  requestAnimationFrame(() => { inset(); map.fit({ smooth: true, readable: true, focus: view.seats[me].capital ?? undefined }) })
  loop()
}

function loop() {
  clearTimeout(timer)
  if (!host || view.phase === 'over' || myTurn()) {
    ui.hurry = false
    if (host) store.set('hop-save', view.phase === 'over' ? null : { me, game: host.save() })
    return render()
  }
  const until = performance.now() + 24
  let wait = 0
  do { ui.wait = 60; if (!host.tick()) break; wait = ui.wait } while (ui.hurry && performance.now() < until && !myTurn())
  render()
  timer = setTimeout(loop, ui.hurry ? 0 : wait)
}

function receive(msg) {
  seq = msg.seq
  if (msg.t === 'reject') { ui.note = msg.reason; return render() }
  view = msg.view
  for (const e of msg.events ?? []) happen(e)
}

function send(cmd) {
  const before = seq
  host.receive(me, { t: 'cmd', seq, cmd })
  if (seq === before) return
  if (cmd.type === 'deploy') ui.home = cmd.region
  if (cmd.type === 'research') ui.action = null
  else { const keep = cmd.type === 'deploy' || cmd.type === 'air' ? ui.sel : null; clear(); ui.sel = keep; prepare() }
  loop()
}

/** 사건을 한 줄 소식과 지도 효과로 바꾼다. */
function happen(e) {
  const who = e.seat === undefined ? '' : title(e.seat), place = i => node(i).name
  const tell = (text, wait = 700) => { ui.news = text; ui.wait = Math.max(ui.wait ?? 0, wait) }
  if (e.type === 'turn' && e.seat === me) {
    ui.note = ui.lost.length ? `그동안 ${ui.lost.map(place).join(', ')}${josa(place(ui.lost.at(-1)), '을', '를').slice(place(ui.lost.at(-1)).length)} 잃었다` : ''
    ui.lost = []
    prepare()
  } else if (e.type === 'battle') {
    if (!ui.hurry) map.bump(e.to)
    tell(e.win ? `${who}, ${place(e.to)} 점령` : `${who}, ${place(e.to)} 공격 실패`)
    if (e.def === me && e.win && !ui.lost.includes(e.to)) ui.lost.push(e.to)
    if (e.seat === me && e.win) ui.lost = ui.lost.filter(i => i !== e.to)
  } else if (e.type === 'capital-lost') tell(`${who}의 수도가 함락됐다. 남은 병력은 제자리만 지킨다`, 1500)
  else if (e.type === 'relocated') tell(`${who}, 임시 수도 ${josa(place(e.region), '으로', '로')} 옮겼다`, 1200)
  else if (e.type === 'capital') tell(`${who}, 새 수도 ${place(e.region)}`, 900)
  else if (e.type === 'eliminated') tell(`${who} 탈락`, 1200)
  else if (e.type === 'bridge') tell(`${josa(ctx.map.bridges[e.bridge].name, '이', '가')} ${e.up ? '다시 이어졌다' : '끊겼다'}`, 900)
  else if (e.type === 'research') tell(`${who}, ${ctx.rules.tech[e.tech].name} 연구`, 500)
  else if (e.type === 'pick') tell(`${who}, ${place(e.region)}에서 시작`, 450)
}

// ── 고르기 ──────────────────────────────────────────────

/** 단계가 바뀌면 자연스러운 첫 선택과 병력을 채운다. */
function prepare() {
  ui.path = ui.action = null
  ui.moving = false
  if (!myTurn()) return
  if (view.phase === 'deploy') {
    if (ui.sel === null || !held()[me].has(ui.sel)) ui.sel = held()[me].has(ui.home) ? ui.home : view.seats[me].capital
    ui.troops = view.seats[me].pool
  } else if (ui.sel !== null) ui.troops = movable(ctx, view, ui.sel)
}

function tap(i) {
  if (!host) return
  ui.note = ''
  ui.panel = false
  const own = i !== null && view.owner[i] === me, from = ui.sel
  if (i === null) clear()
  else if (myTurn() && view.phase === 'ops' && from !== null && i !== from && held()[me].has(from) && (!own || ui.moving || view.loose[i])) aim(i)
  else { ui.sel = i === from ? null : i; prepare() }
  render()
  if (i !== null) map.reveal(i)
}

/** 목적지를 누르면 경로를 채운다. 이미 고른 길의 다음 칸이면 이어 간다. */
function aim(i) {
  const { near } = ctx.map, from = ui.sel, last = ui.path?.at(-1)
  ui.action = null
  if (i === last) { ui.path = ui.path.length > 2 ? ui.path.slice(0, -1) : null; return }
  if (last !== undefined && near[last].has(i) && !near[from].has(i) && extend(i)) return
  const found = routes(ctx, view, me, from).get(i)
  if (found) { ui.path = found.path; ui.troops = movable(ctx, view, from) }
  else { ui.path = null; ui.note = whyNot(ctx, view, me, from, i) }
}

function extend(i) {
  const path = [...ui.path, i], { error, steps } = marchPlan(ctx, view, me, path, ui.troops, held())
  if (error) ui.note = error
  if (error || steps.length < path.length - 2) return false
  ui.path = path
  return true
}

/** 손가락으로 길을 그린다. */
function trace(step) {
  ui.note = ''
  if (!step) ui.path = null
  else if (step.start !== undefined) Object.assign(ui, { sel: step.start, path: [step.start], action: null, moving: false, troops: movable(ctx, view, step.start) })
  else {
    const at = ui.path.indexOf(step.over)
    if (at === ui.path.length - 1) return
    if (at >= 0) ui.path = ui.path.slice(0, at + 1)
    else if (!ctx.map.near[ui.path.at(-1)].has(step.over) || !extend(step.over)) { if (!ui.note) return }
  }
  render()
}

/** 고른 곳에서 할 수 있는 행동. 실행은 언제나 아래의 주 버튼이 한다. */
function actions() {
  const i = ui.sel, s = view.seats[me], list = []
  if (!myTurn() || !['deploy', 'ops'].includes(view.phase) || i === null) return list
  const mine = held()[me].has(i)
  if (mine && canBase(ctx, view, me, i, held()[me])) s.wings.forEach((w, k) => {
    if (!w.moved && w.at !== i) list.push({ icon: 'wing', label: w.at === null ? '비행대 배치' : `${node(w.at).name} 비행대 옮기기`, cmd: { type: 'air', wing: k, region: i } })
  })
  if (view.phase !== 'ops') return list
  if (mine && movable(ctx, view, i) > 0 && [...ctx.map.near[i].keys()].some(j => view.owner[j] === me)) list.push({ icon: 'move', label: '병력 옮기기', moving: true })
  if (mine && !node(i).sea && i !== s.capital && i !== s.standby) list.push({ icon: 'standby', label: '임시 수도로', cmd: { type: 'standby', region: i }, op: true })
  ctx.map.bridges.forEach((b, k) => {
    if (!b.ends.includes(i) || !b.ends.some(e => held()[me].has(e))) return
    if (view.bridges[k].up) list.push({ icon: 'cut', label: `${b.name} 끊기`, cmd: { type: 'demolish', link: b.ends }, op: true })
    else if (view.bridges[k].by === null) list.push({ icon: 'build', label: `${b.name} 재건`, cmd: { type: 'rebuild', link: b.ends }, op: true })
  })
  return list
}

// ── 그리기 ──────────────────────────────────────────────

const show = (id, on) => { $(id).hidden = !on }

function render() {
  document.documentElement.dataset.accent = color(me)
  const plan = ui.path?.length > 1 ? marchPlan(ctx, view, me, ui.path, ui.troops, held()) : null
  map.draw(picture(plan?.steps))
  for (const id of ['facts', 'chips', 'plan', 'amount', 'research', 'aside', 'setup']) show(id, false)
  show('top', !!host)
  show('quit', !!host)
  if (host) { drawTop(); drawGame(plan?.steps) } else drawSetup()
  $('note').textContent = ui.note
  show('note', !!ui.note)
}

function picture(steps) {
  const s = view.seats, source = myTurn() && view.phase === 'ops' && ui.sel !== null && held()[me].has(ui.sel) && !ui.panel
  const open = source && !steps ? routes(ctx, view, me, ui.sel) : null, results = new Map((steps ?? []).map(x => [x.to, x]))
  const nodes = view.owner.map((o, i) => {
    const n = node(i), result = results.get(i), seat = o === NEUTRAL ? null : s[o]
    const role = i === ui.sel ? 'from' : result && !result.own ? (result.win ? 'win' : 'lose') : open?.has(i) && (view.owner[i] !== me || view.loose[i] || ui.moving) ? 'open' : ''
    const picture = {
      color: seat && color(o), troops: view.troops[i], loose: seat ? !held()[o].has(i) && view.phase !== 'pick' : false, role,
      capital: seat?.capital === i, standby: o === me && seat?.standby === i, wings: seat ? seat.wings.filter(w => w.at === i).length : 0,
      dim: !!open && !role && o !== me
    }
    picture.label = [n.name, seat ? title(o) : n.sea ? '빈 바다' : '중립', n.sea && !seat ? '' : `병력 ${view.troops[i]}`, picture.capital ? '수도' : '', picture.loose ? '통제 밖' : ''].filter(Boolean).join(', ')
    return picture
  })
  return { nodes, bridges: view.bridges.map(b => ({ up: b.up, fixing: b.by !== null })), path: steps ? { nodes: ui.path, lose: steps.length < ui.path.length - 1 || !steps.at(-1).win } : null }
}

function drawTop() {
  $('round').innerHTML = `<b>${view.round}</b><small>/ ${ctx.rules.victory.maxRounds}<span>라운드</span></small>`
  $('seats').innerHTML = view.seats.map((s, i) => `<li class="s-${color(i)}${s.alive ? '' : ' out'}${view.turn === i && view.phase !== 'over' ? ' now' : ''}" aria-label="${esc(title(i))} 지역 ${landCount(i)}">
    <svg viewBox="-12 -12 24 24" aria-hidden="true"><path d="${still(color(i))}"/></svg><b>${landCount(i)}</b>${i === me ? `<small>/ ${goal()}</small>` : ''}</li>`).join('')
}
const stills = {}
const still = c => { if (!stills[c]) { const p = { setAttribute(_, d) { stills[c] = d } }; morpher(p).to(shapes[seatShape[c]], 10, c) } return stills[c] }

function button(id, { label, icon: name, kind = 'filled', off = false, run, dot = false }) {
  const b = $(id)
  b.innerHTML = `${name ? icon(name) : ''}<span>${esc(label)}</span>`
  b.dataset.kind = kind
  b.classList.toggle('dot', dot)
  b.disabled = off
  b.onclick = run
  b.hidden = false
}

function setHead(name, text, seat = me, busy = false) {
  $('title').textContent = name
  $('text').textContent = text
  show('text', !!text)
  $('face').setAttribute('class', `${seat === NEUTRAL ? '' : `s-${color(seat)}`}${busy ? ' busy' : ''}`)
  const own = seat === NEUTRAL ? 'circle' : seatShape[color(seat)]
  face.to(busy ? stretch(shapes[own], 1.6) : shapes[own], 20, `${own}${busy}`, 'slow')
}

function drawSetup() {
  const saved = store.get('hop-save'), sc = mapFile.scenarios?.[0]
  setHead('HoP', ctx.scenario ? sc.name : `${mapFile.name}에서 한 곳을 골라 시작`)
  show('setup', true)
  show('side', !!ctx.scenario)
  show('rivals', !ctx.scenario)
  $('scenario').disabled = !sc
  $('scenario-name').textContent = sc ? `맵 제작자가 정한 ${sc.name}의 상황` : '이 맵에는 없다'
  for (const key of ['scenario', 'tech', 'air']) $(key).checked = options()[key]
  const group = (id, key, items) => { $(id).querySelector('.group').innerHTML = items.map(([value, label]) => `<label><input type="radio" name="${key}" value="${value}" ${String(settings[key]) === String(value) ? 'checked' : ''}><span>${esc(label)}</span></label>`).join('') }
  if (ctx.scenario) group('side', 'side', ctx.scenario.factions.map((f, i) => [i, f.name]))
  group('rivals', 'rivals', [1, 2, 3, 4, 5].map(n => [n, n]))
  group('level', 'level', [['easy', '쉬움'], ['normal', '보통'], ['hard', '어려움']])
  if (saved?.game?.state.map === `${mapFile.id}@${mapFile.rev}` && saved.game.state.rules === rules.id) button('aside', { label: '이어하기', kind: 'tonal', run: () => start(saved) })
  button('main', { label: '새 게임 시작', run: () => start() })
}

function drawGame(steps) {
  const s = view.seats[me], i = ui.sel
  if (view.phase === 'over') {
    const won = view.winner === me, why = { share: `전체의 ${Math.round(ctx.rules.victory.share * 100)}% 이상을 통제했다`, last: '혼자 남았다', rounds: '마지막 라운드에 가장 많은 지역을 통제했다' }[view.reason]
    setHead(won ? '승리' : '패배', `${title(view.winner)}: ${why}`, view.winner)
    return button('main', { label: '시작 화면으로', run: quit })
  }
  if (!myTurn()) {
    setHead(s.alive ? `${title(view.turn)} 차례` : `탈락 · ${title(view.turn)} 차례`, ui.news, view.turn, true)
    if (i !== null) drawFacts(i)
    return button('main', { label: s.alive ? '건너뛰기' : '결과 보기', kind: 'tonal', run: () => { ui.hurry = true; loop() } })
  }
  if (ui.panel) return drawResearch()
  const gain = income(ctx, view, me)
  if (view.phase === 'pick' || view.phase === 'capital') {
    const first = view.phase === 'pick', ok = i !== null && !node(i).sea && view.owner[i] === (first ? NEUTRAL : me)
    setHead(i === null ? (first ? '시작할 곳 선택' : '새 수도 선택') : node(i).name, i === null ? (first ? '곡창은 충원을, 산업은 연구를 늘린다' : '새 수도와 그 옆의 내 땅만 다시 통제한다') : '')
    if (i !== null) drawFacts(i)
    return button('main', { label: ok ? `${node(i).name}${first ? '에서 시작' : josa(node(i).name, '을', '를').slice(node(i).name.length) + ' 수도로'}` : '지도에서 고르기', off: !ok, run: () => send({ type: view.phase, region: i }) })
  }
  if (view.options.tech) {
    const ready = Object.keys(ctx.rules.tech).some(t => !researchError(ctx, view, me, t))
    button('aside', { label: `연구 ${Math.floor(s.points)}`, icon: 'research', kind: 'tonal', dot: ready, run: () => { ui.panel = true; ui.action = null; ui.note = ''; render() } })
  }
  const list = steps ? [] : actions(), action = list.find(a => a.cmd && JSON.stringify(a.cmd) === ui.action)
  drawChips(list)
  if (view.phase === 'deploy') {
    const ok = i !== null && held()[me].has(i)
    setHead(`충원 ${s.pool}명`, i === null ? '배치할 곳을 고른다' : ok ? `${node(i).name}에 배치` : `${node(i).name}: 통제하는 곳에만 배치한다`)
    if (i !== null) drawFacts(i)
    if (ok && !action) drawAmount(s.pool)
    if (action) return button('main', { label: action.label, icon: action.icon, run: () => send(action.cmd) })
    return button('main', { label: `${ui.troops}명 배치`, off: !ok, run: () => send({ type: 'deploy', region: i, troops: ui.troops }) })
  }
  if (steps) {
    const end = steps.at(-1), lose = steps.length < ui.path.length - 1 || !end.win, move = steps.every(x => x.own), lost = steps.reduce((n, x) => n + x.lost[0], 0)
    setHead(`${node(i).name} → ${node(ui.path.at(-1)).name}`, move ? '내 땅 안에서 옮긴다' : end.win ? `${lost}명을 잃는다` : '막힌다. 보낸 병력을 모두 잃는다')
    drawPlan(steps)
    drawAmount(movable(ctx, view, i))
    return button('main', { label: `${ui.troops}명 ${move ? '이동' : '진격'}`, icon: 'move', kind: lose ? 'risky' : 'attack', run: () => send({ type: 'march', path: ui.path, troops: ui.troops }) })
  }
  const mine = i !== null && held()[me].has(i)
  setHead(i === null ? `작전 ${view.opsLeft}회 남음` : node(i).name,
    i === null ? `내 지역을 고르고 목적지를 고른다. 다음 충원 ${Math.floor(gain.troops + s.carry)}명${view.options.tech ? `, 연구 ${num(gain.points)}점` : ''}`
      : ui.moving ? '옮길 곳을 고른다' : mine ? (movable(ctx, view, i) ? `작전 ${view.opsLeft}회 남음. 목적지를 고른다` : '더 움직일 병력이 없다')
        : view.owner[i] === me ? '통제가 끊긴 병력이다. 병력을 보내면 되찾는다' : '내 지역을 먼저 고르면 이곳으로 진격할 수 있다', i === null ? me : view.owner[i])
  if (i !== null) drawFacts(i)
  if (action) return button('main', { label: action.label, icon: action.icon, kind: action.op ? 'attack' : 'filled', run: () => send(action.cmd) })
  button('main', { label: '턴 마치기', kind: 'tonal', run: () => send({ type: 'end' }) })
}

function drawFacts(i) {
  const n = node(i), o = view.owner[i], pips = v => `<span class="pips" aria-hidden="true">${[1, 2, 3, 4, 5].map(k => `<i class="${k <= v ? 'on' : ''}"></i>`).join('')}</span><span class="sr">${v}</span>`
  const wings = o === NEUTRAL ? 0 : view.seats[o].wings.filter(w => w.at === i).length, rows = []
  if (!(n.sea && o === NEUTRAL)) rows.push([o === NEUTRAL ? '중립' : esc(title(o)), `병력 ${view.troops[i]}`])
  if (n.sea) rows.push([`${icon('sea')}바다`, n.allow.includes('carrier') ? '항모까지' : n.allow.length ? '잠수함만' : '출입 불가'])
  else rows.push([`${icon('grain')}곡창`, pips(n.grain)], [`${icon('industry')}산업`, pips(n.industry)])
  if (n.highland) rows.push([`${icon('highland')}고지`, view.options.tech ? '통신·화력 필요' : '제한 없음'])
  if (wings) rows.push([`${icon('wing')}비행대 ${wings}`, `${ctx.rules.air.range}칸 안 지원`])
  $('facts').innerHTML = rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')
  show('facts', true)
}

function drawChips(list) {
  $('chips').innerHTML = list.map((a, k) => `<button class="chip" data-k="${k}" aria-pressed="${a.moving ? ui.moving : JSON.stringify(a.cmd) === ui.action}">${icon(a.icon)}${esc(a.label)}${a.op ? '<small>작전 1</small>' : ''}</button>`).join('')
  $('chips').onclick = e => {
    const a = list[e.target.closest('[data-k]')?.dataset.k]
    if (!a) return
    const key = JSON.stringify(a.cmd)
    if (a.moving) Object.assign(ui, { moving: !ui.moving, action: null })
    else Object.assign(ui, { action: ui.action === key ? null : key, moving: false })
    render()
  }
  show('chips', list.length > 0)
}

function drawPlan(steps) {
  $('plan').innerHTML = ui.path.slice(1).map((to, k) => {
    const x = steps[k], name = esc(node(to).name)
    if (!x) return `<li class="lose"><b>${name}</b><span>닿지 못한다</span></li>`
    if (x.own) return `<li><b>${name}</b><span>${x.stay ? `${x.stay}명 도착` : '통과'}</span></li>`
    return `<li class="${x.win ? 'win' : 'lose'}"><b>${name}</b><span>${x.win ? `${x.lost[0]}명 잃고 점령, ${x.stay}명 남음` : `상대는 ${x.lost[1]}명을 잃고 버틴다`}</span><small>전투력 ${x.power.map(v => v.toFixed(1)).join(' : ')}</small></li>`
  }).join('')
  show('plan', true)
}

function drawAmount(max) {
  ui.troops = Math.min(Math.max(1, ui.troops), max)
  const r = $('troops')
  r.max = max
  r.value = ui.troops
  r.style.setProperty('--at', max > 1 ? (ui.troops - 1) / (max - 1) : 1)
  r.disabled = max < 2
  $('less').disabled = ui.troops <= 1
  $('more').disabled = ui.troops >= max
  $('count').textContent = ui.troops
  show('amount', true)
}

const effects = r => ({
  signals: '고지와 고개를 점령할 수 있다', artillery: `고지와 고개를 점령할 수 있다. 고지에서 싸우면 전투력 ${r.combat.artilleryOnHighland}배`,
  armor: `지상 전투력 ${r.combat.armor}배. 다리가 끊긴 강을 건너면 사라진다`, air: `비행대가 생긴다. ${r.air.range}칸 안의 싸움에서 하나마다 전투력 +${r.combat.airPerWing}`,
  network: '수도를 잃거나 땅이 끊겨도 모든 병력을 통제한다', carrier: `깊은 바다에 비행대를 두고, 그 바다에서 전투력 ${r.combat.carrier}배`
})

function drawResearch() {
  const s = view.seats[me], text = effects(ctx.rules)
  setHead('연구', `${num(s.points)}점 모음, 턴마다 ${num(income(ctx, view, me).points)}점`)
  $('research').innerHTML = Object.entries(ctx.rules.tech).filter(([id]) => view.options.air || !['air', 'carrier'].includes(id)).map(([id, t]) => {
    const own = s.tech.includes(id), error = researchError(ctx, view, me, id)
    const need = s.ban.includes(id) ? '가질 수 없음' : [...t.needs.filter(n => !s.tech.includes(n)).map(n => ctx.rules.tech[n].name), ...(t.holdHighland ? ['고지 보유'] : [])].join(', ')
    return `<li><button data-tech="${id}" aria-pressed="${ui.action === id}" ${own || error ? 'disabled' : ''}>${icon(own ? 'check' : s.ban.includes(id) ? 'lock' : id === 'air' ? 'wing' : id)}<span><b>${esc(t.name)}</b><small>${esc(text[id] ?? '')}</small>${!own && need ? `<small class="need">${s.ban.includes(id) ? need : `필요: ${esc(need)}`}</small>` : ''}</span><i>${own ? '보유' : `${t.cost}점`}</i></button></li>`
  }).join('')
  $('research').onclick = e => { const id = e.target.closest('[data-tech]')?.dataset.tech; if (id) { ui.action = ui.action === id ? null : id; render() } }
  show('research', true)
  const pick = Object.hasOwn(ctx.rules.tech, ui.action ?? '') && !researchError(ctx, view, me, ui.action) ? ui.action : null
  button('aside', { label: '닫기', icon: 'close', kind: 'tonal', run: () => { ui.panel = false; ui.action = null; render() } })
  button('main', { label: pick ? `${ctx.rules.tech[pick].name} 연구` : '기술 선택', off: !pick, run: () => send({ type: 'research', tech: pick }) })
}

// ── 연결 ────────────────────────────────────────────────

function quit() {
  clearTimeout(timer)
  if (host && view.phase !== 'over' && myTurn()) store.set('hop-save', { me, game: host.save() })
  clear()
  document.body.dataset.screen = 'setup'
  preview()
  render()
  requestAnimationFrame(() => { inset(); map.fit({ smooth: true }) })
}

function inset() {
  const s = $('sheet').getBoundingClientRect(), wide = innerWidth >= 900, top = host ? $('top').getBoundingClientRect().bottom : 0
  map.setInset(wide ? { top, left: s.right, right: 0, bottom: 0 } : { top, left: 0, right: 0, bottom: innerHeight - s.top })
}

$('setup').addEventListener('change', e => {
  const { id, name, value, checked, type } = e.target
  if (type === 'checkbox') settings[id] = checked
  else settings[name] = name === 'level' ? value : +value
  store.set('hop-settings', settings)
  preview()
  render()
  requestAnimationFrame(() => { inset(); map.fit({ smooth: true }) })
})
$('setup').addEventListener('submit', e => e.preventDefault())
const setTroops = n => { ui.troops = n; render() }
$('troops').addEventListener('input', e => setTroops(+e.target.value))
$('less').addEventListener('click', () => setTroops(ui.troops - 1))
$('more').addEventListener('click', () => setTroops(ui.troops + 1))
$('quit').addEventListener('click', quit)
$('fit').addEventListener('click', () => { inset(); map.fit({ smooth: true }) })
for (const [id, name] of [['less', 'remove'], ['more', 'add'], ['quit', 'restart'], ['fit', 'fit']]) $(id).innerHTML = icon(name)
document.addEventListener('keydown', e => { if (e.key === 'Escape' && host) { ui.panel = false; clear(); render() } })
new ResizeObserver(() => { if (host) inset() }).observe($('sheet'))
addEventListener('resize', () => { inset(); map.fit({ readable: !!host, focus: ui.sel ?? undefined }) })

preview()
map.load(ctx.map, shapeErrors.length ? null : shapeFile)
render()
inset()
map.fit()
