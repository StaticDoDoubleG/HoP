import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PERKS, compileMap } from '../src/core/map.js'
import { createGame, marchPlan, movable } from '../src/core/game.js'
import { gridMap, loadMap, loadRules } from '../tools/load.js'
import { area, cells, checkShape, clearance, crossing, outlines, seams, topology, weights } from '../web/geometry.js'
import { routes, whyNot } from '../web/routes.js'
import { digits } from '../web/digits.js'
import { RULES } from '../web/rules.js'
import { banned, gains, holds } from '../web/tech.js'
import { make } from './fixture.js'

const rules = loadRules(), korea = loadMap(), map = compileMap(korea, rules)
const file = JSON.parse(readFileSync(new URL('../maps/korea-draft.shape.json', import.meta.url)))

test('한반도 경계 파일은 모든 지역을 담고 규약에 맞는다', () => {
  assert.deepEqual(checkShape(file, korea), [])
  assert.deepEqual(korea.regions.filter(r => !file.shapes[r.id]), [])
  assert.match(checkShape({ ...file, map: 'x', shapes: { mars: [[[0, 0]]] } }, korea).join(), /경계 파일입니다.*mars.*고리/)
})

test('경계 파일이 없는 맵도 빈틈없이 그려진다', () => {
  const box = [0, 0, 10, 10], rings = cells([[2, 2], [8, 3], [5, 8], [5, 5]], box)
  assert.ok(Math.abs(area(rings) - 100) < 1e-6)
  for (const m of [gridMap(4, 3), { ...korea, id: 'bare' }]) assert.ok(outlines(compileMap(m, rules), null).every(r => r[0].length >= 3))
})

const rings = outlines(map, file), topo = topology(map.land.map(i => rings[i])), shared = seams(topo)

test('이어진 땅은 경계 파일에서도 맞닿아 있다. 떨어진 곳은 바다를 건너는 다리뿐이다', () => {
  const apart = map.near.flatMap((links, a) => [...links].filter(([b]) => a < b && !map.nodes[a].sea && !map.nodes[b].sea && !shared.has(`${a},${b}`)).map(([, link]) => link))
  assert.ok(apart.length && apart.every(link => link.type === 'river' && link.bridge >= 0))
})

test('표시 위치는 자기 지역 안에 있고, 모든 다리에 그릴 자리가 있다', () => {
  for (const i of map.land) assert.ok(clearance(map.nodes[i].at, rings[i]) > 0.1, map.nodes[i].name)
  for (const { ends } of map.bridges) {
    const arcs = shared.get([...ends].sort((a, b) => a - b).join())
    if (arcs) assert.ok([...crossing(topo.arcs[arcs[0]].points).at, crossing(topo.arcs[arcs[0]].points).angle].every(Number.isFinite))
  }
})

test('경계를 선으로 쪼갰다가 이어도 모양이 그대로다', () => {
  const join = list => list.map(ring => ring.flatMap(([k, flip]) => (flip ? topo.arcs[k].points.toReversed() : topo.arcs[k].points).slice(1)))
  map.land.forEach((i, k) => assert.ok(Math.abs(area(join(topo.rings[k])) - area(rings[i])) < 1e-9, map.nodes[i].name))
  assert.ok(topo.arcs.every(a => a.nodes.length <= 2), '한 선을 세 지역이 함께 쓰지 않는다')
})

test('이웃한 두 지역은 같은 선을 한 번만 가진다', () => {
  const west = [[[0, 0], [2, 0], [2, 1], [2, 2], [0, 2]]], east = [[[2, 0], [4, 0], [4, 2], [2, 2], [2, 1]]], small = topology([west, east])
  assert.deepEqual([...seams(small)].map(([pair, arcs]) => [pair, arcs.length, small.arcs[arcs[0]].points.length]), [['0,1', 1, 3]])
})

