// 배색. 강조색 하나(내 세력의 색)에서 화면 전체의 색을 뽑고, 면은 선 대신 밝기 단계로 나눈다.
// 단계별 밝기와 채도는 Directive(https://nveloper.github.io/Directive/)의 값을 따른다.

/** 맵 규약의 색 이름 → 강조색 */
export const seeds = { blue: '#3a5ba9', red: '#984061', yellow: '#8b5000', green: '#386a20', purple: '#6750a4', teal: '#006a6a' }
export const colorName = { blue: '파랑', red: '분홍', yellow: '주황', green: '초록', purple: '보라', teal: '청록' }

/** 색상이 가까운 세력끼리는 지도에서 밝기를 벌려 구별한다. */
const lift = { blue: -3, red: 0, yellow: 2, green: -1, purple: 3, teal: 2 }

const toLinear = v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
const toGamma = v => v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055

export function toOklch(hex) {
  const [r, g, b] = [1, 3, 5].map(i => toLinear(parseInt(hex.slice(i, i + 2), 16) / 255))
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  return { l: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, c: Math.hypot(A, B), h: Math.atan2(B, A) * 180 / Math.PI }
}

/** 색상·채도·밝기(0~100) → 색. 화면이 낼 수 없는 색이면 채도를 낮춘다. */
export function tone(h, c, t) {
  for (let k = 0; ; k++, c *= 0.92) {
    const a = c * Math.cos(h * Math.PI / 180), b = c * Math.sin(h * Math.PI / 180), L = t / 100
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
    const rgb = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s]
    if (k < 40 && rgb.some(v => v < -0.0005 || v > 1.0005)) continue
    return '#' + rgb.map(v => Math.round(toGamma(Math.min(Math.max(v, 0), 1)) * 255).toString(16).padStart(2, '0')).join('')
  }
}
/** 뜻이 정해진 색(빨강은 위험)도 강조색 쪽으로 15도까지 당겨 한 벌로 보이게 한다. */
const harmonize = (hue, to) => hue + Math.max(-15, Math.min(15, (((to - hue + 540) % 360) - 180) / 2))

/** 화면에 쓰는 색. 이름은 Material의 색 역할이다. */
export function scheme(seed, dark) {
  const { c: raw, h } = toOklch(seed), c = Math.max(raw, 0.04), n = Math.min(c * 0.12, 0.016), v = Math.min(c * 0.22, 0.03), s = Math.min(c * 0.4, 0.06), red = harmonize(27, h)
  return dark ? {
    primary: tone(h, Math.min(c, 0.14), 80), onPrimary: tone(h, Math.min(c, 0.1), 22), secondaryContainer: tone(h, s, 32), onSecondaryContainer: tone(h, s, 90),
    surface: tone(h, n, 15), surfaceContainerLow: tone(h, n, 18), surfaceContainer: tone(h, n, 21), surfaceContainerHigh: tone(h, n, 25), surfaceVariant: tone(h, v, 28),
    onSurface: tone(h, n, 91), onSurfaceVariant: tone(h, v, 80), textMuted: tone(h, v, 67), outline: tone(h, v, 45), outlineVariant: tone(h, v, 30),
    error: tone(red, 0.14, 75), onError: tone(red, 0.08, 20)
  } : {
    primary: tone(h, c, 48), onPrimary: '#ffffff', secondaryContainer: tone(h, s, 90), onSecondaryContainer: tone(h, s, 22),
    surface: tone(h, n, 99), surfaceContainerLow: tone(h, n, 96.5), surfaceContainer: tone(h, n, 94.5), surfaceContainerHigh: tone(h, n, 92), surfaceVariant: tone(h, v, 92),
    onSurface: tone(h, n, 22), onSurfaceVariant: tone(h, v, 40), textMuted: tone(h, v, 50), outline: tone(h, v, 72), outlineVariant: tone(h, v, 88),
    error: tone(red, 0.19, 52), onError: '#ffffff'
  }
}

