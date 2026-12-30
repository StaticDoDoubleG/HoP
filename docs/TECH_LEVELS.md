# 기술 단계와 비행단

세 부문이 함께 쓰는 규격이다. 다 만들면 내용을 `MAP_FORMAT.md`와 `DESIGN.md`로 옮기고 이 파일은 지운다.

목표
- 연구에 단계를 둔다. 기갑을 비롯한 모든 기술이 같다.
- 비행단을 3개로 묶지 않는다. 산업과 공군 단계에 따라 늘어난다.
- 샌드박스에는 비행단과 연구의 제한이 없다.

실제 자료: 우리 공군 전투비행단은 9개(광주 1, 원주 8, 수원 10, 대구 11, 예천 16, 청주 17, 강릉 18, 충주 19, 서산 20). 3훈련, 5공중기동, 15특수임무, 39정찰을 더하면 13개다. 군산의 38은 비행단이 아니라 전투비행전대다.

## 이름
게임의 '비행대'는 모두 '비행단'으로 바꾼다. 코드 이름(wing)은 그대로 둔다.

## 규칙 `rules.tech` (format은 `hop-rules/3`)
기술마다 `cost` 하나 대신 단계 목록 `levels`를 둔다. n번째 항목이 n단계다. 효과 숫자는 단계 안에 적고 `combat`에 있던 `armor`, `artilleryOnHighland`, `airMax`, `carrier`는 없앤다. `needs`, `holdHighland`는 1단계를 연구할 때만 본다. 2단계부터는 앞 단계만 있으면 된다.

```json
"signals":   { "name": "통신",       "needs": [], "levels": [{ "cost": 6 }, { "cost": 10, "ops": 1 }, { "cost": 16, "ops": 2 }] },
"artillery": { "name": "화력",       "needs": [], "levels": [{ "cost": 8, "highland": 1.25 }, { "cost": 12, "highland": 1.4, "power": 1.1 }, { "cost": 18, "highland": 1.6, "power": 1.2 }] },
"armor":     { "name": "기갑",       "needs": [], "levels": [{ "cost": 10, "power": 1.25 }, { "cost": 14, "power": 1.4 }, { "cost": 20, "power": 1.6 }] },
"air":       { "name": "공군",       "needs": ["signals"], "levels": [{ "cost": 14, "wings": 3, "support": 2 }, { "cost": 18, "wings": 6, "support": 3, "range": 1 }, { "cost": 24, "wings": 0, "support": 4, "range": 2 }] },
"network":   { "name": "지휘 통신망", "needs": ["signals"], "holdHighland": 1, "levels": [{ "cost": 10, "afterFall": 3 }, { "cost": 14, "free": 1 }] },
"carrier":   { "name": "항모전단",    "needs": ["air"], "levels": [{ "cost": 12, "sea": 1.25 }, { "cost": 16, "sea": 1.5 }, { "cost": 22, "sea": 2 }] }
```

| 항목 | 뜻 |
|---|---|
| `ops` | 한 턴 작전 횟수에 더하는 수 |
| `power` | 지상 전투력 배수 |
| `highland` | 고지에 있는 부대의 전투력 배수 |
| `wings` | 이 단계에서 둘 수 있는 비행단 수. 0이면 산업이 허락하는 만큼 |
| `support` | 한 전투를 함께 도울 수 있는 비행단 수. 0이면 제한 없음 |
| `range` | `air.range`에 더하는 칸 |
| `afterFall` | 수도를 옮긴 뒤 통제하는 칸에 더하는 수 |
| `free` | 1이면 수도를 잃거나 길이 끊겨도 모두 통제한다 |
| `sea` | 깊은 바다에서의 전투력 배수 |

숫자는 기능 보강 부문이 재 보고 바꿔도 된다. 항목 이름과 뜻은 바꾸지 않는다. 단계 수는 맵 제작자가 `levels`를 통째로 바꿔 정한다. 1~5단계.

비행단 수 = min(단계의 `wings`, 1 + 내림(통제하는 산업 합 / `air.industryPerWing`)), 그리고 `air.maxWings`(맵 전체 상한). 0은 모두 '제한 없음'. `air.maxWings`의 기본값은 0으로 바꾼다. 한반도 맵은 `industryPerWing`을 65로 해서, 남한 땅을 모두 가지고 3단계까지 연구하면 9개가 된다(지금 산업 합: 남한 555, 북한 331, 전체 886).

