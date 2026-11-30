import { describe, it, expect } from 'vitest';
import {
  isVerticalVideo,
  getVideoAspectRatio,
  packMobileTiles,
  packMobileLiveAndStandbyTiles,
  getMobileLiveSlaveIds,
  getAdaptiveMobileSlaveCap,
  packDesktopExtraRows,
} from './tilePacker';
import { Video } from '../types';

function createMockVideo(id: number, overrides: Partial<Video> = {}): Video {
  return {
    id,
    youtube_id: `yt-${id}`,
    title: `Fancam ${id}`,
    thumbnail_url: `https://img.youtube.com/vi/yt-${id}/0.jpg`,
    url: `https://youtube.com/watch?v=yt-${id}`,
    members: ['Nayeon'],
    angle: 'North (Front)',
    coordinate_x: 0,
    coordinate_y: 0,
    sync_offset: 0,
    duration: 200,
    is_shorts: false,
    created_at: new Date().toISOString(),
    ...overrides,
  };
}

describe('tilePacker', () => {
  describe('isVerticalVideo & getVideoAspectRatio', () => {
    it('detects vertical video via aspect_ratio < 0.9', () => {
      const v = createMockVideo(1, { aspect_ratio: 0.5625 });
      expect(isVerticalVideo(v)).toBe(true);
      expect(getVideoAspectRatio(v)).toBe(0.5625);
    });

    it('detects horizontal video via aspect_ratio >= 0.9', () => {
      const v = createMockVideo(2, { aspect_ratio: 1.7778 });
      expect(isVerticalVideo(v)).toBe(false);
      expect(getVideoAspectRatio(v)).toBe(1.7778);
    });

    it('detects vertical video via height > width', () => {
      const v = createMockVideo(3, { width: 1080, height: 1920 });
      expect(isVerticalVideo(v)).toBe(true);
    });

    it('detects vertical video via is_shorts flag', () => {
      const v = createMockVideo(4, { is_shorts: true });
      expect(isVerticalVideo(v)).toBe(true);
      expect(getVideoAspectRatio(v)).toBe(0.5625);
    });

    it('detects vertical video via title keywords', () => {
      const v = createMockVideo(5, { title: 'TWICE 세로직캠 4K' });
      expect(isVerticalVideo(v)).toBe(true);
    });

    it('safely handles undefined or null video without throwing', () => {
      expect(isVerticalVideo(undefined)).toBe(false);
      expect(isVerticalVideo(null)).toBe(false);
      expect(getVideoAspectRatio(undefined)).toBe(1.7778);
      expect(getVideoAspectRatio(null)).toBe(1.7778);
    });
  });

  describe('packMobileTiles - Portrait Mode', () => {
    it('packs 3 vertical slaves into a grid-cols-3 trio', () => {
      const master = createMockVideo(1, { aspect_ratio: 1.7778 });
      const slave1 = createMockVideo(2, { aspect_ratio: 0.5625 });
      const slave2 = createMockVideo(3, { aspect_ratio: 0.5625 });
      const slave3 = createMockVideo(4, { aspect_ratio: 0.5625 });

      const groups = packMobileTiles(master, [slave1, slave2, slave3], false);

      expect(groups).toHaveLength(2);
      expect(groups[0].type).toBe('master');
      expect(groups[1].type).toBe('vertical_trio');
      expect(groups[1].gridColsClass).toBe('grid-cols-3');
      expect(groups[1].tiles).toHaveLength(3);
    });

    it('packs 2 vertical slaves into a grid-cols-2 pair', () => {
      const master = createMockVideo(1, { aspect_ratio: 1.7778 });
      const slave1 = createMockVideo(2, { aspect_ratio: 0.5625 });
      const slave2 = createMockVideo(3, { aspect_ratio: 0.5625 });

      const groups = packMobileTiles(master, [slave1, slave2], false);

      expect(groups).toHaveLength(2);
      expect(groups[1].type).toBe('vertical_pair');
      expect(groups[1].gridColsClass).toBe('grid-cols-2');
      expect(groups[1].tiles).toHaveLength(2);
    });

    it('packs horizontal slaves into pairs', () => {
      const master = createMockVideo(1, { aspect_ratio: 1.7778 });
      const slave1 = createMockVideo(2, { aspect_ratio: 1.7778 });
      const slave2 = createMockVideo(3, { aspect_ratio: 1.7778 });
      const slave3 = createMockVideo(4, { aspect_ratio: 1.7778 });

      const groups = packMobileTiles(master, [slave1, slave2, slave3], false);

      expect(groups).toHaveLength(3); // master, h-pair (2), h-single (1)
      expect(groups[0].type).toBe('master');
      expect(groups[1].type).toBe('horizontal_pair');
      expect(groups[1].gridColsClass).toBe('grid-cols-2');
      expect(groups[2].type).toBe('horizontal_single');
      expect(groups[2].gridColsClass).toBe('grid-cols-1');
    });

    it('handles mixed vertical and horizontal slaves neatly', () => {
      const master = createMockVideo(1, { aspect_ratio: 1.7778 });
      const v1 = createMockVideo(2, { aspect_ratio: 0.5625 });
      const v2 = createMockVideo(3, { aspect_ratio: 0.5625 });
      const v3 = createMockVideo(4, { aspect_ratio: 0.5625 });
      const h1 = createMockVideo(5, { aspect_ratio: 1.7778 });
      const h2 = createMockVideo(6, { aspect_ratio: 1.7778 });

      const groups = packMobileTiles(master, [v1, h1, v2, h2, v3], false);

      expect(groups).toHaveLength(3);
      expect(groups[0].type).toBe('master');
      expect(groups[1].type).toBe('vertical_trio');
      expect(groups[2].type).toBe('horizontal_pair');
    });

    it('combines 1 vertical slave + 2 horizontal slaves into an exact-height mixed_v1_h2 mosaic block (grid-cols-[81fr_128fr])', () => {
      const master = createMockVideo(1696, { aspect_ratio: 1.7778 });
      const h1 = createMockVideo(1695, { aspect_ratio: 1.7778 });
      const v1 = createMockVideo(56, { aspect_ratio: 0.5625 });
      const h2 = createMockVideo(1630, { aspect_ratio: 1.7778 });

      const groups = packMobileTiles(master, [h1, v1, h2], false);

      expect(groups).toHaveLength(2);
      expect(groups[0].type).toBe('master');
      expect(groups[1].type).toBe('mixed_v1_h2');
      expect(groups[1].gridColsClass).toBe('grid-cols-[81fr_128fr]');
      expect(groups[1].tiles.map((t) => t.video.id)).toEqual([56, 1695, 1630]);
    });

    it('combines 1 vertical slave + 1 horizontal slave into an exact-height mixed_v1_h1 mosaic block (grid-cols-[81fr_256fr])', () => {
      const master = createMockVideo(1, { aspect_ratio: 1.7778 });
      const v1 = createMockVideo(2, { aspect_ratio: 0.5625 });
      const h1 = createMockVideo(3, { aspect_ratio: 1.7778 });

      const groups = packMobileTiles(master, [v1, h1], false);

      expect(groups).toHaveLength(2);
      expect(groups[0].type).toBe('master');
      expect(groups[1].type).toBe('mixed_v1_h1');
      expect(groups[1].gridColsClass).toBe('grid-cols-[81fr_256fr]');
      expect(groups[1].tiles.map((t) => t.video.id)).toEqual([2, 3]);
    });
  });

  describe('packMobileTiles - Landscape Mode', () => {
    it('packs 3 horizontal videos into a 3-cam wide panorama', () => {
      const master = createMockVideo(1, { aspect_ratio: 1.7778 });
      const slave1 = createMockVideo(2, { aspect_ratio: 1.7778 });
      const slave2 = createMockVideo(3, { aspect_ratio: 1.7778 });

      const groups = packMobileTiles(master, [slave1, slave2], true);

      expect(groups).toHaveLength(1);
      expect(groups[0].type).toBe('horizontal_trio');
      expect(groups[0].gridColsClass).toBe('grid-cols-3');
      expect(groups[0].tiles).toHaveLength(3);
    });
  });

  describe('getMobileLiveSlaveIds', () => {
    it('caps horizontal slaves at 2 live streams by default (3 total decoders with master)', () => {
      const master = createMockVideo(1, { aspect_ratio: 1.7778 });
      const slaves = [2, 3, 4, 5, 6].map((id) => createMockVideo(id, { aspect_ratio: 1.7778 }));
      const groups = packMobileTiles(master, slaves, false);

      const liveIds = getMobileLiveSlaveIds(groups);
      expect(Array.from(liveIds)).toEqual([2, 3]);
    });

    it('allows 3 live slaves when the primary slave group is a vertical_trio', () => {
      const master = createMockVideo(1, { aspect_ratio: 1.7778 });
      const v1 = createMockVideo(2, { aspect_ratio: 0.5625 });
      const v2 = createMockVideo(3, { aspect_ratio: 0.5625 });
      const v3 = createMockVideo(4, { aspect_ratio: 0.5625 });
      const h1 = createMockVideo(5, { aspect_ratio: 1.7778 });
      const groups = packMobileTiles(master, [v1, v2, v3, h1], false);

      const liveIds = getMobileLiveSlaveIds(groups);
      expect(Array.from(liveIds)).toEqual([2, 3, 4]);
    });

    it('prioritizes manualPriorityIds (LRU swap) when user activates a standby tile', () => {
      const master = createMockVideo(1, { aspect_ratio: 1.7778 });
      const slaves = [2, 3, 4, 5].map((id) => createMockVideo(id, { aspect_ratio: 1.7778 }));
      const groups = packMobileTiles(master, slaves, false);

      const liveIds = getMobileLiveSlaveIds(groups, [5]);
      expect(Array.from(liveIds)).toEqual([5, 2]);
    });
  });

  describe('getAdaptiveMobileSlaveCap', () => {
    it('returns higher slave cap (4) for high-spec mobile/tablet devices (8+ cores & >=6GB RAM or tablet width)', () => {
      const master = createMockVideo(1, { aspect_ratio: 1.7778 });
      const slaves = [2, 3, 4, 5, 6].map((id) => createMockVideo(id, { aspect_ratio: 1.7778 }));
      const groups = packMobileTiles(master, slaves, false);

      const capHigh = getAdaptiveMobileSlaveCap(groups, {
        hardwareConcurrency: 8,
        deviceMemory: 8,
        screenWidth: 820,
        stallPenalty: 0,
      });
      expect(capHigh).toBe(4);
    });

    it('returns conservative slave cap (2) for low-spec mobile devices (<=4 cores or <=4GB RAM)', () => {
      const master = createMockVideo(1, { aspect_ratio: 1.7778 });
      const slaves = [2, 3, 4, 5].map((id) => createMockVideo(id, { aspect_ratio: 0.5625 }));
      const groups = packMobileTiles(master, slaves, false);

      const capLow = getAdaptiveMobileSlaveCap(groups, {
        hardwareConcurrency: 4,
        deviceMemory: 3,
        screenWidth: 375,
        stallPenalty: 0,
      });
      expect(capLow).toBe(2);
    });

    it('steps down cap dynamically when runtime stallPenalty increases (never dropping below 1)', () => {
      const master = createMockVideo(1, { aspect_ratio: 1.7778 });
      const slaves = [2, 3, 4, 5, 6].map((id) => createMockVideo(id, { aspect_ratio: 1.7778 }));
      const groups = packMobileTiles(master, slaves, false);

      expect(
        getAdaptiveMobileSlaveCap(groups, {
          hardwareConcurrency: 8,
          deviceMemory: 8,
          screenWidth: 430,
          stallPenalty: 1,
        })
      ).toBe(3);

      expect(
        getAdaptiveMobileSlaveCap(groups, {
          hardwareConcurrency: 8,
          deviceMemory: 8,
          screenWidth: 430,
          stallPenalty: 5,
        })
      ).toBe(1);
    });
  });

  describe('packMobileLiveAndStandbyTiles', () => {
    it('moves activated standby video up into the live zone below Master and pushes bumped video down to standby zone', () => {
      const master = createMockVideo(1, { aspect_ratio: 1.7778 });
      const v1 = createMockVideo(2, { aspect_ratio: 0.5625 });
      const v2 = createMockVideo(3, { aspect_ratio: 0.5625 });
      const v3 = createMockVideo(4, { aspect_ratio: 0.5625 });
      const h1 = createMockVideo(5, { aspect_ratio: 1.7778 });

      // Cap = 2: initially v1(2) and v2(3) are live; user taps h1(5) from standby -> live becomes {5, 2}, v2(3) and v3(4) are standby
      const baseGroups = packMobileTiles(master, [v1, v2, v3, h1], false);
      const liveIds = getMobileLiveSlaveIds(baseGroups, [5], 2);
      expect(Array.from(liveIds)).toEqual([5, 2]);

      const orderedGroups = packMobileLiveAndStandbyTiles(
        master,
        [v1, v2, v3, h1],
        false,
        liveIds,
        [5]
      );

      // Master is first group
      expect(orderedGroups[0].type).toBe('master');

      // Flatten slave tile IDs in visual top-to-bottom order
      const slaveOrder = orderedGroups
        .slice(1)
        .flatMap((g) => g.tiles.map((t) => t.video.id));

      // Top two slave positions must be the live videos (5 and 2), and bottom two must be the standby videos (3 and 4)
      expect(slaveOrder.slice(0, 2).sort()).toEqual([2, 5]);
      expect(slaveOrder.slice(2)).toEqual([3, 4]);
    });
  });

  describe('packDesktopExtraRows', () => {
    it('keeps row heights strictly non-increasing from top to bottom for mixed horizontal + vertical fancams', () => {
      const horizontals = Array.from({ length: 8 }, (_, i) =>
        createMockVideo(100 + i, { aspect_ratio: 1.7778, view_count: 10000 - i * 500 })
      );
      const verticals = Array.from({ length: 10 }, (_, i) =>
        createMockVideo(200 + i, { aspect_ratio: 0.5625, view_count: 9000 - i * 500 })
      );

      const rows = packDesktopExtraRows(horizontals, verticals);
      expect(rows.length).toBeGreaterThanOrEqual(3);

      // Every input video must appear exactly once
      const allIds = rows.flatMap((r) => r.items.map((it) => it.video.id));
      expect(allIds.length).toBe(18);
      expect(new Set(allIds).size).toBe(18);

      // Top row must not exceed hero row height (~0.31), and every subsequent row must be <= previous row height
      expect(rows[0].relativeHeight).toBeLessThanOrEqual(0.31);
      for (let i = 1; i < rows.length; i++) {
        expect(rows[i].relativeHeight).toBeLessThanOrEqual(rows[i - 1].relativeHeight + 1e-6);
      }

      // Bottom row must NEVER explode larger than the top row
      expect(rows[rows.length - 1].relativeHeight).toBeLessThan(rows[0].relativeHeight);
    });

    it('prevents lone or few vertical tiles at the bottom from expanding into giant tiles', () => {
      const verticals = [
        createMockVideo(1, { aspect_ratio: 0.5625 }),
        createMockVideo(2, { aspect_ratio: 0.5625 }),
      ];

      const rows = packDesktopExtraRows([], verticals);
      expect(rows.length).toBe(1);
      // 2 verticals must be padded so their height never exceeds hero row height (~0.31)
      expect(rows[0].relativeHeight).toBeLessThanOrEqual(0.31);
      expect(rows[0].hasTrailingSpacer).toBe(true);
    });

    it('packs pure horizontal extra videos from largest (2-col) to medium (3-col) to compact (4-col)', () => {
      const horizontals = Array.from({ length: 9 }, (_, i) =>
        createMockVideo(300 + i, { aspect_ratio: 1.7778 })
      );

      const rows = packDesktopExtraRows(horizontals, []);
      expect(rows[0].items.length).toBe(2);
      expect(rows[1].items.length).toBe(3);
      expect(rows[2].items.length).toBe(4);
      expect(rows[0].relativeHeight).toBeGreaterThan(rows[1].relativeHeight);
      expect(rows[1].relativeHeight).toBeGreaterThan(rows[2].relativeHeight);
    });
  });
});


