// 조작부의 부품. 게임, 맵 고르기, 맵 편집이 함께 쓴다.
import { icon } from './icons.js'

export const $ = id => document.getElementById(id)
export const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)
/** 받침에 맞는 조사. josa('서울', '을', '를') → '서울을' */
export const josa = (word, closed, open) => { const last = word.replace(/[^가-힣]/g, '').at(-1) ?? '가', end = (last.charCodeAt(0) - 0xac00) % 28; return word + (end && !(closed === '으로' && end === 8) ? closed : open) }
export const num = x => String(Math.round(x * 10) / 10)
export const store = { get(key) { try { return JSON.parse(localStorage.getItem(key)) } catch { return null } }, set(key, value) { try { value === null ? localStorage.removeItem(key) : localStorage.setItem(key, JSON.stringify(value)) } catch { /* 저장이 막힌 브라우저에서도 게임은 된다 */ } } }

/** 휴대폰을 세워 든 화면. style.css의 조건과 같다. */
export const narrow = matchMedia('(max-width: 860px) and (max-aspect-ratio: 1)')
export const night = matchMedia('(prefers-color-scheme: dark)')
/** 페이지를 담은 쪽에서 data-theme로 정해 주면 그것을, 아니면 기기 설정을 따른다. */
export const dark = () => ({ dark: true, light: false })[document.documentElement.dataset.theme] ?? night.matches

export const show = (id, on) => { $(id).hidden = !on }
export function head(name, text = '', bad = false) {
  $('title').textContent = name
  $('text').textContent = text
  $('text').classList.toggle('bad', bad)
  show('text', !!text)
}
function button(id, { label, look = '', off = false, dot = false, run }) {
  const b = $(id)
  b.textContent = label
  b.className = `button ${look}${dot ? ' dot' : ''}`
  b.disabled = off
  b.onclick = run
  show(id, true)
}
export const main = x => button('main', x), aside = x => button('aside', { look: 'outlined', ...x })

/** 하나만 고르는 단추 묶음. 다시 그리지 않고 값만 바꿔야 표시가 미끄러져 옮겨 간다. */
function segments(box, name, items, value) {
  const key = items.map(([v, label, style = '']) => v + label + style).join()
  if (box.dataset.key !== key) {
    box.dataset.key = key
    box.style.setProperty('--n', items.length)
    box.innerHTML = items.map(([v, label, style = '']) => `<label><input type="radio" name="${name}" value="${v}"><span style="${style}">${label}</span></label>`).join('')
  }
  const at = items.findIndex(([v]) => String(v) === String(value))
  box.toggleAttribute('data-none', at < 0)
  if (at >= 0) box.style.setProperty('--at', at)
  box.querySelectorAll('input').forEach((input, i) => { input.checked = i === at })
}
export function group(id, items, value) { segments($(id).querySelector('.group'), id, items, value); show(id, true) }

/** 펼쳐서 고르는 칸. 고르는 중에 닫히지 않게 항목이 달라졌을 때만 새로 채운다. */
export function pickers(id, items, value) {
  const list = $(id).querySelector('select'), html = items.map(([v, text]) => `<option value="${esc(v)}">${esc(text)}</option>`).join('')
  if (list.dataset.html !== html) { list.dataset.html = html; list.innerHTML = html }
  list.value = value
  show(id, true)
}

/** 누르면 바로 바뀌는 작은 단추들 */
export function chips(box, list) {
  const html = list.map(({ icon: name, label, on }, k) => `<button type="button" class="chip${name ? '' : ' plain'}" data-k="${k}"${on === undefined ? '' : ` aria-pressed="${on}"`}>${name ? icon(name) : ''}${esc(label)}</button>`).join('')
  if (box.dataset.html !== html) { box.dataset.html = html; box.innerHTML = html }
  box.onclick = e => { const at = e.target.closest('[data-k]')?.dataset.k; if (at !== undefined) { e.stopPropagation(); list[at].run() } }
}

// ── 입력칸 ──────────────────────────────────────────────

