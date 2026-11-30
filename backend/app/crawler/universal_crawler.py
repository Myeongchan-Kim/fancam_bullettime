"""
Universal multi-artist YouTube & direct-MP4 fancam crawler.
Works for any K-pop artist/event via ArtistEventConfig without hardcoding TWICE.
"""
import concurrent.futures
import json
import re
import subprocess
import urllib.parse
from typing import Any, Dict, List, Optional

from app.crawler.artist_config import ArtistEventConfig

# YouTube search `sp` filter for "This week" (recent uploads)
YT_SP_THIS_WEEK = "EgIIAw%253D%253D"


def build_universal_queries(
    cfg: ArtistEventConfig,
    short_date: Optional[str] = None,
    event_keyword: Optional[str] = None,
) -> List[str]:
    """Generate diverse Korean/English YouTube search queries without requiring date in title."""
    queries: List[str] = []
    primary = cfg.artist
    ko_alias = next((a for a in cfg.aliases if any("\uac00" <= c <= "\ud7a3" for c in a)), primary)
    ev = event_keyword or cfg.event_name

    if short_date:
        queries.append(f"{short_date} {ko_alias} {ev}")
        queries.append(f"{short_date} {primary} fancam")
    queries.append(f"{ko_alias} {ev} 직캠")
    queries.append(f"{ko_alias} {ev} 풀캠")
    queries.append(f"{primary} {ev} fancam")

    for song in cfg.songs[:6]:
        queries.append(f"{ko_alias} {song} 직캠")
    for kw in cfg.extra_keywords:
        queries.append(kw)

    return list(dict.fromkeys(q.strip() for q in queries if q and q.strip()))


def search_youtube_flat(
    query: str,
    limit: int = 25,
    recent_week_only: bool = True,
    yt_dlp_bin: str = "yt-dlp",
) -> List[Dict[str, Any]]:
    """Search YouTube via yt-dlp flat-playlist (fast, no Playwright browser needed)."""
    encoded = urllib.parse.quote(query)
    sp = f"&sp={YT_SP_THIS_WEEK}" if recent_week_only else ""
    url = f"https://www.youtube.com/results?search_query={encoded}{sp}"
    cmd = [yt_dlp_bin, "--flat-playlist", "--dump-json", "--playlist-end", str(limit), url]
    res = subprocess.run(cmd, capture_output=True, text=True, timeout=45)
    items: List[Dict[str, Any]] = []
    for line in res.stdout.splitlines():
        if not line.strip():
            continue
        try:
            d = json.loads(line)
            vid = d.get("id")
            if vid and len(vid) == 11:
                items.append({
                    "youtube_id": vid,
                    "title": d.get("title") or "",
                    "duration": d.get("duration"),
                    "view_count": d.get("view_count"),
                    "channel": d.get("channel") or d.get("uploader") or "",
                    "url": f"https://www.youtube.com/watch?v={vid}",
                })
        except Exception:
            continue
    return items


def fetch_youtube_metadata(vid: str, yt_dlp_bin: str = "yt-dlp") -> Optional[Dict[str, Any]]:
    """Fetch full YouTube metadata including upload_date, resolution, and description."""
    cmd = [
        yt_dlp_bin,
        "--skip-download",
        "--dump-json",
        "--no-warnings",
        f"https://www.youtube.com/watch?v={vid}",
    ]
    try:
        res = subprocess.run(cmd, capture_output=True, text=True, timeout=25)
        if res.returncode == 0 and res.stdout.strip():
            d = json.loads(res.stdout.splitlines()[0])
            return {
                "youtube_id": vid,
                "title": d.get("title") or "",
                "upload_date": d.get("upload_date") or "",
                "duration": float(d.get("duration") or 0),
                "view_count": int(d.get("view_count") or 0),
                "like_count": int(d.get("like_count") or 0),
                "channel": d.get("channel") or d.get("uploader") or "",
                "width": d.get("width"),
                "height": d.get("height"),
                "description": (d.get("description") or "")[:600],
                "url": f"https://www.youtube.com/watch?v={vid}",
            }
    except Exception:
        return None
    return None


def crawl_event_youtube(
    cfg: ArtistEventConfig,
    min_upload_date: Optional[str] = None,
    max_upload_date: Optional[str] = None,
    exclude_title_regex: Optional[str] = None,
    short_date: Optional[str] = None,
    event_keyword: Optional[str] = None,
    max_candidates: int = 90,
    yt_dlp_bin: str = "yt-dlp",
) -> List[Dict[str, Any]]:
    """Discover, filter, and enrich YouTube fancams for any artist/event."""
    queries = build_universal_queries(cfg, short_date=short_date, event_keyword=event_keyword)
    seen: Dict[str, Dict[str, Any]] = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as ex:
        futs = [ex.submit(search_youtube_flat, q, 25, bool(min_upload_date), yt_dlp_bin) for q in queries]
        for f in concurrent.futures.as_completed(futs):
            try:
                for it in f.result():
                    seen.setdefault(it["youtube_id"], it)
            except Exception:
                continue

    artist_terms = cfg.all_artist_terms() + list(cfg.members)
    artist_re = re.compile("|".join(re.escape(t) for t in artist_terms if t), re.I)
    excl_re = re.compile(exclude_title_regex, re.I) if exclude_title_regex else None

    filtered_ids = []
    for vid, it in seen.items():
        title = it["title"]
        if not artist_re.search(title):
            continue
        if excl_re and excl_re.search(title) and (not short_date or short_date not in title):
            continue
        dur = it.get("duration") or 0
        if dur and dur < 15:
            continue
        filtered_ids.append(vid)

    filtered_ids.sort(key=lambda v: -(seen[v].get("view_count") or 0))
    target_ids = filtered_ids[:max_candidates]

    results: List[Dict[str, Any]] = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as ex:
        for d in ex.map(lambda v: fetch_youtube_metadata(v, yt_dlp_bin), target_ids):
            if not d:
                continue
            ud = d.get("upload_date") or ""
            if min_upload_date and ud and ud < min_upload_date:
                continue
            if max_upload_date and ud and ud > max_upload_date:
                continue
            if excl_re and (not short_date or short_date not in d["title"]):
                desc = d.get("description") or ""
                if excl_re.search(desc) and (not short_date or short_date not in desc):
                    continue
            results.append(d)

    results.sort(key=lambda x: -(x.get("view_count") or 0))
    return results
