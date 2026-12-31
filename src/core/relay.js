// 통신소와 회선. 지역은 맡은 통신소가 회선을 따라 수도나 임시 수도까지 이어져야 통신이 된다.
//   자리(site) 번호: 지역 i의 산 통신소는 i, 지역 i의 부대 통신소(수도·임시 수도·군단·비행단)는 nodes.length + i.
//   state.relay = { up, ruin, serve, circuits }
//     up[i]     그 지역의 산 통신소가 서 있는지      ruin[i]  부서진 통신소가 있는지
//     serve[i]  그 지역을 맡은 통신소의 자리. 없으면 -1     circuits  [자리, 자리, km]들. 한계보다 긴 해저 회선은 끝에 true가 붙는다
//   ctx.relay = { sights, around }는 자리마다 보이는 자리와 맡을 수 있는 지역이다. 통신소가 없는 맵에서는 null이다.
//     fresh     새로 차지한 산 통신소의 지역들. 주인의 다음 턴이 시작될 때 저절로 이어진다
//     harm[i]   산 통신소에 쌓인 피해. 주인의 턴이 시작되면 0이 된다
//   누구의 통신소인지는 땅의 주인을 따른다. 그래서 땅을 빼앗기면 그곳을 지나는 회선이 바로 끊긴다.
import { added, allowed, commanded, holdings, isFree, perk, wingAt } from './game.js'
import { siteGap } from './map.js'

const count = ctx => ctx.map.nodes.length
/** 자리가 있는 지역 */
export const regionOf = (ctx, site) => site % count(ctx)
/** 지역 i의 부대 통신소 자리 */
export const baseSite = (ctx, i) => count(ctx) + i

/** 통신소를 쓰는 맵인지. 통신소가 하나도 없는 맵에서는 수도와 땅이 이어지면 통신이 된다. */
export const hasRelay = ctx => ctx.relay !== null

/** 부대 통신소의 종류. 없으면 null이다. */
export function baseOf(state, seat, i) {
  const s = state.seats[seat]
  return s.capital === i ? 'capital' : s.standby === i ? 'standby' : s.corps.includes(i) ? 'corps' : wingAt(state, seat, i) ? 'wing' : null
}
const stands = (ctx, state, seat, site) => {
  const i = regionOf(ctx, site)
  return state.owner[i] === seat && (site === i ? state.relay.up[i] : baseOf(state, seat, i) !== null)
}
/** 다른 통신소를 이어 주고 둘레를 맡는지. 군단과 비행단은 자기 지역만 맡는다. */
const passes = (ctx, state, seat, site) => { const i = regionOf(ctx, site), s = state.seats[seat]; return site === i || s.capital === i || s.standby === i }

/** 회선이 닿는 가장 먼 거리(km) */
export const lineReach = (ctx, state, seat) => ctx.rules.relay.reach + added(ctx, state, seat, 'relayReach')
/** 한 턴에 할 수 있는 통신 공사의 수 */
export const worksCap = (ctx, state, seat) => ctx.rules.relay.works + added(ctx, state, seat, 'relayWorks')

/** 지역마다 맡을 수 있는 통신소 [{ to: 자리, km }]. 가까운 순. 맵마다 한 번만 모은다. */
const serverLists = new WeakMap()
function serversOf(ctx, i) {
  let all = serverLists.get(ctx.relay)
  if (!all) {
    all = ctx.map.nodes.map(() => [])
    ctx.relay.around.forEach((list, site) => { for (const { to, km } of list) all[to].push({ to: site, km }) })
    for (const list of all) list.sort((a, b) => a.km - b.km || a.to - b.to)
    serverLists.set(ctx.relay, all)
  }
  return all[i]
}

const NONE = new Set()

/**
 * 이어진 통신소. near는 수도까지, far는 임시 수도까지 이어진 자리다.
 * jam에 든 지역의 통신소는 회선이 절반 거리까지만 닿는다.
 */
