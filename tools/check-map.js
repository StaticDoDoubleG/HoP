// 사용법: npm run check-map -- korea-draft
import { checkMap } from '../src/core/map.js'
import { loadMap, loadRules } from './load.js'
const map = loadMap(process.argv[2]), { errors, warnings } = checkMap(map, loadRules())
console.log(`${map.name}: 지역 ${map.regions?.length}, 연결 ${map.links?.length}`)
for (const w of warnings) console.log(`주의  ${w}`)
for (const e of errors) console.log(`오류  ${e}`)
if (errors.length) process.exitCode = 1
else console.log('규약에 맞는다')
