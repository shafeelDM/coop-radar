#!/usr/bin/env python3
"""Fetch fresh PC co-op game data from Steam Store API and write games.js.

Uses only Python 3 standard library so it runs cleanly on Windows and GitHub Actions.
"""

from __future__ import annotations

import datetime as dt
import html
import json
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OVERRIDES_PATH = Path(__file__).resolve().parent / "curated_overrides.json"
OUT_PATH = ROOT / "games.js"

USER_AGENT = "Mozilla/5.0 (compatible; CoopRadarBot/1.0; +https://github.com)"
MAX_DISCOVERED_NEW = 12
MAX_DISCOVERED_UPCOMING = 10
MIN_GAMES_GUARD = 35
REQUEST_DELAY_SEC = 0.15

SEARCH_ENDPOINTS = [
    (
        "new",
        "https://store.steampowered.com/search/results/?query&start=0&count=20"
        "&category1=998&category3=9&os=win&filter=popularnew&sort_by=Released_DESC"
        "&infinite=1&cc=us&l=english",
    ),
    (
        "coming_soon",
        "https://store.steampowered.com/search/results/?query&start=0&count=15"
        "&category1=998&category3=9&os=win&filter=popularcomingsoon"
        "&infinite=1&cc=us&l=english",
    ),
    (
        "wishlist",
        "https://store.steampowered.com/search/results/?query&start=0&count=15"
        "&category1=998&category3=9&os=win&filter=popularwishlist"
        "&infinite=1&cc=us&l=english",
    ),
]

ALLOWED_GENRES = (
    "Action",
    "RPG",
    "Survival",
    "Shooter",
    "Horror",
    "Strategy",
    "Puzzle",
    "Cozy & Sim",
)

MONTH_MAP = {
    "jan": 1, "january": 1,
    "feb": 2, "february": 2,
    "mar": 3, "march": 3,
    "apr": 4, "april": 4,
    "may": 5,
    "jun": 6, "june": 6,
    "jul": 7, "july": 7,
    "aug": 8, "august": 8,
    "sep": 9, "sept": 9, "september": 9,
    "oct": 10, "october": 10,
    "nov": 11, "november": 11,
    "dec": 12, "december": 12,
}


def fetch_json(url: str, timeout: int = 12, retries: int = 2) -> dict | None:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    for attempt in range(retries + 1):
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                raw = resp.read().decode("utf-8", errors="replace")
                return json.loads(raw)
        except urllib.error.HTTPError as exc:
            if exc.code in (429, 500, 502, 503, 504) and attempt < retries:
                time.sleep(1.5 * (attempt + 1))
                continue
            print(f"WARN: HTTP {exc.code} for {url}", file=sys.stderr)
            return None
        except Exception as exc:  # noqa: BLE001
            if attempt < retries:
                time.sleep(1.0 * (attempt + 1))
                continue
            print(f"WARN: {exc} for {url}", file=sys.stderr)
            return None
    return None


def fetch_steam_ratings(appids: list[int]) -> dict[int, dict]:
    """Fetch official Steam review summaries in batches via IStoreBrowseService."""
    ratings: dict[int, dict] = {}
    chunk_size = 40
    for i in range(0, len(appids), chunk_size):
        chunk = appids[i : i + chunk_size]
        req_payload = {
            "ids": [{"appid": aid} for aid in chunk],
            "context": {"language": "english", "country_code": "US"},
            "data_request": {"include_reviews": True},
        }
        encoded = urllib.parse.quote(json.dumps(req_payload, separators=(",", ":")))
        url = f"https://api.steampowered.com/IStoreBrowseService/GetItems/v1/?input_json={encoded}"
        data = fetch_json(url, timeout=15)
        items = ((data or {}).get("response") or {}).get("store_items") or []
        for item in items:
            aid = item.get("appid") or item.get("id")
            summary = ((item.get("reviews") or {}).get("summary_filtered")) or {}
            if aid and isinstance(summary, dict):
                ratings[int(aid)] = {
                    "percent_positive": int(summary.get("percent_positive") or 0),
                    "review_count": int(summary.get("review_count") or 0),
                    "review_score_label": clean_text(summary.get("review_score_label") or ""),
                }
        time.sleep(REQUEST_DELAY_SEC)
    print(f"Fetched Steam ratings for {len(ratings)}/{len(appids)} games.")
    return ratings


