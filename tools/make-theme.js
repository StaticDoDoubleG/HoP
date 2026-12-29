// 화면 색(web/theme.css)을 만든다. 색을 바꿀 때만 돌린다. 게임은 만들어진 CSS만 쓴다.
// 사용법: npm i --no-save @material/material-color-utilities@0.4.0 && node tools/make-theme.js
import { writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
// 이 패키지는 확장자 없는 import를 써서 Node가 그대로 읽지 못한다.
registerHooks({ resolve(name, context, next) { try { return next(name, context) } catch { return next(`${name}.js`, context) } } })
const { Hct, SchemeTonalSpot, hexFromArgb } = await import('@material/material-color-utilities')

// 세력색: 색상(hue)과 채도만 정하고 밝기는 모두 같게 맞춘다. 대표색은 플레이어의 세력색이다.
const seats = { blue: [262, 60], red: [28, 68], yellow: [82, 56], green: [148, 48], purple: [318, 56], teal: [200, 40] }
const roles = ['primary', 'onPrimary', 'primaryContainer', 'onPrimaryContainer', 'secondaryContainer', 'onSecondaryContainer',
  'tertiaryContainer', 'onTertiaryContainer', 'surface', 'surfaceContainerLow', 'surfaceContainer', 'surfaceContainerHigh', 'surfaceContainerHighest',
  'onSurface', 'onSurfaceVariant', 'outline', 'outlineVariant', 'error', 'onError', 'errorContainer', 'onErrorContainer']
const kebab = s => s.replace(/[A-Z]/g, c => `-${c.toLowerCase()}`)
const tone = ([hue, chroma], light, dark) => `light-dark(${hexFromArgb(Hct.from(hue, chroma, light).toInt())}, ${hexFromArgb(Hct.from(hue, chroma, dark).toInt())})`
const rule = (selector, vars) => `${selector} {\n${Object.entries(vars).map(([k, v]) => `  --${k}: ${v};`).join('\n')}\n}\n`

const map = {
  sea: tone([225, 14], 90, 13), 'sea-line': tone([225, 16], 82, 22), shelf: tone([225, 12], 95, 18),
  backdrop: tone([90, 5], 86, 9), land: tone([95, 7], 98, 27), border: tone([95, 6], 78, 12), relief: tone([75, 14], 78, 42),
  river: tone([240, 48], 58, 62), pass: tone([55, 26], 45, 66), 'on-land': tone([95, 6], 25, 88), neutral: tone([95, 6], 88, 38)
}
let css = '/* tools/make-theme.js가 만든 파일. 직접 고치지 않는다. */\n' + rule(':root', map)
for (const [name, seed] of Object.entries(seats)) {
  const [light, dark] = [false, true].map(isDark => new SchemeTonalSpot(Hct.from(...seed, 50), isDark, 0))
  css += rule(name === 'blue' ? ':root, [data-accent="blue"]' : `[data-accent="${name}"]`,
    Object.fromEntries(roles.map(r => [kebab(r), `light-dark(${hexFromArgb(light[r])}, ${hexFromArgb(dark[r])})`])))
  // 지도에서 쓰는 세력색. 땅은 옅게, 병력 표시는 진하게.
  css += rule(`.s-${name}`, { seat: tone(seed, 42, 78), 'on-seat': tone([seed[0], 6], 100, 14), 'seat-land': tone([seed[0], seed[1] * 0.62], 82, 34) })
}
writeFileSync(new URL('../web/theme.css', import.meta.url), css)
