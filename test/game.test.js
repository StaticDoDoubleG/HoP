import test from 'node:test'
import assert from 'node:assert/strict'
import { MAX_FILL, NEUTRAL, apply, bestStrike, blockOf, bridgeError, canCapital, canWing, clash, commanded, createGame, cutBy, doomed, effect, entryError, flightCap, fuelOf, holdings, income, joiners, jointPlan, kindsOf, level, marchPlan, missilePlan, movable, moveReach, perk, researchError, shellPlan, shellers, sorties, strength, strikePlan, strikers, techCost, wingAt, wingCap, wingError } from '../src/core/game.js'
import { decide } from '../src/ai/ai.js'
import { startTech } from '../src/core/map.js'
import { loadMap } from '../tools/load.js'
import { field, make } from './fixture.js'

const ctx = make()
const id = name => ctx.map.index.get(name), name = i => ctx.map.nodes[i].id

/** 0번의 수도는 home, 1번의 수도는 base이고 0번이 작전할 차례다. land에 { 지역: [세력, 병력] }을 더 적는다. */
function scene(land = {}, { tech = [[], []], c = ctx } = {}) {
  const state = createGame(c, { seats: 2 })
  Object.assign(state, { phase: 'ops' })
  for (const [n, [seat, troops]] of Object.entries({ home: [0, 10], base: [1, 10], ...land })) { state.owner[id(n)] = seat; state.troops[id(n)] = troops }
  state.seats[0].capital = id('home')
  state.seats[1].capital = id('base')
  tech.forEach((list, i) => { state.seats[i].tech = startTech({ tech: list }) })
  return state
}
const run = (state, cmd, seat = state.turn, c = ctx) => {
  const result = apply(c, state, seat, cmd)
  assert.equal(result.error, undefined)
  return result.state
}
const march = (path, troops) => ({ type: 'march', path: path.map(id), troops })
const plan = (state, path, troops, c = ctx) => marchPlan(c, state, state.turn, path.map(id), troops)
const deployAll = state => run(state, { type: 'deploy', region: state.seats[state.turn].capital, troops: state.seats[state.turn].pool })
/** 상대 차례를 넘기고 다음 내 차례가 시작된 때로 온다 */
const nextTurnStart = state => run(deployAll(run(state, { type: 'end' })), { type: 'end' })
/** 상대 차례를 넘기고 다음 내 차례의 작전 단계로 온다 */
const nextTurn = state => deployAll(run(deployAll(run(state, { type: 'end' })), { type: 'end' }))

test('운이 없다: 미리 본 결과가 실제 결과이고, 입력 상태는 바뀌지 않는다', () => {
  const s = scene({ plain: [NEUTRAL, 3], valley: [NEUTRAL, 0] })
  s.cleared[id('valley')] = true
  const before = structuredClone(s), path = ['home', 'plain', 'valley'], { steps } = plan(s, path, 9), after = run(s, march(path, 9))
  assert.deepEqual(steps.map(x => [name(x.to), x.lost, x.win, x.stay, !!x.cleared]), [['plain', [4, 3], true, 1, false], ['valley', [0, 0], true, 4, true]])
  for (const x of steps) assert.deepEqual([after.owner[x.to], after.troops[x.to]], [0, x.stay])
  assert.equal(after.troops[id('home')], 1)
  assert.deepEqual(s, before)
})

// ── 지상 1칸 진격 ───────────────────────────────────────

test('한 턴에 1칸만 진격하고, 공군이 비운 곳은 칸에 세지 않는다', () => {
  const empty = { plain: [NEUTRAL, 0], valley: [NEUTRAL, 0], edge: [NEUTRAL, 0], far: [NEUTRAL, 0] }, path = ['home', 'plain', 'valley', 'edge', 'far']
  const s = scene({ home: [0, 30], ...empty })
  assert.match(plan(s, path.slice(0, 3), 20).error, /1칸만 진격.*공군으로 먼저/, '중립 병력이 0이어도 1칸으로 센다')
  for (const n of ['plain', 'valley', 'far']) s.cleared[id(n)] = true
  const { steps } = plan(s, path, 20)
  assert.deepEqual(steps.map(x => [!!x.cleared, x.stay]), [[true, 1], [true, 1], [false, 1], [true, 17]], '1칸은 비운 곳 사이 어디에 있어도 된다')
  const after = run(s, march(path, 20))
  assert.equal(after.cleared[id('plain')], false, '들어간 곳은 더는 비운 곳이 아니다')
  s.cleared[id('far')] = false
  assert.match(plan(s, path, 20).error, /1칸만 진격/)
})

test('내 땅을 지나와서 바로 치지 못하고, 옮긴 부대는 그 턴에 다시 움직이지 못한다', () => {
  const s = scene({ home: [0, 20], plain: [0, 1], valley: [0, 1], edge: [NEUTRAL, 1] })
  assert.match(plan(s, ['home', 'plain', 'valley', 'edge'], 9).error, /옮긴 부대는 이번 턴에 진격할 수 없습니다/)
  assert.equal(plan(s, ['home', 'plain', 'valley'], 9).error, undefined)
  const after = run(s, march(['home', 'plain', 'valley'], 9))
  assert.deepEqual([after.troops[id('valley')], movable(ctx, after, id('valley'))], [10, 1])
  assert.ok(plan(after, ['valley', 'edge'], 2).error)
  // 진격한 부대도 마찬가지다. 턴은 스스로 끝나지 않는다.
  const won = run(s, march(['home', 'port'], 9))
  assert.deepEqual([won.turn, movable(ctx, won, id('port'))], [0, 0])
})

test('옮길 수 있는 칸은 march.reach이고 철도 수송이 늘린다', () => {
  const s = scene({ plain: [0, 1], valley: [0, 1], edge: [0, 1], far: [0, 1] }), path = ['home', 'plain', 'valley', 'edge', 'far']
  assert.match(plan(s, path, 5).error, /3칸까지 옮길/)
  s.seats[0].tech = { logistics: 1 }
  assert.deepEqual([moveReach(ctx, s, 0), plan(s, path, 5).error], [5, undefined])
})

test('상륙은 내 함대가 있는 바다를 지나 맞은편 해안에서 멈춘다', () => {
  const s = scene({ valley: [0, 20], plain: [0, 1], bay: [0, 1], isle: [NEUTRAL, 2], strait: [0, 1], deep: [0, 1], cape: [NEUTRAL, 1] })
  const { steps } = plan(s, ['valley', 'bay', 'isle'], 8)
  assert.deepEqual(steps.map(x => [x.own, x.stay]), [[true, 0], [false, 5]])
  assert.match(plan(s, ['home', 'plain', 'bay', 'isle'], 5).error, /옮긴 부대/, '내 땅을 지나와서 상륙하지 못한다')
  assert.equal(plan(s, ['valley', 'strait', 'deep', 'cape'], 9).error, undefined)
  const short = make({}, { ...field, rules: { march: { reach: 1 } } })
  assert.match(plan(s, ['valley', 'strait', 'deep', 'cape'], 9, short).error, /1칸까지 옮길/)
  s.owner[id('bay')] = NEUTRAL
  assert.match(plan(s, ['valley', 'bay', 'isle'], 8).error, /함대가 있는 바다/)
})

test('지면 공격한 병력을 모두 잃고 방어는 최소 1명 남는다', () => {
  const after = run(scene({ port: [1, 9] }), march(['home', 'port'], 9))
  assert.equal(after.owner[id('port')], 1)
  assert.ok(after.troops[id('port')] >= 1 && after.troops[id('port')] < 9)
})

test('잘못된 명령은 거절한다', () => {
  const s = scene({ camp: [1, 1] }), bad = (cmd, seat = 0, state = s) => assert.ok(apply(ctx, state, seat, cmd).error, JSON.stringify(cmd))
  bad(march(['home', 'isle'], 3))
  bad(march(['home', 'plain'], 10))
  bad(march(['home', 'plain'], 1.5))
  bad(march(['home', 'plain', 'valley', 'edge', 'far'], 9))
  bad({ type: 'strike', from: id('home'), to: id('camp') })
  bad(march(['base', 'depot'], 3))
  bad(march(['base', 'depot'], 3), 1)
  for (const cmd of [null, {}, { type: 'constructor' }, { type: 'march' }, { type: 'demolish', link: ['length', 0] }, { type: 'demolish' },
    { type: 'research', tech: 'constructor' }, { type: 'air', from: null, to: 0 }, { type: 'base', region: 0 }, { type: 'base' }, { type: 'strike' }, { type: 'strike', kind: 'constructor', from: null, to: 'x' }, { type: 'research', tech: 'signals', level: 1 }, { type: 'wings', region: 0, count: 1 }, { type: 'standby', region: 'x' }]) bad(cmd)
  bad({ type: 'deploy', region: 'length', troops: 1 }, 0, { ...s, phase: 'deploy' })
})

test('지형은 비용이 아니라 자격이다: 고지는 통신이나 화력이 있어야 점령한다', () => {
  const enter = (tech, a, b) => entryError(ctx, scene({}, { tech: [tech, []] }), 0, id(a), id(b))
  for (const [a, b] of [['home', 'hill'], ['plain', 'beyond']]) {
    assert.match(enter([], a, b), /통신이나 화력/)
    assert.match(enter(['armor'], a, b), /통신이나 화력/)
    assert.equal(enter(['signals'], a, b), null)
    assert.equal(enter(['artillery'], a, b), null)
  }
  // 자격이 있으면 평지와 고지의 손실이 같다.
  const s = scene({}, { tech: [['signals'], []] })
  assert.deepEqual(plan(s, ['home', 'hill'], 9).steps[0].lost, plan(s, ['home', 'plain'], 9).steps[0].lost)
})

test('기술 요소를 끄면 고지 제한과 기술 보너스가 모두 없다', () => {
  const c = make({ tech: false }), s = scene({}, { c })
  assert.equal(entryError(c, s, 0, id('home'), id('hill')), null)
  assert.match(apply(c, s, 0, { type: 'research', tech: 'signals' }).error, /기술을 끄고/)
  assert.equal(income(c, s, 0).points, 0)
})

test('다리가 끊기면 보병만 건너 손실이 커지고, 복구하면 돌아온다', () => {
  const link = ['town', 'home'].map(id), path = ['home', 'town']
  let s = scene({ home: [0, 30], town: [1, 8] }, { tech: [['armor'], ['armor']] })
  const cost = state => plan(state, path, 20).steps[0].lost[0]
  const whole = cost(s)
  s = run(s, { type: 'demolish', link })
  assert.equal(movable(ctx, s, id('home')), 0, '다리 일을 한 부대는 그 턴에 움직이지 못한다')
  s = nextTurn(s)
  assert.equal(cost(s), Math.ceil(whole * ctx.rules.tech.armor.levels[0].power - 0.5), '기갑 없이 싸운다')
  const noArmor = scene({ home: [0, 30], town: [1, 8] }, { tech: [[], ['armor']] })
  assert.equal(cost(s), cost(noArmor), '보병만 있는 세력과 같아진다')
  assert.match(apply(ctx, s, 0, { type: 'demolish', link }).error, /이미 끊긴/)
  s = run(s, { type: 'rebuild', link })
  assert.ok(bridgeError(ctx, s, 0, link))
  assert.match(apply(ctx, { ...s, tired: s.tired.map(() => 0) }, 0, { type: 'rebuild', link }).error, /이미 복구/)
  s = nextTurn(s)
  assert.equal(s.bridges.find((_, i) => ctx.map.bridges[i].name === '큰다리').up, false, '한 턴으로는 안 된다')
  s = nextTurn(s)
  assert.equal(s.bridges.find((_, i) => ctx.map.bridges[i].name === '큰다리').up, true)
})

test('다리가 없는 강은 보병만 건넌다', () => {
  const s = scene({ plain: [0, 30], ford: [1, 8] }, { tech: [['armor'], ['armor']] }), cost = (path, state = s) => plan(state, path, 20).steps.at(-1).lost[0]
  assert.equal(cost(['plain', 'ford']), cost(['plain', 'ford'], { ...s, seats: s.seats.with(0, { ...s.seats[0], tech: {} }) }))
})

test('바다는 제해권이 있어야 건넌다', () => {
  let s = scene({ valley: [0, 10], plain: [0, 1], isle: [NEUTRAL, 2] })
  assert.match(plan(s, ['valley', 'bay', 'isle'], 8).error, /함대가 있는 바다/)
  s = run(s, march(['valley', 'bay'], 2))
  assert.equal(s.owner[id('bay')], 0)
  assert.equal(run(s, march(['valley', 'bay', 'isle'], 7)).owner[id('isle')], 0)
  s.seats[0].ban = ['navy']
  assert.match(plan(s, ['valley', 'strait'], 2).error, /해군/)
})

