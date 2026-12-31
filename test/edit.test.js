// 맵 편집, 단일 파일, 경계 가져오기를 확인한다.
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkMap, compileMap, pickScenario, sketchMap } from '../src/core/map.js'
import { Host } from '../src/host/host.js'
import { loadDoc, loadMap, loadRules } from '../tools/load.js'
import * as edit from '../web/edit.js'
import { area, checkShape, inside, middle, outlines, seams, topology } from '../web/geometry.js'
import { columns, fromGeo, guess, isGeo } from '../web/geo.js'
import { pack, unpack, write } from '../web/pack.js'
import { field, wars } from './fixture.js'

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
  const id = edit.addScenario(map), [s] = map.scenarios
  assert.equal(s.id, id)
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

test('시나리오를 더하고, 복사하고, 권장으로 올리고, 지운다', () => {
  const map = structuredClone(wars), ids = () => map.scenarios.map(s => s.id), copy = edit.copyScenario(map, 'war')
  assert.deepEqual([ids(), map.scenarios[1].name], [['war', copy, 'truce'], '전쟁 사본'])
  map.scenarios[1].factions[0].holds.home = 1
  assert.equal(map.scenarios[0].factions[0].holds.home, 9, '사본을 고쳐도 원본은 그대로다')
  const again = edit.copyScenario(map, 'war'), added = edit.addScenario(map)
  assert.deepEqual([ids(), map.scenarios[1].name], [['war', again, copy, 'truce', added], '전쟁 사본 2'])
  edit.addScenario(map)
  assert.deepEqual([new Set(ids()).size, map.scenarios.at(-1).name], [6, '새 시나리오 2'])
  edit.promoteScenario(map, 'truce')
  assert.deepEqual([ids()[0], ids()[1], ids().length, pickScenario(map).id, pickScenario(map, again).id, pickScenario(map, 'gone').id], ['truce', 'war', 6, 'truce', again, 'truce'])
  for (const id of ids()) edit.removeScenario(map, id)
  assert.deepEqual(['scenarios' in map, pickScenario(map, 'war')], [false, null])
  fine(map)
})

test('무엇을 고쳐도 모든 시나리오가 함께 맞춰진다', () => {
  const turn = change => { const map = structuredClone(wars); change(map); const { errors, broken } = checkMap(map, rules); assert.equal(broken, false, errors.join()); return map.scenarios.map(s => s.factions) }
  // 합치기: 수도, 임시 수도, 병력을 시나리오마다 따로 물려받는다.
  const [war, truce] = turn(m => { edit.mergeRegions(m, null, ['home', 'hill'], 'hill'); fine(m) })
  assert.deepEqual([war[0].capital, war[0].holds.hill, truce[1].capital, truce[1].holds.hill, truce[1].standby], ['hill', 9, 'hill', 6, undefined])
  // 두 시나리오에서 주인이 서로 다르다.
  const split = turn(m => { edit.mergeRegions(m, null, ['home', 'port', 'town'], 'port'); m.scenarios.pop(); fine(m) })
  assert.equal(split[0][0].holds.port, 9)
  const [, mixed] = turn(m => edit.mergeRegions(m, null, ['home', 'port', 'town'], 'port'))
  assert.deepEqual([mixed[0].capital, mixed[0].holds.port, mixed[1].capital, mixed[1].holds], ['port', 7, undefined, { hill: 2 }])
  const holds = list => list.flat().flatMap(f => Object.keys(f.holds))
  assert.ok(!holds(turn(m => edit.removeRegions(m, null, ['home', 'camp']))).some(id => ['home', 'camp'].includes(id)))
  assert.ok(!holds(turn(m => edit.removeSea(m, 'bay'))).includes('bay'))
  assert.ok(!holds(turn(m => edit.setBan(m, m, 'navy', true, rules))).includes('bay'))
  assert.deepEqual(turn(m => edit.setBan(m, m, 'signals', true, rules)).flat().map(f => f.tech), [undefined, undefined, undefined, undefined, undefined])
  // 다리를 없애면 끊긴 채로 시작하던 시나리오에서도 빠진다.
  const map = structuredClone(wars)
  edit.setDown(map.scenarios[1], 'home', 'town', true)
  edit.setLink(map, 'home', 'town', 'land')
  assert.deepEqual(map.scenarios.map(s => s.bridgesDown), [undefined, undefined])
  fine(map)
})

