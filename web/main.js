// 단독 모드 화면. 이 브라우저 안의 Host에게 명령을 보내고, 받은 상태만 그린다.
import { Host } from '../src/host/host.js'
import { NEUTRAL, canBase, commandMap, createContext, createGame, income, marchPlan, movable, researchError } from '../src/core/game.js'
import { COLORS } from '../src/core/map.js'
import { checkShape } from './geometry.js'
import { icon, iconPath } from './icons.js'
import { createMap } from './map.js'
import { morpher, seatName, seatShape, shapes, still, stretch, toPath } from './morph.js'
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

const settings = { scenario: true, tech: true, air: true, side: 1, color: 'blue', rivals: 4, level: 'normal', ...store.get('hop-settings') }
let ctx, view, me = 0, host = null, seq = 0, timer = 0
/** 화면에서만 쓰는 상태: 고른 곳, 진격 경로, 병력, 고른 행동 */
const ui = { sel: null, path: null, troops: 1, action: null, moving: false, panel: false, note: '', news: '', lost: [], hurry: false, home: null }
const clear = () => Object.assign(ui, { sel: null, path: null, action: null, moving: false, note: '' })

const map = createMap($('map'), { onTap: tap, onTrace: trace, canTrace: i => myTurn() && view.phase === 'ops' && !ui.panel && held()[me].has(i) && movable(ctx, view, i) > 0 })
const face = morpher($('main').querySelector('path')), knobs = Object.fromEntries(['scenario', 'tech', 'air'].map(id => [id, morpher($(id).nextElementSibling.firstElementChild)]))

const node = i => ctx.map.nodes[i]
/** 시나리오는 맵이 정한 색을 쓰고, 자유 대전은 내가 고른 색부터 차례로 나눈다. */
const color = seat => ctx.scenario?.factions[seat].color ?? COLORS[(seat + (ctx.scenario ? 0 : COLORS.indexOf(settings.color))) % COLORS.length]
const tone = seat => `s-${color(seat)}${seat === me ? ' me' : ''}`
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
  // 자유 대전의 세력 색은 내가 고른 색에서 정해지므로 저장한 판의 색으로 돌린다.
  if (saved) { me = saved.me; settings.color = saved.color ?? settings.color }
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
    if (host) store.set('hop-save', view.phase === 'over' ? null : { me, color: settings.color, game: host.save() })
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
  if (!host) {
    // 시작 화면에서는 지도에서 바로 편을 고른다.
    if (ctx.scenario && i !== null && view.owner[i] !== NEUTRAL && view.owner[i] !== me) choose('side', view.owner[i], map.where(i))
    return
  }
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
    else if (!ctx.map.near[ui.path.at(-1)].has(step.over) || !extend(step.over)) {
      // 더 이을 수 없으면 마지막 칸을 이곳으로 바꿔 본다. 손가락이 옆 지역을 스쳐도 길이 굳지 않는다.
      const kept = ui.path
      if (kept.length > 1 && ctx.map.near[kept.at(-2)].has(step.over)) {
        ui.path = kept.slice(0, -1)
        if (extend(step.over)) ui.note = ''
        else ui.path = kept
      }
      if (ui.path === kept && !ui.note) return
    }
  }
  render()
}

