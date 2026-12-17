# Fabric notebook source
# nb02_build_shift_inputs — シフト調整アプリに渡すデータを作る
#
# 入力（nb01 で作った Delta テーブル）：stores / store_closures / orders /
#   employees / attendance / calendar
# 出力：
#   1. Delta テーブル
#      - shift_required      店舗 × 日 × 時間帯の必要人数（PLAN_MONTHS の 3 か月）
#      - shift_plan_baseline 確定済みの月（10 月）のシフト（勤怠の予定時刻から。勤怠の無い月末は前の週を写す）
#      - staffing_hourly     店舗 × 日 × 時間帯の客数と配置人数（全期間・分析用）
#      - staffing_monthly    店舗 × 月の 1 日あたり客数・配置時間（記事の図用）
#      - staff_rules         従業員ごとの勤務条件の目安（過去 8 週の勤務から推定）
#   2. Files/exports/shift_import.json  アプリの「取込」画面に渡すファイル
#
# 必要人数の考え方（シンプルに、説明できることを優先）：
#   必要人数 = max(最低人数, 四捨五入(過去 8 週の同じ曜日区分・時間帯の平均客数 ÷ 1 人 1 時間あたりの目安客数))
#   目安客数は「全店の実績」（過去 8 週の全店合計の客数 ÷ 全店合計の配置人時）。
#   全店の平均的な回し方に合わせると何人要るか、という基準なので、全店の必要人時の合計は実際の配置とほぼ同じになる。

# %%
import json
import math
from datetime import date, datetime, timedelta, timezone

import numpy as np
import pandas as pd

# ---- パラメーター --------------------------------------------------------
AS_OF = "2026-10-14"             # デモの「今日」。アプリはこの日の月から 3 か月を扱う
PLAN_MONTHS = ["2026-10", "2026-11", "2026-12"]  # 必要人数を作る月
CONFIRMED_MONTHS = ["2026-10"]   # 取込の時点で確定済みにする月（シフトはこの月だけ入れる）
BASE_WEEK_START = "2026-10-19"   # 勤怠データの最終週（月曜）。必要人数・型・勤務条件の推定はこの週より前の勤務から
HISTORY_WEEKS = 8                # 必要人数の根拠にする過去の週数
MIN_STAFF = 2                    # 営業中の最低人数（開店・閉店作業と安全のため）
SALARY_HOURS_PER_MONTH = 160     # 月給 → 時間単価の換算（月 160 時間とみなす）
EXCLUDE_STORES = {"W01"}         # オンラインストアは対象外

# 応援を頼める範囲の目安（都道府県 → 地方）
REGION = {
    "北海道": "北海道", "宮城県": "東北",
    "東京都": "関東", "神奈川県": "関東", "埼玉県": "関東", "千葉県": "関東",
    "愛知県": "中部", "石川県": "中部",
    "京都府": "近畿", "大阪府": "近畿", "兵庫県": "近畿",
    "広島県": "中国", "福岡県": "九州・沖縄", "沖縄県": "九州・沖縄",
}

# %%
# ---- 小さな道具 ----------------------------------------------------------

def hhmm_to_min(s: str) -> int:
    h, m = str(s).split(":")[:2]
    return int(h) * 60 + int(m)


def week_dates(start: str) -> list[str]:
    d0 = date.fromisoformat(start)
    return [(d0 + timedelta(days=i)).isoformat() for i in range(7)]


def month_dates(month: str) -> list[str]:
    """'2026-11' → その月の 1 日〜末日"""
    d = date.fromisoformat(f"{month}-01")
    out = []
    while d.strftime("%Y-%m") == month:
        out.append(d.isoformat())
        d += timedelta(days=1)
    return out


def day_type_of(dtype: pd.Series, d: str) -> str:
    """カレンダーにあればその区分。無い日（先の月）は曜日で決める（土日 → 土日祝）"""
    v = dtype.get(d)
    if isinstance(v, str):
        return v
    return "土日祝" if date.fromisoformat(d).weekday() >= 5 else "平日"


