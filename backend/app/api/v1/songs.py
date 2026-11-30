from typing import List
from fastapi import APIRouter, Depends, Response
from sqlalchemy import func
from sqlalchemy.orm import Session

from ...models.models import Song
from ...schemas.schemas import SongBase, SongCreate
from ...db import get_db
from .utils import verify_admin

router = APIRouter(prefix="/api", tags=["songs"])

@router.get("/songs", response_model=List[SongBase])
def get_songs(response: Response, db: Session = Depends(get_db)):
    response.headers["Cache-Control"] = "public, s-maxage=600, stale-while-revalidate=86400"
    return db.query(Song).order_by(Song.order).all()

@router.post("/admin/songs", response_model=SongBase)
def create_song(song_in: SongCreate, db: Session = Depends(get_db), admin: bool = Depends(verify_admin)):
    """Create a new song (case-insensitive idempotent on name)."""
    clean_name = song_in.name.strip()
    existing = db.query(Song).filter(func.lower(Song.name) == clean_name.lower()).first()
    if existing:
        return existing

    next_order = song_in.order
    if next_order is None:
        max_order = db.query(func.max(Song.order)).scalar() or 0
        next_order = max_order + 1

    new_song = Song(
        name=clean_name,
        order=next_order,
        is_solo=song_in.is_solo,
        member_name=song_in.member_name,
        act=song_in.act,
        stage_outfit=song_in.stage_outfit,
        visual_notes=song_in.visual_notes,
        description=song_in.description,
    )
    db.add(new_song)
    db.commit()
    db.refresh(new_song)
    return new_song