/** 고른 곳에서 할 수 있는 행동. 실행은 언제나 아래의 주 버튼이 한다. */
function actions() {
  const i = ui.sel, s = view.seats[me], list = []
  if (!myTurn() || !['deploy', 'ops'].includes(view.phase) || i === null) return list
  const mine = held()[me].has(i)
  if (mine && canBase(ctx, view, me, i, held()[me])) s.wings.forEach((w, k) => {
    if (!w.moved && w.at !== i) list.push({ icon: 'wing', verb: '비행대\n배치', label: w.at === null ? '비행대 배치' : `${node(w.at).name} 비행대 옮기기`, cmd: { type: 'air', wing: k, region: i } })
  })
  if (view.phase !== 'ops') return list
  if (mine && movable(ctx, view, i) > 0 && [...ctx.map.near[i].keys()].some(j => view.owner[j] === me)) list.push({ icon: 'move', label: '병력 옮기기', moving: true })
  if (mine && !node(i).sea && i !== s.capital && i !== s.standby) list.push({ icon: 'standby', label: '임시 수도로', verb: '수도\n준비', cmd: { type: 'standby', region: i }, op: true })
  ctx.map.bridges.forEach((b, k) => {
    if (!b.ends.includes(i) || !b.ends.some(e => held()[me].has(e))) return
    if (view.bridges[k].up) list.push({ icon: 'cut', label: `${b.name} 끊기`, verb: '다리\n끊기', cmd: { type: 'demolish', link: b.ends }, op: true })
    else if (view.bridges[k].by === null) list.push({ icon: 'build', label: `${b.name} 재건`, verb: '다리\n재건', cmd: { type: 'rebuild', link: b.ends }, op: true })
  })
  return list
}

// ── 그리기 ──────────────────────────────────────────────

const show = (id, on) => { $(id).hidden = !on }
const parts = ['setup', 'research', 'plan', 'amount', 'facts', 'chips', 'aside']

function render() {
  document.documentElement.dataset.accent = color(me)
  const plan = ui.path?.length > 1 ? marchPlan(ctx, view, me, ui.path, ui.troops, held()) : null
  map.draw(picture(plan?.steps))
  for (const id of parts) show(id, false)
  $('sheet').className = tone(me)
  show('top', !!host)
  show('quit', !!host)
  if (host) { drawTop(); drawGame(plan?.steps) } else drawSetup()
  $('note').textContent = ui.note
  show('note', !!ui.note)
  $('crest').className = tone(me)
  $('crest').querySelector('path').setAttribute('d', still12(seatShape[color(me)]))
  $('sign').textContent = host ? view.round : 'HoP'
  $('unit').textContent = host ? '라운드' : ''
  document.body.dataset.panel = ui.panel ? 'research' : ''
}

function picture(steps) {
  const s = view.seats, source = myTurn() && view.phase === 'ops' && ui.sel !== null && held()[me].has(ui.sel) && !ui.panel
  const open = source && !steps ? routes(ctx, view, me, ui.sel) : null, results = new Map((steps ?? []).map(x => [x.to, x]))
  const nodes = view.owner.map((o, i) => {
    const n = node(i), result = results.get(i), seat = o === NEUTRAL ? null : s[o]
    const role = i === ui.sel ? 'from' : result && !result.own ? (result.win ? 'win' : 'lose') : open?.has(i) && (view.owner[i] !== me || view.loose[i] || ui.moving) ? 'open' : result ? 'via' : ''
    const picture = {
      // 미리 볼 때는 결과를 그대로 그린다. 이기는 칸은 이미 내 땅이고 숫자는 남을 병력이다.
      color: role === 'win' ? color(me) : seat && color(o), role,
      troops: steps && role === 'from' ? view.troops[i] - ui.troops : role === 'win' ? result.stay : role === 'lose' ? view.troops[i] - result.lost[1] : result?.own ? view.troops[i] + result.stay : view.troops[i],
      loose: seat && role !== 'win' ? !held()[o].has(i) && view.phase !== 'pick' : false,
      capital: seat?.capital === i && role !== 'win', standby: o === me && seat?.standby === i, wings: seat ? seat.wings.filter(w => w.at === i).length : 0,
      dim: source && !role && o !== me
    }
    picture.label = [n.name, seat ? title(o) : n.sea ? '빈 바다' : '중립', n.sea && !seat ? '' : `병력 ${view.troops[i]}`, seat?.capital === i ? '수도' : '', picture.loose ? '통제 밖' : ''].filter(Boolean).join(', ')
    return picture
  })
  return {
    nodes, me: color(me), fast: ui.hurry, hints: view.phase === 'pick' && !!host, bridges: view.bridges.map(b => ({ up: b.up, fixing: b.by !== null })),
    path: steps ? { nodes: ui.path, troops: ui.troops, lose: steps.length < ui.path.length - 1 || !steps.at(-1).win } : null
  }
}

