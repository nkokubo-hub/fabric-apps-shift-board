"""nb02 の計算のテスト。python -I -m pytest notebooks -q（CONTOSO_DATA に data/ のパスを入れる）"""
import json
import math
import os
import sys
from pathlib import Path

import pandas as pd
import pytest

sys.path.insert(0, str(Path(__file__).parent))
from run_local import load_nb02, load_tables  # noqa: E402

DATA = os.environ.get("CONTOSO_DATA")
nb = load_nb02()


def test_expand_hours_counts_half_hours():
    df = pd.DataFrame([{"store_id": "S", "work_date": "2026-10-24", "s": 570, "e": 660}])
    out = nb["expand_hours"](df, "s", "e")
    assert out.set_index("hour").staff.to_dict() == {9: 0.5, 10: 1.0}


def test_month_dates():
    d = nb["month_dates"]("2026-11")
    assert len(d) == 30 and d[0] == "2026-11-01" and d[-1] == "2026-11-30"


def test_day_type_falls_back_to_weekday_when_calendar_has_no_row():
    dtype = pd.Series({"2026-10-24": "土日祝"})
    assert nb["day_type_of"](dtype, "2026-10-24") == "土日祝"
    assert nb["day_type_of"](dtype, "2026-12-26") == "土日祝"  # 土曜（カレンダーに無い）
    assert nb["day_type_of"](dtype, "2026-12-28") == "平日"


def test_fill_tail_from_last_week():
    plan = pd.DataFrame([
        {"employee_id": "E1", "store_id": "S", "work_date": "2026-10-19", "start_min": 480, "end_min": 840},
        {"employee_id": "E2", "store_id": "S", "work_date": "2026-10-24", "start_min": 600, "end_min": 960},
        {"employee_id": "E3", "store_id": "S", "work_date": "2026-10-25", "start_min": 600, "end_min": 960},
    ])
    out = nb["fill_tail_from_last_week"](plan, "2026-10-25", "2026-10-31")
    got = {(r.employee_id, r.work_date, r.start_min) for r in out.itertuples()}
    assert ("E1", "2026-10-26", 480) in got  # 月曜 → 月曜
    assert ("E2", "2026-10-31", 600) in got  # 土曜 → 土曜
    assert ("E1", "2026-10-19", 480) in got  # 元の行はそのまま
    assert not any(d > "2026-10-31" for (_, d, _) in got)
    assert len(out) == 5


def test_hhmm():
    assert nb["hhmm_to_min"]("07:30") == 450


def test_infer_patterns_takes_the_most_common_times_per_store_and_type():
    att = pd.DataFrame([
        {"store_id": "S1", "shift_type": "早番", "start_min": 450, "end_min": 990},
        {"store_id": "S1", "shift_type": "早番", "start_min": 450, "end_min": 990},
        {"store_id": "S1", "shift_type": "早番", "start_min": 480, "end_min": 960},
        {"store_id": "S1", "shift_type": "遅番", "start_min": 900, "end_min": 1260},
        {"store_id": "S1", "shift_type": "日勤", "start_min": 540, "end_min": 1080},  # 店舗の型ではない
    ])
    stores = pd.DataFrame([{"store_id": "S1", "open_min": 480, "close_min": 1200}])
    p = nb["infer_patterns"](att, stores)
    rows = {r.name: (r.start_min, r.end_min, r.sort_order) for r in p.itertuples()}
    # 開店前の準備・閉店後の片付けの分も含めて、勤怠の予定時刻のまま
    assert rows == {"早番": (450, 990, 0), "遅番": (900, 1260, 2)}