def discover_appids() -> dict[str, list[int]]:
    grouped: dict[str, list[int]] = {"new": [], "upcoming": []}
    seen: set[int] = set()
    # Check new, then wishlist (high-signal upcoming), then coming_soon
    endpoint_map = {label: url for label, url in SEARCH_ENDPOINTS}
    ordered = [
        ("new", "new"),
        ("wishlist", "upcoming"),
        ("coming_soon", "upcoming"),
    ]
    for label, bucket in ordered:
        url = endpoint_map[label]
        payload = fetch_json(url)
        if not payload:
            continue
        results_html = payload.get("results_html") or ""
        matches = re.findall(r'data-ds-appid="(\d+)"', results_html)
        added = 0
        for m in matches:
            appid = int(m)
            if appid not in seen:
                seen.add(appid)
                grouped[bucket].append(appid)
                added += 1
        print(f"Discovered {added} candidates from '{label}' -> {bucket}")
        time.sleep(REQUEST_DELAY_SEC)
    return grouped


def parse_steam_date(date_str: str) -> tuple[str, dt.date | None]:
    """Return (sort_date_iso, parsed_date_or_None)."""
    s = (date_str or "").strip()
    if not s:
        return "2099-12-31", None
    lower = s.lower()
    if any(k in lower for k in ("tba", "to be announced", "coming soon", "wishlist")):
        return "2099-12-31", None

    # e.g. "Dec 11, 2026"
    m = re.search(r"([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})", s)
    if m and m.group(1).lower() in MONTH_MAP:
        y, mo, d = int(m.group(3)), MONTH_MAP[m.group(1).lower()], int(m.group(2))
        try:
            parsed = dt.date(y, mo, d)
            return parsed.isoformat(), parsed
        except ValueError:
            pass

    # e.g. "11 Dec, 2026"
    m = re.search(r"(\d{1,2})\s+([A-Za-z]+),?\s+(\d{4})", s)
    if m and m.group(2).lower() in MONTH_MAP:
        y, mo, d = int(m.group(3)), MONTH_MAP[m.group(2).lower()], int(m.group(1))
        try:
            parsed = dt.date(y, mo, d)
            return parsed.isoformat(), parsed
        except ValueError:
            pass

    # e.g. "Q1 2027"
    m = re.search(r"q([1-4])\s*(\d{4})", lower)
    if m:
        quarter, y = int(m.group(1)), int(m.group(2))
        mo = (quarter - 1) * 3 + 2
        parsed = dt.date(y, mo, 15)
        return parsed.isoformat(), parsed

    # e.g. "May 2027"
    m = re.search(r"([A-Za-z]+)\s+(\d{4})", s)
    if m and m.group(1).lower() in MONTH_MAP:
        y, mo = int(m.group(2)), MONTH_MAP[m.group(1).lower()]
        parsed = dt.date(y, mo, 15)
        return parsed.isoformat(), parsed

    # e.g. "2027"
    m = re.search(r"\b(20\d{2})\b", s)
    if m:
        y = int(m.group(1))
        parsed = dt.date(y, 8, 1)
        return parsed.isoformat(), parsed

    return "2099-12-31", None


def clean_text(raw: str) -> str:
    txt = html.unescape(raw or "")
    txt = re.sub(r"<[^>]+>", " ", txt)
    txt = re.sub(r"\s+", " ", txt).strip()
    return txt


def dedupe_preserve(items: list[str]) -> list[str]:
    out: list[str] = []
    seen: set[str] = set()
    for item in items:
        s = item.strip()
        if not s:
            continue
        k = s.lower()
        if k not in seen:
            seen.add(k)
            out.append(s)
    return out


