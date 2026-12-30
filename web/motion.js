// 움직임. 수치는 Material 3의 공간 스프링 토큰(감쇠 0.9)이다.
export const stiffness = { fast: 1400, default: 700, slow: 300 }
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
