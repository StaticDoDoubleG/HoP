# 한반도 맵의 구획을 실제 자료로 만든다. 구획이나 지형 기준을 바꿀 때만 돌린다(약 2분).
#   maps/korea-draft.json        regions, links, bridges만 새로 쓴다. 가중치, 바다, 규칙, 시나리오는 그대로 둔다
#   maps/korea-draft.shape.json  지역과 주변 땅의 경계
# 자료: 남한 시군구·도 경계·해안선·강·도로는 Overture Maps(ODbL), 북한 시군은 FAO GAUL 2024(CC BY 4.0), 높이는 AWS Terrain Tiles
# 사용법: pip install pyarrow shapely pyshp pillow
#         python3 tools/korea-map.py <내려받은 자료를 둘 폴더>
# 돌린 뒤에는 산과 통신소를 다시 계산하도록 tools/korea-relay.py도 돌린다.
import json, math, sys, time, urllib.request, zipfile
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import numpy as np, pyarrow.compute as pc, pyarrow.dataset as ds, pyarrow.fs as fs, pyarrow.parquet as pq, shapely
from shapely.geometry import shape

GAME = Path(__file__).parent.parent / 'maps/korea-draft.json'
OVERTURE = '2026-12-16.0'
GAUL = 'https://storage.googleapis.com/fao-maps-catalog-data/boundaries/GAUL_2024_L2.zip'
TERRAIN = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium'
KOREA = (124, 33, 131.95, 43.1)  # 강, 도로, 높이를 받을 범위(경도, 위도)
FRAME = (112, 27, 142, 50)       # 주변 땅을 그릴 범위
WEST, NORTH, SCALE = 124, 43.2, 10
KM = SCALE / 111.2               # 지도 좌표에서 1km
KM2 = KM ** 2
TILE = 9                         # 높이 자료의 배율. 한 칸이 약 240m다

# 줄이는 굴곡과 빼는 섬. 주변 땅은 한반도에서 멀수록 크게 보일 일이 없으므로 거리(지도 좌표)에 따라 거칠게 한다.
FINE, SPECK = 0.008, 0.01 * KM2                                    # 약 90m, 0.01km²
AROUND = [(8, FINE, 0.05 * KM2), (35, 0.016, 0.3 * KM2), (math.inf, 0.035, 2.5 * KM2)]  # (한반도 둘레에서의 거리, 굴곡, 섬)

# ── 구획 ────────────────────────────────────────────────

ZONE = {
    'KP-13': 'rason', 'KP-09': 'hambuk', 'KP-10': 'ryanggang', 'KP-08': 'hamnam', 'KP-04': 'jagang', 'KP-03': 'pyongbuk', 'KP-02': 'pyongnam',
    'KP-01': 'pyongyang', 'KP-14': 'nampo', 'KP-15': 'kaesong', 'KP-06': 'hwangbuk', 'KP-05': 'hwangnam', 'KP-07': 'gangwon-n',
    'KR-42': 'gangwon-s', 'KR-11': 'seoul', 'KR-28': 'incheon', 'KR-41': 'gyeonggi', 'KR-43': 'chungbuk', 'KR-44': 'chungnam', 'KR-50': 'sejong',
    'KR-30': 'daejeon', 'KR-45': 'jeonbuk', 'KR-47': 'gyeongbuk', 'KR-27': 'daegu', 'KR-48': 'gyeongnam', 'KR-31': 'ulsan', 'KR-26': 'busan', 'KR-49': 'jeju',
    None: 'jeonnam',  # 자료에서는 전남과 광주가 한 구역이다
}
CITY = {'seoul': '서울', 'busan': '부산', 'daegu': '대구', 'incheon': '인천', 'daejeon': '대전', 'ulsan': '울산', 'gwangju': '광주'}  # 구를 합쳐 한 지역으로 만든다
SOUTH_OF_HAN = {'강서구', '양천구', '구로구', '금천구', '영등포구', '동작구', '관악구', '서초구', '강남구', '송파구', '강동구'}  # 서울은 한강으로 나눈다

