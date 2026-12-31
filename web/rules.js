// 편집기에서 바꿀 수 있는 규칙과 입력칸의 이름, 범위

/** 맵 제작자가 자주 바꾸는 규칙. 나머지는 파일에서 고칠 수 있다. */
export const RULES = [
  ['victory.share', '이기는 땅(%)', { percent: true, min: 1, max: 100 }], ['victory.maxRounds', '라운드 제한', { min: 1 }],
  ['start.capitalTroops', '수도의 첫 병력', { min: 1 }], ['start.neutralTroops', '중립 병력', {}], ['start.lateTroops', '후공이 더 받는 병력', {}], ['start.land', '시작할 때 함께 차지하는 거리(km)', {}],
  ['recruit.min', '최소 충원', { min: 1 }], ['recruit.perRegion', '지역마다 충원', { step: 0.01 }], ['recruit.perGrain', '곡창 1등급마다 충원', { step: 0.01 }], ['research.perIndustry', '산업 1등급마다 연구', { step: 0.01 }], ['research.hub', '거점마다 연구 할인(%)', { percent: true, max: 100 }],
  ['march.reach', '내 땅에서 옮기는 칸', { min: 1 }], ['march.garrison', '남기는 병력', { min: 1 }],
  ['air.strike', '한 편대의 병력 피해', { min: 0.5, step: 0.5 }], ['air.range', '편대가 닿는 칸', {}], ['air.refill', '한 턴에 채우는 비행기', {}], ['air.industryPerWing', '비행단마다 필요한 산업', { min: 1 }], ['air.maxWings', '최대 비행단(0은 제한 없음)', {}],
  ['fire.shell', '포격에 쓰는 병력의 피해(%)', { percent: true, min: 1 }], ['fire.missile', '미사일의 병력 피해', { min: 1 }], ['fire.missileRange', '미사일이 닿는 칸', { min: 1 }], ['combat.entrench', '진지의 방어력(배)', { min: 1, step: 0.05 }],
  ['bridge.rebuildTurns', '다리 복구 턴', { min: 1 }], ['relay.serve', '통신소가 맡는 거리(km)', { min: 1 }], ['relay.reach', '회선이 닿는 거리(km)', { min: 1 }], ['relay.spacing', '통신소 사이 간격(km)', {}], ['relay.works', '한 턴 통신 공사', {}], ['relay.strength', '통신소가 견디는 피해', { min: 1 }]
]
