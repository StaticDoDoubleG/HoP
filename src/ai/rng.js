// 시드 난수(mulberry32). 게임 규칙에는 운이 없고, AI의 판단을 흔들 때만 쓴다.
export function next(holder) {
  holder.rng = (holder.rng + 0x6D2B79F5) >>> 0
  let t = holder.rng
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
