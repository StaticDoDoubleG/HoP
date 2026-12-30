// 맵 편집, 단일 파일, 경계 가져오기를 확인한다.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { checkMap, compileMap, sketchMap } from '../src/core/map.js'
import { loadDoc, loadMap, loadRules } from '../tools/load.js'
import * as edit from '../web/edit.js'
import { area, checkShape, inside, middle, outlines, seams, topology } from '../web/geometry.js'
import { columns, fromGeo, guess, isGeo } from '../web/geo.js'
import { pack, unpack, write } from '../web/pack.js'
import { field } from './fixture.js'

const rules = loadRules(), korea = loadMap(), shape = JSON.parse(readFileSync(new URL('../maps/korea-draft.shape.json', import.meta.url)))
const fine = map => assert.deepEqual(checkMap(map, rules).errors, [])
const names = (sketch, i) => [...sketch.near[i]].map(([j, l]) => [sketch.nodes[j].id, l.type]).sort()

test('맵과 경계를 한 파일에 담았다가 풀면 처음과 똑같다', () => {
  const text = write(pack({ map: korea, shape })), file = JSON.parse(text), back = unpack(file), flat = x => JSON.stringify(x)
  assert.deepEqual(checkMap(file, rules), { errors: [], warnings: [], broken: false })
  assert.equal(flat(back.map), flat(korea))
  assert.equal(flat(back.shape.shapes), flat(shape.shapes))
  assert.equal(flat(back.shape.backdrop), flat(shape.backdrop))
  assert.deepEqual(checkShape(back.shape, back.map), [])
  assert.equal(write(pack(back)), text)
  assert.ok(compileMap(file, rules))
  assert.deepEqual(unpack(field), { map: field, shape: null })
})

test('그릴 수 있는 오류와 그릴 수 없는 오류를 구별한다', () => {
  const look = change => { const map = structuredClone(field); change(map); const { errors, broken } = checkMap(map, rules); return [errors.length > 0, broken] }
  assert.deepEqual(look(m => { m.links = m.links.filter(l => !l.includes('cape')) }), [true, false])
  assert.deepEqual(look(m => { delete m.scenarios[0].factions[0].capital }), [true, false])
  assert.deepEqual(look(m => m.links.push(['home', 'mars'])), [true, true])
  assert.deepEqual(look(m => { m.scenarios[0].factions[0].holds.mars = 1 }), [true, true])
  assert.equal(sketchMap(field).nodes.length, compileMap(field, rules).nodes.length)
})

test('지역을 합치면 넓이와 바깥 경계의 점이 그대로다', () => {
  const map = structuredClone(korea), ids = ['seoul-n', 'seoul-s', 'goyang', 'gimpo'], before = sketchMap(korea)
  const next = edit.mergeRegions(map, shape, ids, 'seoul-n'), one = next.shapes['seoul-n'], sum = ids.reduce((s, id) => s + area(shape.shapes[id]), 0)
  fine(map)
  assert.deepEqual(checkShape(next, map), [])
  assert.ok(Math.abs(area(one) - sum) < 1e-9)
  const points = new Set(ids.flatMap(id => shape.shapes[id].flat().map(String)))
  assert.ok(one.flat().every(p => points.has(String(p))))
  assert.ok(inside(map.regions.find(r => r.id === 'seoul-n').at, one))
  // 바깥 이웃과는 여전히 같은 선을 나눠 쓴다.
  const sketch = sketchMap(map), rings = outlines(sketch, next), shared = seams(topology(sketch.land.map(i => rings[i]))), me = sketch.index.get('seoul-n')
  const out = new Set(ids.flatMap(id => [...before.near[before.index.get(id)].keys()].map(i => before.nodes[i].id)).filter(id => !ids.includes(id)))
  assert.deepEqual(new Set([...sketch.near[me].keys()].map(i => sketch.nodes[i].id)), out)
  const lines = seams(topology(before.land.map(i => shape.shapes[before.nodes[i].id]))), met = id => ids.some(x => lines.has([x, id].map(k => before.index.get(k)).sort((a, b) => a - b).join()))
  for (const i of sketch.near[me].keys()) if (!sketch.nodes[i].sea) assert.equal(shared.has([me, i].sort((a, b) => a - b).join()), met(sketch.nodes[i].id), sketch.nodes[i].name)
  // 시나리오의 병력도 사라지지 않는다.
  const troops = m => m.scenarios[0].factions.map(f => Object.values(f.holds).reduce((a, b) => a + b, 0))
  assert.deepEqual(troops(map), troops(korea))
})