## 맵의 시작 기술 `factions[].tech`
예전 목록 `["armor"]`는 모두 1단계라는 뜻으로 계속 받는다. 단계를 적으려면 `{ "armor": 2, "signals": 1 }`. `src/core/map.js`의 `startTech(faction)`이 어느 쪽이든 `{ 기술: 단계 }`로 돌려준다.

## 상태와 명령 (`hop-state/3`)
- `seats[i].tech`는 `{ 기술: 단계 }`. 없는 기술은 0단계다. `level(state, seat, tech)`가 단계를, `effect(ctx, state, seat, tech, 항목, 없을 때 값)`이 효과 값을 돌려준다. 둘 다 `src/core/game.js`에서 내보낸다. `has`, `can`은 1단계 이상인지로 그대로 쓴다. 기술을 끈 판에서 공군은 마지막 단계로 본다. 나머지는 지금처럼 보너스가 없다.
- 형식이 다른 저장은 이어하지 않는다(오류로 멈추지 말고 이어하기를 숨긴다).
- 연구: `{ type: 'research', tech }`는 다음 단계를 연구한다. 이벤트는 `{ type: 'research', seat, tech, level }`. `researchError(ctx, state, seat, tech)`는 다음 단계 기준이고, 마지막 단계면 '끝까지 연구한 기술입니다'.
- 비행단: `{ type: 'air', from, to, count }`. `from`은 지금 기지의 번호, 대기 중인 것은 null. `to`는 옮길 곳. 한 비행단은 한 턴에 한 번만 옮긴다. `wingsAt(state, seat, i)`가 `{ all, ready }`(그곳에 있는 수, 이번 턴에 옮길 수 있는 수)를 돌려주고 i가 null이면 대기 중인 수다. 이벤트는 `{ type: 'air', seat, from, to, count }`.
- 샌드박스: 비행단과 연구에 제한이 없다.
  - `{ type: 'wings', region, count }`로 그곳의 비행단 수를 바로 정한다(0~99). 공군 연구나 산업이 없어도 된다. 내 지역과, 맵이 항모를 허용한 내 바다에 둘 수 있다. 한 전투를 돕는 수의 제한도 없다. 정한 수가 다음 턴에 줄어들면 안 된다. `canWing(ctx, state, seat, i)`로 둘 수 있는지 묻는다.
  - `{ type: 'research', tech, level }`로 0단계부터 마지막 단계까지 바로 정한다. 앞선 기술이 없어도 된다.
  - 맵이나 시나리오의 금지(`ban`)도 샌드박스로 하는 자리에는 적용하지 않는다. 시작 설정에서 공군을 끈 판에서만 비행단을 둘 수 없다.

## 화면
- 비행단은 하나씩 고르지 않는다. 내 지역을 고르면 '비행단' 칩 하나가 나오고, 대기 중인 것을 여기로 부르거나 이곳의 것을 다른 곳으로 옮길 수를 정한다. 비행단이 9개여도 칩이 늘어나면 안 된다. 샌드박스에서는 '병력 바꾸기'처럼 수를 바로 정한다.
- 지도에서는 비행단 표시 옆에 수를 쓴다(둘 이상일 때).
- 연구 화면은 기술마다 한 줄. 지금 단계와 다음 단계에서 달라지는 점, 비용을 보여 준다. 줄이 늘어나지 않게 한다.
- 금지된 기술에는 "이 시나리오에서는 쓸 수 없습니다"처럼 까닭을 적는다. "불가"만 쓰지 않는다.
- 편집기의 시작 기술도 단계를 고를 수 있게 한다.

## 부문

| 부문 | 맡는 파일 |
|---|---|
| 기능 보강 | `src/core/game.js`, `src/ai/`, `src/host/`, `rules/`, `maps/korea-draft.json`, `tools/sim.js`, `test/game.test.js`, `test/host.test.js` |
| 맵 공통 규약 | `src/core/map.js`, `web/edit.js`, `web/geo.js`, `web/library.js`, `web/pack.js`, `web/geometry.js`, `tools/`의 나머지, `docs/`, `README.md`, `test/map.test.js`, `test/edit.test.js`, `test/fixture.js` |
| 디자인 | `index.html`, `web/`의 나머지, `test/web.test.js` |

순서
1. 기능 보강이 규칙 파일, 엔진, AI를 바꾸고, 그 때문에 깨지는 다른 부문의 파일도 돌아갈 만큼만 고쳐 한 번에 올린다. `main`은 언제나 돌아가야 한다.
2. 그동안 맵 공통 규약과 디자인은 이 규격을 보고 자기 부문을 만들어 두었다가, 1이 올라오면 그 위에 맞춰 올린다.
3. 세 부문이 끝나면 합쳐서 검사한다.
