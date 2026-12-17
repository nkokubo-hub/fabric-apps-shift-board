# Fabric notebook source
# nb01_ingest — Contoso Coffee の CSV をレイクハウスの Delta テーブルにする
#
# 前提：
#   - このノートブックの既定のレイクハウスに、ZIP の data/ 配下を
#     Files/contoso/ としてフォルダーごとアップロードしてある
#     （例：Files/contoso/01_retail_ec/orders/orders_2026.csv）
#   - 使うのはシフト計画に必要な 6 テーブルだけ

# %%
spark.conf.set("spark.sql.session.timeZone", "UTC")  # CSV の日本時間をそのままの値で扱う

BASE = "Files/contoso"

SOURCES = {
    # テーブル名: (パス, 日時として読む列)
    "stores":         (f"{BASE}/01_retail_ec/stores.csv", []),
    "store_closures": (f"{BASE}/01_retail_ec/store_closures.csv", []),
    "orders":         (f"{BASE}/01_retail_ec/orders/", ["order_datetime"]),
    "employees":      (f"{BASE}/04_hr_attendance/employees.csv", []),
    "attendance":     (f"{BASE}/04_hr_attendance/attendance.csv", []),
    "calendar":       (f"{BASE}/00_common/calendar.csv", []),
}

# 時刻だけの列（'HH:MM'）。文字列のまま残す
TIME_COLS = {
    "stores": ["open_time", "close_time"],
    "attendance": ["scheduled_start", "scheduled_end"],
}

# %%
from pyspark.sql import functions as F

for table, (path, ts_cols) in SOURCES.items():
    df = (
        spark.read.option("header", True)
        .option("inferSchema", True)
        .csv(path)
    )
    for c in ts_cols:
        df = df.withColumn(c, F.to_timestamp(c, "yyyy-MM-dd HH:mm:ss"))
    # 時刻だけの列（'09:00'）は文字列のまま残す。Fabric の Spark は inferSchema で
    # 今日の日付つきの日時にしてしまう（nb02 は 'HH:MM' の文字列を前提にしている）
    for c in TIME_COLS.get(table, []):
        if dict(df.dtypes)[c] != "string":
            df = df.withColumn(c, F.date_format(c, "HH:mm"))
    # 日付の列は文字列のまま残す（'YYYY-MM-DD'）。アプリ側も文字列で扱う
    for c, t in df.dtypes:
        if t == "date":
            df = df.withColumn(c, F.date_format(c, "yyyy-MM-dd"))
    df.write.mode("overwrite").option("overwriteSchema", True).saveAsTable(table)
    print(f"{table}: {spark.table(table).count():,} 行")