test('합치면 이웃, 다리, 수도를 이어받는다', () => {
  const map = structuredClone(field)
  edit.mergeRegions(map, null, ['port', 'home'], 'port')
  fine(map)
  const sketch = sketchMap(map), at = sketch.index.get('port')
  // home–town은 다리 놓인 강, port–town은 육로였으므로 육로가 남고 다리는 없어진다.
  assert.deepEqual(names(sketch, at), [['hill', 'land'], ['plain', 'land'], ['town', 'land']])
  assert.equal(map.bridges.length, 0)
  assert.deepEqual([map.scenarios[0].factions[0].capital, map.scenarios[0].factions[0].holds.port, map.scenarios[0].bridgesDown.length], ['port', 9, 0])
  const other = structuredClone(field)
  edit.mergeRegions(other, null, ['home', 'hill'], 'hill')
  fine(other)
  assert.deepEqual([edit.linkOf(other, 'town', 'hill'), edit.bridgeOf(other, 'town', 'hill')?.name, other.scenarios[0].bridgesDown], ['river', '큰다리', [['hill', 'town']]])
})

test('두 세력이 나눠 가진 곳을 합치면 수도가 있는 쪽이 갖는다', () => {
  const map = structuredClone(field)
  edit.mergeRegions(map, null, ['valley', 'edge', 'far', 'depot', 'base'], 'edge')
  const [south, north] = map.scenarios[0].factions
  assert.deepEqual([north.capital, north.holds.edge, south.holds.edge, south.standby], ['edge', 11, undefined, undefined])
  fine(map)
})

test('지역을 빼면 연결과 시나리오에서도 빠지고 땅은 배경으로 남는다', () => {
  const map = structuredClone(korea), next = edit.removeRegions(map, shape, ['jeju-si', 'seogwipo'].filter(id => shape.shapes[id]))
  assert.equal(checkMap(map, rules).broken, false)
  assert.equal(Object.keys(next.shapes).length, map.regions.length)
  assert.ok(next.backdrop.length > shape.backdrop.length)
  assert.deepEqual(checkShape(next, map), [])
})

test('지방의 등급을 물려받고, 지방에서 빼면 그 등급을 적어 둔다', () => {
  const map = structuredClone(field), r = map.regions.find(x => x.id === 'plain')
  edit.setGrade(map, ['plain'], 'grain', 1)
  assert.equal(r.grain, 1)
  edit.setGrade(map, ['plain'], 'grain', null)
  assert.equal('grain' in r, false)
  const zone = edit.addZone(map, '새 지방')
  edit.setZone(map, ['plain', 'home'], zone)
  assert.equal(sketchMap(map).nodes[sketchMap(map).index.get('plain')].grain, 2)
  edit.setZone(map, ['plain'], 'farm')
  edit.removeZone(map, 'farm')
  assert.deepEqual([r.zone, r.grain, r.industry], [undefined, 4, 1])
  edit.setGrade(map, ['plain'], 'grain', null) // 물려받을 지방이 없으면 그대로 둔다.
  assert.equal(r.grain, 4)
  fine(map)
})

test('연결의 종류를 바꾸면 다리와 끊긴 다리도 맞춰진다', () => {
  const map = structuredClone(field), s = map.scenarios[0]
  assert.deepEqual([edit.linkOf(map, 'town', 'home'), edit.linkOf(map, 'home', 'fort')], ['river', null])
  edit.setLink(map, 'town', 'home', 'pass')
  assert.deepEqual([edit.linkOf(map, 'home', 'town'), map.bridges.length, s.bridgesDown], ['pass', 0, undefined])
  edit.setLink(map, 'home', 'town', 'river')
  edit.setBridge(map, 'home', 'town', '새다리')
  edit.setDown(s, 'town', 'home', true)
  edit.setLink(map, 'home', 'hill', null)
  assert.deepEqual([edit.bridgeOf(map, 'town', 'home').name, s.bridgesDown.length, edit.linkOf(map, 'home', 'hill')], ['새다리', 1, null])
  assert.match(edit.problems(map, sketchMap(map), rules)[0].text, /hill.*이어지지 않았습니다/)
  edit.setLink(map, 'home', 'hill', 'land')
  fine(map)
})

test('바다를 더하고 지운다', () => {
  const map = structuredClone(field), id = edit.addSea(map, [1.234, 5])
  edit.setLink(map, id, 'cape', 'land')
  assert.deepEqual(map.seas.at(-1), { id: 'sea-1', name: '새 바다', at: [1.23, 5], allow: ['submarine'] })
  fine(map)
  edit.removeSea(map, 'bay')
  assert.ok(!map.links.some(l => l.includes('bay')) && !('bay' in map.scenarios[0].factions[0].holds))
  assert.equal(checkMap(map, rules).broken, false)
})

