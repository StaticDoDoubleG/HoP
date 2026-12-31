// 통신소와 회선. 대성산–화악산–용문산–수도로 이어지는 작은 맵으로 확인한다. 지도 1칸이 1km다.
import test from 'node:test'
import assert from 'node:assert/strict'
import { NEUTRAL, apply, baseSite, circuits, commanded, createContext, createGame, cutBy, cutByBreak, doomed, harmOf, joining, linkTargets, missilePlan, shellPlan, startLand, stations, strikePlan, workError, workGain, worksFor } from '../src/core/game.js'
import { decide } from '../src/ai/ai.js'
import { Host } from '../src/host/host.js'
import { loadMap, loadRules } from '../tools/load.js'

const place = (id, at, more = {}) => ({ id, name: id, at, grain: 1, industry: 1, ...more }), peak = (at, station = true) => ({ peak: { at }, ...(station ? { station } : {}) })
const field = {
  format: 'hop-map/2', id: 'relay', rev: 1, name: '통신', geo: { km: 1 },
  regions: [
    place('seoul', [0, 0]), place('yongin', [20, 0]), place('yongmun', [50, 0], peak([50, 0])), place('hwaak', [100, 0], peak([100, 0])),
    place('gapyeong', [105, -20]), place('gukmang', [110, 20], peak([110, 20], false)), place('gamak', [90, 60], peak([90, 60])), place('daeseong', [150, 0], peak([150, 0])),
    place('cheorwon', [160, 10]), place('low', [70, 5]), place('hidden', [60, -40], peak([60, -40], false)), place('close', [65, 0], peak([65, 0], false)),
    place('enemy', [220, 0]), place('oseong', [190, 0], peak([190, 0])), place('camp', [200, 10]), place('isle', [400, 0])
  ],
  seas: [{ id: 'sea', name: 'sea', at: [300, 0], allow: ['submarine'] }],
  links: [['seoul', 'yongin'], ['yongin', 'yongmun'], ['yongmun', 'low'], ['low', 'hwaak'], ['low', 'close'], ['yongmun', 'hidden'], ['hwaak', 'gapyeong'], ['hwaak', 'gukmang'], ['gukmang', 'gamak'], ['gukmang', 'daeseong'], ['daeseong', 'cheorwon'], ['cheorwon', 'camp'], ['daeseong', 'oseong'], ['oseong', 'enemy'], ['enemy', 'camp'], ['camp', 'hwaak'], ['camp', 'sea'], ['sea', 'isle'], ['oseong', 'gapyeong']],
  circuits: [['seoul', 'yongmun'], ['yongmun', 'hwaak'], ['hwaak', 'daeseong'], ['hwaak', 'gamak'], ['enemy', 'oseong']],
  sights: { peaks: { yongmun: ['hwaak', 'gukmang', 'close'], hwaak: ['daeseong', 'gamak', 'gukmang'], gukmang: ['daeseong', 'gamak'], daeseong: ['oseong'] }, seats: { seoul: ['yongmun', 'close'], enemy: ['oseong'], cheorwon: ['daeseong'], camp: ['oseong'] } },
  scenarios: [{ id: 'war', name: '전쟁', rules: { victory: { share: 1 }, relay: { strength: 10 } }, factions: [
    { name: '남', color: 'blue', capital: 'seoul', holds: { seoul: 20, yongin: 1, yongmun: 5, hwaak: 5, gapyeong: 1, gukmang: 3, gamak: 3, daeseong: 5, cheorwon: 3, low: 1, hidden: 1, close: 1 }, tech: { signals: 1, network: 1 } },
    { name: '북', color: 'red', capital: 'enemy', holds: { enemy: 20, oseong: 40, camp: 40, isle: 2, sea: 2 } }
  ] }]
}
const make = (options = {}, map = field) => createContext({ map, rules: loadRules(), options: { scenario: 'war', ...options } })
const ctx = make(), id = n => ctx.map.index.get(n), name = i => ctx.map.nodes[i].id
const start = (c = ctx) => { const s = createGame(c); s.phase = 'ops'; s.seats.forEach(x => { x.pool = 0 }); return s }
const run = (s, cmd, c = ctx) => { const r = apply(c, s, s.turn, cmd); assert.equal(r.error, undefined); return r.state }
const cut = (s, seat = 0, c = ctx) => { const held = commanded(c, s, seat); return s.owner.flatMap((o, i) => o === seat && !held.has(i) ? [name(i)] : []).sort() }
/** 상대 차례를 넘겨 다음 내 턴의 시작까지 간다 */
const turn = (s, c = ctx) => {
  const pass = x => { x = run(x, { type: 'end' }, c); while (x.phase === 'deploy') x = run(x, { type: 'deploy', region: x.seats[x.turn].capital, troops: x.seats[x.turn].pool }, c); return x }
  return pass(pass(s))
}
/** 북한이 화악산을 빼앗은 뒤 남한의 차례 */
function lost() {
  let s = run(start(), { type: 'end' })
  s.phase = 'ops'
  s.seats[1].tech = { signals: 1 }
  const r = apply(ctx, s, 1, { type: 'march', path: [id('camp'), id('hwaak')], troops: 39 })
  assert.equal(r.error, undefined)
  return r
}