const cache = {}
const still12 = shape => cache[shape] ??= toPath(shapes[shape], 10)
const mark = c => `<svg viewBox="-12 -12 24 24" aria-hidden="true"><path d="${still12(c ? seatShape[c] : 'circle')}"/></svg>`

/** 세력 비중. 칸의 너비가 통제하는 지역 수다. 나는 언제나 맨 왼쪽이다. */
function drawTop() {
  const counts = view.seats.map((_, i) => landCount(i)), rest = ctx.map.land.length - counts.reduce((a, b) => a + b, 0), order = [me, ...view.seats.keys()].filter((x, k) => !k || x !== me)
  if ($('top').childElementCount !== order.length + 1) $('top').innerHTML = '<li></li>'.repeat(order.length + 1)
  order.forEach((i, k) => {
    const li = $('top').children[k], html = `${mark(color(i))}${counts[i]}${i === me ? `<small>/ ${goal()}</small>` : ''}`
    li.className = `${tone(i)}${view.seats[i].alive ? '' : ' out'}${view.turn === i && view.phase !== 'over' ? ' now' : ''}`
    li.style.flexGrow = counts[i]
    li.setAttribute('aria-label', `${title(i)} 지역 ${counts[i]}${i === me ? `, 목표 ${goal()}` : ''}`)
    if (li.innerHTML !== html) li.innerHTML = html
  })
  const last = $('top').lastElementChild
  Object.assign(last, { className: 'free', textContent: rest, hidden: !rest })
  last.style.flexGrow = rest
  last.setAttribute('aria-label', `중립이거나 통제가 끊긴 지역 ${rest}`)
}

/** 주 버튼. 모양이 할 일의 성격을 말한다: 내 세력 모양은 보통 일, 또렷한 모양은 진격, 가시 돋친 모양은 막히는 진격 */
function main({ label, big = '', kind = 'go', off = false, say, seat = me, run }) {
  const b = $('main'), own = seatShape[color(seat)], [name, shape] = off ? ['off', shapes.circle] : kind === 'risky' ? ['risky', shapes.burst] : kind === 'attack' ? ['attack', stretch(shapes[own], 1.5)] : ['own', shapes[own]]
  b.querySelector('span').innerHTML = `${big === '' ? '' : `<b>${big}</b>`}${esc(label)}`
  b.setAttribute('aria-label', say ?? `${big}${big === '' ? '' : ' '}${label.replace('\n', ' ')}`)
  b.dataset.kind = kind
  b.classList.toggle('busy', kind === 'quiet' && seat !== me)
  b.disabled = off
  b.onclick = run
  face.to(shape, 52, `${name} ${own}`)
}
function aside({ label, icon: name, dot = false, run }) {
  const b = $('aside')
  b.innerHTML = `${icon(name)}<span>${esc(label)}</span>`
  b.classList.toggle('dot', dot)
  b.onclick = run
  b.hidden = false
}

/** 색면의 색은 지금 이야기하는 세력을 따른다. */
function head(name, text = '', seat = me) {
  $('title').textContent = name
  $('text').textContent = text
  show('text', !!text)
  $('sheet').className = `${tone(seat)}${view.phase === 'over' && host ? ' over' : ''}`
}