test('멀리서 볼 때는 눈에 보이지 않는 굴곡만 빠진다', () => {
  const line = [[0, 0], [1, 0.01], [2, 0], [3, 1], [4, 0]], w = weights(line)
  assert.deepEqual(line.filter((_, i) => w[i] >= 0.1), [[0, 0], [2, 0], [3, 1], [4, 0]])
  assert.ok(Math.abs(w[1] - 0.01) < 1e-9)
  assert.equal(weights([[0, 0], [2, 0], [1, 1], [0, 0]]).filter(v => v === Infinity).length, 3, '닫힌 고리는 가장 먼 점도 남긴다')
})

test('목적지만 고르면 갈 수 있는 길을 찾고, 못 가면 까닭을 알려 준다', () => {
  const ctx = make(), s = createGame(ctx, { seats: 2 }), id = x => ctx.map.index.get(x), set = (x, seat, troops) => { s.owner[id(x)] = seat; s.troops[id(x)] = troops }
  set('home', 0, 20)
  s.seats[0].capital = id('home')
  const found = routes(ctx, s, 0, id('home'))
  assert.deepEqual(found.get(id('plain')).path, [id('home'), id('plain')])
  assert.equal(found.has(id('valley')), false, '한 턴에 1칸만 진격한다')
  assert.match(whyNot(ctx, s, 0, id('home'), id('valley')), /1칸만 진격/)
  s.cleared[id('plain')] = s.cleared[id('valley')] = true
  assert.deepEqual(routes(ctx, s, 0, id('home')).get(id('edge')).path.map(i => ctx.map.nodes[i].id), ['home', 'plain', 'valley', 'edge'], '공군이 비운 곳은 지나간다')
  s.cleared.fill(false)
  assert.equal(found.has(id('hill')), false)
  assert.match(whyNot(ctx, s, 0, id('home'), id('hill')), /통신이나 화력/)
  assert.match(whyNot(ctx, s, 0, id('home'), id('base')), /1칸만 진격/)
  set('plain', 1, 40)
  assert.equal(routes(ctx, s, 0, id('home')).get(id('plain')).win, false, '지는 길도 미리 보여 준다')
  assert.match(whyNot(ctx, s, 0, id('home'), id('valley')), /1칸만 진격/)
  set('home', 0, 1)
  assert.equal(routes(ctx, s, 0, id('home')).size, 0)
  assert.match(whyNot(ctx, s, 0, id('home'), id('plain')), /움직일 수 있는 병력/)
})

test('찾은 길은 모두 엔진의 진격 계획과 같고, 금방 찾는다', () => {
  const ctx = make({ scenario: true }, korea), s = createGame(ctx)
  for (const seat of [0, 1]) for (const from of ctx.map.land.filter(i => s.owner[i] === seat && movable(ctx, s, i) > 3)) {
    const troops = movable(ctx, s, from), started = performance.now(), found = routes(ctx, s, seat, from, troops)
    assert.ok(performance.now() - started < 200, '화면이 멈추지 않는다')
    for (const [to, { path, win, lost }] of found) {
      const { steps } = marchPlan(ctx, s, seat, path, troops)
      assert.deepEqual([steps.at(-1).to, steps.length, steps.at(-1).win, steps.reduce((sum, x) => sum + x.lost[0], 0)], [to, path.length - 1, win, lost])
    }
  }
})

