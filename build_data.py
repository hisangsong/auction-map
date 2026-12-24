# -*- coding: utf-8 -*-
"""
전국 법원경매물건 지도(index.html)가 읽는 data.json 을 만든다.

scrape_nationwide_auction.py 의 fetch_all() 을 그대로 재사용해 대법원 법원경매정보
공개 API에서 전국 부동산 경매 물건을 수집한 뒤, 지도 앱이 쓰는 스키마로 변환해
data.json 으로 저장한다.

사용법:
    python build_data.py
"""

import json
import re
import datetime
from pathlib import Path

import scrape_nationwide_auction
from scrape_nationwide_auction import fetch_all

OUT_PATH = Path(__file__).parent / "data.json"

# 시/도 명칭이 개편되면서(2023 강원, 2024 전북) 옛 이름과 새 이름이 데이터에 섞여
# 나온다. 지도 필터에서는 하나로 합쳐서 보여준다.
SIDO_ALIASES = {
    "강원도": "강원특별자치도",
    "전라북도": "전북특별자치도",
}


def to_int(v):
    try:
        if v in (None, ""):
            return None
        return int(float(v))
    except (TypeError, ValueError):
        return None


def to_date_str(ymd):
    if not ymd:
        return ""
    try:
        d = datetime.datetime.strptime(ymd, "%Y%m%d")
        return d.strftime("%Y-%m-%d")
    except ValueError:
        return ymd


# 차량/선박/광업권 등 동산 물건은 "소재지"가 실제 주소가 아니라
# "사용본거지 : ...", "선적항 : ...", "광구소재지 : ..." 같은 자유서식 라벨
# 텍스트라서 시도/시군구가 구조화된 주소로 취급될 수 없다. 지도는 부동산
# 주소 기반이므로 이런 물건은 제외한다.
NON_ADDRESS_LABEL = re.compile(r"^[가-힣]{1,8}\s*:")


def transform(rows: list[dict]) -> list[dict]:
    items = []
    for row in rows:
        printSt = (row.get("printSt") or "").strip()
        if NON_ADDRESS_LABEL.match(printSt):
            continue
        sido = SIDO_ALIASES.get(row.get("hjguSido", ""), row.get("hjguSido", ""))
        items.append({
            "사건번호": row.get("srnSaNo", ""),
            "법원": row.get("jiwonNm", ""),
            "소재지": printSt,
            "용도": row.get("dspslUsgNm", ""),
            "감정가": to_int(row.get("gamevalAmt")),
            "최저가": to_int(row.get("minmaePrice")),
            "최저가율": to_int(row.get("notifyMinmaePriceRate1")),
            "유찰": to_int(row.get("yuchalCnt")) or 0,
            "매각기일": to_date_str(row.get("maeGiil")),
            "면적구조": (row.get("pjbBuldList") or "").strip(),
            "비고": (row.get("mulBigo") or "").strip(),
            "시도": sido,
            "시군구": row.get("hjguSigu", ""),
            "읍면동": row.get("hjguDong", ""),
            "고유번호": row.get("docid", ""),
            "cortOfcCd": row.get("boCd", ""),
            "saNo": row.get("saNo", ""),
            "dspslGdsSeq": row.get("mokmulSer", ""),
        })
    return items


def build_sido_gu_index(items: list[dict]):
    gu_by_sido: dict[str, set] = {}
    for it in items:
        sido, gu = it["시도"], it["시군구"]
        if not sido or not gu:
            continue
        gu_by_sido.setdefault(sido, set()).add(gu)

    sido_list = sorted(gu_by_sido.keys())
    # 서울을 기본값으로 보여주기 위해 목록 맨 앞으로 이동
    if "서울특별시" in sido_list:
        sido_list.remove("서울특별시")
        sido_list.insert(0, "서울특별시")

    gu_by_sido_sorted = {sido: sorted(gu_by_sido[sido]) for sido in sido_list}
    return sido_list, gu_by_sido_sorted


