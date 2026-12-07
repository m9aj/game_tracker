import httpx

STEAM_SEARCH_URL = "https://store.steampowered.com/api/storesearch/"
STEAM_OWNED_URL = "https://api.steampowered.com/IPlayerService/GetOwnedGames/v0001/"


async def search_steam_store(query: str, limit: int = 8) -> list[dict]:
    if not query.strip():
        return []
    async with httpx.AsyncClient(timeout=10.0) as client:
        resp = await client.get(
            STEAM_SEARCH_URL,
            params={"term": query.strip(), "l": "english", "cc": "US"},
        )
        resp.raise_for_status()
        data = resp.json()
    items = data.get("items") or []
    results = []
    for item in items[:limit]:
        app_id = item.get("id")
        if not app_id:
            continue
        results.append({
            "app_id": app_id,
            "name": item.get("name", ""),
            "tiny_image": item.get("tiny_image", ""),
            "header_image": f"https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/{app_id}/header.jpg",
        })
    return results


async def fetch_owned_games(api_key: str, steam_id: str) -> list[dict]:
    async with httpx.AsyncClient(timeout=20.0) as client:
        resp = await client.get(
            STEAM_OWNED_URL,
            params={
                "key": api_key.strip(),
                "steamid": steam_id.strip(),
                "include_appinfo": 1,
                "include_played_free_games": 1,
                "format": "json",
            },
        )
        resp.raise_for_status()
        data = resp.json()
    return data.get("response", {}).get("games") or []


STEAM_APPDETAILS_URL = "https://store.steampowered.com/api/appdetails"


async def fetch_app_header_image(app_id: int) -> str:
    async with httpx.AsyncClient(timeout=10.0) as client:
        resp = await client.get(STEAM_APPDETAILS_URL, params={"appids": app_id})
        resp.raise_for_status()
        data = resp.json()
    entry = data.get(str(app_id)) or {}
    if not entry.get("success"):
        return ""
    return (entry.get("data") or {}).get("header_image") or ""


from datetime import datetime, timezone

STEAM_ACHIEVEMENTS_URL = "https://api.steampowered.com/ISteamUserStats/GetPlayerAchievements/v0001/"


async def fetch_achievement_date_range(api_key: str, steam_id: str, app_id: int) -> tuple[str, str]:
    async with httpx.AsyncClient(timeout=10.0) as client:
        resp = await client.get(
            STEAM_ACHIEVEMENTS_URL,
            params={"appid": app_id, "key": api_key.strip(), "steamid": steam_id.strip()},
        )
        if resp.status_code != 200:
            return "", ""
        data = resp.json()
    stats = data.get("playerstats") or {}
    if not stats.get("success"):
        return "", ""
    times = [
        int(a["unlocktime"])
        for a in (stats.get("achievements") or [])
        if a.get("achieved") == 1 and int(a.get("unlocktime") or 0) > 0
    ]
    if not times:
        return "", ""
    earliest = datetime.fromtimestamp(min(times), tz=timezone.utc).strftime("%Y-%m-%d")
    latest = datetime.fromtimestamp(max(times), tz=timezone.utc).strftime("%Y-%m-%d")
    return earliest, latest


import json

STEAM_WISHLIST_URL = "https://api.steampowered.com/IWishlistService/GetWishlist/v1/"
STEAM_STORE_BROWSE_URL = "https://api.steampowered.com/IStoreBrowseService/GetItems/v1/"
STEAM_ASSET_BASE = "https://shared.fastly.steamstatic.com/store_item_assets/"


