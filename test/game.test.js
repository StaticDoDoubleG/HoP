import test from 'node:test'
import assert from 'node:assert/strict'
import { NEUTRAL, apply, commanded, createContext, createGame, entryError, income, marchPlan, wingCap } from '../src/core/game.js'
import { loadMap, loadRules } from '../tools/load.js'

const make = options => createContext({ map: loadMap(), rules: loadRules(), options })
const ctx = make()
const id = name => ctx.map.index.get(name), name = i => ctx.map.nodes[i].id

/** 0번은 경기, 1번은 평양을 수도로 가진 0번의 작전 단계. land로 { 지역: [세력, 병력] }을 덧붙인다. */
function scene(land = {}, { tech = [[], []], c = ctx } = {}) {
  const state = createGame(c, { seats: 2 })
  Object.assign(state, { phase: 'ops', opsLeft: 3 })
  for (const [n, [seat, troops]] of Object.entries({ gyeonggi: [0, 10], pyongyang: [1, 10], ...land })) { state.owner[id(n)] = seat; state.troops[id(n)] = troops }
  state.seats[0].capital = id('gyeonggi')
  state.seats[1].capital = id('pyongyang')
  tech.forEach((list, i) => { state.seats[i].tech = list })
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
  const s = scene({ chungnam: [NEUTRAL, 3], sejong: [NEUTRAL, 1] }), before = structuredClone(s), path = ['gyeonggi', 'chungnam', 'sejong']
  const { steps } = plan(s, path, 9), after = run(s, march(path, 9))
  assert.deepEqual(steps.map(x => [name(x.to), x.lost, x.win, x.stay]), [['chungnam', [4, 3], true, 1], ['sejong', [2, 1], true, 2]])
  for (const x of steps) assert.deepEqual([after.owner[x.to], after.troops[x.to]], [0, x.stay])
  assert.equal(after.troops[id('gyeonggi')], 1)
  assert.deepEqual(s, before)
})

test('지면 공격한 병력을 모두 잃고 방어는 최소 1명 남는다', () => {
  const after = run(scene({ incheon: [1, 9] }), march(['gyeonggi', 'incheon'], 9))
  assert.equal(after.owner[id('incheon')], 1)
  assert.ok(after.troops[id('incheon')] >= 1 && after.troops[id('incheon')] < 9)
})

test('잘못된 명령은 거절한다', () => {
  const s = scene({ pyongnam: [1, 1] }), bad = (cmd, seat = 0, state = s) => assert.ok(apply(ctx, state, seat, cmd).error, JSON.stringify(cmd))
  bad(march(['gyeonggi', 'jeju'], 3))
  bad(march(['gyeonggi', 'chungnam'], 10))
  bad(march(['gyeonggi', 'chungnam'], 1.5))
  bad(march(['gyeonggi', 'chungnam', 'jeonbuk', 'jeonnam', 'gwangju'], 9))
  bad(march(['pyongyang', 'nampo'], 3))
  bad(march(['pyongyang', 'nampo'], 3), 1)
  for (const cmd of [null, {}, { type: 'constructor' }, { type: 'march' }, { type: 'demolish', link: ['length', 0] }, { type: 'demolish' },
    { type: 'research', tech: 'constructor' }, { type: 'air', wing: 'length', region: 0 }, { type: 'standby', region: 'x' }]) bad(cmd)
  bad({ type: 'deploy', region: 'length', troops: 1 }, 0, { ...s, phase: 'deploy' })
})

test('지형은 비용이 아니라 자격이다: 고지는 통신이나 화력이 있어야 점령한다', () => {
  const enter = (tech, a, b) => entryError(ctx, scene({}, { tech: [tech, []] }), 0, id(a), id(b))
  for (const [a, b] of [['gyeonggi', 'gangwon-s'], ['jeonbuk', 'gyeongnam']]) {
    assert.match(enter([], a, b), /통신이나 화력/)
    assert.match(enter(['armor'], a, b), /통신이나 화력/)
    assert.equal(enter(['signals'], a, b), null)
    assert.equal(enter(['artillery'], a, b), null)
  }
  // 자격이 있으면 평지와 고지의 손실이 같다.
  const s = scene({}, { tech: [['signals'], []] })
  assert.deepEqual(plan(s, ['gyeonggi', 'gangwon-s'], 9).steps[0].lost, plan(s, ['gyeonggi', 'chungnam'], 9).steps[0].lost)
})

