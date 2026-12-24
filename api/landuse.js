// 도시계획 조회 프록시 — VWorld 데이터 API 사용.
// 경매 물건의 좌표(lat/lng)로 "용도지역 + 주요 도시계획 규제"를 조회한다.
// 용도지역은 보통 필지고유번호(PNU)로만 조회되지만, VWorld 데이터 API는
// geomFilter=POINT(lng lat) 좌표 질의로 바로 조회할 수 있다.
//
// GET /api/landuse?lat=37.49&lng=126.95
// 인증키: Vercel 환경변수 VWORLD_KEY (vworld.kr 발급, 등록 도메인에 auction-map 추가).
//   키가 없으면 NO_KEY 를 돌려주고, 프런트는 도시계획 줄을 조용히 생략한다.
//
// 설계 노트: 오버레이(개발제한구역·지구단위계획·용도지구)의 레이어 ID/필드명은 공개
//   2차 자료 기반이라 100% 확정은 아니다. 틀린 ID는 결과가 비어 '미지정'으로 처리되어
//   무해하다(거짓 음성 가능). 좌표에 피처가 '있다/없다'로 지정 여부는 확실히 잡는다.
//   이름 필드는 여러 후보에서 추출한다.

// 용도지역(국토계획법) — uname 필드. 하나라도 잡히면 그걸 쓴다(도시→관리→농림→자연환경보전).
const ZONE_LAYERS = ["LT_C_UQ111", "LT_C_UQ112", "LT_C_UQ113", "LT_C_UQ114"];

// 추가 도시계획 규제 오버레이 — 좌표에 피처가 있으면 '지정'으로 본다.
// (레이어 ID는 2026-12 실제 VWorld 호출로 검증함. 무효 ID는 ERROR(INVALID_RANGE)를 내므로 구별됨.)
//  - 개발제한구역 = LT_C_UQ141 (실GB 좌표에서 확인; uname 필드). LT_C_UQ162는 개발제한구역 아님.
//  - 지구단위계획구역 = LT_C_UPISUQ161 (dgm_nm 필드)
//  - 용도지구 = LT_C_UQ121/123/124/125/126/128/129/130 (uname 에 지구명이 직접 담김; 122·127 무효)
const OVERLAY_LAYERS = [
  { id: "LT_C_UQ141",     label: "개발제한구역", warn: true }, // 그린벨트(건축 강한 제한)
  { id: "LT_C_UPISUQ161", label: "지구단위계획구역" },
  { id: "LT_C_UQ121",     label: "용도지구" },
  { id: "LT_C_UQ123",     label: "용도지구" },
  { id: "LT_C_UQ124",     label: "용도지구" },
  { id: "LT_C_UQ125",     label: "용도지구" },
  { id: "LT_C_UQ126",     label: "용도지구" },
  { id: "LT_C_UQ128",     label: "용도지구" },
  { id: "LT_C_UQ129",     label: "용도지구" },
  { id: "LT_C_UQ130",     label: "용도지구" },
];

const DOMAIN = process.env.VWORLD_DOMAIN || "https://auction-map-gamma.vercel.app";

const NAME_FIELDS = ["uname", "dgm_nm", "mngm_nm", "prd_se_nm", "dstrc_nm",
  "jyul_nm", "ldcg_nm", "label", "gb_nm", "nm"];
function pickName(props) {
  if (!props) return null;
  for (const f of NAME_FIELDS) if (props[f]) return String(props[f]);
  return null;
}

async function queryLayer(layer, lng, lat, key) {
  const geom = `POINT(${lng} ${lat})`;
  const url = "https://api.vworld.kr/req/data" +
    "?service=data&request=GetFeature&version=2.0&format=json" +
    "&size=10&page=1&geometry=false&crs=EPSG:4326" +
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

  // debug=1 이면 각 레이어의 원본 properties 키를 함께 돌려줘 필드명/ID 검증에 쓴다.
  const debug = String(req.query.debug || "") === "1";

  // debug=raw 이면 VWorld 원시 응답(HTTP 상태+본문 일부)을 그대로 돌려준다(진단용).
  if (String(req.query.debug || "") === "raw") {
    const geom = `POINT(${lng} ${lat})`;
    const url = "https://api.vworld.kr/req/data?service=data&request=GetFeature&version=2.0" +
      "&format=json&size=5&page=1&geometry=false&crs=EPSG:4326&data=LT_C_UQ111" +
      "&geomFilter=" + encodeURIComponent(geom) +
      "&domain=" + encodeURIComponent(DOMAIN) + "&key=" + encodeURIComponent(key);
    try {
      const r = await fetch(url);
      const t = await r.text();
      res.status(200).json({ httpStatus: r.status, domainUsed: DOMAIN, keyLen: key.length, bodyHead: t.slice(0, 400) });
    } catch (e) {
      res.status(200).json({ fetchError: String(e), stack: String(e && e.stack).slice(0, 400) });
    }
    return;
  }

  try {
    // 1) 용도지역: 순차로 시도, 첫 히트에서 멈춘다.
    let zones = [], zoneStatus = null;
    for (const layer of ZONE_LAYERS) {
      const r = await queryLayer(layer, lng, lat, key);
      zoneStatus = r.status;
      const names = r.features.map(f => f.properties && f.properties.uname).filter(Boolean);
      if (names.length) { zones = [...new Set(names)]; break; }
    }

    // 2) 오버레이 규제: 병렬 조회, 피처가 있으면 '지정'.
    const ovResults = await Promise.all(OVERLAY_LAYERS.map(async (o) => {
      const r = await queryLayer(o.id, lng, lat, key);
      const present = r.features.length > 0;
      const name = present ? pickName(r.features[0].properties) : null;
      const out = { label: o.label, present, name, warn: !!o.warn };
      if (debug) out._props = present ? Object.keys(r.features[0].properties || {}) : [];
      if (debug) out._status = r.status;
      return out;
    }));
    const overlays = ovResults.filter(o => o.present);

    res.setHeader("Cache-Control", "s-maxage=86400, stale-while-revalidate=604800");
    res.status(200).json(debug
      ? { zones, zoneStatus, overlays: ovResults }
      : { zones, overlays });
  } catch (e) {
    res.status(200).json({ error: "FETCH_ERR", message: String(e) });
  }
}