test('처음에는 회선을 따라 모두 통신이 되고, 먼 곳의 땅은 끊겨 있다', () => {
  const s = start()
  assert.deepEqual([cut(s), cut(s, 1)], [[], ['isle']])
  assert.deepEqual(stations(ctx, s, 0).filter(x => x.linked !== 'capital'), [])
  assert.deepEqual(circuits(ctx, s, 0).map(x => [x.km, x.live]), [[50, true], [50, true], [50, true], [Math.hypot(10, 60), true]])
  assert.ok(commanded(ctx, s, 1).has(id('sea')), '바다의 함대는 멀리 있어도 통신이 된다')
})

test('거점을 빼앗기면 그곳을 거치던 통신소와 지역이 바로 끊기고, 미리 센 만큼 알린다', () => {
  const s = start(), { state, events } = lost()
  const dark = ['cheorwon', 'daeseong', 'gamak', 'gapyeong', 'gukmang']
  assert.deepEqual(cut(state).filter(n => n !== 'close' && n !== 'low'), dark)
  const [{ seat, count }] = cutBy(ctx, s, 1, id('hwaak'))
  assert.deepEqual(events.at(-1), { type: 'severed', seat, by: 1, region: id('hwaak'), how: 'taken', count })
  assert.equal(count, cut(state).length)
  assert.equal(stations(ctx, state, 0).find(x => x.region === id('daeseong')).linked, null)
  assert.deepEqual([state.relay.up[id('hwaak')], stations(ctx, state, 1).find(x => x.region === id('hwaak')).linked], [true, null], '빼앗은 통신소는 서 있지만 이어지지 않았다')
})

test('국망봉에 통신소를 지으면 다음 턴에 대성산과 감악산이 한 번에 살아난다', () => {
  let s = turn(lost().state)
  assert.equal(s.turn, 1)
  s = run(s, { type: 'end' })
  while (s.phase === 'deploy') s = run(s, { type: 'deploy', region: id('seoul'), troops: s.seats[0].pool })
  assert.ok(cut(s).includes('gapyeong'), '둘레에 이어진 통신소가 없으면 저절로 돌아오지 않는다')
  assert.ok(!cut(s).includes('low'), '둘레에 이어진 통신소가 있으면 턴이 시작될 때 옮겨 붙는다')
  const work = { type: 'station', region: id('gukmang') }, back = workGain(ctx, s, 0, work)
  assert.deepEqual(worksFor(ctx, s, 0)[0], { work, back })
  const after = turn(run(s, { type: 'work', work }))
  assert.deepEqual([cut(after), back, after.relay.up[id('gukmang')], after.seats[0].works], [[], 5, true, []])
})

test('공사할 수 없는 까닭을 거리와 함께 알려 준다', () => {
  const s = lost().state
  s.turn = 0
  const why = work => workError(ctx, s, 0, work), site = n => ({ type: 'station', region: id(n) }), link = (a, b) => ({ type: 'link', from: id(a), to: id(b) })
  assert.match(why(site('close')), /yongmun 통신소와 15km.*25km 이상/)
  assert.match(why(site('hidden')), /가려/)
  assert.match(why(site('low')), /산이 없습니다/)
  assert.match(why(site('yongmun')), /이미/)
  assert.match(why(site('hwaak')), /내 지역이 아닙니다/)
  assert.match(why(link('daeseong', 'yongmun')), /100km.*80km까지/)
  assert.match(why(link('gamak', 'yongmun')), /가려/)
  assert.match(why(link('yongmun', 'gamak')), /이미 수도와/)
  assert.match(why(link('daeseong', 'gamak')), /이어진 통신소에/)
  assert.equal(why(site('gukmang')), null)
  s.seats[0].tech = { signals: 1 }
  assert.match(why(site('gukmang')), /연구/)
  s.seats[0].tech = { signals: 1, network: 1 }
  s.seats[0].works = [site('gukmang'), link('gamak', 'yongmun')]
  assert.match(why(site('hidden')), /2곳까지/)
})

