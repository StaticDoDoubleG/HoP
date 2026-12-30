// AI끼리 여러 판을 돌려 규칙 숫자를 점검한다.
// 사용법: npm run sim -- [맵 | 격자 12x10] [판 수] [난이도,난이도,...] [--no-tech] [--no-air] [--scenario | --scenario=아이디] [--first=먼저 움직일 자리] [--from=첫 판 번호]
// 판 번호가 같으면 결과도 같다. 많이 돌릴 때는 --from으로 나눠 동시에 돌린다.
import { level, wingCap } from '../src/core/game.js'
import { pickScenario } from '../src/core/map.js'
import { Host } from '../src/host/host.js'
import { gridMap, loadMap, loadRules } from './load.js'

const flags = process.argv.slice(2).filter(a => a.startsWith('--'))
const [name = 'korea-draft', games = '200', levels] = process.argv.slice(2).filter(a => !a.startsWith('--'))
const size = name.match(/^(\d+)x(\d+)$/), map = size ? gridMap(+size[1], +size[2]) : loadMap(name)
const options = { tech: !flags.includes('--no-tech'), air: !flags.includes('--no-air'), scenario: flags.find(f => f.startsWith('--scenario='))?.slice(11) ?? flags.includes('--scenario'), first: Number(flags.find(f => f.startsWith('--first='))?.slice(8) ?? 0) }
const story = options.scenario && pickScenario(map, options.scenario)
if (typeof options.scenario === 'string' && story?.id !== options.scenario) {
  console.error(`맵에 없는 시나리오입니다: ${options.scenario}. 고를 수 있는 것: ${(map.scenarios ?? []).map(s => s.id).join(', ') || '없음'}`)
  process.exit(1)
}
const seats = levels?.split(',') ?? Array(story ? story.factions.length : 5).fill('normal')
const rules = loadRules(), started = Date.now(), from = Number(flags.find(f => f.startsWith('--from='))?.slice(7) ?? 1)
const wins = seats.map(() => 0), byLevel = {}, reasons = {}, rounds = [], wings = [], first = {}, count = {}, last = Object.keys(rules.tech).map(() => [])
let turns = 0
for (let seed = from; seed < from + Number(games); seed++) {
  // 난이도와 자리의 영향을 나눠 보려고 판마다 난이도를 한 자리씩 돌린다.
  const now = seats.map((_, i) => seats[(i + seed) % seats.length]), seen = new Set()
  const host = new Host({ map, rules, seats: now, seed, options })
  host.join(0, ({ events = [] }) => {
    for (const e of events) {
      const key = e.type === 'research' ? `${e.tech} ${e.level}` : e.type === 'bridge' ? (e.up ? '다리 복구' : '다리 폭파') : e.type
      if (e.type === 'turn') turns++
      if (e.type === 'battle' && e.from) count['합동 공격'] = (count['합동 공격'] ?? 0) + 1
      if (e.duel) count['공중전'] = (count['공중전'] ?? 0) + 1
      count[key] = (count[key] ?? 0) + 1
      if (!seen.has(key)) { seen.add(key); (first[key] ??= []).push(host.state.round) }
    }
  })
  while (host.tick());
  const { winner, reason, round } = host.state
  wins[winner]++
  Object.keys(rules.tech).forEach((t, k) => last[k].push(level(host.state, winner, t)))
  byLevel[now[winner]] = (byLevel[now[winner]] ?? 0) + 1
  reasons[reason] = (reasons[reason] ?? 0) + 1
  rounds.push(round)
  wings.push(wingCap(host.ctx, host.state, winner))
}
const at = (list, p) => list.sort((a, b) => a - b)[Math.floor(p * (list.length - 1))]
const pct = x => `${(100 * x / games).toFixed(0)}%`
const when = (label, key) => `${label} ${first[key] ? `${at(first[key], .5)}라운드(${pct(first[key].length)})` : '없음'}`
console.log(`${map.id} 지역 ${map.regions.length} · ${games}판 ${flags.join(' ')} · ${((Date.now() - started) / 1000).toFixed(1)}초`)
console.log(`  라운드 10%/중앙/90%   ${at(rounds, .1)} / ${at(rounds, .5)} / ${at(rounds, .9)}`)
console.log(`  처음 일어난 때         ${[when('수도 상실', 'capital-lost'), when('임시 수도로 이전', 'relocated'), when('탈락', 'eliminated')].join(' · ')}`)
for (const [id, { name, levels }] of Object.entries(rules.tech)) console.log(`  ${name}  ${levels.map((_, k) => when(`${k + 1}단계`, `${id} ${k + 1}`)).join(' · ')}`)
console.log(`  이긴 세력의 마지막    ${Object.values(rules.tech).map(({ name }, k) => `${name} ${at(last[k], .5)}단계`).join(' · ')} · 비행단 ${at(wings, .5)}개(가장 많을 때 ${at(wings, 1)}개)`)
console.log(`  턴당 횟수              ${['battle', '합동 공격', 'strike', 'shell', 'missile', 'hold', '다리 폭파', '다리 복구', 'standby', 'base', '공중전'].map(k => `${k} ${((count[k] ?? 0) / turns).toFixed(2)}`).join(' · ')}`)
console.log(`  자리별 승률            ${wins.map(pct).join(' · ')}`)
console.log(`  난이도별 한 자리 승률  ${[...new Set(seats)].map(l => `${l} ${pct((byLevel[l] ?? 0) / seats.filter(s => s === l).length)}`).join(' · ')}`)
console.log(`  끝난 이유              ${JSON.stringify(reasons)}`)