@pytest.mark.skipif(not DATA, reason="CONTOSO_DATA が未設定")
class TestOnRealData:
    @pytest.fixture(scope="class")
    def out(self):
        return nb["build"](load_tables(DATA))

    def test_closed_store_and_online_are_excluded(self, out):
        assert "S12" not in set(out["stores"].store_id)  # 心斎橋は 2025-12 に閉店
        assert "W01" not in set(out["stores"].store_id)

    def test_required_staff_respects_minimum_and_open_hours(self, out):
        r = out["shift_required"]
        assert r.required_staff.min() >= nb["MIN_STAFF"]
        st = out["stores"].set_index("store_id")
        for row in r.itertuples():
            assert row.hour * 60 < st.loc[row.store_id, "close_min"]
            assert (row.hour + 1) * 60 > st.loc[row.store_id, "open_min"]

    def test_company_total_required_is_close_to_assigned(self, out):
        # 目安を全店の実績にしているので、必要人時の合計は実際の配置から大きくずれない（勤怠のある最後の週で比べる）
        wk = lambda df: df[(df.work_date >= "2026-10-19") & (df.work_date <= "2026-10-25")]  # noqa: E731
        req = wk(out["shift_required"]).required_staff.sum()
        plan = wk(out["shift_plan_baseline"])
        assigned = ((plan.end_min - plan.start_min) / 60).sum()
        assert abs(req - assigned) / assigned < 0.15

    def test_plan_week_shifts_have_known_staff(self, out):
        assert set(out["shift_plan_baseline"].employee_id) <= set(out["staff"].employee_id)

    def test_requirements_cover_three_months_for_every_store(self, out):
        r = out["shift_required"]
        assert r.work_date.min() == "2026-10-01" and r.work_date.max() == "2026-12-31"
        assert r.work_date.nunique() == 92
        assert (r.groupby("store_id").work_date.nunique() == 92).all()
        assert set(r.store_id) == set(out["stores"].store_id)

    def test_future_weekend_without_calendar(self, out):
        # カレンダーに無い 12 月でも、土曜は土日祝の必要人数になる（平日扱いにしない）
        r = out["shift_required"]
        x = r[r.store_id == "S10"].groupby("work_date").required_staff.sum()
        assert x["2026-12-26"] > x[["2026-12-21", "2026-12-22", "2026-12-23"]].mean()

    def test_shifts_only_in_october(self, out):
        p = out["shift_plan_baseline"]
        assert p.work_date.min() >= "2026-10-01" and p.work_date.max() == "2026-10-31"
        # 月末まで毎日シフトがある（勤怠が無い日は前の週の同じ曜日を写す）
        assert p.work_date.nunique() == 31

    def test_import_json_round_trip(self, out):
        j = nb["to_import_json"](out)
        assert "planWeek" not in j
        assert j["asOfDate"] == "2026-10-14"
        assert j["confirmedMonths"] == ["2026-10"]
        assert len(j["requirements"]) == len(out["shift_required"])
        assert all(s["startMin"] < s["endMin"] for s in j["shifts"])
        assert {s["storeCode"]: s["region"] for s in j["stores"]}["S10"] == "近畿"

    def test_every_store_has_three_patterns(self, out):
        p = out["shift_patterns"]
        assert set(p.store_id) == set(out["stores"].store_id)
        assert (p.groupby("store_id").name.nunique() == 3).all()
        assert (p.start_min < p.end_min).all()
        j = nb["to_import_json"](out)
        assert len(j["patterns"]) == len(p)

    def test_rules_cover_plan_week_shifts_mostly(self, out):
        # 推定した勤務条件に、計画週のシフトの大半が収まる（はみ出しは店長が見直す対象）
        rules = {r.employee_id: json.loads(r.windows) for r in out["staff_rules"].itertuples()}
        plan = out["shift_plan_baseline"]
        ok = 0
        for r in plan.itertuples():
            w = rules.get(r.employee_id)
            wd = (pd.Timestamp(r.work_date).dayofweek + 1) % 7
            if w and w[wd] and w[wd][0] <= r.start_min and r.end_min <= w[wd][1]:
                ok += 1
        assert ok / len(plan) > 0.8

    def test_story_umeda_overstaffed_kyoto_short(self, out):
        m = out["staffing_monthly"]

        def per(store, a, b):
            x = m[(m.store_id == store) & (m.year_month >= a) & (m.year_month <= b)]
            return x.orders.sum() / x.days.sum(), x.staff_hours.sum() / x.days.sum()

        o1, h1 = per("S11", "2025-09", "2025-11")
        o2, h2 = per("S11", "2026-08", "2026-10")
        assert abs(o2 - o1) / o1 < 0.05  # 客数はほぼ横ばい
        assert h2 / h1 > 1.3  # 配置時間は 3 割以上増えた
        ky = m[m.store_id == "S10"]
        all_ = m
        assert (ky.orders.sum() / ky.staff_hours.sum()) > 1.5 * (all_.orders.sum() / all_.staff_hours.sum())