test('다리 둘을 하나로 합치면 둘 다 끊긴 시나리오에서만 끊긴다', () => {
  const map = structuredClone(wars)
  edit.setLink(map, 'port', 'town', 'river')
  edit.setBridge(map, 'port', 'town', '작은다리')
  edit.setDown(map.scenarios[1], 'port', 'town', true)
  edit.setDown(map.scenarios[1], 'home', 'town', true)
  edit.mergeRegions(map, null, ['home', 'port'], 'home')
  assert.deepEqual([map.bridges.length, map.scenarios.map(s => s.bridgesDown.length)], [1, [0, 1]])
  fine(map)
})

test('고칠 곳은 어느 시나리오의 어느 세력인지 알려 준다', () => {
  const look = (map, change) => { change(map); return edit.problems(map, sketchMap(map), rules) }
  const lose = m => { const s = m.scenarios.at(-1); edit.release(s.factions[0], s.factions[0].capital) }
  assert.deepEqual(look(structuredClone(field), lose), [{ text: '남: 수도를 정하지 않았습니다', scenario: 'war', seat: 0 }])
  assert.deepEqual(look(structuredClone(wars), lose), [{ text: '휴전, 동: 수도를 정하지 않았습니다', scenario: 'truce', seat: 0 }])
  const shallow = m => { m.scenarios.at(-1).factions[1].tech = ['air'] }
  assert.deepEqual(look(structuredClone(field), shallow), [{ text: '북: "air"보다 "signals"가 먼저 필요합니다', scenario: 'war', seat: 1 }])
  assert.deepEqual(look(structuredClone(wars), shallow), [{ text: '휴전, 서: "air"보다 "signals"가 먼저 필요합니다', scenario: 'truce', seat: 1 }])
  const same = m => { m.scenarios.at(-1).factions[1].color = m.scenarios.at(-1).factions[0].color }
  assert.deepEqual(look(structuredClone(field), same), [{ text: '시나리오: 두 세력의 색이 같습니다', scenario: 'war' }])
  assert.deepEqual(look(structuredClone(wars), same), [{ text: '휴전: 두 세력의 색이 같습니다', scenario: 'truce' }])
  // 지도의 문제에는 시나리오가 붙지 않는다.
  assert.deepEqual(look(structuredClone(wars), m => { m.regions[0].grain = 9 }).map(x => x.scenario), [undefined])
})

test('시나리오마다 시작 상황을 따로 그린다', () => {
  const sketch = sketchMap(wars), at = id => sketch.index.get(id), [war, truce] = wars.scenarios.map(s => edit.territory(sketch, s))
  assert.deepEqual([war, truce].map(v => [v.nodes[at('home')].seat, v.nodes[at('home')].color, v.nodes[at('town')].seat, v.bridges[0].up]), [[0, 'blue', undefined, false], [1, 'yellow', 0, true]])
})

test('시나리오가 여럿인 맵도 파일 하나로 오가고 검사를 받는다', () => {
  const text = write(pack({ map: wars, shape: null }))
  assert.equal(JSON.stringify(unpack(JSON.parse(text)).map), JSON.stringify(wars))
  const dir = mkdtempSync(join(tmpdir(), 'hop-')), run = map => { const file = join(dir, 'wars.json'); writeFileSync(file, write(pack({ map, shape: null }))); return spawnSync(process.execPath, [new URL('../tools/check-map.js', import.meta.url).pathname, file], { encoding: 'utf8' }) }
  try {
    const good = run(wars), bad = structuredClone(wars)
    assert.deepEqual([good.status, /시나리오 2/.test(good.stdout)], [0, true], good.stdout)
    bad.scenarios[1].factions[2].holds.home = 1
    const { status, stdout } = run(bad)
    assert.deepEqual([status, /시나리오 truce 북: "home"를 다른 세력도 가지고 있습니다/.test(stdout)], [1, true], stdout)
  } finally { rmSync(dir, { recursive: true }) }
})