test('기술을 끈 게임에서는 맵이 막은 세력만 통신소를 짓지 못한다', () => {
  const c = make({ tech: false }), s = start(c), work = { type: 'station', region: id('gukmang') }
  s.owner[id('hwaak')] = 1
  assert.equal(workError(c, s, 0, work), null)
  s.seats[0].ban = ['network']
  assert.match(workError(c, s, 0, work), /지을 수 없습니다/)
})

test('빼앗은 통신소는 이으면 살아나고, 공사하던 땅을 빼앗기면 헛일이 된다', () => {
  let s = start()
  s.turn = 0
  s.owner[id('oseong')] = 0 // 남한이 오성산을 빼앗은 상태
  s.relay.circuits = s.relay.circuits.filter(([a]) => a !== id('oseong') && a !== baseSite(ctx, id('enemy')))
  s.relay.serve[id('oseong')] = -1
  const [best] = linkTargets(ctx, s, 0, id('oseong'))
  assert.deepEqual(best, { to: id('daeseong'), km: 40, back: 0 }, '대성산이 둘레를 이미 맡는다')
  const work = { type: 'link', from: id('oseong'), to: id('daeseong') }, on = run(s, { type: 'work', work })
  assert.equal(stations(ctx, turn(on), 0).find(x => x.region === id('oseong')).linked, 'capital')
  const failed = structuredClone(on)
  failed.owner[id('oseong')] = 1
  const lostWork = turn(failed)
  assert.deepEqual([lostWork.seats[0].works, stations(ctx, lostWork, 0).some(x => x.region === id('oseong'))], [[], false])
})

test('새로 빼앗은 땅은 둘레에 이어진 통신소가 있으면 바로 통신이 되고, 없으면 끊긴 채다', () => {
  const s = start()
  s.owner[id('gapyeong')] = s.owner[id('camp')] = NEUTRAL
  s.troops[id('gapyeong')] = s.troops[id('camp')] = 0
  s.troops[id('hwaak')] = 20
  assert.ok(commanded(ctx, run(s, { type: 'march', path: [id('hwaak'), id('gapyeong')], troops: 5 }), 0).has(id('gapyeong')))
  assert.ok(!commanded(ctx, run(s, { type: 'march', path: [id('hwaak'), id('camp')], troops: 5 }), 0).has(id('camp')), '가장 가까운 대성산에서도 50km가 넘는다')
})

