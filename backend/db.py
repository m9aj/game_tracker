import csv
import io
import json
import sqlite3
from datetime import datetime
from pathlib import Path
from typing import Any, Optional

DATA_DIR = Path("/app/data")
DB_PATH = (DATA_DIR / "games.db") if DATA_DIR.exists() else (Path(__file__).parent.parent / "games.db")

VALID_STATUSES = {"Backlog", "Playing", "Completed", "Paused", "Dropped"}


def get_conn() -> sqlite3.Connection:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(DB_PATH))
    conn.row_factory = sqlite3.Row
    return conn


def init_db() -> None:
    with get_conn() as conn:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS games (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                steam_app_id INTEGER UNIQUE,
                status TEXT NOT NULL DEFAULT 'Backlog',
                purchase_date TEXT DEFAULT '',
                started_date TEXT DEFAULT '',
                completed_date TEXT DEFAULT '',
                play_count INTEGER NOT NULL DEFAULT 0,
                playtime_minutes INTEGER NOT NULL DEFAULT 0,
                rating INTEGER,
                notes TEXT DEFAULT '',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
        """)
        conn.execute("""
            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL DEFAULT ''
            )
        """)
        cols = {row["name"] for row in conn.execute("PRAGMA table_info(games)").fetchall()}
        if "cover_url" not in cols:
            conn.execute("ALTER TABLE games ADD COLUMN cover_url TEXT NOT NULL DEFAULT ''")
        if "hidden" not in cols:
            conn.execute("ALTER TABLE games ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0")
        if "up_next" not in cols:
            conn.execute("ALTER TABLE games ADD COLUMN up_next INTEGER NOT NULL DEFAULT 0")
        if "is_vr" not in cols:
            conn.execute("ALTER TABLE games ADD COLUMN is_vr INTEGER NOT NULL DEFAULT 0")
        conn.commit()


def _now_iso() -> str:
    return datetime.now().isoformat(timespec="seconds")


def _clean_int(val: Any, default: Optional[int] = None) -> Optional[int]:
    if val is None or val == "":
        return default
    return int(val)


def _clean_date(val: Any) -> str:
    return str(val).strip() if val else ""


def _normalize_status(status: Optional[str], started: str, completed: str) -> str:
    if status and status in VALID_STATUSES:
        return status
    if completed:
        return "Completed"
    if started:
        return "Playing"
    return "Backlog"


def row_to_dict(row: sqlite3.Row) -> dict:
    return dict(row)


def list_games() -> list[dict]:
    with get_conn() as conn:
        rows = conn.execute("SELECT * FROM games ORDER BY updated_at DESC, id DESC").fetchall()
        return [row_to_dict(r) for r in rows]


def get_game(game_id: int) -> Optional[dict]:
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM games WHERE id = ?", (game_id,)).fetchone()
        return row_to_dict(row) if row else None


def get_stats(current_year: Optional[str] = None) -> dict:
    if not current_year:
        current_year = str(datetime.now().year)
    with get_conn() as conn:
        rows = conn.execute("SELECT status, completed_date, play_count, playtime_minutes, hidden, up_next FROM games").fetchall()
    active = [r for r in rows if not r["hidden"]]
    hidden_count = len(rows) - len(active)
    total = len(active)
    playing = sum(1 for r in active if r["status"] == "Playing")
    completed = sum(1 for r in active if r["status"] == "Completed")
    backlog = sum(1 for r in active if r["status"] == "Backlog")
    paused = sum(1 for r in active if r["status"] == "Paused")
    dropped = sum(1 for r in active if r["status"] == "Dropped")
    completed_this_year = sum(
        1 for r in active
        if r["status"] == "Completed" and (r["completed_date"] or "").startswith(current_year)
    )
    total_playthroughs = sum(int(r["play_count"] or 0) for r in active)
    total_hours = round(sum(int(r["playtime_minutes"] or 0) for r in active) / 60.0, 1)
    return {
        "total": total,
        "playing": playing,
        "completed": completed,
        "backlog": backlog,
        "paused": paused,
        "dropped": dropped,
        "hidden_count": hidden_count,
        "up_next_count": sum(1 for r in active if r["up_next"]),
        "up_next_count": sum(1 for r in active if r["up_next"]),
        "completed_this_year": completed_this_year,
        "total_playthroughs": total_playthroughs,
        "total_hours": total_hours,
        "current_year": current_year,
    }


def get_cover_url_by_app_id(app_id: int) -> str:
    with get_conn() as conn:
        row = conn.execute("SELECT cover_url FROM games WHERE steam_app_id = ?", (app_id,)).fetchone()
        return (row["cover_url"] or "") if row else ""


def set_cover_url_by_app_id(app_id: int, cover_url: str) -> None:
    with get_conn() as conn:
        conn.execute(
            "UPDATE games SET cover_url = ?, updated_at = ? WHERE steam_app_id = ?",
            (cover_url, _now_iso(), app_id),
        )
        conn.commit()


def fill_game_dates(game_id: int, started_date: str = "", completed_date: str = "") -> bool:
    existing = get_game(game_id)
    if not existing:
        return False
    new_started = existing["started_date"] or started_date
    new_completed = existing["completed_date"] or completed_date
    if new_started == existing["started_date"] and new_completed == existing["completed_date"]:
        return False
    new_status = existing["status"]
    if new_started and new_status == "Backlog":
        new_status = "Playing"
    if new_completed and new_status in ("Backlog", "Playing"):
        new_status = "Completed"
    with get_conn() as conn:
        conn.execute(
            "UPDATE games SET started_date = ?, completed_date = ?, status = ?, updated_at = ? WHERE id = ?",
            (new_started, new_completed, new_status, _now_iso(), game_id),
        )
        conn.commit()
    return True


def toggle_up_next(game_id: int) -> Optional[dict]:
    now = _now_iso()
    with get_conn() as conn:
        row = conn.execute("SELECT up_next FROM games WHERE id = ?", (game_id,)).fetchone()
        if not row:
            return None
        new_val = 0 if row["up_next"] else 1
        conn.execute(
            "UPDATE games SET up_next = ?, updated_at = ? WHERE id = ?",
            (new_val, now, game_id),
        )
        conn.commit()
    return get_game(game_id)


def toggle_vr(game_id: int) -> Optional[dict]:
    now = _now_iso()
    with get_conn() as conn:
        row = conn.execute("SELECT is_vr FROM games WHERE id = ?", (game_id,)).fetchone()
        if not row:
            return None
        new_val = 0 if row["is_vr"] else 1
        conn.execute("UPDATE games SET is_vr = ?, updated_at = ? WHERE id = ?", (new_val, now, game_id))
        conn.commit()
    return get_game(game_id)


def bulk_set_vr(app_ids: list[int]) -> int:
    if not app_ids:
        return 0
    now = _now_iso()
    placeholders = ",".join("?" for _ in app_ids)
    with get_conn() as conn:
        cur = conn.execute(
            f"UPDATE games SET is_vr = 1, updated_at = ? WHERE steam_app_id IN ({placeholders}) AND is_vr = 0",
            [now, *app_ids],
        )
        conn.commit()
        return cur.rowcount


def set_game_hidden(game_id: int, hidden: bool) -> Optional[dict]:
    if not get_game(game_id):
        return None
    with get_conn() as conn:
        conn.execute(
            "UPDATE games SET hidden = ?, updated_at = ? WHERE id = ?",
            (1 if hidden else 0, _now_iso(), game_id),
        )
        conn.commit()
    return get_game(game_id)


def create_game(payload: dict) -> dict:
    title = str(payload.get("title", "")).strip()
    if not title:
        raise ValueError("Title is required")
    steam_app_id = _clean_int(payload.get("steam_app_id"), None)
    purchase_date = _clean_date(payload.get("purchase_date"))
    started_date = _clean_date(payload.get("started_date"))
    completed_date = _clean_date(payload.get("completed_date"))
    status = _normalize_status(payload.get("status"), started_date, completed_date)
    play_count = max(0, _clean_int(payload.get("play_count"), 0) or 0)
    playtime_minutes = max(0, _clean_int(payload.get("playtime_minutes"), 0) or 0)
    rating = _clean_int(payload.get("rating"), None)
    if rating is not None and not (1 <= rating <= 5):
        raise ValueError("Rating must be between 1 and 5")
    notes = str(payload.get("notes") or "").strip()
    is_vr = int(bool(payload.get("is_vr", 0)))
    now = _now_iso()

    with get_conn() as conn:
        cur = conn.execute(
            """
            INSERT INTO games (
                title, steam_app_id, status, is_vr, purchase_date, started_date,
                completed_date, play_count, playtime_minutes, rating, notes,
                created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                title, steam_app_id, status, is_vr, purchase_date, started_date,
                completed_date, play_count, playtime_minutes, rating, notes,
                now, now,
            ),
        )
        conn.commit()
        return get_game(cur.lastrowid)


