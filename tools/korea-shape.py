# 한반도 맵의 경계 파일(maps/korea-draft.shape.json)을 만든다. 맵을 고칠 때만 한 번 돌리면 된다.
# 자료: Overture Maps 행정구역(division_area). OpenStreetMap에서 나온 자료라 ODbL이 적용되고 출처를 밝혀야 한다.
# 경계와 해안은 실제 모양 그대로다. 가장 크게 확대해도 1픽셀이 안 되는 굴곡만 줄인다.
# 사용법: pip install pyarrow shapely && python3 tools/korea-shape.py [배포판, 예: 2026-12-16.0]
import json, math, sys
from pathlib import Path
import numpy as np, pyarrow.compute as pc, pyarrow.dataset as ds, pyarrow.fs as fs, shapely

RELEASE = sys.argv[1] if len(sys.argv) > 1 else '2026-12-16.0'
CODE = {
    'KP-13': 'rason', 'KP-09': 'hambuk', 'KP-10': 'ryanggang', 'KP-08': 'hamnam', 'KP-04': 'jagang', 'KP-03': 'pyongbuk',
    'KP-02': 'pyongnam', 'KP-01': 'pyongyang', 'KP-14': 'nampo', 'KP-15': 'kaesong', 'KP-06': 'hwangbuk', 'KP-05': 'hwangnam', 'KP-07': 'gangwon-n',
    'KR-42': 'gangwon-s', 'KR-11': 'seoul', 'KR-28': 'incheon', 'KR-41': 'gyeonggi', 'KR-43': 'chungbuk', 'KR-44': 'chungnam', 'KR-50': 'sejong',
    'KR-30': 'daejeon', 'KR-45': 'jeonbuk', 'KR-47': 'gyeongbuk', 'KR-27': 'daegu', 'KR-48': 'gyeongnam', 'KR-31': 'ulsan', 'KR-26': 'busan', 'KR-49': 'jeju',
}
GWANGJU = {'동구', '서구', '남구', '북구', '광산구'}  # 자료에서는 전남과 한 구역이라 구를 모아 나눈다
FRAME = (112, 27, 142, 50)  # 배경으로 그릴 범위
WEST, NORTH, SCALE = 124, 43.2, 10
FINE, FAR = 0.018, 0.035  # 한반도와 배경에서 줄이는 정도. 1이 약 11km다.
SPECK = 0.0012           # 이보다 작은 섬(약 0.15km²)은 뺀다. 독도는 남긴다.

def project(geom):
    flat = lambda p: np.column_stack([(p[:, 0] - WEST) * math.cos(math.radians(38)) * SCALE, (NORTH - p[:, 1]) * SCALE])
    return shapely.transform(geom, flat)

def main():
    data = ds.dataset(f'overturemaps-us-west-2/release/{RELEASE}/theme=divisions/type=division_area/', filesystem=fs.S3FileSystem(anonymous=True, region='us-west-2'), format='parquet')
    f, side = pc.field, lambda k: pc.field('bbox', k)
    rows = data.to_table(columns=['country', 'region', 'subtype', 'names', 'geometry'], filter=(f('class') == 'land') & f('subtype').isin(['region', 'county'])
        & (side('xmin') < FRAME[2]) & (side('xmax') > FRAME[0]) & (side('ymin') < FRAME[3]) & (side('ymax') > FRAME[1]) & f('country').isin(['KP', 'KR', 'CN', 'RU', 'JP', 'MN'])).to_pylist()
    land, around, districts, joined = {}, [], [], None
    for r in rows:
        geom = shapely.from_wkb(r['geometry'])
        if r['country'] not in ('KP', 'KR'):
            if r['subtype'] == 'region': around.append(shapely.make_valid(shapely.clip_by_rect(geom, *FRAME)))
        elif r['subtype'] == 'region': 
            if r['region'] in CODE: land[CODE[r['region']]] = geom
            else: joined = geom
        elif r['region'] is None and r['names']['primary'] in GWANGJU: districts.append(geom)
    land['gwangju'] = shapely.union_all(districts)
    land['jeonnam'] = shapely.difference(joined, land['gwangju'])

    names = list(land)
    clean = shapely.coverage_simplify(shapely.coverage_clean([project(shapely.make_valid(g)) for g in land.values()]), FINE)
    dokdo = project(shapely.Point(131.866, 37.241)).buffer(0.5)
    def rings(geom, digits=2, least=SPECK):
        parts = [p for p in shapely.get_parts(geom) if p.geom_type == 'Polygon' and (p.area >= least or p.intersects(dokdo))]
        def ring(line):
            out = []
            for p in shapely.get_coordinates(line)[:-1]:
                q = [round(float(v), digits) for v in p]
                if not out or out[-1] != q: out.append(q)
            return out[:-1] if out and out[0] == out[-1] else out
        return [r for p in parts for line in [p.exterior, *p.interiors] if len(r := ring(line)) > 2]
    shapes = {n: rings(g) for n, g in zip(names, clean)}
    # 주변 나라는 국경선에 틈이 비치지 않도록 한반도 아래로 아주 조금 넓힌다.
    behind = shapely.coverage_simplify([shapely.union_all([project(g) for g in around], grid_size=1e-4)], FAR)[0].buffer(0.02, 1)
    backdrop = rings(behind, 2, 0.02)

    dump = lambda v: json.dumps(v, ensure_ascii=False, separators=(',', ':'))
    head = {'format': 'hop-shape/1', 'map': 'korea-draft', 'source': f'© OpenStreetMap contributors, Overture Maps Foundation {RELEASE} (ODbL)'}
    body = ',\n'.join(f'    {dump(k)}: {dump(v)}' for k, v in shapes.items())
    out = Path(__file__).parent.parent / 'maps/korea-draft.shape.json'
    out.write_text('{\n' + ''.join(f'  {dump(k)}: {dump(v)},\n' for k, v in head.items()) + f'  "backdrop": {dump(backdrop)},\n  "shapes": {{\n{body}\n  }}\n}}\n', encoding='utf-8')
    count = lambda v: sum(map(len, v))
    print('한반도', sum(map(count, shapes.values())), '점, 고리', sum(map(len, shapes.values())), '| 배경', count(backdrop), '점 |', out.stat().st_size, '바이트')
    game, by = json.loads((out.parent / 'korea-draft.json').read_text(encoding='utf-8')), dict(zip(names, clean))
    for r in game['regions']:
        if not by[r['id']].contains(shapely.Point(r['at'])): print('표시 위치가 지역 밖', r['id'])
    for a, b, *_ in game['links']:
        if a in by and b in by and by[a].intersection(by[b]).length < 0.3: print('이어졌지만 거의 안 맞닿음', a, b, round(by[a].distance(by[b]), 2))
    linked = {frozenset(l[:2]) for l in game['links']}
    for i, a in enumerate(names):
        for b in names[i + 1:]:
            if frozenset((a, b)) not in linked and (touch := by[a].intersection(by[b]).length) > 0: print('맞닿았지만 연결 없음', a, b, round(touch, 2))

if __name__ == '__main__': main()
