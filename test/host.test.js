import test from 'node:test'
import assert from 'node:assert/strict'
import { Host } from '../src/host/host.js'
import { gridMap, loadMap, loadRules } from '../tools/load.js'

const map = loadMap(), rules = loadRules()
const finish = host => { let n = 0; while (host.tick()) assert.ok(++n < 50000, '게임이 끝나지 않는다'); return host.state }

test('AI끼리 어떤 맵과 설정에서도 끝까지 간다', () => {
  const seats = ['easy', 'normal', 'hard']
  for (const m of [map, gridMap(6, 5), gridMap(10, 8)]) for (const options of [{}, { tech: false }, { air: false }, { tech: false, air: false }]) {
    for (let seed = 1; seed <= 3; seed++) assert.equal(finish(new Host({ map: m, rules, seats, seed, options })).phase, 'over')
  }
  assert.equal(finish(new Host({ map, rules, seats: ['hard', 'normal'], options: { scenario: true } })).phase, 'over')
  assert.throws(() => new Host({ map, rules, seats, options: { scenario: true } }), /세력 수/)
})

test('저장한 뒤 이어도 결과가 같다', () => {
  const host = new Host({ map, rules, seats: ['normal', 'hard', 'easy'], seed: 9, options: { air: false } })
  for (let k = 0; k < 40; k++) host.tick()
  const saved = JSON.parse(JSON.stringify(host.save()))
  assert.deepEqual(finish(new Host({ map, rules, saved })), finish(host))
  assert.throws(() => new Host({ map: { ...map, rev: 99 }, rules, saved }), /다른 맵/)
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
  send(0, 0, { type: 'pick', region: id('seoul') })
  assert.equal(last(1).view.owner[id('seoul')], 0, '상대에게도 전달된다')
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