test('시나리오를 처음부터 만든다', () => {
  const map = structuredClone(field)
  delete map.scenarios
  edit.addScenario(map)
  const [s] = map.scenarios
  assert.equal(edit.problems(map, sketchMap(map), rules).length, 2)
  edit.give(map, s, 0, ['bay', 'home', 'port'], 5)
  edit.give(map, s, 1, ['base'], 3)
  assert.deepEqual([s.factions[0].capital, s.factions[1].capital], ['home', 'base'])
  fine(map)
  edit.addFaction(s)
  edit.give(map, s, 2, ['home', 'cape'], 2)
  assert.deepEqual([s.factions[0].capital, s.factions[0].holds, s.factions[2].capital], [undefined, { bay: 5, port: 5 }, 'home'])
  edit.setCapital(s.factions[0], 'port')
  edit.release(s.factions[2], 'cape')
  edit.setColor(s, 2, 'red')
  assert.equal(new Set(s.factions.map(f => f.color)).size, 3)
  fine(map)
  const view = edit.territory(sketchMap(map), s), i = sketchMap(map).index.get('port')
  assert.deepEqual([view.nodes[i].seat, view.nodes[i].capital, view.nodes[i].troops], [0, true, 5])
})

test('시작 기술과 금지를 함께 맞춘다', () => {
  const map = structuredClone(field), [f] = map.scenarios[0].factions
  edit.setTech(f, 'carrier', true, rules)
  assert.deepEqual(f.tech, ['signals', 'air', 'carrier'])
  edit.setBan(map, f, 'signals', true, rules)
  assert.deepEqual([f.tech, f.ban], [undefined, ['signals']])
  edit.setBan(map, map, 'navy', true, rules)
  assert.equal('bay' in f.holds, false)
  fine(map)
  edit.setBan(map, map, 'navy', false, rules)
  assert.equal('ban' in map, false)
})

test('규칙은 바꾼 값만 적는다', () => {
  const map = structuredClone(field)
  edit.setRule(map, 'march.reach', 4, rules.march.reach)
  assert.deepEqual(map.rules, { march: { reach: 4 } })
  edit.setRule(map, 'march.reach', rules.march.reach, rules.march.reach)
  assert.equal('rules' in map, false)
})

const box = (x, y, w = 1) => [[[x, y], [x + w, y], [x + w, y + 1], [x, y + 1], [x, y]]]
const land = (name, zone, coordinates, type = 'Polygon') => ({ type: 'Feature', properties: { code: '1', name, zone }, geometry: { type, coordinates } })
const geo = { type: 'FeatureCollection', features: [
  land('가', '서', box(127, 37)), land('나', '서', box(128, 37)), land('다', '동', [box(127, 38), box(127, 39.5)], 'MultiPolygon'), land('섬', '동', box(133, 37)), { type: 'Feature', properties: { name: '점' }, geometry: { type: 'Point', coordinates: [0, 0] } }
] }

test('GeoJSON 경계로 바로 할 수 있는 맵을 만든다', () => {
  assert.ok(isGeo(geo) && !isGeo(field))
  assert.equal(guess(columns(geo)), 'name')
  const { map, shape: made, touching } = fromGeo(geo, { id: 'new', name: '새 맵', source: '시험', label: 'name', zone: 'zone' }), byName = Object.fromEntries(map.regions.map(r => [r.name, r]))
  assert.deepEqual(checkMap(map, rules).errors, [])
  assert.deepEqual(checkShape(made, map), [])
  assert.deepEqual([map.regions.length, map.zones.map(z => z.name), touching], [4, ['서', '동'], 2])
  assert.deepEqual([edit.linkOf(map, 'r1', 'r2'), edit.linkOf(map, 'r1', 'r3'), edit.linkOf(map, 'r2', 'r3'), edit.linkOf(map, 'r2', 'r4')], ['land', 'land', null, 'river'])
  assert.ok(byName['다'].at[1] < byName['가'].at[1], '북쪽이 위')
  for (const r of map.regions) assert.ok(inside(r.at, made.shapes[r.id]), r.name)
})

test('맵 목록은 maps 폴더의 맵과 맞는다', () => {
  const dir = new URL('../maps/', import.meta.url), list = JSON.parse(readFileSync(new URL('index.json', dir)))
  assert.deepEqual(list.map(m => `${m.id}.json`).sort(), readdirSync(dir).filter(f => f.endsWith('.json') && f !== 'index.json' && !f.endsWith('.shape.json')).sort())
  for (const { id, name, count } of list) {
    const doc = loadDoc(id)
    assert.deepEqual([doc.map.id, doc.map.name, doc.map.regions.length, doc.shape?.map], [id, name, count, id])
  }
})

test('이름 자리는 고리 안쪽 한가운데다', () => {
  const [x, y] = middle([[[0, 0], [10, 0], [10, 10], [0, 10]], [[4, 4], [6, 4], [6, 6], [4, 6]]])
  assert.ok(inside([x, y], [[[0, 0], [10, 0], [10, 10], [0, 10]]]) && !(x > 4 && x < 6 && y > 4 && y < 6))
})
