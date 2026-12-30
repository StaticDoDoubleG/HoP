// 난이도 비교. 판이 많아 오래 걸리므로 다른 테스트와 동시에 돌도록 파일을 나눴다.
// 120판이면 판 번호를 바꿔도 결과가 뒤집히지 않는다. 36묶음을 재서 가장 낮은 승률이 62%였다.
import test from 'node:test'
import assert from 'node:assert/strict'
import { Host } from '../src/host/host.js'
import { gridMap, loadRules } from '../tools/load.js'

const rules = loadRules()

test('난이도가 높을수록 더 자주 이긴다', () => {
  const map = gridMap(10, 8), games = 120
  const wins = (a, b) => Array.from({ length: games }, (_, g) => {
    const seats = g % 2 ? [b, a] : [a, b], host = new Host({ map, rules, seats, seed: 500 + g })
    while (host.tick());
    return seats[host.state.winner] === a
  }).filter(Boolean).length
  for (const [strong, weak] of [['hard', 'normal'], ['normal', 'easy'], ['hard', 'easy']]) {
    const n = wins(strong, weak)
    assert.ok(n > games * 0.6, `${strong}가 ${weak}를 ${games}판 중 ${n}판 이겼다`)
  }
})
