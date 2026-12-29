// 사용법: npm run check-map -- korea-draft
import { checkMap } from '../src/core/map.js'
import { loadMap, loadRules } from './load.js'
const map = loadMap(process.argv[2]), { errors, warnings } = checkMap(map, loadRules()), count = key => map[key]?.length ?? 0
console.log(`${map.name}: 지역 ${count('regions')}, 바다 ${count('seas')}, 연결 ${count('links')}, 다리 ${count('bridges')}, 시나리오 ${count('scenarios')}`)
for (const w of warnings) console.log(`주의  ${w}`)
for (const e of errors) console.log(`오류  ${e}`)
if (errors.length) process.exitCode = 1
else console.log('규약에 맞는다')