function net(ctx, state, seat, jam) {
  const { capital, standby } = state.seats[seat], far = lineReach(ctx, state, seat), lines = []
  const join = (a, b) => { (lines[a] ??= []).push(b) }
  for (const [a, b, km, sea] of state.relay.circuits) {
    if (state.owner[regionOf(ctx, a)] !== seat) continue
    const reach = jam.size && (jam.has(regionOf(ctx, a)) || jam.has(regionOf(ctx, b))) ? far / 2 : far
    if (!sea && km > reach || !stands(ctx, state, seat, a) || !stands(ctx, state, seat, b)) continue
    join(a, b)
    join(b, a)
  }
  const walk = from => {
    const seen = new Set([from]), todo = [from]
    for (const a of todo) if (lines[a] && passes(ctx, state, seat, a)) for (const b of lines[a]) if (!seen.has(b)) { seen.add(b); todo.push(b) }
    return seen
  }
  return { walk, near: capital === null ? NONE : walk(baseSite(ctx, capital)), far: capital === null || standby === null ? NONE : walk(baseSite(ctx, standby)) }
}

/** sites에 든 통신소로 통신이 되는 지역. 바다의 함대는 수도가 있는 한 늘 통신이 된다. */
function covered(ctx, state, seat, sites) {
  const { capital } = state.seats[seat], { nodes } = ctx.map
  if (capital === null) return new Set()
  return new Set(holdings(state, seat).filter(i => nodes[i].sea || sites.has(baseSite(ctx, i)) || sites.has(state.relay.serve[i])))
}

/** 상대의 전자전에 회선이 짧아지는 지역. 상대가 통제하는 땅과 맞닿은 곳이고, 그 통제는 전자전을 따지지 않고 센다. */
function jammed(ctx, state, seat) {
  const jam = new Set()
  state.seats.forEach((s, k) => {
    if (k === seat || !s.alive || !perk(ctx, state, k, 'sever')) return
    const n = net(ctx, state, k, NONE), theirs = isFree(state, k) ? new Set(holdings(state, k)) : covered(ctx, state, k, n.near.union(n.far))
    for (const i of holdings(state, seat)) if ([...ctx.map.near[i].keys()].some(j => !ctx.map.nodes[j].sea && theirs.has(j))) jam.add(i)
  })
  return jam
}
const netOf = (ctx, state, seat) => net(ctx, state, seat, jammed(ctx, state, seat))

/** 통신이 되는 곳. whole이 아니면 임시 수도까지만 이어진 곳을 뺀다. */
export function reached(ctx, state, seat, whole = true) {
  const n = netOf(ctx, state, seat)
  return covered(ctx, state, seat, whole ? n.near.union(n.far) : n.near)
}

/** 회선을 놓는다. */
function connect(ctx, state, a, b, km, sea = false) {
  if (!state.relay.circuits.some(([x, y]) => x === a && y === b || x === b && y === a)) state.relay.circuits.push(sea ? [a, b, km, true] : [a, b, km])
}
/** a에서 보이고 한계 안인 내 통신소 [{ to, km }]. 가까운 순 */
function visible(ctx, state, seat, a, jam) {
  const far = lineReach(ctx, state, seat), half = i => jam.has(i), mine = half(regionOf(ctx, a))
  return ctx.relay.sights[a].filter(({ to, km }) => stands(ctx, state, seat, to) && km <= (mine || half(regionOf(ctx, to)) ? far / 2 : far))
}

/**
 * 부대 통신소를 보이는 곳에 붙인다. 보이는 곳이 없으면 둘레의 통신소에 붙는다.
 * 수도는 땅을 가장 많이 맡은 묶음에, 나머지는 이어진 가장 가까운 통신소에 붙는다.
 */
