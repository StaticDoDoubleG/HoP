import test from 'node:test'
import assert from 'node:assert/strict'
import { NEUTRAL, apply, canWing, commanded, createGame, effect, entryError, holdings, income, level, marchPlan, opsPerTurn, researchError, strength, wingCap, wingSupport, wingsAt } from '../src/core/game.js'
import { startTech } from '../src/core/map.js'
import { loadMap } from '../tools/load.js'
import { field, make } from './fixture.js'

const ctx = make()
const id = name => ctx.map.index.get(name), name = i => ctx.map.nodes[i].id

/** 0번의 수도는 home, 1번의 수도는 base이고 0번이 작전할 차례다. land에 { 지역: [세력, 병력] }을 더 적는다. */
function scene(land = {}, { tech = [[], []], c = ctx } = {}) {
  const state = createGame(c, { seats: 2 })
  Object.assign(state, { phase: 'ops', opsLeft: 3 })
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
/** 상대 차례를 넘기고 다음 내 차례의 작전 단계로 온다 */
const nextTurn = state => deployAll(run(deployAll(run(state, { type: 'end' })), { type: 'end' }))

test('운이 없다: 미리 본 결과가 실제 결과이고, 입력 상태는 바뀌지 않는다', () => {
  const s = scene({ plain: [NEUTRAL, 3], valley: [NEUTRAL, 1] }), before = structuredClone(s), path = ['home', 'plain', 'valley']
  const { steps } = plan(s, path, 9), after = run(s, march(path, 9))
  assert.deepEqual(steps.map(x => [name(x.to), x.lost, x.win, x.stay]), [['plain', [4, 3], true, 1], ['valley', [2, 1], true, 2]])
  for (const x of steps) assert.deepEqual([after.owner[x.to], after.troops[x.to]], [0, x.stay])
  assert.equal(after.troops[id('home')], 1)
  assert.deepEqual(s, before)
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
  bad(march(['base', 'depot'], 3))
  bad(march(['base', 'depot'], 3), 1)
  for (const cmd of [null, {}, { type: 'constructor' }, { type: 'march' }, { type: 'demolish', link: ['length', 0] }, { type: 'demolish' },
    { type: 'research', tech: 'constructor' }, { type: 'air', from: 'length', to: 0, count: 1 }, { type: 'air', from: null, to: 0, count: 0 }, { type: 'research', tech: 'signals', level: 1 }, { type: 'wings', region: 0, count: 1 }, { type: 'standby', region: 'x' }]) bad(cmd)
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
  assert.equal(s.opsLeft, 2, '작전 1회를 쓴다')
  assert.equal(cost(s), Math.ceil(whole * ctx.rules.tech.armor.levels[0].power - 0.5), '기갑 없이 싸운다')
  const noArmor = scene({ home: [0, 30], town: [1, 8] }, { tech: [[], ['armor']] })
  assert.equal(cost(s), cost(noArmor), '보병만 있는 세력과 같아진다')
  assert.match(apply(ctx, s, 0, { type: 'demolish', link }).error, /이미 끊긴/)
  s = run(s, { type: 'rebuild', link })
  assert.match(apply(ctx, s, 0, { type: 'rebuild', link }).error, /이미 복구/)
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
  const tech = [['signals', 'air', 'carrier'], []], s = scene({ plain: [0, 1], bay: [0, 2], strait: [0, 2], deep: [0, 2] }, { tech })
  s.seats[0].wings = [{ at: null, all: 1, ready: 1 }]
  const base = (n, state = s) => apply(ctx, state, 0, { type: 'air', from: null, to: id(n), count: 1 }).error
  assert.equal(base('deep'), undefined, '수도에서 제해권을 따라 이어진다')
  assert.ok(base('deep', { ...s, owner: s.owner.with(id('strait'), NEUTRAL) }), '중간 바다를 잃으면 끊긴다')
  assert.ok(base('bay'), '얕은 바다에는 잠수함만 들어간다')
  s.seats[0].tech = { signals: 1, air: 1 }
  assert.ok(base('deep'), '항모 기술이 없으면 안 된다')
})

test('공군은 기술을 연 뒤에 생기고, 사거리 안의 공격과 방어를 돕는다', () => {
  const s = scene({ plain: [NEUTRAL, 6] }, { tech: [['signals'], []] })
  assert.equal(wingCap(ctx, s, 0), 0)
  s.seats[0].points = 14
  const open = run(s, { type: 'research', tech: 'air' })
  assert.deepEqual(wingsAt(open, 0, null), { all: 1, ready: 1 })
  assert.equal(open.seats[0].points, 0)
  const based = run(open, { type: 'air', from: null, to: id('home'), count: 1 })
  assert.equal(based.opsLeft, s.opsLeft, '작전을 쓰지 않는다')
  s.owner[id('port')] = based.owner[id('port')] = 0
  assert.match(apply(ctx, based, 0, { type: 'air', from: id('home'), to: id('port'), count: 1 }).error, /한 번/)
  const cost = state => plan(state, ['home', 'plain'], 9).steps[0].lost[0]
  assert.ok(cost(based) < cost(open))
  const c = make({ air: false })
  assert.match(apply(c, { ...s, options: c.options }, 0, { type: 'research', tech: 'air' }).error, /공군을 끄고/)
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
// 1번의 수도 town이 함락되기 직전. 1번은 base·camp·outpost(이어져 있음)와 멀리 떨어진 cape도 가졌다.
const beforeFall = (extra = {}, tech = []) => {
  const s = scene({ home: [0, 60], town: [1, 3], port: [1, 5], base: [1, 6], camp: [1, 6], outpost: [1, 6], cape: [1, 5], ...extra }, { tech: [[], tech] })
  s.seats[1].capital = id('town')
  return s
}
const fall = s => run(s, march(['home', 'town'], 30))

test('준비 없이 수도를 잃으면 멸망하지 않고 잔류 세력이 되어 방어만 한다', () => {
  const s = fall(beforeFall())
  assert.equal(s.seats[1].alive, true)
  assert.equal(s.seats[1].capital, null)
  assert.equal(commanded(ctx, s, 1).size, 0)
  assert.equal(s.owner[id('cape')], 1, '땅과 병력은 그 자리에 남는다')
  assert.equal(s.troops[id('cape')], 5)
})

test('다음 자기 턴에 새 수도를 정하면 인접한 곳까지만 다시 통제한다', () => {
  let s = run(fall(beforeFall()), { type: 'end' })
  assert.equal(s.phase, 'capital')
  assert.ok(apply(ctx, s, 1, { type: 'end' }).error, '수도부터 정해야 한다')
  assert.ok(apply(ctx, s, 1, { type: 'capital', region: id('home') }).error)
  s = run(s, { type: 'capital', region: id('base') })
  assert.deepEqual([...commanded(ctx, s, 1)].map(name).sort(), ['base', 'camp'])
  assert.equal(s.loose[id('outpost')], true, '한 칸 더 떨어진 곳은 잔류 세력')
  const all = { ...s, loose: s.loose.map(() => false), owner: s.owner }
  assert.ok(income(ctx, s, 1).troops <= income(ctx, all, 1).troops)
  s = run(s, { type: 'deploy', region: id('base'), troops: s.seats[1].pool })
  assert.match(plan(s, ['outpost', 'fort'], 2).error, /방어만/)
  assert.equal(plan(s, ['base', 'depot'], 5).error, undefined, '통제하는 곳에서는 공격한다')
  s = run(s, march(['camp', 'outpost'], 2))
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
  assert.deepEqual([...commanded(ctx, after, 1)].map(name).sort(), ['base', 'camp', 'outpost'], '이어지지 않은 곳은 통제 밖')
})

test('수도가 포위되어도 임시 수도를 준비했으면 나머지 땅을 통제한다', () => {
  const s = scene({ home: [0, 60], town: [1, 3], base: [1, 6], camp: [1, 6] })
  s.seats[1].capital = id('town')
  assert.deepEqual([...commanded(ctx, s, 1)].map(name), ['town'])
  s.seats[1].standby = id('base')
  assert.deepEqual([...commanded(ctx, s, 1)].map(name).sort(), ['base', 'camp', 'town'])
})

test('지휘 통신망은 1단계에서 새 수도 둘레를 더 넓게, 2단계에서 모두 통제한다', () => {
  const near = run(run(fall(beforeFall({}, ['signals', 'network'])), { type: 'end' }), { type: 'capital', region: id('base') })
  assert.deepEqual([...commanded(ctx, near, 1)].map(name).sort(), ['base', 'camp', 'outpost'])
  const s = beforeFall()
  s.seats[1].tech = { signals: 1, network: 2 }
  const after = fall(s)
  assert.ok(!after.loose.some(Boolean))
  assert.ok(commanded(ctx, after, 1).has(id('cape')))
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

test('통신 단계가 오르면 그 턴부터 작전이 늘어난다', () => {
  const s = scene({}, { tech: [['signals'], []] }), ops = opsPerTurn(ctx, s, 0)
  s.seats[0].points = 10
  const after = run(s, { type: 'research', tech: 'signals' })
  assert.deepEqual([after.opsLeft, opsPerTurn(ctx, after, 0), opsPerTurn(ctx, after, 1)], [s.opsLeft + 1, ops + 1, ops])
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

test('비행단은 여럿을 한 번에 옮기고, 옮긴 만큼만 그 턴에 묶인다', () => {
  let s = scene({ port: [0, 1], plain: [0, 1] }, { tech: [['signals', 'air'], []] })
  s.seats[0].wings = [{ at: null, all: 3, ready: 3 }]
  const r = apply(ctx, s, 0, { type: 'air', from: null, to: id('home'), count: 2 })
  assert.deepEqual(r.events, [{ type: 'air', seat: 0, from: null, to: id('home'), count: 2 }])
  s = r.state
  assert.deepEqual([wingsAt(s, 0, null), wingsAt(s, 0, id('home')), wingsAt(s, 0, id('port'))], [{ all: 1, ready: 1 }, { all: 2, ready: 0 }, { all: 0, ready: 0 }])
  assert.ok(apply(ctx, s, 0, { type: 'air', from: null, to: id('home'), count: 2 }).error)
  s = run(s, { type: 'air', from: null, to: id('home'), count: 1 })
  assert.deepEqual(wingsAt(s, 0, id('home')), { all: 3, ready: 0 })
  // 1단계에서는 셋이 있어도 둘까지만 돕는다.
  const power = n => strength(ctx, { ...s, seats: s.seats.with(0, { ...s.seats[0], tech: { signals: 1, air: n } }) }, 0, id('home'), id('town'), true)
  assert.deepEqual([power(1), power(2)], [1.5, 1.75])
  const levels = [{ cost: 1, wings: 0, support: 0 }], free = make({}, { ...field, rules: { tech: { air: { levels } } } })
  assert.equal(strength(free, s, 0, id('home'), id('town'), true), 1.75, 'support가 0이면 셋 모두 돕는다')
  assert.deepEqual([wingSupport(free, s, 0), wingSupport(free, s, 1)], [Infinity, 0], '연구하지 않은 것과 다르다')
})

test('기지를 빼앗기면 비행단은 대기로 돌아가고, 산업이 줄면 대기 중인 것부터 줄어든다', () => {
  let s = scene({ port: [1, 1], town: [1, 9], home: [0, 40] }, { tech: [[], ['signals', 'air']] })
  s.seats[1].wings = [{ at: id('port'), all: 1, ready: 1 }, { at: id('base'), all: 1, ready: 1 }]
  s = run(s, march(['home', 'port'], 20))
  assert.deepEqual([wingsAt(s, 1, id('port')).all, wingsAt(s, 1, null).all], [0, 1])
  s = run(s, { type: 'end' })
  assert.deepEqual([wingsAt(s, 1, null).all, wingsAt(s, 1, id('base'))], [0, { all: 1, ready: 1 }])
})

test('샌드박스는 비행단 수, 연구 단계, 금지에 제한이 없다', () => {
  const banned = { ...field, ban: ['armor', 'carrier'] }, c = make({ sandbox: 0 }, banned), at = n => c.map.index.get(n)
  let s = scene({ bay: [0, 1], deep: [0, 1] }, { c })
  Object.assign(s, { turn: 0 })
  const go = cmd => { s = run(s, cmd, 0, c) }, bad = cmd => assert.ok(apply(c, s, 0, cmd).error, JSON.stringify(cmd))
  go({ type: 'wings', region: at('home'), count: 40 })
  go({ type: 'wings', region: at('deep'), count: 5 })
  assert.deepEqual(['home', 'deep', 'bay', 'base'].map(n => canWing(c, s, 0, at(n))), [true, true, false, false])
  for (const [n, count] of [['bay', 1], ['base', 1], ['home', 100], ['home', -1], ['home', 1.5]]) bad({ type: 'wings', region: at(n), count })
  assert.equal(strength(c, s, 0, at('home'), at('plain'), true), 11, '한 전투를 40개가 모두 돕는다')
  go({ type: 'air', from: at('home'), to: at('deep'), count: 10 })
  go({ type: 'air', from: at('deep'), to: at('home'), count: 15 })
  go({ type: 'wings', region: at('home'), count: 30 })
  go({ type: 'research', tech: 'armor', level: 3 })
  go({ type: 'research', tech: 'armor', level: 1 })
  go({ type: 'research', tech: 'armor' })
  go({ type: 'research', tech: 'network', level: 2 })
  go({ type: 'research', tech: 'network', level: 0 })
  assert.deepEqual(s.seats[0].tech, { armor: 2 })
  for (const n of [-1, 4, 1.5, null]) bad({ type: 'research', tech: 'armor', level: n })
  s = run(s, { type: 'end' }, 0, c)
  assert.match(researchError(c, s, 1, 'armor'), /연구할 수 없는/, '상대에게는 금지가 그대로다')
  s = run(s, { type: 'deploy', region: at('base'), troops: s.seats[1].pool }, 1, c)
  s = run(s, { type: 'end' }, 1, c)
  assert.deepEqual(wingsAt(s, 0, at('home')), { all: 30, ready: 30 }, '다음 턴에도 줄지 않는다')
  const off = make({ sandbox: 0, air: false })
  assert.equal(canWing(off, scene({}, { c: off }), 0, id('home')), false)
})

test('샌드박스 자리는 충원, 작전, 연구, 통제에 제한이 없다', () => {
  const ctx = make({ sandbox: 0 }), id = n => ctx.map.index.get(n), run = cmd => { const r = apply(ctx, s, 0, cmd); assert.equal(r.error, undefined); s = r.state }
  let s = createGame(ctx, { seats: 2 })
  s = apply(ctx, s, 0, { type: 'pick', region: id('home') }).state
  s = apply(ctx, s, 1, { type: 'pick', region: id('base') }).state
  assert.equal(s.phase, 'ops')
  const ops = s.opsLeft
  run({ type: 'troops', region: id('home'), troops: 500 })
  run({ type: 'troops', region: id('base'), troops: 1 })
  run({ type: 'take', region: id('far') }) // 떨어진 곳도 바로 움직인다
  run({ type: 'troops', region: id('far'), troops: 50 })
  run({ type: 'march', path: [id('home'), id('plain')], troops: 400 })
  run({ type: 'march', path: [id('plain'), id('valley')], troops: 300 }) // 방금 움직인 부대도 다시 움직인다
  run({ type: 'demolish', link: [id('home'), id('town')] })
  run({ type: 'rebuild', link: [id('home'), id('town')] })
  assert.equal(s.bridges[0].up, true)
  for (const tech of ['carrier', 'network', 'air']) run({ type: 'research', tech }) // 선행 기술과 고지가 없어도 된다
  assert.deepEqual([s.opsLeft, s.seats[0].points >= 0, s.troops[id('base')]], [ops, true, 1])
  for (const troops of [0, 1.5, 1000]) assert.match(apply(ctx, s, 0, { type: 'troops', region: id('home'), troops }).error, /999/)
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
  const c = make({ scenario: '1950-06' }, loadMap()), s = createGame(c), at = name => c.map.index.get(name)
  assert.deepEqual(s.seats.map(x => x.name), ['북한', '남한'])
  assert.deepEqual(s.seats.map(x => x.capital), [at('pyongyang'), at('seoul-n')])
  assert.equal(s.seats[1].standby, at('daejeon'))
  assert.ok(c.map.land.every(i => s.owner[i] !== NEUTRAL))
  for (const seat of [0, 1]) assert.equal(commanded(c, s, seat).size, holdings(s, seat).length)
})

test('한반도 시나리오의 충원은 가진 병력에 비해 적고, 땅과 곡창이 많을수록 늘어난다', () => {
  const c = make({ scenario: '1950-06' }, loadMap()), s = createGame(c), { nodes, land } = c.map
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