function drawSetup() {
  const saved = store.get('hop-save'), sc = mapFile.scenarios?.[0], levels = [['easy', '쉬움'], ['normal', '보통'], ['hard', '어려움']]
  head(ctx.scenario ? sc.name : mapFile.name, ctx.scenario ? `${josa(title(me), '으로', '로')} 시작한다. 지도에서 바꿀 수 있다` : `${view.seats.length}세력이 한 곳씩 골라 시작한다`)
  show('setup', true)
  show('side', !!ctx.scenario)
  show('color', !ctx.scenario)
  show('rivals', !ctx.scenario)
  $('scenario').disabled = !sc
  $('scenario-name').textContent = sc ? `${sc.name}의 상황` : '이 맵에는 없다'
  for (const [key, glyph] of [['scenario', 'standby'], ['tech', 'research'], ['air', 'wing']]) {
    const on = options()[key], svg = $(key).nextElementSibling
    $(key).checked = on
    knobs[key].to(on ? shapes[seatShape[color(me)]] : shapes.circle, on ? 32 : 26, `${on} ${color(me)}`)
    if (!svg.children[1]) svg.insertAdjacentHTML('beforeend', `<path class="glyph" d="${iconPath(glyph)}" transform="translate(-14 14) scale(.0292)"/>`)
  }
  const group = (id, items) => { $(id).querySelector('.group').innerHTML = items.map(([value, label, pic = '']) => `<label><input type="radio" name="${id}" value="${value}" ${String(settings[id]) === String(value) ? 'checked' : ''}><span>${pic}${label}</span></label>`).join('') }
  if (ctx.scenario) group('side', ctx.scenario.factions.map((f, i) => [i, esc(f.name), mark(color(i))]))
  group('color', COLORS.map(c => [c, `<span class="sr">${seatName[c]}</span>`, mark(c)]))
  group('rivals', [1, 2, 3, 4, 5].map(n => [n, n]))
  group('level', levels)
  if (saved?.game?.state.map === `${mapFile.id}@${mapFile.rev}` && saved.game.state.rules === rules.id) aside({ label: '이어하기', icon: 'restart', run: () => start(saved) })
  main({ label: '새 게임', run: () => start() })
}