def compute_roadmap(status: str, parsed_date: dt.date | None, sort_date: str, today: dt.date) -> tuple[str, int]:
    """Return (roadmapGroup, roadmapOrder) with lower order shown first."""
    if status == "upcoming":
        if parsed_date is None or sort_date == "2099-12-31":
            return "TBA / In Development", 20
        return f"Coming Soon ({parsed_date.year})", 10 + max(0, parsed_date.year - today.year)

    if parsed_date is not None:
        days_ago = (today - parsed_date).days
        if days_ago <= 90:
            return "New Releases (Last 90 Days)", 30
        if parsed_date.year == today.year:
            return f"Earlier {today.year}", 40
        if parsed_date.year == today.year - 1:
            return f"Recent Standouts ({parsed_date.year})", 50
        if parsed_date.year == 2024:
            return "2024 Standouts", 60
        return f"Notable ({parsed_date.year})", 65

    return f"Playable Now ({today.year})", 45


def infer_genres(raw_genres: list[str], desc: str) -> list[str]:
    mapped: list[str] = []
    hay = " ".join(raw_genres + [desc]).lower()

    raw_set = {g.lower() for g in raw_genres}
    if "action" in raw_set:
        mapped.append("Action")
    if "rpg" in raw_set:
        mapped.append("RPG")
    if "strategy" in raw_set:
        mapped.append("Strategy")
    if "simulation" in raw_set or "casual" in raw_set:
        mapped.append("Cozy & Sim")

    if any(k in hay for k in ("survival", "crafting", "open world survival", "base building", "zombie")):
        mapped.append("Survival")
    if any(k in hay for k in ("fps", "shooter", "guns", "heist", "third-person shooter", "bullet")):
        mapped.append("Shooter")
    if any(k in hay for k in ("horror", "terror", "nightmare", "haunted", "ghost", "backrooms", "zombie")):
        mapped.append("Horror")
    if any(k in hay for k in ("puzzle", "escape room", "riddle")):
        mapped.append("Puzzle")
    if any(k in hay for k in ("cozy", "wholesome", "farm", "settlement", "hang out", "relax")):
        mapped.append("Cozy & Sim")

    mapped = [g for g in dedupe_preserve(mapped) if g in ALLOWED_GENRES]
    if not mapped:
        mapped = ["Action"]
    return mapped[:3]


def infer_coop_modes(categories: list[str], desc: str) -> list[str]:
    cat_set = {c.lower() for c in categories}
    desc_l = desc.lower()
    modes: list[str] = []
    if any("online co-op" in c or c == "co-op" for c in cat_set):
        modes.append("online")
    if any("shared/split screen" in c or "lan co-op" in c for c in cat_set):
        modes.append("local")
    if "cross-platform multiplayer" in cat_set:
        modes.append("crossplay")
    if "friend's pass" in desc_l or "friends pass" in desc_l or "friend’s pass" in desc_l:
        modes.append("friends-pass")
    if not modes:
        modes.append("online")
    return dedupe_preserve(modes)


def infer_players(desc: str, detailed_desc: str, categories: list[str]) -> tuple[str, list[str], int]:
    hay = f"{desc} {detailed_desc}".lower()
    # Try explicit ranges like "1-4 players" or "2 to 6 players"
    m_range = re.search(r"\b([1-8])\s*(?:[-–]|to)\s*(\d{1,2})\s+players?\b", hay)
    if m_range:
        lo, hi = int(m_range.group(1)), min(int(m_range.group(2)), 64)
        if hi >= 2 and lo <= hi:
            if hi == 2:
                return ("2 Players" if lo == 2 else "1–2 Players"), ["2p"], 2
            if hi <= 4:
                return f"{lo}–{hi} Players", ["2p", "3-4p"], hi
            return f"{lo}–{hi} Players", ["2p", "3-4p", "5p+"], hi

    # Try explicit "up to N players" or "N-player co-op"
    m = re.search(r"up to\s+(\d{1,2})\s+players?", hay)
    if not m:
        m = re.search(r"(\d{1,2})[- ]player\s+(?:online\s+|local\s+)?co-?op", hay)
    if m:
        n = max(2, min(int(m.group(1)), 64))
        has_solo = any("single-player" in c.lower() for c in categories)
        if n == 2:
            return ("1–2 Players" if has_solo else "2 Players"), ["2p"], 2
        if n <= 4:
            return f"1–{n} Players", ["2p", "3-4p"], n
        return f"1–{n} Players", ["2p", "3-4p", "5p+"], n

    cat_l = " ".join(categories).lower()
    if "mmo" in cat_l:
        return "Shared World (MMO)", ["2p", "3-4p", "5p+"], 8
    has_solo = any("single-player" in c.lower() for c in categories)
    return ("1–4 Players" if has_solo else "2–4 Players"), ["2p", "3-4p"], 4