test('저장한 판은 그 시나리오로 이어지고, 시나리오가 없어지면 이어지지 않는다', () => {
  const play = map => new Host({ map, rules, seats: ['human', 'easy', 'easy'], options: { scenario: 'truce' } }), saved = JSON.parse(JSON.stringify(play(wars).save()))
  const resume = change => { const map = structuredClone(wars); change?.(map); return new Host({ map, rules, saved }) }
  assert.deepEqual([saved.state.options.scenario, resume().ctx.scenario.name, resume().ctx.rules.march.reach], ['truce', '휴전', 2])
  // 순서를 바꿔도 id로 찾으므로 하던 시나리오가 그대로 이어진다.
  assert.equal(resume(m => edit.promoteScenario(m, 'truce')).ctx.scenario.name, '휴전')
  assert.throws(() => resume(m => edit.removeScenario(m, 'truce')), /없는 시나리오/)
  // 편집기는 고칠 때마다 rev를 올리므로 이어하기가 막힌다.
  assert.throws(() => resume(m => { m.rev++ }), /이어할 수 없습니다/)
})

test('시작 기술과 금지를 함께 맞춘다', () => {
  const map = structuredClone(field), [f] = map.scenarios[0].factions
  edit.setTech(f, 'network', 2, rules)
  assert.deepEqual(f.tech, { signals: 1, network: 2 })
  edit.setTech(f, 'signals', 3, rules)
  edit.setTech(f, 'air', 1, rules)
  edit.setTech(f, 'network', 0, rules)
  edit.setTech(f, 'armor', 9, rules)
  assert.deepEqual(f.tech, { signals: 3, armor: 4, air: 1 }, '먼저 필요한 기술의 단계는 낮추지 않고, 마지막 단계를 넘지 않는다')
  edit.setTech(f, 'air', 0, rules)
  assert.deepEqual(f.tech, { signals: 3, armor: 4 })
  f.ban = ['signals', 'network']
  edit.setTech(f, 'air', 1, rules)
  assert.deepEqual([f.tech, f.ban], [{ signals: 3, armor: 4, air: 1 }, ['network']], '넣은 기술은 금지에서 빠진다')
  fine(map)
  delete f.ban
  edit.setTech(f, 'armor', 0, rules)
  edit.setBan(map, f, 'signals', true, rules)
  assert.deepEqual([f.tech, f.ban], [undefined, ['signals']])
  edit.setBan(map, map, 'navy', true, rules)
  assert.equal('bay' in f.holds, false)
  fine(map)
  edit.setBan(map, map, 'navy', false, rules)
  assert.equal('ban' in map, false)
})

test('비행단을 두고 빼며, 땅과 기술이 바뀌면 함께 맞춘다', () => {
  const start = () => { const map = structuredClone(field), s = map.scenarios[0], f = s.factions[0]; edit.setTech(f, 'air', 1, rules); for (const id of ['home', 'plain', 'valley']) edit.setWing(f, id, true); return { map, s, f } }
  const { map, s, f } = start(), why = id => edit.wingError(map, f, id, rules)
  assert.deepEqual(f.wings, ['home', 'plain', 'valley'])
  fine(map)
  assert.deepEqual([edit.territory(sketchMap(map), s).nodes[sketchMap(map).index.get('home')].wings, edit.territory(sketchMap(map), s).nodes[sketchMap(map).index.get('isle')].wings], [1, 0])
  assert.equal(why('isle'), null, '공군 단계보다 많이 두는 것은 막지 않는다')
  assert.match(why('home'), /하나만/)
  assert.match(why('base'), /가진 곳/)
  edit.setTech(f, 'air', 3, rules)
  assert.equal(why('isle'), null)
  assert.match(why('bay'), /항모를 띄울 수 없는/)
  edit.give(map, s, 0, ['deep'], 1)
  assert.match(why('deep'), /해군 4단계부터/)
  edit.setTech(f, 'fleet', 4, rules)
  assert.equal(why('deep'), null)
  edit.setWing(f, 'deep', true)
  edit.setWing(f, 'home', true)
  assert.deepEqual(f.wings, ['plain', 'valley', 'deep', 'home'], '같은 곳에 두 번 두지 않는다')
  fine(map)
  // 땅을 빼앗기거나 내놓거나 지우면 비행단도 빠진다. 같은 세력에게 다시 주면 그대로다.
  edit.give(map, s, 0, ['home'], 4)
  edit.give(map, s, 1, ['plain'], 2)
  edit.release(f, 'valley')
  assert.deepEqual([f.wings, s.factions[1].wings], [['deep', 'home'], undefined])
  edit.removeSea(map, 'deep')
  assert.deepEqual(f.wings, ['home'])
  edit.setWing(f, 'home', false)
  assert.equal('wings' in f, false)
  // 공군 단계를 낮춰도 비행단은 그대로고, 공군을 금지하면 빠진다.
  const low = start()
  edit.setTech(low.f, 'air', 3, rules)
  edit.setWing(low.f, 'isle', true)
  edit.setTech(low.f, 'air', 1, rules)
  assert.deepEqual(low.f.wings, ['home', 'plain', 'valley', 'isle'])
  fine(low.map)
  edit.setBan(low.map, low.map, 'signals', true, rules)
  assert.equal('wings' in low.f, false)
  fine(low.map)
  // 지역을 합치면 비행단은 하나만 남는다.
  const one = start()
  edit.mergeRegions(one.map, null, ['home', 'plain', 'hill'], 'hill')
  assert.deepEqual(one.f.wings, ['valley', 'hill'])
  fine(one.map)
})