test('폭격, 포격, 미사일은 산 통신소를 골라 부수고, 병력은 그대로다', () => {
  const s = start(), at = id('daeseong')
  s.turn = 1
  s.seats[1].tech = { signals: 1, artillery: 4, air: 1 }
  s.seats[1].wings = [{ at: id('oseong'), all: 4, ready: 4, alert: 4 }]
  assert.deepEqual(shellPlan(ctx, s, 1, id('oseong'), at, undefined, 'station').station, { at, damage: 12, total: 12, need: 10, broken: true })
  assert.deepEqual(missilePlan(ctx, s, 1, at, undefined, 'station').station, { at, damage: 5, total: 5, need: 10, broken: false })
  const missile = { type: 'missile', to: at, target: 'station' }, raid = { type: 'strike', kind: 'low', from: id('oseong'), to: at, target: 'station' }
  const once = run(s, missile), count = cutByBreak(ctx, s, 1, at)[0].count
  assert.deepEqual([once.relay.up[at], harmOf(once, at)], [true, 5], '모자라면 피해가 쌓인다')
  assert.deepEqual(strikePlan(ctx, once, 1, 'low', id('oseong'), at, undefined, 'station').station, { at, damage: 6, total: 11, need: 10, broken: true })
  const { state: broken, events } = apply(ctx, once, 1, raid)
  assert.deepEqual([broken.relay.up[at], broken.relay.ruin[at], harmOf(broken, at), broken.troops[at]], [false, true, 0, 5])
  assert.deepEqual(events.at(-1), { type: 'severed', seat: 0, by: 1, region: at, how: 'broken', count })
  assert.equal(apply(ctx, s, 1, { type: 'shell', from: id('oseong'), to: at, target: 'station' }).state.relay.up[at], false)
  // 주인의 턴이 시작되거나 빼앗기면 쌓인 피해가 없어진다.
  assert.equal(harmOf(run(once, { type: 'end' }), at), 0)
  assert.equal(harmOf(run(once, { type: 'march', path: [id('oseong'), at], troops: 39 }), at), 0)
  // 이 항목이 없던 때에 저장한 판도 이어진다.
  const old = structuredClone(s)
  delete old.relay.harm
  assert.equal(apply(ctx, run(old, missile), 1, raid).state.relay.up[at], false)
  assert.match(strikePlan(ctx, s, 1, 'low', id('oseong'), id('seoul'), undefined, 'station').error, /칸 안만|통신소가 없습니다/)
  assert.match(missilePlan(ctx, s, 1, id('cheorwon'), undefined, 'station').error, /산 통신소가 없습니다/)
  // 부서진 것은 연구가 없어도 다시 세운다.
  broken.seats[0].tech = { signals: 1 }
  assert.equal(workError(ctx, { ...broken, turn: 0 }, 0, { type: 'station', region: at }), null)
})

test('전자전은 맞닿은 상대 통신소의 회선을 절반 거리로 줄이고, 물러나면 돌아온다', () => {
  const s = start()
  s.seats[1].tech = { signals: 4 }
  // 북한 땅과 맞닿은 화악산과 대성산의 회선은 50km라 40km까지만 닿으면 끊긴다.
  assert.ok(['daeseong', 'gamak', 'hwaak'].every(n => cut(s).includes(n)))
  assert.equal(circuits(ctx, s, 0).find(x => x.b === id('daeseong')).live, false)
  s.owner[id('camp')] = s.owner[id('oseong')] = NEUTRAL
  assert.deepEqual(cut(s), [])
})

test('임시 수도까지 이어진 쪽은 계속 움직이지만, 함락 때는 끊긴 땅으로 센다', () => {
  const s = lost().state
  s.turn = 0
  s.seats[0].standby = id('daeseong')
  s.relay.circuits.push([baseSite(ctx, id('daeseong')), id('daeseong'), 0])
  assert.ok(['daeseong', 'cheorwon'].every(n => commanded(ctx, s, 0).has(id(n))))
  assert.equal(stations(ctx, s, 0).find(x => x.site === id('daeseong')).linked, 'standby')
  assert.equal(doomed(ctx, s, 0), false)
  for (const n of ['yongin', 'hidden', 'low', 'close']) s.owner[id(n)] = NEUTRAL
  assert.equal(doomed(ctx, s, 0), true)
})

test('수도와 통신이 끊긴 임시 수도는 수도가 되지 못한다', () => {
  const s = lost().state
  s.seats[0].standby = id('daeseong')
  s.owner[id('yongin')] = 1
  s.troops[id('yongin')] = 60
  s.relay.serve[id('yongin')] = id('oseong')
  for (const n of ['gamak', 'gukmang', 'gapyeong']) s.owner[id(n)] = NEUTRAL
  const after = run(s, { type: 'march', path: [id('yongin'), id('seoul')], troops: 59 })
  assert.deepEqual([after.seats[0].alive, after.seats[0].capital, after.seats[0].standby], [true, null, null])
  assert.ok(after.seats[0].refuge.includes(id('yongmun')) && !after.seats[0].refuge.includes(id('daeseong')))
})

test('해저 회선은 한계보다 길어도 이어지고, 끊기면 같은 두 곳 사이에만 다시 잇는다', () => {
  const map = { ...field, regions: field.regions.map(r => r.id === 'isle' ? { ...r, ...peak([400, 0]) } : r), circuits: [...field.circuits, ['oseong', 'isle']] }, c = make({}, map), s = start(c)
  assert.deepEqual([cut(s, 1, c), circuits(c, s, 1).find(x => x.b === id('isle')).sea], [[], true])
  s.relay.circuits = s.relay.circuits.filter(([, b]) => b !== id('isle'))
  s.turn = 1
  assert.deepEqual(cut(s, 1, c), ['isle'])
  assert.deepEqual(linkTargets(c, s, 1, id('isle')).map(x => [name(x.to), x.back]), [['oseong', 1]])
})

