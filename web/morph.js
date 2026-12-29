// 모양과 모프. 모든 모양을 "중심에서 가장자리까지의 거리" POINTS개로 나타내므로 어떤 모양끼리도 자연스럽게 이어진다.
export const POINTS = 72
const angles = Array.from({ length: POINTS }, (_, i) => i / POINTS * Math.PI * 2)
const make = f => {
  let r = angles.map(f)
  r = r.map((_, i) => [-2, -1, 0, 1, 2].reduce((s, d) => s + r.at((i + d) % POINTS), 0) / 5)
  const size = Math.sqrt(r.reduce((s, x) => s + x * x, 0) / POINTS) // 넓이를 같게 맞춘다
  return r.map(x => x / size)
}
const petals = (n, depth) => make(t => 1 + depth * Math.cos(n * t))
/** 중심에서 out만큼 떨어진 동그란 잎 n장을 겹친 모양 */
const leaves = (n, out, leaf, turn = 0) => make(t => {
  const part = Math.PI * 2 / n, a = ((t + turn) % part + part * 1.5) % part - part / 2
  return out * Math.cos(a) + Math.sqrt(Math.max(0, leaf ** 2 - (out * Math.sin(a)) ** 2))
})
const polygon = (n, sharp, turn = 0) => make(t => {
  const part = Math.PI * 2 / n, a = ((t + turn) % part + part) % part - part / 2
  return 1 - sharp + sharp * Math.cos(part / 2) / Math.cos(a)
})

export const shapes = {
  circle: make(() => 1), clover: leaves(4, 0.55, 0.5, Math.PI / 4), square: polygon(4, 0.8, Math.PI / 4), flower: leaves(8, 0.78, 0.33),
  pentagon: polygon(5, 0.8), triangle: polygon(3, 0.6), diamond: polygon(4, 0.85), burst: petals(12, 0.12)
}
/** 세력색마다 정해진 모양. 색을 구분하기 어려워도 세력을 알 수 있다. */
export const seatShape = { blue: 'clover', red: 'square', yellow: 'flower', green: 'pentagon', purple: 'triangle', teal: 'diamond' }
export const seatName = { blue: '클로버', red: '네모', yellow: '꽃', green: '오각', purple: '세모', teal: '마름모' }

/** 모양의 특징을 더 뚜렷하게(1보다 큼) 또는 흐리게(1보다 작음) */
export const stretch = (shape, by) => shape.map(r => 1 + (r - 1) * by)
export const mix = (a, b, t) => a.map((r, i) => r + (b[i] - r) * t)

export function toPath(shape, size) {
  const p = shape.map((r, i) => [Math.sin(angles[i]) * r * size, -Math.cos(angles[i]) * r * size])
  const mid = i => { const a = p[i], b = p[(i + 1) % POINTS]; return `${((a[0] + b[0]) / 2).toFixed(2)} ${((a[1] + b[1]) / 2).toFixed(2)}` }
  return `M${mid(POINTS - 1)}${p.map((q, i) => `Q${q[0].toFixed(2)} ${q[1].toFixed(2)} ${mid(i)}`).join('')}Z`
}

// ── 스프링 ──────────────────────────────────────────────
// 수치는 Material 3의 공간 스프링 토큰(감쇠 0.9)이다.
// pour는 땅이 물들 때만 쓰는 느린 값이다.
export const stiffness = { fast: 1400, default: 700, slow: 300, pour: 60 }
const running = new Map()
const reduced = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')
export const still = () => !!reduced?.matches
let last = 0

/** 0에서 1로 가는 스프링. 같은 key로 다시 부르면 앞의 움직임을 대신한다. */
export function spring(key, onStep, speed = 'default') {
  if (still() || !globalThis.requestAnimationFrame) { running.delete(key); return onStep(1) }
  if (!running.size) { last = performance.now(); requestAnimationFrame(frame) }
  running.set(key, { x: 0, v: 0, k: stiffness[speed], onStep })
}
export const stopSpring = key => running.delete(key)

function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000), n = Math.max(1, Math.ceil(dt / 0.004)), h = dt / n
  last = now
  for (const [key, s] of running) {
    for (let i = 0; i < n; i++) { s.v += (s.k * (1 - s.x) - 1.8 * Math.sqrt(s.k) * s.v) * h; s.x += s.v * h }
    const done = Math.abs(1 - s.x) < 0.002 && Math.abs(s.v) < 0.02
    if (done) running.delete(key)
    s.onStep(done ? 1 : s.x)
  }
  if (running.size) requestAnimationFrame(frame)
}

/** <path> 하나의 모양을 맡는다. to()를 부르면 지금 모양에서 새 모양으로 이어진다. */
export function morpher(path) {
  let now = null, size = 0, goal = ''
  return {
    to(shape, radius, key, speed) {
      if (key === goal) return
      goal = key
      if (!now) { now = shape; size = radius; return path.setAttribute('d', toPath(now, size)) }
      const from = now, start = size
      spring(path, t => { now = mix(from, shape, t); size = start + (radius - start) * t; path.setAttribute('d', toPath(now, size)) }, speed)
    }
  }
}