test('항모는 깊은 바다에서만 비행단의 기지가 된다', () => {
  const tech = [['signals', 'air'], []], s = scene({ plain: [0, 1], bay: [0, 2], strait: [0, 2], deep: [0, 2] }, { tech })
  s.seats[0].tech.fleet = 4
  s.seats[0].unbuilt = 1
  const base = (n, state = s) => apply(ctx, state, 0, { type: 'base', region: id(n) }).error
  assert.equal(base('deep'), undefined, '수도에서 제해권을 따라 이어진다')
  assert.ok(base('deep', { ...s, owner: s.owner.with(id('strait'), NEUTRAL) }), '중간 바다를 잃으면 끊긴다')
  assert.ok(base('bay'), '얕은 바다에는 잠수함만 들어간다')
  s.seats[0].tech.fleet = 3
  assert.ok(base('deep'), '항모 기술이 없으면 안 된다')
})

test('비행단은 공군을 연구하면 지을 수 있고, 다음 턴부터 비행기가 들어와 뜬다', () => {
  let s = scene({ plain: [NEUTRAL, 9], port: [0, 1] }, { tech: [['signals'], []] })
  assert.equal(wingCap(ctx, s, 0), 0)
  s.seats[0].points = ctx.rules.tech.air.levels[0].cost
  s = run(s, { type: 'research', tech: 'air' })
  assert.deepEqual([s.seats[0].unbuilt, sorties(ctx, s, 0), s.seats[0].points], [1, 0, 0])
  const r = apply(ctx, s, 0, { type: 'base', region: id('home') })
  assert.deepEqual(r.events, [{ type: 'base', seat: 0, region: id('home') }])
  s = r.state
  assert.deepEqual([s.seats[0].unbuilt, wingAt(s, 0, id('home')), sorties(ctx, s, 0)], [0, { at: id('home'), all: 0, ready: 0, alert: 0 }, 0])
  assert.match(apply(ctx, s, 0, strike('home', 'plain')).error, /아직 비행기가 없는/)
  assert.match(apply(ctx, s, 0, { type: 'base', region: id('port') }).error, /더 지을 수 있는/)
  s = nextTurn(s)
  assert.deepEqual([wingAt(s, 0, id('home')).all, sorties(ctx, s, 0)], [2, 1], '한 턴에 2기씩 채운다')
  assert.equal(strikePlan(ctx, s, 0, 'low', id('home'), id('plain')).hits[0].lost, 3, '비행기가 절반이면 피해도 절반이다')
  s = nextTurn(nextTurn(s))
  assert.equal(wingAt(s, 0, id('home')).all, 4, '정원에서 멈춘다')
  const c = make({ air: false })
  for (const tech of ['air', 'airdef']) assert.match(apply(c, { ...s, options: c.options }, 0, { type: 'research', tech }).error, /공군을 끄고/)
})

test('곡창은 충원을, 산업도시는 연구를 늘린다', () => {
  const gain = n => income(ctx, scene({ home: [0, 10], plain: [0, 1], [n]: [0, 1] }), 0)
  assert.ok(gain('valley').troops > gain('port').troops)
  assert.ok(gain('port').points > gain('valley').points)
})

test('지역은 지방의 등급을 물려받고, 지역에 적은 등급이 있으면 그것을 쓴다', () => {
  const grades = (c, x) => { const n = c.map.nodes[c.map.index.get(x)]; return [n.grain, n.industry] }
  assert.deepEqual([grades(ctx, 'plain'), grades(ctx, 'port')], [[4, 1], [0, 4]])
  const own = make({}, { ...field, regions: field.regions.map(r => r.id === 'plain' ? { ...r, industry: 5 } : r) })
  assert.deepEqual([grades(own, 'plain'), grades(own, 'valley')], [[4, 5], [4, 1]])
})

test('이번 턴에 움직인 부대는 다시 움직이지 못한다', () => {
  const s = run(scene({ port: [0, 1] }), march(['home', 'port'], 9))
  assert.equal(plan(s, ['port', 'town'], 1).error, undefined, '원래 있던 1명은 움직인다')
  assert.ok(plan(s, ['port', 'town'], 2).error)
})

// ── 수도 ────────────────────────────────────────────────
// 1번의 수도 town이 함락되기 직전. 1번은 town에서 이어진 port·base·camp·outpost와 멀리 떨어진 cape도 가졌다.
const joined = make({}, { ...field, links: [...field.links, ['town', 'base']] })
const beforeFall = (extra = {}, tech = []) => {
  const s = scene({ home: [0, 60], town: [1, 3], port: [1, 5], base: [1, 6], camp: [1, 6], outpost: [1, 6], cape: [1, 5], ...extra }, { tech: [[], tech] })
  s.seats[1].capital = id('town')
  return s
}
const fall = (s, c = joined) => run(s, march(['home', 'town'], 30), 0, c)

test('준비 없이 수도를 잃으면 멸망하지 않고 잔류 세력이 되어 방어만 한다', () => {
  const s = fall(beforeFall())
  assert.equal(s.seats[1].alive, true)
  assert.equal(s.seats[1].capital, null)
  assert.equal(commanded(joined, s, 1).size, 0)
  assert.equal(s.owner[id('cape')], 1, '땅과 병력은 그 자리에 남는다')
  assert.equal(s.troops[id('cape')], 5)
})

test('다음 자기 턴에 새 수도를 정하면 인접한 곳까지만 다시 통제한다', () => {
  let s = run(fall(beforeFall()), { type: 'end' }, 0, joined)
  assert.equal(s.phase, 'capital')
  assert.ok(apply(joined, s, 1, { type: 'end' }).error, '수도부터 정해야 한다')
  assert.ok(apply(joined, s, 1, { type: 'capital', region: id('home') }).error)
  s = run(s, { type: 'capital', region: id('base') }, 1, joined)
  assert.deepEqual([...commanded(joined, s, 1)].map(name).sort(), ['base', 'camp'])
  assert.equal(s.loose[id('outpost')], true, '한 칸 더 떨어진 곳은 잔류 세력')
  const all = { ...s, loose: s.loose.map(() => false), owner: s.owner }
  assert.ok(income(joined, s, 1).troops <= income(joined, all, 1).troops)
  s = run(s, { type: 'deploy', region: id('base'), troops: s.seats[1].pool }, 1, joined)
  assert.match(plan(s, ['outpost', 'fort'], 2, joined).error, /방어만/)
  assert.equal(plan(s, ['base', 'depot'], 5, joined).error, undefined, '통제하는 곳에서는 공격한다')
  s = run(s, march(['camp', 'outpost'], 2), 1, joined)
  assert.equal(s.loose[id('outpost')], false, '병력을 보내면 다시 통제한다')
  assert.equal(s.loose[id('cape')], true)
})

test('임시 수도를 준비했으면 바로 옮겨 가고 흩어지지 않는다', () => {
  const s = beforeFall()
  s.seats[1].standby = id('base')
  const after = fall(s)
  assert.equal(after.seats[1].capital, id('base'))
  assert.equal(after.seats[1].standby, null)
  assert.ok(!after.loose.some(Boolean))
  assert.deepEqual([...commanded(joined, after, 1)].map(name).sort(), ['base', 'camp', 'outpost'], '이어지지 않은 곳은 통제 밖')
})

test('수도가 포위되어도 임시 수도를 준비했으면 나머지 땅을 통제한다', () => {
  const s = scene({ home: [0, 60], town: [1, 3], base: [1, 6], camp: [1, 6] })
  s.seats[1].capital = id('town')
  assert.deepEqual([...commanded(ctx, s, 1)].map(name), ['town'])
  s.seats[1].standby = id('base')
  assert.deepEqual([...commanded(ctx, s, 1)].map(name).sort(), ['base', 'camp', 'town'])
})

test('지휘 통신망은 1단계에서 새 수도 둘레를 더 넓게, 2단계에서 모두 통제한다', () => {
  const near = run(run(fall(beforeFall({}, ['signals', 'network'])), { type: 'end' }, 0, joined), { type: 'capital', region: id('base') }, 1, joined)
  assert.deepEqual([...commanded(joined, near, 1)].map(name).sort(), ['base', 'camp', 'outpost'])
  const s = beforeFall()
  s.seats[1].tech = { signals: 1, network: 2 }
  const after = fall(s)
  assert.ok(!after.loose.some(Boolean))
  assert.ok(commanded(joined, after, 1).has(id('cape')))
})

test('통신이 끊긴 땅이 더 많거나 수도 말고 닿는 땅이 없으면, 수도를 빼앗기는 순간 진다', () => {
  // 땅이 이어져 있지 않은 맵에서는 town과 port만 닿고 base·camp·outpost·cape는 끊겨 있다.
  const s = beforeFall({ deep: [1, 4] })
  s.dug[id('camp')] = s.loose[id('cape')] = true
  s.seats[1].wings = [{ at: id('base'), all: 4, ready: 4, alert: 4 }]
  assert.deepEqual([doomed(ctx, s, 1), doomed(joined, s, 1), doomed(ctx, s, 0)], [true, false, true], '수도 한 곳뿐이면 잃는 순간 진다')
  const { state, events } = apply(ctx, s, 0, march(['home', 'town'], 30))
  assert.deepEqual(events.slice(-2), [{ type: 'eliminated', seat: 1, region: id('town'), cut: 4 }, { type: 'over', winner: 0, reason: 'capital' }])
  assert.deepEqual([state.phase, state.winner, state.reason, state.seats[1].alive, state.seats[1].wings], ['over', 0, 'capital', false, []])
  assert.deepEqual(['base', 'camp', 'cape', 'deep'].map(n => [state.owner[id(n)], state.troops[id(n)]]), [[NEUTRAL, 6], [NEUTRAL, 6], [NEUTRAL, 5], [NEUTRAL, 0]], '남은 땅은 중립이 되고 병력은 그대로다')
  assert.ok(![...state.loose, ...state.dug].some(Boolean))
  // 끊긴 땅이 적어도 수도 말고 닿는 땅이 없으면 진다.
  assert.equal(doomed(ctx, beforeFall({ port: [NEUTRAL, 1], camp: [NEUTRAL, 1], outpost: [NEUTRAL, 1], cape: [NEUTRAL, 1] }), 1), true)
  // 닿는 땅과 끊긴 땅이 같으면 지지 않는다.
  assert.equal(doomed(ctx, beforeFall({ outpost: [NEUTRAL, 1], cape: [NEUTRAL, 1] }), 1), false)
})

test('임시 수도로 이어지거나 독립 지휘가 있으면 떨어진 땅도 끊긴 것이 아니다', () => {
  const free = beforeFall(), ready = beforeFall({ cape: [NEUTRAL, 1] })
  free.seats[1].tech = { network: 2 }
  ready.seats[1].standby = id('base')
  assert.deepEqual([doomed(ctx, free, 1), doomed(ctx, ready, 1)], [false, false])
  assert.deepEqual([fall(ready, ctx).seats[1].capital, fall(free, ctx).seats[1].alive], [id('base'), true])
})

test('여럿이 겨루면 진 세력만 빠지고 나머지는 이어서 싸운다', () => {
  const s = createGame(ctx, { seats: 3 })
  for (const [n, seat, troops] of [['home', 0, 60], ['town', 1, 3], ['port', 1, 3], ['base', 1, 5], ['camp', 1, 5], ['outpost', 1, 5], ['cape', 2, 5]]) { s.owner[id(n)] = seat; s.troops[id(n)] = troops }
  Object.assign(s, { phase: 'ops', turn: 0 })
  for (const [k, n] of [[0, 'home'], [1, 'town'], [2, 'cape']]) s.seats[k].capital = id(n)
  s.bridges[0].by = 1
  const after = fall(s, ctx)
  assert.deepEqual([after.phase, after.seats.map(x => x.alive), after.owner[id('camp')], after.bridges[0].by], ['ops', [true, false, true], NEUTRAL, null])
  assert.equal(run(after, { type: 'end' }).turn, 2)
})

test('지휘 통신망은 고지를 가져야 연구하고, 끝까지 연구하면 잔류 세력이 돌아온다', () => {
  let s = scene({ cape: [0, 3] }, { tech: [['signals'], []] })
  s.seats[0].points = 50
  s.loose[id('cape')] = true
  assert.match(apply(ctx, s, 0, { type: 'research', tech: 'network' }).error, /고지/)
  s.owner[id('hill')] = 0
  s = run(s, { type: 'research', tech: 'network' })
  assert.equal(s.loose[id('cape')], true)
  s.owner[id('hill')] = NEUTRAL // 2단계부터는 고지를 보지 않는다
  s = run(s, { type: 'research', tech: 'network' })
  assert.ok(commanded(ctx, s, 0).has(id('cape')))
  assert.equal(s.loose[id('cape')], false)
})