test('기술 요소를 끄면 고지 제한과 기술 보너스가 모두 없다', () => {
  const c = make({ tech: false }), s = scene({}, { c })
  assert.equal(entryError(c, s, 0, id('gyeonggi'), id('gangwon-s')), null)
  assert.match(apply(c, s, 0, { type: 'research', tech: 'signals' }).error, /기술 요소를 끈/)
  assert.equal(income(c, s, 0).points, 0)
})

test('다리가 끊기면 보병만 건너 손실이 커지고, 재건하면 돌아온다', () => {
  const link = ['seoul', 'gyeonggi'].map(id), path = ['gyeonggi', 'seoul']
  let s = scene({ gyeonggi: [0, 30], seoul: [1, 8] }, { tech: [['armor'], ['armor']] })
  const cost = state => plan(state, path, 20).steps[0].lost[0]
  const whole = cost(s)
  s = run(s, { type: 'demolish', link })
  assert.equal(s.opsLeft, 2, '작전 1회를 쓴다')
  assert.equal(cost(s), Math.ceil(whole * ctx.rules.combat.armor - 0.5), '기갑 없이 싸운다')
  const noArmor = scene({ gyeonggi: [0, 30], seoul: [1, 8] }, { tech: [[], ['armor']] })
  assert.equal(cost(s), cost(noArmor), '보병만 있는 세력과 같아진다')
  assert.match(apply(ctx, s, 0, { type: 'demolish', link }).error, /이미 끊긴/)
  s = run(s, { type: 'rebuild', link })
  assert.match(apply(ctx, s, 0, { type: 'rebuild', link }).error, /이미 다시/)
  s = nextTurn(s)
  assert.equal(s.bridges.find((_, i) => ctx.map.bridges[i].name === '한강 다리').up, false, '한 턴으로는 안 된다')
  s = nextTurn(s)
  assert.equal(s.bridges.find((_, i) => ctx.map.bridges[i].name === '한강 다리').up, true)
})

test('바다는 제해권이 있어야 건넌다', () => {
  let s = scene({ jeonnam: [0, 10], jeonbuk: [0, 1], chungnam: [0, 1], jeju: [NEUTRAL, 2] })
  assert.match(plan(s, ['jeonnam', 'south', 'jeju'], 8).error, /제해권/)
  s = run(s, march(['jeonnam', 'south'], 2))
  assert.equal(s.owner[id('south')], 0)
  assert.equal(run(s, march(['jeonnam', 'south', 'jeju'], 7)).owner[id('jeju')], 0)
  s.seats[0].ban = ['navy']
  assert.match(plan(s, ['jeonnam', 'yellow-s'], 2).error, /해군/)
})

test('항모는 깊은 바다에서만 비행대의 기지가 된다', () => {
  const tech = [['signals', 'air', 'carrier'], []], s = scene({ 'yellow-s': [0, 2], south: [0, 2], 'east-s': [0, 2] }, { tech })
  s.seats[0].wings = [{ at: null, moved: false }]
  const base = (n, state = s) => apply(ctx, state, 0, { type: 'air', wing: 0, region: id(n) }).error
  assert.equal(base('east-s'), undefined, '경기에서 제해권을 따라 이어진다')
  assert.ok(base('east-s', { ...s, owner: s.owner.with(id('south'), NEUTRAL) }), '중간 바다를 잃으면 끊긴다')
  assert.ok(base('yellow-s'), '서해는 잠수함만')
  s.seats[0].tech = ['signals', 'air']
  assert.ok(base('east-s'), '항모 기술이 없으면 안 된다')
})

