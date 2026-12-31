# 한반도 맵의 산, 가시거리, 처음 통신소와 회선을 지형으로 계산한다. tools/korea-map.py로 구획을 바꿨거나 통신소 기준을 바꿀 때 돌린다(약 1분).
#   maps/korea-draft.json  geo, regions의 peak와 station, circuits, sights만 새로 쓴다
# 자료: 높이는 AWS Terrain Tiles, 산의 이름은 Overture Maps(ODbL). 통신소는 실제 위치를 조사한 것이 아니라 지형에서 골랐다.
# 사용법: pip install pyarrow shapely pyshp pillow scipy
#         python3 tools/korea-relay.py <내려받은 자료를 둘 폴더>
import importlib.util, json, math, re, sys, time
from pathlib import Path
import numpy as np, shapely
from scipy.ndimage import minimum_filter

spec = importlib.util.spec_from_file_location('korea_map', Path(__file__).with_name('korea-map.py'))
base = importlib.util.module_from_spec(spec); spec.loader.exec_module(base)
GAME, SHAPE = base.GAME, base.GAME.with_name('korea-draft.shape.json')
GEO = {'west': base.WEST, 'north': base.NORTH, 'scale': base.SCALE, 'wide': round(math.cos(math.radians(38)), 6)}

TILE = 10                  # 높이 자료의 배율. 한 칸이 약 120m다
SPIKE, THORN = 500, 160   # 둘레 11칸의 가운뎃값보다, 또는 둘레 5칸에서 여섯째로 높은 곳보다 이만큼 높으면 잘못 솟은 칸으로 본다(m)
RANGE = 110                # 서로 보이는지 따질 거리(km). 회선의 한계 80km에 연구로 늘릴 몫을 더했다
SERVE, SPACING, REACH = 45, 25, 80  # 통신소가 맡는 거리, 통신소의 간격, 회선의 한계(km)
MAST, GHZ = 30, 7          # 안테나 높이(m), 전파의 주파수
LOW = 250                  # 통신소를 두는 산의 최소 높이(m)
BRANCH = 3                 # 통신소 하나를 잃을 때 이보다 많은 통신소가 함께 떨어지면 다른 길을 더한다
FRONT = ['cheorwon', 'gapyeong', 'yangpyeong', 'paju']  # 남한 전방에 꼭 두는 곳. 대성산, 화악산, 용문산, 감악산
SUBSEA = ['seogwipo', 'ulleung']  # 전파가 닿지 않는 섬. 가장 가까운 통신소와 해저 회선으로 잇는다

# ── 거리와 가시거리 ─────────────────────────────────────

def km(a, b):
    """(경도, 위도) 두 곳의 거리"""
    (x, p), (y, q) = np.radians(a[..., :2]).T, np.radians(b[..., :2]).T
    return 12742 * np.arcsin(np.sqrt(np.sin((q - p) / 2) ** 2 + np.cos(p) * np.cos(q) * np.sin((y - x) / 2) ** 2))

def globe(points):
    """지도 좌표 → (경도, 위도)"""
    return np.column_stack([points[:, 0] / GEO['scale'] / GEO['wide'] + GEO['west'], GEO['north'] - points[:, 1] / GEO['scale']])

