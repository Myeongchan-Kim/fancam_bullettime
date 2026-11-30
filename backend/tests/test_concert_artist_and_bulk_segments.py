import datetime
import os
import sys
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from app.main import app
from app.db import get_db
from app.api.v1.utils import verify_admin
from app.models.models import Base, Concert, Video


def _make_client():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    TestingSession = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    db = TestingSession()

    def override_get_db():
        try:
            yield db
        finally:
            pass

    app.dependency_overrides[get_db] = override_get_db
    app.dependency_overrides[verify_admin] = lambda: True
    return TestClient(app), db


def test_get_concerts_includes_artist_and_thumbnail_url():
    """GET /api/concerts should populate artist (e.g. aespa, TWICE) and representative thumbnail_url."""
    client, db = _make_client()
    try:
        c_aespa = Concert(
            id=83,
            date=datetime.datetime(2026, 11, 28),
            city="Seoul",
            country="South Korea",
            venue='Korea University Hwajeong Tiger Dome (2026 aespa FAN MEETING "MY 보고싶다 ae가" Day 1)',
        )
        c_twice = Concert(
            id=2,
            date=datetime.datetime(2025, 7, 20),
            city="Incheon",
            country="South Korea",
            venue="Inspire Arena",
        )
        db.add_all([c_aespa, c_twice])
        db.flush()

        db.add_all([
            Video(
                youtube_id="0qGNqMTzayc",
                title="261128 에스파 카리나 KISS N TELL",
                thumbnail_url="https://img.youtube.com/vi/0qGNqMTzayc/hqdefault.jpg",
                url="https://www.youtube.com/watch?v=0qGNqMTzayc",
                concert_id=83,
                members=["aespa", "KARINA"],
                view_count=2500000,
                duration=187.0,
            ),
            Video(
                youtube_id="dxY6TEGf6fM",
                title="250720 TWICE Incheon Day 2",
                thumbnail_url="https://img.youtube.com/vi/dxY6TEGf6fM/hqdefault.jpg",
                url="https://www.youtube.com/watch?v=dxY6TEGf6fM",
                concert_id=2,
                members=["Nayeon", "Sana"],
                view_count=500000,
                duration=7500.0,
            ),
        ])
        db.commit()

        resp = client.get("/api/concerts")
        assert resp.status_code == 200, resp.text
        by_id = {c["id"]: c for c in resp.json()}

        assert by_id[83]["artist"] == "aespa"
        assert by_id[83]["thumbnail_url"] == "https://img.youtube.com/vi/0qGNqMTzayc/hqdefault.jpg"
        assert by_id[2]["artist"] == "TWICE"
        assert by_id[2]["thumbnail_url"] == "https://img.youtube.com/vi/dxY6TEGf6fM/hqdefault.jpg"
    finally:
        app.dependency_overrides.clear()
        db.close()


def test_post_video_segments_bulk_replaces_segments_without_500():
    """
    Regression test: POST /api/videos/{id}/segments/bulk crashed with 500 Internal Server Error
    because videos.py passed unsupported kwargs (`preserve_verified`, `commit`) to replace_video_segments
    and segment_repository.py passed a non-existent `confidence` kwarg to VideoSyncSegment.
    """
    client, db = _make_client()
    try:
        v = Video(
            id=2417,
            youtube_id="7TwGFTf5zYw",
            title="261128 에스파 팬미팅 (ver. 시제석 · only aespa)",
            thumbnail_url="https://img.youtube.com/vi/7TwGFTf5zYw/hqdefault.jpg",
            url="https://www.youtube.com/watch?v=7TwGFTf5zYw",
            members=["aespa"],
            duration=3469.0,
        )
        db.add(v)
        db.commit()

        payload = [
            {
                "video_start_time": 45.0,
                "video_end_time": 215.0,
                "master_start_time": 178.4,
                "master_end_time": 348.4,
                "sync_offset": 133.4,
                "label": "Switchblade",
                "is_verified": False,
            },
            {
                "video_start_time": 3272.5,
                "video_end_time": 3425.0,
                "master_start_time": 6899.6,
                "master_end_time": 7052.1,
                "sync_offset": 3627.1,
                "label": "KISS N TELL",
                "is_verified": False,
            },
        ]
        resp = client.post("/api/videos/2417/segments/bulk", json=payload)
        assert resp.status_code == 200, f"Expected 200, got {resp.status_code}: {resp.text}"
        data = resp.json()
        assert len(data) == 2
        assert data[0]["label"] == "Switchblade"
        assert data[1]["sync_offset"] == 3627.1
    finally:
        app.dependency_overrides.clear()
        db.close()