test('공군은 기술을 연 뒤에 생기고, 사거리 안의 공격과 방어를 돕는다', () => {
  const s = scene({ chungnam: [NEUTRAL, 6] }, { tech: [['signals'], []] })
  assert.equal(wingCap(ctx, s, 0), 0)
  s.seats[0].points = 14
  const open = run(s, { type: 'research', tech: 'air' })
  assert.equal(open.seats[0].wings.length, 1)
  assert.equal(open.seats[0].points, 0)
  const based = run(open, { type: 'air', wing: 0, region: id('gyeonggi') })
  assert.equal(based.opsLeft, s.opsLeft, '작전을 쓰지 않는다')
  assert.match(apply(ctx, based, 0, { type: 'air', wing: 0, region: id('gyeonggi') }).error, /한 번/)
  const cost = state => plan(state, ['gyeonggi', 'chungnam'], 9).steps[0].lost[0]
  assert.ok(cost(based) < cost(open))
  const c = make({ air: false })
  assert.match(apply(c, { ...s, options: c.options }, 0, { type: 'research', tech: 'air' }).error, /공군을 끈/)
})

test('곡창은 충원을, 산업도시는 연구를 늘린다', () => {
  const gain = n => income(ctx, scene({ gyeonggi: [0, 10], chungnam: [0, 1], [n]: [0, 1] }), 0)
  assert.ok(gain('jeonbuk').troops > gain('daejeon').troops)
  assert.ok(gain('daejeon').points > gain('jeonbuk').points)
})

test('이번 턴에 움직인 부대는 다시 움직이지 못한다', () => {
  const s = run(scene({ incheon: [0, 1] }), march(['gyeonggi', 'incheon'], 9))
  assert.equal(plan(s, ['incheon', 'seoul'], 1).error, undefined, '원래 있던 1명은 움직인다')
  assert.ok(plan(s, ['incheon', 'seoul'], 2).error)
})

// ── 수도 ────────────────────────────────────────────────
// 1번의 수도 서울이 함락되기 직전. 1번은 평남·평양(붙어 있음)과 멀리 떨어진 부산도 가졌다.
const beforeFall = (extra = {}, tech = []) => {
  const s = scene({ gyeonggi: [0, 60], seoul: [1, 3], incheon: [1, 5], pyongyang: [1, 6], pyongnam: [1, 6], pyongbuk: [1, 6], busan: [1, 5], ...extra }, { tech: [[], tech] })
  s.seats[1].capital = id('seoul')
  return s
}
const fall = s => run(s, march(['gyeonggi', 'seoul'], 30))

test('준비 없이 수도를 잃으면 멸망하지 않고 잔류 세력이 되어 방어만 한다', () => {
  const s = fall(beforeFall())
  assert.equal(s.seats[1].alive, true)
  assert.equal(s.seats[1].capital, null)
  assert.equal(commanded(ctx, s, 1).size, 0)
  assert.equal(s.owner[id('busan')], 1, '땅과 병력은 그 자리에 남는다')
  assert.equal(s.troops[id('busan')], 5)
})

test('다음 자기 턴에 새 수도를 정하면 인접한 곳까지만 다시 통제한다', () => {
  let s = run(fall(beforeFall()), { type: 'end' })
  assert.equal(s.phase, 'capital')
  assert.ok(apply(ctx, s, 1, { type: 'end' }).error, '수도부터 정해야 한다')
  assert.ok(apply(ctx, s, 1, { type: 'capital', region: id('gyeonggi') }).error)
  s = run(s, { type: 'capital', region: id('pyongyang') })
  assert.deepEqual([...commanded(ctx, s, 1)].map(name).sort(), ['pyongnam', 'pyongyang'])
  assert.equal(s.loose[id('pyongbuk')], true, '한 칸 더 떨어진 곳은 잔류 세력')
  const all = { ...s, loose: s.loose.map(() => false), owner: s.owner }
  assert.ok(income(ctx, s, 1).troops <= income(ctx, all, 1).troops)
  s = run(s, { type: 'deploy', region: id('pyongyang'), troops: s.seats[1].pool })
  assert.match(plan(s, ['pyongbuk', 'jagang'], 2).error, /방어만/)
  assert.equal(plan(s, ['pyongyang', 'nampo'], 5).error, undefined, '통제하는 곳에서는 공격한다')
  s = run(s, march(['pyongnam', 'pyongbuk'], 2))
  assert.equal(s.loose[id('pyongbuk')], false, '병력을 보내면 다시 통제한다')
  assert.equal(s.loose[id('busan')], true)
})