function attachBase(ctx, state, seat, i) {
  const site = baseSite(ctx, i), kind = baseOf(state, seat, i), jam = jammed(ctx, state, seat), n = net(ctx, state, seat, jam)
  const relays = list => list.filter(x => x.to !== site && stands(ctx, state, seat, x.to) && passes(ctx, state, seat, x.to))
  const sees = relays(visible(ctx, state, seat, site, jam)), beside = relays(serversOf(ctx, i))
  if (kind === 'capital') {
    if (n.near.size > 1) return
    const size = ({ to }) => { const group = n.walk(to); return state.relay.serve.reduce((sum, s, j) => sum + (state.owner[j] === seat && group.has(s)), 0) }
    const [best] = (sees.length ? sees : beside).map(x => ({ ...x, size: size(x) })).sort((a, b) => b.size - a.size || a.km - b.km)
    if (best) connect(ctx, state, site, best.to, best.km)
  } else if (!n.near.has(site) && (kind === 'standby' || !n.far.has(site))) {
    const pick = sites => sees.find(x => sites.has(x.to)) ?? beside.find(x => sites.has(x.to))
    const to = pick(n.near) ?? (kind === 'standby' ? undefined : pick(n.far))
    if (to) connect(ctx, state, site, to.to, to.km)
  }
}

/** 지역을 이어진 가장 가까운 통신소에 붙인다. 수도까지 이어진 곳이 먼저다. 없으면 그대로 둔다. */
function attachRegion(ctx, state, seat, i, { near, far }) {
  const list = serversOf(ctx, i).filter(x => passes(ctx, state, seat, x.to)), x = list.find(s => near.has(s.to)) ?? list.find(s => far.has(s.to))
  if (x) state.relay.serve[i] = x.to
}

/** 죽은 회선을 치운다. 땅의 주인이 바뀌거나 통신소가 없어진 뒤에 부른다. */
export function sweep(ctx, state) {
  if (hasRelay(ctx)) state.relay.circuits = state.relay.circuits.filter(([a, b]) => { const seat = state.owner[regionOf(ctx, a)]; return seat >= 0 && stands(ctx, state, seat, a) && stands(ctx, state, seat, b) })
}

/** 산 통신소에 쌓인 피해. 이 항목이 없던 때에 저장한 판에서는 0으로 본다. */
export const harmOf = (state, i) => state.relay.harm?.[i] ?? 0
export function setHarm(state, i, n) { (state.relay.harm ??= state.owner.map(() => 0))[i] = n }

/** 다음 내 턴이 시작될 때 저절로 이을 통신소인지. 새로 차지한 뒤 아직 턴이 돌아오지 않은 산 통신소다. */
export const joining = (state, i) => state.relay.fresh?.includes(i) ?? false
/** 새로 차지한 통신소로 적거나 지운다. */
export function setFresh(state, i, on) {
  const rest = (state.relay.fresh ?? []).filter(x => x !== i)
  state.relay.fresh = on ? [...rest, i] : rest
}

/** 턴이 시작되면 제 통신소에 쌓인 피해를 지운다. 주인이 없는 통신소는 누구의 턴에나 지운다. */
export function mend(state, seat) { state.owner.forEach((o, i) => { if ((o === seat || o < 0) && harmOf(state, i)) setHarm(state, i, 0) }) }

/** 턴이 시작될 때 저절로 되는 일: 부대 통신소가 다시 붙고, 끊긴 지역이 둘레의 이어진 통신소로 옮겨 간다. */
function settle(ctx, state, seat) {
  const { capital, standby, corps, wings } = state.seats[seat]
  if (capital === null) return
  sweep(ctx, state)
  for (const i of new Set([capital, ...(standby === null ? [] : [standby]), ...corps, ...wings.map(w => w.at)])) attachBase(ctx, state, seat, i)
  const n = netOf(ctx, state, seat), held = covered(ctx, state, seat, n.near.union(n.far))
  for (const i of holdings(state, seat)) if (!held.has(i)) attachRegion(ctx, state, seat, i, n)
}

