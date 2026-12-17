"""nb03 の書き込みを sqlite で確かめる。python -m pytest notebooks/test_nb03.py"""
import json
import runpy
import sqlite3
from datetime import datetime, timezone
from pathlib import Path

import pytest

NB = runpy.run_path(str(Path(__file__).with_name("nb03_write_app_db.py")))
apply_import = NB["apply_import"]
T = {k: k for k in NB["TABLES"]}  # sqlite ではスキーマ名なし

SCHEMA = """
CREATE TABLE Store (id TEXT PRIMARY KEY, storeCode TEXT, name TEXT, areaType TEXT, region TEXT, openMin INT, closeMin INT);
CREATE TABLE Staff (id TEXT PRIMARY KEY, employeeCode TEXT, name TEXT, homeStoreId TEXT, employmentType TEXT, jobTitle TEXT);
CREATE TABLE StaffCost (id TEXT PRIMARY KEY, staffId TEXT, viewerEmail TEXT, hourlyCost INT);
CREATE TABLE Requirement (id TEXT PRIMARY KEY, storeId TEXT, date TEXT, hour INT, requiredStaff INT, expectedOrdersX100 INT);
CREATE TABLE Shift (id TEXT PRIMARY KEY, staffId TEXT, storeId TEXT, date TEXT, startMin INT, endMin INT);
CREATE TABLE Proposal (id TEXT PRIMARY KEY, title TEXT);
CREATE TABLE ProposalEdit (id TEXT PRIMARY KEY, proposalId TEXT);
CREATE TABLE StaffRule (id TEXT PRIMARY KEY, employeeCode TEXT, windowsJson TEXT, maxWeeklyMinutes INT, tags TEXT, note TEXT, source TEXT, updatedBy TEXT);
CREATE TABLE AppUser (id TEXT PRIMARY KEY, email TEXT, name TEXT, role TEXT, storeId TEXT, employeeCode TEXT);
CREATE TABLE AppSetting (id TEXT PRIMARY KEY, "key" TEXT, value TEXT);
CREATE TABLE ShiftPattern (id TEXT PRIMARY KEY, storeId TEXT, name TEXT, startMin INT, endMin INT, sortOrder INT);
CREATE TABLE PeriodConfirmation (id TEXT PRIMARY KEY, storeId TEXT, month TEXT, confirmedAt TEXT, confirmedBy TEXT);
"""

IMP = {
    "asOfDate": "2026-10-14",
    "confirmedMonths": ["2026-10"],
    "params": {"min_staff": 2},
    "stores": [
        {"storeCode": "S01", "name": "京都四条店", "region": "近畿", "openMin": 480, "closeMin": 1200},
        {"storeCode": "S02", "name": "梅田店", "region": "近畿", "openMin": 480, "closeMin": 1260},
    ],
    "staff": [
        {"employeeCode": "E1", "name": "野村", "homeStoreCode": "S01", "hourlyCost": 1200},
        {"employeeCode": "E2", "name": "石川", "homeStoreCode": "S02", "hourlyCost": 1300},
    ],
    "requirements": [{"storeCode": "S01", "date": "2026-10-19", "hour": 9, "requiredStaff": 3, "expectedOrders": 2.34}],
    "shifts": [{"employeeCode": "E1", "storeCode": "S01", "date": "2026-10-19", "startMin": 480, "endMin": 720}],
    "rules": [
        {"employeeCode": "E1", "windows": {"1": [540, 900]}, "maxWeeklyMinutes": 1200, "tags": ["子育て中"]},
        {"employeeCode": "E2", "windows": {}, "maxWeeklyMinutes": 2400, "tags": []},
    ],
    "patterns": [
        {"storeCode": "S01", "name": "早番", "startMin": 480, "endMin": 990, "sortOrder": 0},
        {"storeCode": "S01", "name": "遅番", "startMin": 690, "endMin": 1200, "sortOrder": 2},
    ],
}


@pytest.fixture
def conn():
    c = sqlite3.connect(":memory:")
    c.executescript(SCHEMA)
    # 古い取込が残っている状態：旧店舗 S01、店長が S01 担当、E1 の条件は店長が設定済み、変更案が 1 件
    c.execute("INSERT INTO Store VALUES ('old-s01','S01','旧京都',NULL,NULL,480,1200)")
    c.execute("INSERT INTO AppUser VALUES ('u1','kyoto@x','京都店長','店長','old-s01',NULL)")
    c.execute("INSERT INTO AppUser VALUES ('u2','nomura@example.com','野村','スタッフ',NULL,'E1')")
    c.execute("INSERT INTO AppUser VALUES ('u3','area@x','エリア','エリアマネージャー',NULL,NULL)")
    c.execute("INSERT INTO StaffRule VALUES ('r1','E1','{}',NULL,'学生',NULL,'設定','kyoto@x')")
    c.execute("INSERT INTO StaffRule VALUES ('r2','E9','{}',NULL,NULL,NULL,'推定',NULL)")
    c.execute("INSERT INTO Proposal VALUES ('p1','古い変更案')")
    c.commit()
    return c


def test_replaces_master_and_plan(conn):
    r = apply_import(conn, IMP, T, datetime(2026, 10, 14, tzinfo=timezone.utc))
    assert r["stores"] == 2 and r["shifts"] == 1
    assert conn.execute("SELECT COUNT(*) FROM Store").fetchone()[0] == 2
    assert conn.execute("SELECT COUNT(*) FROM Proposal").fetchone()[0] == 0
    sid = conn.execute("SELECT id FROM Store WHERE storeCode='S01'").fetchone()[0]
    assert conn.execute("SELECT storeId FROM Shift").fetchone()[0] == sid
    assert conn.execute("SELECT expectedOrdersX100 FROM Requirement").fetchone()[0] == 234


