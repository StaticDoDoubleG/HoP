import test from 'node:test'
import assert from 'node:assert/strict'
import { compileMap } from '../src/core/map.js'
import { NEUTRAL, apply, createGame, forecast, hitChance, income, marchError, supplied, viewFor } from '../src/core/game.js'
import { loadMap, loadRules } from '../tools/load.js'

const rules = loadRules(), ctx = { map: compileMap(loadMap(), rules), rules }
const id = name => ctx.map.index.get(name)

/** 0번이 경기, 1번이 평양을 수도로 가진 작전 단계. land로 땅과 병력을 덧붙인다. */
function scene(land = {}, seed = 1) {
  const state = createGame(ctx, { seats: 2, seed })
  Object.assign(state, { phase: 'ops', opsLeft: 3 })
  for (const [name, seat, troops] of [['gyeonggi', 0, 10], ['pyongyang', 1, 10]]) {
    state.owner[id(name)] = seat
    state.troops[id(name)] = troops
    state.seats[seat].capital = id(name)
  }
  for (const [name, [seat, troops]] of Object.entries(land)) { state.owner[id(name)] = seat; state.troops[id(name)] = troops }
  return state
}
const march = (state, names, troops, seat = 0) => apply(ctx, state, seat, { type: 'march', path: names.map(id), troops })

test('같은 시드와 명령이면 결과가 같고, 입력 상태는 바뀌지 않는다', () => {
  const state = scene(), before = structuredClone(state)
  assert.deepEqual(march(state, ['gyeonggi', 'chungnam', 'sejong'], 9), march(state, ['gyeonggi', 'chungnam', 'sejong'], 9))
  assert.deepEqual(state, before)
})

test('잘못된 명령은 거절한다', () => {
  const s = scene()
  assert.ok(march(s, ['gyeonggi', 'jeju'], 3).error)
  assert.ok(march(s, ['gyeonggi', 'seoul'], 10).error, '수비대 1명은 남겨야 한다')
  assert.ok(march(s, ['pyongyang', 'nampo'], 3).error, '남의 땅에서 출발')
  assert.ok(march(s, ['pyongyang', 'nampo'], 3, 1).error, '남의 차례')
  assert.ok(march(s, ['gyeonggi', 'seoul'], 1.5).error)
  for (const cmd of [null, {}, { type: 'constructor' }, { type: 'march' }, { type: 'deploy', region: 'length', troops: 1 }]) assert.ok(apply(ctx, s, 0, cmd).error)
  assert.ok(apply(ctx, { ...s, phase: 'deploy' }, 0, { type: 'deploy', region: 'length', troops: 1 }).error)
})

test('지형과 길이 진격 거리와 승산을 바꾼다', () => {
  const s = scene({ 'gangwon-s': [NEUTRAL, 1], chungnam: [NEUTRAL, 1] })
  assert.equal(marchError(ctx, s, 0, ['gyeonggi', 'chungnam', 'sejong', 'chungbuk'].map(id), 9), null, '평지는 3칸')
  assert.ok(marchError(ctx, s, 0, ['gyeonggi', 'gangwon-s', 'gyeongbuk', 'ulsan'].map(id), 9), '산지를 지나면 덜 간다')
  const chance = to => hitChance(ctx, s, 0, id('gyeonggi'), id(to), true)
  assert.ok(chance('chungnam') > chance('chungbuk') && chance('chungbuk') > chance('gangwon-s'))
})

test('예측 확률이 실제 전투 결과와 맞는다', () => {
  const names = ['gyeonggi', 'chungnam', 'sejong'], land = { chungnam: [NEUTRAL, 4], sejong: [NEUTRAL, 2] }
  const steps = forecast(ctx, scene(land), 0, names.map(id), 8), hits = [0, 0], N = 20000
  for (let k = 0; k < N; k++) {
    const { state } = march(scene(land, k * 7919), names, 8)
    steps.forEach((step, i) => { if (state.owner[step.region] === 0) hits[i]++ })
  }
  steps.forEach((step, i) => assert.ok(Math.abs(hits[i] / N - step.chance) < 0.015, `${hits[i] / N} ≠ ${step.chance}`))
})

test('이번 턴에 움직인 부대는 다시 움직이지 못한다', () => {
  const { state } = march(scene({ seoul: [0, 1] }), ['gyeonggi', 'seoul'], 9)
  assert.equal(state.troops[id('seoul')], 10)
  assert.equal(marchError(ctx, state, 0, ['seoul', 'incheon'].map(id), 1), null, '원래 있던 1명은 움직인다')
  assert.ok(marchError(ctx, state, 0, ['seoul', 'incheon'].map(id), 2))
})

test('수도와 끊긴 땅은 충원이 없고 공격이 약해진다', () => {
  const s = scene({ busan: [0, 5], seoul: [0, 1] }), cut = id('busan')
  assert.deepEqual(supplied(ctx, s, 0), new Set([id('seoul'), id('gyeonggi')]))
  const joined = scene({ seoul: [0, 1] })
  assert.equal(income(ctx, s, 0), income(ctx, joined, 0))
  assert.ok(hitChance(ctx, s, 0, cut, id('ulsan'), false) < hitChance(ctx, s, 0, cut, id('ulsan'), true))
})

test('수도가 함락되면 남은 땅은 병력이 있는 중립이 된다', () => {
  const s = scene({ hwangbuk: [0, 200], nampo: [1, 6], pyongyang: [1, 1] })
  s.seats.push({ capital: id('jeju'), alive: true, pool: 0, carry: 0 })
  s.owner[id('jeju')] = 2
  const { state, events } = march(s, ['hwangbuk', 'pyongyang'], 100)
  assert.equal(state.seats[1].alive, false)
  assert.equal(state.owner[id('nampo')], NEUTRAL)
  assert.equal(state.troops[id('nampo')], 3)
  assert.ok(events.some(e => e.type === 'collapse' && e.seat === 1))
  assert.notEqual(state.phase, 'over')
})

test('다음 난수는 참가자에게 보이지 않는다', () => {
  assert.equal('rng' in viewFor(scene()), false)
})