def update_game(game_id: int, payload: dict) -> Optional[dict]:
    existing = get_game(game_id)
    if not existing:
        return None
    title = str(payload.get("title", existing["title"])).strip()
    if not title:
        raise ValueError("Title is required")
    steam_app_id = _clean_int(payload.get("steam_app_id", existing["steam_app_id"]), None)
    purchase_date = _clean_date(payload.get("purchase_date", existing["purchase_date"]))
    started_date = _clean_date(payload.get("started_date", existing["started_date"]))
    completed_date = _clean_date(payload.get("completed_date", existing["completed_date"]))
    raw_status = payload.get("status", existing["status"])
    status = raw_status if raw_status in VALID_STATUSES else _normalize_status(None, started_date, completed_date)
    if "status" in payload and status in ("Playing", "Backlog", "Paused") and not payload.get("completed_date"):
        completed_date = ""
    if "status" in payload and status == "Backlog" and not payload.get("started_date"):
        started_date = ""
    up_next = int(bool(payload.get("up_next", existing.get("up_next", 0))))
    if "status" in payload and status == "Completed" and not payload.get("up_next"):
        up_next = 0
    is_vr = int(bool(payload.get("is_vr", existing.get("is_vr", 0))))
    play_count = max(0, _clean_int(payload.get("play_count", existing["play_count"]), 0) or 0)
    playtime_minutes = max(0, _clean_int(payload.get("playtime_minutes", existing["playtime_minutes"]), 0) or 0)
    rating = _clean_int(payload.get("rating", existing["rating"]), None)
    if rating is not None and not (1 <= rating <= 5):
        raise ValueError("Rating must be between 1 and 5")
    notes = str(payload.get("notes", existing["notes"]) or "").strip()
    now = _now_iso()

    with get_conn() as conn:
        conn.execute(
            """
            UPDATE games
            SET title = ?, steam_app_id = ?, status = ?, up_next = ?, is_vr = ?, purchase_date = ?,
                started_date = ?, completed_date = ?, play_count = ?,
                playtime_minutes = ?, rating = ?, notes = ?, updated_at = ?
            WHERE id = ?
            """,
            (
                title, steam_app_id, status, up_next, is_vr, purchase_date, started_date,
                completed_date, play_count, playtime_minutes, rating, notes,
                now, game_id,
            ),
        )
        conn.commit()
    return get_game(game_id)