// ── 기술 단계와 비행단 ──────────────────────────────────

test('기술은 한 단계씩 비용을 내고 연구하며, 마지막 단계에서 멈춘다', () => {
  let s = scene()
  s.seats[0].points = 100
  const { levels } = ctx.rules.tech.armor
  levels.forEach(({ cost }, k) => {
    const before = s.seats[0].points, r = apply(ctx, s, 0, { type: 'research', tech: 'armor' })
    assert.deepEqual(r.events, [{ type: 'research', seat: 0, tech: 'armor', level: k + 1 }])
    s = r.state
    assert.deepEqual([level(s, 0, 'armor'), before - s.seats[0].points, strength(ctx, s, 0, id('home'), id('plain'), true)], [k + 1, cost, levels[k].power])
  })
  assert.match(researchError(ctx, s, 0, 'armor'), /끝까지 연구한/)
  assert.equal(effect(ctx, s, 0, 'armor', '없는 항목', 7), 7)
})

test('비행단은 산업과 공군 단계 가운데 작은 쪽까지 늘고, 0은 제한이 없다는 뜻이다', () => {
  const rich = (rules = {}) => make({}, { ...field, rules, regions: field.regions.map(r => ({ ...r, industry: 5 })) })
  const cap = (c, air) => { const s = scene({}, { c }); for (const i of c.map.land) s.owner[i] = 0; s.seats[0].tech = { signals: 1, air }; return wingCap(c, s, 0) }
  assert.deepEqual([1, 2, 3].map(n => cap(rich(), n)), [3, 6, 7], '이어진 산업 75, 비행단마다 12')
  assert.equal(cap(rich({ air: { maxWings: 2 } }), 3), 2)
  const off = make({ tech: false }, { ...field, regions: field.regions.map(r => ({ ...r, industry: 5 })) }), s = scene({}, { c: off })
  for (const i of off.map.land) s.owner[i] = 0
  assert.equal(wingCap(off, s, 0), 7, '기술을 끄면 마지막 단계로 본다')
})

const wing = (n, all = 4) => ({ at: id(n), all, ready: all, alert: all })
/** 0번은 home과 port에 비행단이 있다. levels는 세력마다 [공군, 방공망] 단계다. */
const flying = (land = {}, levels = [[1, 0], [0, 0]]) => {
  const s = scene({ port: [0, 5], town: [1, 10], plain: [NEUTRAL, 3], ...land })
  levels.forEach(([air, airdef], i) => { s.seats[i].tech = { ...(air ? { signals: 1, air } : {}), ...(airdef ? { airdef } : {}) } })
  s.seats[0].wings = ['home', 'port'].map(n => wing(n))
  s.seats[1].capital = id('town')
  return s
}
const strike = (from, to, kind = 'low') => ({ type: 'strike', kind, from: id(from), to: id(to) })
const bomb = (s, kind = 'low', from = 'home', to = 'town', c = ctx) => strikePlan(c, s, 0, kind, id(from), id(to))

test('폭격은 미리 본 만큼 지상 병력만 줄이고, 비워도 땅은 지상군이 들어갈 때까지 그대로다', () => {
  let s = flying()
  const seen = bomb(s, 'low', 'home', 'plain'), r = apply(ctx, s, 0, strike('home', 'plain'))
  assert.deepEqual(seen, { hits: [{ at: id('plain'), def: NEUTRAL, lost: 3, left: 0 }], duel: null }, '있는 병력보다 많이 줄이지 않는다')
  assert.deepEqual(r.events, [{ type: 'strike', seat: 0, kind: 'low', from: id('home'), to: id('plain'), ...seen }])
  assert.deepEqual([r.state.cleared[id('plain')], r.state.owner[id('plain')]], [true, NEUTRAL])
  assert.deepEqual(wingAt(r.state, 0, id('home')), { at: id('home'), all: 4, ready: 0, alert: 4 }, '맞붙지 않은 편대는 잃지 않는다')
  assert.equal(movable(ctx, r.state, id('home')), 9, '공군은 지상군의 움직임을 쓰지 않는다')
  assert.match(apply(ctx, r.state, 0, strike('home', 'town')).error, /이미 모두 뜬/)
  s = run(run(s, strike('port', 'town')), strike('home', 'town'))
  assert.deepEqual([s.troops[id('town')], s.cleared[id('town')], sorties(ctx, s, 0)], [0, true, 0], '한 곳을 여럿이 칠 수 있다')
  assert.deepEqual(run(r.state, { type: 'end' }).cleared.filter(Boolean), [], '차례가 바뀌면 지운다')
})

test('편대의 종류마다 피해와 거리가 다르고, 방공망은 단계마다 막는 고도가 올라간다', () => {
  const lost = airdef => ['low', 'mid', 'high', 'stealth'].map(kind => bomb(flying({ town: [1, 20] }, [[4, 0], [0, airdef]]), kind).hits[0].lost)
  assert.deepEqual([0, 1, 2, 3, 4].map(lost), [[6, 5, 3, 8], [3, 5, 3, 8], [2, 3, 3, 8], [2, 1, 2, 8], [2, 1, 1, 4]])
  const cut = flying({ plain: [1, 20] }, [[4, 0], [0, 4]])
  assert.equal(bomb(cut, 'low', 'home', 'plain').hits[0].lost, 6, '통제가 끊긴 곳은 방공망이 지키지 않는다')
  const far = kind => bomb(flying({ depot: [1, 2] }, [[4, 0], [0, 0]]), kind, 'home', 'depot').error
  assert.match(far('low'), /2칸 안만/)
  assert.match(far('high'), /4칸 안만/)
  assert.deepEqual([1, 2, 3, 4].map(n => [kindsOf(ctx, flying({}, [[n, 0], [0, 0]]), 0).length, flightCap(ctx, flying({}, [[n, 0], [0, 0]]), 0)]), [[1, 1], [2, 1], [3, 2], [4, 2]])
  assert.match(bomb(flying(), 'mid').error, /아직 띄울 수 없는/)
})

test('고고도 폭격은 맞닿은 곳까지 함께 치고, 내 땅과 고르지 않은 바다는 치지 않는다', () => {
  let s = flying({ valley: [NEUTRAL, 3], bay: [1, 3], beyond: [NEUTRAL, 2], ford: [1, 5], isle: [NEUTRAL, 3] }, [[3, 0], [0, 3]])
  s.seats[1].capital = id('base')
  const { hits } = bomb(s, 'high', 'home', 'plain')
  assert.deepEqual(hits.map(h => [name(h.at), h.lost, h.left]), [['plain', 3, 0], ['ford', 3, 2], ['beyond', 2, 0], ['valley', 3, 0]])
  s = run(s, strike('home', 'plain', 'high'))
  for (const h of hits) assert.equal(s.troops[h.at], h.left)
  assert.deepEqual([s.troops[id('home')], s.troops[id('bay')]], [10, 3])
  const path = ['home', 'plain', 'valley', 'edge']
  s.owner[id('edge')] = NEUTRAL
  s.troops[id('edge')] = 1
  assert.deepEqual(plan(s, path, 9).steps.map(x => !!x.cleared), [true, true, false], '비운 곳을 지나 한 칸 더 간다')
  assert.deepEqual(bomb(s, 'high', 'port', 'bay').hits.map(h => name(h.at))[0], 'bay', '바다는 고른 곳일 때 맞는다')
})

test('공중전은 비행기 수와 기술 점수를 곱해 견준다', () => {
  const { survive } = ctx.rules.air, meet = (a, b, keep = survive) => clash([a, 3], [b, 10], keep)
  assert.deepEqual([meet(1, 1), meet(2, 1), meet(4, 1), meet(7, 2), meet(10, 3)], [[0, 1], [0, 0], [1, 0], [0, 0], [0, 0]], '3점과 10점. 나머지가 0.5대 이상이면 생환, 모자라면 격추')
  assert.deepEqual([clash([3, 2], [1, 5], 0.5), clash([3, 2], [1, 5], 0.51)], [[1, 0], [0, 0]], '나머지가 딱 절반이면 살아남는다')
  assert.deepEqual([clash([3, 0.2], [1, 0.5], 0.5), clash([3, 0.1], [1, 0.3], 0)], [[1, 0], [0, 0]], '소수 점수에서도 경계가 흔들리지 않는다')
  assert.deepEqual([clash([4, 3], [1, 6], 0), clash([4, 3], [0, 6], 0.5)], [[2, 0], [4, 0]], '나누어떨어지면 더 살지 않는다')
})

test('비행기는 맞붙을 때만 잃고, 미리 본 손실이 그대로 나온다', () => {
  const fight = (mine, theirs, change = () => {}) => {
    const s = flying({ town: [1, 20], base: [1, 5] }, [[mine, 0], [theirs, 0]])
    s.seats[1].capital = id('town')
    s.seats[1].wings = [wing('town')]
    change(s)
    return s
  }
  const duel = (...args) => { const { duel } = bomb(fight(...args)); return duel && [duel.lost, duel.killed] }
  // 세로줄이 폭격한 쪽, 가로줄이 막은 쪽의 공군 단계다. 한 편대끼리 맞붙어 잃는 수를 적는다.
  assert.deepEqual([1, 2, 3, 4].map(a => [1, 2, 3, 4].map(b => duel(a, b).join(':')).join(' ')), ['4:4 4:2 4:1 4:1', '2:4 4:4 4:2 4:2', '1:4 2:4 4:4 4:3', '1:4 2:4 3:4 4:4'])
  let s = fight(2, 1), seen = bomb(s), r = apply(ctx, s, 0, strike('home', 'town'))
  assert.deepEqual([seen.hits[0].lost, seen.duel], [3, { seat: 1, at: id('town'), lost: 2, killed: 4 }], '살아남은 만큼만 폭격한다')
  assert.deepEqual([r.events[0].hits, r.events[0].duel], [seen.hits, seen.duel])
  assert.deepEqual([wingAt(r.state, 0, id('home')), wingAt(r.state, 1, id('town'))], [{ at: id('home'), all: 2, ready: 0, alert: 4 }, { at: id('town'), all: 0, ready: 4, alert: 0 }])
  assert.equal(bomb(r.state, 'low', 'port').duel, null, '한 차례에 정원까지만 요격한다')
  s = apply(ctx, fight(1, 3), 0, strike('home', 'town'))
  assert.deepEqual([s.events[0].hits, s.state.troops[id('town')], wingAt(s.state, 0, id('home')).all], [[], 20, 0], '모두 격추되면 폭격하지 못한다')
  assert.equal(duel(1, 1, s => { s.seats[1].fuel = 0 }), null, '항공유가 없으면 요격도 못 한다')
  assert.equal(duel(1, 1, s => { s.seats[1].capital = id('base'); s.seats[1].wings = [wing('town')] }), null, '통제가 끊긴 땅에서는 요격이 없다')
  assert.equal(bomb(fight(4, 3), 'stealth').duel, null, '스텔스는 스텔스가 있는 상대만 요격한다')
  assert.deepEqual([bomb(fight(4, 4), 'stealth').duel.lost, bomb(fight(4, 3), 'low').duel.lost], [4, 3])
})

test('상대 턴에 요격한 비행기는 다시 요격하고, 격추된 비행기는 내 턴에 채워진다', () => {
  let s = flying({ town: [1, 20] }, [[2, 0], [1, 0]])
  s.seats[1].capital = id('town')
  s.seats[1].wings = [wing('town')]
  s = run(s, strike('home', 'town'))
  s = run(s, { type: 'end' })
  assert.deepEqual([wingAt(s, 1, id('town')), wingAt(s, 0, id('home'))], [wing('town', 2), { at: id('home'), all: 2, ready: 0, alert: 2 }], '내 턴에 떴어도 상대 턴에는 요격한다')
  s = run(deployAll(s), { type: 'end' })
  assert.deepEqual(wingAt(s, 0, id('home')), wing('home', 4))
})

test('항공유는 한 턴에 띄우는 편대 수를 막는다', () => {
  const s = flying({ town: [1, 40] })
  s.seats[0].fuel = 1
  assert.equal(sorties(ctx, s, 0), 1)
  const after = run(s, strike('home', 'town'))
  assert.deepEqual([sorties(ctx, after, 0), strikers(ctx, after, 0, 'low', id('town'))], [0, []])
  assert.match(bomb(after, 'low', 'port').error, /다 썼습니다/)
  s.seats[0].fuel = 0
  assert.match(bomb(s).error, /항공유가 없어/)
})