function drawGame(steps) {
  const s = view.seats[me], i = ui.sel
  if (view.phase === 'over') {
    const won = view.winner === me, why = { share: `전체의 ${Math.round(ctx.rules.victory.share * 100)}% 이상을 통제했다`, last: '혼자 남았다', rounds: '마지막 라운드에 가장 많은 지역을 통제했다' }[view.reason]
    head(won ? '승리' : '패배', `${view.round}라운드. ${josa(title(view.winner), '이', '가')} ${why}`, view.winner)
    return main({ label: '처음으로', seat: view.winner, run: quit })
  }
  if (!myTurn()) {
    head(`${title(view.turn)} 차례`, ui.news || (s.alive ? '' : '나는 탈락했다'), view.turn)
    if (i !== null) drawFacts(i)
    return main({ label: s.alive ? '건너\n뛰기' : '결과\n보기', say: s.alive ? '건너뛰기' : '결과 보기', kind: 'quiet', seat: view.turn, run: () => { ui.hurry = true; loop() } })
  }
  if (ui.panel) return drawResearch()
  const gain = income(ctx, view, me)
  if (view.phase === 'pick' || view.phase === 'capital') {
    const first = view.phase === 'pick', ok = i !== null && !node(i).sea && view.owner[i] === (first ? NEUTRAL : me)
    head(i === null ? (first ? '시작할 곳' : '새 수도') : node(i).name, i === null ? (first ? '지도에서 고른다. 곡창은 충원을, 산업은 연구를 늘린다' : '새 수도와 그 옆의 내 땅만 다시 통제한다') : ok ? '' : first ? '이미 주인이 있거나 바다다' : '내 땅에서 고른다')
    if (i !== null) drawFacts(i)
    return main({ label: first ? '여기서\n시작' : '수도로\n정하기', off: !ok, run: () => send({ type: view.phase, region: i }) })
  }
  if (view.options.tech) {
    const ready = Object.keys(ctx.rules.tech).some(t => !researchError(ctx, view, me, t))
    if (!steps) aside({ label: `연구 ${Math.floor(s.points)}점`, icon: 'research', dot: ready, run: () => { ui.panel = true; ui.action = null; ui.note = ''; render() } })
  }
  const list = steps ? [] : actions(), action = list.find(a => a.cmd && JSON.stringify(a.cmd) === ui.action)
  drawChips(list)
  if (view.phase === 'deploy') {
    const ok = i !== null && held()[me].has(i)
    head(i === null ? `충원 ${s.pool}명` : node(i).name, i === null ? '배치할 곳을 고른다' : ok ? `충원 ${s.pool}명을 배치한다` : '통제하는 곳에만 배치한다')
    if (i !== null) drawFacts(i)
    if (ok && !action) drawAmount(s.pool)
    if (action) return main({ label: action.verb, say: action.label, run: () => send(action.cmd) })
    return main({ big: ok ? ui.troops : '', label: '배치', off: !ok, run: () => send({ type: 'deploy', region: i, troops: ui.troops }) })
  }
  if (steps) {
    const end = steps.at(-1), lose = steps.length < ui.path.length - 1 || !end.win, move = steps.every(x => x.own), lost = steps.reduce((n, x) => n + x.lost[0], 0)
    head(node(ui.path.at(-1)).name, move ? `${node(i).name}에서 옮긴다` : lose ? '막힌다. 보낸 병력을 모두 잃는다' : `${node(i).name}에서 진격한다. ${lost ? `${lost}명을 잃는다` : '손실이 없다'}`)
    if (!move) drawPlan(steps)
    drawAmount(movable(ctx, view, i))
    return main({ big: ui.troops, label: move ? '이동' : '진격', kind: move ? 'go' : lose ? 'risky' : 'attack', run: () => send({ type: 'march', path: ui.path, troops: ui.troops }) })
  }
  const mine = i !== null && held()[me].has(i)
  head(i === null ? `작전 ${view.opsLeft}회` : node(i).name,
    i === null ? `${ctx.rules.victory.maxRounds}라운드 중 ${view.round}라운드. 내 지역을 고르고 목적지를 고른다`
      : ui.moving ? '옮길 곳을 고른다' : mine ? (movable(ctx, view, i) ? `목적지를 고른다. 작전 ${view.opsLeft}회 남음` : '더 움직일 병력이 없다')
        : view.owner[i] === me ? '통제가 끊긴 병력이다. 병력을 보내면 되찾는다' : '내 지역을 먼저 고르면 이곳으로 진격할 수 있다')
  if (i !== null) drawFacts(i)
  if (action) return main({ label: action.verb, say: action.label, run: () => send(action.cmd) })
  main({ label: '턴\n마치기', kind: view.opsLeft ? 'quiet' : 'go', run: () => send({ type: 'end' }) })
}

function drawFacts(i) {
  const n = node(i), o = view.owner[i], pips = v => `<span class="pips" aria-hidden="true">${[1, 2, 3, 4, 5].map(k => `<i class="${k <= v ? 'on' : ''}"></i>`).join('')}</span><span class="sr">${v}</span>`
  const wings = o === NEUTRAL ? 0 : view.seats[o].wings.filter(w => w.at === i).length, rows = []
  if (o !== me && !(n.sea && o === NEUTRAL)) rows.push([o === NEUTRAL ? '중립' : esc(title(o)), `병력 ${view.troops[i]}`])
  if (n.sea) rows.push(['바다', n.allow.includes('carrier') ? '항모까지 다닌다' : n.allow.length ? '잠수함만 다닌다' : '다닐 수 없다'])
  else rows.push(['곡창', pips(n.grain)], ['산업', pips(n.industry)])
  if (n.highland) rows.push(['고지', view.options.tech ? '통신이나 화력이 필요하다' : '제한 없음'])
  if (wings) rows.push([`비행대 ${wings}`, `${ctx.rules.air.range}칸 안을 지원한다`])
  $('facts').innerHTML = rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')
  show('facts', true)
}