def fill_tail_from_last_week(plan: pd.DataFrame, data_end: str, month_end: str) -> pd.DataFrame:
    """勤怠データの最終日の翌日〜月末を、7 日前（同じ曜日）のシフトで埋める。"""
    end = date.fromisoformat(data_end)
    extra = []
    d = end + timedelta(days=1)
    while d.isoformat() <= month_end:
        src = d - timedelta(days=7)
        while src > end:
            src -= timedelta(days=7)
        rows = plan[plan.work_date == src.isoformat()].copy()
        rows["work_date"] = d.isoformat()
        extra.append(rows)
        d += timedelta(days=1)
    return pd.concat([plan, *extra], ignore_index=True) if extra else plan


def expand_hours(df: pd.DataFrame, start_col: str, end_col: str) -> pd.DataFrame:
    """1 行のシフト（分）を時間帯ごとの人数（その時間帯にいた割合）に展開する。"""
    rows = []
    for r in df.itertuples(index=False):
        s, e = getattr(r, start_col), getattr(r, end_col)
        for h in range(s // 60, math.ceil(e / 60)):
            cover = (min(e, (h + 1) * 60) - max(s, h * 60)) / 60
            if cover > 0:
                rows.append((r.store_id, r.work_date, h, cover))
    return pd.DataFrame(rows, columns=["store_id", "work_date", "hour", "staff"])


def day_type(cal: pd.DataFrame) -> pd.Series:
    """'平日' か '土日祝' か。date → 区分"""
    weekend = cal["is_weekend"].astype(str).str.lower().eq("true") | cal["is_holiday"].astype(str).str.lower().eq("true")
    return pd.Series(np.where(weekend, "土日祝", "平日"), index=cal["date"])


# %%
# ---- 本体 ----------------------------------------------------------------

def build(t: dict[str, pd.DataFrame]) -> dict[str, pd.DataFrame]:
    """テーブル（pandas）を受け取り、出力テーブルを返す。Spark にも手元にも依存しない。"""
    plan_days = [d for m in PLAN_MONTHS for d in month_dates(m)]
    plan_from, plan_to = plan_days[0], plan_days[-1]
    base_from = BASE_WEEK_START
    hist_from = (date.fromisoformat(base_from) - timedelta(weeks=HISTORY_WEEKS)).isoformat()

    # 店舗：対象の期間に営業している直営店
    stores = t["stores"].copy()
    stores = stores[~stores.store_id.isin(EXCLUDE_STORES)]
    stores = stores[stores.close_date.isna() | (stores.close_date.astype(str) > plan_to)]
    stores = stores[stores.open_date.astype(str) <= plan_from]
    stores["open_min"] = stores.open_time.map(hhmm_to_min)
    stores["close_min"] = stores.close_time.map(hhmm_to_min)
    stores["region"] = stores.prefecture.map(REGION).fillna("その他")
    store_ids = set(stores.store_id)

    dtype = day_type(t["calendar"])

    # 客数：店舗の会計（キャンセル・返品も来店はあったので含める）
    o = t["orders"]
    o = o[o.channel.eq("店舗") & o.store_id.isin(store_ids)].copy()
    ts = pd.to_datetime(o.order_datetime)
    o["work_date"] = ts.dt.strftime("%Y-%m-%d")
    o["hour"] = ts.dt.hour
    orders_h = o.groupby(["store_id", "work_date", "hour"]).size().rename("orders")

    # 配置人数：勤怠の予定時刻（休暇の行は除く）
    a = t["attendance"]
    a = a[a.site_id.isin(store_ids) & a.leave_type.isna()].rename(columns={"site_id": "store_id"}).copy()
    a["work_date"] = a.work_date.astype(str).str[:10]
    a["start_min"] = a.scheduled_start.map(hhmm_to_min)
    a["end_min"] = a.scheduled_end.map(hhmm_to_min)
    staff_h = expand_hours(a, "start_min", "end_min").groupby(["store_id", "work_date", "hour"]).staff.sum()

    hourly = pd.concat([orders_h, staff_h], axis=1).fillna(0).reset_index()
    # 勤怠がある期間だけ（受注は 2024-01 から、勤怠は 2024-11 から）
    hourly = hourly[hourly.work_date >= a.work_date.min()]
    hourly["day_type"] = hourly.work_date.map(dtype)

    # 休業・短縮営業の日は需要の根拠から外す
    closed = t["store_closures"][["store_id", "date"]].rename(columns={"date": "work_date"})
    closed["work_date"] = closed.work_date.astype(str).str[:10]
    closed["_closed"] = True
    hourly = hourly.merge(closed, on=["store_id", "work_date"], how="left")
    hourly["_closed"] = hourly["_closed"].eq(True)

    # 営業時間内の時間帯だけ
    oc = stores.set_index("store_id")[["open_min", "close_min"]]
    hourly = hourly.join(oc, on="store_id")
    in_open = (hourly.hour * 60 + 60 > hourly.open_min) & (hourly.hour * 60 < hourly.close_min)
    hourly = hourly[in_open].drop(columns=["open_min", "close_min"])

    # ---- 必要人数（3 か月） ----
    hist = hourly[(hourly.work_date >= hist_from) & (hourly.work_date < base_from) & ~hourly._closed]
    days_per = hist.groupby(["store_id", "day_type"]).work_date.nunique().rename("days")
    # 会計 0 件の時間帯も平均に入れるため、合計 ÷ 営業日数で平均を出す
    avg = hist.groupby(["store_id", "day_type", "hour"]).orders.sum().rename("orders_sum").reset_index()
    avg = avg.join(days_per, on=["store_id", "day_type"])
    avg["avg_orders"] = avg.orders_sum / avg.days

    with_staff = hist[hist.staff > 0]
    orders_per_staff_hour = float((with_staff.orders.sum() / with_staff.staff.sum()))
    target = orders_per_staff_hour

    avg_of = {(r.store_id, r.day_type, int(r.hour)): float(r.avg_orders) for r in avg.itertuples(index=False)}
    req_rows = []
    for s in stores.itertuples(index=False):
        for d in plan_days:
            dt_ = day_type_of(dtype, d)
            for h in range(s.open_min // 60, math.ceil(s.close_min / 60)):
                exp_orders = avg_of.get((s.store_id, dt_, h), 0.0)
                if exp_orders != exp_orders:  # NaN
                    exp_orders = 0.0
                need = max(MIN_STAFF, int(math.floor(exp_orders / target + 0.5)))
                req_rows.append((s.store_id, d, h, need, round(exp_orders, 2)))
    required = pd.DataFrame(req_rows, columns=["store_id", "work_date", "hour", "required_staff", "expected_orders"])

    # ---- 確定済みの月のシフト（勤怠の予定時刻。勤怠の無い月末は前の週の同じ曜日を写す） ----
    plans = []
    for m in CONFIRMED_MONTHS:
        days = month_dates(m)
        x = a[(a.work_date >= days[0]) & (a.work_date <= days[-1])][
            ["employee_id", "store_id", "work_date", "start_min", "end_min"]
        ]
        if len(x) and x.work_date.max() < days[-1]:
            x = fill_tail_from_last_week(x, x.work_date.max(), days[-1])
        plans.append(x)
    plan = pd.concat(plans, ignore_index=True).sort_values(
        ["store_id", "work_date", "start_min", "employee_id"]).reset_index(drop=True)

    # ---- 従業員（対象の期間に在籍している店舗勤務者） ----
    e = t["employees"].copy()
    e = e[e.site_id.isin(store_ids)]
    term = e.termination_date.astype(str).where(e.termination_date.notna(), "9999-12-31")
    e = e[(e.hire_date.astype(str) <= plan_to) & (term >= plan_from)]
    e["hourly_cost"] = np.where(
        e.hourly_wage.notna(),
        e.hourly_wage,
        (e.base_salary_monthly / SALARY_HOURS_PER_MONTH).round(0),
    ).astype(int)
    e["name"] = e.last_name.astype(str) + " " + e.first_name.astype(str)
    staff = e[["employee_id", "name", "site_id", "employment_type", "job_title", "hourly_cost"]].rename(
        columns={"site_id": "home_store_id"}
    ).sort_values(["home_store_id", "employee_id"]).reset_index(drop=True)

    # 計画週のシフトに出てくる人は必ず従業員に含める
    missing = set(plan.employee_id) - set(staff.employee_id)
    if missing:
        raise ValueError(f"従業員マスタに無い人がシフトにいます: {sorted(missing)[:5]}")

    # ---- 勤務条件の目安（過去 8 週の勤務から推定。アプリで店長・本人が直す前提） ----
    rules = infer_rules(a[(a.work_date >= hist_from) & (a.work_date < base_from)], staff)

    # ---- シフトの型（店ごとの早番・中番・遅番。過去 8 週で一番多い予定時刻） ----
    patterns = infer_patterns(a[(a.work_date >= hist_from) & (a.work_date < base_from)], stores)

    # ---- 分析用 ----
    hourly_out = hourly.drop(columns=["_closed"]).copy()
    hourly_out["year_month"] = hourly_out.work_date.str[:7]
    monthly = hourly_out.groupby(["store_id", "year_month"]).agg(
        orders=("orders", "sum"), staff_hours=("staff", "sum"), days=("work_date", "nunique")
    ).reset_index()
    monthly["orders_per_day"] = (monthly.orders / monthly.days).round(1)
    monthly["staff_hours_per_day"] = (monthly.staff_hours / monthly.days).round(1)
    monthly["orders_per_staff_hour"] = (monthly.orders / monthly.staff_hours).round(3)

    params = pd.DataFrame([{
        "as_of": AS_OF,
        "plan_months": ",".join(PLAN_MONTHS),
        "confirmed_months": ",".join(CONFIRMED_MONTHS),
        "base_week_start": base_from,
        "history_from": hist_from,
        "history_weeks": HISTORY_WEEKS,
        "min_staff": MIN_STAFF,
        "target_orders_per_staff_hour": round(target, 3),
    }])

    return {
        "stores": stores[["store_id", "store_name", "area_type", "region", "open_min", "close_min"]].reset_index(drop=True),
        "staff": staff,
        "shift_required": required,
        "shift_plan_baseline": plan,
        "staffing_hourly": hourly_out,
        "staffing_monthly": monthly,
        "params": params,
        "staff_rules": rules,
        "shift_patterns": patterns,
    }


PATTERN_NAMES = ["早番", "中番", "遅番"]


def infer_patterns(hist_att: pd.DataFrame, stores: pd.DataFrame) -> pd.DataFrame:
    """店ごとのシフトの型。勤怠の shift_type（早番・中番・遅番）ごとに、一番多い (予定開始, 予定終了) を取る。

    店によって営業時間が違うので、型の時刻も店ごとに違う（例：早番が 7:30 始まりの店と 9:00 始まりの店）。
    開店前の準備・閉店後の片付けがあるので、営業時間の外にはみ出していてもそのまま使う。
    """
    h = hist_att[hist_att.shift_type.isin(PATTERN_NAMES) & hist_att.store_id.isin(set(stores.store_id))]
    rows = []
    for (store_id, name), g in h.groupby(["store_id", "shift_type"]):
        s, e = g.groupby(["start_min", "end_min"]).size().sort_index().idxmax()
        s, e = int(s), int(e)
        if s < e:
            rows.append({"store_id": store_id, "name": name, "start_min": s, "end_min": e,
                         "sort_order": PATTERN_NAMES.index(name)})
    return pd.DataFrame(rows, columns=["store_id", "name", "start_min", "end_min", "sort_order"]) \
        .sort_values(["store_id", "sort_order"]).reset_index(drop=True)


WEEKDAY_JA = ["日", "月", "火", "水", "木", "金", "土"]


def infer_rules(hist_att: pd.DataFrame, staff: pd.DataFrame) -> pd.DataFrame:
    """従業員ごとに、曜日別の勤務できる時間帯・週の上限・タグを過去の勤務から推定する。

    - 曜日（0=日〜6=土）ごとに、その曜日に働いたことがあれば [最も早い開始, 最も遅い終了]、なければ勤務不可
    - 週の上限 = 過去で一番多く働いた週の時間（30 分単位に切り上げ）
    - タグ = 土日に一度も入っていない → 平日のみ ／ 平日に一度も入っていない → 土日のみ ／
             平日がすべて 15 時以降開始 → 夕方から ／ すべて 15 時までに終了 → 15時まで
    子育て・学生などの事情はデータから分からないので、タグには付けない（画面で付ける）。
    """
    h = hist_att.copy()
    d = pd.to_datetime(h.work_date)
    h["wd"] = (d.dt.dayofweek + 1) % 7  # pandas は 0=月 → 0=日 にそろえる
    h["week"] = d.dt.to_period("W-SUN").astype(str)
    h["mins"] = h.end_min - h.start_min
    rows = []
    for p in staff.itertuples(index=False):
        x = h[h.employee_id == p.employee_id]
        if x.empty:
            continue
        windows = []
        for wd in range(7):
            y = x[x.wd == wd]
            windows.append([int(y.start_min.min()), int(y.end_min.max())] if len(y) else None)
        weekly = x.groupby("week").mins.sum().max()
        weekend = x[x.wd.isin([0, 6])]
        weekday = x[~x.wd.isin([0, 6])]
        tags = []
        if weekend.empty:
            tags.append("平日のみ")
        if weekday.empty:
            tags.append("土日のみ")
        if len(weekday) and (weekday.start_min >= 15 * 60).all():
            tags.append("夕方から")
        if len(x) and (x.end_min <= 15 * 60).all():
            tags.append("15時まで")
        rows.append({
            "employee_id": p.employee_id,
            "windows": json.dumps(windows),
            "max_weekly_min": int(math.ceil(weekly / 30) * 30),
            "tags": ",".join(tags),
        })
    return pd.DataFrame(rows, columns=["employee_id", "windows", "max_weekly_min", "tags"])


def to_import_json(out: dict[str, pd.DataFrame]) -> dict:
    """アプリの取込画面が読む形（キーは自然キー。アプリ側で uuid を振る）。"""
    p = out["params"].iloc[0].to_dict()
    return {
        "version": 1,
        "generatedAt": datetime.now(timezone.utc).replace(microsecond=0).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "asOfDate": p["as_of"],
        "confirmedMonths": [m for m in str(p["confirmed_months"]).split(",") if m],
        "params": {k: (v.item() if hasattr(v, "item") else v) for k, v in p.items()},
        "stores": [
            {"storeCode": r.store_id, "name": r.store_name, "areaType": r.area_type, "region": r.region,
             "openMin": int(r.open_min), "closeMin": int(r.close_min)}
            for r in out["stores"].itertuples(index=False)
        ],
        "staff": [
            {"employeeCode": r.employee_id, "name": r.name, "homeStoreCode": r.home_store_id,
             "employmentType": r.employment_type, "jobTitle": r.job_title, "hourlyCost": int(r.hourly_cost)}
            for r in out["staff"].itertuples(index=False)
        ],
        "requirements": [
            {"storeCode": r.store_id, "date": r.work_date, "hour": int(r.hour),
             "requiredStaff": int(r.required_staff), "expectedOrders": float(r.expected_orders)}
            for r in out["shift_required"].itertuples(index=False)
        ],
        "shifts": [
            {"employeeCode": r.employee_id, "storeCode": r.store_id, "date": r.work_date,
             "startMin": int(r.start_min), "endMin": int(r.end_min)}
            for r in out["shift_plan_baseline"].itertuples(index=False)
        ],
        "rules": [
            {"employeeCode": r.employee_id, "windows": json.loads(r.windows),
             "maxWeeklyMinutes": int(r.max_weekly_min), "tags": [t for t in r.tags.split(",") if t]}
            for r in out["staff_rules"].itertuples(index=False)
        ],
        "patterns": [
            {"storeCode": r.store_id, "name": r.name, "startMin": int(r.start_min), "endMin": int(r.end_min),
             "sortOrder": int(r.sort_order)}
            for r in out["shift_patterns"].itertuples(index=False)
        ],
    }


# %%
# ---- Fabric で実行する部分 ----------------------------------------------
if "spark" in globals():
    tables = {n: spark.read.table(n).toPandas() for n in
              ["stores", "store_closures", "orders", "employees", "attendance", "calendar"]}
    out = build(tables)
    for name in ["shift_required", "shift_plan_baseline", "staffing_hourly", "staffing_monthly", "staff_rules", "shift_patterns", "params"]:
        (spark.createDataFrame(out[name]).write.mode("overwrite")
         .option("overwriteSchema", True).saveAsTable(name if name != "params" else "shift_params"))
        print(f"{name}: {len(out[name]):,} 行")
    import os
    os.makedirs("/lakehouse/default/Files/exports", exist_ok=True)
    with open("/lakehouse/default/Files/exports/shift_import.json", "w", encoding="utf-8") as f:
        json.dump(to_import_json(out), f, ensure_ascii=False)
    print("Files/exports/shift_import.json を書き出しました")
    display(out["params"])
