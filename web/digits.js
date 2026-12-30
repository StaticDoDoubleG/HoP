/**
 * 숫자 칸에 적은 글을 읽는다. 숫자가 아닌 글자는 버리고, 한도를 넘으면 한도로 맞춘다.
 * n이 0이면 아직 정하지 않은 것이다. text는 칸에 남길 글이다. 붙여 넣은 "2,000"은 2000이다.
 */
export function digits(typed, max) {
  const text = typed.normalize('NFKC').split('.')[0].replace(/\D/g, '').replace(/^0+(?=\d)/, ''), n = Math.min(Number(text), max)
  return { n, text: text && String(n) }
}
