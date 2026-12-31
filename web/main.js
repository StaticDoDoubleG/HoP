// 단독 모드 화면. 이 브라우저 안의 Host에게 명령을 보내고, 받은 상태만 그린다. 맵 고르기와 편집 화면으로 오가는 일도 맡는다.
import { Host } from '../src/host/host.js'
import { bestStrike, blockOf, bridgeError, canBase, canCapital, canFill, canTake, canWing, circuits, commandMap, createContext, createGame, cutBy, cutByBreak, doomed, entryError, flightCap, FORMAT, harmOf, hasRelay, homeland, income, isFree, joiners, joining, jointPlan, kindsOf, level, linkTargets, marchPlan, MAX_FILL, missilePlan, movable, moveReach, NEUTRAL, perk, regionOf, researchError, shellers, shellPlan, sorties, startLand, stationError, stationLinks, stations, strikePlan, strikeRange, strikers, techCost, wingAt, wingError, workError, workGain, worksFor } from '../src/core/game.js'
import { COLORS, checkMap, pickScenario, siteAt, siteGap, sketchMap } from '../src/core/map.js'
import { digits } from './digits.js'
import { createEditor } from './editor.js'
import { icon } from './icons.js'
import { createLibrary } from './library.js'
import { createMap } from './map.js'
import { still } from './motion.js'
import { $, aside, chips, dark, esc, form, group, head, josa, main, narrow, night, num, pickers, show, store } from './panel.js'
import { routes, whyNot } from './routes.js'
import { createShelf } from './shelf.js'
import { banned, gains, holds, short, stepName } from './tech.js'
import { colorName, css, mapColors, scheme, seeds } from './theme.js'

const defaults = { map: 'korea-draft', scenario: true, story: '', first: true, tech: true, air: true, sandbox: false, seat: 1, color: 'purple', rivals: 4, level: 'easy' }
/** 직접 고른 설정만 저장한다. 그래야 기본값을 바꾸면 고르지 않은 사람에게도 바뀐다. */
const SAVED = 2, { v, ...chosen } = store.get('hop-settings') ?? {}
// 예전에는 고르지 않은 난이도도 함께 저장했으므로 한 번 버린다.
if (v !== SAVED) delete chosen.level
const settings = { ...defaults, ...chosen }
function remember(key, value) {
  settings[key] = chosen[key] = value
  store.set('hop-settings', { ...chosen, v: SAVED })
}
/** 상대의 난이도. '멈춤'은 샌드박스에서만 쓴다. */
const rivalLevel = () => settings.sandbox || settings.level !== 'idle' ? settings.level : defaults.level

// ── 배색 ────────────────────────────────────────────────

let painted = ''
function paint(accent) {
  const key = accent + dark()
  if (key === painted) return
  painted = key
  const root = document.documentElement, colors = scheme(seeds[accent], dark())
  root.toggleAttribute('data-dark', dark())
  for (const [name, value] of Object.entries(colors)) root.style.setProperty(css(name), value)
  theme = { ...mapColors(seeds[accent], dark()), font: "'Google Sans Flex', 'Noto Sans KR', sans-serif" }
  map?.setTheme(theme)
}
let map = null, theme = null
paint(COLORS.includes(settings.color) ? settings.color : settings.color = 'purple')

// ── 불러오기 ────────────────────────────────────────────

/** 주소에 ?map=이름을 적으면 그 맵을, 아니면 지난번에 고른 맵을 연다. */
const wanted = new URLSearchParams(location.search).get('map')?.replace(/[^\w-]/g, '') ?? settings.map
const [library, rules] = await Promise.all([createLibrary(), fetch(new URL('../rules/draft.json', import.meta.url)).then(r => r.json())])
const playable = doc => !!doc && !checkMap(doc.map, rules).errors.length
let doc = await library.open(wanted)
if (!playable(doc)) doc = await library.open('korea-draft')

/** trial은 편집기에서 해 보는 판이라는 뜻이다. 저장하지 않고, 끝나면 편집기로 돌아간다. */
let ctx, view, me = 0, host = null, seq = 0, timer = 0, trial = false
const screen = () => document.body.dataset.screen, at = (...names) => names.includes(screen())
/**
 * 화면에서만 쓰는 상태: 고른 곳, 진격 경로, 병력, 고른 행동.
 * placing은 새 비행단을 지을 곳을 고르는 중인지, kind는 직접 고른 편대 종류(없으면 가장 알맞은 것), act는 고른 곳에 열어 둔 창(march, strike, shell, missile, link, station. 없으면 지역 정보), aim은 칠 것(station이면 통신소, 없으면 병력), to는 이을 통신소의 자리, target은 육로 공격 창을 연 상대 지역,
 * joint는 합동 공격을 고르는 중일 때의 { to, out }(out은 뺀 부대), dropping은 작전 중에 남은 충원을 놓는 중인지, order는 연구 화면의 순서, began은 지금 차례가 시작된 때, arrive는 내 턴이 막 시작됐는지다.
 * note는 잘못되었거나 나쁜 소식, done은 방금 한 일로 달라진 것, kept는 내 턴을 마칠 때 통제하던 곳, cause는 그 뒤 통신이 가장 많이 끊긴 까닭, heal은 턴이 시작될 때 권하는 통신 공사, net은 통신망 전체를 보는 중인지, plot은 시작할 때 수도와 함께 차지한 땅의 수, fresh는 턴이 시작될 때 통신이 돌아온 일과 그 앞까지의 소식, fall은 빼앗겨서 그 세력을 지게 한 마지막 수도를 문장의 주어로 적은 것이다.
 */
const ui = { sel: null, path: null, troops: 1, fill: 100, action: null, moving: false, filling: false, placing: false, kind: null, act: null, aim: null, to: null, target: null, joint: null, dropping: false, order: null, began: 0, panel: false, note: '', done: '', news: '', lost: [], kept: new Set(), cause: null, heal: null, net: false, plot: 0, fresh: null, fall: '', hurry: false, home: null, arrive: false }
const clear = () => Object.assign(ui, { sel: null, path: null, action: null, moving: false, filling: false, placing: false, kind: null, act: null, aim: null, to: null, target: null, joint: null, dropping: false, note: '' })

map = createMap($('map'), {
  onTap: (i, how) => at('edit') ? editor.tap(i, how) : at('maps') ? null : tap(i), onTrace: step => at('edit') ? editor.trace(step) : trace(step),
  canTrace: i => at('edit') ? editor.canTrace(i) : myTurn() && view.phase === 'ops' && !ui.panel && held()[me].has(i) && movable(ctx, view, i) > 0,
  onFocus: i => { if (at('setup', 'game')) $('map').setAttribute('aria-description', describe(i)) }
})
painted = ''

const node = i => ctx.map.nodes[i]
/** 시나리오는 맵이 정한 색을 쓰고, 자유 대전은 내가 고른 색부터 차례로 나눈다. */
const color = seat => ctx.scenario?.factions[seat].color ?? COLORS[(seat + (ctx.scenario ? 0 : COLORS.indexOf(settings.color))) % COLORS.length]
const title = seat => ctx.scenario ? view.seats[seat].name : seat === me ? '나' : colorName[color(seat)]
const seatStyle = c => `--seat: ${mapColors(seeds[c], dark()).seats[c].strong}`
const myTurn = () => !!host && view.turn === me && view.phase !== 'over'
let heldFor = null, heldMap = null
const held = () => { if (heldFor !== view) { heldFor = view; heldMap = commandMap(ctx, view) } return heldMap }
const landCount = seat => [...held()[seat]].filter(i => !node(i).sea).length
/** 샌드박스로 하는 중인지 */
const free = () => isFree(view, me)
const goal = () => Math.ceil(ctx.map.land.length * ctx.rules.victory.share)

// ── 진행 ────────────────────────────────────────────────

/** 내 자리와 세력 수에 따라 달라지는 설정까지 채운다. 후공이면 내 다음 자리부터 움직여 내가 마지막이 된다. */
function options(scenario) {
  const count = scenario ? scenario.factions.length : settings.rivals + 1
  me = scenario ? Math.min(settings.seat, count - 1) : 0
  return { tech: settings.tech, air: settings.air, scenario: scenario?.id ?? false, first: settings.first ? me : (me + 1) % count, sandbox: settings.sandbox ? me : null }
}

function preview(scenario = settings.scenario ? pickScenario(doc.map, settings.story) : null) {
  host = null
  ctx = createContext({ map: doc.map, rules, options: options(scenario) })
  view = createGame(ctx, ctx.scenario ? {} : { seats: settings.rivals + 1 })
}

/** 맵과 규칙이 그대로이고 하던 시나리오가 맵에 남아 있어야 이어할 수 있다. */
const resumable = state => state?.format === FORMAT && state.map === `${doc.map.id}@${doc.map.rev}` && state.rules === rules.id && (typeof state.options?.scenario !== 'string' || !!doc.map.scenarios?.some(s => s.id === state.options.scenario))

/** 미리 본 그대로 시작한다. */
function start(saved, test = false) {
  trial = test
  // 자유 대전의 세력 색은 내가 고른 색에서 정해지므로 저장한 판의 색으로 돌린다.
  if (saved) { me = saved.me; settings.color = saved.color ?? settings.color }
  const count = saved ? saved.game.seats.length : view.seats.length, level = rivalLevel()
  host = new Host({ map: doc.map, rules, options: ctx.options, seed: Date.now() >>> 0, saved: saved?.game, seats: Array.from({ length: count }, (_, i) => i === me ? 'human' : level) })
  ctx = host.ctx
  clear()
  Object.assign(ui, { panel: false, news: '', lost: [], cause: null, heal: null, net: false, plot: 0, fall: '', hurry: false, home: null, arrive: false })
  host.join(me, receive)
  ui.kept = held()[me]
  prepare()
  document.body.dataset.screen = 'game'
  render()
  const home = view.seats[me].capital
  requestAnimationFrame(() => { inset(); home === null ? map.fit({ smooth: true }) : map.frame([home, ...ctx.map.near[home].keys()].filter(i => !node(i).sea)) })
  loop()
}

/** 상대 한 세력의 차례를 보여 주는 가장 긴 시간(ms) */
const PACE = 3600
function loop() {
  clearTimeout(timer)
  if (!host || view.phase === 'over' || myTurn()) {
    ui.hurry = false
    if (host && view.phase === 'over') requestAnimationFrame(() => { inset(); map.fit({ smooth: true }) })
    if (host && !trial) store.set('hop-save', view.phase === 'over' ? null : { me, color: settings.color, game: host.save() })
    render()
    // 상대 차례 동안 지도를 옮겼어도 내 턴에 고른 곳이 보이게 한다.
    if (ui.arrive && host && ui.sel !== null) requestAnimationFrame(() => { inset(); if (ui.sel !== null) map.reveal(ui.sel) })
    ui.arrive = false
    return
  }
  // 하나씩 보여 주되 갈수록 빨라져서 한 세력의 차례가 PACE를 넘지 않는다.
  const now = performance.now(), left = PACE - (now - ui.began), fast = ui.hurry || left < 300, seat = view.turn
  let wait = 0
  do { ui.wait = 60; if (!host.tick()) break; wait = ui.wait } while (fast && performance.now() < now + 24 && !myTurn() && (ui.hurry || view.turn === seat))
  render()
  timer = setTimeout(loop, fast ? 0 : Math.min(wait, left / 6))
}

