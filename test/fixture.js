// 규칙을 확인하는 작은 맵. 한반도 맵을 고쳐도 규칙 테스트는 흔들리지 않게 따로 둔다.
//
//   beyond ═고개═ plain ── valley ── edge ── far ── depot ── base ── camp ── outpost ── fort
//                   │         │                              (1번 수도)
//      hill(고지) ─ home      bay(얕은 바다) ─ strait(얕은 바다) ─ deep(깊은 바다) ─ cape
//                 ╱   ╲        └ isle
//              port ── town    home과 town 사이는 강이고 다리가 있다. plain과 ford 사이는 다리 없는 강이다.
import { createContext } from '../src/core/game.js'
import { loadRules } from '../tools/load.js'

const region = (id, zone, more) => ({ id, name: id, zone, at: [0, 0], ...more })

export const field = {
  format: 'hop-map/2', id: 'field', rev: 1, name: '시험장',
  zones: [{ id: 'farm', name: '들', grain: 4, industry: 1 }, { id: 'city', name: '도시', grain: 0, industry: 4 }, { id: 'wild', name: '벌판', grain: 1, industry: 1 }],
  regions: [
    region('home', 'wild'), region('hill', 'wild', { highland: true }), region('port', 'city'), region('town', 'city'), region('ford', 'wild'), region('beyond', 'wild'),
    region('plain', 'farm'), region('valley', 'farm'), region('edge', 'wild'), region('far', 'wild'), region('depot', 'wild'),
    region('base', 'wild'), region('camp', 'wild'), region('outpost', 'wild'), region('fort', 'wild'), region('isle', 'wild'), region('cape', 'wild')
  ],
  seas: [
    { id: 'bay', name: 'bay', at: [0, 0], allow: ['submarine'] }, { id: 'strait', name: 'strait', at: [0, 0], allow: ['submarine'] },
    { id: 'deep', name: 'deep', at: [0, 0], allow: ['submarine', 'carrier'] }
  ],
  links: [
    ['home', 'hill'], ['home', 'port'], ['home', 'town', 'river'], ['port', 'town'], ['home', 'plain'], ['plain', 'beyond', 'pass'], ['plain', 'ford', 'river'],
    ['plain', 'valley'], ['valley', 'edge'], ['edge', 'far'], ['far', 'depot'], ['depot', 'base'], ['base', 'camp'], ['camp', 'outpost'], ['outpost', 'fort'],
    ['plain', 'bay'], ['valley', 'bay'], ['valley', 'strait'], ['isle', 'bay'], ['bay', 'strait'], ['strait', 'deep'], ['deep', 'cape']
  ],
  bridges: [{ name: '큰다리', between: ['town', 'home'] }],
  scenarios: [{
    id: 'war', name: '전쟁', rules: { victory: { share: 0.8 } }, bridgesDown: [['home', 'town']],
    factions: [
      { name: '남', color: 'blue', capital: 'home', standby: 'valley', tech: ['signals'], points: 3, holds: { home: 9, plain: 3, valley: 4, bay: 1, isle: 2 } },
      { name: '북', color: 'red', capital: 'base', ban: ['carrier'], holds: { base: 9, camp: 3, depot: 2 } }
    ]
  }]
}

/** 시나리오가 둘인 맵. 두 번째는 세력 수, 수도, 다리의 상태가 첫 번째와 다르다. */
export const wars = { ...field, id: 'wars', scenarios: [...field.scenarios, {
  id: 'truce', name: '휴전', rules: { march: { reach: 2 } },
  factions: [
    { name: '동', color: 'green', capital: 'town', holds: { town: 5, port: 2, bay: 1 } },
    { name: '서', color: 'yellow', capital: 'home', standby: 'hill', tech: ['signals', 'air'], holds: { home: 4, hill: 2 } },
    { name: '북', color: 'red', capital: 'camp', holds: { camp: 3, base: 2 } }
  ]
}] }

export const make = (options, map = field) => createContext({ map, rules: loadRules(), options })
