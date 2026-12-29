// AI끼리 여러 판을 돌려 규칙 숫자를 점검한다.
// 사용법: npm run sim -- [맵 | 격자 12x10] [판 수] [난이도,난이도,...]
import { Host } from '../src/host/host.js'
import { gridMap, loadMap, loadRules } from './load.js'

const [name = 'korea-draft', games = '200', levels = 'normal,normal,normal,normal,normal'] = process.argv.slice(2)
const size = name.match(/^(\d+)x(\d+)$/), map = size ? gridMap(+size[1], +size[2]) : loadMap(name)
const rules = loadRules(), seats = levels.split(',')
const wins = seats.map(() => 0), byLevel = {}, reasons = {}, rounds = [], marches = [], firstFall = [], started = Date.now()
for (let seed = 1; seed <= +games; seed++) {
  // 난이도와 자리의 영향을 나눠 보려고 판마다 난이도를 한 자리씩 돌린다.
  const now = seats.map((_, i) => seats[(i + seed) % seats.length])
  const host = new Host({ map, rules, seats: now, seed })
  let count = 0, turns = 0, fall = null
  host.join(0, ({ events = [] }) => {
    for (const e of events) {
      if (e.type === 'turn') turns++
      if (e.type === 'collapse') fall ??= host.state.round
    }
  })
  while (true) {
    const ops = host.state.opsLeft, turn = host.state.turn, phase = host.state.phase
    if (!host.tick()) break
    if (phase === 'ops' && (host.state.opsLeft < ops || (ops === 1 && host.state.turn !== turn))) count++
  }
  const { winner, reason, round } = host.state
  wins[winner]++
  byLevel[now[winner]] = (byLevel[now[winner]] ?? 0) + 1
  reasons[reason] = (reasons[reason] ?? 0) + 1
  rounds.push(Math.min(round, rules.victory.maxRounds))
  marches.push(count / turns)
  if (fall !== null) firstFall.push(fall)
}
const at = (list, p) => list.length ? list.sort((a, b) => a - b)[Math.floor(p * (list.length - 1))] : '-'
console.log(`${map.id} 지역 ${map.regions.length} · ${games}판 · ${((Date.now() - started) / 1000).toFixed(1)}초`)
console.log(`  라운드 10%/중앙/90%   ${at(rounds, .1)} / ${at(rounds, .5)} / ${at(rounds, .9)}`)
console.log(`  첫 탈락 라운드 중앙    ${at(firstFall, .5)} (탈락이 나온 판 ${firstFall.length})`)
console.log(`  턴당 작전 수 평균      ${(marches.reduce((a, b) => a + b, 0) / marches.length).toFixed(1)}`)
const pct = x => `${(100 * x / games).toFixed(0)}%`
console.log(`  자리별 승률            ${wins.map(pct).join(' · ')}`)
console.log(`  난이도별 한 자리 승률  ${[...new Set(seats)].map(l => `${l} ${pct((byLevel[l] ?? 0) / seats.filter(s => s === l).length)}`).join(' · ')}`)
console.log(`  끝난 이유              ${JSON.stringify(reasons)}`)