# GAUL 이름 → 표준어 표기. 같은 이름이 둘이면 도 이름을 붙인다.
NORTH_NAMES = {
    'pyongyang': 'Pyongyang 평양, Kangnam 강남, Kangdong 강동',
    'pyongnam': 'Anju 안주, Hoechang 회창, Jungsan 증산, Kaechon 개천, Maengsan 맹산, Mundok 문덕, Nyongwon 영원, Pukchang 북창, Pyongsong 평성, Pyongwon 평원, Sinyang 신양, Songchon 성천, '
                'Sukchon 숙천, Sunchon 순천, Taedong 대동, Taehung 대흥, Tokchon 덕천, Unsan 은산, Yangdok 양덕',
    'pyongbuk': 'Changsong 창성, Cholsan 철산, Chonma 천마, Jongju 정주, Kujang 구장, Kusong 구성, Kwaksan 곽산, Nyongbyon 영변, Pakchon 박천, Phihyon 피현, Pyokdong 벽동, Ryongchon 용천, Sakju 삭주, '
                'Sindo 신도, Sinuiju 신의주, Sonchon 선천, Taegwan 대관, Thaechon 태천, Tongchang 동창, Tongrim 동림, Uiju 의주, Unjon 운전, Unsan 운산, Yomju 염주, Hyangsan 향산',
    'jagang': 'Chosan 초산, Huichon 희천, Hwaphyong 화평, Janggang 장강, Jasong 자성, Jonchon 전천, Junggang 중강, Kanggye 강계, Kophung 고풍, Manpho 만포, Rangrim 낭림, Ryongrim 용림, Sijung 시중, '
              'Songgan 성간, Songwon 송원, Tongsin 동신, Usi 우시, Wiwon 위원',
    'hwangnam': 'Anak 안악, Chongdan 청단, Haeju 해주, Jaerong 재령, Jangyon 장연, Kangryong 강령, Kwail 과일, Ongjin 옹진, Paechon 배천, Pongchon 봉천, Pyoksong 벽성, Ryongyon 용연, Samchon 삼천, '
                'Sinchon 신천, Sinwon 신원, Songhwa 송화, Thaethan 태탄, Unchon 은천, Unryul 은율, Yonan 연안',
    'hwangbuk': 'Hwangju 황주, Junghwa 중화, Koksan 곡산, Kumchon 금천, Phyongsan 평산, Pongsan 봉산, Rinsan 인산, Sangwon 상원, Sariwon 사리원, Sinkye 신계, Sinphyong 신평, Sohung 서흥, Songrim 송림, '
                'Suan 수안, Thosan 토산, Unpha 은파, Yonsan 연산, Yonthan 연탄',
    'gangwon-n': 'Anbyon 안변, Changdo 창도, Cholwon 철원, Chonnae 천내, Hoeyang 회양, Ichon 이천, Kimhwa 김화, Kosan 고산, Kosong 고성, Kumgang 금강, Munchon 문천, Phangyo 판교, Phyonggang 평강, '
                 'Popdong 법동, Sepho 세포, Thongchon 통천, Wonsan 원산',
    'hamnam': 'Hamhung 함흥, Hamju 함주, Hochon 허천, Hongwon 홍원, Jangjin 장진, Jongphyong 정평, Kowon 고원, Kumya 금야, Pujon 부전, Pukchong 북청, Rakwon 낙원, Riwon 이원, Sinhung 신흥, Sinpho 신포, '
              'Sudong 수동, Tanchon 단천, Toksong 덕성, Yodok 요덕, Yonggwang 영광',
    'hambuk': 'Chongjin 청진, Hoeryong 회령, Hwadae 화대, Kilju 길주, Kim_Chaek 김책, Kyonghung 경흥, Kyongsong 경성, Kyongwon 경원, Musan 무산, Myongchon 명천, Myonggan 명간, Onsong 온성, Orang 어랑, '
              'Puryong 부령, Yonsa 연사',
    'rason': 'Rason 나선',
    'ryanggang': 'Hyesan 혜산, Kabsan 갑산, Kim_Hyong_Gwon 김형권, Kim_Hyong_Jik 김형직, Kim_Jong_Suk 김정숙, Paekam 백암, Phungso 풍서, Pochon 보천, Samjiyon 삼지연, Samsu 삼수, Taehongdan 대홍단, Unhung 운흥',
    'nampo': 'Nampo 남포, Onchon 온천, Ryonggang 용강',
    'kaesong': 'Kaesong 개성, Jangphung 장풍',
}
GAUL_ZONE = {'North Pyongan': 'pyongbuk', 'South Pyongan': 'pyongnam', 'Jagang': 'jagang', 'South Hwanghae': 'hwangnam', 'North Hwanghae': 'hwangbuk', 'Kangwon': 'gangwon-n',
             'South Hamgyong': 'hamnam', 'North Hamgyong': 'hambuk', 'Ryanggang': 'ryanggang', 'Nampo': 'nampo', 'Pyongyang': 'pyongyang'}
