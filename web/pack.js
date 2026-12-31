// 맵 한 벌을 파일 하나로 묶고 푼다. 규칙에 쓰는 내용은 hop-map/2 그대로이고, 경계는 shape 항목에 통째로 들어간다.

/** 맵과 경계를 합친다. 좌표는 줄이거나 다듬지 않는다. */
export function pack({ map, shape }) {
  if (!shape) return map
  const { map: _, ...rest } = shape
  return { ...map, shape: rest }
}

/** 합친 파일을 맵과 경계로 나눈다. 경계가 들어 있지 않은 맵도 받는다. */
export function unpack(file) {
  const { shape = null, ...map } = file
  return { map, shape: shape && { ...shape, map: map.id } }
}

/** 파일에 적을 글. 지역이나 연결은 한 줄에 하나씩 적어 고친 곳을 비교하기 쉽게 한다. */
export function write(file) {
  const line = value => JSON.stringify(value)
  const block = (value, pad) => Array.isArray(value) && value.some(x => typeof x === 'object') ? `[\n${value.map(x => pad + '  ' + line(x)).join(',\n')}\n${pad}]` : line(value)
  const isLists = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  const body = (object, pad) => `{\n${Object.entries(object).filter(([, v]) => v !== undefined).map(([k, v]) => `${pad}  ${line(k)}: ${['shape', 'shapes', 'sights', 'peaks', 'seats'].includes(k) && isLists(v) ? body(v, pad + '  ') : pad ? line(v) : block(v, pad + '  ')}`).join(',\n')}\n${pad}}`
  return body(file, '') + '\n'
}