/** 새로 차지한 땅은 바로 둘레의 이어진 통신소에 붙는다. */
export function joinRegion(ctx, state, seat, b) {
  if (!hasRelay(ctx)) return
  setHarm(state, b, 0)
  setFresh(state, b, state.relay.up[b])
  state.relay.serve[b] = -1
  sweep(ctx, state)
  if (!ctx.map.nodes[b].sea) attachRegion(ctx, state, seat, b, netOf(ctx, state, seat))
}

/** 임시 수도를 옮긴 뒤 새 임시 수도와, 전 임시 수도가 맡던 지역을 바로 붙인다. */
export function moveStandby(ctx, state, seat, old) {
  if (!hasRelay(ctx)) return
  sweep(ctx, state)
  attachBase(ctx, state, seat, state.seats[seat].standby)
  const n = netOf(ctx, state, seat)
  if (old !== null) for (const i of holdings(state, seat)) if (state.relay.serve[i] === baseSite(ctx, old)) attachRegion(ctx, state, seat, i, n)
}

// ── 공사 ────────────────────────────────────────────────
// 공사는 { type: 'link', from, to } 또는 { type: 'station', region }이다. from은 산 통신소의 지역, to는 자리 번호다.

/** 맵에 적힌 해저 회선인지. 한계보다 길고 가려도 이어진다. 끊기면 같은 두 곳 사이에만 다시 잇는다. */
const cable = (ctx, a, b) => ctx.map.circuits.some(([x, y]) => (x === a && y === b || x === b && y === a) && siteGap(ctx.map, a, b) > ctx.rules.relay.reach)

const placeOf = (ctx, site) => ctx.map.nodes[regionOf(ctx, site)].name
/** 이 거리에서 회선이 닿지 않는 까닭 */
function lineError(ctx, state, seat, a, b, jam) {
  if (cable(ctx, a, b)) return null
  const sight = ctx.relay.sights[a].find(x => x.to === b), km = Math.round(sight?.km ?? siteGap(ctx.map, a, b)), full = lineReach(ctx, state, seat)
  const half = jam.has(regionOf(ctx, a)) || jam.has(regionOf(ctx, b)), reach = half ? full / 2 : full
  if ((sight?.km ?? siteGap(ctx.map, a, b)) > reach) return `${km}km 떨어져 있습니다. ${half ? '전자전 때문에 ' : ''}${reach}km까지만 이어집니다`
  return sight ? null : `${placeOf(ctx, b)} 통신소가 산에 가려 보이지 않습니다`
}