test('칠 수 없는 까닭은 저마다 다르고, 알맞은 편대를 골라 준다', () => {
  const s = flying({ valley: [NEUTRAL, 0], far: [NEUTRAL, 2] }), used = run(s, strike('home', 'town'))
  const why = [bomb(s, 'low', 'home', 'far'), bomb(s, 'low', 'home', 'port'), bomb(s, 'low', 'home', 'valley'), bomb(s, 'low', 'hill'), bomb(used), bomb({ ...s, seats: s.seats.with(0, { ...s.seats[0], fuel: 0 }) })].map(x => x.error)
  assert.ok(why.every(Boolean) && new Set(why).size === why.length, why.join(' / '))
  assert.deepEqual([strikers(ctx, s, 0, 'low', id('town')), strikers(ctx, used, 0, 'low', id('town'))], [[id('home'), id('port')], [id('port')]])
  assert.equal(bestStrike(ctx, s, 0, id('valley')), null)
  const pick = troops => bestStrike(ctx, flying({ town: [1, troops] }, [[4, 0], [0, 0]]), 0, id('town')).kind
  assert.deepEqual([3, 5, 6, 8, 20].map(pick), ['high', 'mid', 'low', 'stealth', 'stealth'], '비울 수 있으면 힘이 덜 남는 것, 없으면 가장 세게 치는 것')
})

test('병력이 0이 되어도 비행단은 남고, 지역을 빼앗기면 비행기까지 잃는다', () => {
  let s = flying({ town: [1, 6], base: [1, 5] }, [[1, 0], [1, 0]])
  s.seats[1].capital = id('base')
  s.seats[1].wings = [{ ...wing('town'), alert: 0 }]
  s = run(s, strike('home', 'town'))
  assert.deepEqual([s.troops[id('town')], wingAt(s, 1, id('town')).all], [0, 4])
  s = run(s, march(['home', 'town'], 5))
  assert.deepEqual(s.seats[1].wings, [])
  s = run(s, { type: 'end' })
  assert.equal(s.seats[1].unbuilt, 1, '잃은 만큼 다시 지을 수 있다')
})

test('지키는 병력이 없으면 비행단은 쉬고, 비행기는 그대로 있다가 병력을 두면 바로 뜬다', () => {
  let s = flying({ home: [0, 20], town: [1, 30] }, [[1, 0], [1, 0]])
  s.seats[0].wings = [wing('port', 2), wing('home')]
  s.troops[id('port')] = 0
  assert.deepEqual([wingError(ctx, s, 0, id('home')), wingError(ctx, s, 0, id('port')), wingError(ctx, s, 0, id('plain'))], [null, '지키는 병력이 없어 비행단이 쉽니다', '비행단이 없는 곳입니다'])
  assert.equal(bomb(s, 'low', 'port').error, wingError(ctx, s, 0, id('port')))
  assert.deepEqual([sorties(ctx, s, 0), strikers(ctx, s, 0, 'low', id('town')), bestStrike(ctx, s, 0, id('town')).from], [1, [id('home')], id('home')])
  s = nextTurnStart(s)
  assert.deepEqual([wingAt(s, 0, id('port')), wingAt(s, 0, id('home')).all], [wing('port', 2), 4], '비행기는 남지만 채워지지 않는다')
  s = run(s, { type: 'deploy', region: id('port'), troops: s.seats[0].pool })
  assert.equal(bomb(s, 'low', 'port').error, undefined, '배치한 그 턴에 바로 뜬다')
  assert.equal(wingAt(nextTurn(s), 0, id('port')).all, 4)
  const cut = flying()
  cut.owner[id('port')] = NEUTRAL
  Object.assign(cut.seats[0], { wings: [wing('valley')] })
  Object.assign(cut.owner, { [id('valley')]: 0 })
  cut.troops[id('valley')] = 3
  assert.match(wingError(ctx, cut, 0, id('valley')), /수도와 끊겨/)
})

test('상대 기지를 폭격, 포격, 미사일로 비우면 그 순간부터 요격하지 못한다', () => {
  const s = flying({ home: [0, 20], town: [1, 5], plain: [0, 1] }, [[1, 0], [1, 0]])
  s.seats[0].tech.artillery = 4
  s.seats[1].wings = [wing('town')]
  s.seats[0].wings = [wing('home'), wing('port')]
  s.owner[id('ford')] = 1
  s.troops[id('ford')] = 9
  s.seats[1].standby = id('ford')
  assert.ok(bomb(s, 'low', 'home', 'town').duel)
  for (const cmd of [{ type: 'shell', from: id('home'), to: id('town') }, { type: 'missile', to: id('town') }]) {
    const after = run(s, cmd)
    assert.deepEqual([after.troops[id('town')], wingAt(after, 1, id('town')).all], [0, 4])
    after.seats[1].wings.push(wing('ford'))
    assert.equal(bomb(after, 'low', 'home', 'ford').duel.at, id('ford'), '빈 기지는 요격에 끼지 않는다')
  }
})

test('병력이 없는 곳에는 샌드박스에서도 비행단을 두지 못한다', () => {
  const s = flying({ plain: [0, 0] })
  s.seats[0].unbuilt = 1
  assert.match(apply(ctx, s, 0, { type: 'base', region: id('plain') }).error, /병력이 있는 곳에만/)
  const c = make({ sandbox: 0 }), free = { ...s, options: c.options }
  assert.equal(canWing(c, free, 0, id('plain')), false)
  assert.match(apply(c, free, 0, { type: 'wings', region: id('plain'), count: 1 }).error, /병력이 있는 곳에만/)
  assert.match(apply(c, free, 0, { type: 'wings', region: id('plain'), count: 0 }).error, /병력이 있는 곳에만/)
  free.seats[0].wings.push(wing('plain'))
  assert.equal(wingAt(run(free, { type: 'wings', region: id('plain'), count: 0 }, 0, c), 0, id('plain')), null, '이미 있는 비행단을 빼는 것은 된다')
  assert.ok(apply(ctx, { ...free, options: s.options }, 0, { type: 'wings', region: id('plain'), count: 0 }).error)
})

test('함대를 없애면 빈 바다가 되고, 항모의 비행단도 잃는다', () => {
  let s = flying({ cape: [0, 5], deep: [1, 3], strait: [1, 1], bay: [1, 1], valley: [1, 5] }, [[1, 0], [1, 0]])
  Object.assign(s.seats[0], { wings: [wing('cape')], standby: id('cape') })
  s.seats[1].capital = id('base')
  s.seats[1].tech.fleet = 4
  s.seats[1].wings = [wing('deep')]
  s = run(s, strike('cape', 'deep'))
  assert.deepEqual([s.owner[id('deep')], s.troops[id('deep')], s.seats[1].wings], [NEUTRAL, 0, []])
})

test('연구 거점을 통제하면 맡은 기술이 싸지고, 할인에는 한계가 있다', () => {
  const map = structuredClone(field), hubs = ['home', 'port', 'plain', 'valley', 'cape']
  for (const r of map.regions) if (hubs.includes(r.id)) r.hub = ['armor', 'airdef']
  const c = make({}, map), cost = land => techCost(c, scene(land, { c }), 0, 'armor')
  assert.deepEqual([cost({}), cost({ port: [0, 1] }), cost({ port: [0, 1], plain: [0, 1], valley: [0, 1] }), cost({ cape: [0, 1] })], [8, 6, 5, 8], '10점에서 거점마다 20%, 50%까지. 끊긴 거점은 세지 않는다')
  let s = scene({}, { c })
  assert.deepEqual([techCost(c, s, 0, 'airdef'), techCost(c, s, 0, 'signals')], [7, 6], '남는 점수는 올린다')
  s.seats[0].points = 8
  s = run(s, { type: 'research', tech: 'armor' }, 0, c)
  assert.equal(s.seats[0].points, 0)
  s.seats[0].tech.armor = 4
  assert.equal(techCost(c, s, 0, 'armor'), null)
})

test('산업이 줄어도 지은 비행단은 남고, 통제가 끊긴 비행단은 쉰다', () => {
  let s = scene({ port: [1, 1], town: [1, 9], base: [1, 5], home: [0, 40] }, { tech: [[], ['signals', 'air']] })
  s.seats[1].capital = id('town')
  s.seats[1].wings = [wing('base', 2), wing('port')]
  s = run(s, { type: 'end' })
  assert.deepEqual(s.seats[1].wings, [{ at: id('base'), all: 2, ready: 0, alert: 2 }, wing('port')])
  s.seats[1].wings.push(wing('town'))
  assert.match(apply(ctx, s, 1, { type: 'base', region: id('town') }).error, /더 지을 수 있는/)
})

// ── 연구 단계의 기능 ────────────────────────────────────

/** 세력마다 { 기술: 단계 }를 준다. */
const skilled = (land, mine = {}, theirs = {}) => { const s = scene(land); s.seats[0].tech = mine; s.seats[1].tech = theirs; return s }

test('기능은 1단계부터 지금 단계까지 모두 쓰고, 어느 기술에 적어도 작동한다', () => {
  const s = skilled({}, { signals: 3 })
  assert.deepEqual(['highland', 'joint', 'follow', 'jamming', 'shell'].map(x => perk(ctx, s, 0, x)), [true, true, true, false, false])
  const moved = make({}, { ...field, rules: { tech: { engineer: { levels: [{ cost: 1, perks: ['missile', 'ford'], power: 2, reach: 1 }] } } } })
  s.seats[0].tech = { engineer: 1 }
  assert.deepEqual([perk(moved, s, 0, 'missile'), perk(moved, s, 0, 'repair'), strength(moved, s, 0, id('home'), id('plain'), false), moveReach(moved, s, 0)], [true, false, 2, 4])
  const off = make({ tech: false })
  assert.deepEqual(['joint', 'missile', 'entrench'].map(x => perk(off, { ...s, options: off.options, seats: s.seats.map(x => ({ ...x, tech: { signals: 4, artillery: 4, engineer: 3 } })) }, 0, x)), [false, false, false], '기술을 끄면 기능이 없다')
})

test('기술을 끈 게임에서 고지와 깊은 바다는 금지한 세력만 막힌다', () => {
  const c = make({ tech: false }, { ...field, seas: field.seas.map(x => x.id === 'deep' ? { ...x, allow: ['carrier'] } : x) }), s = scene({ strait: [0, 2] }, { c })
  const enter = (a, b) => entryError(c, s, 0, id(a), id(b))
  assert.deepEqual([enter('home', 'hill'), enter('strait', 'deep')], [null, null])
  s.seats[0].ban = ['signals', 'artillery']
  s.seats[0].limit = { fleet: 3 }
  assert.match(enter('home', 'hill'), /통신이나 화력/)
  assert.match(enter('strait', 'deep'), /함대가 없습니다/)
})

test('합동 공격은 병력을 더하고 상대의 방어 배율을 없앤다', () => {
  const land = { home: [0, 8], port: [0, 8], town: [1, 10] }, unit = (n, troops) => ({ at: id(n), troops }), both = [unit('home', 7), unit('port', 7)]
  let s = skilled(land, { signals: 2, armor: 1 })
  assert.match(jointPlan(ctx, skilled(land, { signals: 1 }), 0, id('town'), both).error, /아직/)
  assert.deepEqual(joiners(ctx, s, 0, id('town')), [unit('port', 7), unit('home', 7)].sort((a, b) => [...ctx.map.near[id('town')].keys()].indexOf(a.at) - [...ctx.map.near[id('town')].keys()].indexOf(b.at)))
  const seen = jointPlan(ctx, s, 0, id('town'), both), r = apply(ctx, s, 0, { type: 'joint', to: id('town'), from: both })
  assert.deepEqual(seen, { def: 1, power: [1.25, 1], lost: [8, 10], win: true, stay: 6 })
  assert.deepEqual(r.events[0], { type: 'battle', seat: 0, to: id('town'), ...seen, from: both })
  assert.deepEqual(['home', 'port', 'town'].map(n => r.state.troops[id(n)]), [1, 1, 6])
  assert.equal(movable(ctx, r.state, id('town')), 0, '들어간 부대는 더 움직이지 못한다')
  s.bridges[0].up = false
  assert.equal(jointPlan(ctx, s, 0, id('town'), both).power[0], 1.125, '끊긴 강을 건너는 부대는 보병뿐이라 평균이 낮아진다')
  s.bridges[0].up = true
  s.seats[1].capital = id('town')
  assert.equal(jointPlan(ctx, s, 0, id('town'), both).power[1], ctx.rules.combat.capital, '수도 배율은 남는다')
  s.seats[1].capital = id('base')
  s.troops[id('town')] = 30
  const lost = jointPlan(ctx, s, 0, id('town'), both), after = run(s, { type: 'joint', to: id('town'), from: both })
  assert.deepEqual([lost.win, lost.lost, lost.stay, after.troops[id('town')], after.owner[id('town')]], [false, [14, 17], 0, 13, 1])
  for (const from of [[both[0]], [both[0], both[0]], [both[0], unit('port', 8)], [both[0], unit('plain', 1)], null, [null, null]]) assert.ok(jointPlan(ctx, s, 0, id('town'), from).error)
  s.tired[id('port')] = 8
  assert.deepEqual(joiners(ctx, s, 0, id('town')).map(x => name(x.at)), ['home'], '이미 움직인 부대는 빠진다')
})

