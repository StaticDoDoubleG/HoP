# 한반도 맵의 경계 파일(maps/korea-draft.shape.json)을 만든다. 맵을 고칠 때만 한 번 돌리면 된다.
# 자료: Natural Earth 1:10m Admin 1 (퍼블릭 도메인)
#   https://naturalearth.s3.amazonaws.com/10m_cultural/ne_10m_admin_1_states_provinces.zip
# 사용법: pip install pyshp shapely && python3 tools/korea-shape.py <압축을 푼 폴더>/ne_10m_admin_1_states_provinces
import json, math, sys
from pathlib import Path
import shapefile, shapely
from shapely.geometry import MultiPolygon, Point, box, shape

CODE = {
    'KP-13': 'rason', 'KP-09': 'hambuk', 'KP-10': 'ryanggang', 'KP-08': 'hamnam', 'KP-04': 'jagang', 'KP-03': 'pyongbuk',
    'KP-02': 'pyongnam', 'KP-01': 'pyongyang', 'KP-06': 'hwangbuk', 'KP-05': 'hwangnam', 'KP-07': 'gangwon-n', 'KR-42': 'gangwon-s',
    'KR-11': 'seoul', 'KR-28': 'incheon', 'KR-41': 'gyeonggi', 'KR-43': 'chungbuk', 'KR-44': 'chungnam', 'KR-50': 'sejong',
    'KR-30': 'daejeon', 'KR-45': 'jeonbuk', 'KR-29': 'gwangju', 'KR-46': 'jeonnam', 'KR-47': 'gyeongbuk', 'KR-27': 'daegu',
    'KR-48': 'gyeongnam', 'KR-31': 'ulsan', 'KR-26': 'busan', 'KR-49': 'jeju',
}
WEST, NORTH, SCALE = 124, 43.2, 10
project = lambda lon, lat: ((lon - WEST) * math.cos(math.radians(38)) * SCALE, (NORTH - lat) * SCALE)

def main(source):
    land, around, frame = {}, [], box(110, 27, 141, 50)
    for r in shapefile.Reader(source, encoding='utf-8').iterShapeRecords():
        geom = lambda: shapely.make_valid(shape(r.shape.__geo_interface__))
        if r.record['iso_3166_2'] in CODE: land[CODE[r.record['iso_3166_2']]] = geom()
        elif r.shape.points and box(*r.shape.bbox).intersects(frame): around.append(geom().intersection(frame))

    def cut(new, old, area):  # 자료에 없는 구획을 어림으로 나눈다
        land[new], land[old] = land[old].intersection(area), land[old].difference(area)
    cut('nampo', 'pyongnam', box(124, 38, 125.56, 39.02))
    cut('kaesong', 'hwangbuk', shapely.union_all([box(126.2, 37, 127.1, 38.1), box(126.85, 38, 127.1, 38.14)]))
    # 자료가 경기로 묶은 서해 5도와 강화 쪽 섬은 인천이다.
    parts = list(shapely.get_parts(land['gyeonggi']))
    isles = [p for p in parts if p.centroid.x < 126.55 and p.area < 0.1]
    land['gyeonggi'] = MultiPolygon([p for p in parts if p not in isles])
    land['incheon'] = shapely.union_all([land['incheon'], *isles])

    names = list(land)
    clean = shapely.coverage_simplify(shapely.coverage_clean(list(land.values())), 0.015)
    # 독도는 이 축척에서 점보다 작아 자료에 없다. 자리를 알 수 있게 작은 표시로 넣는다.
    clean[names.index('gyeongbuk')] = shapely.union_all([clean[names.index('gyeongbuk')], Point(131.866, 37.241).buffer(0.03, 2)])
    def rings(geom, least):
        polygons = [p for p in shapely.get_parts(geom) if p.geom_type == 'Polygon' and p.area >= least]
        return [[[round(v, 2) for v in project(*xy)] for xy in ring.coords[:-1]] for p in polygons for ring in [p.exterior, *p.interiors]]
    shapes = {name: rings(geom, 0.0008) for name, geom in zip(names, clean)}
    # 주변 땅은 배경일 뿐이라 거칠게 줄이고, 틈이 보이지 않게 조금 넓혀 한반도 아래에 깐다.
    backdrop = rings(shapely.union_all(around).buffer(0.07).simplify(0.07), 0.05)
    out = Path(__file__).parent.parent / 'maps/korea-draft.shape.json'
    head = {'format': 'hop-shape/1', 'map': 'korea-draft', 'source': 'Natural Earth 1:10m Admin 1 (public domain). 남포·개성의 경계는 어림이다.'}
    body = ',\n'.join(f'    {json.dumps(k)}: {json.dumps(v, separators=(",", ":"))}' for k, v in shapes.items())
    out.write_text('{\n' + ''.join(f'  {json.dumps(k)}: {json.dumps(v, ensure_ascii=False)},\n' for k, v in head.items()) + '  "backdrop": ' + json.dumps(backdrop, separators=(',', ':')) + ',\n  "shapes": {\n' + body + '\n  }\n}\n', encoding='utf-8')
    print({k: sum(map(len, v)) for k, v in shapes.items()}, out.stat().st_size)

if __name__ == '__main__': main(sys.argv[1])
