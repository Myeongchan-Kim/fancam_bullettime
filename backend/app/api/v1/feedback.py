import datetime
import hashlib
import logging
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import desc
from sqlalchemy.orm import Session

from ...db import get_db
from ...models.models import Feedback
from ...schemas.schemas import (
    FeedbackAdminItem,
    FeedbackAdminUpdate,
    FeedbackBulkUpdate,
    FeedbackCreate,
    FeedbackPublicItem,
)
from .utils import verify_admin

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api", tags=["feedback"])

VALID_CATEGORIES = {"feature", "bug", "concert_request", "other"}
VALID_STATUSES = {"new", "planned", "done", "dismissed"}
MAX_SUBMISSIONS_PER_HOUR = 5
DUPLICATE_WINDOW_MINUTES = 10

_table_ensured_binds = set()


def _utcnow_naive() -> datetime.datetime:
    return datetime.datetime.now(datetime.UTC).replace(tzinfo=None)


def _ensure_feedback_table(db: Session) -> None:
    """Create the feedbacks table automatically if missing on Postgres or SQLite."""
    bind = db.get_bind()
    bind_key = id(bind)
    if bind_key in _table_ensured_binds:
        return
    try:
        Feedback.__table__.create(bind=bind, checkfirst=True)
        _table_ensured_binds.add(bind_key)
    except Exception as exc:
        logger.warning("Failed to ensure feedbacks table: %s", exc)