test('이동 뒤 진격은 내 땅 1칸 뒤에만 이어지고, 진격은 여전히 1칸이다', () => {
  const land = { home: [0, 20], plain: [0, 1], valley: [NEUTRAL, 1], edge: [NEUTRAL, 1], port: [0, 1] }, path = ['home', 'plain', 'valley']
  assert.match(plan(skilled(land, { signals: 2 }), path, 9).error, /옮긴 부대는/)
  const s = skilled(land, { signals: 3 })
  assert.deepEqual(plan(s, path, 9).steps.map(x => [x.own, x.stay]), [[true, 0], [false, 7]])
  assert.match(plan(s, [...path, 'edge'], 9).error, /1칸만 진격/)
  s.troops[id('port')] = 9
  assert.match(plan(s, ['port', ...path], 5).error, /1칸만 옮긴 부대/)
  s.cleared[id('edge')] = true
  assert.equal(plan(s, [...path, 'edge'], 9).error, undefined, '공군이 비운 곳은 세지 않는다')
})

test('전자전은 방공망을 한 단계 낮추고, 이지스는 함대가 있는 바다와 해안을 한 단계 높인다', () => {
  const land = { valley: [1, 9], bay: [1, 2], base: [1, 5] }, see = (mine, theirs, at = 'valley', kind = 'mid') => { const s = skilled(land, mine, theirs); s.seats[1].capital = id('valley'); return blockOf(ctx, s, 0, id(at), kind) }
  assert.deepEqual([see({}, { airdef: 2 }), see({ signals: 4 }, { airdef: 2 }), see({ signals: 4 }, { airdef: 1 }, 'valley', 'low')], [0.5, 0, 0])
  assert.deepEqual([see({}, { airdef: 2, fleet: 3 }), see({}, { airdef: 2, fleet: 3 }, 'bay'), see({}, { fleet: 3 }, 'valley', 'low'), see({}, { airdef: 4, fleet: 3 }, 'valley', 'stealth')], [0.75, 0.75, 0.5, 0.5])
  assert.deepEqual([see({ signals: 4 }, { airdef: 2, fleet: 3 }), see({}, { airdef: 4 }, 'base', 'low')], [0.5, 0], '통제가 끊긴 곳은 지키지 않는다')
  const s = skilled({ ...land, home: [0, 10], plain: [0, 1] }, { signals: 4, air: 4 }, { airdef: 1 })
  s.seats[1].capital = id('valley')
  s.seats[0].wings = [wing('home')]
  assert.equal(bomb(s, 'low', 'home', 'valley').hits[0].lost, 6)
})

test('포격은 움직이지 않은 병력만큼 줄이고, 쏜 부대는 움직이지 못한다', () => {
  const land = { home: [0, 21], town: [1, 9], plain: [NEUTRAL, 2], valley: [NEUTRAL, 3] }, shell = (s, from, to) => shellPlan(ctx, s, 0, id(from), id(to))
  assert.match(shell(skilled(land, { artillery: 1 }), 'home', 'town').error, /아직/)
  let s = skilled(land, { artillery: 2 })
  assert.match(shell(s, 'home', 'valley').error, /1칸 안만/)
  assert.deepEqual(shell(s, 'home', 'town'), { from: id('home'), hit: { at: id('town'), def: 1, lost: 6, left: 3 } })
  s.tired[id('home')] = 11
  assert.equal(shell(s, 'home', 'town').hit.lost, 3, '움직이지 않은 10명만 쏜다')
  s.tired[id('home')] = 0
  const r = apply(ctx, s, 0, { type: 'shell', from: id('home'), to: id('plain') })
  assert.deepEqual(r.events, [{ type: 'shell', seat: 0, from: id('home'), to: id('plain'), hit: { at: id('plain'), def: NEUTRAL, lost: 2, left: 0 } }])
  assert.deepEqual([movable(ctx, r.state, id('home')), r.state.cleared[id('plain')], r.state.owner[id('plain')]], [0, false, NEUTRAL])
  assert.match(apply(ctx, r.state, 0, { type: 'shell', from: id('home'), to: id('town') }).error, /이미 움직인/)
  assert.match(plan({ ...r.state, tired: s.tired }, ['home', 'plain', 'valley'], 9).error, /1칸만 진격/, '포격으로 비운 곳은 칸에 센다')
  s = skilled({ ...land, port: [0, 4] }, { artillery: 3 })
  assert.equal(shell(s, 'home', 'valley').hit.lost, 3, '다연장로켓은 2칸까지 닿는다')
  assert.deepEqual(shellers(ctx, s, 0, id('town')).map(name), ['home', 'port'], '피해가 큰 것부터')
  assert.equal(shell(s, 'port', 'town').hit.lost, 1, '적어도 1명')
})

test('부대가 나간 곳에 남은 병력은 그 턴에 포격하지 못한다', () => {
  const land = { home: [0, 20], port: [0, 20], plain: [0, 5], valley: [0, 9], bay: [0, 9], isle: [1, 9], town: [1, 30] }
  const s = skilled(land, { signals: 2, artillery: 3, fleet: 2 }), why = (state, from, to = 'town') => shellPlan(ctx, state, 0, id(from), id(to)).error
  assert.equal(why(s, 'home') ?? why(s, 'port') ?? why(s, 'bay', 'isle'), undefined)
  const unit = (n, troops) => ({ at: id(n), troops })
  for (const [cmd, from, to] of [[march(['home', 'town'], 5), 'home'], [march(['home', 'plain'], 5), 'home'], [march(['bay', 'isle'], 3), 'bay', 'isle'], [{ type: 'joint', to: id('town'), from: [unit('home', 3), unit('port', 3)] }, 'port']]) {
    const after = run(s, cmd)
    assert.match(why(after, from, to), /부대가 나간 곳/)
    assert.equal(why(nextTurn(after), from, to), undefined, '다음 턴에는 다시 쏜다')
  }
  assert.equal(why(run(s, march(['home', 'plain'], 5)), 'plain'), undefined, '부대가 들어온 곳에 원래 있던 병력은 쏜다')
  const c = make({ sandbox: 0 })
  assert.equal(shellPlan(c, run({ ...s, options: c.options }, march(['home', 'plain'], 5), 0, c), 0, id('home'), id('town')).error, undefined, '샌드박스에서는 거듭 움직인다')
})

test('함포는 움직이지 않은 함대가 맞닿은 해안만 친다', () => {
  const land = { plain: [0, 2], bay: [0, 10], valley: [1, 8], isle: [NEUTRAL, 2], edge: [1, 3] }, shell = (s, to) => shellPlan(ctx, s, 0, id('bay'), id(to))
  assert.match(shell(skilled(land, { fleet: 1, artillery: 3 }), 'valley').error, /함포/)
  const s = skilled(land, { fleet: 2, artillery: 3 })
  assert.equal(shell(s, 'valley').hit.lost, 3)
  assert.match(shell(s, 'edge').error, /1칸 안만/, '다연장로켓이 있어도 함포는 1칸이다')
  s.owner[id('strait')] = 1
  s.troops[id('strait')] = 3
  assert.match(shell(s, 'strait').error, /바다는 포격/)
})

test('미사일은 한 턴에 한 번, 고고도 방공망만큼 막히고 비행기와 상관없다', () => {
  const land = { depot: [1, 9], edge: [0, 1], valley: [0, 1], plain: [0, 1] }, fire = (s, to = 'depot') => missilePlan(ctx, s, 0, id(to))
  assert.match(fire(skilled(land, { artillery: 3 })).error, /아직/)
  let s = skilled(land, { artillery: 4 }, { airdef: 3 })
  assert.deepEqual(fire(s), { from: id('edge'), hit: { at: id('depot'), def: 1, lost: 3, left: 6 } })
  s.seats[0].tech.signals = 4
  assert.equal(fire(s).hit.lost, 5, '전자전은 미사일에도 듣는다')
  const near = make({}, { ...field, rules: { fire: { missileRange: 1 } } })
  assert.match(missilePlan(near, s, 0, id('depot')).error, /1칸 안만/)
  Object.assign(s.seats[1], { wings: [wing('depot')] })
  s.troops[id('depot')] = 5
  const r = apply(ctx, s, 0, { type: 'missile', to: id('depot') })
  assert.deepEqual([r.events[0].type, r.state.troops[id('depot')], r.state.cleared[id('depot')], r.state.seats[1].wings], ['missile', 0, false, [wing('depot')]])
  assert.match(fire(r.state, 'base').error, /한 번만/)
  assert.equal(nextTurn(r.state).seats[0].fired, false)
})

test('기계화 보병은 공군이 비운 곳에 절반만 남긴다', () => {
  const walk = (tech, garrison) => {
    const c = make({}, { ...field, rules: { march: { garrison } } }), s = skilled({ home: [0, 40], plain: [NEUTRAL, 0], valley: [NEUTRAL, 0], edge: [NEUTRAL, 0], far: [NEUTRAL, 1] }, tech)
    for (const n of ['plain', 'valley', 'edge']) s.cleared[id(n)] = true
    const path = ['home', 'plain', 'valley', 'edge', 'far'], { steps } = plan(s, path, 30, c), after = run(s, march(path, 30), 0, c)
    assert.deepEqual(steps.map(x => x.stay), steps.map(x => after.troops[x.to]), '미리 본 그대로 남는다')
    return steps.slice(0, 3).map(x => x.stay)
  }
  assert.deepEqual([walk({ armor: 1 }, 1), walk({ armor: 2 }, 1), walk({ armor: 2 }, 3), walk({}, 3)], [[1, 1, 1], [1, 0, 1], [2, 1, 2], [3, 3, 3]])
})

test('도하는 끊긴 강에서, 상륙함은 바다에서 기갑을 함께 보낸다', () => {
  const s = skilled({ home: [0, 30], town: [1, 8], plain: [0, 9], ford: [1, 4], valley: [0, 30], bay: [0, 3], isle: [1, 8] }, { armor: 1 })
  s.bridges[0].up = false
  const power = path => plan(s, path, 5).steps.at(-1).power[0]
  assert.deepEqual([power(['home', 'town']), power(['plain', 'ford']), power(['valley', 'bay', 'isle']), plan(s, ['bay', 'isle'], 2).steps[0].power[0]], [1, 1, 1, 1])
  s.seats[0].tech = { armor: 3, fleet: 1 }
  assert.deepEqual([power(['home', 'town']), power(['plain', 'ford']), power(['valley', 'bay', 'isle']), plan(s, ['bay', 'isle'], 2).steps[0].power[0]], [1.25, 1.25, 1.25, 1.25])
})

test('포위 섬멸은 내 땅에 둘러싸인 상대의 방어와 수도 배율을 없앤다', () => {
  const s = skilled({ home: [0, 30], port: [0, 2], town: [1, 8] }, { armor: 3 }), hold = () => plan(s, ['home', 'town'], 9).steps[0].power[1]
  s.seats[1].capital = id('town')
  assert.equal(hold(), 1.5)
  s.seats[0].tech.armor = 4
  assert.equal(hold(), 1)
  s.owner[id('port')] = NEUTRAL
  assert.equal(hold(), 1.5, '한 곳이라도 비면 포위가 아니다')
  Object.assign(s.owner, { [id('bay')]: 0, [id('isle')]: 1, [id('valley')]: 0, [id('plain')]: 0 })
  s.troops[id('bay')] = s.troops[id('isle')] = 4
  assert.equal(plan(s, ['bay', 'isle'], 3).steps[0].power[1], 1.2, '맞닿은 땅이 없는 섬은 포위되지 않는다')
})