def infer_coop_tags(categories: list[str], modes: list[str], genres: list[str]) -> list[str]:
    cat_set = {c.lower() for c in categories}
    tags: list[str] = []
    if "online" in modes:
        tags.append("Online Co-op")
    if "local" in modes:
        tags.append("Split-Screen" if "shared/split screen co-op" in cat_set else "Local Co-op")
    if "crossplay" in modes:
        tags.append("Crossplay")
    if "friends-pass" in modes:
        tags.append("Friend's Pass")
    if "remote play together" in cat_set:
        tags.append("Remote Play Together")
    if "full controller support" in cat_set:
        tags.append("Full Controller")
    if "hdr available" in cat_set:
        tags.append("HDR")
    genre_keys = {g.lower() for g in genres}
    return [t for t in dedupe_preserve(tags) if t.lower() not in genre_keys][:4]


def normalize_game(
    appid: int,
    info: dict,
    override: dict | None,
    today: dt.date,
    is_curated: bool,
) -> dict | None:
    if info.get("type") != "game":
        return None
    header_image = info.get("header_image") or ""
    if not header_image:
        return None

    name = clean_text(info.get("name") or "")
    desc = clean_text(info.get("short_description") or "")
    if not name or not desc:
        return None

    categories = [clean_text(c.get("description") or "") for c in (info.get("categories") or [])]
    raw_genres = [clean_text(g.get("description") or "") for g in (info.get("genres") or [])]
    coming_soon = bool((info.get("release_date") or {}).get("coming_soon"))
    raw_date = clean_text((info.get("release_date") or {}).get("date") or "To be announced")
    is_ea = any(g.lower() == "early access" for g in raw_genres)

    # Filter non-curated discoveries strictly to co-op games released since 2024 or upcoming
    sort_date, parsed_date = parse_steam_date(raw_date)
    if not is_curated:
        cat_set = {c.lower() for c in categories}
        if not any("co-op" in c for c in cat_set):
            return None
        if not coming_soon:
            if parsed_date is None:
                return None
            if parsed_date < dt.date(2024, 1, 1):
                return None

    if override and override.get("releaseDateOverride"):
        release_date = override["releaseDateOverride"]
    else:
        release_date = raw_date or "To be announced"

    if override and override.get("sortDateOverride"):
        sort_date = override["sortDateOverride"]
        _, parsed_date = parse_steam_date(sort_date)

    # Status
    if coming_soon:
        status = "upcoming"
    elif is_ea:
        status = "early-access"
    else:
        status = "released"

    # Price
    is_free = bool(info.get("is_free"))
    price_overview = info.get("price_overview")
    if is_free:
        price = "Free to Play"
        price_value = 0.0
    elif price_overview and price_overview.get("final_formatted"):
        price = price_overview["final_formatted"]
        price_value = round(float(price_overview.get("final", 0)) / 100.0, 2)
    else:
        price = "TBA"
        price_value = 999.0

    # isNew flag (90-day editorial window)
    is_new = False
    if status != "upcoming" and parsed_date is not None:
        days_since = (today - parsed_date).days
        is_new = 0 <= days_since <= 90

    # statusLabel (avoid repeating releaseDate identically)
    if override and override.get("statusLabelOverride"):
        status_label = override["statusLabelOverride"]
    elif status == "upcoming":
        if sort_date == "2099-12-31":
            status_label = "TBA"
        elif release_date.lower() == raw_date.lower():
            status_label = "Upcoming"
        else:
            status_label = "Coming Soon"
    elif status == "early-access":
        status_label = "Early Access"
    elif is_new and parsed_date is not None:
        status_label = f"New · {parsed_date.strftime('%b %Y')}"
    else:
        status_label = "Out Now"

    # Developers & publishers
    devs = [clean_text(d) for d in (info.get("developers") or []) if d]
    pubs = [clean_text(p) for p in (info.get("publishers") or []) if p]
    developer = devs[0] if devs else "Independent"
    publisher = pubs[0] if pubs else developer

    # Modes, genres, players, tags
    steam_modes = infer_coop_modes(categories, desc)
    if override:
        coop_modes = dedupe_preserve(list(override.get("coopModesExtra") or []) + steam_modes)
        genres = dedupe_preserve(list(override.get("genresExtra") or []) + infer_genres(raw_genres, desc))[:3]
        players_label = override["playersLabel"]
        squad_buckets = override["squadBuckets"]
        max_players_num = int(override["maxPlayersNum"])
        raw_tags = list(override.get("coopTagsExtra") or []) + infer_coop_tags(categories, coop_modes, genres)
        genre_keys = {g.lower() for g in genres}
        coop_tags = dedupe_preserve([t for t in raw_tags if t.lower() not in genre_keys])[:4]
    else:
        detailed_desc = clean_text(info.get("detailed_description") or info.get("about_the_game") or "")
        coop_modes = steam_modes
        genres = infer_genres(raw_genres, desc)
        players_label, squad_buckets, max_players_num = infer_players(desc, detailed_desc, categories)
        coop_tags = infer_coop_tags(categories, coop_modes, genres)

    # Screenshots & hero art
    shots = [
        s["path_thumbnail"]
        for s in (info.get("screenshots") or [])[:3]
        if isinstance(s, dict) and s.get("path_thumbnail")
    ]
    featured = bool(override.get("featured")) if override else False
    hero_image = ""
    if featured and shots:
        hero_image = shots[0].replace(".600x338.jpg", ".1920x1080.jpg")

    # Why co-op copy
    if override and override.get("whyCoop"):
        why_coop = override["whyCoop"]
    else:
        mode_bits = []
        if "local" in coop_modes:
            mode_bits.append("local/split-screen")
        if "online" in coop_modes:
            mode_bits.append("online co-op")
        if "crossplay" in coop_modes:
            mode_bits.append("crossplay")
        if "friends-pass" in coop_modes:
            mode_bits.append("a Friend's Pass")
        mode_text = ", ".join(mode_bits) if mode_bits else "online co-op"
        timing = "Coming soon to PC" if status == "upcoming" else "Playable on Steam right now"
        why_coop = f"{timing} with {mode_text} — freshly surfaced via Steam's live co-op radar."

    roadmap_group, roadmap_order = compute_roadmap(status, parsed_date, sort_date, today)
    release_bucket = "upcoming" if status == "upcoming" else ("new" if is_new else "current")

    mc_raw = (info.get("metacritic") or {}).get("score")
    metacritic = int(mc_raw) if isinstance(mc_raw, (int, float)) and mc_raw > 0 else None

    game = {
        "appid": appid,
        "name": name,
        "status": status,
        "releaseBucket": release_bucket,
        "statusLabel": status_label,
        "isNew": is_new,
        "releaseDate": release_date,
        "sortDate": sort_date,
        "roadmapGroup": roadmap_group,
        "roadmapOrder": roadmap_order,
        "price": price,
        "priceValue": price_value,
        "isFree": is_free,
        "store": "Steam",
        "metacritic": metacritic,
        "steamRatingPct": None,
        "steamStars": None,
        "steamRatingLabel": "",
        "steamReviewCount": 0,
        "developer": developer,
        "publisher": publisher,
        "playersLabel": players_label,
        "squadBuckets": squad_buckets,
        "maxPlayersNum": max_players_num,
        "coopModes": coop_modes,
        "coopTags": coop_tags,
        "genres": genres,
        "featured": featured,
        "headerImage": header_image,
        "screenshots": shots,
        "description": desc,
        "whyCoop": why_coop,
    }
    if hero_image:
        game["heroImage"] = hero_image
    return game