test('AI는 땅이 가장 많이 돌아오는 공사를 하고, 많이 끊기는 거점 통신소를 부순다', () => {
  const s = turn(lost().state)
  let mine = run(s, { type: 'end' }), cmd
  while ((cmd = decide(ctx, mine, 0, 'normal', () => 0.5, 1)).type !== 'work') mine = run(mine, cmd)
  assert.deepEqual(cmd, { type: 'work', work: { type: 'station', region: id('gukmang') } })
  const foe = start()
  foe.turn = 1
  foe.seats[1].tech = { signals: 1, artillery: 4 }
  const first = decide(ctx, foe, 1, 'hard', () => 0.5, 1)
  assert.notEqual(first.target, 'station', '미사일만으로는 이번 턴에 부수지 못하므로 치지 않는다')
  foe.seats[1].tech.air = 1
  foe.seats[1].wings = [{ at: id('oseong'), all: 4, ready: 4, alert: 4 }]
  const one = decide(ctx, foe, 1, 'hard', () => 0.5, 1), next = run(foe, one), two = decide(ctx, next, 1, 'hard', () => 0.5, 1)
  assert.deepEqual([one.target, two.target, two.to], ['station', 'station', one.to], '치기 시작한 곳을 끝낸다')
  assert.equal(run(next, two).relay.up[one.to], false)
})

test('한반도는 모든 땅이 통신되는 채로 시작하고, 화악산을 잃으면 대성산은 끊기고 용문산은 이어진다', () => {
  const c = make({ scenario: 'modern' }, loadMap()), s = createGame(c), at = n => c.map.nodes.findIndex((x, i) => x.name === n && s.owner[i] === 1)
  for (const seat of [0, 1]) {
    assert.deepEqual(cut(s, seat, c), [])
    assert.ok(circuits(c, s, seat).filter(x => [x.a, x.b].includes(baseSite(c, s.seats[seat].capital))).length >= 2, '수도의 회선은 둘 이상이다')
  }
  s.owner[at('가평')] = 0
  // 같은 이름이 북쪽에도 있어 남한 땅에서 찾는다.
  const linked = n => stations(c, s, 1).find(x => x.region === at(n) && x.kind === 'mountain').linked
  assert.deepEqual([linked('철원'), linked('양평')], [null, 'capital'])
})

test('AI끼리 끝까지 둔다', () => {
  for (const seed of [1, 2, 3, 4]) for (const scenario of ['war', false]) {
    const h = new Host({ map: field, rules: loadRules(), seats: ['normal', 'hard'], seed, options: { scenario } })
    let n = 0
    while (h.tick()) assert.ok(++n < 20000)
    assert.equal(h.state.phase, 'over')
  }
})

test('빼앗은 산 통신소는 다음 내 턴에 공사 없이 저절로 이어지고, 이은 곳에서 다시 이어 간다', () => {
  // 남한이 화악산, 대성산, 오성산을 되찾은 턴이다. 회선은 용문산까지만 남아 있다.
  const s = start(), won = ['hwaak', 'daeseong', 'oseong'].map(id)
  s.turn = 0
  s.owner[id('oseong')] = 0
  s.relay.circuits = s.relay.circuits.filter(([a, b]) => !won.includes(a) && !won.includes(b))
  s.relay.fresh = won
  assert.deepEqual([joining(s, id('hwaak')), joining(s, id('gamak'))], [true, false])
  assert.ok(worksFor(ctx, s, 0).every(x => !won.includes(x.work.from)), '저절로 이어질 곳은 권하지 않는다')
  let events = [], next = apply(ctx, s, 0, { type: 'end' }).state
  while (next.turn === 1) { const cmd = next.phase === 'deploy' ? { type: 'deploy', region: next.seats[1].capital, troops: next.seats[1].pool } : { type: 'end' }, r = apply(ctx, next, 1, cmd); events = r.events; next = r.state }
  const joined = events.find(e => e.type === 'joined')
  assert.deepEqual([joined.seat, joined.count, joined.back > 0, next.relay.fresh, next.seats[0].works], [0, 3, true, [], []])
  assert.deepEqual(won.map(i => stations(ctx, next, 0).find(x => x.site === i).linked), ['capital', 'capital', 'capital'])
  assert.equal(stations(ctx, next, 0).find(x => x.site === id('gamak')).linked, null, '빼앗겨서 끊긴 내 통신소는 저절로 돌아오지 않는다')
})

