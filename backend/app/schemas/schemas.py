from pydantic import BaseModel, ConfigDict
from typing import List, Optional
from datetime import datetime

class SongBase(BaseModel):
    id: int
    name: str
    order: Optional[int] = None
    is_solo: bool = False
    member_name: Optional[str] = None
    act: Optional[str] = None
    stage_outfit: Optional[str] = None
    visual_notes: Optional[str] = None
    description: Optional[str] = None

    model_config = ConfigDict(from_attributes=True)

class SongCreate(BaseModel):
    name: str
    order: Optional[int] = None
    is_solo: bool = False
    member_name: Optional[str] = None
    act: Optional[str] = None
    stage_outfit: Optional[str] = None
    visual_notes: Optional[str] = None
    description: Optional[str] = None

class ConcertSetlistBase(BaseModel):
    id: int
    concert_id: int
    song_id: Optional[int] = None
    event_name: Optional[str] = None
    start_time: Optional[float] = None
    display_order: int
    song: Optional[SongBase] = None

    model_config = ConfigDict(from_attributes=True)

class ConcertBase(BaseModel):
    id: int
    date: datetime
    city: str
    country: str
    venue: str
    artist: Optional[str] = "TWICE"
    thumbnail_url: Optional[str] = None
    video_count: int = 0
    setlist: List[ConcertSetlistBase] = []

    model_config = ConfigDict(from_attributes=True)

class ConcertCreate(BaseModel):
    date: datetime
    city: str
    country: str
    venue: str

class TagBase(BaseModel):
    id: int
    name: str
    category: Optional[str] = "artist"
    created_at: Optional[datetime] = None

    model_config = ConfigDict(from_attributes=True)

class TagCreate(BaseModel):
    name: str
    category: Optional[str] = "artist"

class VideoBase(BaseModel):
    id: int
    youtube_id: str
    title: str
    thumbnail_url: str
    url: str
    song_id: Optional[int] = None # Deprecated
    concert_id: Optional[int] = None
    members: List[str]
    tags: Optional[List[TagBase]] = []
    angle: str
    coordinate_x: Optional[float] = None
    coordinate_y: Optional[float] = None
    sync_offset: float
    duration: float
    is_shorts: bool = False
    is_unavailable: bool = False
    width: Optional[int] = None
    height: Optional[int] = None
    aspect_ratio: Optional[float] = None
    
    # Sync Graph / Edge Hierarchy
    parent_video_id: Optional[int] = None
    relative_offset: Optional[float] = None
    
    # Calibration & Metrics Tracking
    calibration_count: Optional[int] = 0
    calibration_status: Optional[str] = "uncalibrated"
    calibrated_at: Optional[datetime] = None
    calibration_method: Optional[str] = None
    view_count: Optional[int] = 0
    like_count: Optional[int] = 0
    
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)

class VideoSyncSegmentBase(BaseModel):
    id: int
    video_id: int
    setlist_id: Optional[int] = None
    video_start_time: float
    video_end_time: float
    master_start_time: float
    master_end_time: float
    sync_offset: float
    label: Optional[str] = None
    members: Optional[List[str]] = None
    is_verified: bool = False
    created_at: datetime
    setlist: Optional[ConcertSetlistBase] = None

    model_config = ConfigDict(from_attributes=True)

class VideoSyncSegmentCreate(BaseModel):
    setlist_id: Optional[int] = None
    video_start_time: float
    video_end_time: float
    master_start_time: float
    master_end_time: float
    sync_offset: Optional[float] = None # If None, auto-calculated as master_start_time - video_start_time
    label: Optional[str] = None
    members: Optional[List[str]] = None
    is_verified: Optional[bool] = False

class VideoDetail(VideoBase):
    song: Optional[SongBase] = None # Deprecated
    songs: List[SongBase] = []
    concert: Optional[ConcertBase] = None
    sync_segments: List[VideoSyncSegmentBase] = []

