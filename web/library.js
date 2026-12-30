// 맵 보관함. 함께 배포하는 맵은 파일에서 읽고, 고치거나 불러온 맵은 이 브라우저(IndexedDB)에 둔다.
import { checkMap, modernize } from '../src/core/map.js'
import { isGeo } from './geo.js'
import { checkShape } from './geometry.js'
import { pack, unpack, write } from './pack.js'

const fetched = async path => { const r = await fetch(new URL(`../${path}`, import.meta.url)); return r.ok ? r.json() : null }

/** 경계는 크기가 커서 따로 두고, 바뀌었을 때만 다시 쓴다. */
const opened = new Promise(done => {
  try {
    const ask = indexedDB.open('hop', 1)
    ask.onupgradeneeded = () => { for (const name of ['maps', 'shapes']) ask.result.createObjectStore(name) }
    ask.onsuccess = () => done(ask.result)
    ask.onerror = ask.onblocked = () => done(null)
  } catch { done(null) }
})
/** 저장이 막힌 브라우저에서는 창을 닫을 때까지만 기억한다. */
const spare = { maps: new Map(), shapes: new Map() }
async function table(name, act, ...args) {
  const db = await opened, box = spare[name]
  if (!db) return act === 'getAll' ? [...box.values()] : act === 'put' ? void box.set(args[1], structuredClone(args[0])) : act === 'get' ? structuredClone(box.get(args[0])) : void box.delete(args[0])
  return new Promise((done, fail) => {
    const deal = db.transaction(name, ['get', 'getAll'].includes(act) ? 'readonly' : 'readwrite'), ask = deal.objectStore(name)[act](...args)
    deal.oncomplete = () => done(ask.result)
    deal.onerror = deal.onabort = () => fail(deal.error)
  })
}

export async function createLibrary() {
  // 예전 규칙으로 만든 맵은 열 때 지금 규칙에 맞춘다.
  const [index, rules] = await Promise.all([fetched('maps/index.json'), fetched('rules/draft.json')]), built = index ?? [], kept = new Map() // id → 마지막으로 저장한 경계
  const isBuilt = id => built.some(m => m.id === id)
  const library = {
    isBuilt,
    /** 이 브라우저에 오래 둘 수 있는지 */
    lasts: async () => !!await opened,
    async list() {
      const mine = await table('maps', 'getAll').catch(() => [])
      return [...built.map(m => ({ ...m, built: true })), ...mine.sort((a, b) => b.time - a.time).map(({ map }) => ({ id: map.id, name: map.name, count: map.regions.length }))]
    },
    /** 맵과 경계를 읽는다. 보관한 것이 없으면 파일을 찾는다. */
    async open(id) {
      const saved = isBuilt(id) ? null : await table('maps', 'get', id).catch(() => null)
      if (saved) { const shape = await table('shapes', 'get', id) ?? null; kept.set(id, shape); return { map: modernize(saved.map, rules), shape } }
      const [file, outside] = await Promise.all([fetched(`maps/${id}.json`), fetched(`maps/${id}.shape.json`)])
      if (!file) return null
      const { map, shape } = unpack(file), best = shape ?? outside, wrong = best ? checkShape(best, map) : []
      if (wrong.length) console.warn('경계를 쓰지 않는다:', wrong)
      return { map: modernize(map, rules), shape: wrong.length ? null : best }
    },
    async save({ map, shape }) {
      if (kept.get(map.id) !== shape) { await (shape ? table('shapes', 'put', shape, map.id) : table('shapes', 'delete', map.id)); kept.set(map.id, shape) }
      await table('maps', 'put', { map, time: Date.now() }, map.id)
    },
    async remove(id) { kept.delete(id); await table('maps', 'delete', id); await table('shapes', 'delete', id) },
    /** 다른 맵과 겹치지 않는 id */
    async fresh(id) {
      const used = new Set((await library.list()).map(m => m.id)), stem = id.replace(/-\d+$/, '')
      if (!used.has(id)) return id
      for (let n = 2; ; n++) if (!used.has(`${stem}-${n}`)) return `${stem}-${n}`
    }
  }
  return library
}

/** 같은 내용을 다른 id로 옮긴다. */
export const rename = ({ map, shape }, change) => { const next = { ...map, ...change }; return { map: next, shape: shape && { ...shape, map: next.id } } }

/** 고른 파일들을 읽는다. → { doc } 맵, { geo } GeoJSON 경계, { error } 읽을 수 없는 까닭 */
export async function readFiles(files, rules) {
  let map = null, shape = null
  for (const f of files) {
    let data
    try { data = JSON.parse(await f.text()) } catch { return { error: `${f.name}: JSON 파일이 아닙니다` } }
    if (isGeo(data)) return { geo: data, name: f.name.replace(/\.[^.]+$/, '') }
    if (data?.format === 'hop-shape/1') shape = data
    else if (data?.format === 'hop-map/2') { map = modernize(data, rules) } else return { error: `${f.name}: 맵 파일이나 GeoJSON 경계 파일이 아닙니다` }
  }
  if (!map) return { error: '경계만 있는 파일입니다. 맵 파일과 함께 고르세요' }
  const { errors, broken } = checkMap(map, rules)
  if (broken) return { error: `맵 파일에 틀린 곳이 있습니다. ${errors[0]}` }
  const doc = unpack(map)
  doc.shape ??= shape
  const wrong = doc.shape ? checkShape(doc.shape, doc.map) : []
  return wrong.length ? { error: `경계에 틀린 곳이 있습니다. ${wrong[0]}` } : { doc }
}

/** 파일 하나로 내보낸다. 페이지를 담은 쪽이 window.hopSave로 저장 방법을 정해 주면 그것을 쓴다. 저장하지 못하면 까닭을 돌려준다. */
export async function exportMap(doc) {
  const name = `${doc.map.id}.json`, data = new Blob([write(pack(doc))], { type: 'application/json' })
  if (window.hopSave) return window.hopSave(name, data)
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(data), download: name })
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 60000)
}
