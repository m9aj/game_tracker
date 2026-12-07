import asyncio
import csv
import io
import json
import sqlite3
import time
from pathlib import Path
from typing import Optional

from fastapi import Body, FastAPI, File, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response
from fastapi.staticfiles import StaticFiles

from backend import db, steam

app = FastAPI(title="Steam Game Tracker")

_wishlist_cache: dict = {"items": None, "fetched_at": 0.0}
_WISHLIST_TTL_SECONDS = 600

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("startup")
def on_startup():
    db.init_db()


@app.get("/api/health")
def health():
    return {"status": "ok"}


@app.get("/api/games")
def get_games():
    return {"games": db.list_games(), "stats": db.get_stats()}


@app.post("/api/games")
def create_game(payload: dict = Body(...)):
    try:
        return db.create_game(payload)
    except sqlite3.IntegrityError:
        raise HTTPException(status_code=409, detail="A game with that Steam App ID already exists.")
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.put("/api/games/{game_id}")
def update_game(game_id: int, payload: dict = Body(...)):
    try:
        updated = db.update_game(game_id, payload)
    except sqlite3.IntegrityError:
        raise HTTPException(status_code=409, detail="A game with that Steam App ID already exists.")
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    if not updated:
        raise HTTPException(status_code=404, detail="Game not found.")
    return updated


@app.delete("/api/games/{game_id}")
def delete_game(game_id: int):
    if not db.delete_game(game_id):
        raise HTTPException(status_code=404, detail="Game not found.")
    return {"success": True}


@app.post("/api/games/{game_id}/increment-play")
def increment_play(game_id: int):
    updated = db.increment_play(game_id)
    if not updated:
        raise HTTPException(status_code=404, detail="Game not found.")
    return updated


@app.post("/api/games/{game_id}/start-today")
def start_today(game_id: int, payload: Optional[dict] = Body(default=None)):
    date_str = (payload or {}).get("date")
    updated = db.mark_started_today(game_id, date_str)
    if not updated:
        raise HTTPException(status_code=404, detail="Game not found.")
    return updated


@app.post("/api/games/{game_id}/complete-today")
def complete_today(game_id: int, payload: Optional[dict] = Body(default=None)):
    date_str = (payload or {}).get("date")
    updated = db.mark_completed_today(game_id, date_str)
    if not updated:
        raise HTTPException(status_code=404, detail="Game not found.")
    return updated


@app.post("/api/games/{game_id}/hide")
def hide_game(game_id: int):
    updated = db.set_game_hidden(game_id, True)
    if not updated:
        raise HTTPException(status_code=404, detail="Game not found.")
    return updated


@app.post("/api/games/{game_id}/unhide")
def unhide_game(game_id: int):
    updated = db.set_game_hidden(game_id, False)
    if not updated:
        raise HTTPException(status_code=404, detail="Game not found.")
    return updated


@app.post("/api/games/{game_id}/toggle-next")
def toggle_next(game_id: int):
    updated = db.toggle_up_next(game_id)
    if not updated:
        raise HTTPException(status_code=404, detail="Game not found.")
    return updated


@app.post("/api/games/{game_id}/toggle-vr")
def toggle_vr(game_id: int):
    updated = db.toggle_vr(game_id)
    if not updated:
        raise HTTPException(status_code=404, detail="Game not found.")
    return updated


@app.post("/api/steam/detect-vr")
async def detect_vr_games():
    games = db.list_games()
    app_ids = [int(g["steam_app_id"]) for g in games if g.get("steam_app_id")]
    vr_ids = await steam.detect_vr_app_ids(app_ids)
    updated = db.bulk_set_vr(vr_ids)
    return {"checked": len(app_ids), "vr_detected": len(vr_ids), "updated": updated}


@app.get("/api/steam/cover/{app_id}")
async def get_steam_cover(app_id: int):
    cached = db.get_cover_url_by_app_id(app_id)
    if cached:
        return {"cover_url": cached}
    try:
        cover_url = await steam.fetch_app_header_image(app_id)
    except Exception:
        cover_url = ""
    if cover_url:
        db.set_cover_url_by_app_id(app_id, cover_url)
    return {"cover_url": cover_url}


@app.get("/api/steam/search")
async def steam_search(q: str = Query("", min_length=1)):
    try:
        return {"results": await steam.search_steam_store(q)}
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Steam store lookup failed: {e}")


@app.get("/api/settings/steam")
def get_steam_settings():
    return {
        "steam_id": db.get_setting("steam_id", ""),
        "has_api_key": bool(db.get_setting("steam_api_key", "")),
    }


@app.put("/api/settings/steam")
def save_steam_settings(payload: dict = Body(...)):
    steam_id = str(payload.get("steam_id") or "").strip()
    api_key = str(payload.get("steam_api_key") or "").strip()
    db.set_setting("steam_id", steam_id)
    if api_key:
        db.set_setting("steam_api_key", api_key)
    return {
        "steam_id": db.get_setting("steam_id", ""),
        "has_api_key": bool(db.get_setting("steam_api_key", "")),
    }


