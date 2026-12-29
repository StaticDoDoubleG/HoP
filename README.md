# HoP

지역과 환경의 특성이 전황을 바꾸는 턴제 점령 전략 게임. 지금은 규칙 엔진의 뼈대만 있고 화면은 없다.

- [설계 문서](docs/DESIGN.md): 넣을 것과 뺄 것, 한 턴의 흐름, 구조, 화면 기준, 정해야 할 것
- [맵 규약](docs/MAP_FORMAT.md): 맵 데이터 형식과 가중치 기준

Node 20 이상이면 설치할 것 없이 실행된다.

```bash
npm test
```

```bash
npm run check-map -- korea-draft
```

```bash
npm run sim -- korea-draft 200 hard,easy,normal,normal,easy
```

| 폴더 | 내용 |
|---|---|
| `maps/` | 맵 데이터. `korea-draft`는 규약 검증용 시도 단위 초안이다 |
| `rules/` | 규칙 숫자. 밸런스는 여기만 고친다 |
| `src/core/` | 규칙 엔진. 화면과 네트워크를 모른다 |
| `src/ai/` | 컴퓨터 세력 |
| `src/host/` | 한 판의 진행자. 단독과 온라인이 함께 쓴다 |
| `tools/` | 맵 검사와 자동 대전 |