def delete_game(game_id: int) -> bool:
    with get_conn() as conn:
        cur = conn.execute("DELETE FROM games WHERE id = ?", (game_id,))
        conn.commit()
        return cur.rowcount > 0


def increment_play(game_id: int) -> Optional[dict]:
    existing = get_game(game_id)
    if not existing:
        return None
    now = _now_iso()
    with get_conn() as conn:
        conn.execute(
            "UPDATE games SET play_count = play_count + 1, updated_at = ? WHERE id = ?",
            (now, game_id),
        )
        conn.commit()
    return get_game(game_id)


def mark_started_today(game_id: int, today_str: Optional[str] = None) -> Optional[dict]:
    existing = get_game(game_id)
    if not existing:
        return None
    today = today_str or datetime.now().strftime("%Y-%m-%d")
    now = _now_iso()
    new_status = "Playing" if existing["status"] in ("Backlog", "Paused") else existing["status"]
    new_count = existing["play_count"] if existing["play_count"] > 0 else 1
    with get_conn() as conn:
        conn.execute(
            """
            UPDATE games
            SET started_date = ?, status = ?, play_count = ?, updated_at = ?
            WHERE id = ?
            """,
            (today, new_status, new_count, now, game_id),
        )
        conn.commit()
    return get_game(game_id)