class VideoUpdate(BaseModel):
    title: Optional[str] = None
    song_id: Optional[int] = None # Deprecated
    song_ids: Optional[List[int]] = None
    concert_id: Optional[int] = None
    members: Optional[List[str]] = None
    tags: Optional[List[str]] = None
    angle: Optional[str] = None
    coordinate_x: Optional[float] = None
    coordinate_y: Optional[float] = None
    sync_offset: Optional[float] = None
    duration: Optional[float] = None
    is_shorts: Optional[bool] = None
    width: Optional[int] = None
    height: Optional[int] = None
    aspect_ratio: Optional[float] = None
    calibration_method: Optional[str] = None
    calibration_status: Optional[str] = None
    parent_video_id: Optional[int] = None
    relative_offset: Optional[float] = None

class ContributionCreate(BaseModel):
    video_id: Optional[int] = None
    suggested_url: Optional[str] = None
    suggested_title: Optional[str] = None
    suggested_song_id: Optional[int] = None # Deprecated
    suggested_song_ids: Optional[List[int]] = None
    suggested_concert_id: Optional[int] = None
    suggested_members: Optional[List[str]] = None
    suggested_tags: Optional[List[str]] = None
    suggested_duration: Optional[float] = None
    suggested_is_shorts: Optional[bool] = None
    suggested_angle: Optional[str] = None
    suggested_coordinate_x: Optional[float] = None
    suggested_coordinate_y: Optional[float] = None
    suggested_sync_offset: Optional[float] = None
    suggested_setlist_id: Optional[int] = None
    suggested_start_time: Optional[float] = None
    suggested_event_name: Optional[str] = None

class ContributionBase(BaseModel):
    id: int
    video_id: Optional[int] = None
    video_title: Optional[str] = None
    suggested_url: Optional[str] = None
    suggested_title: Optional[str] = None
    suggested_song_id: Optional[int] = None # Deprecated
    suggested_song_ids: Optional[List[int]] = None
    suggested_concert_id: Optional[int] = None
    suggested_members: Optional[List[str]] = None
    suggested_tags: Optional[List[str]] = None
    suggested_duration: Optional[float] = None
    suggested_is_shorts: bool = False
    suggested_angle: Optional[str] = None
    suggested_coordinate_x: Optional[float] = None
    suggested_coordinate_y: Optional[float] = None
    suggested_sync_offset: Optional[float] = None
    suggested_setlist_id: Optional[int] = None
    suggested_start_time: Optional[float] = None
    suggested_event_name: Optional[str] = None
    is_processed: bool
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)

class HomeSummary(BaseModel):
    songs: List[SongBase]
    concerts: List[ConcertBase]
    videos: List[VideoDetail]
    total_videos: int

    model_config = ConfigDict(from_attributes=True)

class VideoFullDetail(BaseModel):
    video: VideoDetail
    related_videos: List[VideoDetail]
    songs: List[SongBase]
    concerts: List[ConcertBase]
    contributions: List[ContributionBase]

    model_config = ConfigDict(from_attributes=True)

class VideoPagination(BaseModel):
    total_count: int
    videos: List[VideoDetail]

    model_config = ConfigDict(from_attributes=True)


class FeedbackCreate(BaseModel):
    category: str = "feature"
    message: str
    nickname: Optional[str] = None
    page_url: Optional[str] = None
    video_id: Optional[int] = None
    viewport: Optional[str] = None
    website: Optional[str] = None  # Honeypot anti-spam field


class FeedbackPublicItem(BaseModel):
    id: int
    category: str
    message: str
    nickname: Optional[str] = None
    status: str
    admin_reply: Optional[str] = None
    resolved_at: Optional[datetime] = None
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class FeedbackAdminItem(BaseModel):
    id: int
    category: str
    message: str
    nickname: Optional[str] = None
    page_url: Optional[str] = None
    video_id: Optional[int] = None
    viewport: Optional[str] = None
    user_agent: Optional[str] = None
    status: str
    admin_reply: Optional[str] = None
    resolved_at: Optional[datetime] = None
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class FeedbackAdminUpdate(BaseModel):
    status: Optional[str] = None
    admin_reply: Optional[str] = None


class FeedbackBulkUpdate(BaseModel):
    ids: List[int]
    status: str
    admin_reply: Optional[str] = None

