#!/usr/bin/env python3
"""
Weekly Feedback Digest & Batch Triage Helper.

Usage:
  # Fetch last 7 days of 'new' feedback as a Markdown digest:
  source backend/.venv/bin/activate && python backend/scripts/weekly_feedback_digest.py --days 7

  # Fetch all 'new' feedback regardless of age:
  source backend/.venv/bin/activate && python backend/scripts/weekly_feedback_digest.py

  # Mark resolved feedback IDs as 'done' with a public changelog reply:
  source backend/.venv/bin/activate && python backend/scripts/weekly_feedback_digest.py \
      --bulk-status done --ids 12,15 --reply "21:9 레이아웃 및 회전 버그 수정 반영 완료"
"""
import argparse
import os
import sys
from collections import defaultdict
from datetime import datetime
from pathlib import Path
from typing import Dict, List, Optional

import requests
from dotenv import load_dotenv

DEFAULT_API_BASE = "https://fancam-bullettime-api.vercel.app/api"

CATEGORY_TITLES = {
    "bug": "버그 · 싱크 오류 (bug)",
    "feature": "기능 제안 (feature)",
    "concert_request": "콘서트 · 아티스트 요청 (concert_request)",
    "other": "기타 의견 (other)",
}


def _load_env() -> None:
    backend_dir = Path(__file__).resolve().parents[1]
    for name in (".env", ".env.local", ".env.vercel"):
        env_path = backend_dir / name
        if env_path.exists():
            load_dotenv(env_path, override=False)


def _get_admin_key(cli_key: Optional[str]) -> str:
    key = (
        cli_key
        or os.getenv("ADMIN_SECRET_KEY")
        or os.getenv("ADMIN_KEY")
        or ""
    ).strip()
    if not key:
        print("Error: ADMIN_SECRET_KEY or ADMIN_KEY is required (pass --admin-key or set in backend/.env).", file=sys.stderr)
        sys.exit(1)
    return key


def format_digest_markdown(items: List[Dict], status_filter: str, days: Optional[int]) -> str:
    today = datetime.now().strftime("%Y-%m-%d")
    scope = f"최근 {days}일" if days else "전체 기간"
    lines = [
        f"# 주간 피드백 리포트 ({today})",
        f"- 조건: `status={status_filter}` · {scope} · 총 **{len(items)}건**",
        "",
    ]

    if not items:
        lines.append("새로운 피드백이 없습니다.")
        return "\n".join(lines)

    grouped: Dict[str, List[Dict]] = defaultdict(list)
    for item in items:
        grouped[item.get("category", "other")].append(item)

    for cat_key in ("bug", "feature", "concert_request", "other"):
        cat_items = grouped.get(cat_key, [])
        if not cat_items:
            continue
        lines.append(f"## {CATEGORY_TITLES[cat_key]} ({len(cat_items)}건)")
        for it in cat_items:
            meta_parts = [f"#{it['id']}"]
            if it.get("nickname"):
                meta_parts.append(str(it["nickname"]))
            if it.get("video_id"):
                meta_parts.append(f"video #{it['video_id']}")
            if it.get("viewport"):
                meta_parts.append(str(it["viewport"]))
            created = str(it.get("created_at", ""))[:16].replace("T", " ")
            if created:
                meta_parts.append(created)
            msg = " ".join(str(it.get("message", "")).splitlines()).strip()
            lines.append(f"- **{' · '.join(meta_parts)}**: {msg}")
        lines.append("")

    return "\n".join(lines)


def main() -> None:
    _load_env()
    parser = argparse.ArgumentParser(description="Fetch or batch-update user feedback for weekly triage.")
    parser.add_argument("--api-base", default=os.getenv("PROD_API_BASE_URL", DEFAULT_API_BASE))
    parser.add_argument("--admin-key", default=None)
    parser.add_argument("--status", default="new", choices=["new", "planned", "done", "dismissed", "all"])
    parser.add_argument("--days", type=int, default=None, help="Only include feedback from the last N days")
    parser.add_argument("--bulk-status", choices=["new", "planned", "done", "dismissed"], default=None)
    parser.add_argument("--ids", default=None, help="Comma-separated feedback IDs for --bulk-status")
    parser.add_argument("--reply", default=None, help="Optional public admin_reply for --bulk-status")
    args = parser.parse_args()

    admin_key = _get_admin_key(args.admin_key)
    api_base = args.api_base.rstrip("/")
    headers = {"X-Admin-Key": admin_key}

    if args.bulk_status:
        if not args.ids:
            print("Error: --ids is required with --bulk-status", file=sys.stderr)
            sys.exit(1)
        id_list = [int(x.strip()) for x in args.ids.split(",") if x.strip()]
        resp = requests.post(
            f"{api_base}/admin/feedback/bulk-update",
            headers=headers,
            json={"ids": id_list, "status": args.bulk_status, "admin_reply": args.reply},
            timeout=20,
        )
        resp.raise_for_status()
        print(f"Updated {resp.json().get('updated', 0)} feedback item(s) to '{args.bulk_status}'.")
        return

    params: Dict[str, object] = {"limit": 500}
    if args.status != "all":
        params["status"] = args.status
    if args.days is not None:
        params["days"] = args.days

    resp = requests.get(f"{api_base}/admin/feedback", headers=headers, params=params, timeout=20)
    resp.raise_for_status()
    items = resp.json()
    print(format_digest_markdown(items, args.status, args.days))


if __name__ == "__main__":
    main()