/** 공사할 수 없는 까닭. 할 수 있으면 null이다. finish는 공사를 끝낼 때 다시 보는 것이다. */
export function workError(ctx, state, seat, work, finish = false) {
  const { nodes } = ctx.map, { works } = state.seats[seat], own = i => Number.isInteger(i) && !!nodes[i] && state.owner[i] === seat
  if (!hasRelay(ctx)) return '통신소가 없는 맵입니다'
  if (!finish && works.length >= worksCap(ctx, state, seat)) return `통신 공사는 한 턴에 ${worksCap(ctx, state, seat)}곳까지 합니다`
  const jam = jammed(ctx, state, seat), n = net(ctx, state, seat, jam), live = n.near.union(n.far)
  if (work.type === 'link') {
    const { from, to } = work
    if (!own(from) || !state.relay.up[from]) return '내 산 통신소가 없는 곳입니다'
    if (n.near.has(from)) return '이미 수도와 이어진 통신소입니다'
    if (!Number.isInteger(to) || to < 0 || to >= count(ctx) * 2 || !stands(ctx, state, seat, to) || !passes(ctx, state, seat, to)) return '이을 수 있는 내 통신소가 아닙니다'
    if (!live.has(to)) return '수도나 임시 수도와 이어진 통신소에 이어야 합니다'
    if (live.has(from) && !n.near.has(to)) return '수도와 이어진 통신소에 이어야 합니다'
    if (!finish && works.some(w => w.type === 'link' && w.from === from && w.to === to)) return '이미 하고 있는 공사입니다'
    return lineError(ctx, state, seat, from, to, jam)
  }
  const { region } = work, { spacing } = ctx.rules.relay
  if (!own(region) || nodes[region].sea) return '내 지역이 아닙니다'
  if (!nodes[region].peak) return '통신소를 세울 산이 없습니다'
  if (state.relay.up[region]) return '이미 통신소가 있습니다'
  if (finish) return null
  if (works.some(w => w.type === 'station' && w.region === region)) return '이미 하고 있는 공사입니다'
  if (!state.relay.ruin[region]) {
    if (!allowed(ctx, state, seat, 'relay')) return state.options.tech ? '통신소 건설을 연구해야 합니다' : '이 세력은 통신소를 지을 수 없습니다'
    const close = i => i !== region && state.owner[i] === seat && siteGap(ctx.map, region, i) < spacing
    const beside = state.relay.up.findIndex((up, i) => up && close(i)), planned = works.find(w => w.type === 'station' && close(w.region))
    const other = beside >= 0 ? beside : planned?.region
    if (other !== undefined) return `${nodes[other].name} 통신소와 ${Math.round(siteGap(ctx.map, region, other))}km 떨어져 있습니다. ${spacing}km 이상 떨어져야 합니다`
  }
  const far = lineReach(ctx, state, seat), list = [...live].filter(s => passes(ctx, state, seat, s))
  if (list.some(s => !lineError(ctx, state, seat, region, s, jam))) return null
  const [near] = list.map(s => ({ s, km: siteGap(ctx.map, region, s) })).sort((a, b) => a.km - b.km)
  return near && near.km <= far ? `한계 ${far}km 안의 이어진 통신소가 산에 가려 보이지 않습니다` : `이어진 통신소가 너무 멉니다${near ? `. 가장 가까운 ${placeOf(ctx, near.s)}까지 ${Math.round(near.km)}km입니다` : ''}`
}

/** 공사 하나를 끝낸다. 할 수 없게 됐으면 false다. */
function complete(ctx, state, seat, work) {
  if (workError(ctx, state, seat, work, true)) return false
  if (work.type === 'link') {
    connect(ctx, state, work.from, work.to, siteGap(ctx.map, work.from, work.to), cable(ctx, work.from, work.to))
    return true
  }
  const { region } = work, links = stationLinks(ctx, state, seat, region)
  state.relay.up[region] = true
  state.relay.ruin[region] = false
  setHarm(state, region, 0)
  for (const { to, km } of links) connect(ctx, state, region, to, km)
  return true
}

/** region에 산 통신소를 세우면 저절로 이어질 곳 [{ to, km, live }]. 이어진 가장 가까운 곳 하나(live)와, 함께 되살아날 끊긴 통신소 모두다. */
export function stationLinks(ctx, state, seat, region) {
  if (!hasRelay(ctx) || !ctx.map.nodes[region]?.peak) return []
  const jam = jammed(ctx, state, seat), { near, far } = net(ctx, state, seat, jam), sees = visible(ctx, state, seat, region, jam).filter(x => passes(ctx, state, seat, x.to))
  const root = sees.find(x => near.has(x.to)) ?? sees.find(x => far.has(x.to))
  return [...(root ? [{ ...root, live: true }] : []), ...sees.filter(x => x.to < count(ctx) && !near.has(x.to) && !far.has(x.to)).map(x => ({ ...x, live: false }))]
}

const landOf = (ctx, set) => [...set].filter(i => !ctx.map.nodes[i].sea)

/** 턴이 시작될 때 앞 턴의 공사를 끝내고 통신망을 추스른다. 사건의 back은 다시 통신이 되는 땅의 수다. */
export function renew(ctx, state, seat, events) {
  if (!hasRelay(ctx)) return
  const s = state.seats[seat], { works } = s
  s.works = []
  settle(ctx, state, seat)
  for (const work of works) {
    const before = commanded(ctx, state, seat), done = complete(ctx, state, seat, work)
    if (done) settle(ctx, state, seat)
    events.push({ type: 'work-end', seat, work, done, back: done ? landOf(ctx, commanded(ctx, state, seat)).filter(i => !before.has(i)).length : 0 })
  }
  joinFresh(ctx, state, seat, works, events)
}

