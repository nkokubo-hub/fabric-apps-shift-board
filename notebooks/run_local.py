"""nb02 を手元で実行する（Fabric なしで中身を確かめる用）。

python -I notebooks/run_local.py <contoso-coffee-dummy-data/data のパス> <出力フォルダ>
"""
import glob
import json
import runpy
import sys
from pathlib import Path

import pandas as pd


def load_tables(data_dir: str) -> dict[str, pd.DataFrame]:
    d = Path(data_dir)
    orders = pd.concat(
        pd.read_csv(f, usecols=["order_id", "order_datetime", "channel", "store_id", "order_status"])
        for f in sorted(glob.glob(str(d / "01_retail_ec/orders/*.csv")))
    )
    return {
        "stores": pd.read_csv(d / "01_retail_ec/stores.csv"),
        "store_closures": pd.read_csv(d / "01_retail_ec/store_closures.csv"),
        "orders": orders,
        "employees": pd.read_csv(d / "04_hr_attendance/employees.csv"),
        "attendance": pd.read_csv(d / "04_hr_attendance/attendance.csv"),
        "calendar": pd.read_csv(d / "00_common/calendar.csv"),
    }


def load_nb02():
    return runpy.run_path(str(Path(__file__).with_name("nb02_build_shift_inputs.py")))


if __name__ == "__main__":
    data_dir, out_dir = sys.argv[1], Path(sys.argv[2])
    out_dir.mkdir(parents=True, exist_ok=True)
    nb = load_nb02()
    out = nb["build"](load_tables(data_dir))
    for name, df in out.items():
        df.to_csv(out_dir / f"{name}.csv", index=False)
        print(f"{name}: {len(df):,} 行")
    (out_dir / "shift_import.json").write_text(
        json.dumps(nb["to_import_json"](out), ensure_ascii=False), encoding="utf-8"
    )
    print(out["params"].T)