test('깊은 바다로 함대를 옮기면 항모의 비행단이 따라가고, 갈 수 없으면 남는다', () => {
  const map = { ...field, seas: [...field.seas, { id: 'ocean', name: 'ocean', at: [0, 0], allow: ['submarine', 'carrier'] }], links: [...field.links, ['deep', 'ocean']] }, c = make({}, map), at = n => c.map.index.get(n)
  let s = scene({}, { c })
  for (const [n, troops] of [['plain', 1], ['bay', 1], ['strait', 1], ['deep', 6]]) { s.owner[at(n)] = 0; s.troops[at(n)] = troops }
  s.seats[0].tech = { signals: 1, air: 1, fleet: 4 }
  s.seats[0].wings = [{ at: at('deep'), all: 4, ready: 0, alert: 4 }]
  const go = (state, ...path) => apply(c, state, 0, { type: 'march', path: path.map(at), troops: 2 })
  const r = go(s, 'deep', 'ocean')
  assert.deepEqual(r.events.at(-1), { type: 'carrier', seat: 0, from: at('deep'), to: at('ocean') })
  assert.deepEqual(r.state.seats[0].wings, [{ at: at('ocean'), all: 4, ready: 0, alert: 4 }], '이미 뜬 비행기는 다시 뜨지 못한다')
  assert.equal(go(s, 'deep', 'strait').state.seats[0].wings[0].at, at('deep'), '얕은 바다로는 따라가지 않는다')
  assert.equal(go(s, 'deep', 'cape').state.seats[0].wings[0].at, at('deep'), '땅에 내려도 남는다')
  s.seats[0].wings.push({ at: at('ocean'), all: 4, ready: 4, alert: 4 })
  Object.assign(s.owner, { [at('ocean')]: 0 })
  s.troops[at('ocean')] = 1
  assert.deepEqual(go(s, 'deep', 'ocean').state.seats[0].wings.map(w => w.at), [at('deep'), at('ocean')], '이미 비행단이 있으면 남는다')
  s.seats[0].wings = []
  s.owner[at('ocean')] = 1
  s.troops[at('ocean')] = 9
  s.seats[0].wings = [{ at: at('deep'), all: 4, ready: 4, alert: 4 }]
  assert.equal(go(s, 'deep', 'ocean').state.seats[0].wings[0].at, at('deep'), '지면 따라가지 않는다')
})

test('갱도와 지하 지휘소는 마지막 1명을 폭격, 포격, 미사일에서 지킨다', () => {
  const land = { hill: [1, 3], home: [0, 30] }, all = { air: 4, artillery: 4 }
  const hit = (theirs, change = () => {}) => {
    const s = skilled(land, all, theirs)
    s.seats[0].wings = [wing('home')]
    change(s)
    return [bomb(s, 'low', 'home', 'hill').hits[0].left, shellPlan(ctx, s, 0, id('home'), id('hill')).hit.left, missilePlan(ctx, s, 0, id('hill')).hit.left]
  }
  const capital = s => { s.seats[1].capital = id('hill') }, standby = s => { s.seats[1].standby = id('hill') }
  assert.deepEqual([hit({}), hit({ engineer: 3 }), hit({ network: 3 }), hit({ network: 3 }, capital), hit({ network: 3 }, standby), hit({ network: 2 }, capital)], [[0, 0, 0], [1, 1, 1], [0, 0, 0], [1, 1, 1], [1, 1, 1], [0, 0, 0]])
  const s = skilled({ ...land, hill: [1, 1], plain: [1, 4], port: [1, 4] }, all, { engineer: 3 })
  s.seats[0].wings = [wing('home')]
  for (const error of [bomb(s, 'low', 'home', 'hill').error, shellPlan(ctx, s, 0, id('home'), id('hill')).error, missilePlan(ctx, s, 0, id('hill')).error]) assert.match(error, /갱도에 있는 마지막 1명은 (폭격으로|포격으로|미사일로) 없앨 수 없습니다/)
  s.seats[0].tech.signals = 1
  assert.equal(plan(s, ['home', 'hill'], 9).steps[0].win, true, '지상군은 들어갈 수 있다')
})

// 1번의 땅은 base(수도)·camp·outpost·fort(임시 수도)로 이어지고, 0번이 depot을 가졌다. camp를 빼앗으면 base가 둘러싸인다.
const siege = (mine = { signals: 4 }, theirs = { network: 2 }, land = {}) => {
  const s = skilled({ home: [0, 20], depot: [0, 30], base: [1, 5], camp: [1, 3], outpost: [1, 4], fort: [1, 4], ...land }, mine, theirs)
  Object.assign(s.seats[0], { capital: id('depot') })
  Object.assign(s.seats[1], { standby: id('fort') })
  return s
}
const under = (state, seat = 1, c = ctx) => [...commanded(c, state, seat)].map(name).sort()

test('수도를 둘러싸면 지휘 통신망이 있어도 나머지가 끊기고, 포위를 풀면 바로 돌아온다', () => {
  const s = siege(), calm = state => ({ ...state, seats: state.seats.with(0, { ...state.seats[0], tech: { signals: 3 } }) })
  s.seats[1].standby = null
  assert.deepEqual(under(s), ['base', 'camp', 'fort', 'outpost'], '이어져 있으면 끊길 묶음이 없다')
  s.owner[id('camp')] = 0
  assert.deepEqual([under(s), under(calm(s))], [['base'], ['base', 'fort', 'outpost']], '교란을 연구하지 않았으면 끊기지 않는다')
  assert.ok(income(ctx, s, 1).points <= income(ctx, calm(s), 1).points)
  const islands = siege({ signals: 4 }, { network: 2 }, { cape: [1, 3] })
  assert.equal(under(islands).includes('cape'), false, '본토가 한 상대에게 둘러싸이면 떨어진 섬도 끊긴다')
  islands.owner[id('depot')] = NEUTRAL
  assert.equal(under(islands).includes('cape'), true)
  assert.match(marchPlan(ctx, s, 1, [id('outpost'), id('camp')], 1).error, /방어만/)
  s.owner[id('camp')] = 1
  assert.equal(under(s).length, 4)
  s.owner[id('camp')] = NEUTRAL
  assert.equal(under(s).includes('fort'), true, '둘레에 다른 세력이나 중립이 있으면 포위가 아니다')
})

test('끊긴 묶음의 임시 수도는 둘레만 통제하고, 함대만 있는 바다는 끊기지 않는다', () => {
  const land = { camp: [0, 5], deep: [1, 3] }, s = siege({ signals: 4 }, { network: 2 }, land)
  assert.deepEqual(under(s), ['base', 'deep', 'fort', 'outpost'])
  const short = make({}, { ...field, rules: { command: { afterFall: 0 }, tech: { network: { levels: [{ cost: 1, free: 1 }] } } } })
  assert.deepEqual(under({ ...s, seats: s.seats.with(1, { ...s.seats[1], tech: { network: 1 } }) }, 1, short), ['base', 'deep', 'fort'])
  s.loose[id('outpost')] = true
  assert.deepEqual(under(s), ['base', 'deep', 'fort'], '잔류 세력은 통제하지 못한다')
})

test('샌드박스인 세력은 끊기지 않는다', () => {
  const c = make({ sandbox: 1 }), s = { ...siege({ signals: 4 }, {}, { camp: [0, 5] }), options: c.options }
  assert.equal(under(s, 1, c).length, 3)
})

test('전술망이 새로 끊기면 미리 센 만큼 알리고, 한 번만 알린다', () => {
  const s = siege({ signals: 4 }, { network: 2 }), at = n => id(n)
  s.seats[1].standby = null
  assert.deepEqual([cutBy(ctx, s, 0, at('camp')), cutBy(ctx, s, 0, at('fort')), cutBy(ctx, s, 0, at('base')), cutBy(ctx, siege({ signals: 3 }), 0, at('camp'))], [[{ seat: 1, count: 2 }], [], [], []])
  // 수도를 지나지 않고 camp로 가는 길을 하나 낸다.
  const c = make({}, { ...field, links: [...field.links, ['depot', 'camp']] }), r = apply(c, s, 0, { type: 'march', path: [at('depot'), at('camp')], troops: 20 })
  assert.deepEqual(r.events.at(-1), { type: 'severed', seat: 1, by: 0, region: at('base'), count: 2 })
  const next = apply(c, r.state, 0, march(['depot', 'far'], 5))
  assert.deepEqual(next.events.map(e => e.type), ['battle'])
  const late = siege({ signals: 3 }, { network: 2 }, { camp: [0, 5] })
  late.seats[0].points = 99
  late.seats[1].standby = null
  const learned = apply(ctx, late, 0, { type: 'research', tech: 'signals' })
  assert.deepEqual(learned.events.map(e => e.type), ['research', 'severed'], '이미 둘러싸고 있었으면 연구를 마치는 순간 끊긴다')
})

test('수도 둘레의 마지막 한 곳이 다른 세력이나 중립의 땅이어도 둘러싸인 세력이 끊긴다', () => {
  const c = make({}, { ...field, links: [...field.links, ['base', 'far'], ['depot', 'camp']] }), at = id
  for (const owner of [2, NEUTRAL]) {
    // 1번의 수도 base는 depot, camp, far에 둘러싸이고 outpost와 fort는 떨어져 있다. 남은 한 곳은 camp다.
    const s = createGame(c, { seats: 3 })
    for (const [n, seat, troops] of [['home', 0, 5], ['depot', 0, 30], ['far', 0, 5], ['base', 1, 5], ['camp', owner, 2], ['outpost', 1, 3], ['fort', 1, 3], ['cape', 2, 5]]) { s.owner[at(n)] = seat; s.troops[at(n)] = troops }
    Object.assign(s, { phase: 'ops', turn: 0 })
    for (const [k, n] of [[0, 'depot'], [1, 'base'], [2, 'cape']]) s.seats[k].capital = at(n)
    s.seats[0].tech = { signals: 4 }
    s.seats[1].tech = { network: 2 }
    assert.deepEqual(cutBy(c, s, 0, at('camp')), [{ seat: 1, count: 2 }])
    const r = apply(c, s, 0, march(['depot', 'camp'], 20))
    assert.deepEqual(r.events.filter(e => e.type === 'severed'), [{ type: 'severed', seat: 1, by: 0, region: at('base'), count: 2 }])
  }
})

test('교란으로 끊긴 채 수도를 빼앗기면 임시 수도나 독립 지휘가 있어도 진다', () => {
  const land = { camp: [0, 5], cape: [1, 3] }, take = s => apply(ctx, s, 0, march(['depot', 'base'], 29))
  const s = siege({ signals: 4 }, { network: 2 }, land), r = take(s)
  assert.deepEqual(under(s), ['base', 'fort', 'outpost'], '임시 수도 둘레는 아직 움직인다')
  assert.deepEqual([doomed(ctx, s, 1), r.events.at(-2), r.state.reason], [true, { type: 'eliminated', seat: 1, region: id('base'), cut: 3 }, 'capital'])
  const calm = siege({ signals: 3 }, { network: 2 }, land), moved = take(calm)
  assert.deepEqual([doomed(ctx, calm, 1), moved.state.seats[1].capital, moved.state.loose.some(Boolean)], [false, id('fort'), false], '교란이 없으면 임시 수도로 옮긴다')
})

test('본토가 남으면 섬이 끊겨 있어도 지지 않고, 끊긴 곳은 잔류 세력이 되어 수도가 되지 못한다', () => {
  const s = siege({ signals: 4 }, { network: 2 }, { cape: [1, 3], isle: [1, 3] })
  s.seats[1].standby = id('cape')
  assert.equal(doomed(ctx, s, 1), false)
  const fallen = run(s, march(['depot', 'base'], 29))
  assert.deepEqual([fallen.seats[1].capital, fallen.seats[1].standby, fallen.seats[1].alive], [null, null, true], '끊긴 임시 수도는 쓰지 못한다')
  assert.deepEqual([under(fallen), ['cape', 'isle'].map(n => fallen.loose[id(n)])], [['camp', 'fort', 'outpost'], [true, true]])
  let mine = run(fallen, { type: 'end' })
  assert.deepEqual(['cape', 'camp', 'base'].map(n => canCapital(ctx, mine, 1, id(n))), [false, true, false])
  assert.match(apply(ctx, mine, 1, { type: 'capital', region: id('cape') }).error, /끊긴 곳/)
  mine = run(mine, { type: 'capital', region: id('camp') })
  assert.equal(mine.loose[id('cape')], true)
  mine.seats[1].points = 99
  mine = run(mine, { type: 'research', tech: 'armor' }, 1)
  assert.equal(mine.loose[id('cape')], true, '이미 모두 통제하던 세력은 다른 연구로 되찾지 못한다')
  mine.seats[1].tech.network = 1
  assert.equal(run(mine, { type: 'research', tech: 'network' }, 1).loose[id('cape')], false, '모두 통제하는 단계에 막 닿으면 돌아온다')
})

