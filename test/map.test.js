import test from 'node:test'
import assert from 'node:assert/strict'
import { checkMap, compileMap, mergeRules } from '../src/core/map.js'
import { gridMap, loadMap, loadRules } from '../tools/load.js'
import { checkShape, clearance, outlines, seams, topology } from '../web/geometry.js'
import { field, wars } from './fixture.js'

const rules = loadRules()
const broken = change => { const map = structuredClone(field); change(map); return checkMap(map, rules) }
const mini = { format: 'hop-map/2', id: 'mini', rev: 1, name: '최소', regions: [['a', 0], ['b', 1]].map(([id, x]) => ({ id, name: id, at: [x, 0], grain: 2, industry: 2 })), links: [['a', 'b']] }

test('한반도와 격자 맵은 규약에 맞는다', () => {
  assert.deepEqual(checkMap(loadMap(), rules), { errors: [], warnings: [], broken: false })
  assert.deepEqual(checkMap(gridMap(10, 8), rules).errors, [])
})

test('바다·다리·지방·시나리오가 없는 최소 맵도 된다', () => {
  assert.deepEqual(checkMap(mini, rules).errors, [])
  assert.equal(compileMap(mini, rules).land.length, 2)
})

test('지역에 적은 등급이 지방의 등급보다 먼저다', () => {
  const map = structuredClone(field)
  Object.assign(map.regions.find(r => r.id === 'plain'), { industry: 5 })
  const { nodes, index } = compileMap(map, rules), at = id => nodes[index.get(id)]
  assert.deepEqual([at('plain').grain, at('plain').industry, at('valley').industry], [4, 5, 1])
})

test('규약을 어긴 맵은 이유와 함께 거절한다', () => {
  const s = m => m.scenarios[0], [home, base] = [m => s(m).factions[0], m => s(m).factions[1]], cases = [
    [m => { m.format = 'x' }, /format/],
    [m => { m.regions[0].zone = 'none' }, /zone "none"/],
    [m => { m.regions[1].id = m.regions[0].id }, /중복/],
    [m => { m.regions[0].grain = 6 }, /home: grain/],
    [m => { m.zones[1].industry = '3' }, /city: industry/],
    [m => { delete m.regions[0].zone }, /home: grain/],
    [m => { m.links.push(['hill', 'home']) }, /중복/],
    [m => { m.links.push(['home', 'mars']) }, /잘못된 지역/],
    [m => { m.links[0][2] = 'tunnel' }, /종류 "tunnel"/],
    [m => { m.links.push(['bay', 'edge', 'river']) }, /바다 연결/],
    [m => { m.links = m.links.filter(l => !l.includes('isle')) }, /이어지지 않은 곳: isle/],
    [m => { m.seas[0].allow = ['battleship'] }, /allow/],
    [m => { m.bridges.push({ name: '없는 다리', between: ['home', 'plain'] }) }, /강\(river\)/],
    [m => { m.ban = ['magic'] }, /"magic"/],
    [m => { m.rules = { march: { speed: 1 } } }, /march\.speed/],
    [m => { base(m).holds.home = 3 }, /다른 세력도/],
    [m => { home(m).capital = 'camp' }, /수도는 가진/],
    [m => { base(m).tech = ['air'] }, /"signals"가 먼저/],
    [m => { base(m).tech = ['signals', 'air', 'carrier'] }, /금지된 기술 "carrier"/],
    [m => { home(m).color = 'pink' }, /색은 blue/],
    [m => { home(m).color = 'red' }, /색이 같습니다/],
    [m => { delete home(m).color }, /모든 세력에/],
    [m => { s(m).bridgesDown = [['home', 'plain']] }, /없는 다리/],
    [m => { m.regions[2] = null }, /regions의 3번째/],
    [m => { m.bridges = [null] }, /bridges의 1번째/],
    [m => { m.scenarios[0] = null }, /scenarios의 1번째/],
    [m => { s(m).factions[1] = null }, /factions는/],
    [m => { m.links[3] = 'home-town' }, /links의 4번째/],
    [m => { m.bridges[0].between = ['home'] }, /큰다리: between/],
    [m => { delete m.name }, /맵: name/],
    [m => { m.zones[0].name = '' }, /farm: name/],
    [m => { delete m.regions[0].name }, /home: name/],
    [m => { m.seas[0].name = 3 }, /bay: name/],
    [m => { delete m.bridges[0].name }, /bridges의 1번째: name/],
    [m => { delete home(m).name }, /1번째 세력: name/],
    [m => { s(m).factions = Array(7).fill(home(m)) }, /2~6개/],
    [m => { m.seas[0].allow = [] }, /들어갈 수 없는 바다 "bay"/],
    [m => { m.rules = { march: { reach: 1.5 } } }, /march\.reach: 1 이상의 정수/],
    [m => { m.rules = { ops: { max: 0 } } }, /ops\.max: 1 이상의 정수/],
    [m => { m.rules = { victory: { share: 1.2 } } }, /victory\.share: 0보다 크고 1 이하/],
    [m => { m.rules = { recruit: { zoneTiers: [0.6, 0.1] } } }, /zoneTiers/],
    [m => { m.rules = null }, /맵 rules: 값의 종류/],
    [m => { m.rules = { tech: { armor: { needs: ['magic'] } } } }, /tech\.armor\.needs: 모르는 기술 "magic"/],
    [m => { s(m).rules = { bridge: { rebuildTurns: 0 } } }, /시나리오 war rules\.bridge\.rebuildTurns/]
  ]
  for (const [change, pattern] of cases) assert.match(broken(change).errors.join('\n'), pattern)
  assert.throws(() => compileMap({ format: 'x' }, rules))
  // 틀린 시나리오가 두 번째에 있어도 똑같이 걸린다.
  for (const [change, pattern] of cases) if (!/1번째\//.test(pattern)) {
    const { errors } = broken(m => { change(m); m.scenarios.unshift(wars.scenarios[1]) })
    assert.match(errors.join('\n'), pattern)
  }
})

