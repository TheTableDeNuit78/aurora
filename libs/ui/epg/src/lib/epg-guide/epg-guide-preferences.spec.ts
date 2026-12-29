import {
    clampGuideZoom,
    EPG_GUIDE_DENSITY_KEY,
    EPG_GUIDE_DOCK_COLLAPSED_KEY,
    EPG_GUIDE_ONLY_WITH_EPG_KEY,
    EPG_GUIDE_SIZE_KEY,
    EPG_GUIDE_SPAN_KEY,
    EPG_GUIDE_ZOOM_KEY,
    persistEpgGuideDockCollapsed,
    persistEpgGuidePreferences,
    persistEpgGuideSize,
    restoreEpgGuideDockCollapsed,
    restoreEpgGuidePreferences,
    restoreEpgGuideSize,
} from './epg-guide-preferences';
import {
    EPG_GUIDE_SPAN_DEFAULT,
    EPG_GUIDE_ZOOM_DEFAULT,
} from './epg-guide-layout.util';

describe('epg-guide-preferences', () => {
    beforeEach(() => localStorage.clear());

    it('falls back to comfortable density, default zoom, 2 h 30 and the toggle off', () => {
        expect(restoreEpgGuidePreferences()).toEqual({
            density: 'comfortable',
            zoom: EPG_GUIDE_ZOOM_DEFAULT,
            span: EPG_GUIDE_SPAN_DEFAULT,
            onlyWithEpg: false,
        });
        expect(EPG_GUIDE_SPAN_DEFAULT).toBe(2.5);
        expect(restoreEpgGuideDockCollapsed()).toBe(false);
    });

    // C65 A (1): IPTVnator's zoom clamp stays (nothing is deleted).
    it('clamps the zoom into the slider bounds', () => {
        expect(clampGuideZoom(9_999)).toBe(480);
        expect(clampGuideZoom(50)).toBe(120);
        expect(clampGuideZoom(300)).toBe(300);
        expect(clampGuideZoom(Number('abc'))).toBe(EPG_GUIDE_ZOOM_DEFAULT);
    });

    it('round-trips every preference and clamps the zoom', () => {
        persistEpgGuidePreferences({
            density: 'compact',
            zoom: 9_999,
            span: 5,
            onlyWithEpg: true,
        });
        persistEpgGuideDockCollapsed(true);
        expect(localStorage.getItem(EPG_GUIDE_DENSITY_KEY)).toBe('compact');
        expect(localStorage.getItem(EPG_GUIDE_ZOOM_KEY)).toBe('480');
        // C65 A (1): the span, beside the zoom slider's « epg-guide:zoom ».
        expect(EPG_GUIDE_SPAN_KEY).toBe('epg-guide:span');
        expect(localStorage.getItem(EPG_GUIDE_SPAN_KEY)).toBe('5');
        expect(localStorage.getItem(EPG_GUIDE_ONLY_WITH_EPG_KEY)).toBe('1');
        expect(localStorage.getItem(EPG_GUIDE_DOCK_COLLAPSED_KEY)).toBe('1');
        expect(restoreEpgGuidePreferences()).toEqual({
            density: 'compact',
            zoom: 480,
            span: 5,
            onlyWithEpg: true,
        });
        expect(restoreEpgGuideDockCollapsed()).toBe(true);

        persistEpgGuidePreferences({
            density: 'comfortable',
            zoom: 300,
            span: 1,
            onlyWithEpg: false,
        });
        expect(restoreEpgGuidePreferences().span).toBe(1);
        expect(restoreEpgGuidePreferences().zoom).toBe(300);
    });

    it('ignores corrupt stored values', () => {
        localStorage.setItem(EPG_GUIDE_DENSITY_KEY, 'huge');
        localStorage.setItem(EPG_GUIDE_ZOOM_KEY, 'abc');
        expect(restoreEpgGuidePreferences().density).toBe('comfortable');
        expect(restoreEpgGuidePreferences().zoom).toBe(EPG_GUIDE_ZOOM_DEFAULT);
        // Only the bar's three spans are kept; anything else is 2 h 30.
        for (const stored of [
            'abc',
            '',
            '3',
            '0',
            '-1',
            '2.50001',
            'Infinity',
        ]) {
            localStorage.setItem(EPG_GUIDE_SPAN_KEY, stored);
            expect(restoreEpgGuidePreferences().span).toBe(
                EPG_GUIDE_SPAN_DEFAULT
            );
        }
        localStorage.setItem(EPG_GUIDE_SPAN_KEY, '2.5');
        expect(restoreEpgGuidePreferences().span).toBe(2.5);
    });

    // 5-GUIDE-OUVERT-CHAINE-JOUE-88MS-F5
    it('gives its last size back to a window of the same size only', () => {
        expect(restoreEpgGuideSize()).toBeNull();
        persistEpgGuideSize({ lanePx: 1046, listPx: 510 });
        expect(restoreEpgGuideSize()).toEqual({ lanePx: 1046, listPx: 510 });

        const { innerWidth, innerHeight } = window;
        for (const stored of [
            `${innerWidth + 1} ${innerHeight} 1046 510`,
            `${innerWidth} ${innerHeight - 1} 1046 510`,
            `${innerWidth} ${innerHeight} 0 510`,
            'wide',
            '',
        ]) {
            localStorage.setItem(EPG_GUIDE_SIZE_KEY, stored);
            expect(restoreEpgGuideSize()).toBeNull();
        }
    });

    it('survives a throwing storage', () => {
        const broken = {
            getItem: () => {
                throw new Error('blocked');
            },
            setItem: () => {
                throw new Error('blocked');
            },
        } as unknown as Storage;
        expect(() =>
            persistEpgGuidePreferences(
                { density: 'compact', zoom: 200, span: 1, onlyWithEpg: false },
                broken
            )
        ).not.toThrow();
        expect(restoreEpgGuidePreferences(broken)).toEqual({
            density: 'comfortable',
            zoom: EPG_GUIDE_ZOOM_DEFAULT,
            span: EPG_GUIDE_SPAN_DEFAULT,
            onlyWithEpg: false,
        });
    });
});
