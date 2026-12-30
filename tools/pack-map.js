// 맵과 경계를 파일 하나로 묶는다. 화면의 '내보내기'와 같은 파일을 만든다.
// 사용법: npm run pack-map -- korea-draft            → korea-draft.pack.json
//         npm run pack-map -- korea-draft 저장할파일.json
import { writeFileSync } from 'node:fs'
import { pack, write } from '../web/pack.js'
import { loadDoc } from './load.js'

const [name = 'korea-draft', to] = process.argv.slice(2), doc = loadDoc(name), path = to ?? `${doc.map.id}.pack.json`, text = write(pack(doc))
writeFileSync(path, text)
console.log(`${doc.map.name}: ${path} (${(Buffer.byteLength(text) / 1e6).toFixed(1)}MB, 경계 ${doc.shape ? '포함' : '없음'})`)
