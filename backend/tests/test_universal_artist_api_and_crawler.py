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
from app.models.models import Base


def _make_test_client():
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


def test_admin_create_concert_and_song_idempotent():
    """POST /api/admin/concerts and POST /api/admin/songs should create new idol events/songs idempotently."""
    client, db = _make_test_client()
    try:
        c_payload = {
            "date": "2026-11-28T00:00:00",
            "city": "Seoul",
            "country": "South Korea",
            "venue": "Korea University Hwajeong Tiger Dome (aespa FAN MEETING Day 1)",
        }
        r1 = client.post("/api/admin/concerts", json=c_payload)
        assert r1.status_code == 200, r1.text
        c1 = r1.json()
        assert c1["city"] == "Seoul"
        assert "aespa" in c1["venue"]

        # Idempotent second call returns same concert ID
        r2 = client.post("/api/admin/concerts", json=c_payload)
        assert r2.status_code == 200, r2.text
        assert r2.json()["id"] == c1["id"]

        # Create song for non-TWICE artist
        s_payload = {
            "name": "KISS N TELL",
            "order": 101,
            "is_solo": False,
            "act": "Santa Stage",
            "description": "aespa 2026 Fanmeeting Santa Stage",
        }
        s1 = client.post("/api/admin/songs", json=s_payload)
        assert s1.status_code == 200, s1.text
        song_data = s1.json()
        assert song_data["name"] == "KISS N TELL"

        # Case-insensitive idempotency
        s2 = client.post("/api/admin/songs", json={"name": "kiss n tell"})
        assert s2.status_code == 200, s2.text
        assert s2.json()["id"] == song_data["id"]
    finally:
        app.dependency_overrides.clear()
        db.close()


def test_direct_mp4_url_media_id_and_contribution_approval():
    """Contributions should accept direct .mp4 URLs (e.g. kgirls.net) and create Video with deterministic mp4_ ID."""
    from app.core.youtube_utils import is_direct_media_url, extract_media_id

    mp4_url = "https://www.kgirls.net/files/attach/images/318894/000/877/001/13fe7bdb3882c760459d20c4a348c870.mp4"
    assert is_direct_media_url(mp4_url) is True
    assert is_direct_media_url("https://www.youtube.com/watch?v=0qGNqMTzayc") is False

    mid = extract_media_id(mp4_url)
    assert mid is not None and mid.startswith("mp4_") and len(mid) == 16
    assert extract_media_id("https://www.youtube.com/watch?v=0qGNqMTzayc") == "0qGNqMTzayc"

    client, db = _make_test_client()
    try:
        # Create concert first
        c = client.post(
            "/api/admin/concerts",
            json={
                "date": "2026-11-28T00:00:00",
                "city": "Seoul",
                "country": "South Korea",
                "venue": "Hwajeong Tiger Dome",
            },
        ).json()

        contrib = client.post(
            "/api/contributions",
            json={
                "suggested_url": mp4_url,
                "suggested_title": "위에서 본 산타 카리나",
                "suggested_concert_id": c["id"],
                "suggested_members": ["aespa", "KARINA"],
                "suggested_duration": 17.6,
                "suggested_angle": "Top",
            },
        )
        assert contrib.status_code == 200, contrib.text
        cid = contrib.json()["id"]

        approved = client.post(f"/api/contributions/{cid}/approve")
        assert approved.status_code == 200, approved.text
        vid = approved.json()
        assert vid["youtube_id"] == mid
        assert vid["url"] == mp4_url
        assert "KARINA" in vid["members"]
    finally:
        app.dependency_overrides.clear()
        db.close()


def test_universal_artist_config_and_ai_parser_prompt():
    """Crawler artist_config and ai_parser should support arbitrary non-TWICE artists without losing TWICE defaults."""
    from app.crawler.artist_config import ArtistEventConfig, get_default_twice_config
    from app.crawler.ai_parser import create_system_prompt

    # Default TWICE prompt preserved
    default_prompt = create_system_prompt()
    assert "TWICE" in default_prompt
    assert "Nayeon" in default_prompt

    # Custom aespa fanmeeting config
    aespa_cfg = ArtistEventConfig(
        artist="aespa",
        aliases=["에스파", "aespa"],
        event_name='2026 aespa FAN MEETING "MY 보고싶다 ae가"',
        members=["Karina", "Winter", "Giselle", "Ningning"],
        songs=["KISS N TELL", "Jingle Bell Rock", "Santa Baby", "LEMONADE", "Switchblade"],
        schedule=[{"date": "2026-11-28", "city": "Seoul"}],
    )
    aespa_prompt = create_system_prompt(artist_config=aespa_cfg)
    assert "aespa" in aespa_prompt
    assert "Karina" in aespa_prompt
    assert "KISS N TELL" in aespa_prompt
    assert "TWICE" not in aespa_prompt

    twice_cfg = get_default_twice_config()
    assert twice_cfg.artist == "TWICE"
    assert len(twice_cfg.members) == 9
