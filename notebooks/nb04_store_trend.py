# Fabric notebook source
# nb04_store_trend — アプリで気づいた「梅田は人が余り、京都は足りない」を、レイクハウスで確かめる
#
# 入力：nb02 が作った staffing_monthly（店舗 × 月の 1 日あたり客数・配置時間）と stores（nb01 の元テーブル）
# 出力：グラフ（ノートブックに表示）と、記事 7 章の数字
#
# SQL 分析エンドポイントで同じことを見るなら：
#   SELECT m.store_id, s.store_name, m.year_month, m.orders_per_day, m.staff_hours_per_day, m.orders_per_staff_hour
#   FROM staffing_monthly m JOIN stores s ON s.store_id = m.store_id
#   WHERE s.store_name IN (N'梅田店', N'京都四条店')
#   ORDER BY m.store_id, m.year_month;

# %%
# グラフの日本語用のフォント（Fabric の Spark 環境には日本語フォントが入っていない）
%pip install -q matplotlib-fontja

# %%
import pandas as pd

try:
    import matplotlib_fontja  # noqa: F401  日本語フォントを matplotlib に登録する
except ImportError:
    pass

STORES = {"梅田店": "#6ccbd4", "京都四条店": "#ec7a97"}  # アプリと同じ色（余り＝ミント、不足＝ラズベリー）


def trend(monthly: pd.DataFrame, stores: pd.DataFrame) -> pd.DataFrame:
    """梅田・京都の月ごとの 1 日あたり客数・配置時間・1 人 1 時間あたり客数。"""
    m = monthly.merge(stores[["store_id", "store_name"]], on="store_id")
    m = m[m.store_name.isin(STORES)]
    return m[["store_name", "year_month", "orders_per_day", "staff_hours_per_day", "orders_per_staff_hour"]] \
        .sort_values(["store_name", "year_month"]).reset_index(drop=True)


def plot(t: pd.DataFrame, closed_on: str | None = None):
    import matplotlib.pyplot as plt

    fig, axes = plt.subplots(1, 2, figsize=(12, 4.2), sharex=True)
    for name, color in STORES.items():
        d = t[t.store_name == name]
        axes[0].plot(d.year_month, d.orders_per_day, color=color, lw=2.5, label=name)
        axes[1].plot(d.year_month, d.staff_hours_per_day, color=color, lw=2.5, label=name)
    axes[0].set_title("1 日あたり客数（件）")
    axes[1].set_title("1 日あたり配置時間（人時）")
    for ax in axes:
        ax.grid(axis="y", alpha=.3)
        ax.spines[["top", "right"]].set_visible(False)
        ax.tick_params(axis="x", rotation=60, labelsize=8)
        if closed_on:
            ym = closed_on[:7]
            if ym in set(t.year_month):
                ax.axvline(ym, color="#6b4430", ls="--", lw=1)
                ax.text(ym, ax.get_ylim()[1], " 心斎橋店 閉店", color="#6b4430", fontsize=9, va="top")
    axes[0].legend(frameon=False)
    fig.tight_layout()
    return fig


# %%
# ---- Fabric で実行する部分 ----------------------------------------------
if "spark" in globals():
    monthly = spark.read.table("staffing_monthly").toPandas()
    stores = spark.read.table("stores").toPandas()
    t = trend(monthly, stores)
    display(t)
    # 心斎橋店の閉店日（stores.close_date）
    shinsai = stores[stores.store_name.str.contains("心斎橋")]
    closed_on = str(shinsai.iloc[0].close_date) if len(shinsai) else None
    print("心斎橋店の閉店日:", closed_on)
    plot(t, closed_on)
