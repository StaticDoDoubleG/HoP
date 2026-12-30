// 연구 단계를 말로 옮긴다. 기술마다 따로 쓰지 않고 단계에 적힌 항목을 읽으므로, 맵이 단계를 바꿔도 맞는 설명이 나온다.

/** 화살표 앞뒤에서는 줄을 바꾸지 않는다. */
const ARROW = '\u00a0→\u00a0'
/** 항목마다 [적지 않았을 때의 값, 바뀌기 전과 뒤로 만드는 말] */
const from = (was, now, unit) => was === null ? `${now}${unit}` : `${was}${ARROW}${now}${unit}`
const plus = (was, now, unit) => { const by = now - (was ?? 0); return `${by > 0 ? '+' : ''}${by}${unit}` }
const items = {
  reach: [0, (was, now) => `내 땅에서 이동 ${plus(was, now, '칸')}`],
  power: [1, (was, now) => `지상 전투력 ${from(was, now, '배')}`],
  highland: [1, (was, now) => `고지 전투력 ${from(was, now, '배')}`],
  sea: [1, (was, now) => `깊은 바다 전투력 ${from(was, now, '배')}`],
  wings: [0, (was, now) => `비행단 ${now ? from(was || null, now, '개') : was ? `${was}개${ARROW}산업만큼` : '산업만큼'}`],
  flights: [0, (was, now) => `비행단마다 ${from(was, now, '편대')}`],
  score: [0, (was, now) => `공중전 점수 ${from(was, now, '점')}`],
  afterFall: [0, (was, now) => `수도를 옮긴 뒤 통제 ${plus(was, now, '칸')}`],
  free: [0, () => '수도를 잃거나 길이 끊겨도 모두 통제']
}
/** 0이 '제한 없음'인 항목 */
const LIMITS = ['wings']
/** '저고도 폭격'처럼 긴 이름을 '저고도'로 줄인다. */
export const short = name => name.replace(/ 폭격$/, '')
/** 단계의 숫자와 상관없이 1단계부터 할 수 있는 일 */
const opens = { signals: '고지와 고개 점령', artillery: '고지와 고개 점령', carrier: '깊은 바다에도 비행단' }

/**
 * 한 기술의 단계가 was에서 now로 오를 때 달라지는 점. was가 0이면 새로 생기는 효과를 모두 적는다.
 * kinds는 규칙에 적힌 편대 종류(rules.air.kinds)다.
 */
export function gains(id, { levels }, was, now, kinds = {}) {
  const old = levels[was - 1] ?? {}, next = levels[now - 1] ?? {}, list = was || !opens[id] ? [] : [opens[id]]
  for (const [key, [none, say]] of Object.entries(items)) {
    const a = old[key] ?? none, b = next[key] ?? none
    // 모두 통제하게 되면 통제하는 칸 수는 뜻이 없다.
    if (key === 'afterFall' && next.free) continue
    if (!was ? key in next && (b !== none || LIMITS.includes(key)) : a !== b) list.push(say(was && (a !== none || LIMITS.includes(key)) ? a : null, b))
  }
  const fresh = (next.kinds ?? []).filter(k => !old.kinds?.includes(k)).map(k => kinds[k]?.name ?? k)
  const guard = Object.entries(next.block ?? {}).filter(([k, x]) => x !== old.block?.[k]).map(([k, x]) => `${short(kinds[k]?.name ?? k)} ${Math.round(x * 100)}%`)
  if (fresh.length) list.push(fresh.join(', '))
  if (guard.length) list.push(`${guard.join(', ')} 피해 감소`)
  return list.join(', ') || (was ? '달라지는 점 없음' : '')
}

/** 지금 단계의 효과를 모두 적은 글 */
export const holds = (id, tech, level, kinds) => level ? gains(id, tech, 0, level, kinds) : ''

/**
 * 연구할 수 없게 금지된 까닭. 금지되지 않았으면 null이다.
 * bans는 이 자리에서 금지된 것 모두, map은 그 가운데 맵 전체에서 금지된 것이다.
 */
export function banned(id, tech, { bans, map }) {
  if (bans.includes(id)) return map.includes(id) ? '이 맵에서는 쓸 수 없습니다' : '이 시나리오에서는 쓸 수 없습니다'
  const need = tech[id].needs.find(n => banned(n, tech, { bans, map }))
  return need ? `${tech[need].name} 기술을 쓸 수 없어 연구할 수 없습니다` : null
}