function receive(msg) {
  seq = msg.seq
  if (msg.t === 'reject') { ui.note = msg.reason; return render() }
  view = msg.view
  for (const e of msg.events ?? []) happen(e)
}

function send(cmd) {
  const before = seq
  ui.done = ''
  if (cmd.type === 'end') ui.kept = held()[me]
  host.receive(me, { t: 'cmd', seq, cmd })
  if (seq === before) return
  const done = ui.done
  if (cmd.type === 'deploy') ui.home = cmd.region
  if (cmd.type === 'research') ui.action = null
  // 치고 난 뒤에는 보던 것을 그대로 두고 결과만 새로 보여 준다.
  else if (['strike', 'shell', 'missile'].includes(cmd.type)) ui.note = ''
  // 더 지을 비행단이 남았으면 이어서 고른다.
  else if (cmd.type === 'base' && view.seats[me].unbuilt) { clear(); ui.placing = true }
  else { const keep = ['deploy', 'base', 'wings', 'troops', 'take', 'work'].includes(cmd.type) ? ui.sel : null; clear(); ui.sel = keep; prepare(); if (cmd.type === 'work') ui.sel = keep }
  ui.done = done
  loop()
}

/** 통신소를 친 결과 */
const smash = e => e.station.broken ? `${josa(postName(e.to), '을', '를')} 부쉈습니다` : `${postName(e.to)}에 피해를 주었습니다. ${toll(e.station)}`
/** 통신소에 쌓인 피해 */
const toll = ({ total, need }) => `피해 ${num(total)}/${num(need)}`

/** 내 턴이 시작될 때의 좋은 소식. 나쁜 소식이 있으면 그 뒤에 붙인다. */
function report(text) { const key = ui.note ? 'note' : 'done'; ui[key] = [ui[key], text].filter(Boolean).join('. ') }

/** 턴이 시작될 때 통신이 돌아온 일. 까닭이 여럿이면 한 문장으로 합쳐 돌아온 땅의 수만 적는다. */
function restored(back, text) {
  const { note, done, list } = ui.fresh
  if (text) list.push({ back, text })
  Object.assign(ui, { note, done })
  const gains = list.filter(x => x.back), all = gains.length > 1 ? `${gains.reduce((n, x) => n + x.back, 0)}곳의 통신이 돌아왔습니다` : (gains[0] ?? list[0])?.text
  if (all) report(all)
}

/** 사건을 한 줄 소식과 지도 효과로 바꾼다. */
function happen(e) {
  const who = e.seat === undefined ? '' : josa(title(e.seat), '이', '가').replace(/^나가$/, '내가'), place = i => node(i).name
  const tell = (text, wait = 700) => { ui.news = text; ui.wait = Math.max(ui.wait ?? 0, wait) }
  if (e.type === 'turn') ui.began = performance.now()
  if (e.type === 'turn' && e.seat === me) {
    // 남북에 이름이 같은 곳이 있다. 겹치는 이름은 한 번만 쓰고 수로 알린다.
    const count = ui.lost.length, names = [...new Set(ui.lost.map(place))]
    ui.note = !count ? '' : count > 3 || names.length < count ? `${names.slice(0, 2).join(', ')} 등 ${count}곳을 빼앗겼습니다` : `${josa(names.join(', '), '을', '를')} 빼앗겼습니다`
    // 끊긴 뒤에 더 빼앗기거나 수도가 옮겨 갈 수 있으므로 지금 남은 수를 센다. 새 수도를 고를 때는 따로 안내한다.
    const cut = view.seats[me].capital === null ? 0 : [...ui.kept].filter(i => view.owner[i] === me && !node(i).sea && !held()[me].has(i)).length
    // 수도를 빼앗기면 바로 지는 동안에는 턴마다 다시 알린다.
    const more = doomed(ctx, view, me) ? severance() : cut ? `${ui.cause ? `${ui.cause.text} ` : ''}${cut}곳의 통신이 끊겼습니다` : ''
    if (more) ui.note = `${ui.note && `${ui.note}. `}${more}`
    ui.cause = null
    ui.lost = []
    ui.arrive = true
    prepare()
    ui.heal = more ? repairs()[0] ?? null : null
    if (ui.plot) report(`수도 둘레의 ${ui.plot}곳을 함께 차지했습니다`)
    ui.plot = 0
    ui.fresh = { note: ui.note, done: ui.done, list: [] }
  } else if (e.type === 'battle') {
    if (!ui.hurry) map.bump(e.to)
    tell(e.win ? `${who} ${josa(place(e.to), '을', '를')} 점령했습니다` : `${who} ${place(e.to)} 공격에 실패했습니다`)
    if (e.def === me && e.win && !ui.lost.includes(e.to)) ui.lost.push(e.to)
    if (e.seat === me && e.win) ui.lost = ui.lost.filter(i => i !== e.to)
  } else if (e.type === 'strike') {
    if (!ui.hurry) for (const { at } of e.hits) map.bump(at)
    const [hit] = e.hits
    tell(e.station ? smash(e) : hit ? `${who} ${josa(place(e.to), '을', '를')} 폭격했습니다. ${damage(hit)}` : `${josa(title(e.duel?.seat ?? view.owner[e.to]), '이', '가').replace(/^나가$/, '내가')} ${place(e.to)}에서 상대 편대를 모두 격추했습니다`, 450)
  } else if (e.type === 'shell' || e.type === 'missile') {
    if (!ui.hurry) map.bump(e.to)
    tell(`${who} ${josa(place(e.to), '을', '를')} ${e.type === 'shell' ? '포격했습니다' : '미사일로 쳤습니다'}. ${e.station ? smash(e) : damage(e.hit)}`, 450)
  } else if (e.type === 'capital-lost') tell(`${who} 수도를 잃었습니다. 남은 부대는 제자리만 지킵니다`, 1500)
  else if (e.type === 'severed') {
    const mine = e.by === me, name = e.region === null || e.region === undefined ? '' : view.relay?.up[e.region] || view.relay?.ruin[e.region] ? postName(e.region) : place(e.region)
    const peak = name.replace(/ 통신소$/, ''), why = !name || e.how === 'jam' ? `전자전${mine ? '으로' : '에'}` : e.how === 'broken' ? mine ? `${josa(name, '을', '를')} 부숴` : `${josa(name, '이', '가')} 부서져` : `${josa(peak, '을', '를')} ${mine ? '빼앗아' : '빼앗겨'}`
    const text = `${why} ${e.seat === me ? '' : `${title(e.seat)} `}${e.count}곳의 통신${mine ? '을 끊었습니다' : '이 끊겼습니다'}`
    if (e.seat === me && !(ui.cause?.count >= e.count)) ui.cause = { text: why, count: e.count }
    if (e.by === me) ui.done = text
    tell(text, 1500)
  } else if (e.type === 'relocated') tell(`${who} 임시 수도 ${josa(place(e.region), '으로', '로')} 옮겼습니다`, 1200)
  else if (e.type === 'work') tell(`${who} 통신 공사를 시작했습니다`, 450)
  else if (e.type === 'work-end' && e.seat === me) {
    if (e.done) restored(e.back, e.back ? `통신 공사가 끝나 ${e.back}곳의 통신이 돌아왔습니다` : '통신 공사가 끝났습니다')
    else { ui.fresh.note = [ui.fresh.note, `${josa(node(e.work.region ?? e.work.from).name, '은', '는')} 통신 공사를 마치지 못했습니다`].filter(Boolean).join('. '); restored() }
  }
  // 돌아온 땅이 없으면 거의 턴마다 나오는 소식이라 알리지 않는다. 처음 차지한 땅의 통신소가 이어진 것도 그렇다.
  else if (e.type === 'joined' && e.seat === me && e.back && view.round > 1) restored(e.back, `빼앗은 통신소 ${e.count}곳이 이어져 ${e.back}곳의 통신이 돌아왔습니다`)
  else if (e.type === 'claim' && e.seat === me) ui.plot = e.regions.length
  else if (e.type === 'bridge') tell(`${josa(ctx.map.bridges[e.bridge].name, '이', '가')} ${e.up ? '복구됐습니다' : '끊겼습니다'}`, 900)
  else if (e.type === 'research') tell(`${who} ${ctx.rules.tech[e.tech].name} ${e.level}단계를 연구했습니다`, 500)
  else if (e.type === 'pick') tell(`${who} ${place(e.region)}에서 시작합니다`, 450)
}

// ── 고르기 ──────────────────────────────────────────────

/** 단계가 바뀌면 자연스러운 첫 선택과 병력을 채운다. */
function prepare() {
  ui.path = ui.action = null
  ui.moving = ui.filling = ui.placing = ui.dropping = false
  ui.act = ui.aim = ui.to = ui.target = ui.kind = ui.joint = ui.heal = null
  ui.done = ''
  if (!myTurn()) return
  if (view.phase === 'deploy') {
    if (ui.sel === null || !held()[me].has(ui.sel)) ui.sel = held()[me].has(ui.home) ? ui.home : view.seats[me].capital
    ui.troops = view.seats[me].pool
  } else if (ui.sel !== null) ui.troops = movable(ctx, view, ui.sel)
}

function tap(i) {
  if (!host) {
    // 시작 화면에서는 지도에서 바로 편을 고른다.
    if (ctx.scenario && i !== null && view.owner[i] !== NEUTRAL && view.owner[i] !== me) choose('seat', view.owner[i])
    return
  }
  ui.note = ''
  ui.panel = false
  const own = i !== null && view.owner[i] === me, from = ui.sel
  if (i === null) clear()
  // 병력을 바꾸는 동안에는 다른 곳을 눌러도 그대로 이어서 바꾼다.
  else if (ui.filling && i !== from) Object.assign(ui, { sel: i, action: null, filling: canFill(ctx, view, me, i) })
  else if (ui.placing) steer(i)
  else if (ui.joint && joiners(ctx, view, me, ui.joint.to, held()[me]).some(x => x.at === i)) ui.joint.out = ui.joint.out.includes(i) ? ui.joint.out.filter(x => x !== i) : [...ui.joint.out, i]
  // 육로 공격 창에서는 지도에서도 출발지를 바꾼다.
  else if (ui.act === 'march' && origins(ui.target).has(i)) depart(i)
  else if (ui.act === 'link' && targets(from).some(x => regionOf(ctx, x.to) === i)) ui.to = targets(from).find(x => regionOf(ctx, x.to) === i).to
  // 창을 열어 둔 곳을 다시 누르면 지역 정보로 돌아간다.
  else if (ui.act && i === (ui.target ?? from)) back()
  // 친 곳을 보다가 내 부대를 누르면 그 부대로 들어가는 길을 바로 보여 준다.
  else if (own && FIRES.includes(ui.act) && routes(ctx, view, me, i).has(from)) { ui.sel = i; ui.act = null; aim(from) }
  else if (ui.act !== 'march' && myTurn() && view.phase === 'ops' && from !== null && i !== from && held()[me].has(from) && (!own || ui.moving)) aim(i)
  else {
    ui.sel = i === from ? null : i
    prepare()
    // 배치할 때도 다른 지역의 정보는 볼 수 있다. 배치할 곳만 저절로 고른다.
    if (i !== from && myTurn() && view.phase === 'deploy') ui.sel = i
  }
  render()
  if (i !== null) map.reveal(i)
}