def main() -> int:
    overrides: dict[str, dict] = {}
    if OVERRIDES_PATH.exists():
        overrides = json.loads(OVERRIDES_PATH.read_text(encoding="utf-8"))

    today = dt.datetime.now(dt.timezone.utc).date()
    curated_ids = [int(k) for k in overrides.keys()]
    curated_set = set(curated_ids)

    print(f"Loaded {len(curated_ids)} curated App IDs.")
    discovered = discover_appids()

    ordered_ids: list[int] = list(curated_ids)
    new_candidates = [aid for aid in discovered["new"] if aid not in curated_set]
    upcoming_candidates = [aid for aid in discovered["upcoming"] if aid not in curated_set]

    games: list[dict] = []
    # 1. Always fetch curated titles first
    for appid in ordered_ids:
        url = f"https://store.steampowered.com/api/appdetails?appids={appid}&l=english&cc=us"
        payload = fetch_json(url)
        time.sleep(REQUEST_DELAY_SEC)
        if not payload:
            continue
        entry = payload.get(str(appid)) or {}
        if not entry.get("success") or not entry.get("data"):
            print(f"SKIP curated {appid}: no appdetails")
            continue
        game = normalize_game(appid, entry["data"], overrides.get(str(appid)), today, is_curated=True)
        if game:
            games.append(game)
            print(f"OK curated  {appid} - {game['name']} [{game['releaseBucket']}] [{game['releaseDate']}] {game['price']}")

    # 2. Balanced discovery: up to MAX_DISCOVERED_NEW + MAX_DISCOVERED_UPCOMING
    for bucket_label, candidates, limit, target_bucket in (
        ("new", new_candidates, MAX_DISCOVERED_NEW, "new"),
        ("upcoming", upcoming_candidates, MAX_DISCOVERED_UPCOMING, "upcoming"),
    ):
        added = 0
        for appid in candidates:
            if added >= limit:
                break
            url = f"https://store.steampowered.com/api/appdetails?appids={appid}&l=english&cc=us"
            payload = fetch_json(url)
            time.sleep(REQUEST_DELAY_SEC)
            if not payload:
                continue
            entry = payload.get(str(appid)) or {}
            if not entry.get("success") or not entry.get("data"):
                continue
            game = normalize_game(appid, entry["data"], None, today, is_curated=False)
            if game and game["releaseBucket"] == target_bucket:
                games.append(game)
                added += 1
                print(f"OK {bucket_label:<8} {appid} - {game['name']} [{game['releaseDate']}] {game['price']}")

    # Ensure exactly top 4 featured titles have heroImage
    featured_count = sum(1 for g in games if g.get("featured") and g.get("heroImage"))
    if featured_count == 0 and games:
        for g in games[:4]:
            if g.get("screenshots"):
                g["featured"] = True
                g["heroImage"] = g["screenshots"][0].replace(".600x338.jpg", ".1920x1080.jpg")

    # Attach live Steam rating summaries (stars + % positive + verdict)
    ratings_map = fetch_steam_ratings([g["appid"] for g in games])
    for g in games:
        r = ratings_map.get(g["appid"])
        if g["status"] != "upcoming" and r and r["review_count"] >= 10 and r["percent_positive"] > 0:
            pct = r["percent_positive"]
            g["steamRatingPct"] = pct
            g["steamStars"] = round(pct / 20.0, 1)
            g["steamRatingLabel"] = r["review_score_label"]
            g["steamReviewCount"] = r["review_count"]

    if len(games) < MIN_GAMES_GUARD:
        print(
            f"ERROR: Only fetched {len(games)} games (< {MIN_GAMES_GUARD}). "
            "Leaving existing games.js untouched.",
            file=sys.stderr,
        )
        return 1

    now_utc = dt.datetime.now(dt.timezone.utc).replace(microsecond=0)
    meta = {
        "updatedAt": now_utc.isoformat().replace("+00:00", "Z"),
        "updatedLabel": now_utc.strftime("%b %d, %Y").replace(" 0", " "),
        "source": "Steam Store API",
        "totalGames": len(games),
    }

    content = (
        "// Auto-generated by scripts/update_games.py — do not edit manually.\n"
        f"window.COOP_META = {json.dumps(meta, ensure_ascii=False, indent=2)};\n"
        f"window.COOP_GAMES = {json.dumps(games, ensure_ascii=False, indent=2)};\n"
    )
    OUT_PATH.write_text(content, encoding="utf-8")
    print(f"WROTE {OUT_PATH} ({len(games)} games, updated {meta['updatedLabel']})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
