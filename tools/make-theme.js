// 화면 색(web/theme.css)을 만든다. 색을 바꿀 때만 돌린다. 게임은 만들어진 CSS만 쓴다.
// 사용법: npm i --no-save @material/material-color-utilities@0.4.0 && node tools/make-theme.js
import { writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
// 이 패키지는 확장자 없는 import를 써서 Node가 그대로 읽지 못한다.
registerHooks({ resolve(name, context, next) { try { return next(name, context) } catch { return next(`${name}.js`, context) } } })
const { Hct, hexFromArgb } = await import('@material/material-color-utilities')

// 세력색의 색상(hue)과 채도. 밝기는 역할이 정한다. 나는 가장 진하고 상대는 모두 같은 밝기다.
// 노랑은 어두우면 갈색이 되므로 밝은 테마에서도 밝게 둔다(deep, ink).
const seats = { blue: { hue: 274, chroma: 62 }, red: { hue: 24, chroma: 66 }, yellow: { hue: 82, chroma: 60, deep: 77, ink: 14 }, green: { hue: 152, chroma: 44 }, purple: { hue: 322, chroma: 52 }, teal: { hue: 208, chroma: 40 } }
const hex = (hue, chroma, tone) => hexFromArgb(Hct.from(hue, chroma, tone).toInt())
const pair = (hue, [c1, t1], [c2, t2]) => `light-dark(${hex(hue, c1, t1)}, ${hex(hue, c2, t2)})`
const rule = (selector, vars) => `${selector} {\n${Object.entries(vars).map(([k, v]) => `  --${k}: ${v};`).join('\n')}\n}\n`

let css = '/* tools/make-theme.js가 만든 파일. 직접 고치지 않는다. */\n'
for (const [name, { hue, chroma, deep = 36, ink = 98 }] of Object.entries(seats)) {
  const dark = ink < 50 // 진한 면이 밝은 색인가
  // 고른 곳과 그 일을 실행하는 버튼에만 쓰는 색. 내 색이 밝은 노랑이면 거꾸로 어둡게 한다.
  css += rule(name === 'blue' ? ':root, [data-accent="blue"]' : `[data-accent="${name}"]`, dark
    ? { spark: pair(hue, [24, 20], [48, 90]), 'on-spark': pair(hue, [50, 88], [24, 14]) }
    : { spark: pair(92, [46, 91], [46, 90]), 'on-spark': pair(hue, [40, 18], [30, 14]) })
  // 상대의 색
  css += rule(`.s-${name}`, {
    seat: pair(hue, [chroma * 0.8, 74], [chroma * 0.7, 46]), 'seat-2': pair(hue, [chroma * 0.8, 67], [chroma * 0.7, 39]), 'on-seat': pair(hue, [chroma * 0.6, 13], [10, 98]),
    slab: pair(hue, [chroma * 0.8, 74], [chroma * 0.6, 34]), 'slab-2': pair(hue, [chroma * 0.7, 82], [chroma * 0.6, 41]), 'on-slab': pair(hue, [chroma * 0.6, 12], [8, 96]), 'on-slab-2': pair(hue, [chroma * 0.6, 26], [14, 91])
  })
  // 나의 색
  css += rule(`.s-${name}.me`, {
    seat: pair(hue, [chroma, deep], [chroma * 0.75, 82]), 'seat-2': pair(hue, [chroma, deep - 7], [chroma * 0.75, 74]), 'on-seat': pair(hue, [dark ? 40 : 8, ink], [chroma * 0.5, 12]),
    slab: pair(hue, [chroma, deep], [chroma * 0.5, 22]), 'slab-2': pair(hue, [chroma, deep + 8], [chroma * 0.5, 31]), 'on-slab': pair(hue, [dark ? 40 : 8, ink], [10, 96]), 'on-slab-2': pair(hue, [dark ? 40 : 22, dark ? 28 : 92], [20, 84])
  })
}
// 세상: 누가 하든 같은 중립색이다. 바다는 늘 바다로 보여야 하고, 색은 세력에만 쓴다. 게임판 밖의 땅은 가라앉힌다.
css += rule(':root', {
  sea: pair(236, [9, 91], [10, 15]), 'sea-line': pair(236, [8, 97], [10, 23]), 'on-sea': pair(236, [18, 38], [12, 74]),
  far: pair(236, [7, 82], [8, 8]), 'on-far': pair(236, [14, 30], [10, 70]), land: pair(236, [2, 100], [5, 36]), 'land-2': pair(236, [4, 94], [6, 31]), 'on-land': pair(250, [14, 18], [4, 95]),
  front: pair(236, [0, 100], [8, 8]), bad: pair(25, [78, 48], [84, 62]), 'on-bad': pair(25, [4, 100], [40, 8])
})
writeFileSync(new URL('../web/theme.css', import.meta.url), css)