test('빼앗은 통신소는 이을 곳이 없으면 그것으로 끝이고, 직접 잇기를 정했으면 그 공사를 따른다', () => {
  const s = start()
  s.turn = 0
  s.owner[id('oseong')] = 0
  s.relay.circuits = s.relay.circuits.filter(([a, b]) => ![a, b].includes(id('oseong')))
  s.relay.fresh = [id('oseong')]
  const alone = structuredClone(s)
  alone.owner[id('daeseong')] = NEUTRAL
  const later = turn(alone)
  assert.deepEqual([joining(later, id('oseong')), stations(ctx, later, 0).find(x => x.site === id('oseong')).linked], [false, null])
  const chosen = turn(run(s, { type: 'work', work: { type: 'link', from: id('oseong'), to: id('daeseong') } }))
  assert.deepEqual([chosen.relay.circuits.filter(x => x.includes(id('oseong'))).length, stations(ctx, chosen, 0).find(x => x.site === id('oseong')).linked], [1, 'capital'])
  // 이 항목이 없던 때에 저장한 판도 이어진다.
  delete s.relay.fresh
  assert.equal(joining(s, id('oseong')), false)
  assert.equal(turn(s).phase !== 'over', true)
})

test('자유 대전은 수도 둘레의 중립 땅을 나눠 가지고 시작하고, 미리 센 만큼 차지한다', () => {
  const c = make({ scenario: false }), names = list => list.map(name).sort()
  let s = createGame(c, { seats: 2 })
  assert.deepEqual(names(startLand(c, s, 0, id('yongmun'))), ['close', 'hidden', 'low', 'yongin'], '45km 안의 땅이다')
  s = apply(c, s, 0, { type: 'pick', region: id('yongmun') }).state
  // 화악산은 용문산보다 low(30km와 20km)에서 멀고, close(35km와 15km)에서도 멀다.
  assert.deepEqual(names(startLand(c, s, 1, id('hwaak'))), ['gapyeong', 'gukmang'])
  const { state, events } = apply(c, s, 1, { type: 'pick', region: id('hwaak') })
  assert.deepEqual(events.filter(e => e.type === 'claim').map(e => [e.seat, names(e.regions)]), [[0, ['close', 'hidden', 'low', 'yongin']], [1, ['gapyeong', 'gukmang']]])
  assert.deepEqual(['low', 'gukmang', 'seoul', 'camp'].map(n => [state.owner[id(n)], state.troops[id(n)]]), [[0, 2], [1, 2], [NEUTRAL, 2], [NEUTRAL, 2]], '병력은 있던 그대로다')
  assert.deepEqual(cut(state, 0, c), [])
  // 거리가 같으면 먼저 고른 세력이 가진다.
  const even = { ...field, regions: [...field.regions, place('mid', [75, 0])], links: [...field.links, ['mid', 'low']] }, e = make({ scenario: false }, even)
  let t = createGame(e, { seats: 2 })
  for (const n of ['yongmun', 'hwaak']) t = apply(e, t, t.turn, { type: 'pick', region: id(n) }).state
  assert.equal(t.owner[e.map.index.get('mid')], 0)
  // 0이거나 거리를 잴 수 없는 맵에서는 수도 한 곳으로 시작한다.
  for (const map of [{ ...field, rules: { start: { land: 0 } } }, { ...field, geo: undefined, circuits: [], sights: undefined, regions: field.regions.map(({ station, peak, ...r }) => r) }]) {
    const plain = make({ scenario: false }, JSON.parse(JSON.stringify(map))), first = createGame(plain, { seats: 2 })
    assert.deepEqual(startLand(plain, first, 0, id('yongmun')), [])
    const both = apply(plain, apply(plain, first, 0, { type: 'pick', region: id('yongmun') }).state, 1, { type: 'pick', region: id('hwaak') }).state
    assert.equal(both.owner.filter(o => o >= 0).length, 2)
  }
})
