import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { compileMap } from '../src/core/map.js'
import { createContext, createGame } from '../src/core/game.js'
import { gridMap, loadMap, loadRules } from '../tools/load.js'
import { area, border, cells, checkShape, crossing, outlines, seams } from '../web/geometry.js'
import { POINTS, mix, shapes, toPath } from '../web/morph.js'
import { routes, whyNot } from '../web/routes.js'

const rules = loadRules(), korea = loadMap(), map = compileMap(korea, rules)
const file = JSON.parse(readFileSync(new URL('../maps/korea-draft.shape.json', import.meta.url)))

test('한반도 경계 파일은 모든 지역을 담고 규약에 맞는다', () => {
  assert.deepEqual(checkShape(file, korea), [])
  assert.deepEqual(korea.regions.filter(r => !file.shapes[r.id]), [])
  assert.match(checkShape({ ...file, map: 'x', shapes: { mars: [[[0, 0]]] } }, korea).join(), /경계 파일이다.*mars.*고리/)
})

test('경계 파일이 없는 맵도 빈틈없이 그려진다', () => {
  const box = [0, 0, 10, 10], rings = cells([[2, 2], [8, 3], [5, 8], [5, 5]], box)
  assert.ok(Math.abs(area(rings) - 100) < 1e-6)
  for (const m of [gridMap(4, 3), { ...korea, id: 'bare' }]) assert.ok(outlines(compileMap(m, rules), null).every(r => r[0].length >= 3))
})

test('모든 강과 다리에 그릴 자리가 있다', () => {
  const rings = outlines(map, file), tokens = map.nodes.map(n => n.at), shared = seams(rings)
  for (const { ends: [a, b] } of map.bridges) {
    const { at, angle } = crossing(border(shared.get(`${Math.min(a, b)},${Math.max(a, b)}`), rings[a], rings[b]), tokens)
    assert.ok([...at, angle].every(Number.isFinite))
  }
})

test('이어진 땅은 경계 파일에서도 맞닿아 있다', () => {
  const shared = seams(outlines(map, file)), land = i => !map.nodes[i].sea
  const apart = map.near.flatMap((links, a) => [...links.keys()].filter(b => a < b && land(a) && land(b) && !shared.has(`${a},${b}`)).map(b => `${map.nodes[a].name}–${map.nodes[b].name}`))
  assert.deepEqual(apart, [])
})

test('맞닿은 선은 끊기지 않고 이어진다', () => {
  const west = [[[0, 0], [2, 0], [2, 1], [2, 2], [0, 2]]], east = [[[2, 0], [4, 0], [4, 2], [2, 2], [2, 1]]]
  assert.deepEqual([...seams([west, east])].map(([pair, lines]) => [pair, lines.length, lines[0].length]), [['0,1', 1, 3]])
})

test('모든 모양은 점의 수와 넓이가 같아 서로 모프된다', () => {
  for (const s of Object.values(shapes)) {
    assert.equal(s.length, POINTS)
    assert.ok(Math.abs(s.reduce((a, r) => a + r * r, 0) / POINTS - 1) < 1e-9)
    assert.doesNotMatch(toPath(mix(shapes.circle, s, 0.5), 20), /NaN/)
  }
})

test('목적지만 고르면 갈 수 있는 길을 찾고, 못 가면 까닭을 알려 준다', () => {
  const ctx = createContext({ map: korea, rules, options: { scenario: false } }), s = createGame(ctx, { seats: 2 }), id = x => ctx.map.index.get(x)
  s.owner[id('gyeonggi')] = 0
  s.troops[id('gyeonggi')] = 20
  s.seats[0].capital = id('gyeonggi')
  const found = routes(ctx, s, 0, id('gyeonggi'))
  assert.deepEqual(found.get(id('chungnam')).path, [id('gyeonggi'), id('chungnam')])
  assert.equal(found.get(id('jeonbuk')).path.length, 3)
  assert.equal(found.has(id('gangwon-s')), false)
  assert.match(whyNot(ctx, s, 0, id('gyeonggi'), id('gangwon-s')), /통신이나 화력/)
  assert.match(whyNot(ctx, s, 0, id('rason'), id('jeju')), /칸까지/)
})