function drawChips(list) {
  $('chips').innerHTML = list.map((a, k) => `<button class="chip" data-k="${k}" aria-pressed="${a.moving ? ui.moving : JSON.stringify(a.cmd) === ui.action}">${icon(a.icon)}<span>${esc(a.label)}${a.op ? ' <small>작전 1회</small>' : ''}</span></button>`).join('')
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
    if (!x) return `<li class="lose"><b>${name}</b>닿지 못한다</li>`
    if (x.own) return `<li><b>${name}</b>${x.stay ? `${x.stay}명 도착` : '지나간다'}</li>`
    return `<li class="${x.win ? 'win' : 'lose'}"><b>${name}</b><span>${x.win ? `${x.lost[0]}명 잃고 ${x.stay}명 남음` : x.lost[1] ? `상대가 ${x.lost[1]}명을 잃고 버틴다` : '상대는 손실 없이 버틴다'}</span><small>1명당 전투력 ${x.power.map(v => v.toFixed(1)).join(' 대 ')}</small></li>`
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
  show('amount', true)
}

const effects = r => ({
  signals: '고지와 고개를 점령할 수 있다', artillery: `고지와 고개를 점령할 수 있다. 고지에서 싸우면 전투력 ${r.combat.artilleryOnHighland}배`,
  armor: `지상 전투력 ${r.combat.armor}배. 다리가 끊긴 강을 건너면 사라진다`, air: `비행대가 생긴다. ${r.air.range}칸 안의 싸움에서 하나마다 전투력 +${r.combat.airPerWing}`,
  network: '수도를 잃거나 땅이 끊겨도 모든 병력을 통제한다', carrier: `깊은 바다에 비행대를 두고, 그 바다에서 전투력 ${r.combat.carrier}배`
})

function drawResearch() {
  const s = view.seats[me], text = effects(ctx.rules), body = still12(seatShape[color(me)])
  head(`연구 ${num(s.points)}점`, `턴마다 ${num(income(ctx, view, me).points)}점을 모은다`)
  $('research').innerHTML = Object.entries(ctx.rules.tech).filter(([id]) => view.options.air || !['air', 'carrier'].includes(id)).map(([id, t]) => {
    const own = s.tech.includes(id), error = researchError(ctx, view, me, id), banned = s.ban.includes(id)
    const need = banned ? '가질 수 없다' : [...t.needs.filter(n => !s.tech.includes(n)).map(n => ctx.rules.tech[n].name), ...(t.holdHighland ? ['고지 보유'] : [])].join(', ')
    const full = own ? 1 : Math.min(1, s.points / t.cost), glyph = iconPath(own ? 'check' : banned ? 'lock' : id === 'air' ? 'wing' : id), top = 11 - 22 * full
    const gauge = `<svg class="gauge" viewBox="-12 -12 24 24" aria-hidden="true"><clipPath id="g-${id}"><rect x="-12" y="${top}" width="24" height="24"/></clipPath><path class="tub" d="${body}"/><path class="glyph" d="${glyph}" transform="translate(-6 6) scale(.0125)"/><g clip-path="url(#g-${id})"><path class="fill" d="${body}"/><path class="glyph over" d="${glyph}" transform="translate(-6 6) scale(.0125)"/></g></svg>`
    return `<li><button data-tech="${id}" class="${own || !error ? '' : 'far-off'}" aria-pressed="${ui.action === id}" ${own || error ? 'disabled' : ''}>${gauge}<span><b>${esc(t.name)}</b><small>${esc(text[id] ?? '')}</small>${!own && need ? `<small class="need">${banned ? need : `먼저 필요: ${esc(need)}`}</small>` : ''}</span><i>${own ? '' : `${t.cost}점`}</i></button></li>`
  }).join('')
  $('research').onclick = e => { const id = e.target.closest('[data-tech]')?.dataset.tech; if (id) { ui.action = ui.action === id ? null : id; render() } }
  show('research', true)
  const pick = Object.hasOwn(ctx.rules.tech, ui.action ?? '') && !researchError(ctx, view, me, ui.action) ? ui.action : null
  aside({ label: '닫기', icon: 'close', run: () => { ui.panel = false; ui.action = null; render() } })
  main({ label: '연구', off: !pick, say: pick ? `${ctx.rules.tech[pick].name} 연구` : '연구할 기술을 고른다', run: () => send({ type: 'research', tech: pick }) })
}

