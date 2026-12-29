// 시드 난수(mulberry32). 상태가 정수 하나라 게임 상태에 넣어 저장하고 재현할 수 있다.
export function next(holder) {
  holder.rng = (holder.rng + 0x6D2B79F5) >>> 0
  let t = holder.rng
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