class Relief(base.Terrain):
    """잘못 솟은 칸을 고친 높이"""
    def __init__(self, cache):
        base.TILE = TILE
        super().__init__(cache)
        self.fixed = self.mend(11, 60, SPIKE)
        while (n := self.mend(5, 5, THORN)): self.fixed += n  # 여러 칸이 뭉쳐 솟은 곳은 바깥부터 깎인다
    def mend(self, size, rank, limit):
        """둘레 size칸 가운데 rank번째로 높은 다른 칸보다 limit 넘게 높은 칸을 둘레의 가운뎃값으로 바꾼다."""
        half = size // 2; y, x = np.nonzero(self.grid - minimum_filter(self.grid, size) > limit)  # 줄 세우기는 느리므로 가파른 곳만 잰다
        inside = (y >= half) & (x >= half) & (y < self.grid.shape[0] - half) & (x < self.grid.shape[1] - half); y, x = y[inside], x[inside]
        view, parts = np.lib.stride_tricks.sliding_window_view(self.grid, (size, size)), 1 + len(x) // 50000
        near = np.concatenate([np.sort(view[b - half, a - half].reshape(len(a), -1))[:, [-1 - rank, size * size // 2]] for a, b in zip(np.array_split(x, parts), np.array_split(y, parts))])
        wrong = self.grid[y, x] - near[:, 0] > limit
        self.grid[y[wrong], x[wrong]] = near[wrong, 1]
        return int(wrong.sum())
    def on(self, lon, lat):
        x, y = self.pixel(lon, lat)
        return self.grid[np.clip(y.astype(int) - self.y0, 0, self.grid.shape[0] - 1), np.clip(x.astype(int) - self.x0, 0, self.grid.shape[1] - 1)]

def margin(ground, a, b):
    """
    두 자리 (경도, 위도, 높이)를 잇는 전파의 여유(m). 0보다 크면 보인다.
    지구의 곡률은 유효 반지름 4/3배로, 전파가 지날 자리는 첫째 프레넬 영역의 60%로 잡는다. 양 끝 500m는 따지지 않는다.
    """
    d = float(km(a, b)); t = np.linspace(0, 1, max(8, int(d / 0.1)) + 1)[1:-1]
    land = ground.on(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t); d1, d2 = d * t, d * (1 - t)
    clear = (a[2] + MAST) * (1 - t) + (b[2] + MAST) * t - land - d1 * d2 / 17 - 0.6 * 17.3 * np.sqrt(d1 * d2 / (GHZ * d))
    return float(np.where((d1 < 0.5) | (d2 < 0.5), 999, clear).min())

# ── 산 ──────────────────────────────────────────────────

def summits(regions, shapes, ground):
    """지역마다 가장 높은 칸 (경도, 위도, 높이)"""
    out = []
    for r in regions:
        body = shapely.Polygon()
        for ring in shapes[r['id']]: body = shapely.symmetric_difference(body, shapely.make_valid(shapely.Polygon(ring)))
        x0, y0, x1, y1 = body.bounds; best = None
        shapely.prepare(body)
        for y in np.array_split(np.arange(y0, y1, 0.011), max(1, int((y1 - y0) / 1))):
            grid = np.stack(np.meshgrid(np.arange(x0, x1, 0.011), y), -1).reshape(-1, 2)
            grid = grid[shapely.contains_xy(body, grid)]
            if len(grid):
                h = ground.on(*globe(grid).T); k = int(h.argmax())
                if best is None or h[k] > best[1]: best = (grid[k], h[k])
        out.append([*globe(best[0][None])[0], best[1]])
    return np.array(out, 'f8')

def label(name):
    """'화악산 상봉', '북한산(백운대)', '도봉산자운봉'처럼 나뉜 봉우리는 산 이름만 쓴다. 산 이름으로 보이지 않으면 비운다."""
    name = re.sub(r'\s*\(.*?\)', '', name).strip()
    name = name.split(' ')[0]
    whole = re.match(r'(\S{2,4}산)\S*[봉대]$', name)
    name = whole[1] if whole else name
    return name if re.search('[산봉대악령]$', name) else None

def christen(tops, peaks, ground):
    """산의 이름과 높이. 1.6km 안에 이름 있는 봉우리가 없으면 이름은 비우고 자료의 높이만 적는다."""
    peaks = [p for p in peaks if re.search('[가-힣]', p['name']) and not re.fullmatch(r'[\d.\s]*[mM]?\s*(고지|봉)?', p['name'])]
    spots = globe(np.array([shapely.get_coordinates(p['geom'].centroid)[0] for p in peaks])); high = ground.on(*spots.T); out = []
    for top in tops:
        d = km(np.broadcast_to(top[:2], spots.shape), spots); near = np.flatnonzero(d < 1.6)
        if not len(near): out.append((None, round(float(top[2])))); continue
        k = near[int(np.argmax(high[near] - 150 * d[near]))]; known = peaks[k]['elevation']
        out.append((label(peaks[k]['name']), known if known and abs(known - top[2]) < 80 else round(float(top[2]))))
    return out

# ── 보이는 곳과 회선 ────────────────────────────────────

def views(tops, seats, ground):
    """서로 보이는 쌍과 거리. → {(산, 산)}, {(지역의 자리, 산)}"""
    see = lambda froms, half: {(i, j): float(d) for i, a in enumerate(froms) for j, d in enumerate(km(np.broadcast_to(a, tops.shape), tops)) if d <= RANGE and (not half or i < j) and (d < 1 or margin(ground, a, tops[j]) > 0)}
    low = see(seats, False)
    # 표시 위치는 부대의 실제 자리가 아니다. 부대는 제 지역의 산이 보이는 곳에 있다고 본다.
    for i, a in enumerate(seats): low.setdefault((i, i), float(km(a, tops[i])))
    return see(tops, True), dict(sorted(low.items()))

def reached(links, start, dead=None):
    seen, queue = {start}, [start]
    for u in queue:
        for a, b in links:
            v = b if a == u else a if b == u else None
            if v is not None and v not in seen and v != dead: seen.add(v); queue.append(v)
    return seen

def plan(land, capital, units, fixed, tops, seats, peaks, low):
    """
    수도에서 보이는 산으로 넓혀 가며 아직 맡지 못한 지역을 많이 맡고 높은 산부터 통신소를 둔다. 수도는 'cap'으로 적는다.
    units는 임시 수도, 군단, 비행단이 있는 지역이다. 여기서 보이는 통신소가 없으면 보이는 산에 하나 더 둔다.
    → 통신소, 회선, 끝내 맡지 못한 지역
    """
    gap = lambda i, j: float(km(tops[i], tops[j])); serve = {j: {i for i in land if km(seats[i], tops[j]) <= SERVE or i == j} for j in land}
    wide = {j: {i for i in land if km(seats[i], tops[j]) <= SERVE + REACH * 0.7} for j in land}
    far = lambda a, b: low.get((capital, a), 999) if b == 'cap' else low.get((capital, b), 999) if a == 'cap' else peaks.get((min(a, b), max(a, b)), 999)
    spots, posts, links, left = [j for j in land if tops[j][2] >= LOW], [], [], set(land)
    while left:
        open_ = [j for j in spots if j not in posts and all(gap(j, t) >= SPACING for t in posts) and min(far(j, t) for t in ['cap', *posts]) <= REACH]
        worth = {j: len(left & serve[j]) + 0.08 * len(left & wide[j]) for j in open_}  # 아직 맡지 못한 쪽으로 나아가는 산을 조금 더 친다
        blind = [u for u in units if not any(low.get((u, t), 999) <= REACH for t in posts)]
        worth = {j: w + tops[j][2] / 700 + (30 if j in fixed else 0) + 8 * sum(low.get((u, j), 999) <= REACH for u in blind) for j, w in worth.items() if w > 0.3}
        if not worth: break
        j = max(worth, key=worth.get)
        links.append((j, min(['cap', *posts], key=lambda t: far(j, t) - (15 if t == 'cap' else 0) + (999 if far(j, t) > REACH else 0)))); posts.append(j); left -= serve[j]
    for u in units:
        if any(low.get((u, t), 999) <= REACH for t in posts): continue
        near = [j for j in land if j not in posts and tops[j][2] >= LOW and low.get((u, j), 999) <= REACH and all(gap(j, t) >= SPACING for t in posts) and min(far(j, t) for t in posts) <= REACH]
        if near: j = max(near, key=lambda j: tops[j][2]); links.append((j, min(posts, key=lambda t: far(j, t)))); posts.append(j); fixed = [*fixed, j]
    while True:  # 맡는 데도 잇는 데도 쓰이지 않는 끝 통신소는 뺀다
        idle = [s for s in posts if s not in fixed and sum(s in l for l in links) == 1 and all(low.get((u, s), 999) > REACH or any(low.get((u, t), 999) <= REACH for t in posts if t != s) for u in units) and all(any(i in serve[t] for t in posts if t != s) for i in serve[s])]
        if not idle: break
        s = min(idle, key=lambda s: tops[s][2]); posts.remove(s); links = [l for l in links if s not in l]
    while True:  # 하나를 잃을 때 크게 떨어지는 가지에는 가장 가까운 다른 길을 더한다. 길이 없으면 사이에 통신소를 하나 더 둔다
        found, stuck = [], []
        for s in posts:
            alive = reached(links, 'cap', s); off = set(posts) - alive - {s}
            while off:
                part = reached(links, next(iter(off)), s); off -= part
                if len(part) <= BRANCH: continue
                ways = [(far(a, b), a, b) for a in part for b in alive if far(a, b) <= REACH]
                if ways: found.append((len(part), min(ways, key=lambda w: w[0])[1:])); continue
                near = lambda j, group: min((far(j, t), str(t), t) for t in group)
                mids = [(near(j, part), near(j, alive), j) for j in spots if j not in posts and all(gap(j, t) >= SPACING for t in posts)]
                mids = [(a[0] + b[0], j, a[2], b[2]) for a, b, j in mids if max(a[0], b[0]) <= REACH]
                if mids: stuck.append((len(part), min(mids)[1:]))
        if found: links.append(max(found, key=lambda x: x[0])[1])
        elif stuck: _, (j, a, b) = max(stuck, key=lambda x: x[0]); posts.append(j); links += [(j, a), (j, b)]
        else: break
    return posts, links, left

# ── 쓰기 ────────────────────────────────────────────────

def main():
    cache = Path(sys.argv[1]); cache.mkdir(parents=True, exist_ok=True)
    game, shapes, f = json.loads(GAME.read_text(encoding='utf-8')), json.loads(SHAPE.read_text(encoding='utf-8'))['shapes'], base.pc.field
    regions = game['regions']; ids = [r['id'] for r in regions]; index = {k: i for i, k in enumerate(ids)}
    peaks = base.overture(cache, 'peak', 'theme=base/type=land', ['class', 'elevation'], f('class').isin(['peak', 'volcano']), base.KOREA)
    ground = Relief(cache); base.step(f'높이 (잘못 솟은 칸 {ground.fixed}곳 고침)')
    tops = summits(regions, shapes, ground); names = christen(tops, peaks, ground)
    seats = globe(np.array([r['at'] for r in regions])); seats = np.column_stack([seats, ground.on(*seats.T)])
    base.step(f'산 (이름 있음 {sum(n is not None for n, _ in names)}곳)')
    high, low = views(tops, seats, ground); base.step(f'가시거리 (산끼리 {len(high)}쌍, 지역에서 산 {len(low)}쌍)')

    posts, circuits = [], []
    for force in game['scenarios'][0]['factions']:
        capital, land = index[force['capital']], [index[i] for i in force['holds'] if i in index]
        units = [index[i] for i in dict.fromkeys([force['standby'], *force.get('corps', []), *force.get('wings', [])])]
        mine, links, left = plan([i for i in land if ids[i] not in SUBSEA], capital, units, [index[i] for i in FRONT if index[i] in land], tops, seats, high, low)
        assert capital not in mine, '수도에는 부대 통신소만 둔다'
        for island in (index[i] for i in SUBSEA if index[i] in land):
            links.append((island, min(mine, key=lambda j: km(tops[island], tops[j])))); mine.append(island)
        left = [regions[i]['name'] for i in left if not any(km(seats[i], tops[j]) <= SERVE for j in mine)]
        print(force['name'], '통신소', len(mine), '회선', len(links), '맡지 못한 지역', left)
        print('  산 통신소가 보이지 않는 부대', [regions[u]['name'] for u in units if not any(low.get((u, j), 999) <= REACH for j in mine)])
        posts += mine; circuits += [[ids[capital if k == 'cap' else k] for k in link] for link in links]

    spot = lambda t: [round((t[0] - GEO['west']) * GEO['scale'] * GEO['wide'], 3), round((GEO['north'] - t[1]) * GEO['scale'], 3)]
    for i, r in enumerate(regions):
        for key in ('peak', 'station'): r.pop(key, None)
        name, height = names[i]; r['peak'] = {**({'name': name} if name else {}), 'height': height, 'at': spot(tops[i])}
        if i in posts: r['station'] = True
    lists = lambda pairs: {ids[a]: [ids[j] for i, j in pairs if i == a] for a in sorted({i for i, _ in pairs})}
    fresh = {'regions': regions, 'geo': GEO, 'circuits': circuits, 'sights': {'peaks': lists(high), 'seats': lists(low)}}
    # 손으로 적은 규칙과 시나리오의 줄은 그대로 두고 만든 항목만 갈아 끼운다.
    head, *parts = re.split(r'\n  (?=")', GAME.read_text(encoding='utf-8').rstrip()[:-1].rstrip()); made = dict(base.line(k, v) for k, v in fresh.items()); out = []
    for part in parts:
        key = part.split('"')[1]
        if key == 'scenarios': out += [made[k] for k in ('geo', 'circuits', 'sights')]
        if key not in ('geo', 'circuits', 'sights'): out.append(made['regions'] if key == 'regions' else part.rstrip(','))
    GAME.write_text(head + '\n  ' + ',\n  '.join(out) + '\n}\n', encoding='utf-8')
    base.step('쓰기')

if __name__ == '__main__': main()