// ── 연결 ────────────────────────────────────────────────

function quit() {
  clearTimeout(timer)
  if (host && view.phase !== 'over' && myTurn()) store.set('hop-save', { me, color: settings.color, game: host.save() })
  clear()
  document.body.dataset.screen = 'setup'
  preview()
  render()
  requestAnimationFrame(() => { inset(); map.fit({ smooth: true }) })
}

function inset() {
  const s = $('sheet').getBoundingClientRect(), wide = innerWidth >= 900, top = host ? $('top').getBoundingClientRect().bottom : 0
  $('credit').style.bottom = `${wide ? 8 : innerHeight - s.top + 6}px`
  map.setInset(wide ? { top, left: s.right, right: 0, bottom: 0 } : { top, left: host ? 0 : 84, right: 0, bottom: innerHeight - s.top })
}

/** 화면의 색이 바뀔 때, 새 색이 누른 자리에서 내 세력의 모양으로 번져 나간다. */
function repaint(change, [x, y]) {
  if (!document.startViewTransition || still()) return change()
  document.startViewTransition(change).ready.then(() => {
    const shape = shapes[seatShape[color(me)]], far = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y)) / Math.min(...shape)
    const cut = size => `polygon(${shape.map((r, k) => { const a = k / shape.length * Math.PI * 2; return `${x + Math.sin(a) * r * size}px ${y - Math.cos(a) * r * size}px` })})`
    document.documentElement.animate({ clipPath: [cut(0), cut(far)] }, { duration: 650, easing: 'cubic-bezier(.3, 0, .2, 1)', pseudoElement: '::view-transition-new(root)' })
  }).catch(() => { /* 화면이 가려져 있으면 그냥 바뀐다 */ })
}

/** 설정을 바꾼다. 내 세력이 달라지면 화면 전체의 색이 바뀐다. */
function choose(key, value, at) {
  const before = color(me)
  const change = () => {
    settings[key] = value
    store.set('hop-settings', settings)
    preview()
    render()
  }
  const same = key === 'side' ? ctx.scenario.factions[value].color === before : key !== 'color'
  if (same) change()
  else repaint(change, at)
  requestAnimationFrame(() => { inset(); map.fit({ smooth: true }) })
}

$('setup').addEventListener('change', e => {
  const { id, name, value, checked, type } = e.target, box = e.target.getBoundingClientRect(), focus = type === 'checkbox' ? null : [name, value]
  choose(type === 'checkbox' ? id : name, type === 'checkbox' ? checked : ['level', 'color'].includes(name) ? value : +value, [box.x + box.width / 2, box.y + box.height / 2])
  if (focus) document.querySelector(`[name="${focus[0]}"][value="${focus[1]}"]`)?.focus({ preventScroll: true })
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
// 조작부가 커져서 지금 다루는 곳을 가리면 지도를 옮긴다.
new ResizeObserver(() => { if (!host) return; inset(); if (myTurn() && !ui.panel && ui.sel !== null) map.reveal(ui.path?.at(-1) ?? ui.sel) }).observe($('sheet'))
addEventListener('resize', () => { inset(); map.fit({ readable: !!host, focus: ui.sel ?? undefined }) })

preview()
map.load(ctx.map, shapeErrors.length ? null : shapeFile)
render()
inset()
map.fit()
