# Fabric notebook source
# nb03_write_app_db — nb02 の結果を、アプリの SQL データベースへ直接書き込む
#
# これまで：nb02 → shift_import.json をダウンロード → アプリの「取込」画面でアップロード（人の手が挟まる）
# これから：nb02 → このノートブック → アプリの SQL データベース（Fabric の中で完結。1 つのトランザクション）
#
# アプリの「取込」画面と同じことをする：
#   - 店舗・従業員・必要人数・シフトは入れ替える（変更案も消える）
#   - 勤務条件は、店長・本人が設定したもの（source='設定'）を残し、推定のものだけ入れ替える
#   - 利用者（AppUser）の担当店舗は、店舗コードで新しい店舗 ID に付け直す
#   - 時給は StaffCost に「従業員 × 見てよい人（店長・エリアマネージャー・管理者）」の行で書く。
#     アプリ側のポリシーで、各自は viewerEmail が自分の行しか読めない（スタッフには行を作らない）。
#     利用者を足した・役割を変えたときは、最後のセルの sync_staff_costs だけを動かし直す
#   - 計画週・取込日時・「今日」（デモ用）を AppSetting に書く
#
# 【要確認】実環境で確かめること
#   1. アプリの SQL データベースの接続先（SQL_SERVER / SQL_DATABASE）
#      → ワークスペースの SQL データベースの「設定 → 接続文字列」から
#   2. テーブル名と列名（TABLES）。Rayfin はエンティティ名からテーブルを作る。
#      列名はプロパティ名と同じ想定。違ったら TABLES を直す
#   3. ノートブックのトークンで SQL データベースに入れるか（audience は https://database.windows.net/）
#
# 手元では sqlite で同じ処理を試せる（test_nb03.py）。

# %%
import json
import struct
import uuid
from datetime import date, datetime, timedelta, timezone

SQL_SERVER = "<サーバー名>.database.fabric.microsoft.com,1433"   # 【要確認】
SQL_DATABASE = "<データベース名>"                            # 【要確認】
IMPORT_PATH = "/lakehouse/default/Files/exports/shift_import.json"  # nb02 の出力

# エンティティ名 → テーブル名（【要確認】Rayfin が作った実際の名前に合わせる）
TABLES = {
    "Store": "dbo.Stores",
    "Staff": "dbo.Staff",
    "Requirement": "dbo.Requirements",
    "Shift": "dbo.Shifts",
    "Proposal": "dbo.Proposals",
    "ProposalEdit": "dbo.ProposalEdits",
    "StaffCost": "dbo.StaffCosts",
    "StaffRule": "dbo.StaffRules",
    "AppUser": "dbo.AppUsers",
    "AppSetting": "dbo.AppSettings",
    "ShiftPattern": "dbo.ShiftPatterns",
    "PeriodConfirmation": "dbo.PeriodConfirmations",
}


# %%
def _new_id() -> str:
    return str(uuid.uuid4())


def _id_text(v) -> str:
    """ID を、アプリが文字列の列（storeId, staffId など）に持つ形（小文字）にする。
    SQL Server は uniqueidentifier を大文字で返すので、そのままでは一致しない。"""
    return str(v).lower()


def _insert_many(cur, table: str, rows: list[dict]) -> None:
    if not rows:
        return
    cols = list(rows[0].keys())
    if hasattr(cur, "fast_executemany"):  # pyodbc：まとめて送る（sqlite には無い）
        cur.fast_executemany = True
    sql = f"INSERT INTO {table} ({', '.join(cols)}) VALUES ({', '.join('?' for _ in cols)})"
    cur.executemany(sql, [tuple(r[c] for c in cols) for r in rows])


def _set_setting(cur, t: dict, key: str, value: str) -> None:
    cur.execute(f"SELECT id FROM {t['AppSetting']} WHERE [key] = ?", (key,))
    row = cur.fetchone()
    if row:
        cur.execute(f"UPDATE {t['AppSetting']} SET value = ? WHERE id = ?", (value, row[0]))
    else:
        cur.execute(f"INSERT INTO {t['AppSetting']} (id, [key], value) VALUES (?, ?, ?)", (_new_id(), key, value))