test('샌드박스에서 수도를 바로 차지해도 끊긴 상대는 지고, 샌드박스인 세력은 끊기지 않는다', () => {
  const c = make({ sandbox: 0 }), s = { ...siege({ signals: 4 }, { network: 2 }, { camp: [0, 5] }), options: c.options }
  const r = apply(c, s, 0, { type: 'take', region: id('base') })
  assert.deepEqual([r.error, r.state.seats[1].alive, r.state.reason], [undefined, false, 'capital'])
  const free = make({ sandbox: 1 })
  assert.equal(doomed(free, { ...s, options: free.options }, 1), false)
})

test('저장한 판에서 임시 수도로 옮긴 뒤 나머지가 잔류 세력이면, 그 수도를 빼앗는 순간 끝난다', () => {
  const c = make({ scenario: 'modern' }, loadMap()), s = createGame(c), at = n => c.map.index.get(n), old = at('pyongyang'), now = at('kanggye')
  // 평양을 빼앗겨 강계로 옮기고, 강계 둘레 3칸 밖은 모두 잔류 세력으로 남은 판
  s.owner[old] = 1
  Object.assign(s.seats[0], { capital: now, standby: null })
  for (const i of holdings(s, 0)) s.loose[i] = c.map.dist[now][i] > 3
  const from = [...c.map.near[now].keys()].find(i => !c.map.nodes[i].sea)
  Object.assign(s, { phase: 'ops', turn: 1 })
  s.owner[from] = 1
  s.troops[from] = 500
  for (const level of [3, 4]) {
    s.seats[1].tech.signals = level
    const saved = JSON.parse(JSON.stringify(s))
    assert.equal(doomed(c, saved, 0), true)
    const { state } = apply(c, saved, 1, { type: 'march', path: [from, now], troops: 400 })
    assert.deepEqual([state.phase, state.winner, state.reason], ['over', 1, 'capital'])
  }
})

test('AI는 빼앗으면 이기는 수도부터 치고, 제 수도가 그런 처지면 수도를 지키며 포위를 푼다', () => {
  for (const skill of ['easy', 'normal', 'hard']) for (let salt = 1; salt <= 8; salt++) {
    const s = siege({ signals: 4 }, { network: 2 }, { camp: [0, 5], plain: [NEUTRAL, 1] })
    s.seats[0].wings = [{ at: id('depot'), all: 4, ready: 4, alert: 4 }]
    assert.deepEqual(decide(ctx, s, 0, skill, () => 0.5, salt), { type: 'march', path: [id('depot'), id('base')], troops: 29 })
    Object.assign(s, { turn: 1, phase: 'deploy' })
    s.seats[1].pool = 6
    assert.deepEqual(decide(ctx, s, 1, skill, () => 0.5, salt), { type: 'deploy', region: id('base'), troops: 6 })
    Object.assign(s, { phase: 'ops' })
    Object.assign(s.troops, { [id('base')]: 60, [id('camp')]: 2, [id('depot')]: 9, [id('home')]: 1 })
    s.seats[1].pool = 0
    // 상대 수도는 끊기지 않게 멀리 둔다. 그래야 포위를 푸는 일만 남는다.
    s.owner[id('port')] = 0
    s.seats[0].capital = id('home')
    const relief = decide(ctx, s, 1, 'hard', () => 0.5, salt)
    assert.deepEqual([relief.type, relief.path?.at(-1)], ['march', id('camp')])
  }
})

test('빠른 복구는 다리를 1턴 만에 잇는다', () => {
  const link = ['town', 'home'].map(id), s = skilled({ town: [0, 3] }, { engineer: 1 })
  s.bridges[0].up = false
  assert.equal(nextTurn(run(s, { type: 'rebuild', link })).bridges[0].up, true)
})

test('방어 진지는 병력이 드나들지 않은 턴 뒤에 생기고, 드나들면 사라진다', () => {
  let s = skilled({ home: [0, 10], port: [0, 5], plain: [0, 5], town: [1, 30] }, { engineer: 2 })
  s.seats[1].capital = id('town')
  assert.equal(nextTurn({ ...s, seats: s.seats.with(0, { ...s.seats[0], tech: { engineer: 1 } }) }).dug.some(Boolean), false)
  s = run(s, march(['home', 'port'], 3))
  s = run(s, { type: 'end' })
  assert.deepEqual(['home', 'port', 'plain'].map(n => s.dug[id(n)]), [false, false, true])
  s = run(deployAll(s), { type: 'end' })
  s = run(s, { type: 'deploy', region: id('plain'), troops: s.seats[0].pool })
  assert.equal(s.dug[id('plain')], true, '새로 배치한 병력은 드나든 것이 아니다')
  s = run(s, { type: 'end' })
  assert.deepEqual(['home', 'port', 'plain'].map(n => s.dug[id(n)]), [true, true, true])
  const power = marchPlan(ctx, { ...s, phase: 'ops' }, 1, [id('town'), id('port')], 5).steps[0].power[1]
  assert.equal(power, 1.5)
  s = run(run(deployAll(s), march(['town', 'port'], 29)), { type: 'end' })
  assert.equal(s.dug[id('port')], false, '주인이 바뀌면 사라진다')
  s = run(deployAll(s), march(['plain', 'home'], 2))
  assert.deepEqual(['plain', 'home'].map(n => s.dug[id(n)]), [false, false])
})

test('전방 충원은 배치를 미뤄 점령한 곳에 놓고, 그 병력은 그 턴에 움직이지 못하며 남으면 넘어간다', () => {
  const start = tech => Object.assign(skilled({ home: [0, 20], plain: [NEUTRAL, 1], valley: [NEUTRAL, 1] }, tech), { phase: 'deploy' })
  assert.match(apply(ctx, start({ logistics: 1 }), 0, { type: 'hold' }).error, /전방 충원/)
  let s = start({ logistics: 2 })
  s.seats[0].pool = 6
  s = run(s, { type: 'hold' })
  assert.deepEqual([s.phase, s.seats[0].pool], ['ops', 6])
  s = run(run(s, march(['home', 'plain'], 5)), { type: 'deploy', region: id('plain'), troops: 4 })
  assert.deepEqual([s.phase, s.troops[id('plain')], movable(ctx, s, id('plain')), s.seats[0].pool], ['ops', 7, 0, 2])
  assert.ok(plan(s, ['plain', 'valley'], 1).error, '공군 없이 두 칸을 가지 못한다')
  const { seats: [{ carry }] } = s, gain = income(ctx, s, 0).troops, next = run(deployAll(run(s, { type: 'end' })), { type: 'end' })
  assert.equal(next.seats[0].pool, 2 + Math.floor(gain + carry + 1e-9))
  const plainSeat = start({ logistics: 1 })
  Object.assign(plainSeat, { phase: 'ops' }).seats[0].pool = 3
  assert.ok(apply(ctx, plainSeat, 0, { type: 'deploy', region: id('home'), troops: 1 }).error)
})

test('항공유 비축은 비행기를 더 빨리 채우고 정해진 항공유를 늘린다', () => {
  const s = flying({ town: [1, 20] }, [[1, 0], [1, 0]])
  s.seats[0].wings = [wing('home', 0)]
  const refill = tech => { Object.assign(s.seats[0].tech, tech); return wingAt(nextTurn(s), 0, id('home')).all }
  assert.deepEqual([refill({ logistics: 2 }), refill({ logistics: 3 })], [2, 4])
  s.seats[0].wings = [wing('home'), wing('port')]
  s.seats[0].fuel = 0
  assert.deepEqual([fuelOf(ctx, s, 0), sorties(ctx, s, 0), bomb(s).error], [2, 2, undefined])
  s.seats[0].tech.logistics = 2
  assert.match(bomb(s).error, /항공유가 없어/)
  Object.assign(s.seats[1], { fuel: 0, capital: id('town'), wings: [wing('town')] })
  Object.assign(s.seats[0], { fuel: null })
  assert.equal(bomb(s).duel, null)
  s.seats[1].tech.logistics = 3
  assert.ok(bomb(s).duel, '비축이 있으면 요격도 한다')
})

test('공군을 끈 게임에서도 미사일과 포격을 쓰고, 샌드박스에서는 거듭 쓴다', () => {
  const off = make({ air: false }), s = { ...skilled({ home: [0, 20], town: [1, 20] }, { artillery: 4 }), options: off.options }
  assert.equal(missilePlan(off, s, 0, id('town')).hit.lost, 5)
  for (const tech of ['air', 'airdef']) assert.match(researchError(off, s, 0, tech), /공군을 끄고/)
  assert.doesNotMatch(researchError(off, s, 0, 'fleet') ?? '', /공군을 끄고/)
  const c = make({ sandbox: 0 }), free = { ...s, options: c.options }
  let now = free
  for (const cmd of [{ type: 'missile', to: id('town') }, { type: 'missile', to: id('town') }, { type: 'shell', from: id('home'), to: id('town') }, { type: 'shell', from: id('home'), to: id('town') }]) now = run(now, cmd, 0, c)
  assert.deepEqual([now.troops[id('town')], movable(c, now, id('home'))], [0, 19])
})

test('시나리오의 비행단은 처음부터 기지에 있고 바로 뜬다', () => {
  const map = structuredClone(field), [south] = map.scenarios[0].factions
  Object.assign(south, { tech: { signals: 1, air: 1 }, wings: ['home'] })
  const s = createGame(make({ scenario: true }, map))
  assert.deepEqual([wingAt(s, 0, id('home')), s.seats[0].unbuilt, s.seats[0].fuel], [wing('home'), 0, null])
  Object.assign(south, { fuel: 0, limit: { air: 2 }, points: 99 })
  const c = make({ scenario: true }, map), limited = run(createGame(c), { type: 'research', tech: 'air' }, 0, c)
  assert.match(researchError(c, limited, 0, 'air'), /2단계까지만/)
  assert.equal(sorties(ctx, createGame(make({ scenario: true }, map)), 0), 0)
  assert.deepEqual(createGame(make({ scenario: true, air: false }, map)).seats[0].wings, [])
})

test('다리는 끝에 움직이지 않은 부대가 있어야 다루고, 양쪽이 내 땅이면 작은 부대가 맡는다', () => {
  const link = ['town', 'home'].map(id)
  let s = scene({ town: [0, 4], port: [0, 1] })
  assert.equal(bridgeError(ctx, s, 0, link), null)
  const cut = run(s, { type: 'demolish', link })
  assert.deepEqual([movable(ctx, cut, id('town')), movable(ctx, cut, id('home'))], [0, 9])
  assert.equal(cut.phase, 'ops')
  s.tired[id('town')] = 4
  assert.equal(movable(ctx, run(s, { type: 'demolish', link }), id('home')), 0, '작은 쪽이 이미 움직였으면 다른 쪽이 맡는다')
  s.tired[id('home')] = 10
  assert.match(bridgeError(ctx, s, 0, link), /움직이지 않은 부대/)
  assert.match(bridgeError(ctx, s, 1, link), /한쪽을 차지/)
  assert.match(bridgeError(ctx, s, 0, [id('home'), id('port')]), /다리가 없는/)
})

test('샌드박스는 비행단 수, 연구 단계, 금지에 제한이 없다', () => {
  const banned = { ...field, ban: ['armor', 'fleet'] }, c = make({ sandbox: 0 }, banned), at = n => c.map.index.get(n)
  let s = scene({ bay: [0, 1], deep: [0, 1] }, { c })
  Object.assign(s, { turn: 0 })
  const go = cmd => { s = run(s, cmd, 0, c) }, bad = cmd => assert.ok(apply(c, s, 0, cmd).error, JSON.stringify(cmd))
  for (const n of ['home', 'deep']) go({ type: 'wings', region: at(n), count: 1 })
  assert.deepEqual(['home', 'deep', 'bay', 'base'].map(n => canWing(c, s, 0, at(n))), [true, true, false, false])
  for (const [n, count] of [['bay', 1], ['base', 1], ['home', 2], ['home', -1], ['home', 0.5]]) bad({ type: 'wings', region: at(n), count })
  go({ type: 'wings', region: at('deep'), count: 0 })
  assert.deepEqual([wingAt(s, 0, at('deep')), wingCap(c, s, 0)], [null, Infinity])
  go({ type: 'wings', region: at('deep'), count: 1 })
  s.troops[at('plain')] = 13
  for (const left of [7, 1]) { go({ type: 'strike', kind: 'low', from: at('home'), to: at('plain') }); assert.equal(s.troops[at('plain')], left) } // 같은 비행단도 다시 뜬다
  go({ type: 'research', tech: 'armor', level: 3 })
  go({ type: 'research', tech: 'armor', level: 1 })
  go({ type: 'research', tech: 'armor' })
  go({ type: 'research', tech: 'network', level: 2 })
  go({ type: 'research', tech: 'network', level: 0 })
  assert.deepEqual(s.seats[0].tech, { armor: 2 })
  for (const n of [-1, 5, 1.5, null]) bad({ type: 'research', tech: 'armor', level: n })
  s = run(s, { type: 'end' }, 0, c)
  assert.match(researchError(c, s, 1, 'armor'), /연구할 수 없는/, '상대에게는 금지가 그대로다')
  s = run(s, { type: 'deploy', region: at('base'), troops: s.seats[1].pool }, 1, c)
  s = run(s, { type: 'end' }, 1, c)
  assert.deepEqual(s.seats[0].wings, ['home', 'deep'].map(n => wing(n)), '공군 기술이나 산업이 없어도 다음 턴에 줄지 않는다')
  const off = make({ sandbox: 0, air: false })
  assert.equal(canWing(off, scene({}, { c: off }), 0, id('home')), false)
})