INTO = {'Unjong Dist.': 'Pyongyang', 'Chongnam': 'Mundok', 'Tukjang': 'Pukchang', 'Kumho': 'Sinpho City', 'Kangso': 'Nampo City', 'Chollima': 'Nampo City', 'Taean': 'Nampo City'}  # 시·군이 아닌 구역과 지구는 합친다
ISLET = {'sindo': (124.315, 39.962)}  # 황금평. GAUL에 없는 섬이라 어느 군인지 적어 둔다
# 본체와 떨어져 다른 시군에 붙은 조각 중 자료에 그 시군 땅으로 나오지 않는 것은 붙은 쪽에 합친다. 남한은 자료가 정밀하므로 티끌만 해당한다.
STRAY_NORTH, STRAY_SOUTH = 10 * KM2, 0.05 * KM2

# ── 지형 ────────────────────────────────────────────────

RIVERS = {'한강': '한강', '남한강': '남한강', '북한강': '북한강', '임진강': '임진강', '림진강': '임진강', '금강': '금강', '낙동강': '낙동강', '섬진강': '섬진강', '영산강': '영산강',
          '대동강': '대동강', '청천강': '청천강', '례성강': '예성강', '예성강': '예성강'}
HIGHLAND = 600    # 평균 높이가 이보다 높으면 고지(m)
PASS = 600        # 고지가 아닌 두 지역의 경계가 어디나 이보다 높으면 고개(m)
STREAM = {'chonnae popdong'}  # 상류라 강으로 치지 않는 곳
CROSSINGS = [('nampo', 'unryul', '서해갑문'), ('ganghwa', 'gimpo', '강화대교'), ('geoje', 'tongyeong', '거제대교'), ('namhae', 'hadong', '남해대교'), ('namhae', 'sacheon', '창선·삼천포대교'), ('jindo', 'haenam', '진도대교'),
           ('wando', 'haenam', '완도대교'), ('sinan', 'mokpo', '압해대교'), ('sinan', 'muan', '김대중대교'), ('yeosu', 'goheung', '팔영대교'), ('geoje', 'busan', '거가대교')]  # 바다를 건너는 다리

# ── 자료 받기 ───────────────────────────────────────────

def overture(cache, name, path, columns, keep, box):
    file = cache / f'{name}.parquet'
    if not file.exists():
        side = lambda k: pc.field('bbox', k)
        data = ds.dataset(f'overturemaps-us-west-2/release/{OVERTURE}/{path}/', filesystem=fs.S3FileSystem(anonymous=True, region='us-west-2'), format='parquet')
        where = (side('xmin') < box[2]) & (side('xmax') > box[0]) & (side('ymin') < box[3]) & (side('ymax') > box[1]) & keep
        pq.write_table(data.to_table(columns=[*columns, 'names', 'geometry'], filter=where), file)
    rows = pq.read_table(file).to_pylist()
    for r in rows: r['geom'] = project(shapely.make_valid(shapely.from_wkb(r.pop('geometry')))); r['name'] = (r['names'] or {}).get('primary') or ''
    return rows

def gaul(cache):
    import shapefile
    archive = cache / 'gaul.zip'
    if not archive.exists(): urllib.request.urlretrieve(GAUL, archive)
    with zipfile.ZipFile(archive) as z:
        part = lambda ext: z.open(next(n for n in z.namelist() if n.endswith(ext)))
        reader = shapefile.Reader(shp=part('.shp'), dbf=part('.dbf'), encoding='utf-8')
        return [(r.record['gaul2_name'], r.record['gaul1_name'], shapely.make_valid(shape(r.shape.__geo_interface__))) for r in reader.iterShapeRecords() if r.record['iso3_code'] == 'PRK']