def test_keeps_rules_set_by_people(conn):
    r = apply_import(conn, IMP, T)
    assert r["rules_kept"] == 1
    rows = dict(conn.execute("SELECT employeeCode, source FROM StaffRule").fetchall())
    assert rows == {"E1": "設定", "E2": "推定"}  # E1 は設定済みを残し、E9 の推定は消える
    assert conn.execute("SELECT tags FROM StaffRule WHERE employeeCode='E1'").fetchone()[0] == "学生"


def test_relinks_users_by_store_code(conn):
    apply_import(conn, IMP, T)
    sid = conn.execute("SELECT id FROM Store WHERE storeCode='S01'").fetchone()[0]
    assert conn.execute("SELECT storeId FROM AppUser WHERE id='u1'").fetchone()[0] == sid


def test_relinks_when_db_returns_upper_case_ids(conn):
    # SQL Server は uniqueidentifier を大文字で返すが、アプリは storeId を小文字で持つ
    conn.execute("UPDATE Store SET id='OLD-S01'")
    conn.commit()
    apply_import(conn, IMP, T)
    sid = conn.execute("SELECT id FROM Store WHERE storeCode='S01'").fetchone()[0]
    assert conn.execute("SELECT storeId FROM AppUser WHERE id='u1'").fetchone()[0] == sid


def test_staff_cost_ids_are_lower_case(conn):
    apply_import(conn, IMP, T)
    conn.execute("UPDATE Staff SET id=UPPER(id)")  # SQL Server から読んだときの形
    conn.commit()
    NB["sync_staff_costs"](conn, IMP, T)
    ids = {s for (s,) in conn.execute("SELECT staffId FROM StaffCost")}
    assert ids and all(s == s.lower() for s in ids)


def test_settings(conn):
    conn.execute("INSERT INTO AppSetting VALUES ('a1','asOfDate','2026-09-01')")  # 前のデモの「今日」
    apply_import(conn, IMP, T, datetime(2026, 10, 1, tzinfo=timezone.utc))
    s = dict(conn.execute('SELECT "key", value FROM AppSetting').fetchall())
    assert s["asOfDate"] == "2026-10-14"  # 取込ファイルの今日で上書き
    assert "planFrom" not in s and "planTo" not in s
    assert json.loads(s["params"]) == {"min_staff": 2}
    apply_import(conn, IMP, T)  # 2 回目も重複しない
    assert conn.execute('SELECT COUNT(*) FROM AppSetting WHERE "key"=\'asOfDate\'').fetchone()[0] == 1


def test_writes_confirmations_for_each_store(conn):
    r = apply_import(conn, IMP, T)
    assert r["confirmations"] == 2
    rows = conn.execute("SELECT storeId, month, confirmedBy FROM PeriodConfirmation ORDER BY storeId").fetchall()
    sids = sorted(x for (x,) in conn.execute("SELECT id FROM Store"))
    assert rows == [(sids[0], "2026-10", "取込"), (sids[1], "2026-10", "取込")]


def test_rerun_replaces_confirmations(conn):
    apply_import(conn, IMP, T)
    apply_import(conn, IMP, T)
    assert conn.execute("SELECT COUNT(*) FROM PeriodConfirmation").fetchone()[0] == 2


def test_all_or_nothing(conn):
    bad = json.loads(json.dumps(IMP))
    bad["staff"][0]["homeStoreCode"] = "NOPE"  # 存在しない店舗 → 途中で失敗
    with pytest.raises(KeyError):
        apply_import(conn, bad, T)
    assert conn.execute("SELECT name FROM Store").fetchall() == [("旧京都",)]
    assert conn.execute("SELECT COUNT(*) FROM Proposal").fetchone()[0] == 1


def test_wages_only_for_managers(conn):
    r = apply_import(conn, IMP, T)
    assert r["cost_rows"] == 4  # 見てよい人 2 人（京都店長・エリア）× 従業員 2 人
    viewers = {v for (v,) in conn.execute("SELECT DISTINCT viewerEmail FROM StaffCost")}
    assert viewers == {"kyoto@x", "area@x"}  # スタッフ（野村）の行は作らない
    assert "hourlyCost" not in [c[1] for c in conn.execute("PRAGMA table_info(Staff)")]


def test_sync_after_adding_a_manager(conn):
    sync = NB["sync_staff_costs"]
    apply_import(conn, IMP, T)
    conn.execute("INSERT INTO AppUser VALUES ('u4','umeda@x','梅田店長','店長',NULL,NULL)")
    conn.commit()
    assert sync(conn, IMP, T) == 6
    assert conn.execute("SELECT COUNT(*) FROM StaffCost WHERE viewerEmail='umeda@x'").fetchone()[0] == 2


def test_writes_patterns_linked_to_new_store_ids(conn):
    conn.execute("INSERT INTO ShiftPattern VALUES ('old','old-s01','早番',0,60,0)")
    r = apply_import(conn, IMP, T)
    assert r["patterns"] == 2
    sid = conn.execute("SELECT id FROM Store WHERE storeCode='S01'").fetchone()[0]
    rows = conn.execute("SELECT storeId, name, startMin, endMin FROM ShiftPattern ORDER BY sortOrder").fetchall()
    assert rows == [(sid, "早番", 480, 990), (sid, "遅番", 690, 1200)]