def _extract_ip_hash(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        raw_ip = forwarded.split(",")[0].strip()
    elif request.client and request.client.host:
        raw_ip = request.client.host
    else:
        raw_ip = "unknown"
    return hashlib.sha256(raw_ip.encode("utf-8")).hexdigest()[:16]


@router.post("/feedback", response_model=FeedbackPublicItem, status_code=status.HTTP_201_CREATED)
def submit_feedback(payload: FeedbackCreate, request: Request, db: Session = Depends(get_db)):
    _ensure_feedback_table(db)

    # Honeypot spam trap
    if payload.website and payload.website.strip():
        raise HTTPException(status_code=400, detail="Invalid submission")

    category = (payload.category or "feature").strip().lower()
    if category not in VALID_CATEGORIES:
        raise HTTPException(status_code=400, detail=f"Invalid category. Must be one of: {', '.join(sorted(VALID_CATEGORIES))}")

    message = (payload.message or "").strip()
    if len(message) < 2:
        raise HTTPException(status_code=400, detail="의견을 2자 이상 입력해주세요.")
    if len(message) > 2000:
        raise HTTPException(status_code=400, detail="의견은 2000자 이하로 입력해주세요.")

    nickname = payload.nickname.strip()[:40] if payload.nickname and payload.nickname.strip() else None
    page_url = payload.page_url.strip()[:500] if payload.page_url and payload.page_url.strip() else None
    viewport = payload.viewport.strip()[:64] if payload.viewport and payload.viewport.strip() else None
    user_agent = (request.headers.get("user-agent") or "")[:300] or None
    ip_hash = _extract_ip_hash(request)
    now = _utcnow_naive()

    # Rate limit: max N submissions per hour per IP hash
    hour_ago = now - datetime.timedelta(hours=1)
    recent_count = (
        db.query(Feedback)
        .filter(Feedback.ip_hash == ip_hash, Feedback.created_at >= hour_ago)
        .count()
    )
    if recent_count >= MAX_SUBMISSIONS_PER_HOUR:
        raise HTTPException(
            status_code=429,
            detail=f"시간당 최대 {MAX_SUBMISSIONS_PER_HOUR}건까지 의견을 보낼 수 있습니다. 잠시 후 다시 시도해주세요.",
        )

    # Duplicate guard within short window
    dup_cutoff = now - datetime.timedelta(minutes=DUPLICATE_WINDOW_MINUTES)
    duplicate = (
        db.query(Feedback)
        .filter(
            Feedback.ip_hash == ip_hash,
            Feedback.message == message,
            Feedback.created_at >= dup_cutoff,
        )
        .first()
    )
    if duplicate:
        raise HTTPException(status_code=409, detail="동일한 의견이 방금 접수되었습니다.")

    item = Feedback(
        category=category,
        message=message,
        nickname=nickname,
        page_url=page_url,
        video_id=payload.video_id,
        viewport=viewport,
        user_agent=user_agent,
        ip_hash=ip_hash,
        status="new",
        created_at=now,
    )
    db.add(item)
    db.commit()
    db.refresh(item)
    return item


@router.get("/feedback/changelog", response_model=List[FeedbackPublicItem])
def get_public_changelog(
    limit: int = Query(30, ge=1, le=100),
    db: Session = Depends(get_db),
):
    """Publicly visible list of planned or completed user feedback items."""
    _ensure_feedback_table(db)
    items = (
        db.query(Feedback)
        .filter(Feedback.status.in_(["done", "planned"]))
        .order_by(desc(Feedback.resolved_at), desc(Feedback.created_at))
        .limit(limit)
        .all()
    )
    return items


@router.get("/admin/feedback", response_model=List[FeedbackAdminItem])
def list_admin_feedback(
    status_filter: Optional[str] = Query(None, alias="status"),
    category: Optional[str] = Query(None),
    days: Optional[int] = Query(None, ge=1, le=365),
    limit: int = Query(200, ge=1, le=500),
    db: Session = Depends(get_db),
    admin: bool = Depends(verify_admin),
):
    _ensure_feedback_table(db)
    query = db.query(Feedback)

    if status_filter:
        if status_filter not in VALID_STATUSES:
            raise HTTPException(status_code=400, detail="Invalid status filter")
        query = query.filter(Feedback.status == status_filter)

    if category:
        if category not in VALID_CATEGORIES:
            raise HTTPException(status_code=400, detail="Invalid category filter")
        query = query.filter(Feedback.category == category)

    if days is not None:
        cutoff = _utcnow_naive() - datetime.timedelta(days=days)
        query = query.filter(Feedback.created_at >= cutoff)

    return query.order_by(desc(Feedback.created_at)).limit(limit).all()


@router.patch("/admin/feedback/{feedback_id}", response_model=FeedbackAdminItem)
def update_admin_feedback(
    feedback_id: int,
    payload: FeedbackAdminUpdate,
    db: Session = Depends(get_db),
    admin: bool = Depends(verify_admin),
):
    _ensure_feedback_table(db)
    item = db.query(Feedback).filter(Feedback.id == feedback_id).first()
    if not item:
        raise HTTPException(status_code=404, detail="Feedback not found")

    if payload.status is not None:
        new_status = payload.status.strip().lower()
        if new_status not in VALID_STATUSES:
            raise HTTPException(status_code=400, detail="Invalid status")
        item.status = new_status
        if new_status == "done" and item.resolved_at is None:
            item.resolved_at = _utcnow_naive()
        elif new_status != "done":
            item.resolved_at = None

    if payload.admin_reply is not None:
        cleaned = payload.admin_reply.strip()
        item.admin_reply = cleaned[:1000] if cleaned else None

    db.commit()
    db.refresh(item)
    return item


@router.post("/admin/feedback/bulk-update")
def bulk_update_admin_feedback(
    payload: FeedbackBulkUpdate,
    db: Session = Depends(get_db),
    admin: bool = Depends(verify_admin),
):
    _ensure_feedback_table(db)
    new_status = payload.status.strip().lower()
    if new_status not in VALID_STATUSES:
        raise HTTPException(status_code=400, detail="Invalid status")
    if not payload.ids:
        return {"updated": 0}

    items = db.query(Feedback).filter(Feedback.id.in_(payload.ids)).all()
    now = _utcnow_naive()
    for item in items:
        item.status = new_status
        if new_status == "done" and item.resolved_at is None:
            item.resolved_at = now
        elif new_status != "done":
            item.resolved_at = None
        if payload.admin_reply is not None:
            cleaned = payload.admin_reply.strip()
            item.admin_reply = cleaned[:1000] if cleaned else None

    db.commit()
    return {"updated": len(items)}


@router.delete("/admin/feedback/{feedback_id}")
def delete_admin_feedback(
    feedback_id: int,
    db: Session = Depends(get_db),
    admin: bool = Depends(verify_admin),
):
    _ensure_feedback_table(db)
    item = db.query(Feedback).filter(Feedback.id == feedback_id).first()
    if not item:
        raise HTTPException(status_code=404, detail="Feedback not found")
    db.delete(item)
    db.commit()
    return {"deleted": feedback_id}
