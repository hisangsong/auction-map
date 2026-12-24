// 도시계획(용도지역) 조회 프록시 — VWorld 데이터 API 사용.
// 경매 물건의 좌표(lat/lng)로 "용도지역"을 조회한다. 용도지역은 보통 필지고유번호(PNU)로만
// 조회되지만, VWorld 데이터 API는 좌표 geomFilter=POINT(lng lat) 로 바로 조회할 수 있다.
// (LT_C_UQ111 레이어의 pnu attrFilter 는 INVALID_RANGE 로 거부되는 공개 결함이 있어 좌표로 조회)
//
// GET /api/landuse?lat=37.49&lng=126.95
// 인증키: Vercel 환경변수 VWORLD_KEY (vworld.kr 발급, 등록 도메인에 auction-map 추가 필요).
//   키가 없으면 NO_KEY 를 돌려주고, 프런트는 '용도지역' 줄을 조용히 생략한다.
//
// 용도지역명은 각 피처의 properties.uname 에 있다(prpos_area_dstrc_nm 아님).
// 도시지역 레이어에는 uname 이 null 인 피처(ucode=UQA01X)가 섞여 오므로 uname 있는 것만 쓴다.

const LAYERS = [
  "LT_C_UQ111", // 용도지역(국토계획법) - 도시지역 (주거/상업/공업/녹지)
  "LT_C_UQ112", // 용도지역 - 관리지역 (계획/생산/보전관리)
  "LT_C_UQ113", // 용도지역 - 농림지역
  "LT_C_UQ114", // 용도지역 - 자연환경보전지역
];

// 물건 주소 도메인(키 등록 도메인과 일치해야 VWorld 가 INCORRECT_KEY 를 내지 않는다)
const DOMAIN = process.env.VWORLD_DOMAIN || "https://auction-map-gamma.vercel.app";

async function queryLayer(layer, lng, lat, key) {
  const geom = `POINT(${lng} ${lat})`;
  const url = "https://api.vworld.kr/req/data" +
    "?service=data&request=GetFeature&version=2.0&format=json" +
    "&size=10&page=1&geometry=false&crs=EPSG:4326" +
    "&data=" + layer +
    "&geomFilter=" + encodeURIComponent(geom) +
    "&domain=" + encodeURIComponent(DOMAIN) +
    "&key=" + encodeURIComponent(key);
  const r = await fetch(url);
  const j = await r.json();
  const status = j && j.response && j.response.status;
  if (status !== "OK") return { status, zones: [] };
  const feats = (j.response.result && j.response.result.featureCollection &&
    j.response.result.featureCollection.features) || [];
  const zones = [];
  for (const f of feats) {
    const nm = f && f.properties && f.properties.uname;
    if (nm && !zones.includes(nm)) zones.push(nm);
  }
  return { status: "OK", zones };
}

export default async function handler(req, res) {
  const key = process.env.VWORLD_KEY;
  if (!key) {
    res.status(200).json({ error: "NO_KEY", message: "VWORLD_KEY 미설정 (vworld.kr 발급 후 Vercel 환경변수 등록)" });
    return;
  }
  const lat = parseFloat(req.query.lat), lng = parseFloat(req.query.lng);
  if (!isFinite(lat) || !isFinite(lng)) { res.status(200).json({ error: "BAD_PARAMS" }); return; }

  try {
    // 도시지역(UQ111)이 대부분을 커버. 비면 관리/농림/자연환경보전을 순서대로 시도.
    let zones = [], lastStatus = null;
    for (const layer of LAYERS) {
      const r = await queryLayer(layer, lng, lat, key);
      lastStatus = r.status;
      if (r.zones.length) { zones = r.zones; break; }
    }
    res.setHeader("Cache-Control", "s-maxage=86400, stale-while-revalidate=604800");
    res.status(200).json({ zones, status: lastStatus });
  } catch (e) {
    res.status(200).json({ error: "FETCH_ERR", message: String(e) });
  }
}
