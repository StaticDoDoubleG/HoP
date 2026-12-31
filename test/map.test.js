import test from 'node:test'
import assert from 'node:assert/strict'
import { createContext, createGame } from '../src/core/game.js'
import { PERKS, checkMap, compileMap, distanceKm, hasCarrier, hasRelay, mergeRules, modernize, perksOf, relayOf, sees, siteGap, startTech } from '../src/core/map.js'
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
  const s = m => m.scenarios[0], [home, base] = [m => s(m).factions[0], m => s(m).factions[1]], fly = (m, wings) => Object.assign(home(m), { tech: { signals: 1, air: 1 }, wings }), cases = [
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
    [m => { base(m).tech = ['signals', 'air', 'carrier'] }, /"fleet": 시작 단계\(4\)가 연구 한계\(3\)보다/],
    [m => { base(m).tech = { air: 1 } }, /"signals"가 먼저/],
    [m => { base(m).tech = { signals: 1, air: 1, carrier: 1 } }, /"fleet": 시작 단계\(4\)가 연구 한계\(3\)보다/],
    [m => { base(m).tech = { magic: 1 } }, /war 북: 모르는 기술 "magic"/],
    ...[-1, 5, 1.5, '2', null].map(level => [m => { base(m).tech = { armor: level } }, /war 북: "armor"의 단계는 1~4/]),
    [m => { base(m).tech = 'armor' }, /war 북: tech는/],
    [m => { base(m).tech = [['armor', 2]] }, /war 북: tech는/],
    [m => { base(m).tech = { armor: 2 }; m.rules = { tech: { armor: { levels: [{ cost: 5 }] } } } }, /"armor"의 단계는 1~1/],
    [m => { m.rules = { tech: { armor: { levels: [] } } } }, /맵 rules\.tech\.armor\.levels: 단계를 1~5개/],
    [m => { m.rules = { tech: { armor: { levels: Array(6).fill({ cost: 1 }) } } } }, /levels: 단계를 1~5개/],
    [m => { m.rules = { tech: { armor: { levels: [{ cost: 5 }, 14] } } } }, /armor\.levels의 2단계: \{ \}로/],
    [m => { m.rules = { tech: { armor: { levels: [{ power: 2 }] } } } }, /armor\.levels의 1단계: cost가 필요합니다/],
    [m => { m.rules = { tech: { armor: { levels: [{ cost: 5 }, { cost: 5, pwoer: 2 }] } } } }, /armor\.levels의 2단계: 모르는 효과 "pwoer"/],
    [m => { m.rules = { tech: { armor: { levels: [{ cost: 5, power: 0 }] } } } }, /1단계 power: 0보다 큰 수/],
    [m => { m.rules = { tech: { air: { levels: [{ cost: 5, wings: 1.5 }] } } } }, /1단계 wings: 0 이상의 정수/],
    [m => { m.rules = { tech: { network: { levels: [{ cost: 5, relayWorks: 1.5 }] } } } }, /1단계 relayWorks: 0 이상의 정수/],
    [m => { m.rules = { combat: { armor: 1.4 } } }, /combat\.armor: 바꿀 수 없는 규칙입니다\. tech\.armor\.levels에/],
    [m => { m.rules = { tech: { air: { cost: 9 } } } }, /tech\.air\.cost: 바꿀 수 없는 규칙입니다\. tech\.air\.levels에/],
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
    [m => { m.rules = { victory: { maxRounds: 0 } } }, /victory\.maxRounds: 1 이상의 정수/],
    [m => { m.rules = { air: { strike: 0 } } }, /air\.strike: 0보다 크게/],
    [m => { m.rules = { tech: { signals: { levels: [{ cost: 5, reach: 0.5 }] } } } }, /1단계 reach: 0 이상의 정수/],
    [m => { fly(m, 'home') }, /war 남: wings는/],
    [m => { fly(m, ['mars']) }, /wings에 없는 지역 "mars"/],
    [m => { fly(m, ['base']) }, /비행단을 둔 "base"를 가지고 있지 않습니다/],
    [m => { fly(m, ['home', 'home']) }, /"home"에 비행단을 두 번/],
    [m => { fly(m, ['bay']) }, /항모를 띄울 수 없는 바다 "bay"/],
    [m => { home(m).holds.deep = 1; fly(m, ['deep']) }, /항모를 띄울 수 없는 바다 "deep"/],
    [m => { home(m).wings = ['home'] }, /"air" 기술이 필요/],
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

test('시작 기술은 이름만 적은 목록과 단계를 적은 것을 모두 받는다', () => {
  assert.deepEqual([startTech({}), startTech({ tech: ['signals', 'armor'] }), startTech({ tech: { armor: 3, air: 0 } })], [{}, { signals: 1, armor: 1 }, { armor: 3 }])
  const f = { tech: { armor: 1 } }
  startTech(f).armor = 2
  assert.equal(f.tech.armor, 1, '맵은 그대로다')
  const { errors } = broken(m => { Object.assign(m.scenarios[0].factions[1], { tech: { signals: 1, air: 2, armor: 3 } }) })
  assert.deepEqual(errors, [])
  // 단계를 바꾼 맵에서는 그 단계까지 적을 수 있다.
  assert.deepEqual(broken(m => { m.rules = { tech: { armor: { levels: Array(5).fill({ cost: 5, power: 1.5, note: '설명' }) } } }; m.scenarios[0].factions[1].tech = { armor: 5 } }).errors, [])
})

test('단계가 없던 때의 맵이 그대로 열린다', () => {
  const old = { ...structuredClone(mini), ban: ['carrier'], rules: { march: { reach: 4 }, air: { range: 4, industryPerWing: 120, maxWings: 3 } }, scenarios: [{ id: 'war', name: '전쟁', factions: [
    { name: '갑', capital: 'a', tech: ['signals', 'air', 'armor'], ban: ['network'], holds: { a: 5 } }, { name: '을', capital: 'b', points: 3, holds: { b: 5 } }
  ] }] }
  const before = JSON.stringify(old)
  assert.deepEqual(checkMap(old, rules), { errors: [], warnings: [], broken: false })
  assert.deepEqual(compileMap(old, rules).scenarios[0].factions.map(startTech), [{ signals: 1, air: 1, armor: 1 }, {}])
  assert.equal(JSON.stringify(old), before)
  // 단계를 적은 맵과 똑같이 시작한다.
  const now = structuredClone(old), begin = map => { const ctx = createContext({ map, rules, options: { scenario: true } }); return createGame(ctx) }
  now.scenarios[0].factions[0].tech = { signals: 1, air: 1, armor: 1 }
  assert.deepEqual(begin(old), begin(now))
  assert.deepEqual(begin(old).seats[0].tech, { signals: 1, air: 1, armor: 1 })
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

test('기술이 쓰지 않는 효과를 적으면 어디인지 주의를 준다', () => {
  const unused = change => { const { errors, warnings } = broken(change); assert.deepEqual(errors, []); return warnings.filter(w => w.includes('쓰이지')) }
  const signals = { tech: { signals: { levels: [{ cost: 5, note: '설명' }, { cost: 5, reach: 1, wings: 2 }] } } }
  assert.deepEqual(unused(m => { m.rules = signals }), ['맵 rules: 통신 2단계의 "wings" 효과는 쓰이지 않습니다'])
  assert.deepEqual(unused(m => { m.scenarios[0].rules = signals }), ['시나리오 war rules: 통신 2단계의 "wings" 효과는 쓰이지 않습니다'])
  // 공군과 방공망의 단계에는 다른 기술의 효과를 적어도 쓰이지 않는다. 나머지 기술끼리는 옮겨 적을 수 있다.
  assert.deepEqual(unused(m => { m.rules = { tech: { airdef: { levels: [{ cost: 5, block: { low: 0.5 }, perks: ['ford'], power: 2 }] }, engineer: { levels: [{ cost: 5, power: 1.1, reach: 1 }] } } } }), ['맵 rules: 방공망 1단계의 "power" 효과는 쓰이지 않습니다'])
  // 기본 규칙의 단계를 그대로 적으면 주의가 없다.
  assert.deepEqual(unused(m => { m.rules = { tech: Object.fromEntries(Object.entries(rules.tech).map(([id, { levels }]) => [id, { levels }])) } }), [])
})

test('비행단을 처음부터 기지에 둔다', () => {
  const put = (tech, wings) => broken(m => { const [f] = m.scenarios[0].factions; f.holds.deep = 1; Object.assign(f, { tech, wings }) })
  for (const [tech, wings] of [[{ signals: 1 }, []], [['signals', 'air'], ['home', 'plain', 'valley']], [{ signals: 1, air: 3 }, ['home', 'plain', 'valley', 'isle']], [{ signals: 1, air: 1, carrier: 1 }, ['home', 'deep']]]) assert.deepEqual(put(tech, wings).errors, [])
  // 산업이나 상한보다 많으면 오류가 아니라 주의다.
  const over = air => broken(m => { Object.assign(m.scenarios[0].factions[0], { tech: ['signals', 'air'], wings: ['home', 'plain', 'valley'] }); m.rules = { air } }), notes = air => over(air).warnings.filter(w => w.includes('비행단'))
  assert.deepEqual([over({ industryPerWing: 2 }).errors, notes({ industryPerWing: 2 })], [[], []])
  assert.deepEqual([over({ industryPerWing: 3 }).errors, notes({ industryPerWing: 3 })], [[], ['시나리오 war 남: 비행단이 3개인데 산업으로는 2개까지입니다. 게임에서 새로 짓지 못합니다']])
  assert.match(notes({ industryPerWing: 1, maxWings: 2 }).join(), /air\.maxWings는 2입니다/)
  assert.match(put({ signals: 1, air: 1 }, ['home', 'plain', 'valley', 'isle']).warnings.join(), /비행단이 4개인데 공군 1단계에서는 3개까지입니다/)
})

test('없앤 규칙이 남은 예전 맵은 그 값만 버리고 연다', () => {
  const old = { ops: { max: 5 }, combat: { airPerWing: 0.3, defense: 1.3 }, air: { intercept: 0.5, strike: 5 }, tech: { signals: { levels: [{ cost: 6 }, { cost: 10, ops: 1 }] }, air: { levels: [{ cost: 14, wings: 3, support: 2, strike: 1.5, range: 1 }] } } }
  for (const put of [m => { m.rules = old }, m => { m.scenarios[0].rules = old }]) {
    const { errors, warnings } = broken(put)
    assert.deepEqual([errors, warnings.filter(w => w.includes('rules'))], [[], []])
  }
  const merged = mergeRules(rules, old)
  assert.deepEqual([merged.ops, merged.combat, merged.tech.signals.levels, merged.tech.air.levels], [undefined, { ...rules.combat, defense: 1.3 }, rules.tech.signals.levels.slice(0, 2).map(({ perks, name }, k) => ({ perks, name, cost: [6, 10][k] })), [{ cost: 14, wings: 3 }]])
  assert.deepEqual(merged.air, { ...rules.air, strike: 5 })
  assert.equal(old.tech.air.levels[0].support, 2, '맵은 그대로다')
  assert.throws(() => mergeRules(rules, { opz: 1 }), /opz: 바꿀 수 없는/)
})

test('비행 편대, 방공망, 연구 거점, 항공유를 받고 틀린 곳을 알려 준다', () => {
  const look = change => { const map = structuredClone(field); change(map); return checkMap(map, rules) }, [f, r] = [m => m.scenarios[0].factions[0], m => m.regions[0]]
  assert.deepEqual(look(() => {}).errors, [])
  const good = look(m => {
    r(m).hub = ['air', 'airdef']
    Object.assign(f(m), { fuel: 0, limit: { airdef: 2, armor: 1 }, tech: { signals: 1, air: 2, airdef: 2 }, wings: ['home'] })
    m.scenarios[0].factions[1].ban = ['airdef']
    m.rules = { research: { hub: 0.1 }, air: { intercept: 0.5, kill: 5, killStep: 2, kinds: { low: { strike: 2, range: 1 } } }, tech: { airdef: { levels: [{ cost: 5, block: { low: 1, stealth: 0 } }, { cost: 5, block: {} }] } } }
  })
  assert.deepEqual([good.errors, good.warnings.filter(w => !w.includes('등급'))], [[], []])
  assert.deepEqual(mergeRules(rules, { air: { intercept: 0.5, kinds: { low: { range: 1 } } } }).air, { ...rules.air, kinds: { ...rules.air.kinds, low: { ...rules.air.kinds.low, range: 1 } } })
  const levels = (id, level) => m => { m.rules = { tech: { [id]: { levels: [{ cost: 5, ...level }] } } } }, air = change => m => { m.rules = { air: change } }
  for (const [change, pattern] of [
    [m => { r(m).hub = 'air' }, /home: hub는/], [m => { r(m).hub = ['magic'] }, /home: hub에 모르는 기술 "magic"/], [m => { r(m).hub = ['air', 'air'] }, /home: hub에 같은 기술/],
    [m => { f(m).limit = ['air'] }, /남: limit은/], [m => { f(m).limit = { magic: 1 } }, /limit에 모르는 기술 "magic"/], [m => { f(m).limit = { airdef: 0 } }, /limit의 "airdef"는 1~4/], [m => { f(m).limit = { airdef: 5 } }, /limit의 "airdef"는 1~4/],
    [m => { Object.assign(f(m), { tech: { airdef: 2 }, limit: { airdef: 1 } }) }, /"airdef": 시작 단계\(2\)가 연구 한계\(1\)보다/],
    [m => { f(m).fuel = -1 }, /남: fuel은 0 이상/], [m => { f(m).fuel = 1.5 }, /남: fuel은 0 이상/],
    [m => { m.rules = { research: { hub: 1.2 } } }, /research\.hub: 0~1/], [m => { m.rules = { research: { hubMax: 2 } } }, /research\.hubMax: 0~1/],
    [air({ size: 0 }), /air\.size: 1 이상의 정수/], [air({ refill: 0.5 }), /air\.refill: 0 이상의 정수/],
    [air({ kinds: { jet: { strike: 1 } } }), /air\.kinds\.jet: 바꿀 수 없는/], [air({ kinds: { low: { strike: 0 } } }), /air\.kinds\.low\.strike: 0보다 큰/], [air({ kinds: { low: { range: 0.5 } } }), /air\.kinds\.low\.range: 0 이상의 정수/],
    [air({ kinds: { low: { hidden: 2 } } }), /air\.kinds\.low\.hidden: 0이나 1/], [air({ kinds: { low: { name: '' } } }), /air\.kinds\.low\.name/],
    [levels('air', { kinds: ['jet'] }), /air\.levels의 1단계 kinds: 모르는 편대 종류 "jet"/], [levels('air', { kinds: 'low' }), /1단계 kinds: 편대 종류의 목록/], [levels('air', { kinds: ['low', 'low'] }), /같은 종류를 두 번/], [levels('air', { flights: 0 }), /1단계 flights: 1 이상/], [air({ survive: 1.5 }), /air\.survive: 0~1/], [levels('air', { score: 0 }), /1단계 score: 0보다 큰/],
    [levels('airdef', { block: { jet: 0.5 } }), /airdef\.levels의 1단계 block: 모르는 편대 종류 "jet"/], [levels('airdef', { block: { low: 1.5 } }), /1단계 block\.low: 0~1/], [levels('airdef', { block: 0.5 }), /1단계 block: \{/]
  ]) assert.match(look(change).errors.join('\n'), pattern)
})

test('단계의 기능과 이름을 받고, 틀린 곳을 알려 준다', () => {
  assert.equal(Object.keys(PERKS).length, 22)
  for (const { name, text } of Object.values(PERKS)) assert.ok(name && /니다$/.test(text) && `${name}: ${text}`.length <= 26, name)
  const look = change => { const map = structuredClone(field); map.rules = change; return checkMap(map, rules) }, levels = level => ({ tech: { armor: { levels: [{ cost: 5, ...level }] } } })
  assert.deepEqual(look(levels({ name: '전차', perks: ['carrier', 'mech'], reach: 1 })).errors, [])
  for (const [change, pattern] of [
    [levels({ perks: ['fly'] }), /armor\.levels의 1단계 perks: 모르는 기능 "fly"/], [levels({ perks: 'mech' }), /1단계 perks: 기능의 목록/], [levels({ perks: ['mech', 'mech'] }), /같은 기능을 두 번/], [levels({ name: '' }), /1단계 name/],
    [{ fire: { shell: 1.5 } }, /fire\.shell: 0보다 크고 1 이하/], [{ fire: { missile: 0 } }, /fire\.missile: 0보다 크게/], [{ fire: { missileRange: 0.5 } }, /fire\.missileRange: 1 이상의 정수/], [{ combat: { entrench: 0 } }, /combat\.entrench: 0보다 크게/], [{ air: { reserve: 1.5 } }, /air\.reserve: 0 이상의 정수/]
  ]) assert.match(look(change).errors.join('\n'), pattern)
  // 1단계부터 쌓이고, 어느 기술에 적어도 같다.
  assert.deepEqual([...perksOf({ fleet: 2 }, rules)], ['landing', 'broadside'])
  assert.deepEqual([hasCarrier({ fleet: 3 }, rules), hasCarrier({ fleet: 4 }, rules), hasCarrier({ armor: 1 }, mergeRules(rules, levels({ perks: ['carrier'] })))], [false, true, true])
  // 기능을 적지 않은 예전 단계는 같은 단계의 기능을 물려받고, 빈 목록을 적으면 없앤다.
  const [first, second] = mergeRules(rules, { tech: { signals: { levels: [{ cost: 3 }, { cost: 4, perks: [] }] } } }).tech.signals.levels
  assert.deepEqual([first, second], [{ perks: ['highland'], name: rules.tech.signals.levels[0].name, cost: 3 }, { cost: 4, perks: [] }])
})

test('항모전단 기술이 있던 맵은 해군으로 바꿔 읽는다', () => {
  const old = structuredClone(field), [a, b] = old.scenarios[0].factions
  Object.assign(a, { tech: ['signals', 'air', 'carrier'], wings: ['deep'], limit: { carrier: 2, air: 1 } })
  a.holds.deep = 1
  Object.assign(b, { tech: { armor: 1 }, ban: ['carrier', 'network'] })
  old.regions[0].hub = ['carrier', 'air']
  old.rules = { march: { reach: 4 }, tech: { carrier: { levels: [{ cost: 3, sea: 2 }] } } }
  old.scenarios[0].rules = { tech: { carrier: { name: '옛 항모' } } }
  const before = JSON.stringify(old), now = modernize(old, rules), [x, y] = now.scenarios[0].factions
  assert.equal(JSON.stringify(old), before, '받은 맵은 그대로다')
  assert.deepEqual([x.tech, x.limit, x.wings], [{ signals: 1, air: 1, fleet: 4 }, { air: 1 }, ['deep']])
  assert.deepEqual([y.tech, y.ban, y.limit], [{ armor: 1 }, ['network'], { fleet: 3 }])
  assert.deepEqual([now.regions[0].hub, now.rules, 'rules' in now.scenarios[0]], [['fleet', 'air'], { march: { reach: 4 } }, false])
  for (const map of [old, now]) assert.deepEqual(checkMap(map, rules).errors, [])
  assert.equal(modernize(now, rules), now, '바꿀 것이 없으면 그대로 돌려준다')
  assert.equal(compileMap(old, rules).scenarios[0].factions[0].tech.fleet, 4)
  assert.equal(mergeRules(rules, old.rules).march.reach, 4)
  // 맵 전체에서 막았으면 자유 대전에서도 항모까지 가지 못한다.
  const shut = modernize({ ...structuredClone(mini), ban: ['carrier'] }, rules)
  assert.deepEqual(['ban' in shut, mergeRules(rules, shut.rules).tech.fleet.levels.length, checkMap(shut, rules).errors], [false, 3, []])
  for (const wrong of [null, 3, {}, { regions: [null], scenarios: [null, { factions: [null] }], ban: 'carrier', rules: { tech: 3 } }]) modernize(wrong, rules)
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

test('통신소와 회선, 보이는 곳을 읽는다', () => {
  const map = structuredClone(field), at = (id, more) => Object.assign(map.regions.find(r => r.id === id), more)
  at('home', { peak: { name: '앞산', height: 800, at: [3, 4] }, station: true })
  at('valley', { peak: { at: [6, 8] }, station: true })
  Object.assign(map, { geo: { km: 5 }, circuits: [['home', 'valley'], ['valley', 'base']] })
  map.scenarios[0].factions[0].corps = ['plain']
  assert.deepEqual(checkMap(map, rules).errors, [])
  const open = compileMap(map, rules), [home, valley, plain] = ['home', 'valley', 'plain'].map(id => open.index.get(id))
  assert.deepEqual([hasRelay(open), hasRelay(compileMap(field, rules)), open.circuits[0]], [true, false, [home, valley]])
  const low = i => open.nodes.length + i, base = open.index.get('base')
  assert.deepEqual(open.circuits[1], [valley, low(base)])
  assert.deepEqual([siteGap(open, home, valley), siteGap(open, low(home), valley)], [25, 50])
  assert.ok(sees(open, low(home), low(plain)))
  map.sights = { peaks: { home: ['valley'] }, seats: { plain: ['home'] } }
  const shut = compileMap(map, rules)
  assert.deepEqual([[valley, home], [home, low(plain)], [low(plain), home], [low(plain), valley], [low(plain), low(home)]].map(x => sees(shut, ...x)), [true, true, true, false, false])
  const table = relayOf(shut, { ...rules, tech: {}, relay: { serve: 45, reach: 20 } })
  assert.equal(relayOf(compileMap(field, rules), rules), null)
  assert.deepEqual([table.sights[home], relayOf(shut, { ...rules, relay: { serve: 45, reach: 80 } }).sights[home].map(x => x.to)], [[], [valley, low(plain)]])
  assert.ok(table.around[home].some(x => x.to === plain && x.km === 25) && table.around[valley].every(x => x.to === valley))
  assert.ok(Math.abs(distanceKm({ geo: { west: 124, north: 43.2, scale: 10, wide: 0.788 } }, [0, 0], [0, 10]) - 111.19) < 0.01)

  const wrong = [
    [m => { delete m.geo }, /geo를/], [m => { m.geo = { west: 1 } }, /geo는/], [m => { delete m.regions.find(r => r.id === 'valley').peak }, /산\(peak\)을/], [m => { m.regions[1].peak = { name: 'x' } }, /hill: peak/],
    [m => { m.circuits.push(['valley', 'home']) }, /회선 valley-home: 중복/], [m => { m.circuits.push(['home', 'bay']) }, /서로 다른 두 지역/], [m => { m.sights.seats.plain.push('town') }, /"town"에 산/],
    [m => { m.scenarios[0].factions[0].corps = ['base'] }, /군단을 둔 "base"/], [m => { m.scenarios[0].factions[0].corps = ['plain', 'plain'] }, /두 번/]
  ]
  for (const [change, why] of wrong) { const m = structuredClone(map); change(m); assert.match(checkMap(m, rules).errors.join('\n'), why) }
  map.circuits.push(['home', 'fort'])
  assert.match(checkMap(map, rules).warnings.join(), /"fort"에 통신소가 없어/)
})

test('수도와 끊긴 땅을 통제하던 예전 규칙은 통신소 규칙으로 읽는다', () => {
  const map = { ...structuredClone(field), rules: { command: { afterFall: 2 }, tech: { network: { levels: [{ cost: 7, name: '예비 지휘', afterFall: 3 }, { cost: 9, name: '독립 지휘', afterFall: 3, free: 1 }] } } } }
  assert.deepEqual(checkMap(map, rules).errors, [])
  const merged = mergeRules(rules, map.rules), [one, two] = merged.tech.network.levels
  assert.equal(merged.command, undefined)
  assert.deepEqual([one.cost, one.name, one.perks, two.cost, two.name, two.relayReach, two.free], [7, '통신소 건설', ['relay'], 9, '장거리 중계', 30, undefined])
})

test('시작할 때 함께 차지하는 땅의 거리를 받는다', () => {
  const { land, ...start } = rules.start, old = { ...rules, start }
  for (const base of [old, { ...old, start: { ...start, land: 45 } }]) {
    const check = value => checkMap({ ...structuredClone(field), rules: { start: { land: value } } }, base).errors
    for (const fine of [0, 45, 12.5]) assert.deepEqual(check(fine), [])
    for (const wrong of [-1, '45', null]) assert.match(check(wrong).join(), /start\.land/)
    assert.deepEqual(checkMap(field, base).errors, [])
    assert.ok(compileMap(mini, base))
    assert.equal(mergeRules(base, { start: { land: 30 } }).start.land, 30)
  }
  const war = structuredClone(field)
  war.scenarios[0].rules = { ...war.scenarios[0].rules, start: { land: 20 } }
  assert.deepEqual(checkMap(war, old).errors, [])
})