test('시나리오끼리 id가 겹치면 거절하고, 이름이 겹치면 주의를 준다', () => {
  assert.deepEqual(checkMap(wars, rules).errors, [])
  const twin = key => { const map = structuredClone(wars); map.scenarios[1][key] = map.scenarios[0][key]; return checkMap(map, rules) }
  assert.deepEqual([twin('id').errors, twin('id').broken], [['시나리오 id가 중복됩니다'], true])
  assert.deepEqual([twin('name').errors, twin('name').warnings.filter(w => w.includes('시나리오'))], [[], ['시나리오 이름이 겹쳐 고를 때 구별할 수 없습니다']])
})

test('무엇을 잘못 적어도 검사는 멈추지 않고 이유를 알려 준다', () => {
  const paths = []
  const walk = (x, at) => { if (at.length) paths.push(at); if (x && typeof x === 'object') for (const key of Object.keys(x)) walk(x[key], [...at, key]) }
  walk(wars, [])
  for (const at of paths) for (const wrong of [null, [], {}, 'x', 1.5]) {
    const map = structuredClone(wars)
    at.slice(0, -1).reduce((o, key) => o[key], map)[at.at(-1)] = wrong
    for (const e of checkMap(map, rules).errors) assert.match(e, /[가-힣]/, `${at.join('.')} = ${JSON.stringify(wrong)}`)
  }
})

test('모르는 항목은 오타일 수 있으니 주의를 준다', () => {
  const { errors, warnings } = broken(m => { Object.assign(m.regions[0], { grian: 3, note: '설명' }); m.scenarios[0].factions[0].captial = 'home' })
  assert.deepEqual(errors, [])
  assert.deepEqual(warnings.filter(w => w.includes('모르는 항목')), ['home: 모르는 항목 "grian"', '시나리오 war 남: 모르는 항목 "captial"'])
})

test('맵은 규칙의 일부만 바꿀 수 있다', () => {
  const merged = mergeRules(rules, { march: { reach: 2 } })
  assert.equal(merged.march.reach, 2)
  assert.equal(merged.march.garrison, rules.march.garrison)
  assert.equal(loadRules().march.reach, rules.march.reach, '기본 규칙은 그대로다')
  for (const bad of [{ march: 2 }, { march: { reach: '2' } }, { march: { reach: -1 } }, { id: 'x' }]) assert.throws(() => mergeRules(rules, bad))
})

test('등급 평균이 치우치면 주의를 준다', () => {
  assert.match(broken(m => m.regions.forEach(r => { r.grain = 5 })).warnings.join(), /곡창 등급 평균이 5\.0/)
})

test('경계 파일은 규약을 지켜야 쓴다', () => {
  const square = [[[0, 0], [1, 0], [1, 1]]], file = { format: 'hop-shape/1', map: 'field', source: '직접 그림', shapes: { home: square } }
  assert.deepEqual(checkShape(file, field), [])
  for (const [change, pattern] of [
    [{ format: 'x' }, /format/], [{ map: 'x' }, /"x"의 경계/], [{ source: '' }, /출처/], [{ shapes: undefined }, /shapes에/], [{ shapes: [square] }, /shapes에/],
    [{ shapes: { mars: square } }, /"mars"/], [{ shapes: { bay: square } }, /"bay"/], [{ shapes: { home: [[[0, 0], [1, 0]]] } }, /home: .*3개/], [{ backdrop: square[0] }, /backdrop/]
  ]) assert.match(checkShape({ ...file, ...change }, field).join('\n'), pattern)
})

test('경계 파일이 없으면 칸으로 그리고, 이웃한 칸은 같은 선을 나눠 쓴다', () => {
  for (const source of [mini, gridMap(9, 7), { ...gridMap(6, 5), regions: gridMap(6, 5).regions.map((r, i) => ({ ...r, at: [r.at[0] * 173.3 + i % 4 * 31.7, r.at[1] * 191.9 + i % 3 * 27.1] })) }]) {
    const map = compileMap(source, rules), rings = outlines(map, null), shared = seams(topology(rings))
    for (const i of map.land) assert.ok(clearance(map.nodes[i].at, rings[i]) > 0)
    const straight = map.near.flatMap((links, a) => [...links.keys()].filter(b => a < b && (b - a === 1 || map.nodes[a].id.split(',')[0] === map.nodes[b].id.split(',')[0])).map(b => `${a},${b}`))
    assert.deepEqual(straight.filter(pair => !shared.has(pair)), [])
  }
})
