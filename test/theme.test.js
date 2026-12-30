// 배색 검사. 글자와 바탕의 명도 대비, 세력 색끼리의 차이를 본다.
import test from 'node:test'
import assert from 'node:assert/strict'
import { COLORS } from '../src/core/map.js'
import { colorName, mapColors, scheme, seeds, toOklch, tone } from '../web/theme.js'

const light = hex => { const [r, g, b] = [1, 3, 5].map(i => { const v = parseInt(hex.slice(i, i + 2), 16) / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
const contrast = (a, b) => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }
const apart = (a, b) => { const [p, q] = [a, b].map(toOklch), ab = ({ c, h }) => [c * Math.cos(h * Math.PI / 180), c * Math.sin(h * Math.PI / 180)], [[x, y], [u, v]] = [ab(p), ab(q)]; return Math.hypot(p.l - q.l, x - u, y - v) * 100 }

test('맵 규약의 색마다 강조색과 이름이 있다', () => {
  for (const c of COLORS) assert.ok(seeds[c] && colorName[c], c)
})

for (const dark of [false, true]) test(`${dark ? '어두운' : '밝은'} 화면의 글자는 모두 읽힌다`, () => {
  for (const [name, seed] of Object.entries(seeds)) {
    const ui = scheme(seed, dark), map = mapColors(seed, dark), at = `${name} `
    for (const back of ['surface', 'surfaceContainerLow', 'surfaceContainer', 'surfaceContainerHigh', 'surfaceVariant']) for (const ink of ['onSurface', 'onSurfaceVariant']) assert.ok(contrast(ui[ink], ui[back]) >= 4.5, at + ink + ' ' + back)
    for (const back of ['surfaceContainer', 'surface']) for (const ink of ['primary', 'error', 'textMuted']) assert.ok(contrast(ui[ink], ui[back]) >= 4.5, `${at}${ink} ${back} ${contrast(ui[ink], ui[back]).toFixed(2)}`)
    for (const [ink, back] of [['onPrimary', 'primary'], ['onSecondaryContainer', 'secondaryContainer'], ['onError', 'error']]) assert.ok(contrast(ui[ink], ui[back]) >= 4.5, at + ink)
    assert.ok(contrast(map.onLand, map.land) >= 4.5 && contrast(map.onSea, map.sea) >= 4.5 && contrast(map.onNeutral, map.neutral) >= 4.5, at + '지도')
    map.grades.forEach(([back, ink], g) => assert.ok(contrast(ink, back) >= 4.5, `${at}${g}등급 ${contrast(ink, back).toFixed(2)}`))
    for (const [seat, s] of Object.entries(map.seats)) for (const [ink, back] of [['on', 'fill'], ['onStrong', 'strong'], ['onLoose', 'loose'], ['soft', 'fill'], ['softStrong', 'strong'], ['softLoose', 'loose']]) assert.ok(contrast(s[ink], s[back]) >= 4.5, `${seat} ${back} ${contrast(s[ink], s[back]).toFixed(2)}`)
  }
})

for (const dark of [false, true]) test(`${dark ? '어두운' : '밝은'} 지도에서 세력과 중립, 바다가 서로 구별된다`, () => {
  const map = mapColors(seeds.blue, dark), fills = [...Object.entries(map.seats).map(([k, s]) => [k, s.fill]), ['중립', map.land], ['바다', map.sea], ['다른 나라', map.outside]]
  fills.forEach(([a, x], i) => fills.slice(i + 1).forEach(([b, y]) => assert.ok(apart(x, y) >= ([a, b].some(n => ['중립', '바다', '다른 나라'].includes(n)) ? 3 : 5), `${a}–${b} ${apart(x, y).toFixed(1)}`)))
})

test('색 변환은 되돌려도 같다', () => {
  for (const hex of Object.values(seeds)) { const { l, c, h } = toOklch(hex); assert.ok(apart(tone(h, c, l * 100), hex) < 1, hex) }
})
