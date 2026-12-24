import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    buildGuideTicks,
    clipGuideSpan,
    guideNowLeftPx,
    guideTrackWidthPx,
    guideXForMs,
    onWallClock,
} from './index';

describe('onWallClock (5-EMISSION-SUIVANTE-A-L-HEURE-F8)', () => {
    it('ticks as the clock reaches the half minute, not a period after it started, until stopped', () => {
        jest.useFakeTimers();
        try {
            jest.setSystemTime(new Date('2026-12-23T20:59:48.200Z'));
            const at: string[] = [];
            const stop = onWallClock(30_000, () =>
                at.push(new Date().toISOString().slice(11, 23))
            );
            jest.advanceTimersByTime(72_000);
            const ticks = ['21:00:00.000', '21:00:30.000', '21:01:00.000'];
            expect(at).toEqual(ticks);

            stop();
            jest.advanceTimersByTime(72_000);
            expect(at).toEqual(ticks);
        } finally {
            jest.useRealTimers();
        }
    });

    it.each([
        'apps/web/src/app/search-before-typing/search-before-typing.component.ts',
        'libs/playlist/m3u/feature-player/src/lib/live-tiles/m3u-live-tiles.component.ts',
        'libs/playlist/m3u/feature-player/src/lib/video-player/video-player.component.ts',
        'libs/portal/shared/ui/src/lib/components/unified-collection/unified-favorites-families.component.ts',
        'libs/portal/shared/ui/src/lib/components/unified-collection/unified-live-tab.component.ts',
        'libs/portal/xtream/feature/src/lib/live-stream-layout/live-stream-layout.component.ts',
        'libs/portal/xtream/feature/src/lib/portal-channels-list/epg-refresh-coordinator.service.ts',
        'libs/ui/components/src/lib/channel-list-container/channel-list-container.component.ts',
        'libs/ui/epg/src/lib/epg-guide/epg-guide-now-playing.component.ts',
        'libs/ui/epg/src/lib/epg-guide/epg-guide-view-state.ts',
        'libs/ui/epg/src/lib/epg-list-view/epg-list-view.effects.ts',
        'libs/ui/epg/src/lib/epg-timeline/epg-timeline.component.ts',
        'libs/workspace/dashboard/feature/src/lib/rails/dashboard-live-epg-clock.ts',
    ])('is the clock of what is on now in %s', (file) => {
        const source = readFileSync(join(process.cwd(), file), 'utf8');
        expect(source).toContain('onWallClock(');
        expect(source).not.toContain('setInterval(');
    });
});

describe('shared EPG epoch geometry', () => {
    const hour = 3_600_000;
    const axis = {
        startMs: 1_700_000_000_000,
        endMs: 1_700_000_000_000 + 3 * hour,
    };

    it('projects original timestamps without clamping boundary-crossing programmes', () => {
        expect(guideTrackWidthPx(axis, 240)).toBe(720);
        expect(guideXForMs(axis, axis.startMs - hour / 2, 240)).toBe(-120);
        expect(guideXForMs(axis, axis.endMs, 240)).toBe(720);
        expect(guideNowLeftPx(axis, axis.startMs, 240)).toBe(0);
        expect(guideNowLeftPx(axis, axis.endMs - hour, 240)).toBe(480);
        expect(guideNowLeftPx(axis, axis.endMs, 240)).toBeNull();
        expect(guideNowLeftPx(axis, axis.startMs - 1, 240)).toBeNull();
    });

    it('clips overlapping programmes and rejects empty, reversed and invalid spans', () => {
        expect(
            clipGuideSpan(axis, axis.startMs - hour, axis.startMs + hour)
        ).toEqual({ startMs: axis.startMs, endMs: axis.startMs + hour });
        expect(clipGuideSpan(axis, axis.startMs, axis.endMs + hour)).toEqual(
            axis
        );
        expect(
            clipGuideSpan(axis, axis.startMs - hour, axis.startMs)
        ).toBeNull();
        expect(clipGuideSpan(axis, axis.endMs, axis.endMs + hour)).toBeNull();
        expect(clipGuideSpan(axis, axis.endMs, axis.startMs)).toBeNull();
        expect(clipGuideSpan(axis, NaN, axis.endMs)).toBeNull();
        expect(
            clipGuideSpan({ startMs: Infinity, endMs: Infinity }, 1, 2)
        ).toBeNull();
    });

    it('uses actual epoch duration for normal, spring-forward and fallback days', () => {
        for (const hours of [23, 24, 25]) {
            const day = {
                startMs: axis.startMs,
                endMs: axis.startMs + hours * hour,
            };
            const ticks = buildGuideTicks(day, 240);
            expect(ticks).toHaveLength(hours * 2);
            expect(guideTrackWidthPx(day, 240)).toBe(hours * 240);
            ticks.forEach((tick, index) => {
                expect(tick.ms).toBe(day.startMs + (index * hour) / 2);
                expect(tick.leftPx).toBe(index * 120);
                expect(tick.ms).toBeLessThan(day.endMs);
            });
        }
    });

    it('retains distinct instants when local fallback clock labels repeat', () => {
        const startMs = Date.parse('2026-10-25T02:00:00+02:00');
        const secondHour = Date.parse('2026-10-25T02:00:00+01:00');
        const ticks = buildGuideTicks(
            { startMs, endMs: secondHour + hour },
            240
        );
        expect(ticks.map((tick) => tick.ms)).toContain(secondHour);
        expect(ticks.map((tick) => tick.leftPx)).toEqual([0, 120, 240, 360]);
        expect(new Set(ticks.map((tick) => tick.ms)).size).toBe(4);
    });

    it('does not generate ticks for empty or invalid axes', () => {
        expect(buildGuideTicks({ startMs: 2, endMs: 1 }, 240)).toEqual([]);
        expect(buildGuideTicks({ startMs: NaN, endMs: 1 }, 240)).toEqual([]);
        expect(buildGuideTicks({ startMs: 1, endMs: Infinity }, 240)).toEqual(
            []
        );
        expect(buildGuideTicks({ startMs: 1e100, endMs: 2e100 }, 240)).toEqual(
            []
        );
    });
});