test('임시 수도를 준비했으면 바로 옮겨 가고 흩어지지 않는다', () => {
  const s = beforeFall()
  s.seats[1].standby = id('pyongyang')
  const after = fall(s)
  assert.equal(after.seats[1].capital, id('pyongyang'))
  assert.equal(after.seats[1].standby, null)
  assert.ok(!after.loose.some(Boolean))
  assert.deepEqual([...commanded(ctx, after, 1)].map(name).sort(), ['pyongbuk', 'pyongnam', 'pyongyang'], '이어지지 않은 곳은 통제 밖')
})

test('수도가 포위되어도 임시 수도를 준비했으면 나머지 땅을 통제한다', () => {
  const s = scene({ gyeonggi: [0, 60], seoul: [1, 3], pyongyang: [1, 6], pyongnam: [1, 6] })
  s.seats[1].capital = id('seoul')
  assert.deepEqual([...commanded(ctx, s, 1)].map(name), ['seoul'])
  s.seats[1].standby = id('pyongyang')
  assert.deepEqual([...commanded(ctx, s, 1)].map(name).sort(), ['pyongnam', 'pyongyang', 'seoul'])
})

test('지휘 통신망이 있으면 수도를 잃어도, 떨어져 있어도 통제한다', () => {
  const s = fall(beforeFall({}, ['signals', 'network']))
  assert.ok(!s.loose.some(Boolean))
  assert.ok(commanded(ctx, s, 1).has(id('busan')))
})

test('지휘 통신망은 고지를 가져야 연구하고, 연구하면 잔류 세력이 돌아온다', () => {
  const s = scene({ busan: [0, 3] }, { tech: [['signals'], []] })
  s.seats[0].points = 50
  s.loose[id('busan')] = true
  assert.match(apply(ctx, s, 0, { type: 'research', tech: 'network' }).error, /고지/)
  s.owner[id('gangwon-s')] = 0
  const after = run(s, { type: 'research', tech: 'network' })
  assert.ok(commanded(ctx, after, 0).has(id('busan')))
  assert.equal(after.loose[id('busan')], false)
})

test('땅을 모두 잃어야 탈락한다', () => {
  const s = scene({ gyeonggi: [0, 60], seoul: [1, 3], pyongyang: [NEUTRAL, 1] })
  s.seats[1].capital = id('seoul')
  const after = fall(s)
  assert.equal(after.seats[1].alive, false)
  assert.equal(after.phase, 'over')
})

// ── 시작 ────────────────────────────────────────────────

test('권장 시나리오를 켜면 여러 권역을 가지고, 끄면 아무 데나 한 칸을 고른다', () => {
  const c = make({ scenario: true }), s = createGame(c)
  assert.deepEqual(s.seats.map(x => x.name), ['북한', '남한'])
  assert.equal(s.phase, 'deploy')
  assert.equal(s.seats[1].standby, id('daejeon'))
  assert.equal(c.rules.victory.share, 0.8, '시나리오가 승리 조건을 바꾼다')
  assert.ok(commanded(c, s, 1).has(id('jeju')), '제해권으로 이어진 섬도 통제한다')
  let free = createGame(ctx, { seats: 2 })
  free = run(free, { type: 'pick', region: id('seoul') })
  free = run(free, { type: 'pick', region: id('gyeonggi') })
  assert.equal(free.owner.filter(o => o !== NEUTRAL).length, 2, '바로 옆도 고를 수 있다')
  assert.throws(() => make({ scenario: 'none' }))
})
