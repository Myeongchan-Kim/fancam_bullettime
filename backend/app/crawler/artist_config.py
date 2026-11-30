import json
import os
from dataclasses import dataclass, field
from typing import Dict, List, Optional


@dataclass
class ArtistEventConfig:
    """Generic configuration for crawling and AI-parsing any K-pop artist's concert or fanmeeting."""
    artist: str
    event_name: str
    members: List[str]
    songs: List[str] = field(default_factory=list)
    solo_stages: List[Dict[str, str]] = field(default_factory=list)
    schedule: List[Dict[str, str]] = field(default_factory=list)
    aliases: List[str] = field(default_factory=list)
    extra_keywords: List[str] = field(default_factory=list)

    def all_artist_terms(self) -> List[str]:
        terms = [self.artist] + list(self.aliases)
        return list(dict.fromkeys(t.strip() for t in terms if t and t.strip()))


def get_default_twice_config() -> ArtistEventConfig:
    """Load the legacy TWICE tour_info.json as an ArtistEventConfig for backward compatibility."""
    tour_data_path = os.path.join(os.path.dirname(os.path.dirname(__file__)), "data", "tour_info.json")
    with open(tour_data_path, "r", encoding="utf-8") as f:
        tour_data = json.load(f)

    return ArtistEventConfig(
        artist="TWICE",
        aliases=["트와이스", "TWICE"],
        event_name=tour_data.get("tour_name", "TWICE 6th World Tour 'THIS IS FOR'"),
        members=["Nayeon", "Jeongyeon", "Momo", "Sana", "Jihyo", "Mina", "Dahyun", "Chaeyoung", "Tzuyu"],
        songs=tour_data.get("setlist", {}).get("group_acts", []),
        solo_stages=tour_data.get("setlist", {}).get("solo_stages", []),
        schedule=tour_data.get("schedule", []),
    )