def mark_completed_today(game_id: int, today_str: Optional[str] = None) -> Optional[dict]:
    existing = get_game(game_id)
    if not existing:
        return None
    today = today_str or datetime.now().strftime("%Y-%m-%d")
    now = _now_iso()
    started = existing["started_date"] or today
    new_count = existing["play_count"] if existing["play_count"] > 0 else 1
    with get_conn() as conn:
        conn.execute(
            """
            UPDATE games
            SET started_date = ?, completed_date = ?, status = 'Completed', play_count = ?, up_next = 0, updated_at = ?
            WHERE id = ?
            """,
            (started, today, new_count, now, game_id),
        )
        conn.commit()
    return get_game(game_id)


def upsert_steam_game(app_id: int, title: str, playtime_minutes: int) -> str:
    now = _now_iso()
    with get_conn() as conn:
        row = conn.execute("SELECT id FROM games WHERE steam_app_id = ?", (app_id,)).fetchone()
        if row:
            conn.execute(
                "UPDATE games SET playtime_minutes = ?, updated_at = ? WHERE id = ?",
                (playtime_minutes, now, row["id"]),
            )
            conn.commit()
            return "updated"
        conn.execute(
            """
            INSERT INTO games (
                title, steam_app_id, status, purchase_date, started_date,
                completed_date, play_count, playtime_minutes, rating, notes,
                created_at, updated_at
            ) VALUES (?, ?, 'Backlog', '', '', '', 0, ?, NULL, '', ?, ?)
            """,
            (title, app_id, playtime_minutes, now, now),
        )
        conn.commit()
        return "added"


def get_setting(key: str, default: str = "") -> str:
    with get_conn() as conn:
        row = conn.execute("SELECT value FROM settings WHERE key = ?", (key,)).fetchone()
        return row["value"] if row else default


def set_setting(key: str, value: str) -> None:
    with get_conn() as conn:
        conn.execute(
            "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            (key, value),
        )
        conn.commit()


EXPORT_FIELDS = [
    "title", "steam_app_id", "status", "purchase_date", "started_date",
    "completed_date", "play_count", "playtime_minutes", "rating", "notes",
]


def export_csv_string() -> str:
    games = list_games()
    buf = io.StringIO()
    writer = csv.DictWriter(buf, fieldnames=EXPORT_FIELDS)
    writer.writeheader()
    for g in games:
        writer.writerow({k: g.get(k, "") for k in EXPORT_FIELDS})
    return buf.getvalue()


def import_records(records: list[dict]) -> dict:
    added = 0
    updated = 0
    skipped = 0
    with get_conn() as conn:
        for rec in records:
            title = str(rec.get("title") or "").strip()
            if not title:
                skipped += 1
                continue
            app_id = _clean_int(rec.get("steam_app_id"), None)
            existing = None
            if app_id is not None:
                existing = conn.execute("SELECT id FROM games WHERE steam_app_id = ?", (app_id,)).fetchone()
            if not existing:
                existing = conn.execute("SELECT id FROM games WHERE LOWER(title) = LOWER(?)", (title,)).fetchone()
            if existing:
                update_game(existing["id"], rec)
                updated += 1
            else:
                create_game(rec)
                added += 1
    return {"added": added, "updated": updated, "skipped": skipped}
