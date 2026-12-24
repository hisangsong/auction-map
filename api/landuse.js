// 도시계획 조회 프록시 — VWorld 데이터 API.
// 물건 좌표(lat/lng)로 "용도지역 + 도시계획 규제(용도구역·지구단위·용도지구)"를 조회한다.
// 용도지역/용도구역은 보통 필지고유번호(PNU)로만 조회되지만, VWorld 데이터 API는
// geomFilter=POINT(lng lat) 좌표 질의로 바로 조회된다.
//
// GET /api/landuse?lat=37.49&lng=126.95   (debug=1 → 레이어별 원본 상태/필드)
// 인증키: Vercel 환경변수 VWORLD_KEY (vworld.kr 데이터API, 등록 도메인=auction-map).
//   키가 없으면 NO_KEY → 프런트는 도시계획 줄을 조용히 생략한다.
//
// ★ 설계 원칙(실호출로 검증): 레이어 라벨을 사람이 추측하지 않는다. 각 피처의 이름
//   필드(uname/dgm_nm 등)에 '제2종일반주거지역', '개발제한구역', '토지거래계약에관한
//   허가구역', '특정개발진흥지구'처럼 실제 지정명이 담겨오므로 그 이름을 그대로 쓴다.
//   (LT_C_UQ141 은 용도구역 묶음이라 한 좌표에 여러 지정이 겹쳐 올 수 있어 전부 수집)
//   레이어 ID는 2026-12 실제 VWorld 호출로 검증. 무효 ID는 ERROR(INVALID_RANGE)로 구별됨.

// 용도지역(국토계획법) — uname. 하나라도 잡히면 멈춘다(도시→관리→농림→자연환경보전).
const ZONE_LAYERS = ["LT_C_UQ111", "LT_C_UQ112", "LT_C_UQ113", "LT_C_UQ114"];

// 도시계획 규제 — 좌표에 걸린 모든 지정명을 수집한다.
//  LT_C_UQ141     : 용도구역 묶음(개발제한구역·도시자연공원구역·토지거래허가구역 등)
//  LT_C_UPISUQ161 : 지구단위계획구역(dgm_nm)
//  LT_C_UQ121~130 : 용도지구(고도·방화·경관·방재·개발진흥 등; 122·127 무효)
const REG_LAYERS = [
  "LT_C_UQ141", "LT_C_UPISUQ161",
  "LT_C_UQ121", "LT_C_UQ123", "LT_C_UQ124", "LT_C_UQ125",
  "LT_C_UQ126", "LT_C_UQ128", "LT_C_UQ129", "LT_C_UQ130",
];

const DOMAIN = process.env.VWORLD_DOMAIN || "https://auction-map-gamma.vercel.app";

const NAME_FIELDS = ["uname", "dgm_nm", "mngm_nm", "prd_se_nm", "dstrc_nm", "ldcg_nm", "gb_nm", "nm"];
function pickName(props) {
  if (!props) return null;
  for (const f of NAME_FIELDS) if (props[f]) return String(props[f]).trim();
  return null;
}

async function queryLayer(layer, lng, lat, key) {
  const geom = `POINT(${lng} ${lat})`;
  const url = "https://api.vworld.kr/req/data" +
    "?service=data&request=GetFeature&version=2.0&format=json" +
    "&size=20&page=1&geometry=false&crs=EPSG:4326" +
    "&data=" + layer +
    "&geomFilter=" + encodeURIComponent(geom) +
    "&domain=" + encodeURIComponent(DOMAIN) +
    "&key=" + encodeURIComponent(key);
  try {
    const r = await fetch(url);
    const j = await r.json();
    const status = j && j.response && j.response.status;
    if (status !== "OK") return { status, features: [] };
    const feats = (j.response.result && j.response.result.featureCollection &&
      j.response.result.featureCollection.features) || [];
    return { status: "OK", features: feats };
  } catch (e) {
    return { status: "ERR", features: [], error: String(e) };
  }
}

export default async function handler(req, res) {
  const key = process.env.VWORLD_KEY;
  if (!key) {
    res.status(200).json({ error: "NO_KEY", message: "VWORLD_KEY 미설정 (vworld.kr 발급 후 Vercel 환경변수 등록)" });
    return;
  }
  const lat = parseFloat(req.query.lat), lng = parseFloat(req.query.lng);
  if (!isFinite(lat) || !isFinite(lng)) { res.status(200).json({ error: "BAD_PARAMS" }); return; }
  const debug = String(req.query.debug || "") === "1";

  try {
    // 1) 용도지역: 순차 시도, 첫 히트에서 멈춘다. uname 있는 것만.
    let zones = [], zoneStatus = null;
    for (const layer of ZONE_LAYERS) {
      const r = await queryLayer(layer, lng, lat, key);
      zoneStatus = r.status;
      const names = r.features.map(f => f.properties && f.properties.uname).filter(Boolean);
      if (names.length) { zones = [...new Set(names)]; break; }
    }

    // 2) 규제: 모든 레이어의 모든 피처 이름을 수집·중복제거.
    const regResults = await Promise.all(REG_LAYERS.map(l => queryLayer(l, lng, lat, key)));
    const regulations = [];
    const dbg = [];
    regResults.forEach((r, i) => {
      if (debug) dbg.push({ layer: REG_LAYERS[i], status: r.status, n: r.features.length,
        keys: r.features[0] ? Object.keys(r.features[0].properties || {}) : [] });
      for (const f of r.features) {
        const nm = pickName(f.properties);
        // 용도지역명이 규제에 중복으로 섞여오면 제외
        if (nm && !regulations.includes(nm) && !zones.includes(nm)) regulations.push(nm);
      }
    });

    res.setHeader("Cache-Control", "s-maxage=86400, stale-while-revalidate=604800");
    res.status(200).json(debug ? { zones, zoneStatus, regulations, dbg } : { zones, regulations });
  } catch (e) {
    res.status(200).json({ error: "FETCH_ERR", message: String(e) });
  }
}