@app.get("/api/steam/wishlist")
async def get_steam_wishlist(refresh: bool = False):
    steam_id = (db.get_setting("steam_id") or "").strip()
    api_key = (db.get_setting("steam_api_key") or "").strip()
    if not steam_id:
        raise HTTPException(status_code=400, detail="Steam ID not configured. Set it in Steam Sync first.")

    now = time.monotonic()
    cached = _wishlist_cache["items"]
    if refresh or cached is None or (now - _wishlist_cache["fetched_at"]) > _WISHLIST_TTL_SECONDS:
        try:
            items = await steam.fetch_wishlist(steam_id, api_key)
        except Exception as exc:
            raise HTTPException(status_code=502, detail=f"Failed to fetch Steam wishlist: {exc}")
        _wishlist_cache["items"] = items
        _wishlist_cache["fetched_at"] = now
    else:
        items = cached

    return {
        "items": items,
        "count": len(items),
        "on_sale_count": sum(1 for x in items if x.get("discount_pct", 0) > 0),
    }


@app.post("/api/steam/sync")
async def sync_steam_library():
    api_key = db.get_setting("steam_api_key", "")
    steam_id = db.get_setting("steam_id", "")
    if not api_key or not steam_id:
        raise HTTPException(status_code=400, detail="Steam API Key and Steam ID must be configured first.")
    try:
        owned = await steam.fetch_owned_games(api_key, steam_id)
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Steam API request failed: {e}")

    added = 0
    updated = 0
    for g in owned:
        app_id = g.get("appid")
        name = (g.get("name") or "").strip()
        if not app_id or not name:
            continue
        playtime = int(g.get("playtime_forever") or 0)
        outcome = db.upsert_steam_game(int(app_id), name, playtime)
        if outcome == "added":
            added += 1
        else:
            updated += 1

    return {"added": added, "updated": updated, "total_steam_games": len(owned)}


@app.post("/api/steam/fill-achievement-dates")
async def fill_achievement_dates(payload: Optional[dict] = Body(default=None)):
    api_key = db.get_setting("steam_api_key", "")
    steam_id = db.get_setting("steam_id", "")
    if not api_key or not steam_id:
        raise HTTPException(status_code=400, detail="Steam API Key and Steam ID must be configured first.")

    fill_completed = bool((payload or {}).get("fill_completed", False))
    games = db.list_games()
    candidates = [
        g for g in games
        if not g.get("hidden")
        and g.get("steam_app_id")
        and int(g.get("playtime_minutes") or 0) > 0
        and (not g.get("started_date") or (fill_completed and not g.get("completed_date")))
    ]

    sem = asyncio.Semaphore(6)

    async def process_game(g):
        async with sem:
            try:
                earliest, latest = await steam.fetch_achievement_date_range(
                    api_key, steam_id, int(g["steam_app_id"])
                )
            except Exception:
                return "no_ach"
        if not earliest:
            return "no_ach"
        changed = db.fill_game_dates(
            g["id"],
            started_date=earliest,
            completed_date=latest if fill_completed else "",
        )
        return "updated" if changed else "unchanged"

    results = await asyncio.gather(*(process_game(g) for g in candidates))
    return {
        "checked": len(candidates),
        "updated": sum(1 for r in results if r == "updated"),
        "no_achievements": sum(1 for r in results if r == "no_ach"),
    }


@app.get("/api/export/json")
def export_json():
    games = db.list_games()
    return JSONResponse(
        content={"games": games},
        headers={"Content-Disposition": "attachment; filename=game-tracker-export.json"},
    )


@app.get("/api/export/csv")
def export_csv():
    csv_text = db.export_csv_string()
    return Response(
        content=csv_text,
        media_type="text/csv",
        headers={"Content-Disposition": "attachment; filename=game-tracker-export.csv"},
    )


@app.post("/api/import")
async def import_games(file: UploadFile = File(...)):
    raw = (await file.read()).decode("utf-8", errors="replace")
    fname = (file.filename or "").lower()
    try:
        if fname.endswith(".json"):
            parsed = json.loads(raw)
            records = parsed.get("games", parsed) if isinstance(parsed, dict) else parsed
            if not isinstance(records, list):
                raise ValueError("JSON must be a list or an object with a 'games' array.")
        elif fname.endswith(".csv"):
            reader = csv.DictReader(io.StringIO(raw))
            records = list(reader)
        else:
            raise ValueError("Only .json and .csv files are supported.")
        return db.import_records(records)
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Import failed: {e}")


FRONTEND_DIR = Path(__file__).parent.parent / "frontend"
if FRONTEND_DIR.exists():
    app.mount("/", StaticFiles(directory=str(FRONTEND_DIR), html=True), name="static")
