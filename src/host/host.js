// 게임 한 판의 진행자. 단독 모드에서는 브라우저 안에서, 온라인 모드에서는 서버에서 같은 코드가 돈다.
//
// 참가자 → Host : { t: 'cmd', seq, cmd }
// Host → 참가자 : { t: 'sync', seq, seat, view }            접속·재접속
//                 { t: 'events', seq, events, view }        상태가 바뀔 때마다 모두에게
//                 { t: 'reject', seq, reason }              잘못된 명령을 낸 사람에게만
// seq는 상태 번호다. 옛 화면을 보고 낸 명령(두 번 누르기, 지연)은 번호가 달라 거절된다.
import { FORMAT, apply, createContext, createGame, viewFor } from '../core/game.js'
import { decide } from '../ai/ai.js'
import { next } from '../ai/rng.js'

export class Host {
  /**
   * seats: ['human', 'idle' | 'easy' | 'normal' | 'hard', ...]. 시나리오를 켜면 시나리오의 세력 수와 같아야 한다.
   * options: { tech, air, scenario, first, sandbox }. seed는 AI의 판단에만 쓰인다.
   */
  constructor({ map, rules, seats, seed = 1, options, saved }) {
    this.ctx = createContext({ map, rules, options: saved ? saved.state.options : options })
    this.links = new Map()
    if (saved) {
      if (saved.state.format !== FORMAT || saved.state.map !== `${map.id}@${map.rev}` || saved.state.rules !== rules.id) throw new Error('맵이나 규칙이 바뀌어 이어할 수 없습니다')
      Object.assign(this, structuredClone(saved))
      this.state.options = this.ctx.options // 전에 저장한 판에 없던 설정은 기본값으로 채운다
    } else {
      this.seats = [...seats]
      this.seq = 0
      this.ai = { rng: (seed ^ 0x5bd1e995) >>> 0, salt: seed >>> 0 }
      this.state = createGame(this.ctx, { seats: seats.length })
    }
  }

  save() {
    return structuredClone({ seats: this.seats, seq: this.seq, ai: this.ai, state: this.state })
  }

  join(seat, send) {
    this.links.set(seat, send)
    send({ t: 'sync', seq: this.seq, seat, view: viewFor(this.state, seat) })
  }

  /** 접속이 끊긴 자리를 AI가 이어받거나 돌려줄 때 */
  setSeat(seat, kind) { this.seats[seat] = kind }

  receive(seat, msg) {
    const reject = reason => this.links.get(seat)?.({ t: 'reject', seq: this.seq, reason })
    if (msg?.t !== 'cmd') return reject('알 수 없는 메시지입니다')
    if (this.seats[seat] !== 'human') return reject('컴퓨터가 맡은 자리입니다')
    if (msg.seq !== this.seq) return reject('화면이 최신 상태가 아닙니다')
    const error = this.#run(seat, msg.cmd)
    if (error) reject(error)
  }

  /** AI 차례면 명령 하나를 실행하고 true. 속도는 부르는 쪽(화면·서버)이 정한다. */
  tick() {
    const { turn, phase } = this.state
    if (phase === 'over' || this.seats[turn] === 'human') return false
    const cmd = decide(this.ctx, viewFor(this.state, turn), turn, this.seats[turn], () => next(this.ai), this.ai.salt)
    const error = this.#run(turn, cmd)
    if (error) throw new Error(`AI가 잘못된 명령을 냄: ${error} ${JSON.stringify(cmd)}`)
    return true
  }

  #run(seat, cmd) {
    const { error, state, events } = apply(this.ctx, this.state, seat, cmd)
    if (error) return error
    this.state = state
    this.seq++
    for (const [to, send] of this.links) send({ t: 'events', seq: this.seq, events, view: viewFor(state, to) })
  }
}
