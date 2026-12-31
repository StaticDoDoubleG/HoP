import test from 'node:test'
import assert from 'node:assert/strict'
import { decide } from '../src/ai/ai.js'
import { apply, createGame } from '../src/core/game.js'
import { startTech } from '../src/core/map.js'
import { Host } from '../src/host/host.js'
import { gridMap, loadMap, loadRules } from '../tools/load.js'
import { field, make } from './fixture.js'

const map = loadMap(), rules = loadRules()
const finish = host => { let n = 0; while (host.tick()) assert.ok(++n < 50000, '게임이 끝나지 않는다'); return host.state }

test('AI끼리 어떤 맵과 설정에서도 끝까지 간다', () => {
  const seats = ['easy', 'normal', 'hard']
  for (const [m, games] of [[map, 1], [field, 3], [gridMap(6, 5), 3], [gridMap(10, 8), 3], [{ ...gridMap(8, 6), rules: { start: { neutralTroops: 0 } } }, 3]]) for (const options of [{}, { tech: false }, { air: false }, { tech: false, air: false }]) {
    for (let seed = 1; seed <= games; seed++) assert.equal(finish(new Host({ map: m, rules, seats, seed, options })).phase, 'over')
  }
  assert.equal(finish(new Host({ map, rules, seats: ['hard', 'normal'], options: { scenario: true } })).phase, 'over')
  assert.throws(() => new Host({ map, rules, seats, options: { scenario: true } }), /세력 수/)
})

test('AI는 한 부대로 모자라면 여러 부대로 차례로 쳐서 수도를 빼앗는다', () => {
  const ctx = make(), id = name => ctx.map.index.get(name)
  let state = createGame(ctx, { seats: 2 })
  Object.assign(state, { phase: 'ops' })
  for (const [n, seat, troops] of [['home', 0, 1], ['depot', 0, 9], ['camp', 0, 12], ['base', 1, 10], ['cape', 1, 1]]) { state.owner[id(n)] = seat; state.troops[id(n)] = troops }
  Object.assign(state.seats[0], { capital: id('home'), standby: id('camp') })
  Object.assign(state.seats[1], { capital: id('base') })
  for (const n of ['plain', 'valley', 'edge', 'far']) { state.owner[id(n)] = 0; state.troops[id(n)] = 1 }
  for (let k = 0; k < 2; k++) state = apply(ctx, state, 0, decide(ctx, state, 0, 'normal', () => 0.5)).state
  assert.equal(state.owner[id('base')], 0)
})

/** 0번은 home, 1번은 강 건너 town에 있고 두 곳을 잇는 길은 다리뿐이다(roads를 주면 그 길도 있다). 1번에게는 기갑이 있다. */
function river(home, town, { roads = [], tech = [] } = {}) {
  const ctx = make({}, { ...field, links: [...field.links.filter(([a, b]) => !(a === 'port' && b === 'town')), ...roads] }), id = name => ctx.map.index.get(name)
  const state = createGame(ctx, { seats: 2 })
  Object.assign(state, { phase: 'ops' })
  for (const [n, seat, troops] of [['home', 0, home], ['port', 0, 1], ['hill', 0, 1], ['plain', 0, 1], ['valley', 0, 1], ['town', 1, town]]) { state.owner[id(n)] = seat; state.troops[id(n)] = troops }
  Object.assign(state.seats[0], { capital: id('home'), tech: startTech({ tech }) })
  Object.assign(state.seats[1], { capital: id('town'), tech: { armor: 1 } })
  return { ctx, state }
}
/** 0번이 AI로 rounds턴을 두고 1번은 제자리를 지킬 때 0번이 다리에 내린 명령 */
function bridgeOrders({ ctx, state }, level, rounds = 1) {
  const orders = []
  for (let k = 0; k < rounds; k++) {
    for (const seat of [0, 1]) while (state.turn === seat && state.phase !== 'over') {
      const cmd = decide(ctx, state, seat, seat ? 'idle' : level, () => 0.5)
      if (['demolish', 'rebuild'].includes(cmd.type)) orders.push(cmd.type)
      const result = apply(ctx, state, seat, cmd)
      assert.equal(result.error, undefined)
      state = result.state
    }
  }
  return orders
}

test('AI는 강 건너의 더 큰 기갑 부대에 밀리면 다리를 끊고, 스스로 도로 잇지 않는다', () => {
  for (const level of ['normal', 'hard']) for (const tech of [[], ['armor']]) {
    assert.deepEqual(bridgeOrders(river(8, 30, { tech }), level, 5), ['demolish'], `${level}, 기술 ${tech}`)
  }
  assert.deepEqual(bridgeOrders(river(8, 30), 'easy', 5), [], '쉬움은 다리까지 챙기지 않는다')
})

test('AI는 밀리지 않거나 끊어도 소용없는 다리는 끊지 않는다', () => {
  for (const tech of [[], ['armor']]) {
    assert.deepEqual(bridgeOrders(river(30, 8, { tech }), 'normal'), [], '이쪽이 더 크면 건너갈 다리다')
    assert.deepEqual(bridgeOrders(river(8, 30, { tech, roads: [['port', 'town']] }), 'normal'), [], '기갑이 돌아올 길이 있다')
  }
  const infantry = river(8, 30)
  infantry.state.seats[1].tech = {}
  assert.deepEqual(bridgeOrders(infantry, 'normal'), [], '보병은 다리가 없어도 건넌다')
})

