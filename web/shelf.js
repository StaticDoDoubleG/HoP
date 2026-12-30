// 맵 고르기 화면. 맵을 고르고, 파일을 열고, 내보내고, 경계 자료로 새 맵을 만든다.
import { checkMap, pickScenario, sketchMap } from '../src/core/map.js'
import { problems, territory } from './edit.js'
import { columns, fromGeo, guess } from './geo.js'
import { exportMap, readFiles, rename } from './library.js'
import { $, aside, form, head, josa, main } from './panel.js'

/** story는 시작 화면에서 고른 시나리오의 id, use는 맵을 정했을 때, edit은 편집할 때 부른다. */
export function createShelf({ map, library, rules, story, redraw, use, edit }) {
  let doc = null, sketch = null, list = [], step = 'list', note = '', bad = false, draft = null, twin = null
  const tell = (text, wrong = false) => { note = text; bad = wrong; redraw() }

  async function open(current) {
    show(current)
    step = 'list'
    note = ''
    list = await library.list()
    redraw()
  }
  function show(next) {
    doc = next
    sketch = sketchMap(doc.map)
    map.load(sketch, doc.shape)
  }
  async function pick(id) {
    if (id === doc.map.id) return
    const next = await library.open(id)
    if (next) { show(next); tell('') } else tell('맵을 열지 못했습니다', true)
  }

  async function receive(files) {
    if (!files.length) return
    const got = await readFiles([...files], rules)
    if (got.error) return tell(got.error, true)
    if (got.geo) {
      const cols = columns(got.geo)
      draft = { geo: got.geo, cols, name: got.name, source: '', label: guess(cols) ?? '', zone: '' }
      step = 'geo'
      return tell('')
    }
    if (list.some(m => m.id === got.doc.map.id && !m.built)) { twin = got.doc; step = 'twin'; return tell('') }
    await keep(got.doc, list.some(m => m.id === got.doc.map.id))
  }
  async function keep(next, copy) {
    if (copy) next = rename(next, { id: await library.fresh(next.map.id) })
    try { await library.save(next) } catch { return tell('이 브라우저에 맵을 저장하지 못했습니다', true) }
    await open(next)
    if (!await library.lasts()) tell('이 브라우저에는 맵을 보관할 수 없습니다. 창을 닫기 전에 내보내세요', true)
  }
  async function make() {
    try {
      const next = fromGeo(draft.geo, { ...draft, id: await library.fresh('map-1') })
      if (!next.touching) return tell('맞닿은 지역을 찾지 못했습니다. 이웃한 지역의 경계 점이 서로 같은 파일이어야 합니다', true)
      await library.save(next)
      edit(next)
    } catch (e) { tell(e.message, true) }
  }
  async function send() { const error = await exportMap(doc); tell(error ?? `${josa(doc.map.name, '을', '를')} 파일 하나로 내보냈습니다`, !!error) }

  const input = Object.assign(document.createElement('input'), { type: 'file', multiple: true, accept: '.json,.geojson,application/json,application/geo+json' })
  input.addEventListener('change', () => { receive(input.files); input.value = '' })

  function draw() {
    if (step === 'geo') return drawGeo()
    if (step === 'twin') {
      head('같은 맵이 있습니다', `${twin.map.name}, 지역 ${twin.map.regions.length}곳`)
      form([{ id: 'twin', type: 'say', text: '보관한 맵을 이 파일의 내용으로 바꾸거나, 새 맵으로 따로 둘 수 있습니다' }])
      aside({ label: '따로 두기', run: () => keep(twin, true) })
      return main({ label: '바꾸기', run: () => keep(twin, false) })
    }
    if (step === 'remove') {
      head('맵 지우기', `${josa(doc.map.name, '을', '를')} 이 브라우저에서 지웁니다. 되돌릴 수 없습니다`)
      form([])
      aside({ label: '취소', run: () => { step = 'list'; redraw() } })
      return main({ label: '지우기', look: 'danger', run: async () => { await library.remove(doc.map.id); await open(await library.open(list[0].id)) } })
    }
    const mine = !library.isBuilt(doc.map.id), wrong = problems(doc.map, sketch, rules)
    head('맵', note || (wrong.length ? `고칠 곳이 ${wrong.length}개 있어 아직 할 수 없습니다` : ''), bad || !note && wrong.length > 0)
    form([
      { id: 'maps', type: 'rows', pick: m => pick(m.id), items: list.map(m => ({ id: m.id, name: m.name, sub: `지역 ${m.count}곳${m.built ? '' : ', 내 맵'}`, on: m.id === doc.map.id, end: m.id === doc.map.id ? 'check' : undefined })) },
      { id: 'acts', type: 'chips', items: [{ icon: 'open', label: '파일 열기', run: () => input.click() }, { icon: 'save', label: '내보내기', run: send }, ...mine ? [{ icon: 'delete', label: '지우기', run: () => { step = 'remove'; redraw() } }] : []] }
    ])
    aside({ label: '편집', run: () => edit(doc) })
    main({ label: '이 맵으로 하기', off: checkMap(doc.map, rules).errors.length > 0, run: () => use(doc) })
  }

  function drawGeo() {
    const set = key => value => { draft[key] = value; redraw() }, of = c => [c.key, `${c.key} (${c.sample.slice(0, 16)})`]
    head('경계 가져오기', note || `지역 ${draft.geo.features.length}곳을 찾았습니다`, bad)
    form([
      { id: 'name', type: 'text', label: '맵 이름', value: draft.name, set: set('name') },
      { id: 'label', type: 'select', label: '지역 이름', value: draft.label, items: [...draft.cols.map(of), ...draft.cols.length ? [] : [['', '번호로 붙이기']]], set: set('label') },
      { id: 'zone', type: 'select', label: '지방', value: draft.zone, items: [['', '쓰지 않음'], ...draft.cols.map(of)], set: set('zone') },
      { id: 'source', type: 'long', label: '출처', value: draft.source, blank: true, hint: '자료 이름과 이용 조건', set: set('source') }
    ])
    aside({ label: '취소', run: () => { step = 'list'; tell('') } })
    main({ label: '맵 만들기', off: !draft.source, run: make })
  }

  /** 한 단계 위로. 목록이면 false를 돌려준다. */
  function back() { if (step === 'list') return false; step = 'list'; tell(''); return true }

  return { open, draw, back, receive, picture: () => territory(sketch, pickScenario(doc.map, story())), get doc() { return doc } }
}