test('연구 한계와 시작 단계는 어긋나지 않는다', () => {
  const map = structuredClone(field), [f] = map.scenarios[0].factions
  edit.setTech(f, 'armor', 3, rules)
  edit.setLimit(f, 'armor', 2, rules)
  assert.deepEqual([f.tech.armor, f.limit], [2, { armor: 2 }])
  fine(map)
  edit.setLimit(f, 'armor', 1, rules)
  edit.setTech(f, 'armor', 2, rules)
  assert.deepEqual([f.tech.armor, f.limit], [2, { armor: 2 }])
  edit.setTech(f, 'armor', 4, rules)
  assert.equal('limit' in f, false, '마지막 단계면 한계가 없는 것과 같다')
  edit.setLimit(f, 'air', 2, rules)
  edit.setLimit(f, 'signals', 1, rules)
  edit.setBan(map, f, 'air', true, rules)
  assert.deepEqual(f.limit, { signals: 1 }, '금지한 기술의 한계는 지운다')
  edit.setLimit(f, 'signals', null, rules)
  assert.equal('limit' in f, false)
  fine(map)
})

test('연구 거점과 항공유를 정한다', () => {
  const map = structuredClone(field), hub = id => map.regions.find(r => r.id === id).hub, [f] = map.scenarios[0].factions
  edit.setHub(map, ['home', 'hill'], 'armor', true)
  edit.setHub(map, ['home'], 'air', true)
  edit.setHub(map, ['home'], 'armor', true)
  edit.setHub(map, ['plain'], 'armor', false)
  assert.deepEqual([hub('home'), hub('hill'), hub('plain')], [['air', 'armor'], ['armor'], undefined])
  fine(map)
  edit.setHub(map, ['hill'], 'armor', false)
  assert.equal('hub' in map.regions.find(r => r.id === 'hill'), false)
  // 합치면 분야도 합친다.
  edit.setHub(map, ['hill'], 'signals', true)
  edit.mergeRegions(map, null, ['home', 'hill'], 'hill')
  assert.deepEqual([...hub('hill')].sort(), ['air', 'armor', 'signals'])
  edit.setFuel(f, 0)
  assert.equal(f.fuel, 0)
  fine(map)
  edit.setFuel(f, null)
  assert.equal('fuel' in f, false)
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

test('통신소와 회선을 놓고, 지역을 합치거나 빼면 함께 정리한다', () => {
  const map = structuredClone(field), at = id => map.regions.find(r => r.id === id), f = map.scenarios[0].factions[0]
  edit.setStation(map, ['home', 'valley', 'edge'], true)
  Object.assign(at('home').peak, { height: 300 }); Object.assign(at('valley').peak, { height: 900, name: '큰산' })
  edit.setCircuit(map, 'home', 'edge', true); edit.setCircuit(map, 'valley', 'edge', true); edit.setCircuit(map, 'home', 'valley', true); edit.setCorps(f, 'valley', true)
  map.sights = { peaks: { home: ['valley', 'edge'], valley: ['edge'] }, seats: { plain: ['home', 'valley'], valley: ['edge'] } }
  assert.deepEqual([map.geo, checkMap(map, rules).errors], [{ km: 10 }, []])
  edit.mergeRegions(map, null, ['home', 'valley'], 'home')
  assert.deepEqual([at('home').peak.name, at('home').station, map.circuits, f.corps, map.sights], ['큰산', true, [['home', 'edge']], ['home'], { peaks: { home: ['edge'] }, seats: { plain: ['home'] } }])
  assert.deepEqual(checkMap(map, rules).errors, [])
  edit.setStation(map, ['edge'], false)
  assert.deepEqual([map.circuits, at('edge').station], [undefined, undefined])
  edit.setCircuit(map, 'home', 'base', true)
  edit.removeRegions(map, null, ['home'])
  assert.deepEqual([map.circuits, f.corps, map.sights], [undefined, undefined, { peaks: {}, seats: {} }])
})

test('여러 곳의 병력과 세력을 한꺼번에 바꾼다', () => {
  const start = () => { const map = structuredClone(field); return { map, s: map.scenarios[0], south: map.scenarios[0].factions[0], north: map.scenarios[0].factions[1] } }
  const mixed = ['home', 'isle', 'bay', 'camp', 'ford', 'home']
  {
    const { map, s, south, north } = start()
    assert.deepEqual(edit.tally(s, mixed), { seats: [{ k: 0, count: 3, troops: 12 }, { k: 1, count: 1, troops: 3 }], neutral: 1, troops: 15 })
    assert.deepEqual(edit.tally(s, ['ford']), { seats: [], neutral: 1, troops: 0 })
    edit.setTroops(s, mixed, 7)
    assert.deepEqual([south.holds, north.holds], [{ home: 7, plain: 3, valley: 4, bay: 7, isle: 7 }, { base: 9, camp: 7, depot: 2 }])
    fine(map)
  }
  {
    // 바다의 함대도 늘고, 비율은 반올림하고, 1보다 줄지 않는다. 같은 곳을 두 번 적어도 한 번만 바뀐다.
    const { map, s, south, north } = start()
    edit.growTroops(s, mixed, { add: 2 })
    assert.deepEqual([south.holds.home, south.holds.bay, north.holds.camp, south.holds.ford], [11, 3, 5, undefined])
    edit.growTroops(s, mixed, { rate: 1 })
    assert.deepEqual([south.holds.home, south.holds.bay, north.holds.camp], [22, 6, 10])
    edit.setTroops(s, ['bay'], 3); edit.setTroops(s, ['isle'], 1)
    edit.growTroops(s, mixed, { rate: -0.5 })
    assert.deepEqual([south.holds.home, south.holds.bay, south.holds.isle, north.holds.camp], [11, 1, 1, 5])
    edit.setTroops(s, ['home'], 100); edit.setTroops(s, ['isle', 'bay'], 1)
    edit.growTroops(s, mixed, { rate: -0.1 })
    assert.deepEqual([south.holds.home, south.holds.isle, south.holds.bay, north.holds.camp], [90, 1, 1, 4])
    edit.growTroops(s, mixed, { add: -10 })
    assert.deepEqual([south.holds.home, south.holds.isle, north.holds.camp], [80, 1, 1])
    fine(map)
  }
  {
    // 수도와 군단이 넘어가면 잃은 쪽에서 지우고, 병력은 그대로 둔다.
    const { map, s, south, north } = start()
    edit.setCorps(north, 'camp', true)
    edit.assign(map, s, 0, ['base', 'camp', 'ford', 'home'], 5)
    assert.deepEqual([south.holds.base, south.holds.camp, south.holds.ford, south.holds.home, south.capital], [9, 3, 5, 9, 'home'])
    assert.deepEqual([north.holds, north.capital, north.corps], [{ depot: 2 }, undefined, undefined])
    edit.assign(map, s, 1, ['fort'], 6)
    assert.deepEqual([north.holds.fort, north.capital], [6, 'fort'])
    fine(map)
    edit.assign(map, s, null, ['valley', 'camp', 'fort', 'hill'], 5)
    assert.deepEqual([south.standby, south.holds.valley, south.holds.camp, north.holds, north.capital], [undefined, undefined, undefined, { depot: 2 }, undefined])
  }
  {
    const { map } = start(), at = id => map.regions.find(r => r.id === id).garrison
    edit.setGarrison(map, ['ford', 'far'], 10)
    edit.growGarrison(map, ['ford', 'edge'], { rate: 0.5 }, 2)
    assert.deepEqual([at('ford'), at('far'), at('edge')], [15, 10, 3])
    edit.growGarrison(map, ['ford', 'edge', 'hill'], { add: -5 }, 2)
    assert.deepEqual([at('ford'), at('edge'), at('hill')], [10, 0, 0])
    edit.growGarrison(map, ['ford', 'edge'], { rate: 1 }, 2)
    assert.deepEqual([at('ford'), at('edge')], [20, 0])
    fine(map)
    edit.setGarrison(map, ['ford', 'far', 'edge', 'hill'], null)
    assert.deepEqual(map, field)
  }
})