COST_VIEWER_ROLES = ("店長", "エリアマネージャー", "管理者")


def _write_staff_costs(cur, t: dict, wage_by_code: dict[str, int]) -> int:
    """StaffCost を作り直す。見てよい人 × 従業員 の行。返り値は書いた行数。"""
    cur.execute(f"SELECT id, employeeCode FROM {t['Staff']}")
    staff = cur.fetchall()
    marks = ", ".join("?" for _ in COST_VIEWER_ROLES)
    cur.execute(f"SELECT email FROM {t['AppUser']} WHERE role IN ({marks})", COST_VIEWER_ROLES)
    viewers = sorted({r[0].strip() for r in cur.fetchall() if r[0]})
    cur.execute(f"DELETE FROM {t['StaffCost']}")
    rows = [
        {"id": _new_id(), "staffId": _id_text(sid), "viewerEmail": v, "hourlyCost": int(wage_by_code[code])}
        for v in viewers for sid, code in staff if code in wage_by_code
    ]
    _insert_many(cur, t["StaffCost"], rows)
    return len(rows)


def sync_staff_costs(conn, imp: dict, t: dict = TABLES) -> int:
    """利用者を足した・役割を変えたあとに、時給を見てよい人の行だけ作り直す。"""
    cur = conn.cursor()
    try:
        n = _write_staff_costs(cur, t, {s["employeeCode"]: s["hourlyCost"] for s in imp["staff"]})
        conn.commit()
        return n
    except Exception:
        conn.rollback()
        raise