test('AI끼리 두면 연구로 얻은 기능을 쓰고 통신 공사를 하며, 라운드 제한으로만 끝나지 않는다', () => {
  const used = new Set()
  const reasons = Array.from({ length: 12 }, (_, k) => {
    const host = new Host({ map, rules, seats: ['normal', 'normal'], seed: k + 1, options: { scenario: k < 2, first: k % 2 } })
    host.join(0, ({ events = [] }) => { for (const e of events) used.add(e.type === 'battle' && e.from ? 'joint' : e.type) })
    return finish(host).reason
  })
  assert.ok(reasons.filter(r => r !== 'rounds').length >= 2, reasons.join(' '))
  assert.deepEqual(['strike', 'base', 'joint', 'shell', 'missile', 'hold', 'work', 'work-end', 'severed'].filter(x => !used.has(x)), [])
})

// 통신이 끊긴 기갑은 건너오지 못하므로 통신소가 있는 맵에서는 다리를 끊을 일이 드물다. 그래서 통신소를 뺀 맵으로 확인한다.
test('AI끼리 두면 기갑에 밀리는 쪽이 다리를 끊는다', () => {
  const plain = { ...map, regions: map.regions.map(({ station, ...r }) => r), circuits: [] }
  let cut = 0
  for (let seed = 1; seed <= 12; seed++) {
    const host = new Host({ map: plain, rules, seats: ['normal', 'normal'], seed, options: { first: seed % 2 } })
    host.join(0, ({ events = [] }) => { cut += events.filter(e => e.type === 'bridge' && !e.up).length })
    finish(host)
  }
  assert.ok(cut >= 3, `열두 판에서 ${cut}번 끊었다`)
})

test('한반도 시나리오는 아무것도 하지 않아도 여덟 라운드는 이어진다', () => {
  const host = new Host({ map, rules, seats: ['normal', 'human'], options: { scenario: true } }), send = cmd => host.receive(1, { t: 'cmd', seq: host.seq, cmd })
  host.join(1, () => {})
  while (host.state.phase !== 'over' && host.state.round < 8) {
    if (host.tick()) continue
    const { phase, owner, seats } = host.state
    if (phase === 'capital') send({ type: 'capital', region: owner.indexOf(1) })
    else send(phase === 'deploy' ? { type: 'deploy', region: seats[1].capital, troops: seats[1].pool } : { type: 'end' })
  }
  assert.equal(host.state.round, 8)
})

test('샌드박스에서 상대를 멈추면 제자리만 지키고, 저장했다 이어도 샌드박스다', () => {
  let host = new Host({ map, rules, seats: ['human', 'idle', 'idle'], options: { sandbox: 0 } })
  const send = cmd => host.receive(0, { t: 'cmd', seq: host.seq, cmd }), rest = () => { while (host.tick()); }
  host.join(0, () => {})
  send({ type: 'pick', region: map.regions.findIndex(r => r.id === 'jeonju') })
  rest()
  const owner = [...host.state.owner]
  for (let k = 0; k < 5; k++) { send({ type: 'end' }); rest() }
  assert.deepEqual([host.state.owner, host.state.round], [owner, 6])
  host = new Host({ map, rules, saved: host.save() })
  for (const [i, o] of owner.entries()) if (o === 1) send({ type: 'take', region: i })
  assert.equal(host.state.seats[1].alive, false)
})

test('저장한 뒤 이어도 결과가 같다', () => {
  const host = new Host({ map, rules, seats: ['normal', 'hard', 'easy'], seed: 9, options: { air: false } })
  for (let k = 0; k < 40; k++) host.tick()
  const saved = JSON.parse(JSON.stringify(host.save()))
  assert.deepEqual(finish(new Host({ map, rules, saved })), finish(host))
  assert.throws(() => new Host({ map: { ...map, rev: 99 }, rules, saved }), /이어할 수 없습니다/)
  assert.throws(() => new Host({ map, rules, saved: { ...saved, state: { ...saved.state, format: 'hop-state/2' } } }), /이어할 수 없습니다/)
})

test('두 사람이 메시지만으로 한 판을 진행한다 (온라인 뼈대)', () => {
  const host = new Host({ map, rules, seats: ['human', 'human', 'normal'], seed: 3 })
  const inbox = [[], []]
  // 네트워크처럼 JSON 문자열만 오간다.
  for (const seat of [0, 1]) host.join(seat, msg => inbox[seat].push(JSON.parse(JSON.stringify(msg))))
  const send = (seat, seq, cmd) => host.receive(seat, JSON.parse(JSON.stringify({ t: 'cmd', seq, cmd })))
  const last = seat => inbox[seat].at(-1), id = name => map.regions.findIndex(r => r.id === name)

  assert.equal(last(1).t, 'sync')
  send(1, 0, { type: 'pick', region: id('busan') })
  assert.match(last(1).reason, /내 차례/)
  send(0, 0, { type: 'pick', region: id('seoul-n') })
  assert.equal(last(1).view.owner[id('seoul-n')], 0, '상대에게도 전달된다')
  send(0, 0, { type: 'pick', region: id('busan') })
  assert.match(last(0).reason, /최신 상태/, '두 번 누른 명령은 거절된다')
  send(1, 1, { type: 'pick', region: id('busan') })
  assert.equal(host.tick(), true, 'AI가 자기 차례를 진행한다')
  assert.equal(host.tick(), false, '사람 차례에는 멈춘다')
  assert.equal(last(0).view.phase, 'deploy')
  assert.ok(inbox.flat().every(m => !JSON.stringify(m).includes('rng')), 'AI의 난수가 새지 않는다')

  host.setSeat(0, 'normal')
  host.setSeat(1, 'normal')
  assert.equal(finish(host).phase, 'over', '나간 사람 자리는 AI가 이어받는다')
})
