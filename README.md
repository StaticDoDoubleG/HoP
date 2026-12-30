# HoP

지역의 특성이 전황을 바꾸는 턴제 점령 게임입니다. 한반도 시군 341곳에서 컴퓨터 세력과 겨루는 단독 모드를 할 수 있고, 온라인 모드는 아직 없습니다. 맵을 직접 고치고 파일 하나로 주고받을 수 있습니다.

## 실행

Node 20.11 이상이 필요합니다. 따로 설치할 것은 없습니다.

```bash
npm start
```

http://localhost:5173 을 열면 됩니다.

## 문서

- [설계](docs/DESIGN.md): 규칙, 구조, 화면, 앞으로 정할 것
- [맵 규약](docs/MAP_FORMAT.md): 맵 만드는 법, 맵 편집기, 단일 파일
- [한반도 맵의 가중치](docs/KOREA_WEIGHTS.md): 시도별 등급과 근거

## 폴더

| 폴더 | 내용 |
|---|---|
| `maps/` | 맵과 경계 파일. `korea-draft`가 첫 검증용 맵입니다 |
| `rules/` | 규칙의 기본 숫자. 맵마다 필요한 것만 바꿔 씁니다 |
| `src/core/` | 규칙 엔진 |
| `src/ai/` | 컴퓨터 세력 |
| `src/host/` | 한 판을 진행하는 부분. 단독과 온라인이 함께 씁니다 |
| `web/` | 화면과 맵 편집기 |
| `tools/` | 맵 검사와 묶기, 자동 대전, 한반도 지도 만들기 |

## 검사

```bash
npm test
```

```bash
npm run check-map -- korea-draft
```

자동 대전은 맵, 판 수, 난이도 순서로 적습니다. `--no-tech`, `--no-air`, `--scenario`, `--first=1`(먼저 움직일 자리, 0부터)로 시작 설정을 바꿀 수 있습니다.

```bash
npm run sim -- korea-draft 50 hard,easy,normal,normal,easy
```

## 자료와 글꼴

- 지도: © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, [Overture Maps Foundation](https://overturemaps.org) ([ODbL](https://opendatacommons.org/licenses/odbl/)). 북한의 시군 경계는 FAO GAUL 2024([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)). `maps/korea-draft.shape.json`에는 ODbL이 적용됩니다.
- 글꼴: Google Sans Flex, Noto Sans KR ([SIL OFL 1.1](https://openfontlicense.org)). 전문은 `web/fonts/`의 각 폴더에 있습니다.
- 아이콘: Material Symbols (Apache 2.0)
- 화면의 배색과 규격은 [Directive](https://nveloper.github.io/Directive/)를 참고했습니다.