def apply_import(conn, imp: dict, t: dict = TABLES, now: datetime | None = None) -> dict:
    """取込データ（shift_import.json と同じ形）をアプリの DB に書く。全部成功するか、何も書かないか。"""
    now = now or datetime.now(timezone.utc)
    cur = conn.cursor()
    try:
        # 付け直しに使う：古い店舗 ID → 店舗コード
        cur.execute(f"SELECT id, storeCode FROM {t['Store']}")
        code_of_old_store = {_id_text(r[0]): r[1] for r in cur.fetchall()}

        # デモの状態に戻す：変更案・確定の記録・シフトも入れ替える（本番の運用で毎月流すものではない）
        for name in ["ProposalEdit", "Proposal", "PeriodConfirmation", "Shift", "Requirement", "ShiftPattern", "Staff", "Store"]:
            cur.execute(f"DELETE FROM {t[name]}")

        store_id = {s["storeCode"]: _new_id() for s in imp["stores"]}
        _insert_many(cur, t["Store"], [
            {"id": store_id[s["storeCode"]], "storeCode": s["storeCode"], "name": s["name"],
             "areaType": s.get("areaType"), "region": s.get("region"),
             "openMin": s["openMin"], "closeMin": s["closeMin"]}
            for s in imp["stores"]
        ])

        staff_id = {s["employeeCode"]: _new_id() for s in imp["staff"]}
        _insert_many(cur, t["Staff"], [
            {"id": staff_id[s["employeeCode"]], "employeeCode": s["employeeCode"], "name": s["name"],
             "homeStoreId": store_id[s["homeStoreCode"]], "employmentType": s.get("employmentType"),
             "jobTitle": s.get("jobTitle")}
            for s in imp["staff"]
        ])

        _insert_many(cur, t["Requirement"], [
            {"id": _new_id(), "storeId": store_id[r["storeCode"]], "date": r["date"], "hour": r["hour"],
             "requiredStaff": r["requiredStaff"], "expectedOrdersX100": round(r["expectedOrders"] * 100)}
            for r in imp["requirements"]
        ])

        # シフトの型（店ごとの早番・中番・遅番）
        _insert_many(cur, t["ShiftPattern"], [
            {"id": _new_id(), "storeId": store_id[p["storeCode"]], "name": p["name"],
             "startMin": p["startMin"], "endMin": p["endMin"], "sortOrder": p["sortOrder"]}
            for p in imp.get("patterns", [])
        ])

        _insert_many(cur, t["Shift"], [
            {"id": _new_id(), "staffId": staff_id[s["employeeCode"]], "storeId": store_id[s["storeCode"]],
             "date": s["date"], "startMin": s["startMin"], "endMin": s["endMin"]}
            for s in imp["shifts"]
        ])

        # 確定済みの月：全店がその月を確定した状態にする
        confirmed_at = now.replace(microsecond=0, tzinfo=None)
        confirmations = [
            {"id": _new_id(), "storeId": sid, "month": m, "confirmedAt": confirmed_at, "confirmedBy": "取込"}
            for m in imp["confirmedMonths"] for sid in store_id.values()
        ]
        _insert_many(cur, t["PeriodConfirmation"], confirmations)

        # 勤務条件：設定済み（source='設定'）は残す
        cur.execute(f"SELECT employeeCode FROM {t['StaffRule']} WHERE source = ?", ("設定",))
        keep = {r[0] for r in cur.fetchall()}
        cur.execute(f"DELETE FROM {t['StaffRule']} WHERE source <> ?", ("設定",))
        _insert_many(cur, t["StaffRule"], [
            {"id": _new_id(), "employeeCode": r["employeeCode"], "windowsJson": json.dumps(r["windows"]),
             "maxWeeklyMinutes": r.get("maxWeeklyMinutes"), "tags": ",".join(r.get("tags") or []) or None,
             "source": "推定"}
            for r in imp.get("rules", []) if r["employeeCode"] not in keep
        ])

        # 利用者の担当店舗を付け直す
        cur.execute(f"SELECT id, storeId FROM {t['AppUser']} WHERE storeId IS NOT NULL")
        relinked = 0
        for uid, old in cur.fetchall():
            nxt = store_id.get(code_of_old_store.get(_id_text(old), ""))
            cur.execute(f"UPDATE {t['AppUser']} SET storeId = ? WHERE id = ?", (nxt, uid))
            relinked += 1

        cost_rows = _write_staff_costs(cur, t, {s["employeeCode"]: s["hourlyCost"] for s in imp["staff"]})

        stamp = now.replace(microsecond=0).isoformat().replace("+00:00", "Z")
        # 計画週の設定は使わなくなった（月の範囲は今日から決まる）
        cur.execute(f"DELETE FROM {t['AppSetting']} WHERE [key] IN (?, ?, ?)", ("planFrom", "planTo", "wishDeadlineDays"))
        _set_setting(cur, t, "asOfDate", imp["asOfDate"])
        _set_setting(cur, t, "importedAt", stamp)
        _set_setting(cur, t, "params", json.dumps(imp.get("params", {}), ensure_ascii=False)[:2000])
        _set_setting(cur, t, "lastPlanChange", stamp)

        conn.commit()
        return {"stores": len(imp["stores"]), "staff": len(imp["staff"]),
                "requirements": len(imp["requirements"]), "shifts": len(imp["shifts"]),
                "patterns": len(imp.get("patterns", [])), "confirmations": len(confirmations),
                "rules_kept": len(keep), "users_relinked": relinked, "cost_rows": cost_rows}
    except Exception:
        conn.rollback()
        raise


# %%
# ---- Fabric で実行する部分 ----------------------------------------------
if "spark" in globals():
    import pyodbc
    import notebookutils  # Fabric のノートブックに入っている

    token = notebookutils.credentials.getToken("https://database.windows.net/").encode("utf-16-le")
    attrs = {1256: struct.pack(f"<I{len(token)}s", len(token), token)}  # SQL_COPT_SS_ACCESS_TOKEN
    conn = pyodbc.connect(
        f"Driver={{ODBC Driver 18 for SQL Server}};Server={SQL_SERVER};Database={SQL_DATABASE};Encrypt=yes;",
        attrs_before=attrs, autocommit=False,
    )
    with open(IMPORT_PATH, encoding="utf-8") as f:
        imp = json.load(f)
    result = apply_import(conn, imp)
    print(result)

# %%
# 利用者を足した・役割を変えたときは、このセルだけ動かす（時給を見てよい人の行を作り直す）
if "spark" in globals():
    print("時給の行:", sync_staff_costs(conn, imp))