/** 열어 둔 창을 닫고 지역 정보로 돌아간다. 닫을 창이 없으면 고른 것을 푼다. */
function back() {
  const { target } = ui
  ui.note = ''
  if (ui.panel) ui.panel = false
  // 내 부대부터 골라 길을 정했으면 그 부대로 돌아간다.
  else if (!ui.act && ui.path) ui.path = null
  else if (ui.act || ui.action || ui.joint || ui.moving || ui.filling || ui.dropping || ui.placing) { const at = target ?? ui.sel; ui.sel = at; prepare(); ui.sel = at }
  else clear()
}

// ── 비행단 ──────────────────────────────────────────────

const base = i => canBase(ctx, view, me, i, held()[me])
/** 비행단을 새로 지을 수 있는 곳 */
const vacant = i => base(i) && !wingAt(view, me, i)
/** 비행단을 지을 곳을 고르는 동안 다른 곳을 눌렀을 때 */
function steer(i) {
  if (vacant(i)) ui.sel = i === ui.sel ? null : i
  else ui.note = wingAt(view, me, i) ? '비행단이 이미 있는 곳입니다' : held()[me].has(i) && !view.troops[i] ? '병력이 있는 곳에만 비행단을 지을 수 있습니다' : '비행단을 지을 수 없는 곳입니다'
}
const kindOf = id => ctx.rules.air.kinds[id]
/** 그곳을 지금 폭격하면 어떻게 되는지. 직접 고른 종류가 없으면 가장 알맞은 편대가, 가장 가까운 비행단에서 뜬다. 칠 수 없으면 null이다. */
function raidOn(to, aim = aimAt(to)) {
  if (to === null || to === undefined || !myTurn() || view.phase !== 'ops' || ui.panel) return null
  const from = k => strikers(ctx, view, me, k, to, held(), aim)[0], plan = (k, i) => strikePlan(ctx, view, me, k, i, to, held(), aim), kinds = kindsOf(ctx, view, me).filter(k => from(k) !== undefined)
  if (!kinds.length) return null
  const picked = to === ui.sel && kinds.includes(ui.kind) ? ui.kind : null
  const best = aim ? kinds.map(kind => ({ kind, from: from(kind) })).reduce((a, b) => (plan(b.kind, b.from).station?.damage ?? 0) > (plan(a.kind, a.from).station?.damage ?? 0) ? b : a) : bestStrike(ctx, view, me, to, held())
  const kind = picked ?? best.kind, at = kind === best.kind ? best.from : from(kind), { hits, duel, station } = plan(kind, at)
  return { to, kinds, kind, from: at, duel, station, hit: hits.find(h => h.at === to) ?? null, around: hits.filter(h => h.at !== to), cmd: { type: 'strike', kind, from: at, to, ...aim ? { target: aim } : {} } }
}
/** 열어 둔 창에서 고른 목표. 창 밖에서는 병력을 본다. */
const aimAt = to => ui.act && to === ui.sel ? ui.aim ?? undefined : undefined
/** 폭격할 수 없는 까닭. 아직 뜰 수 있는 가장 가까운 비행단과 가장 멀리 가는 편대를 기준으로 적는다. */
function noRaid(to) {
  const kind = kindsOf(ctx, view, me).toSorted((a, b) => strikeRange(ctx, b) - strikeRange(ctx, a))[0]
  const near = view.seats[me].wings.toSorted((a, b) => !a.ready - !b.ready || ctx.map.dist[a.at][to] - ctx.map.dist[b.at][to])[0]
  return kind && near ? strikePlan(ctx, view, me, kind, near.at, to, held(), aimAt(to)).error : '띄울 수 있는 비행단이 없습니다'
}
/** 폭격으로 줄어드는 것은 병력뿐이다. 비행기 수로 읽히지 않게 무엇이 줄었는지 적는다. */
const harm = ({ at, lost }) => `${node(at).sea ? '함대' : '지상'} 병력 ${lost}명 피해`
const damage = hit => `${harm(hit)}, ${hit.left ? `${hit.left}명 남음` : '남은 병력 없음'}`
/** 폭격에 딸린 결과를 한 줄씩 적는다. 비행기의 손실은 병력의 피해와 섞지 않는다. */
function raidRows({ kind, hit, duel, around, station }) {
  const block = hit || station ? blockOf(ctx, view, me, (hit ?? station).at, kind, held()) : 0
  return [
    ...duel && (hit || station) ? [['공중전', `우리 ${duel.lost}기, 상대 ${duel.killed}기 손실`]] : [],
    ...block ? [['상대 방공망', `피해 ${Math.round(block * 100)}% 감소`]] : [],
    ...around.length ? [[`맞닿은 ${around.length}곳`, `지상 병력 ${around.reduce((n, h) => n + h.lost, 0)}명 피해`]] : []
  ]
}

/** 포격이나 미사일로 그곳을 치면 어떻게 되는지. 할 수 없으면 null이다. 포격은 피해가 가장 큰 부대가 쏜다. */
const fires = {
  shell(to, aim) {
    const from = shellers(ctx, view, me, to, held()[me], aim)[0]
    return from === undefined ? null : { ...shellPlan(ctx, view, me, from, to, held()[me], aim), cmd: { type: 'shell', from, to, ...aim ? { target: aim } : {} } }
  },
  missile(to, aim) {
    const plan = missilePlan(ctx, view, me, to, held(), aim)
    return plan.error ? null : { ...plan, cmd: { type: 'missile', to, ...aim ? { target: aim } : {} } }
  }
}
/** 그 무기로 지금 칠 수 있는 목표. 병력이 먼저다. */
const aims = (id, to) => [undefined, ...stationError(ctx, view, me, to) ? [] : ['station']].filter(aim => id === 'strike' ? raidOn(to, aim) : fireOn(id, to, aim))
const FIRES = ['strike', 'shell', 'missile']
const FIRE = { shell: { name: '포격', icon: 'artillery', none: '더 포격할 수 있는 부대가 없습니다' }, missile: { name: '미사일', icon: 'missile', none: '이번 턴에 쏠 미사일이 없습니다' } }
const fireOn = (id, to, aim = aimAt(to)) => to === null || view.owner[to] === me || !myTurn() || view.phase !== 'ops' || ui.panel ? null : fires[id](to, aim)
/** 함께 칠 수 있는 병력. 두 부대가 안 되면 0이다. */
const together = to => { const list = view.owner[to] === me || !myTurn() || view.phase !== 'ops' ? [] : joiners(ctx, view, me, to, held()[me]); return list.length > 1 ? list.reduce((n, x) => n + x.troops, 0) : 0 }
/** 고르는 중인 합동 공격에 함께 가는 부대와 그 결과 */
function jointNow() {
  if (!ui.joint) return null
  const from = joiners(ctx, view, me, ui.joint.to, held()[me]).filter(x => !ui.joint.out.includes(x.at))
  return { to: ui.joint.to, from, troops: from.reduce((n, x) => n + x.troops, 0), ...jointPlan(ctx, view, me, ui.joint.to, from, held()) }
}
/** 아직 움직일 수 있고, 맞닿은 상대나 중립 땅으로 들어갈 수 있는 내 부대 */
let frontFor = null, frontSet = null
function front() {
  if (frontFor !== view) {
    frontFor = view
    frontSet = new Set([...held()[me]].filter(i => movable(ctx, view, i) > 0 && [...ctx.map.near[i].keys()].some(j => view.owner[j] !== me && (!node(j).sea || view.owner[j] !== NEUTRAL) && !entryError(ctx, view, me, i, j))))
  }
  return frontSet
}

/**
 * 그곳을 지금 육로로 칠 수 있는 내 부대 → 가는 길. 맞닿은 부대가 있으면 그 부대만 센다.
 * 이기는 길, 병력이 많이 남는 길 순이다.
 */
let originsFor = null, originsAt = null, originsMap = null
function origins(to) {
  if (originsFor === view && originsAt === to) return originsMap
  originsFor = view
  originsAt = to
  const { dist, near } = ctx.map, far = view.cleared.some(Boolean) ? Infinity : moveReach(ctx, view, me) + 1
  const found = !myTurn() || view.phase !== 'ops' || view.owner[to] === me ? [] : [...held()[me]].filter(i => dist[i][to] <= far && movable(ctx, view, i) > 0).flatMap(i => { const way = routes(ctx, view, me, i).get(to); return way ? [[i, way]] : [] })
  const close = found.filter(([i]) => near[to].has(i))
  return originsMap = new Map((close.length ? close : found).sort(([, a], [, b]) => b.win - a.win || a.path.length - b.path.length || b.n - a.n))
}
/** 육로 공격의 출발지를 정한다. */
function depart(i) {
  ui.sel = i
  ui.path = origins(ui.target).get(i).path
  ui.troops = movable(ctx, view, i)
}