async def fetch_wishlist(steam_id: str, api_key: str = "") -> list[dict]:
    params = {"steamid": steam_id.strip()}
    if api_key and api_key.strip():
        params["key"] = api_key.strip()
    async with httpx.AsyncClient(timeout=20.0) as client:
        resp = await client.get(STEAM_WISHLIST_URL, params=params)
        resp.raise_for_status()
        data = resp.json()

    items = data.get("response", {}).get("items") or []
    if not items:
        return []

    app_ids = [int(it["appid"]) for it in items if it.get("appid")]
    store_by_id: dict[int, dict] = {}
    async with httpx.AsyncClient(timeout=20.0) as client:
        for i in range(0, len(app_ids), 50):
            chunk = app_ids[i : i + 50]
            payload = json.dumps({
                "ids": [{"appid": aid} for aid in chunk],
                "context": {"language": "english", "country_code": "US", "steam_realm": 1},
                "data_request": {
                    "include_assets": True,
                    "include_release": True,
                    "include_basic_info": True,
                    "include_reviews": True,
                },
            })
            r = await client.get(STEAM_STORE_BROWSE_URL, params={"input_json": payload})
            r.raise_for_status()
            for st in (r.json().get("response", {}).get("store_items") or []):
                sid = st.get("appid") or st.get("id")
                if sid:
                    store_by_id[int(sid)] = st

    results = []
    for it in items:
        aid = it.get("appid")
        if not aid:
            continue
        app_id = int(aid)
        st = store_by_id.get(app_id) or {}
        assets = st.get("assets") or {}
        fmt = assets.get("asset_url_format") or ""
        filename = assets.get("header") or assets.get("main_capsule") or ""
        if fmt and filename:
            cover_url = STEAM_ASSET_BASE + fmt.replace("${FILENAME}", filename)
        else:
            cover_url = f"{STEAM_ASSET_BASE}steam/apps/{app_id}/header.jpg"

        opt = st.get("best_purchase_option") or {}
        is_free = bool(st.get("is_free"))
        price = opt.get("formatted_final_price") or ("Free" if is_free else "")
        original_price = opt.get("formatted_original_price") or ""
        discount_pct = int(opt.get("discount_pct") or 0)
        raw_cents = opt.get("final_price_in_cents")
        if raw_cents is not None:
            price_cents = int(raw_cents)
        elif is_free:
            price_cents = 0
        else:
            price_cents = None

        release = st.get("release") or {}
        is_coming_soon = bool(release.get("is_coming_soon"))
        rel_ts = int(release.get("steam_release_date") or 0)
        if rel_ts > 0:
            release_date = datetime.fromtimestamp(rel_ts, tz=timezone.utc).strftime("%Y-%m-%d")
        else:
            release_date = release.get("custom_release_date_message") or ("Coming Soon" if is_coming_soon else "")

        reviews = (st.get("reviews") or {}).get("summary_filtered") or {}
        review_label = reviews.get("review_score_label") or ""
        review_pct = reviews.get("percent_positive")

        date_added_ts = int(it.get("date_added") or 0)
        date_added = (
            datetime.fromtimestamp(date_added_ts, tz=timezone.utc).strftime("%Y-%m-%d")
            if date_added_ts > 0
            else ""
        )
        priority = int(it.get("priority") or 0)
        results.append({
            "app_id": app_id,
            "title": st.get("name") or f"Steam App {app_id}",
            "priority": priority,
            "date_added": date_added,
            "_date_added_ts": date_added_ts,
            "cover_url": cover_url,
            "price": price,
            "original_price": original_price,
            "discount_pct": discount_pct,
            "price_cents": price_cents,
            "is_coming_soon": is_coming_soon,
            "release_date": release_date,
            "review_label": review_label,
            "review_pct": review_pct,
            "store_url": f"https://store.steampowered.com/app/{app_id}",
        })

    results.sort(key=lambda x: (0 if x["priority"] > 0 else 1, x["priority"], -x["_date_added_ts"]))
    for r in results:
        r.pop("_date_added_ts", None)
    return results



async def detect_vr_app_ids(app_ids: list[int]) -> list[int]:
    vr_ids: list[int] = []
    unique_ids = sorted({int(a) for a in app_ids if a})
    if not unique_ids:
        return vr_ids
    async with httpx.AsyncClient(timeout=20.0) as client:
        for i in range(0, len(unique_ids), 50):
            chunk = unique_ids[i : i + 50]
            payload = json.dumps({
                "ids": [{"appid": aid} for aid in chunk],
                "context": {"language": "english", "country_code": "US", "steam_realm": 1},
                "data_request": {"include_platforms": True},
            })
            resp = await client.get(STEAM_STORE_BROWSE_URL, params={"input_json": payload})
            resp.raise_for_status()
            for item in (resp.json().get("response", {}).get("store_items") or []):
                vr_sup = (item.get("platforms") or {}).get("vr_support") or {}
                if vr_sup.get("vrhmd_only"):
                    aid = item.get("appid") or item.get("id")
                    if aid:
                        vr_ids.append(int(aid))
    return vr_ids
