import os
import json
import logging
import re
from typing import Optional
from fastapi import HTTPException, Header
from sqlalchemy import func
from sqlalchemy.orm import Session

from ...models.models import Video, Song, ConcertSetlist, Contribution, Tag
from ...core.config import settings
from ...core.youtube_utils import get_video_id, extract_media_id, is_direct_media_url, timestamp_to_seconds

logger = logging.getLogger(__name__)

def ensure_list(data):
    """문자열이 리스트가 될 때까지 반복적으로 파싱하는 안전장치 (Iterative)"""
    if data is None:
        return []
    current = data
    for _ in range(5):
        if isinstance(current, list):
            return current
        if not isinstance(current, str):
            break
        try:
            current = json.loads(current)
        except (json.JSONDecodeError, TypeError):
            break

    return current if isinstance(current, list) else []

def serialize_contribution(r: Contribution, video_title: Optional[str] = None) -> dict:
    """Unified Contribution model-to-dict serializer."""
    resolved_title = video_title if video_title is not None else (r.video.title if getattr(r, "video", None) else None)
    return {
        "id": r.id,
        "video_id": r.video_id,
        "video_title": resolved_title,
        "suggested_url": r.suggested_url,
        "suggested_title": r.suggested_title,
        "suggested_song_ids": ensure_list(r.suggested_song_ids),
        "suggested_concert_id": r.suggested_concert_id,
        "suggested_members": ensure_list(r.suggested_members),
        "suggested_duration": r.suggested_duration,
        "suggested_is_shorts": r.suggested_is_shorts,
        "suggested_angle": r.suggested_angle,
        "suggested_coordinate_x": r.suggested_coordinate_x,
        "suggested_coordinate_y": r.suggested_coordinate_y,
        "suggested_sync_offset": r.suggested_sync_offset,
        "suggested_setlist_id": r.suggested_setlist_id,
        "suggested_start_time": r.suggested_start_time,
        "suggested_event_name": r.suggested_event_name,
        "is_processed": r.is_processed,
        "created_at": r.created_at,
    }

def verify_admin(x_admin_key: Optional[str] = Header(None)):
    valid_keys = [
        k for k in [
            getattr(settings, 'ADMIN_SECRET_KEY', None),
            getattr(settings, 'ADMIN_KEY', None),
            os.getenv('ADMIN_SECRET_KEY'),
            os.getenv('ADMIN_KEY'),
        ] if k
    ]
    if not valid_keys:
        return False
    if not x_admin_key or x_admin_key not in valid_keys:
        raise HTTPException(status_code=403, detail="Invalid admin key")
    return True

def _maybe_auto_approve(db: Session, contribution_id: int):
    auto_approve = getattr(settings, 'AUTO_APPROVE', False)
    if auto_approve:
        try:
            internal_approve_contribution(db, contribution_id)
            db.commit()
        except Exception as e:
            logger.error(f"Auto-approve failed for contribution {contribution_id}: {str(e)}")

def sync_video_tags(db: Session, video: Video, tag_names: list[str]):
    """Syncs a video's tags by name, creating any new tags if necessary, and synchronizes video.members."""
    clean_names = list(dict.fromkeys([name.strip() for name in tag_names if name and isinstance(name, str) and name.strip()]))
    if not clean_names:
        video.tags = []
        video.members = []
        return
    existing_tags = db.query(Tag).filter(Tag.name.in_(clean_names)).all()
    existing_map = {t.name: t for t in existing_tags}
    resolved_tags = []
    for name in clean_names:
        if name in existing_map:
            resolved_tags.append(existing_map[name])
        else:
            new_tag = Tag(name=name, category="artist")
            db.add(new_tag)
            db.flush()
            resolved_tags.append(new_tag)
            existing_map[name] = new_tag
    video.tags = resolved_tags
    video.members = [t.name for t in resolved_tags]