test('샌드박스 자리는 충원, 움직임, 연구, 통제에 제한이 없다', () => {
  const ctx = make({ sandbox: 0 }), id = n => ctx.map.index.get(n), run = cmd => { const r = apply(ctx, s, 0, cmd); assert.equal(r.error, undefined); s = r.state }
  let s = createGame(ctx, { seats: 2 })
  s = apply(ctx, s, 0, { type: 'pick', region: id('home') }).state
  s = apply(ctx, s, 1, { type: 'pick', region: id('base') }).state
  assert.equal(s.phase, 'ops')
  run({ type: 'troops', region: id('home'), troops: 500 })
  run({ type: 'troops', region: id('base'), troops: 1 })
  run({ type: 'take', region: id('far') }) // 떨어진 곳도 바로 움직인다
  run({ type: 'troops', region: id('far'), troops: 50 })
  run({ type: 'march', path: [id('home'), id('plain')], troops: 400 })
  run({ type: 'march', path: [id('plain'), id('valley')], troops: 300 }) // 방금 움직인 부대도 다시 움직인다
  run({ type: 'demolish', link: [id('home'), id('town')] })
  run({ type: 'rebuild', link: [id('home'), id('town')] })
  assert.equal(s.bridges[0].up, true)
  for (const tech of ['fleet', 'network', 'air']) run({ type: 'research', tech }) // 선행 기술과 고지가 없어도 된다
  assert.deepEqual([s.phase, s.seats[0].points >= 0, s.troops[id('base')]], ['ops', true, 1])
  for (const troops of [0, 1.5, 100000]) assert.match(apply(ctx, s, 0, { type: 'troops', region: id('home'), troops }).error, /1명부터 99,999명까지/)
  for (const region of [undefined, -1, 99, id('home')]) assert.ok(apply(ctx, s, 0, { type: 'take', region }).error)
  run({ type: 'take', region: id('base') })
  assert.deepEqual([s.phase, s.winner, s.reason], ['over', 0, 'last'])
})

test('샌드박스는 땅을 많이 차지하거나 라운드가 다 되어도 이어지고, 다른 자리는 샌드박스 명령을 쓰지 못한다', () => {
  const ctx = make({ sandbox: 0 }), id = n => ctx.map.index.get(n)
  let s = createGame(ctx, { seats: 2 })
  for (const [seat, n] of [[0, 'home'], [1, 'base']]) s = apply(ctx, s, seat, { type: 'pick', region: id(n) }).state
  for (const i of ctx.map.land) if (s.owner[i] < 0) s = apply(ctx, s, 0, { type: 'take', region: i }).state
  assert.equal(s.phase, 'ops')
  s.round = ctx.rules.victory.maxRounds
  s = apply(ctx, s, 0, { type: 'end' }).state
  for (const cmd of [{ type: 'take', region: id('home') }, { type: 'troops', region: id('base'), troops: 9 }]) assert.ok(apply(ctx, s, 1, cmd).error)
  s = apply(ctx, s, 1, { type: 'deploy', region: id('base'), troops: s.seats[1].pool }).state
  for (const cmd of [{ type: 'take', region: id('home') }, { type: 'troops', region: id('base'), troops: 9 }]) assert.ok(apply(ctx, s, 1, cmd).error)
  s = apply(ctx, s, 1, { type: 'end' }).state
  assert.deepEqual([s.phase, s.turn, s.round > ctx.rules.victory.maxRounds], ['ops', 0, true])
  const plain = make(), p = createGame(plain, { seats: 2 })
  assert.equal(p.options.sandbox, null)
})

test('병력이 99,999명이어도 미리 본 결과와 실제가 같고 어긋나지 않는다', () => {
  const c = make({ sandbox: 0 }), big = MAX_FILL, land = { home: [0, big], port: [0, big], town: [1, big], plain: [NEUTRAL, big] }
  const s = { ...skilled(land, { signals: 2, artillery: 4, armor: 1, air: 4 }, { armor: 1 }), options: c.options }
  s.seats[1].capital = id('town')
  s.seats[0].wings = [wing('home')]
  for (const n of ['home', 'port']) s.troops[id(n)] = 1
  let now = s
  for (const n of ['home', 'port']) now = run(now, { type: 'troops', region: id(n), troops: big }, 0, c)
  // 전력이 1.25 대 1.875라 한 부대로는 지고, 둘이 합치면 방어 배율이 빠져 이긴다.
  assert.deepEqual(plan(now, ['home', 'town'], big - 1, c).steps[0].lost, [99998, 66665])
  const from = ['home', 'port'].map(n => ({ at: id(n), troops: big - 1 })), joint = jointPlan(c, now, 0, id('town'), from)
  assert.deepEqual([joint.win, joint.lost, joint.stay], [true, [124999, 99999], 74997])
  assert.equal(run(now, { type: 'joint', to: id('town'), from }, 0, c).troops[id('town')], joint.stay)
  assert.deepEqual(plan(now, ['home', 'plain'], big - 1, c).steps.map(x => [x.win, x.lost, x.stay]), [[true, [96000, big], 3998]])
  assert.equal(shellPlan(c, now, 0, id('home'), id('town')).hit.lost, 29999)
  assert.deepEqual([bomb(now, 'low', 'home', 'town', c).hits[0], missilePlan(c, now, 0, id('town')).hit].map(x => [x.lost, x.left]), [[6, big - 6], [5, big - 5]], '폭격과 미사일은 병력 수와 상관없다')
})

test('땅을 모두 잃어야 탈락한다', () => {
  const s = scene({ home: [0, 60], town: [1, 3], base: [NEUTRAL, 1] })
  s.seats[1].capital = id('town')
  const after = fall(s)
  assert.equal(after.seats[1].alive, false)
  assert.equal(after.phase, 'over')
})

// ── 시작 ────────────────────────────────────────────────

test('권장 시나리오를 켜면 여러 곳을 가지고, 끄면 아무 데나 한 칸을 고른다', () => {
  const c = make({ scenario: true }), s = createGame(c)
  assert.deepEqual(s.seats.map(x => [x.name, x.points, x.standby]), [['남', 3 + income(c, s, 0).points, id('valley')], ['북', 0, null]])
  assert.equal(s.phase, 'deploy')
  assert.equal(s.troops[id('valley')], 4)
  assert.equal(s.bridges[0].up, false, '끊긴 채로 시작하는 다리')
  assert.equal(c.rules.victory.share, 0.8, '시나리오가 승리 조건을 바꾼다')
  assert.ok(commanded(c, s, 0).has(id('isle')), '제해권으로 이어진 섬도 통제한다')
  let free = createGame(ctx, { seats: 2 })
  free = run(free, { type: 'pick', region: id('town') })
  free = run(free, { type: 'pick', region: id('home') })
  assert.equal(free.owner.filter(o => o !== NEUTRAL).length, 2, '바로 옆도 고를 수 있다')
  assert.throws(() => make({ scenario: 'none' }))
})

test('나중에 고른 세력일수록 병력을 더 가지고 시작한다', () => {
  const starts = (seats, start) => {
    const c = make({}, { ...field, rules: { start } })
    let s = createGame(c, { seats })
    for (const n of ['home', 'far', 'fort', 'cape', 'town'].slice(0, seats)) s = run(s, { type: 'pick', region: id(n) }, s.turn, c)
    return s.seats.map(x => s.troops[x.capital])
  }
  assert.deepEqual(starts(2, { capitalTroops: 8, lateTroops: 10 }), [8, 18])
  assert.deepEqual(starts(5, { capitalTroops: 8, lateTroops: 10 }), [8, 11, 13, 16, 18], '사이 차례는 고르게 나눈다')
  assert.deepEqual(starts(3, { capitalTroops: 8, lateTroops: 0 }), [8, 8, 8])
})

test('먼저 움직일 자리를 정하면 고르기, 턴, 라운드가 모두 그 자리부터 돈다', () => {
  const c = make({ first: 2 }, { ...field, rules: { start: { capitalTroops: 8, lateTroops: 10 } } })
  let s = createGame(c, { seats: 3 })
  const order = []
  for (const n of ['home', 'far', 'fort']) { order.push(s.turn); s = run(s, { type: 'pick', region: id(n) }, s.turn, c) }
  assert.deepEqual([order, s.seats.map(x => s.troops[x.capital]), s.turn, s.phase], [[2, 0, 1], [13, 18, 8], 2, 'deploy'])
  const seen = []
  for (let k = 0; k < 4; k++) {
    seen.push([s.turn, s.round])
    s = run(s, { type: 'deploy', region: s.seats[s.turn].capital, troops: s.seats[s.turn].pool }, s.turn, c)
    s = run(s, { type: 'end' }, s.turn, c)
  }
  assert.deepEqual(seen, [[2, 1], [0, 1], [1, 1], [2, 2]])
  for (const first of [-1, 3, 1.5, null]) assert.throws(() => createGame(make({ first }), { seats: 3 }), /먼저 움직일/)
})

test('첫 라운드 충원을 0으로 정하면 처음 놓인 병력만으로 작전부터 시작한다', () => {
  const c = make({}, { ...field, rules: { recruit: { firstRound: 0 } } })
  let s = createGame(c, { seats: 2 })
  for (const n of ['home', 'base']) s = run(s, { type: 'pick', region: id(n) }, s.turn, c)
  for (const turn of [0, 1]) {
    assert.deepEqual([s.turn, s.phase, s.seats[turn].pool], [turn, 'ops', 0])
    s = run(s, { type: 'end' }, turn, c)
  }
  assert.deepEqual([s.round, s.phase, s.seats[0].pool > 0], [2, 'deploy', true])
})

test('한반도 시나리오는 두 세력이 모든 땅을 나눠 갖고, 떨어진 곳 없이 시작한다', () => {
  const c = make({ scenario: 'modern' }, loadMap()), s = createGame(c), at = name => c.map.index.get(name)
  assert.deepEqual(s.seats.map(x => x.name), ['북한', '남한'])
  assert.deepEqual(s.seats.map(x => x.capital), [at('pyongyang'), at('seoul-n')])
  assert.equal(s.seats[1].standby, at('daejeon'))
  assert.ok(c.map.land.every(i => s.owner[i] !== NEUTRAL))
  for (const seat of [0, 1]) assert.equal(commanded(c, s, seat).size, holdings(s, seat).length)
})

test('한반도 시나리오의 충원은 가진 병력에 비해 적고, 땅과 곡창이 많을수록 늘어난다', () => {
  const c = make({ scenario: 'modern' }, loadMap()), s = createGame(c), { nodes, land } = c.map
  // 도를 모두 차지한 보너스를 빼고 땅과 곡창만 본다.
  const flat = { ...c, rules: { ...c.rules, recruit: { ...c.rules.recruit, zoneTiers: [] } } }
  for (const seat of [0, 1]) {
    const troops = holdings(s, seat).reduce((n, i) => n + s.troops[i], 0), before = income(c, s, seat).troops
    assert.ok(before > c.rules.recruit.min && before < troops * 0.12, `${seat}번: 병력 ${troops}, 충원 ${before}`)
    const rest = land.filter(i => s.owner[i] !== seat && i !== s.seats[1 - seat].capital).sort((a, b) => nodes[a].grain - nodes[b].grain)
    const taking = list => { const t = structuredClone(s); for (const i of list) { t.owner[i] = seat; t.loose[i] = false } return income(flat, t, seat).troops }
    // 떨어진 땅은 충원에 들지 않는다. 길이 이어지게, 상대 땅에서 스무 곳만 빼고 모두 차지한 경우끼리 견준다.
    const poor = taking(rest.slice(0, -20)), rich = taking(rest.slice(20)) // 곡창이 많은 스무 곳을 뺀 쪽, 적은 스무 곳을 뺀 쪽
    assert.ok(before < poor && poor + 1 < rich, `${seat}번: ${before} < ${poor} < ${rich}`)
  }
})
