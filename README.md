# HoP

지역과 환경의 특성이 전황을 바꾸는 턴제 점령 전략 게임. 컴퓨터 세력과 겨루는 단독 모드를 해볼 수 있고, 온라인 모드는 아직 없다.

- [설계 문서](docs/DESIGN.md): 넣을 것과 뺄 것, 한 턴의 흐름, 구조, 화면 기준, 정해야 할 것
- [맵 규약](docs/MAP_FORMAT.md): 맵 제작자가 정하는 것과 쓰는 법
- [한반도 맵의 가중치](docs/KOREA_WEIGHTS.md): 시도별 등급과 근거

Node 20.11 이상이면 설치할 것 없이 실행된다. 게임을 하려면 아래를 실행하고 http://localhost:5173 을 연다.

```bash
npm start
```

```bash
npm test
```

```bash
npm run check-map -- korea-draft
```

```bash
npm run sim -- korea-draft 200 hard,easy,normal,normal,easy
```

`--no-tech`, `--no-air`, `--scenario`를 붙이면 시작 전 설정을 바꿔 돌린다.

| 폴더 | 내용 |
|---|---|
| `maps/` | 맵 데이터. `korea-draft`는 첫 검증용 맵이다 |
| `rules/` | 규칙 숫자. 밸런스는 여기만 고친다 |
| `src/core/` | 규칙 엔진. 화면과 네트워크를 모른다 |
| `src/ai/` | 컴퓨터 세력 |
| `src/host/` | 한 판의 진행자. 단독과 온라인이 함께 쓴다 |
| `web/` | 단독 모드 화면. `index.html`에서 시작한다 |
| `tools/` | 맵 검사, 자동 대전, 색과 경계 파일 만들기 |

## 자료의 출처

지도 경계(`maps/korea-draft.shape.json`)는 © OpenStreetMap contributors, Overture Maps Foundation의 자료이며 [ODbL](https://opendatacommons.org/licenses/odbl/)을 따른다.