/** 종류마다 뼈대를 만드는 글. 값은 fill이 따로 넣으므로, 뼈대가 같으면 다시 만들지 않는다. */
const label = (f, inner) => `<label class="field"><span>${esc(f.label)}</span>${inner}</label>`
const kinds = {
  text: f => label(f, `<input type="text" maxlength="${f.max ?? 40}" autocomplete="off"${f.hint ? ` placeholder="${esc(f.hint)}"` : ''}>`),
  long: f => `<label class="field tall"><span>${esc(f.label)}</span><textarea rows="2" maxlength="600"${f.hint ? ` placeholder="${esc(f.hint)}"` : ''}></textarea></label>`,
  number: f => label(f, `<input type="number" inputmode="decimal" min="${f.min ?? 0}"${f.max === undefined ? '' : ` max="${f.max}"`} step="${f.step ?? 1}"${f.hint === undefined ? '' : ` placeholder="${esc(f.hint)}"`}>`),
  select: f => label(f, `<span class="select"><select>${f.items.map(([v, text]) => `<option value="${esc(v)}">${esc(text)}</option>`).join('')}</select>${icon('next')}</span>`),
  group: f => `<div class="field" role="radiogroup" aria-label="${esc(f.label)}">${f.bare ? '' : `<span>${esc(f.label)}</span>`}<div class="group${f.colors ? ' colors' : ''}"></div>${f.sub === undefined ? '' : '<small></small>'}</div>`,
  switch: f => `<label class="row"><span><b>${esc(f.label)}</b>${f.sub ? `<small>${esc(f.sub)}</small>` : ''}</span><input type="checkbox" role="switch"></label>`,
  chips: f => `${f.label ? `<h3>${esc(f.label)}</h3>` : ''}<div class="chips"></div>`,
  rows: f => `${f.label ? `<h3>${esc(f.label)}</h3>` : ''}<ul class="rows"></ul>`,
  legend: f => `<ul class="legend">${f.items.map(([name, n, ink, dash]) => `<li><i class="line${dash ? ' dash' : ''}" style="color:${ink}"></i><span>${esc(name)}</span><em>${n}</em></li>`).join('')}</ul>`,
  title: f => `<h3>${esc(f.label)}</h3>`,
  say: f => `<p class="${f.bad ? 'bad' : ''}">${esc(f.text)}</p>`
}
const fill = {
  chips: (el, f) => chips(el.querySelector('.chips'), f.items),
  group(el, f) { segments(el.querySelector('.group'), `f-${f.id}`, f.items, f.value); if (f.sub !== undefined) el.querySelector('small').textContent = f.sub; for (const input of el.querySelectorAll('input')) input.disabled = !!f.off },
  switch: (el, f) => { el.querySelector('input').checked = f.value },
  rows(el, f) {
    const html = f.items.map(({ name, sub, end, dot, on, off }, k) => `<li><button type="button" data-k="${k}"${on === undefined ? '' : ` aria-pressed="${on}"`}${off ? ' disabled' : ''}>${dot ? `<i class="dot" style="background:${dot}"></i>` : ''}<span><b>${esc(name)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</span>${end === undefined ? '' : `<em>${end === 'next' ? icon('next') : end === 'check' ? icon('check') : esc(end)}</em>`}</button></li>`).join(''), box = el.querySelector('.rows')
    if (box.dataset.html !== html) { box.dataset.html = html; box.innerHTML = html }
  },
  legend() {},
  title() {},
  say() {}
}
const typed = (el, f) => { const input = el.querySelector('input, select, textarea'); if (document.activeElement !== input || input.tagName === 'SELECT') input.value = f.value ?? ''; input.disabled = !!f.off }
let shown = new Map()

/**
 * 조작부에 입력칸과 목록을 채운다. fields의 하나는 { id, type, label, value, set, … }이다.
 * 적고 있는 칸은 건드리지 않고, 뼈대가 달라진 칸만 새로 만든다.
 */
export function form(fields) {
  const box = $('form'), next = new Map(fields.map(f => [f.id, f]))
  const list = fields.map(f => {
    const html = kinds[f.type](f), old = box.querySelector(`:scope > [data-f="${f.id}"]`), el = old?.dataset.html === html ? old : Object.assign(document.createElement('div'), { innerHTML: html })
    el.dataset.f = f.id
    el.dataset.html = html
    ;(fill[f.type] ?? typed)(el, f)
    return el
  })
  if (list.length !== box.children.length || list.some((el, i) => el !== box.children[i])) box.replaceChildren(...list)
  shown = next
  show('form', fields.length > 0)
}
const from = e => shown.get(e.target.closest('[data-f]')?.dataset.f)
$('form').addEventListener('submit', e => e.preventDefault())
$('form').addEventListener('input', e => {
  const f = from(e), { value, validity } = e.target
  if (['text', 'long'].includes(f?.type) && (value.trim() || f.blank)) f.set(value.trim())
  if (f?.type === 'number' && validity.valid && (value !== '' || f.hint !== undefined)) f.set(value === '' ? null : +value)
})
$('form').addEventListener('change', e => {
  const f = from(e), { value, checked } = e.target
  if (f?.type === 'group') f.set(f.items.find(([v]) => String(v) === value)[0])
  else if (f?.type === 'select') f.set(value)
  else if (f?.type === 'switch') f.set(checked)
  else if (f) { const now = shown.get(f.id); if (now) e.target.value = now.value ?? '' }
})
$('form').addEventListener('click', e => { const f = from(e), k = e.target.closest('.rows [data-k]')?.dataset.k; if (k !== undefined) f?.pick(f.items[k], +k) })