class Terrain:
    """AWS Terrain Tiles의 높이. 한 칸이 약 240m다."""
    def __init__(self, cache):
        from PIL import Image
        (cache / 'dem').mkdir(exist_ok=True)
        x0, y0 = self.pixel(KOREA[0], KOREA[3]); x1, y1 = self.pixel(KOREA[2], KOREA[1])
        tiles = [(x, y) for x in range(int(x0) // 256, int(x1) // 256 + 1) for y in range(int(y0) // 256, int(y1) // 256 + 1)]
        def fetch(t):
            file = cache / 'dem' / f'{TILE}-{t[0]}-{t[1]}.png'
            if not file.exists(): file.write_bytes(urllib.request.urlopen(f'{TERRAIN}/{TILE}/{t[0]}/{t[1]}.png', timeout=30).read())
            return np.asarray(Image.open(file).convert('RGB')).astype('f4')
        self.x0, self.y0 = tiles[0][0] * 256, tiles[0][1] * 256
        self.grid = np.zeros(((tiles[-1][1] + 1) * 256 - self.y0, (tiles[-1][0] + 1) * 256 - self.x0), 'f4')
        with ThreadPoolExecutor(16) as pool:
            for (x, y), p in zip(tiles, pool.map(fetch, tiles)):
                self.grid[y * 256 - self.y0:, x * 256 - self.x0:][:256, :256] = p[..., 0] * 256 + p[..., 1] + p[..., 2] / 256 - 32768

    @staticmethod
    def pixel(lon, lat):
        n = 2 ** TILE * 256
        return (np.asarray(lon) + 180) / 360 * n, (1 - np.arcsinh(np.tan(np.radians(lat))) / math.pi) / 2 * n

    def at(self, points):
        """지도 좌표의 높이"""
        lon, lat = points[:, 0] / SCALE / math.cos(math.radians(38)) + WEST, NORTH - points[:, 1] / SCALE
        x, y = self.pixel(lon, lat)
        return self.grid[np.clip(y.astype(int) - self.y0, 0, self.grid.shape[0] - 1), np.clip(x.astype(int) - self.x0, 0, self.grid.shape[1] - 1)]

# ── 도형 ────────────────────────────────────────────────

def project(geom):
    return shapely.transform(geom, lambda p: np.column_stack([(p[:, 0] - WEST) * math.cos(math.radians(38)) * SCALE, (NORTH - p[:, 1]) * SCALE]))

def polygons(geom):
    return shapely.union_all([p for p in shapely.get_parts(geom) if p.geom_type in ('Polygon', 'MultiPolygon')])

def rim(shapes, gap, within=None):
    """도형들의 테두리에 gap 간격으로 찍은 점과, 점마다의 도형 번호"""
    lines = [g.boundary if within is None else shapely.intersection(g.boundary, within) for g in shapes]
    dots = [shapely.get_coordinates(shapely.segmentize(line, gap)) for line in lines]
    points = np.round(np.concatenate(dots), 6)
    _, first = np.unique(points, axis=0, return_index=True)
    return points[first], np.repeat(np.arange(len(shapes)), [len(d) for d in dots])[first]

def share(area, points, owner):
    """area를 가장 가까운 점의 주인에게 나눈다. → {주인: 도형}"""
    cells = shapely.get_parts(shapely.voronoi_polygons(shapely.MultiPoint(points), extend_to=area))
    cell, point = shapely.STRtree(shapely.points(points)).query(cells, predicate='contains')
    return {int(k): polygons(shapely.intersection(area, shapely.union_all(cells[cell[owner[point] == k]]))) for k in np.unique(owner[point])}

def fill(outline, parts):
    """outline을 parts대로 나눈다. 어느 parts에도 없는 곳은 가장 가까운 쪽에 준다."""
    keys, done, out = list(parts), shapely.GeometryCollection(), []
    for g in parts.values():
        g = polygons(shapely.intersection(outline, g))
        out.append(polygons(shapely.difference(g, done))); done = shapely.union(done, g)
    gap = polygons(shapely.difference(outline, done))
    if not gap.is_empty:
        for k, g in share(gap, *rim(out, 0.05)).items(): out[k] = polygons(shapely.union(out[k], g))
    return dict(zip(keys, out))

def rings(geom, least):
    """고리의 목록. 좌표는 소수 셋째 자리(약 11m)까지 적는다."""
    def ring(line):
        out = []
        for p in shapely.get_coordinates(line)[:-1]:
            q = [round(float(v), 3) for v in p]
            if not out or out[-1] != q: out.append(q)
        return out[:-1] if out and out[0] == out[-1] else out
    parts = [p for p in shapely.get_parts(geom) if p.geom_type == 'Polygon' and p.area >= least]
    return [r for p in parts for line in [p.exterior, *p.interiors] if len(r := ring(line)) > 2]

# ── 구획 나누기 ─────────────────────────────────────────

def divide(area, north):
    """지역 id → { name, zone, geom, known, waters }. known은 북한 시군 자료에 나온 땅, waters는 그 시군의 앞바다로 남한만 있다."""
    land, water = [r for r in area if r['class'] == 'land'], [r for r in area if r['class'] == 'maritime']
    outline = {ZONE[r['region']]: r['geom'] for r in land if r['country'] in ('KP', 'KR') and r['subtype'] == 'region'}
    out = {}
    def add(id, name, zone, geom, known=None, waters=None):
        if id in out: id = f'{id}-{zone}'
        assert id not in out, id
        out[id] = {'name': name, 'zone': zone, 'geom': geom, 'known': known, 'waters': waters}

    names = {}
    for zone, text in NORTH_NAMES.items():
        for word in text.split(', '):
            latin, hangul = word.split(' ')
            names[(zone, latin.replace('_', ' '))] = hangul
    own = lambda name, province: {'Kangnam': 'pyongyang', 'Rason City': 'rason', 'Kaesong City': 'kaesong', 'Jangphung': 'kaesong'}.get(name) or GAUL_ZONE[province]
    raw = defaultdict(list)
    for name, province, geom in north:
        target = INTO.get(name, name)
        raw[(own(target, province), target.removesuffix(' City'))].append(project(geom))
    raw = {k: shapely.union_all(v) for k, v in raw.items()}
    assert set(raw) == set(names), set(raw) ^ set(names)
    # 향산은 두 자료의 도가 달라 GAUL을 따른다. 승호는 GAUL에 없고, 황북 안에 있는 평양 땅이 승호다.
    provinces = {k: g for k, g in outline.items() if k in NORTH_NAMES}
    hyangsan = polygons(shapely.intersection(shapely.union(provinces['jagang'], provinces['pyongbuk']), raw[('pyongbuk', 'Hyangsan')]))
    provinces['pyongbuk'], provinces['jagang'] = shapely.union(provinces['pyongbuk'], hyangsan), shapely.difference(provinces['jagang'], hyangsan)
    names[('hwangbuk', 'Sungho')] = '승호'
    raw[('hwangbuk', 'Sungho')] = max(shapely.get_parts(shapely.intersection(provinces['hwangbuk'], shapely.union(raw[('pyongyang', 'Pyongyang')], raw[('pyongyang', 'Kangdong')]))), key=lambda p: p.area)
    for zone, border in provinces.items():
        for name, geom in fill(border, {n: g for (z, n), g in raw.items() if z == zone}).items(): add(name.lower().replace(' ', ''), names[(zone, name)], zone, geom, known=raw[(zone, name)])

    def place(r):
        zone, name = ZONE[r['region']], r['name']
        if zone == 'seoul': return ('seoul-s', '서울 강남', zone) if name in SOUTH_OF_HAN else ('seoul-n', '서울 강북', zone)
        if name.endswith('구'):
            if zone == 'jeonnam': zone = 'gwangju'
            return zone, CITY[zone], zone
        return (dict(r['names']['common'] or []).get('en') or '').lower().removesuffix('-si').removesuffix('-gun'), name[:-1], zone
    south, waters = defaultdict(list), defaultdict(list)
    for rows, kind in ((land, south), (water, waters)):
        for r in rows:
            if r['country'] == 'KR' and r['subtype'] == 'county': kind[place(r)].append(r['geom'])
    south[('sejong', '세종', 'sejong')].append(outline['sejong'])
    for key, parts in sorted(south.items(), key=lambda x: x[0][0] not in CITY): add(*key, shapely.union_all(parts), waters=shapely.union_all(waters[key]) if key in waters else None)
    return out

def shore(ground, regions, sea, abroad):
    """
    행정구역 자료의 해안은 점 사이가 1~2km로 거칠다. 정밀한 해안선(ground)으로 바꾼다.
    새로 생긴 땅은 붙어 있는 지역에, 떨어진 섬은 앞바다의 주인이나 가장 가까운 지역에 준다. → 지역별 도형, 나머지 땅의 목록
    """
    ids, shapes = [*regions, None], [*(r['geom'] for r in regions.values()), abroad]
    tree = shapely.STRtree(ground)
    home = np.unique(tree.query(shapes[:-1] + sea, predicate='intersects')[1])
    pieces = np.array(ground)[home]
    tree = shapely.STRtree(pieces)
    out = {k: [polygons(shapely.intersection(pieces[i], g)) for i in tree.query(g, predicate='intersects')] for k, g in enumerate(shapes)}
    extra = [g for g in shapely.get_parts(shapely.difference(shapely.union_all(pieces), shapely.union_all(shapes))) if g.geom_type == 'Polygon' and g.area > 1e-8]
    points, owner = rim(shapes, 0.03, shapely.box(*shapely.total_bounds(pieces)))
    dots, waters = shapely.STRtree(shapely.points(points)), [k for k, r in enumerate(regions.values()) if r['waters']]
    zones = shapely.STRtree([regions[ids[k]]['waters'] for k in waters])
    (_, first), far = dots.query_nearest(extra, return_distance=True, all_matches=False)
    for g, p, d in zip(extra, first, far):
        touch = np.unique(owner[dots.query(g, predicate='dwithin', distance=0.005)]) if d < 0.005 else []
        if len(touch) > 1:
            close = dots.query(g, predicate='dwithin', distance=0.3)
            for k, part in share(g, points[close], owner[close]).items(): out[k].append(part)
        else:
            off = [] if len(touch) else zones.query(g.representative_point(), predicate='within')
            out[waters[off[0]] if len(off) else owner[p]].append(g)
    fine = [polygons(shapely.union_all(v)) for v in out.values()]
    return dict(zip(regions, fine)), [*np.delete(np.array(ground), home), fine[-1]]

def tidy(shapes, regions):
    """두 자료가 어긋난 자리나 새로 생긴 간척지에서 나온 작은 조각을 붙어 있는 지역에 합친다."""
    ids, zone = list(regions), [r['zone'] for r in regions.values()]
    parts = [(k, p) for k, g in enumerate(shapes) for p in shapely.get_parts(g)]
    main = [max(p.area for p in shapely.get_parts(g)) for g in shapes]
    owner = [next((ids.index(i) for i, at in ISLET.items() if p.area < 50 * KM2 and p.contains(project(shapely.Point(at)))), k) for k, p in parts]
    tree = shapely.STRtree([p for _, p in parts])
    for n in sorted(range(len(parts)), key=lambda n: parts[n][1].area):
        (k, p), r = parts[n], regions[ids[parts[n][0]]]
        if p.area > STRAY_NORTH: break
        if owner[n] != k or p.area == main[k] or r['known'] is None and p.area > STRAY_SOUTH: continue
        if r['known'] is not None and shapely.intersection(p, r['known']).area > p.area / 2: continue
        beside = defaultdict(float)
        for m in tree.query(p, predicate='intersects'):
            if m != n and (r['known'] is None or zone[owner[m]] == zone[k]): beside[owner[m]] += shapely.intersection(p.boundary, parts[m][1].boundary).length
        if beside and max(beside.values()) > 0.02 * KM: owner[n] = max(beside, key=beside.get)
    moved = [(regions[ids[k]]['name'], regions[ids[o]]['name'], round(p.area / KM2, 2)) for (k, p), o in zip(parts, owner) if k != o]
    return [shapely.union_all([p for (_, p), o in zip(parts, owner) if o == k]) for k in range(len(shapes))], moved

# ── 지형과 연결 ─────────────────────────────────────────

def sample(line, gap):
    parts = [p for p in shapely.get_parts(line) if p.geom_type == 'LineString']
    return np.array([c for p in parts for c in shapely.get_coordinates(shapely.line_interpolate_point(p, np.arange(gap / 2, max(p.length, gap), gap).clip(max=p.length)))]).reshape(-1, 2)

def survey(regions, height):
    """표시할 자리와 고지"""
    out = []
    for id, r in regions.items():
        body = max(shapely.get_parts(r['geom']), key=lambda p: p.area)
        x0, y0, x1, y1 = body.bounds
        grid = np.stack(np.meshgrid(np.arange(x0, x1, 0.05), np.arange(y0, y1, 0.05)), -1).reshape(-1, 2)
        spot = shapely.get_coordinates(shapely.maximum_inscribed_circle(body, 0.02))[0]
        row = {'id': id, 'name': r['name'], 'zone': r['zone'], 'at': [round(float(v), 2) for v in spot]}
        if height.at(grid[shapely.contains_xy(body, grid)]).mean() > HIGHLAND: row['highland'] = True
        out.append(row)
    return out

def join(regions, rows, water, road, height, report):
    """맞닿은 지역을 잇고 강, 고개, 다리를 가린다."""
    ids, parts = list(regions), [r['geom'] for r in regions.values()]
    lines = defaultdict(list)
    for r in water:
        if r['name'] in RIVERS and r['geom'].geom_type.endswith('LineString'): lines[RIVERS[r['name']]].append(r['geom'])
    rivers = {k: shapely.union_all(v) for k, v in lines.items()}
    roads, high = shapely.STRtree([r['geom'] for r in road]), {r['id'] for r in rows if r.get('highland')}
    links, bridges = [], []
    for a, b in shapely.STRtree(parts).query(parts, predicate='intersects').T:
        if a >= b: continue
        ends, line = [ids[a], ids[b]], shapely.intersection(parts[a], parts[b])
        pair = '–'.join(regions[i]['name'] for i in ends)
        if line.length < KM: report['너무 짧아 잇지 않음'].append((pair, round(line.length / KM, 2))); continue
        points = sample(line, 0.2 * KM)
        reach = (1.2 if regions[ends[0]]['zone'] in NORTH_NAMES else 0.6) * KM
        along = {k: float((shapely.distance(shapely.points(points), g) < reach).mean()) for k, g in rivers.items()}
        river = max(along, key=along.get)
        if along[river] >= 0.5 and ' '.join(sorted(ends)) not in STREAM:
            links.append([*ends, 'river'])
            over = [road[k]['name'] for k in roads.query(line, predicate='intersects')]
            named = Counter(n for n in over if n.endswith('교'))
            if over: bridges.append({'name': named.most_common(1)[0][0] if named else f'{river} 다리', 'between': ends})
            report['강'].append((pair, river, round(along[river], 2), bridges[-1]['name'] if over else '다리 없음'))
            continue
        saddle = float(np.percentile(height.at(points), 3))
        if saddle > PASS and not high & set(ends): links.append([*ends, 'pass']); report['고개'].append((pair, round(saddle)))
        else: links.append(ends)
    for a, b, name in CROSSINGS:
        links = [x for x in links if {a, b} != set(x[:2])] + [[a, b, 'river']]
        bridges = [x for x in bridges if {a, b} != set(x['between'])] + [{'name': name, 'between': [a, b]}]
    return links, bridges

# ── 쓰기 ────────────────────────────────────────────────

def belt(home):
    """한반도 둘레에서 AROUND의 거리마다 자른 띠. → [(띠, 굴곡, 섬)]"""
    inner, out = None, []
    for reach, bend, speck in AROUND:
        zone = project(shapely.box(*FRAME)) if reach == math.inf else shapely.box(*home).buffer(reach, join_style='mitre')
        out.append((zone if inner is None else shapely.difference(zone, inner), bend, speck)); inner = zone
    return out

def clip(land, zone, least=0):
    """띠 안의 땅. 띠의 끝에 잘려 작아진 조각은 남긴다."""
    tree, land = shapely.STRtree(land), np.array(land)
    land = land[np.sort(tree.query(zone, predicate='intersects'))]
    return polygons(shapely.union_all(shapely.intersection(land[shapely.area(land) >= least], zone)))

def backdrop(near, land, belts, korea):
    """주변 땅. near는 한반도와 함께 이미 줄인 가까운 땅이다. 국경에 틈이 비치지 않도록 한반도 아래로 조금 들여 넣는다."""
    out = [p for p in shapely.get_parts(near) if p.area >= belts[0][2] or p.intersects(belts[1][0])]
    under = [shapely.intersection(shapely.union_all([p for p in out if p.dwithin(g, 0.01)]).buffer(0.03, 1), g) for g in korea if any(p.dwithin(g, 0.01) and p.area > 1 for p in out)]
    for zone, bend, speck in belts[1:]: out.append(shapely.coverage_simplify([clip(land, zone, speck)], bend)[0])
    return shapely.union_all([*out, *under])

def write_shape(shapes, around):
    dump = lambda v: json.dumps(v, ensure_ascii=False, separators=(',', ':'))
    head = {'format': 'hop-shape/1', 'map': 'korea-draft', 'source': f'© OpenStreetMap contributors, Overture Maps Foundation {OVERTURE} (ODbL) · FAO GAUL 2024 (CC BY 4.0)'}
    file = GAME.with_name('korea-draft.shape.json')
    file.write_text('{\n' + ''.join(f'  {dump(k)}: {dump(v)},\n' for k, v in head.items()) + f'  "backdrop": {dump(around)},\n  "shapes": {{\n' + ',\n'.join(f'    {dump(k)}: {dump(v)}' for k, v in shapes.items()) + '\n  }\n}\n', encoding='utf-8')
    print('점', sum(len(r) for s in shapes.values() for r in s), '주변 땅', sum(map(len, around)), '크기', file.stat().st_size)

def write_game(regions, links, bridges):
    """구획만 바꿔 쓴다. 바다와 잇는 연결, 지역에 더 적은 연구 거점과 등급은 손으로 적은 것이라 남긴다. 산과 통신소는 tools/korea-relay.py가 다시 만든다."""
    game = json.loads(GAME.read_text(encoding='utf-8'))
    made, kept = {'id', 'name', 'zone', 'at', 'highland'}, {r['id']: r for r in game['regions']}
    regions = [{**r, **{k: v for k, v in kept.get(r['id'], {}).items() if k not in made}} for r in regions]
    seas = {s['id'] for s in game['seas']}
    game.update(regions=regions, links=links + [x for x in game['links'] if seas & set(x[:2])], bridges=bridges)
    GAME.write_text('{\n  ' + ',\n  '.join(line(k, v)[1] for k, v in game.items()) + '\n}\n', encoding='utf-8')

def line(key, value):
    """맵의 항목 하나를 적을 글. 지역이나 연결은 한 줄에 여러 개씩 적는다. → (항목, 글)"""
    flat = lambda v: json.dumps(v, ensure_ascii=False).replace('{', '{ ').replace('}', ' }')
    per = {'regions': 1, 'links': 6, 'bridges': 2, 'zones': 1, 'seas': 1, 'circuits': 6}.get(key)
    if per: text = '[\n' + ',\n'.join('    ' + ', '.join(map(flat, value[k:k + per])) for k in range(0, len(value), per)) + '\n  ]'
    elif key == 'geo': text = flat(value)
    elif key == 'sights': text = '{\n' + ',\n'.join(f'    "{a}": {{\n' + ',\n'.join(f'      "{k}": {json.dumps(v, separators=(",", ":"))}' for k, v in b.items()) + '\n    }' for a, b in value.items()) + '\n  }'
    else: text = json.dumps(value, ensure_ascii=False, indent=2).replace('\n', '\n  ')
    return key, f'"{key}": {text}'

def step(name, start=[time.time()]):
    print(f'{time.time() - start[0]:5.0f}초  {name}', file=sys.stderr, flush=True)

def main():
    cache = Path(sys.argv[1]); cache.mkdir(parents=True, exist_ok=True)
    f = pc.field
    area = overture(cache, 'divisions', 'theme=divisions/type=division_area', ['country', 'region', 'subtype', 'class'], f('subtype').isin(['region', 'county']) & f('country').isin(['KP', 'KR', 'CN', 'RU', 'JP']), FRAME)
    ground = overture(cache, 'land', 'theme=base/type=land', [], f('class') == 'land', FRAME)
    water = overture(cache, 'river', 'theme=base/type=water', [], f('subtype') == 'river', KOREA)
    road = overture(cache, 'road', 'theme=transportation/type=segment', ['class'], (f('subtype') == 'road') & f('class').isin(['motorway', 'trunk', 'primary', 'secondary']), KOREA)
    height = Terrain(cache)
    step('자료')

    regions = divide(area, gaul(cache))
    step('시군으로 나누기')
    korea = lambda r: r['country'] in ('KP', 'KR')
    near = project(shapely.box(*KOREA)).buffer(10)
    abroad = shapely.union_all([r['geom'] for r in area if not korea(r) and r['subtype'] == 'region' and r['class'] == 'land' and r['geom'].intersects(near)])
    fine, rest = shore([r['geom'] for r in ground], regions, [r['geom'] for r in area if korea(r) and r['class'] == 'maritime' and r['subtype'] == 'region'], abroad)
    step('해안선 맞추기')

    # 한반도와 가까운 땅을 한꺼번에 줄여야 국경이 어긋나지 않는다.
    belts = belt(shapely.total_bounds(list(fine.values())))
    whole = list(shapely.coverage_clean([*fine.values(), clip(rest, belts[0][0])], gap_width=0.01))
    whole[:-1], moved = tidy(whole[:-1], regions)
    whole = shapely.coverage_simplify(whole, FINE)
    for r, g in zip(regions.values(), whole): r['geom'] = g
    step('굴곡 줄이기')

    report = {'붙은 쪽에 합친 조각(km²)': moved, '강': [], '고개': [], '너무 짧아 잇지 않음': []}
    rows = survey(regions, height)
    links, bridges = join(regions, rows, water, road, height, report)
    step('연결 찾기')
    around = backdrop(whole[-1], rest, belts, whole[:-1])
    step('주변 땅')
    write_shape({i: rings(r['geom'], SPECK) for i, r in regions.items()}, rings(around, 0))
    write_game(rows, links, bridges)
    for k, v in report.items(): print(f'\n■ {k} {len(v)}\n  ', '  '.join(map(str, sorted(v, key=str))))
    print('\n지역', len(rows), '연결', dict(Counter(x[2] if len(x) > 2 else 'land' for x in links)), '다리', len(bridges), '고지', sum('highland' in r for r in rows))
    print('시도별', dict(Counter(r['zone'] for r in rows)), '\n같은 이름', [n for n, c in Counter(r['name'] for r in rows).items() if c > 1])

if __name__ == '__main__': main()