test('연구 화면은 다음 단계에서 달라지는 점만 적는다', () => {
  const plain = text => text.replaceAll('\u00a0', ' ')
  const kinds = { low: { name: '저고도 폭격' }, mid: { name: '중고도 폭격' }, stealth: { name: '스텔스' } }
  const air = { levels: [{ cost: 1, wings: 3, flights: 1, score: 3, kinds: ['low'] }, { cost: 1, wings: 6, flights: 1, score: 6, kinds: ['low', 'mid'] }, { cost: 1, wings: 0, flights: 2, score: 6, kinds: ['low', 'mid', 'stealth'] }] }
  assert.equal(plain(gains('air', air, 0, 1, kinds)), '비행단 3개, 비행단당 1편대, 공중전 3점, 저고도 폭격')
  assert.equal(plain(gains('air', air, 1, 2, kinds)), '비행단 3 → 6개, 공중전 3 → 6점, 중고도 폭격')
  assert.equal(plain(gains('air', air, 2, 3, kinds)), '비행단 6개 → 산업만큼, 비행단당 1 → 2편대, 스텔스')
  assert.equal(plain(holds('air', air, 3, kinds)), '비행단 산업만큼, 비행단당 2편대, 공중전 6점, 저고도 폭격, 중고도 폭격, 스텔스')
  assert.equal(holds('air', air, 0, kinds), '')
  const airdef = { levels: [{ cost: 1, block: { low: 0.5 } }, { cost: 1, block: { low: 0.75, mid: 0.5 } }, { cost: 1, block: { low: 0.75, mid: 0.75 } }] }
  assert.equal(gains('airdef', airdef, 1, 2, kinds), '저고도 75%, 중고도 50% 막음')
  assert.equal(gains('airdef', airdef, 2, 3, kinds), '중고도 75% 막음')
  const network = { levels: [{ cost: 1, relayReach: 30 }, { cost: 1, relayReach: 40, relayWorks: 1 }] }
  assert.equal(gains('network', network, 1, 2), '회선 거리 +10km, 통신 공사 +1곳')
  // 단계에 이름과 기능이 있으면 '이름: 설명'으로 적고, 그대로인 숫자는 적지 않는다.
  const armor = { levels: [{ cost: 1, name: '전차', power: 1.25 }, { cost: 1, name: '도하', power: 1.25, perks: ['ford'] }] }
  assert.equal(gains('armor', armor, 0, 1), '전차: 지상 전투력 1.25배')
  assert.equal(gains('armor', armor, 1, 2), `도하: ${PERKS.ford.text}`)
  assert.equal(holds('armor', armor, 2), '전차, 도하')
  assert.equal(gains('armor', { levels: [{ cost: 1, perks: ['ford'] }] }, 0, 1), `${PERKS.ford.name}: ${PERKS.ford.text}`)
})

test('규칙에 있는 단계마다 달라지는 점이 있고, 금지된 까닭을 알려 준다', () => {
  for (const [id, t] of Object.entries(rules.tech)) t.levels.forEach((_, n) => assert.ok(gains(id, t, n, n + 1, rules.air.kinds) && gains(id, t, n, n + 1, rules.air.kinds) !== '달라지는 점 없음', `${t.name} ${n + 1}단계`))
  assert.equal(banned('air', rules.tech, { bans: ['air'], map: ['air'] }), '이 맵에서는 쓸 수 없습니다')
  assert.equal(banned('air', rules.tech, { bans: ['air'], map: [] }), '이 시나리오에서는 쓸 수 없습니다')
  assert.match(banned('air', rules.tech, { bans: ['signals'], map: [] }), /^통신 기술을 쓸 수 없어/)
  assert.equal(banned('armor', rules.tech, { bans: ['air'], map: [] }), null)
})

test('편집기에 나오는 규칙은 모두 규칙 파일에 있다', () => {
  for (const [path, label] of RULES) assert.equal(typeof path.split('.').reduce((o, k) => o?.[k], rules), 'number', `${label}(${path})`)
})

test('숫자 칸은 숫자만 읽고 한도에 맞춘다', () => {
  const read = (typed, max = 99999) => { const { n, text } = digits(typed, max); return [n, text] }
  assert.deepEqual(read('2,000'), [2000, '2000'])
  assert.deepEqual(read(' 1 234명'), [1234, '1234'])
  assert.deepEqual(read('４２'), [42, '42'], '전각 숫자')
  assert.deepEqual(read('2,000.5'), [2000, '2000'])
  assert.deepEqual(read('007'), [7, '7'])
  assert.deepEqual(read('30', 29), [29, '29'])
  assert.deepEqual(read('9'.repeat(400)), [99999, '99999'])
  for (const typed of ['', '가나', '-']) assert.deepEqual(read(typed), [0, ''])
  assert.deepEqual(read('0'), [0, '0'], '0은 칠 수 있지만 정한 수가 아니다')
})