const light = hex => { const [r, g, b] = [1, 3, 5].map(i => toLinear(parseInt(hex.slice(i, i + 2), 16) / 255)); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
/** 글자와 바탕의 명도 대비 */
export const contrast = (a, b) => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }
/** 글자색을 바탕 쪽으로 옅게 한 색. 읽을 수 있는 대비(4.5:1)까지만 옅어진다. */
export function soften(ink, back) {
  const mixed = t => '#' + [1, 3, 5].map(i => Math.round(parseInt(ink.slice(i, i + 2), 16) * (1 - t) + parseInt(back.slice(i, i + 2), 16) * t).toString(16).padStart(2, '0')).join('')
  let t = 0
  while (t < 0.9 && contrast(mixed(t + 0.02), back) >= 4.55) t += 0.02
  return mixed(t)
}

/** 0~5 등급의 [바탕색, 글자색]. 강조색 하나를 옅은 데서 짙은 데로 나눈다. */
const grades = (seed, dark) => { const { c, h } = toOklch(seed); return (dark ? [28, 36, 44, 53, 63, 74] : [94, 87, 79, 70, 55, 44]).map((t, i) => [tone(h, Math.min(c, 0.13) * (i + 0.5) / 5.5, t), dark ? i < 4 ? tone(h, 0.02, 97) : tone(h, 0.04, 14) : i < 4 ? tone(h, 0.06, 20) : '#ffffff']) }

/** 지도에 쓰는 색. 주인 없는 땅은 회색이고, 바다는 어느 세력의 색도 띠지 않는다. */
export function mapColors(seed, dark) {
  const ui = scheme(seed, dark), alpha = (hex, a) => hex + Math.round(a * 255).toString(16).padStart(2, '0')
  const quiet = s => ({ ...s, soft: soften(s.on, s.fill), softStrong: soften(s.onStrong, s.strong), softLoose: soften(s.onLoose, s.loose) })
  const seat = (hex, up) => {
    const { c, h } = toOklch(hex), soft = Math.min(c * 0.6, 0.065)
    return dark ? { fill: tone(h, soft, 40 + up), on: tone(h, soft * 0.4, 95), strong: tone(h, Math.min(c, 0.14), 80), onStrong: tone(h, 0.06, 20), loose: tone(h, soft * 0.4, 32), onLoose: tone(h, soft * 0.3, 80) }
      : { fill: tone(h, soft, 86 + up), on: tone(h, 0.07, 26), strong: tone(h, c, 48), onStrong: '#ffffff', loose: tone(h, soft * 0.3, 91), onLoose: tone(h, 0.03, 45) }
  }
  const [sea, outside, land] = dark ? [tone(235, 0.012, 17), tone(235, 0.006, 21), tone(250, 0.004, 33)] : [tone(235, 0.008, 98), tone(235, 0.004, 94.5), tone(250, 0.004, 88)]
  return {
    sea, outside, land, onLand: tone(250, 0.01, dark ? 82 : 42), onSea: tone(235, 0.03, dark ? 72 : 50), neutral: tone(250, 0.01, dark ? 75 : 45), onNeutral: dark ? '#111111' : '#ffffff',
    halo: dark ? tone(235, 0.012, 14) : '#ffffff', line: alpha(ui.onSurface, dark ? 0.11 : 0.1), zone: alpha(ui.onSurface, dark ? 0.26 : 0.26), front: dark ? tone(235, 0.012, 14) : '#ffffff',
    river: tone(235, dark ? 0.07 : 0.09, dark ? 58 : 72), pass: tone(55, 0.09, dark ? 68 : 55), grades: grades(seed, dark), bridge: ui.onSurface, broken: ui.error, primary: ui.primary, onPrimary: ui.onPrimary, error: ui.error, veil: alpha(sea, 0.6),
    seats: Object.fromEntries(Object.entries(seeds).map(([name, hex]) => [name, quiet(seat(hex, lift[name]))]))
  }
}

export const css = name => '--' + name.replace(/[A-Z]/g, c => '-' + c.toLowerCase())