def apply_contribution_to_video(db: Session, video: Optional[Video], contrib: Contribution):
    if video:
        if contrib.suggested_title is not None: video.title = contrib.suggested_title
        suggested_song_ids = getattr(contrib, 'suggested_song_ids', None)
        if suggested_song_ids is not None and isinstance(suggested_song_ids, list):
            requested_ids = suggested_song_ids
            found_songs = db.query(Song).filter(Song.id.in_(requested_ids)).all() if requested_ids else []
            if len(found_songs) == len(requested_ids):
                video.songs = found_songs
                video.song_id = found_songs[0].id if found_songs else None
        elif contrib.suggested_song_id is not None:
            video.song_id = contrib.suggested_song_id
            song = db.query(Song).filter(Song.id == contrib.suggested_song_id).first()
            video.songs = [song] if song else []

        if contrib.suggested_concert_id is not None: video.concert_id = contrib.suggested_concert_id
        suggested_tags = getattr(contrib, 'suggested_tags', None)
        if suggested_tags is not None:
            sync_video_tags(db, video, suggested_tags)
        elif contrib.suggested_members is not None:
            sync_video_tags(db, video, contrib.suggested_members)
        if contrib.suggested_angle is not None: video.angle = contrib.suggested_angle
        if contrib.suggested_coordinate_x is not None: video.coordinate_x = contrib.suggested_coordinate_x
        if contrib.suggested_coordinate_y is not None: video.coordinate_y = contrib.suggested_coordinate_y
        if contrib.suggested_sync_offset is not None:
            from app.services.calibration import record_video_calibration
            record_video_calibration(db, video, sync_offset=contrib.suggested_sync_offset, method="user_contribution", status="manually_verified", commit=False)
        if contrib.suggested_duration is not None: video.duration = contrib.suggested_duration
        if contrib.suggested_is_shorts is not None: video.is_shorts = contrib.suggested_is_shorts
    
    concert_id = contrib.suggested_concert_id or (video.concert_id if video else None)
    if concert_id:
        if contrib.suggested_setlist_id is not None:
            setlist_item = db.query(ConcertSetlist).filter(ConcertSetlist.id == contrib.suggested_setlist_id).first()
            if setlist_item:
                if contrib.suggested_start_time is not None: setlist_item.start_time = contrib.suggested_start_time
                if contrib.suggested_event_name: setlist_item.event_name = contrib.suggested_event_name
        elif contrib.suggested_event_name:
            max_order_result = db.query(func.max(ConcertSetlist.display_order)).filter(ConcertSetlist.concert_id == concert_id).scalar()
            max_order = max_order_result if max_order_result is not None else 0
            new_item = ConcertSetlist(
                concert_id=concert_id,
                event_name=contrib.suggested_event_name,
                start_time=contrib.suggested_start_time,
                display_order=max_order + 1
            )
            db.add(new_item)
    contrib.is_processed = True

def internal_approve_contribution(db: Session, contribution_id: int):
    contrib = db.query(Contribution).filter(Contribution.id == contribution_id).first()
    if not contrib: raise Exception("Contribution not found")
    if contrib.video_id is not None or contrib.suggested_url:
        if contrib.video_id is None:
            media_id = extract_media_id(contrib.suggested_url)
            if not media_id: raise Exception("Invalid YouTube or direct media URL")
            existing = db.query(Video).filter(Video.youtube_id == media_id).first()
            if existing: video = existing
            else:
                thumb = "" if is_direct_media_url(contrib.suggested_url) else f"https://img.youtube.com/vi/{media_id}/hqdefault.jpg"
                video = Video(
                    youtube_id=media_id,
                    url=contrib.suggested_url,
                    title=contrib.suggested_title or "Unknown Title",
                    thumbnail_url=thumb,
                    members=ensure_list(contrib.suggested_members),
                    angle=contrib.suggested_angle or "Unknown",
                    duration=contrib.suggested_duration if contrib.suggested_duration is not None else 9999.0,
                    is_shorts=contrib.suggested_is_shorts or False,
                    concert_id=contrib.suggested_concert_id
                )
                db.add(video)
                db.flush()
            contrib.video_id = video.id
            apply_contribution_to_video(db, video, contrib)
        else:
            video = db.query(Video).filter(Video.id == contrib.video_id).first()
            if not video: raise Exception("Video not found")
            apply_contribution_to_video(db, video, contrib)
        return video
    else:
        apply_contribution_to_video(db, None, contrib)
        return None
