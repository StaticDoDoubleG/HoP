// 사용법: npm run check-map -- korea-draft
import { existsSync, readFileSync } from 'node:fs'
import { checkMap } from '../src/core/map.js'
import { checkShape } from '../web/geometry.js'
import { loadMap, loadRules } from './load.js'
const name = process.argv[2] ?? 'korea-draft', map = loadMap(name), { errors, warnings } = checkMap(map, loadRules()), count = key => map[key]?.length ?? 0
const shape = new URL(`../maps/${name}.shape.json`, import.meta.url)
if (!existsSync(shape)) warnings.push('경계 파일이 없다. 화면에서는 표시 위치로 나눈 칸을 그린다')
else if (!errors.length) errors.push(...checkShape(JSON.parse(readFileSync(shape)), map).map(e => `경계 파일: ${e}`))
console.log(`${map.name}: 지역 ${count('regions')}, 바다 ${count('seas')}, 연결 ${count('links')}, 다리 ${count('bridges')}, 시나리오 ${count('scenarios')}`)
for (const w of warnings) console.log(`주의  ${w}`)
for (const e of errors) console.log(`오류  ${e}`)
if (errors.length) process.exitCode = 1
else console.log('규약에 맞는다')