/**
 * 새로 차지한 산 통신소를 이어진 가장 가까운 통신소에 잇는다. 수도까지 이어진 곳이 먼저다. 이은 곳에서 다시 이어 가고, 이을 곳이 없는 것은 끊긴 채로 둔다.
 * 직접 잇기를 정한 통신소는 그 공사를 따른다.
 */
function joinFresh(ctx, state, seat, works, events) {
  const mine = (state.relay.fresh ?? []).filter(i => state.owner[i] === seat)
  if (!mine.length) return
  state.relay.fresh = state.relay.fresh.filter(i => !mine.includes(i))
  let rest = mine.filter(i => state.relay.up[i] && !works.some(w => w.type === 'link' && w.from === i)), joined = 0
  const before = commanded(ctx, state, seat), jam = jammed(ctx, state, seat)
  for (;;) {
    const { near, far } = net(ctx, state, seat, jam)
    rest = rest.filter(i => !near.has(i) && !far.has(i))
    const lines = rest.flatMap(i => {
      const sees = visible(ctx, state, seat, i, jam).filter(x => passes(ctx, state, seat, x.to)), to = sees.find(x => near.has(x.to)) ?? sees.find(x => far.has(x.to))
      return to ? [{ i, ...to, late: near.has(to.to) ? 0 : 1 }] : []
    }).sort((a, b) => a.late - b.late || a.km - b.km || a.i - b.i)
    if (!lines.length) break
    connect(ctx, state, lines[0].i, lines[0].to, lines[0].km)
    joined++
  }
  if (!joined) return
  settle(ctx, state, seat)
  events.push({ type: 'joined', seat, count: joined, back: landOf(ctx, commanded(ctx, state, seat)).filter(i => !before.has(i)).length })
}

/** 상태를 바꾸지 않고 다음 턴이 시작된 뒤를 내다본다. */
function ahead(ctx, state, seat, works) {
  const { relay } = state
  const next = { ...state, relay: { up: [...relay.up], ruin: [...relay.ruin], serve: [...relay.serve], harm: [...relay.harm ?? []], fresh: [...relay.fresh ?? []], circuits: [...relay.circuits] }, seats: state.seats.with(seat, { ...state.seats[seat], works }) }
  renew(ctx, next, seat, [])
  return landOf(ctx, commanded(ctx, next, seat)).length
}

/** 이 공사로 다음 턴에 되살아나는 땅의 수. 공사 없이 저절로 돌아오는 땅은 빼고, 이미 정한 공사와 저절로 이어질 통신소는 넣고 센다. */
export function workGain(ctx, state, seat, work, base = ahead(ctx, state, seat, state.seats[seat].works)) {
  return ahead(ctx, state, seat, [...state.seats[seat].works, work]) - base
}

/** 회선을 놓을 만한 자리. 보이는 곳과 해저 회선의 건너편이다. */
const around = (ctx, a) => [...ctx.relay.sights[a], ...ctx.map.circuits.flatMap(([x, y]) => x === a && cable(ctx, x, y) ? [y] : y === a && cable(ctx, x, y) ? [x] : []).map(to => ({ to, km: siteGap(ctx.map, a, to) }))]

/** from 통신소를 이을 수 있는 곳 [{ to, km, back }]. 많이 되살아나는 순, 같으면 가까운 순이다. */
export function linkTargets(ctx, state, seat, from) {
  if (!hasRelay(ctx) || !ctx.relay.sights[from]) return []
  const list = around(ctx, from).filter(x => !workError(ctx, state, seat, { type: 'link', from, to: x.to })), base = list.length && ahead(ctx, state, seat, state.seats[seat].works)
  return list.map(({ to, km }) => ({ to, km, back: workGain(ctx, state, seat, { type: 'link', from, to }, base) })).sort((a, b) => b.back - a.back || a.km - b.km)
}