def main():
    print("전국 법원경매 물건 수집을 시작합니다 (수 분 정도 걸립니다)...", flush=True)
    rows = fetch_all()

    items = transform(rows)

    # 안전 가드(완전성 기반): 빈/부분 수집을 그대로 배포하거나, 매각결과 수집기가 사라진
    # 물건을 전부 '매각'으로 오집계하는 사고를 막는다.
    #
    # 예전엔 절대 임계값(items<20000)으로 판단했으나, 연말엔 공고중 물건이 실제로 ~1.6만건까지
    # 줄어(courtauction 은 오늘~2주 내 매각기일 물건만 노출) '정상적인 완전 수집'을 '부족'으로
    # 오판해 8일간 갱신이 멈추는 사고가 났다. → API 가 보고한 전체건수(totalCnt) 대비 수집률과
    # 끝까지 실패한 페이지 수로 '완전 수집'인지 판단한다. (GPT 교차검증 반영: totalCnt 자체가
    # 비정상 저값일 수 있으니 failed_pages 로 정황을 함께 확인)
    stats = scrape_nationwide_auction.LAST_STATS
    total_cnt = stats.get("total_cnt", 0)
    collected = stats.get("collected", 0)
    failed_pages = stats.get("failed_pages", 0)
    ABS_FLOOR = 3000        # totalCnt 가 이보다 낮으면 쿼리 자체가 깨졌다고 보고 보류
    COMPLETE_RATE = 0.97    # 수집/전체 가 이 비율 미만이면 부분실패로 보고 보류

    reason = None
    if total_cnt < ABS_FLOOR:
        reason = f"totalCnt 비정상 저값({total_cnt} < {ABS_FLOOR}) — 차단/쿼리깨짐 의심"
    elif collected < total_cnt * COMPLETE_RATE:
        reason = (f"부분 수집(수집 {collected}/{total_cnt} = "
                  f"{collected / max(total_cnt, 1) * 100:.1f}% < {COMPLETE_RATE * 100:.0f}%)")
    elif failed_pages > 0:
        reason = f"끝까지 실패한 페이지 {failed_pages}개 — 부분 누락 가능"
    if reason:
        print(f"⚠ 경매 수집 불완전({reason}) — 기존 data.json 유지, 매각결과 수집·저장 건너뜀",
              flush=True)
        return

    # 완전 수집으로 판단. 다만 직전 good 데이터 대비 급감(50%+)하면 눈에 띄게 경고만 남긴다
    # (채택은 하되, 계절적 감소인지 사람이 확인할 단서).
    try:
        prev = json.loads(OUT_PATH.read_text(encoding="utf-8")) if OUT_PATH.exists() else None
        prev_n = len(prev.get("items", [])) if prev else 0
        if prev_n and len(items) < prev_n * 0.5:
            print(f"⚠ 주의: 직전 {prev_n}건 대비 {len(items)}건으로 급감(계절적 감소 여부 확인). "
                  f"완전 수집이라 채택함.", flush=True)
    except Exception:
        pass
    print(f"✓ 완전 수집 확인(수집 {collected}/{total_cnt}, 실패 페이지 0) → {len(items)}건 채택",
          flush=True)

    sido_list, gu_by_sido = build_sido_gu_index(items)

    data = {
        "sido": sido_list,
        "guBySido": gu_by_sido,
        "items": items,
        "updatedAt": datetime.date.today().isoformat(),
    }

    def write_out():
        OUT_PATH.write_text(
            json.dumps(data, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8",
        )

    # 0) 매각결과 수집: 이전(어제) data.json ↔ 오늘 items 를 비교해 누적(sale_results.json).
    #    반드시 data.json 을 덮어쓰기 전에 수행한다.
    #    단, 직전 data.json 이 어제가 아니라 오래된 것이면(가드로 며칠 멈췄던 경우) 비교가
    #    며칠치로 압축돼 '사라짐=매각' 오집계가 커진다(GPT 교차검증 지적). 베이스라인이
    #    1일 초과로 오래되면 이 비교는 건너뛴다(하루 공백은 다음 정상 실행이 메움).
    try:
        from results_collector import update_results
        old = json.loads(OUT_PATH.read_text(encoding="utf-8")) if OUT_PATH.exists() else {"items": []}
        base_date = (old.get("updatedAt") or "") if isinstance(old, dict) else ""
        base_age = None
        try:
            base_age = (datetime.date.today() - datetime.date.fromisoformat(base_date)).days
        except ValueError:
            pass
        if base_age is None or base_age > 1:
            print(f"매각결과 수집 건너뜀: 베이스라인 기준일({base_date or '없음'})이 오래돼 "
                  f"압축 비교 위험", flush=True)
        else:
            update_results(old.get("items", []), items, OUT_PATH.parent / "sale_results.json")
    except Exception as e:
        print("매각결과 수집 건너뜀:", e, flush=True)

    # 1) 좌표 없이 먼저 저장 → 지오코딩이 타임아웃으로 중단돼도 최신 물건은 반영된다.
    write_out()
    print(f"1차 저장(좌표 전): {len(items)}건 -> {OUT_PATH}", flush=True)

    # 2) 좌표 프리스토어(캐시 증분) 후 다시 저장 → 프런트가 실시간 변환 없이 즉시 표시.
    #    items 를 제자리에서 갱신하므로 재저장하면 lat/lng 가 포함된다.
    try:
        from geocode_util import geocode_items
        geocode_items(items, lambda it: it.get("소재지"))
        write_out()
        with_pos = sum(1 for it in items if it.get("lat") is not None)
        print(f"완료: {len(items)}건(좌표 {with_pos}건) -> {OUT_PATH}", flush=True)
    except Exception as e:
        print("좌표 프리스토어 건너뜀:", e, flush=True)


if __name__ == "__main__":
    main()
