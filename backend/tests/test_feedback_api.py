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
from app.api.v1.feedback import _table_ensured_binds
from app.models.models import Base


def _make_client():
    _table_ensured_binds.clear()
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


def test_submit_feedback_and_admin_lifecycle():
    client, db = _make_client()
    try:
        res = client.post(
            "/api/feedback",
            json={
                "category": "bug",
                "message": "21:9 화면에서 로딩 스피너가 아래로 내려가요",
                "nickname": "케이걸즈유저",
                "page_url": "https://fancam-bullettime.vercel.app/video/2385",
                "video_id": 2385,
                "viewport": "2560x1080",
            },
            headers={"x-forwarded-for": "10.0.0.1"},
        )
        assert res.status_code == 201
        created = res.json()
        assert created["category"] == "bug"
        assert created["status"] == "new"
        assert created["nickname"] == "케이걸즈유저"
        assert "ip_hash" not in created
        assert "user_agent" not in created

        # Public changelog should NOT include 'new' items
        cl_res = client.get("/api/feedback/changelog")
        assert cl_res.status_code == 200
        assert cl_res.json() == []

        # Admin list should include full debug context
        admin_res = client.get("/api/admin/feedback?status=new&category=bug&days=7")
        assert admin_res.status_code == 200
        items = admin_res.json()
        assert len(items) == 1
        assert items[0]["video_id"] == 2385
        assert items[0]["viewport"] == "2560x1080"

        # Mark as done with admin_reply -> appears in public changelog
        fb_id = created["id"]
        patch_res = client.patch(
            f"/api/admin/feedback/{fb_id}",
            json={"status": "done", "admin_reply": "상단 뷰포트 고정으로 수정 완료!"},
        )
        assert patch_res.status_code == 200
        patched = patch_res.json()
        assert patched["status"] == "done"
        assert patched["resolved_at"] is not None
        assert patched["admin_reply"] == "상단 뷰포트 고정으로 수정 완료!"

        cl_res2 = client.get("/api/feedback/changelog")
        assert cl_res2.status_code == 200
        cl_items = cl_res2.json()
        assert len(cl_items) == 1
        assert cl_items[0]["id"] == fb_id
        assert cl_items[0]["admin_reply"] == "상단 뷰포트 고정으로 수정 완료!"
        assert "ip_hash" not in cl_items[0]
        assert "user_agent" not in cl_items[0]
    finally:
        app.dependency_overrides.clear()
        db.close()


def test_feedback_spam_honeypot_duplicate_and_rate_limit():
    client, db = _make_client()
    try:
        # Honeypot filled -> rejected
        bot_res = client.post(
            "/api/feedback",
            json={"category": "feature", "message": "spam link", "website": "http://spam.example"},
            headers={"x-forwarded-for": "10.0.0.2"},
        )
        assert bot_res.status_code == 400

        # Too short -> rejected
        short_res = client.post(
            "/api/feedback",
            json={"category": "feature", "message": "a"},
            headers={"x-forwarded-for": "10.0.0.2"},
        )
        assert short_res.status_code == 400

        # Invalid category -> rejected
        cat_res = client.post(
            "/api/feedback",
            json={"category": "invalid_cat", "message": "valid message"},
            headers={"x-forwarded-for": "10.0.0.2"},
        )
        assert cat_res.status_code == 400

        # Duplicate within 10 minutes -> 409
        r1 = client.post(
            "/api/feedback",
            json={"category": "feature", "message": "에스파 2일차도 올려주세요"},
            headers={"x-forwarded-for": "10.0.0.3"},
        )
        assert r1.status_code == 201
        r_dup = client.post(
            "/api/feedback",
            json={"category": "feature", "message": "에스파 2일차도 올려주세요"},
            headers={"x-forwarded-for": "10.0.0.3"},
        )
        assert r_dup.status_code == 409

        # Rate limit: 5 per hour per IP (already sent 1 above, send 4 more -> ok, 6th -> 429)
        for i in range(4):
            r = client.post(
                "/api/feedback",
                json={"category": "other", "message": f"의견 테스트 #{i}"},
                headers={"x-forwarded-for": "10.0.0.3"},
            )
            assert r.status_code == 201

        r_limit = client.post(
            "/api/feedback",
            json={"category": "other", "message": "6번째 의견은 제한되어야 함"},
            headers={"x-forwarded-for": "10.0.0.3"},
        )
        assert r_limit.status_code == 429
    finally:
        app.dependency_overrides.clear()
        db.close()


def test_feedback_bulk_update_and_delete():
    client, db = _make_client()
    try:
        ids = []
        for idx in range(2):
            res = client.post(
                "/api/feedback",
                json={"category": "concert_request", "message": f"콘서트 요청 {idx}"},
                headers={"x-forwarded-for": f"10.0.1.{idx}"},
            )
            assert res.status_code == 201
            ids.append(res.json()["id"])

        bulk_res = client.post(
            "/api/admin/feedback/bulk-update",
            json={"ids": ids, "status": "planned", "admin_reply": "다음 주 크롤링 예정"},
        )
        assert bulk_res.status_code == 200
        assert bulk_res.json() == {"updated": 2}

        cl_res = client.get("/api/feedback/changelog")
        assert len(cl_res.json()) == 2

        del_res = client.delete(f"/api/admin/feedback/{ids[0]}")
        assert del_res.status_code == 200
        assert del_res.json() == {"deleted": ids[0]}

        remaining = client.get("/api/admin/feedback").json()
        assert len(remaining) == 1
        assert remaining[0]["id"] == ids[1]
    finally:
        app.dependency_overrides.clear()
        db.close()
