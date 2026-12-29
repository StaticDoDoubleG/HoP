import test from 'node:test'
import assert from 'node:assert/strict'
import { checkMap, compileMap } from '../src/core/map.js'
import { gridMap, loadMap, loadRules } from '../tools/load.js'

const rules = loadRules()
const broken = change => { const map = structuredClone(loadMap()); change(map); return checkMap(map, rules) }

test('한반도 초안과 격자 맵은 규약에 맞는다', () => {
  assert.deepEqual(checkMap(loadMap(), rules), { errors: [], warnings: [] })
  assert.deepEqual(checkMap(gridMap(10, 8), rules).errors, [])
})

test('규약을 어긴 맵은 이유와 함께 거절한다', () => {
  const cases = [
    [m => { m.regions[0].terrain = 'lava' }, /terrain "lava"/],
    [m => { m.regions[0].zone = 'none' }, /zone "none"/],
    [m => { m.regions[1].id = m.regions[0].id }, /중복/],
    [m => { m.regions[0].recruit = '1' }, /recruit/],
    [m => { m.links.push(['hambuk', 'rason']) }, /중복/],
    [m => { m.links.push(['rason', 'mars']) }, /잘못된 지역/],
    [m => { m.links[0][2] = 'tunnel' }, /종류 "tunnel"/],
    [m => { m.links = m.links.filter(l => !l.includes('jeju')) }, /이어지지 않은 지역: jeju/],
    [m => { m.format = 'x' }, /format/]
  ]
  for (const [change, pattern] of cases) assert.match(broken(change).errors.join('\n'), pattern)
  assert.throws(() => compileMap({ format: 'x' }, rules))
})

test('충원률 평균이 1에서 벗어나면 주의를 준다', () => {
  const { errors, warnings } = broken(m => m.regions.forEach(r => { r.recruit *= 2 }))
  assert.deepEqual(errors, [])
  assert.match(warnings.join(), /평균이 2\.0/)
})
