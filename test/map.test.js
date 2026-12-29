import test from 'node:test'
import assert from 'node:assert/strict'
import { checkMap, compileMap, mergeRules } from '../src/core/map.js'
import { gridMap, loadMap, loadRules } from '../tools/load.js'

const rules = loadRules()
const broken = change => { const map = structuredClone(loadMap()); change(map); return checkMap(map, rules) }

test('한반도와 격자 맵은 규약에 맞는다', () => {
  assert.deepEqual(checkMap(loadMap(), rules), { errors: [], warnings: [] })
  assert.deepEqual(checkMap(gridMap(10, 8), rules).errors, [])
})

test('바다·다리·지방·시나리오가 없는 최소 맵도 된다', () => {
  const region = (id, x) => ({ id, name: id, at: [x, 0], grain: 2, industry: 2 })
  const map = { format: 'hop-map/2', id: 'mini', rev: 1, name: '최소', regions: [region('a', 0), region('b', 1)], links: [['a', 'b']] }
  assert.deepEqual(checkMap(map, rules).errors, [])
  assert.equal(compileMap(map, rules).land.length, 2)
})

test('규약을 어긴 맵은 이유와 함께 거절한다', () => {
  const s = m => m.scenarios[0], cases = [
    [m => { m.format = 'x' }, /format/],
    [m => { m.regions[0].zone = 'none' }, /zone "none"/],
    [m => { m.regions[1].id = m.regions[0].id }, /중복/],
    [m => { m.regions[0].grain = 6 }, /grain은|grain는/],
    [m => { m.regions[0].industry = '3' }, /industry/],
    [m => { m.links.push(['hambuk', 'rason']) }, /중복/],
    [m => { m.links.push(['rason', 'mars']) }, /잘못된 지역/],
    [m => { m.links[0][2] = 'tunnel' }, /종류 "tunnel"/],
    [m => { m.links.push(['south', 'ulsan', 'river']) }, /바다 연결/],
    [m => { m.links = m.links.filter(l => !l.includes('jeju')) }, /이어지지 않은 곳: jeju/],
    [m => { m.seas[0].allow = ['battleship'] }, /allow/],
    [m => { m.bridges.push({ name: '없는 다리', between: ['seoul', 'incheon'] }) }, /강\(river\)/],
    [m => { m.ban = ['magic'] }, /"magic"/],
    [m => { m.rules = { march: { speed: 1 } } }, /march\.speed/],
    [m => { s(m).factions[1].holds.pyongyang = 3 }, /다른 세력도/],
    [m => { s(m).factions[0].capital = 'busan' }, /수도는 가진/],
    [m => { s(m).factions[0].tech.push('air') }, /"signals"가 먼저/],
    [m => { s(m).factions[0].tech.push('signals', 'air', 'carrier') }, /금지된 기술 "carrier"/],
    [m => { s(m).factions[0].color = 'pink' }, /색은 blue/],
    [m => { s(m).factions[0].color = 'blue' }, /색이 같다/],
    [m => { delete s(m).factions[0].color }, /모든 세력에/],
    [m => { s(m).bridgesDown = [['seoul', 'incheon']] }, /없는 다리/]
  ]
  for (const [change, pattern] of cases) assert.match(broken(change).errors.join('\n'), pattern)
  assert.throws(() => compileMap({ format: 'x' }, rules))
})

test('맵은 규칙의 일부만 바꿀 수 있다', () => {
  const merged = mergeRules(rules, { march: { reach: 2 } })
  assert.equal(merged.march.reach, 2)
  assert.equal(merged.march.garrison, rules.march.garrison)
  assert.equal(rules.march.reach, 3)
  for (const bad of [{ march: 2 }, { march: { reach: '2' } }, { march: { reach: -1 } }, { id: 'x' }]) assert.throws(() => mergeRules(rules, bad))
})

test('등급 평균이 치우치면 주의를 준다', () => {
  assert.match(broken(m => m.regions.forEach(r => { r.grain = 5 })).warnings.join(), /곡창 등급 평균이 5\.0/)
})
