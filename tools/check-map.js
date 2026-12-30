// 사용법: npm run check-map -- korea-draft
//         npm run check-map -- 내보낸파일.json
import { checkMap, compileMap } from '../src/core/map.js'
import { checkShape, inside, outlines, seams, topology } from '../web/geometry.js'
import { loadDoc, loadRules } from './load.js'

const { map, shape } = loadDoc(process.argv[2]), rules = loadRules()
const { errors, warnings } = checkMap(map, rules), count = key => map[key]?.length ?? 0, few = list => `${list.slice(0, 8).join(', ')}${list.length > 8 ? ` 외 ${list.length - 8}곳` : ''}`
if (!shape) warnings.push('경계가 없습니다. 화면에서는 표시 위치로 나눈 칸을 그립니다')
else if (!errors.length) {
  const wrong = checkShape(shape, map)
  errors.push(...wrong.map(e => `경계: ${e}`))
  if (!wrong.length) look(shape)
}

/** 게임은 되지만 화면에서 어색해 보일 곳을 찾는다. */
function look(file) {
  const compiled = compileMap(map, rules), { nodes, land, near } = compiled, rings = outlines(compiled, file), shared = seams(topology(land.map(i => rings[i])))
  const drawn = i => Object.hasOwn(file.shapes, nodes[i].id), blank = land.filter(i => !drawn(i))
  const away = land.filter(i => drawn(i) && !inside(nodes[i].at, rings[i]))
  // 떨어져 있어도 다리가 있으면 화면에 다리를 길게 그린다.
  const apart = land.flatMap(a => [...near[a]].filter(([b, link]) => a < b && !nodes[b].sea && drawn(a) && drawn(b) && link.bridge < 0 && !shared.has(`${a},${b}`)).map(([b]) => `${nodes[a].name}–${nodes[b].name}`))
  if (blank.length) warnings.push(`경계가 없어 칸으로 그리는 지역: ${few(blank.map(i => nodes[i].name))}`)
  if (away.length) warnings.push(`표시 위치가 경계 밖에 있는 지역: ${few(away.map(i => nodes[i].name))}`)
  if (apart.length) warnings.push(`이었지만 경계에 함께 쓰는 점이 없는 곳: ${few(apart)}`)
}

console.log(`${map.name}: 지역 ${count('regions')}, 바다 ${count('seas')}, 연결 ${count('links')}, 다리 ${count('bridges')}, 시나리오 ${count('scenarios')}`)
for (const w of warnings) console.log(`주의  ${w}`)
for (const e of errors) console.log(`오류  ${e}`)
if (errors.length) process.exitCode = 1
else console.log('규약에 맞습니다')