/** 지금 할 만한 공사 [{ work, back }]. 많이 되살아나는 순이다. 되살아나는 땅이 없으면 끊긴 통신소를 잇는 일만 남기고, 저절로 이어질 통신소는 뺀다. */
export function worksFor(ctx, state, seat) {
  if (!hasRelay(ctx) || isFree(state, seat) || state.seats[seat].capital === null || state.seats[seat].works.length >= worksCap(ctx, state, seat)) return []
  const n = netOf(ctx, state, seat), mine = holdings(state, seat).filter(i => !ctx.map.nodes[i].sea), held = covered(ctx, state, seat, n.near.union(n.far))
  if (held.size === holdings(state, seat).length && mine.every(i => !state.relay.up[i] || n.near.has(i))) return []
  // 되살릴 땅이 가장 많아 보이는 곳부터 몇 곳만 끝까지 따져 본다.
  const live = n.near.union(n.far), dark = mine.filter(i => !held.has(i)), weight = new Map()
  for (const i of dark) weight.set(state.relay.serve[i], (weight.get(state.relay.serve[i]) ?? 0) + 1)
  const groups = new Map()
  for (const i of mine) if (state.relay.up[i] && !live.has(i) && !groups.has(i)) { const group = n.walk(i), size = [...group].reduce((sum, s) => sum + (weight.get(s) ?? 0), 0); for (const s of group) groups.set(s, size) }
  const guess = i => state.relay.up[i] ? groups.get(i) ?? 0
    : ctx.relay.around[i].filter(x => state.owner[x.to] === seat && !held.has(x.to)).length + ctx.relay.sights[i].reduce((most, x) => Math.max(most, groups.get(x.to) ?? 0), 0)
  const works = mine.filter(i => state.relay.up[i] ? !n.near.has(i) : ctx.map.nodes[i].peak).map(i => ({ i, g: guess(i) })).filter(x => !joining(state, x.i)).filter(x => x.g || state.relay.up[x.i]).sort((a, b) => b.g - a.g).slice(0, 24).flatMap(({ i }) => {
    if (!state.relay.up[i]) return [{ type: 'station', region: i }]
    // 어디에 이어도 되살아나는 땅은 거의 같으므로 가장 가까운 곳만 본다.
    const to = around(ctx, i).find(x => !workError(ctx, state, seat, { type: 'link', from: i, to: x.to }))
    return to ? [{ type: 'link', from: i, to: to.to }] : []
  }).filter(w => w.type === 'link' || !workError(ctx, state, seat, w)).slice(0, 8)
  if (!works.length) return []
  const base = ahead(ctx, state, seat, state.seats[seat].works)
  return works.map(work => ({ work, back: workGain(ctx, state, seat, work, base) })).filter(x => x.back > 0 || x.work.type === 'link').sort((a, b) => b.back - a.back)
}

/**
 * 새로 차지했을 때 통신이 될 땅. now는 바로 통신이 되는 곳이고, soon은 그곳이나 둘레의 산 통신소를 빼앗아 이으면 통신이 되는 곳이다.
 * 통신소를 쓰지 않는 맵이면 null이다.
 */
export function serviceArea(ctx, state, seat) {
  if (!hasRelay(ctx) || isFree(state, seat)) return null
  const jam = jammed(ctx, state, seat), n = net(ctx, state, seat, jam), far = lineReach(ctx, state, seat), now = new Set(), soon = new Set()
  for (const a of n.near.union(n.far)) if (passes(ctx, state, seat, a)) {
    for (const x of ctx.relay.around[a]) now.add(x.to)
    for (const x of ctx.relay.sights[a]) if (x.to < count(ctx) && x.km <= far && state.relay.up[x.to]) for (const y of ctx.relay.around[x.to]) soon.add(y.to)
  }
  return { now, soon }
}