/** 목적지를 누르면 경로를 채운다. 이미 고른 길의 다음 칸이면 이어 간다. */
function aim(i) {
  const { near } = ctx.map, from = ui.sel, last = ui.path?.at(-1)
  ui.action = null
  if (i === last) { ui.path = ui.path.length > 2 ? ui.path.slice(0, -1) : null; return }
  if (last !== undefined && near[last].has(i) && !near[from].has(i) && extend(i)) return
  const found = routes(ctx, view, me, from).get(i)
  if (found) { ui.path = found.path; ui.troops = movable(ctx, view, from) }
  else if (ui.moving) { ui.path = null; ui.note = whyNot(ctx, view, me, from, i) }
  // 들어갈 수 없는 곳이면 그곳의 정보를 보여 준다. 맞닿아 있으면 까닭도 적는다.
  else { ui.sel = i; prepare(); if (near[from].has(i) && !free()) ui.note = whyNot(ctx, view, me, from, i) }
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
  if (step?.end) return
  ui.note = ''
  if (!step) ui.path = null
  else if (step.start !== undefined) Object.assign(ui, { sel: step.start, path: [step.start], action: null, moving: false, filling: false, placing: false, kind: null, act: null, aim: null, to: null, target: null, joint: null, dropping: false, troops: movable(ctx, view, step.start) })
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

/** 고른 곳에서 할 수 있는 행동. 실행은 아래의 주 버튼이 한다. 여러 번 이어 하는 것(now)만 칩을 누르면 바로 한다. */
function actions() {
  const i = ui.sel, s = view.seats[me], list = []
  if (!myTurn() || !['deploy', 'ops'].includes(view.phase)) return list
  if (i === null) {
    if (s.unbuilt && !free()) list.push({ icon: 'wing', label: `비행단 ${s.unbuilt}개 짓기`, placing: true, at: null })
    if (repairs().length) list.push(mend(repairs()[0]))
    if (hasRelay(ctx)) list.push({ icon: 'signals', label: '통신망 보기', net: true })
    return list
  }
  if (ui.heal) list.push(mend(ui.heal))
  if (view.owner[i] !== me) {
    if (origins(i).size) list.push({ icon: 'move', label: node(i).sea ? '해상 공격' : '육로 공격', open: 'march' })
    if (together(i)) list.push({ icon: 'merge', label: '합동 공격', joint: i })
    if (aims('strike', i).length) list.push({ icon: 'wing', label: '공습', open: 'strike' })
    for (const id of Object.keys(fires)) if (aims(id, i).length) list.push({ icon: FIRE[id].icon, label: FIRE[id].name, open: id })
  }
  if (canFill(ctx, view, me, i)) list.push({ icon: 'add', label: '병력 바꾸기', filling: true, at: i })
  if (canTake(ctx, view, me, i)) { const label = `내 ${node(i).sea ? '바다' : '땅'}${node(i).sea ? '로' : '으로'} 바꾸기`; list.push({ icon: 'capital', label, verb: label, tell: '싸우지 않고 바로 차지합니다', cmd: { type: 'take', region: i }, at: i }) }
  const mine = held()[me].has(i), late = []
  const here = wingAt(view, me, i)
  if (free()) { if (here || canWing(ctx, view, me, i)) list.push({ icon: 'wing', label: here ? '비행단 빼기' : '비행단 두기', now: { type: 'wings', region: i, count: here ? 0 : 1 } }) }
  else if (s.unbuilt && vacant(i)) list.push({ icon: 'wing', label: '비행단 짓기', placing: true, at: i })
  if (view.owner[i] === me && !node(i).sea && hasRelay(ctx) && !free() && !working(i)) {
    const post = postAt(i), build = { type: 'station', region: i }
    // 새로 차지한 통신소는 저절로 이어지므로 맨 뒤에 둔다.
    if (post?.up) { if (post.linked !== 'capital') (joining(view, i) ? late : list).push({ icon: 'build', label: '다시 잇기', open: 'link' }) }
    // 지을 수 없어도 끊긴 곳에서는 창을 열어 까닭을 알 수 있게 한다.
    else if (node(i).peak && (!mine || !workError(ctx, view, me, build))) list.push({ icon: 'build', label: post ? '통신소 다시 세우기' : '통신소 짓기', open: 'station' })
  }
  if (view.phase === 'deploy' && perk(ctx, view, me, 'forward')) list.push({ icon: 'hold', label: '배치 미루기', now: { type: 'hold' } })
  if (view.phase !== 'ops') return [...list, ...late]
  if (mine && s.pool) list.push({ icon: 'add', label: `충원 ${s.pool}명 배치`, dropping: true, at: i })
  if (mine && movable(ctx, view, i) > 0 && [...ctx.map.near[i].keys()].some(j => view.owner[j] === me)) list.push({ icon: 'move', label: '병력 옮기기', moving: true })
  if (mine && !node(i).sea && i !== s.capital && i !== s.standby) list.push({ icon: 'standby', label: '임시 수도로 지정', verb: '임시 수도로 지정', tell: '수도를 잃으면 이곳으로 옮깁니다. 통신이 끊긴 땅이 더 많으면 옮기지 못하고 집니다', cmd: { type: 'standby', region: i }, op: true })
  const busy = free() ? '' : '. 맡은 부대는 이번 턴에 더 움직이지 못합니다'
  ctx.map.bridges.forEach((b, k) => {
    if (!b.ends.includes(i) || bridgeError(ctx, view, me, b.ends)) return
    if (view.bridges[k].up) list.push({ icon: 'cut', label: `${b.name} 폭파`, title: `${b.name} 폭파`, verb: '다리 폭파', tell: `복구할 때까지 보병만 건널 수 있습니다${busy}`, cmd: { type: 'demolish', link: b.ends }, op: true })
    else if (view.bridges[k].by === null) list.push({ icon: 'build', label: `${b.name} 복구`, title: `${b.name} 복구`, verb: '다리 복구', tell: free() ? '기갑도 바로 건널 수 있습니다' : `${ctx.rules.bridge.rebuildTurns}턴 뒤 기갑도 건널 수 있습니다${busy}`, cmd: { type: 'rebuild', link: b.ends }, op: true })
  })
  return [...list, ...late]
}

// ── 그리기 ──────────────────────────────────────────────

const parts = ['tags', 'setup', 'techs', 'steps', 'chips', 'aside', 'main', 'seats', 'tabs', 'maps', 'undo', 'redo', 'quit']

function render() {
  const before = $('panel').offsetHeight
  for (const id of parts) show(id, false)
  // 숫자 칸은 잠깐이라도 감추면 치던 커서를 잃을 수 있어, 다 그린 뒤에 쓰지 않을 때만 감춘다.
  counting = false
  if (at('edit', 'maps')) {
    paint(settings.color)
    const page = at('edit') ? editor : shelf
    for (const id of at('edit') ? ['quit', 'tabs', 'undo', 'redo'] : ['quit']) show(id, true)
    $('round').textContent = at('edit') ? '맵 편집' : 'HoP'
    map.draw(page.picture())
    page.draw()
  } else {
    paint(color(me))
    show('form', false)
    const plan = ui.path?.length > 1 ? marchPlan(ctx, view, me, ui.path, ui.troops, held()) : null
    map.draw(picture(plan?.steps))
    for (const id of ['seats', 'quit']) show(id, !!host)
    $('round').textContent = host ? `${view.round}라운드` : 'HoP'
    if (host) { drawSeats(); drawGame(plan?.steps) } else drawSetup()
  }
  show('amount', counting)
  document.body.toggleAttribute('data-panel', ui.panel)
  // 눕힌 휴대폰에서 숫자 칸이 가려지지 않게 덜 급한 것부터 접는다.
  document.body.toggleAttribute('data-tight', at('game') && (counting || ui.sel !== null && view.seats.length > 2))
  document.body.toggleAttribute('data-news', at('game') && counting && !!ui.note)
  credit()
  // 휴대폰의 시트는 높이가 바뀔 때 미끄러지듯 따라간다.
  const by = $('panel').offsetHeight - before
  if (by && before && narrow.matches && !still()) $('panel').animate({ transform: [`translateY(${by}px)`, 'none'] }, { duration: 420, easing: 'cubic-bezier(.05, .7, .1, 1)' })
}

const wingOn = i => view.owner[i] === NEUTRAL ? null : wingAt(view, view.owner[i], i)
/** 그곳의 비행단을 운용할 수 없는 까닭. 비행단이 없거나 운용할 수 있으면 null이다. */
const idle = i => wingOn(i) ? wingError(ctx, view, view.owner[i], i, held()[view.owner[i]]) : null
const describe = i => {
  const o = view.owner[i], seat = o === NEUTRAL ? null : view.seats[o], n = node(i)
  return [n.name, seat ? title(o) : n.sea ? '빈 바다' : '중립', n.sea && !seat ? '' : `병력 ${view.troops[i]}명`, seat?.capital === i ? '수도' : seat?.standby === i ? '임시 수도' : '', seat && view.phase !== 'pick' && !held()[o].has(i) ? '통신 끊김' : '', idle(i) ?? (wingOn(i) ? '비행단' : '')].filter(Boolean).join(', ')
}

/** 고른 곳에서 시작하면 함께 차지할 땅 */
const plot = () => new Set(myTurn() && view.phase === 'pick' && ui.sel !== null && !node(ui.sel).sea && view.owner[ui.sel] === NEUTRAL ? startLand(ctx, view, me, ui.sel) : [])

function picture(steps) {
  const around = plot()
  const s = view.seats, source = myTurn() && view.phase === 'ops' && ui.sel !== null && held()[me].has(ui.sel) && !ui.panel && !ui.placing && !ui.filling && !ui.dropping
  const open = source && !steps ? routes(ctx, view, me, ui.sel) : null, results = new Map((steps ?? []).map(x => [x.to, x]))
  // 비행단을 지을 때는 지을 수 없는 곳을, 지을 곳을 정했으면 거기서 폭격할 수 없는 곳을 흐리게 한다.
  const { placing } = ui, range = placing && farthest()
  const away = i => placing && !node(i).sea && (ui.sel === null ? !vacant(i) : ctx.map.dist[ui.sel][i] > range)
  // 멀리서 볼 때는 병력이 많은 곳만 숫자를 쓴다.
  const large = view.troops.map((t, i) => node(i).sea || view.owner[i] === NEUTRAL ? 0 : t).sort((a, b) => b - a)[12] ?? 0
  const ready = view.phase === 'ops' && myTurn() ? front() : null, raid = ui.act === 'strike' && raidOn(ui.sel)
  // 열어 둔 창의 공격을 화살표로 그린다. 합동 공격은 부대마다 하나씩이다.
  const joint = jointNow(), lead = Object.hasOwn(fires, ui.act) ? fireOn(ui.act, ui.sel) : null, starts = ui.act === 'march' ? origins(ui.target) : null
  const bombed = new Set(joint ? joint.from.map(x => x.at) : raid ? raid.around.map(h => h.at) : [])
  const sent = new Map(joint?.from.map(x => [x.at, x.troops])), last = steps && ui.path.at(-1), sails = steps && carried(steps)
  const paths = joint ? joint.from.map(x => ({ nodes: [x.at, joint.to], lose: !joint.win }))
    : steps ? [{ nodes: ui.path, lose: steps.length < ui.path.length - 1 || !steps.at(-1).win }]
      : raid ? [{ nodes: [raid.cmd.from, ui.sel], lose: false }] : lead ? [{ nodes: [lead.from, ui.sel], lose: false }] : []
  const nodes = view.owner.map((o, i) => {
    const result = results.get(i), seat = o === NEUTRAL ? null : s[o]
    const role = joint && i === joint.to ? joint.win ? 'win' : 'lose' : i === ui.sel ? 'from' : placing && node(i).sea && vacant(i) ? 'open' : result && !result.own ? (result.win ? 'win' : 'lose') : open?.has(i) && (view.owner[i] !== me || ui.moving) ? 'open' : result ? 'via' : starts?.has(i) ? 'open' : ''
    return {
      // 미리 볼 때는 결과를 그대로 그린다. 이기는 칸은 이미 내 땅이고 숫자는 남을 병력이다.
      color: role === 'win' || around.has(i) ? color(me) : seat && color(o), role, far: away(i) || !!open && !role && o !== me && !node(i).sea,
      troops: joint && i === joint.to ? joint.win ? joint.stay : view.troops[i] - (joint.lost?.[1] ?? 0) : sent.has(i) ? view.troops[i] - sent.get(i) : steps && role === 'from' ? view.troops[i] - ui.troops : role === 'win' ? result.stay : role === 'lose' ? view.troops[i] - result.lost[1] : result?.own ? view.troops[i] + result.stay : view.troops[i],
      quiet: !result && view.troops[i] === ctx.rules.march.garrison,
      loose: around.has(i) ? true : seat && role !== 'win' ? !held()[o].has(i) && view.phase !== 'pick' : false, major: !!seat && view.troops[i] > Math.max(4, large),
      capital: seat?.capital === i && role !== 'win', standby: seat?.standby === i && role !== 'win',
      wings: sails ? +(i === last || i !== ui.sel && !!wingOn(i)) : wingOn(i) ? 1 : 0, bombed: bombed.has(i), flown: myTurn() && o === me && !wingOn(i)?.ready || !!idle(i), rest: !!ready && o === me && !role && !ready.has(i), cleared: myTurn() && !!view.cleared[i] && role !== 'win'
    }
  })
  return { nodes, fast: ui.hurry, bridges: view.bridges.map(b => ({ up: b.up, fixing: b.by !== null })), paths, net: hasRelay(ctx) ? net() : null }
}

// ── 통신 ────────────────────────────────────────────────

/** 상태가 바뀔 때까지 다시 세지 않는다. */
const known = make => { let at = null, all = null; return key => { if (at !== view) { at = view; all = new Map() } if (!all.has(key)) all.set(key, make(key)); return all.get(key) } }
const posts = known(seat => stations(ctx, view, seat)), lines = known(seat => circuits(ctx, view, seat)), targets = known(i => linkTargets(ctx, view, me, i)), mended = known(() => worksFor(ctx, view, me).filter(x => x.back > 0))
const repairs = () => myTurn() && ['deploy', 'ops'].includes(view.phase) ? mended(0) : []
const mend = ({ work, back }) => ({ icon: 'build', label: `${back}곳 통신 되살리기`, mend: work })
const working = i => view.seats[me].works?.some(w => (w.region ?? w.from) === i)
/** 산 통신소의 이름. 산의 이름을 모르면 지역 이름으로 부른다. */
const postName = i => `${node(i).peak?.name ?? node(i).name} 통신소`
const KINDS = { capital: '수도', standby: '임시 수도', corps: '군단 통신소', wing: '비행단 통신소' }
const siteName = site => { const i = regionOf(ctx, site); return site === i ? postName(i) : KINDS[posts(view.owner[i]).find(x => x.site === site)?.kind] ?? node(i).name }
/** 그 지역의 산 통신소. 없으면 undefined다. */
const postAt = i => view.owner[i] === NEUTRAL ? undefined : posts(view.owner[i]).find(x => x.site === i)

/** 지도에 그릴 통신소와 회선. 회선은 통신망을 보거나, 통신소나 끊긴 곳을 고르거나, 공사를 정할 때만 그린다. */
function net() {
  const at = site => siteAt(ctx.map, site), wire = ({ a, b, live }) => ({ a: at(a), b: at(b), cut: !live }), i = ui.sel, o = i === null ? NEUTRAL : view.owner[i], count = new Map(), spots = []
  // 거점은 다른 통신소와 셋 이상 이어진 곳이다. 군단과 비행단으로 가는 회선은 세지 않는다.
  const relays = site => { const k = regionOf(ctx, site), s = view.seats[view.owner[k]]; return site === k || k === s.capital || k === s.standby }
  view.seats.forEach((s, seat) => { for (const { a, b, live } of lines(seat)) if (live && relays(a) && relays(b)) for (const x of [a, b]) count.set(x, (count.get(x) ?? 0) + 1) })
  const goal = ui.act === 'link' && ui.to !== null ? regionOf(ctx, ui.to) : null
  view.owner.forEach((seat, k) => { const post = postAt(k); if (post || seat === NEUTRAL && view.relay.up[k]) spots.push({ i: k, major: count.get(k) >= 3, cut: !post?.linked, picked: k === goal || k === i && !!post?.linked }) })
  const span = ({ to, km }, cut) => ({ a: at(i), b: at(to), cut, text: `${Math.round(km)}km` })
  const wires = ui.act === 'link' ? targets(i).slice(0, SHOWN).map(x => span(x, x.to !== ui.to)) : ui.act === 'station' ? stationLinks(ctx, view, me, i).map(x => span(x, false))
    : i === null ? ui.net ? lines(me).map(wire) : [] : o === NEUTRAL || ui.path || !postAt(i) && held()[o].has(i) ? [] : trunk(o, i).map(wire)
  return { posts: spots, wires }
}
/** 그곳의 통신소에 닿은 회선과, 거기서 수도나 임시 수도까지 가는 줄기 */
function trunk(seat, i) {
  const all = lines(seat), start = view.relay.up[i] ? i : view.relay.serve[i], goals = new Set(posts(seat).filter(x => ['capital', 'standby'].includes(x.kind)).map(x => x.site)), found = new Set(all.filter(l => l.a === start || l.b === start)), from = new Map([[start, null]])
  for (const x of from.keys()) {
    if (goals.has(x)) { for (let at = x; from.get(at); at = from.get(at).back) found.add(from.get(at).line); break }
    for (const line of all) if (line.live && (line.a === x || line.b === x)) { const y = line.a === x ? line.b : line.a; if (!from.has(y)) from.set(y, { back: x, line }) }
  }
  return [...found]
}
/** 공사 창에 보일 후보의 수 */
const SHOWN = 6
/** 통신소를 짓거나 잇는 창. 다음 턴에 되살아나는 곳의 수나, 할 수 없는 까닭을 적는다. */
function drawWork(i) {
  const link = ui.act === 'link', list = link ? targets(i) : [], pick = list.find(x => x.to === ui.to), work = link ? { type: 'link', from: i, to: ui.to } : { type: 'station', region: i }
  const error = link ? pick ? null : farLine(i) : workError(ctx, view, me, work), gain = error ? 0 : link ? pick.back : workGain(ctx, view, me, work), ruin = view.relay.ruin[i]
  head(`${postName(i)} ${link ? '다시 잇기' : ruin ? '다시 세우기' : '짓기'}`, ...ui.note ? [ui.note, true] : [error ?? (gain > 0 ? `${gain}곳의 통신이 다음 턴에 돌아옵니다` : '다음 턴에 끝납니다. 통신이 돌아오는 곳은 없습니다'), !!error])
  if (list.length > 1) form([{ id: 'to', type: 'chips', items: list.slice(0, SHOWN).map(x => ({ label: `${siteName(x.to).replace(/ 통신소$/, '')} ${Math.round(x.km)}km`, on: x.to === ui.to, run: () => { ui.to = x.to; render(); map.reveal(regionOf(ctx, x.to)) } })) }])
  aside({ label: '뒤로', run: () => { back(); render() } })
  main({ label: link ? '잇기' : ruin ? '다시 세우기' : '짓기', off: !!error, run: () => send({ type: 'work', work }) })
}
/** 이을 곳이 없는 까닭. 가장 가까운 이어진 통신소를 들어 적는다. */
function farLine(i) {
  const near = posts(me).filter(x => x.linked && ['mountain', 'capital', 'standby'].includes(x.kind)).sort((a, b) => siteGap(ctx.map, i, a.site) - siteGap(ctx.map, i, b.site))[0]
  if (!near) return '이을 수 있는 통신소가 없습니다'
  const error = workError(ctx, view, me, { type: 'link', from: i, to: near.site }) ?? '이을 수 있는 통신소가 없습니다'
  return /^\d/.test(error) ? `가장 가까운 ${josa(siteName(near.site), '이', '가')} ${error}` : error
}

/** 이 항해에 항모의 비행단이 함께 가는지 */
const carried = steps => { const to = ui.path.at(-1), end = steps.at(-1); return node(ui.sel).sea && !!wingAt(view, me, ui.sel) && end.to === to && end.win && node(to).sea && node(to).allow.includes('carrier') && !wingAt(view, me, to) }

/** 세력별로 통제하는 지역 수. 지금 차례인 세력이 짙게 보인다. */
function drawSeats() {
  const list = view.seats.map((s, i) => ({ seat: i, name: title(i) + (i === me && ctx.scenario ? ' (나)' : ''), count: landCount(i), now: view.turn === i && view.phase !== 'over', out: !s.alive }))
  if ($('seats').childElementCount !== list.length) $('seats').innerHTML = '<li><span></span><i></i></li>'.repeat(list.length)
  list.forEach(({ seat, name, count, now, out }, k) => {
    const li = $('seats').children[k]
    li.className = `${now ? 'now' : ''}${out ? ' out' : ''}`
    li.style = seatStyle(color(seat))
    li.children[0].textContent = name
    li.children[1].textContent = count
    if (now && narrow.matches && $('seats').scrollWidth > innerWidth) $('seats').scrollTo({ left: li.offsetLeft - innerWidth / 2 + li.offsetWidth / 2, behavior: still() ? 'auto' : 'smooth' })
  })
}

function drawSetup() {
  const saved = store.get('hop-save'), list = doc.map.scenarios ?? [], many = list.length > 1
  head('새 게임')
  show('setup', true)
  show('maps', true)
  $('maps-name').textContent = doc.map.name
  for (const id of ['story', 'seat', 'color', 'rivals']) show(id, false)
  $('scenario').disabled = !list.length
  $('scenario-name').textContent = !list.length ? '이 맵에는 시나리오가 없습니다' : ctx.scenario ? many ? '' : ctx.scenario.name : '아무 데나 한 곳을 골라 시작합니다'
  for (const key of ['first', 'tech', 'air', 'sandbox']) $(key).checked = settings[key]
  $('scenario').checked = !!ctx.scenario
  $('first-name').textContent = settings.first ? '내가 먼저 움직입니다' : ctx.scenario || settings.rivals === 1 ? '상대가 먼저 움직입니다' : '내가 마지막에 움직입니다'
  if (ctx.scenario && many) pickers('story', list.map(s => [s.id, s.name]), ctx.scenario.id)
  if (ctx.scenario) group('seat', ctx.scenario.factions.map((f, i) => [i, esc(f.name)]), me)
  else {
    group('color', COLORS.map(c => [c, `<span class="sr">${colorName[c]}</span>`, seatStyle(c)]), settings.color)
    group('rivals', [1, 2, 3, 4, 5].map(n => [n, n]), settings.rivals)
  }
  const levels = [['easy', '쉬움'], ['normal', '보통'], ['hard', '어려움']]
  group('level', settings.sandbox ? [['idle', '멈춤'], ...levels] : levels, rivalLevel())
  if (resumable(saved?.game?.state)) aside({ label: '이어하기', run: () => start(saved) })
  main({ label: '시작', run: () => start() })
}

/** 빼앗으면 그 주인이 바로 지는 상대 수도인지 */
const fatal = to => { const o = view.owner[to]; return o !== NEUTRAL && o !== me && view.seats[o].capital === to && doomed(ctx, view, o) }
const ending = to => view.seats.some((s, i) => s.alive && i !== me && i !== view.owner[to]) ? `${josa(title(view.owner[to]), '이', '가')} 집니다` : '게임에서 이깁니다'
/** 그곳을 점령하면 끊기는 통신. 결과 문장 뒤에 붙인다. 여러 세력이 끊기면 가장 많이 끊기는 쪽만 적는다. */
function severs(to) {
  if (fatal(to)) return `. ${ending(to)}`
  const [most] = cutBy(ctx, view, me, to).toSorted((a, b) => b.count - a.count)
  return most ? `. ${title(most.seat)} ${most.count}곳의 통신이 끊깁니다` : ''
}

/** 그곳의 통신소를 부수면 끊기는 통신 */
function breaks(to) {
  const [most] = cutByBreak(ctx, view, me, to).toSorted((a, b) => b.count - a.count)
  return most ? `. ${title(most.seat)} ${most.count}곳의 통신이 끊깁니다` : ''
}

/** 수도를 빼앗기면 바로 지는 까닭. 수도에서 닿지 않는 땅의 수로 적는다. */
function severance() {
  const near = home(me), cut = view.owner.reduce((n, o, i) => n + (o === me && !node(i).sea), 0) - near
  return cut ? `${cut}곳이 수도와 통신이 끊겨, 수도를 빼앗기면 집니다` : '남은 땅이 수도뿐이라, 빼앗기면 집니다'
}
/** 내 수도를 골랐을 때의 경고. 빼앗겨도 지지 않으면 null이다. */
const peril = i => i === view.seats[me].capital && doomed(ctx, view, me) ? severance() : null

function drawGame(steps) {
  const s = view.seats[me], i = ui.sel, list = actions(), action = list.find(a => a.cmd && JSON.stringify(a.cmd) === ui.action)
  const note = (text, bad = false) => ui.note ? [ui.note, true] : action ? [action.tell, false] : [text, bad]
  if (view.phase === 'over') {
    const won = view.winner === me, who = josa(title(view.winner), '이', '가').replace(/^나가$/, '내가'), why = { share: `전체 지역의 ${Math.round(ctx.rules.victory.share * 100)}%를 차지했습니다`, last: '끝까지 살아남았습니다', rounds: '가장 많은 지역을 차지한 채 마지막 라운드가 끝났습니다' }[view.reason]
    head(won ? '승리했습니다' : '패배했습니다', view.reason === 'capital' && ui.fall ? `${ui.fall} 함락됐습니다` : `${who} ${why ?? '상대의 수도를 점령했습니다'}`)
    return main({ label: '처음으로', run: quit })
  }
  if (!myTurn()) {
    head(`${title(view.turn)} 차례`, ui.news || (s.alive ? '' : '탈락했습니다'))
    if (i !== null) drawTags(i)
    return aside({ label: s.alive ? '건너뛰기' : '결과 보기', run: () => { ui.hurry = true; loop() } })
  }
  if (ui.panel) return drawTechs()
  if (view.phase === 'pick' || view.phase === 'capital') {
    const first = view.phase === 'pick', ok = i !== null && (first ? !node(i).sea && view.owner[i] === NEUTRAL : canCapital(ctx, view, me, i))
    head(i === null ? (first ? '시작할 곳을 고르세요' : '새 수도를 고르세요') : node(i).name, ...note(ok || i === null ? (first ? plot().size ? `둘레 ${ctx.rules.start.land}km 안의 ${plot().size}곳을 함께 차지합니다${view.seats.some((x, k) => k !== me && x.capital === null) ? '. 상대가 가까이 오면 줄어듭니다' : ''}` : '곡창은 충원을, 산업은 연구를 빠르게 합니다' : '새 수도와 통신이 되는 부대만 움직일 수 있습니다') : first ? '비어 있는 지역만 고를 수 있습니다' : view.owner[i] === me && !node(i).sea ? '통신이 끊긴 곳은 수도로 정할 수 없습니다' : '내 지역만 고를 수 있습니다', !ok && i !== null))
    if (i !== null) drawTags(i)
    return main({ label: first ? '여기서 시작' : '수도로 정하기', off: !ok, run: () => send({ type: view.phase, region: i }) })
  }
  if (view.options.tech && !steps) aside({ label: free() ? '연구' : `연구 ${Math.floor(s.points)}점`, dot: !free() && Object.keys(ctx.rules.tech).some(t => !researchError(ctx, view, me, t)), run: () => { ui.panel = true; ui.order = null; ui.action = null; ui.note = ''; render() } })
  // 창을 열면 그 일에 필요한 것만 두고, 다른 행동은 지역 정보로 돌아가야 고를 수 있다.
  drawChips(ui.filling || ui.dropping || ui.moving || ui.act || steps || action ? [] : list)
  const undo = { label: '뒤로', run: () => { back(); render() } }
  if (['link', 'station'].includes(ui.act)) return drawWork(i)
  if (ui.placing) return drawPlacing(i)
  if (ui.joint) return drawJoint(jointNow())
  if (action) {
    head(action.title ?? node(i).name, ...note(''))
    aside(undo)
    return main({ label: action.verb, run: () => send(action.cmd) })
  }
  if (view.phase === 'deploy') {
    const ok = i !== null && held()[me].has(i)
    head(i === null ? `충원 ${s.pool}명` : node(i).name, ...note(i === null ? '배치할 지역을 고르세요' : ok ? ui.done || peril(i) || `새로 온 병력 ${s.pool}명을 배치합니다` : view.owner[i] === me ? '수도와 끊겨 병력을 배치할 수 없습니다' : '내가 통제하는 지역에만 배치할 수 있습니다'))
    if (i !== null) drawTags(i)
    if (ok) drawAmount(s.pool)
    return main({ label: ok ? `${ui.troops}명 배치` : '배치', off: !ok, run: () => send({ type: 'deploy', region: i, troops: ui.troops }) })
  }
  if (ui.filling) {
    head(node(i).name, ...note('정한 수만큼 바로 바뀝니다'))
    drawTags(i)
    drawAmount(MAX_FILL, true)
    ui.fill = ui.troops
    aside(undo)
    return main({ label: `${ui.troops}명으로 바꾸기`, run: () => send({ type: 'troops', region: i, troops: ui.troops }) })
  }
  if (ui.dropping) {
    head(node(i).name, ...note('배치한 병력은 이번 턴에 움직이지 못합니다'))
    drawTags(i)
    drawAmount(s.pool)
    aside(undo)
    return main({ label: `${ui.troops}명 배치`, run: () => send({ type: 'deploy', region: i, troops: ui.troops }) })
  }
  if (steps) {
    const end = steps.at(-1), lose = steps.length < ui.path.length - 1 || !end.win, move = steps.every(x => x.own), lost = steps.reduce((n, x) => n + x.lost[0], 0), to = node(ui.path.at(-1)).name
    head(`${node(i).name}에서 ${josa(to, '으로', '로')}`, ...note(move ? '병력을 옮깁니다' : (lose ? '점령하지 못하고 보낸 병력을 모두 잃습니다' : lost ? `병력 ${lost}명을 잃고 점령합니다` : '피해 없이 점령합니다') + (lose || move ? '' : severs(ui.path.at(-1))) + (carried(steps) ? '. 비행단도 함께 갑니다' : ''), lose && !move))
    if (ui.act && origins(ui.target).size > 1) form([{ id: 'from', type: 'chips', items: [...origins(ui.target).keys()].map(j => ({ label: `${node(j).name} ${movable(ctx, view, j)}`, on: j === i, run: () => { ui.note = ''; depart(j); render(); map.reveal(j) } })) }])
    drawSteps(steps)
    drawAmount(movable(ctx, view, i))
    aside(undo)
    return main({ label: `${ui.troops}명 ${move ? '이동' : '진격'}`, look: lose && !move ? 'danger' : '', run: () => send({ type: 'march', path: ui.path, troops: ui.troops }) })
  }
  const mine = i !== null && held()[me].has(i), ready = front().size, left = sorties(ctx, view, me)
  const end = () => main({ label: '턴 마치기', look: !free() && (ready || left) ? 'tonal' : '', run: () => send({ type: 'end' }) })
  if (i === null) {
    head(free() ? '샌드박스' : s.wings.length && kindsOf(ctx, view, me).length ? `출격 가능 ${left}편대` : '내 차례', ...note(ui.done ? ui.done : free() ? '지역을 골라 병력을 바꾸거나 내 땅으로 만들 수 있습니다' : `${ready ? `전선에서 ${ready}곳이 더 움직일 수 있습니다` : '전선의 부대가 모두 움직였습니다'}. ${s.pool ? `배치할 충원 ${s.pool}명이 남았습니다` : `${goal()}곳을 차지하면 이깁니다`}`))
    return end()
  }
  if (ui.act) {
    const strike = ui.act === 'strike', raid = strike ? raidOn(i) : null, fire = strike ? null : fireOn(ui.act, i), hit = raid?.hit ?? fire?.hit, post = raid?.station ?? fire?.station, name = FIRE[ui.act]?.name ?? '공습'
    const none = ui.aim ? (view.relay.ruin[i] ? ui.done || '통신소가 부서졌습니다' : null) ?? stationError(ctx, view, me, i) ?? (strike ? noRaid(i) : FIRE[ui.act].none) : !view.troops[i] ? `남은 병력이 없습니다${origins(i).size ? '. 육로 공격으로 피해 없이 점령할 수 있습니다' : ''}` : strike ? noRaid(i) : FIRE[ui.act].none
    const result = post ? post.broken ? `통신소가 부서집니다${breaks(i)}` : `치면 통신소 피해가 ${num(post.total)}/${num(post.need)}이 됩니다. 이번 턴에 마저 쳐야 부서집니다` : hit ? damage(hit) : raid ? `공중전: 우리 ${raid.duel.lost}기 모두 격추, 상대 ${raid.duel.killed}기 손실. 폭격하지 못합니다` : none
    const weak = !!raid && !hit && !post
    head(`${node(i).name} ${name}`, ...note(result, weak))
    form([
      ...ui.aim || !stationError(ctx, view, me, i) ? [{ id: 'aim', type: 'group', label: '목표', bare: true, items: [['', '병력'], ['station', '통신소']], value: ui.aim ?? '', set: v => { ui.aim = v || null; ui.note = ''; render() } }] : [],
      ...raid?.kinds.length > 1 ? [{ id: 'kind', type: 'group', label: '편대 종류', bare: true, items: raid.kinds.map(k => [k, esc(short(kindOf(k).name))]), value: raid.kind, set: k => { ui.kind = k; ui.note = ''; render() } }] : []
    ])
    drawRows(raid ? raidRows(raid) : (hit || post) && ui.act === 'missile' ? raidRows({ kind: 'high', hit, station: post, duel: null, around: [] }) : [])
    aside(undo)
    // 연달아 누르다가 턴이 끝나지 않도록, 더 칠 수 없으면 버튼을 끈 채로 둔다.
    return main({ label: name, look: weak ? 'danger' : '', off: !raid && !fire, run: () => send((raid ?? fire).cmd) })
  }
  if (ui.moving) {
    head(node(i).name, ...note('병력을 옮길 내 지역을 고르세요'))
    aside(undo)
    return main({ label: '이동', off: true, run() {} })
  }
  drawTags(i)
  const why = idle(i)
  const wing = mine ? wingAt(view, me, i) : null
  drawRows(wing ? [[`비행기 ${wing.all}/${flightCap(ctx, view, me) * ctx.rules.air.size}기`, why ?? kindsOf(ctx, view, me).map(k => short(kindOf(k).name)).join(', ')]] : why && view.owner[i] !== me ? [['비행단', why]] : [])
  head(node(i).name, ...note(mine ? peril(i) ?? (movable(ctx, view, i) ? '진격할 곳을 고르세요' : free() ? '움직일 병력이 없습니다' : '이번 턴에 더 움직일 병력이 없습니다')
    : view.owner[i] === me ? postAt(i)?.up && joining(view, i) ? '통신소가 이어질 때까지 제자리만 지킵니다' : '수도와 통신이 끊겨 제자리만 지킵니다' : fatal(i) ? `빼앗으면 ${ending(i)}` : ''))
  end()
}

/** 그 세력의 수도와 통신이 되는 땅의 수. 수도까지 센다. */
const home = known(seat => homeland(ctx, view, seat).length)
/** 수도나 임시 수도인 i와 통신이 되는 땅의 수. 임시 수도가 수도와 끊겼으면 따로 움직이는 땅만 센다. */
function reach(i) {
  const o = view.owner[i], { capital, standby } = view.seats[o]
  return i === capital || homeland(ctx, view, o).includes(standby) ? home(o) : [...held()[o]].filter(x => !node(x).sea).length - home(o)
}
/** 그 지역의 통신 상태. 통신소가 있으면 그 통신소를, 없으면 맡은 통신소를 적는다. */
function signal(i) {
  const o = view.owner[i], post = postAt(i)
  if (!hasRelay(ctx)) return o !== NEUTRAL && o !== me && !held()[o].has(i) ? '통신 끊김' : ''
  if (o === NEUTRAL) return view.relay.up[i] ? postName(i) : ''
  if (post) return `${postName(i)}, ${post.ruin ? '부서짐' : post.linked ? `${post.serves}곳을 맡음` : joining(view, i) ? '다음 턴에 연결 예정' : '끊김'}${harmOf(view, i) ? `, 피해 ${num(harmOf(view, i))}/${ctx.rules.relay.strength}` : ''}`
  if (!held()[o].has(i)) return '통신 끊김'
  if (i === view.seats[o].capital || i === view.seats[o].standby) return ''
  const linked = posts(o).filter(x => x.linked), by = linked.find(x => x.site === view.relay.serve[i]) ?? linked.find(x => x.region === i)
  return by ? `${josa(siteName(by.site), '과', '와')} 통신` : ''
}
/** 수도와 임시 수도의 꼬리표 */
function command(i) {
  const s = view.seats[view.owner[i]]
  if (i !== s?.capital && i !== s?.standby) return ''
  const n = reach(i)
  return `${i === s.capital ? '수도' : '임시 수도'}, ${n > 1 ? `${n}곳과 통신` : '통신 고립'}`
}

function drawTags(i) {
  const n = node(i), o = view.owner[i], wing = wingOn(i), held_ = !(n.sea && o === NEUTRAL)
  const tags = [
    o === NEUTRAL ? (n.sea ? '빈 바다' : '중립') : o === me ? '' : title(o), command(i), held_ ? `병력 ${view.troops[i]}` : '', n.sea || ['pick', 'capital'].includes(view.phase) ? '' : signal(i), o === me && working(i) ? '통신 공사 중' : '', view.seats[o]?.corps?.includes(i) ? '군단' : '', wing ? o === me ? '비행단' : `비행단 ${wing.all}기` : '',
    ...n.sea ? [n.allow.includes('carrier') ? '항모 운용 가능' : n.allow.length ? '잠수함만 운용' : '함대 운용 불가'] : [`곡창 ${n.grain}/5`, `산업 ${n.industry}/5`], n.highland ? '고지' : '', view.dug?.[i] ? '진지' : '', n.hub?.length ? `${n.hub.map(id => ctx.rules.tech[id]?.name).filter(Boolean).join('·')} 연구 거점` : ''
  ].filter(Boolean)
  $('tags').innerHTML = tags.map(t => `<li>${esc(t)}</li>`).join('')
  show('tags', true)
}

/** 합동 공격 미리 보기. 지도에서 부대를 누르면 빼거나 넣는다. */
function drawJoint({ to, from, troops, error, win, lost }) {
  head(`${node(to).name} 합동 공격`, ...ui.note ? [ui.note, true] : [error ?? `${win ? lost[0] ? `병력 ${lost[0]}명을 잃고 점령합니다` : '피해 없이 점령합니다' : '점령하지 못하고 보낸 병력을 모두 잃습니다'}${win ? severs(to) : ''}. 부대를 누르면 빼거나 넣습니다`, !!error || !win])
  show('chips', false)
  aside({ label: '뒤로', run: () => { back(); render() } })
  main({ label: `${troops}명 합동 공격`, look: error || win ? '' : 'danger', off: !!error, run: () => send({ type: 'joint', to, from }) })
}

/** 쓸 수 있는 편대가 닿는 가장 먼 거리 */
const farthest = () => Math.max(0, ...kindsOf(ctx, view, me).map(k => strikeRange(ctx, k)))
function drawPlacing(i) {
  head(i === null ? '비행단 짓기' : node(i).name, ...ui.note ? [ui.note, true] : [i === null ? `새로 지을 ${view.seats[me].unbuilt}개의 자리를 고르세요` : `다음 턴부터 비행기가 ${ctx.rules.air.refill}기씩 들어옵니다`])
  if (i !== null) drawTags(i)
  show('chips', false)
  aside({ label: '뒤로', run: () => { back(); render() } })
  main({ label: '짓기', off: i === null, run: () => send({ type: 'base', region: i }) })
}

function drawChips(list) {
  chips($('chips'), list.map(a => ({
    icon: a.icon, label: a.label, on: a.net ? ui.net : undefined,
    run() {
      ui.note = ''
      if (a.now) return send(a.now)
      if (a.at !== undefined) Object.assign(ui, { sel: a.at, path: null })
      if (a.net) ui.net = !ui.net
      else if (a.mend) { prepare(); ui.sel = a.mend.region ?? a.mend.from; Object.assign(ui, { act: a.mend.type, to: a.mend.to ?? null }) }
      else if (a.open === 'link') Object.assign(ui, { act: 'link', to: targets(ui.sel)[0]?.to ?? null })
      else if (FIRES.includes(a.open)) Object.assign(ui, { aim: aims(a.open, ui.sel)[0] ?? null, act: a.open })
      else if (a.open === 'march') { Object.assign(ui, { act: 'march', target: ui.sel }); depart(origins(ui.sel).keys().next().value) }
      else if (a.open) ui.act = a.open
      else if (a.placing) ui.placing = true
      else if (a.joint !== undefined) Object.assign(ui, { sel: a.joint, path: null, action: null, joint: { to: a.joint, out: [] } })
      else if (a.dropping) Object.assign(ui, { dropping: true, action: null, moving: false, placing: false, troops: view.seats[me].pool })
      else if (a.moving) Object.assign(ui, { moving: true, action: null })
      else if (a.filling) Object.assign(ui, { filling: true, action: null, moving: false, placing: false, troops: ui.fill })
      else Object.assign(ui, { action: JSON.stringify(a.cmd), moving: false, filling: false })
      render()
    }
  })))
  show('chips', list.length > 0)
}

/** 지나는 곳마다의 전투 결과. 내 땅을 지나는 칸은 뺀다. */
function drawSteps(steps) {
  const rows = ui.path.slice(1).flatMap((to, k) => {
    const x = steps[k]
    if (x?.own && !x.stay) return []
    return [[node(to).name, !x ? '도착하지 못함' : x.own ? `${x.stay}명 도착` : x.cleared ? `싸우지 않고 ${x.stay}명 주둔` : x.win ? `${x.lost[0]}명 잃고 ${x.stay}명 주둔` : `적 ${x.lost[1]}명 손실`, !x || !x.own && !x.win]]
  })
  drawRows(rows.length > 1 ? rows : [])
}
/** 이름과 결과를 양쪽에 적은 줄. lose면 빨갛게 쓴다. */
function drawRows(rows) {
  $('steps').innerHTML = rows.map(([name, text, lose]) => `<li class="${lose ? 'lose' : ''}"><b>${esc(name)}</b><span>${esc(text)}</span></li>`).join('')
  show('steps', rows.length > 0)
}

/**
 * 병력을 정하는 줄. 막대로 고르거나 숫자 칸에 바로 친다.
 * plain이면 막대를 뺀다. 범위가 넓으면 막대 한 칸에 수백 명씩 뛰어 쓸모가 없다.
 */
let counting = false, typing = false, most = 1
function drawAmount(max, plain = false) {
  const n = ui.troops = Math.min(Math.max(1, ui.troops), max), r = $('troops')
  counting = true
  most = max
  // 치는 중에는 칸의 글을 그대로 둔다. 한도에 맞추는 일은 칠 때 한다.
  if (!typing) $('count').value = n
  $('amount').toggleAttribute('data-plain', plain)
  r.max = max
  r.value = n
  r.style.setProperty('--at', max > 1 ? (n - 1) / (max - 1) : 1)
  r.disabled = max < 2
  r.setAttribute('aria-valuetext', `${n}명`)
  $('less').disabled = n <= 1
  $('more').disabled = n >= max
}

/** 끈 기능에 딸린 기술은 보여 주지 않는다. */
const techs = () => Object.entries(ctx.rules.tech).filter(([id]) => view.options.air || !['air', 'airdef'].includes(id))
/** 점수를 빼고, 다음 단계를 연구하지 못하는 까닭 */
const barred = id => researchError(ctx, { ...view, seats: view.seats.map(s => ({ ...s, points: Infinity })) }, me, id)
/** 산업이 모자라 단계를 올려도 비행단이 늘지 않으면 미리 알린다. */
function wingLimit({ levels }, now) {
  const { industryPerWing, maxWings } = ctx.rules.air, industry = [...held()[me]].reduce((sum, i) => sum + (node(i).sea ? 0 : node(i).industry), 0)
  const most = Math.min(maxWings || Infinity, 1 + Math.floor(industry / industryPerWing)), count = n => n ? Math.min(levels[n - 1].wings || Infinity, most) : 0
  return levels[now].wings !== levels[now - 1]?.wings && count(now + 1) === count(now) ? '. 산업이 모자라 비행단은 늘지 않습니다' : ''
}
/** 연구 화면의 한 줄에 쓸 것. rank는 위에서부터 놓는 순서다: 지금 연구할 수 있는 것, 점수가 모자란 것, 먼저 할 것이 있는 것, 끝난 것, 막힌 것 */
function techRow([id, t]) {
  const s = view.seats[me], now = level(view, me, id), last = now === t.levels.length, next = t.levels[now], shut = !now && banned(id, ctx.rules.tech, { bans: s.ban, map: ctx.map.ban }), why = !last && !shut && barred(id)
  const cost = last ? 0 : techCost(ctx, view, me, id), row = { id, name: t.name, now, top: t.levels.length, cost: num(cost), saved: last || shut ? 0 : num(next.cost - cost) }
  if (shut) return { ...row, rank: 4, text: shut }
  if (last) return { ...row, rank: 3, text: holds(id, t, now, ctx.rules.air.kinds) }
  // 1단계를 연구한 뒤에도 막혀 있으면 이 세력의 연구 한계에 닿은 것이다.
  if (why) return { ...row, rank: now ? 4 : 2, text: now || !stepName(next) ? why : `${stepName(next)}: ${why}` }
  return { ...row, rank: s.points < cost ? 1 : 0, text: gains(id, t, now, now + 1, ctx.rules.air.kinds) + (id === 'air' ? wingLimit(t, now) : '') }
}

function drawTechs() {
  const s = view.seats[me]
  head('연구', ...ui.note ? [ui.note, true] : [free() ? '점수를 쓰지 않고 바로 정합니다' : `모은 점수 ${num(s.points)}점, 턴마다 ${num(income(ctx, view, me).points)}점`])
  aside({ label: '닫기', run: () => { ui.panel = false; ui.note = ''; render() } })
  if (free()) return form(techs().map(([id, t]) => {
    const now = level(view, me, id)
    return { id: `tech-${id}`, type: 'group', label: t.name, sub: holds(id, t, now, ctx.rules.air.kinds), items: [[0, '없음'], ...t.levels.map((_, n) => [n + 1, n + 1])], value: now, set: n => send({ type: 'research', tech: id, level: n }) }
  }))
  // 순서는 화면을 열 때 정한다. 연구할 때마다 줄이 옮겨 가면 이어 누르다가 다른 기술을 연구하게 된다.
  const rows = techs().map(techRow)
  ui.order ??= rows.toSorted((a, b) => a.rank - b.rank).map(r => r.id)
  const focus = document.activeElement?.dataset.tech
  $('techs').innerHTML = ui.order.map(id => rows.find(r => r.id === id)).map(({ id, name, now, top, rank, text, cost, saved }) => {
    const end = rank === 4 ? icon('lock') : rank === 3 ? icon('check') : rank ? `<i>${cost}점</i>` : `<button class="button tonal" data-tech="${id}" aria-label="${esc(name)} ${now + 1}단계 연구, ${cost}점">${cost}점</button>`
    return `<li class="${rank === 4 && !now ? 'shut' : now ? 'own' : ''}">${icon(id === 'air' ? 'wing' : id)}<span><b>${esc(name)}${rank === 4 && !now ? '' : `<em>${now}/${top}단계${rank < 3 && +saved ? `, ${saved}점 할인` : ''}</em>`}</b><small>${esc(text)}</small></span>${end}</li>`
  }).join('')
  $('techs').onclick = e => { const id = e.target.closest('[data-tech]')?.dataset.tech; if (id) send({ type: 'research', tech: id }) }
  show('techs', true)
  // 연구하고 나면 줄을 새로 그리므로 글쇠로 고르던 자리를 돌려준다.
  if (focus) $('techs').querySelector(`[data-tech="${focus}"]`)?.focus()
}

// ── 연결 ────────────────────────────────────────────────

function quit() {
  clearTimeout(timer)
  if (host && !trial && view.phase !== 'over' && myTurn()) store.set('hop-save', { me, color: settings.color, game: host.save() })
  clear()
  ui.panel = false
  host = null
  if (trial) { trial = false; map.load(sketchMap(editor.doc.map), editor.doc.shape, { stay: true }); return go('edit', true) }
  preview()
  go('setup')
}

// ── 맵 고르기와 편집 ────────────────────────────────────

function go(name, stay = false) {
  document.body.dataset.screen = name
  $('content').scrollTop = 0
  render()
  requestAnimationFrame(() => { inset(); if (!stay) map.fit({ smooth: true }) })
}
/** 이 맵으로 시작 화면을 연다. */
function use(next) {
  doc = next
  remember('map', doc.map.id)
  preview()
  map.load(ctx.map, doc.shape)
  go('setup')
}
async function openShelf(current = doc) { document.body.dataset.screen = 'maps'; await shelf.open(current); go('maps') }
const shelf = createShelf({ map, library, rules, story: () => settings.story, redraw: render, use, async edit(next) { await editor.open(next); go('edit') } })
const editor = createEditor({
  map, library, rules, redraw: render, look: () => theme, accent: () => settings.color,
  /** 고친 맵에 틀린 곳이 남아 있으면 시작 화면 대신 맵 고르기로 간다. */
  leave(next) { if (!next) use(doc); else if (playable(next)) use(next); else openShelf(next) },
  play(next, scenario) { const before = doc; doc = next; preview(scenario); map.load(ctx.map, doc.shape, { stay: true }); start(null, true); doc = before }
})
/** 보고 있는 맵의 출처. 경계 파일이 적어 둔 것을 그대로 보여 준다. */
let credited = null
function credit() {
  const source = (at('edit') || trial ? editor : at('maps') ? shelf : { doc }).doc?.shape?.source ?? ''
  if (source === credited) return
  credited = source
  show('credit', !!source)
  $('credit').querySelector('p').innerHTML = esc(source).replace('OpenStreetMap contributors', '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">$&</a>')
}

/** 화면에 뜬 숫자판의 높이. 조작부를 그 위로 올려 숫자 칸과 주 버튼이 가리지 않게 한다. */
let keyboard = 0
function liftPanel() {
  const { height, offsetTop, scale } = visualViewport, up = document.activeElement === $('count') && scale < 1.01 ? Math.max(0, Math.round(innerHeight - height - offsetTop)) : 0
  if (up === keyboard) return
  keyboard = up
  document.documentElement.style.setProperty('--keyboard', `${up}px`)
  document.body.toggleAttribute('data-keyboard', up > 0)
  inset()
  if (up) $('amount').scrollIntoView({ block: 'nearest' })
}
if (window.visualViewport) for (const type of ['resize', 'scroll']) visualViewport.addEventListener(type, liftPanel)
/** 휴대폰에서는 시트에 가리지 않는 자리에 지도를 맞춘다. */
function inset() {
  const small = narrow.matches, cover = small ? Math.max(0, $('board').getBoundingClientRect().bottom - innerHeight + $('panel').offsetHeight + keyboard) : 0
  $('credit').open = !small && innerWidth > 860 && at('setup') || $('credit').dataset.opened === '1'
  $('credit').style.bottom = small ? `${cover + 12}px` : ''
  // 시작 화면에서는 출처 표시가 제주도를 가리지 않게 자리를 비운다.
  map.setInset({ top: 0, left: 0, right: 0, bottom: cover + (!small && at('setup') ? 40 : 0) })
}

function choose(key, value) {
  remember(key, value)
  const before = ctx.scenario
  preview()
  render()
  if (!before !== !ctx.scenario) requestAnimationFrame(() => { inset(); map.fit({ smooth: true }) })
}

$('setup').addEventListener('change', e => {
  const { id, name, value, checked, type } = e.target
  choose(type === 'checkbox' ? id : name, type === 'checkbox' ? checked : ['story', 'level', 'color'].includes(name) ? value : +value)
})
$('setup').addEventListener('submit', e => e.preventDefault())
const setTroops = n => { ui.troops = n; render() }
$('troops').addEventListener('input', e => setTroops(+e.target.value))
const count = $('count')
count.addEventListener('input', e => {
  if (e.isComposing) return
  const { n, text } = digits(count.value, most)
  if (count.value !== text) count.value = text
  if (!n || n === ui.troops) return
  typing = true
  setTroops(n)
  typing = false
})
count.addEventListener('compositionend', () => count.dispatchEvent(new Event('input')))
// 누르면 적힌 수가 모두 선택되어 바로 새로 칠 수 있다.
let entered = false
count.addEventListener('focus', () => { entered = true; count.select() })
count.addEventListener('click', () => { if (entered) count.select(); entered = false })
count.addEventListener('blur', () => { count.value = ui.troops })
count.addEventListener('keydown', e => {
  if (e.isComposing || e.repeat || !['Enter', 'Escape'].includes(e.key)) return
  e.preventDefault()
  e.stopPropagation()
  count.blur()
  if (e.key === 'Enter' && !$('main').hidden) $('main').click()
})
$('less').addEventListener('click', () => setTroops(ui.troops - 1))
$('more').addEventListener('click', () => setTroops(ui.troops + 1))
$('quit').addEventListener('click', () => at('edit') ? editor.back() : !at('maps') ? quit() : shelf.back() || use(doc))
$('maps').addEventListener('click', () => openShelf())
for (const id of ['fit', 'whole']) $(id).addEventListener('click', () => { inset(); map.fit({ smooth: true }) })
$('closer').addEventListener('click', () => map.zoom(1.6))
$('wider').addEventListener('click', () => map.zoom(1 / 1.6))
$('credit').querySelector('summary').addEventListener('click', e => { e.preventDefault(); $('credit').dataset.opened = '1'; $('credit').open = true })
$('map').addEventListener('pointerdown', () => { if ($('credit').dataset.opened) { delete $('credit').dataset.opened; inset() } })
for (const [id, name] of [['less', 'remove'], ['more', 'add'], ['closer', 'add'], ['wider', 'remove'], ['quit', 'back'], ['fit', 'fit'], ['whole', 'fit'], ['undo', 'undo'], ['redo', 'redo'], ['maps-icon', 'map']]) $(id).innerHTML = icon(name)
$('story').insertAdjacentHTML('beforeend', icon('next'))
document.addEventListener('keydown', e => {
  if (at('edit')) editor.key(e)
  else if (e.key === 'Escape' && host) { back(); render() }
})
// 맵 파일은 어디에 끌어다 놓아도 열린다.
document.addEventListener('dragover', e => { if (at('setup', 'maps')) e.preventDefault() })
document.addEventListener('drop', async e => {
  if (!at('setup', 'maps') || !e.dataTransfer?.files.length) return
  e.preventDefault()
  const files = [...e.dataTransfer.files]
  if (at('setup')) await openShelf()
  shelf.receive(files)
})
// 조작부가 커져서 지금 다루는 곳을 가리면 지도를 옮긴다.
new ResizeObserver(() => {
  inset()
  const i = at('edit') ? editor.focus() : host && myTurn() && !ui.panel ? ui.path?.at(-1) ?? ui.sel : null
  if (i !== null) map.reveal(i)
}).observe($('panel'))
addEventListener('resize', () => { inset(); if (at('setup', 'maps')) map.fit() })
night.addEventListener('change', () => render())
new MutationObserver(() => render()).observe(document.documentElement, { attributeFilter: ['data-theme'] })
// 지도 글자는 글꼴이 도착한 뒤에 한 번 더 그려야 제 모양이 나온다.
document.fonts?.addEventListener('loadingdone', () => { painted = ''; paint(at('edit', 'maps') ? settings.color : color(me)) })

preview()
map.load(ctx.map, doc.shape)
render()
inset()
map.fit()