// ── 보여 주기 ───────────────────────────────────────────

/**
 * 한 세력의 통신소 [{ site, region, kind, up, ruin, linked, serves }]. 상대의 것도 똑같이 볼 수 있다.
 * kind는 mountain, capital, standby, corps, wing이다. linked는 이어진 곳(capital, standby)이고 끊겼으면 null이다. serves는 맡은 지역의 수다.
 */
export function stations(ctx, state, seat) {
  if (!hasRelay(ctx)) return []
  const n = netOf(ctx, state, seat), serves = new Map()
  for (const i of holdings(state, seat)) serves.set(state.relay.serve[i], (serves.get(state.relay.serve[i]) ?? 0) + 1)
  return holdings(state, seat).flatMap(i => {
    const kind = baseOf(state, seat, i), row = (site, kind, up) => ({ site, region: i, kind, up, ruin: !up, linked: !up ? null : n.near.has(site) ? 'capital' : n.far.has(site) ? 'standby' : null, serves: serves.get(site) ?? 0 })
    return [...(state.relay.up[i] || state.relay.ruin[i] ? [row(i, 'mountain', state.relay.up[i])] : []), ...(kind ? [row(baseSite(ctx, i), kind, true)] : [])]
  })
}

/** 한 세력의 회선 [{ a, b, km, live }]. live는 전자전에 끊기지 않고 수도나 임시 수도까지 이어졌는지다. */
export function circuits(ctx, state, seat) {
  if (!hasRelay(ctx)) return []
  const jam = jammed(ctx, state, seat), n = net(ctx, state, seat, jam), live = n.near.union(n.far), far = lineReach(ctx, state, seat)
  return state.relay.circuits.filter(([a, b]) => stands(ctx, state, seat, a) && stands(ctx, state, seat, b))
    .map(([a, b, km, sea = false]) => ({ a, b, km, sea, live: live.has(a) && live.has(b) && (sea || km <= (jam.has(regionOf(ctx, a)) || jam.has(regionOf(ctx, b)) ? far / 2 : far)) }))
}

/** 처음 상태. 처음 회선은 맵이 정하고, 없으면 수도에서부터 보이는 가장 가까운 통신소로 이어 간다. */
export function startRelay(ctx) {
  const { nodes } = ctx.map
  return { up: nodes.map(n => !!n.station), ruin: nodes.map(() => false), serve: nodes.map(() => -1), harm: nodes.map(() => 0), circuits: [] }
}
export function startLines(ctx, state) {
  if (!hasRelay(ctx)) return
  const { nodes, circuits: lines } = ctx.map
  for (const [a, b] of lines) if (state.owner[regionOf(ctx, a)] === state.owner[regionOf(ctx, b)]) connect(ctx, state, a, b, siteGap(ctx.map, a, b), cable(ctx, a, b))
  state.seats.forEach((s, seat) => {
    if (s.capital === null) return
    settle(ctx, state, seat)
    while (!lines.length) {
      const n = netOf(ctx, state, seat), jam = jammed(ctx, state, seat)
      const [next] = holdings(state, seat).filter(i => state.relay.up[i] && !n.near.has(i)).flatMap(i => visible(ctx, state, seat, i, jam).filter(x => n.near.has(x.to) && passes(ctx, state, seat, x.to)).slice(0, 1).map(x => ({ i, ...x }))).sort((a, b) => a.km - b.km)
      if (!next) break
      connect(ctx, state, next.i, next.to, next.km)
    }
    settle(ctx, state, seat)
    // 처음에는 지역마다 이어진 것 가운데 가장 가까운 통신소가 맡는다.
    const n = netOf(ctx, state, seat)
    for (const i of holdings(state, seat)) if (!nodes[i].sea) attachRegion(ctx, state, seat, i, n)
  })
}
