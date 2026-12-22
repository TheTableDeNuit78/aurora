import {
    buildGenreChips,
    buildVodMenuSections,
    formatPlaybackClock,
    VOD_DETAILS_MENU_ACTION,
} from './vod-details-presentation';

describe('formatPlaybackClock', () => {
    it('formats a resume point as a clock', () => {
        expect(formatPlaybackClock(754)).toBe('12:34');
        expect(formatPlaybackClock(5025)).toBe('1:23:45');
        expect(formatPlaybackClock(65)).toBe('1:05');
        expect(formatPlaybackClock(0)).toBe('');
        expect(formatPlaybackClock(null)).toBe('');
    });
});

const BASE = {
    hasPlaybackPosition: true,
    hasStoredProgress: true,
    playbackActive: false,
    startPending: false,
};

function rows(input: Partial<typeof BASE>) {
    return buildVodMenuSections({ ...BASE, ...input }).flatMap(
        (section) => section.items
    );
}

describe('buildVodMenuSections', () => {
    it('never offers the external player, and offers the progress reset while nothing plays', () => {
        // 3R-LECTEURS-HTML5-SEUL-F5: HTML5 only.
        const ids = rows({}).map((row) => row.id);
        expect(ids).not.toContain(VOD_DETAILS_MENU_ACTION.ExternalPlayer);
        const states: Partial<typeof BASE>[] = [
            { startPending: true },
            { playbackActive: true },
            // A start as the app gives it (vod-details-hero.state.ts).
            { startPending: true, playbackActive: true },
            { hasPlaybackPosition: false, hasStoredProgress: false },
        ];
        for (const state of states) {
            expect(rows(state).map((row) => row.id)).not.toContain(
                VOD_DETAILS_MENU_ACTION.ExternalPlayer
            );
        }
        const reset = rows({}).find(
            (row) => row.id === VOD_DETAILS_MENU_ACTION.ResetProgress
        );
        expect(reset).toBeDefined();
        expect(reset?.disabled).toBeFalsy();
    });

    it('disables Start Over while a start still resolves', () => {
        const restart = rows({ startPending: true }).find(
            (row) => row.id === VOD_DETAILS_MENU_ACTION.StartOver
        );
        expect(restart?.disabled).toBe(true);
        // A start as the app gives it: pending and already active.
        expect(
            rows({ startPending: true, playbackActive: true }).find(
                (row) => row.id === VOD_DETAILS_MENU_ACTION.StartOver
            )?.disabled
        ).toBe(true);
        expect(
            rows({}).find((row) => row.id === VOD_DETAILS_MENU_ACTION.StartOver)
                ?.disabled
        ).toBe(false);
        expect(
            rows({ playbackActive: true }).find(
                (row) => row.id === VOD_DETAILS_MENU_ACTION.StartOver
            )?.disabled
        ).toBe(false);
    });

    it('disables the progress reset while playback owns the position', () => {
        // A running player, or a start still resolving its stream, would
        // write the position right back.
        const reset = rows({ playbackActive: true }).find(
            (row) => row.id === VOD_DETAILS_MENU_ACTION.ResetProgress
        );
        expect(reset?.disabled).toBe(true);
    });
});

// S2-16: « Reality » on a sheet of the French app (the exe, 23 Nov 2026).
describe('buildGenreChips', () => {
    it("names TMDB's genres in the app language, the facet kept", () => {
        const meta = {
            title: 'Black Harbor',
            tmdbGenres: [
                { id: 10_764, name: 'Reality' },
                { id: 18, name: 'Drama' },
            ],
        };
        expect(buildGenreChips(meta, 'fr')).toEqual([
            { label: 'Téléréalité', facet: { id: 10_764, name: 'Reality' } },
            { label: 'Drame', facet: { id: 18, name: 'Drama' } },
        ]);
        expect(buildGenreChips(meta, 'en').map((chip) => chip.label)).toEqual([
            'Reality',
            'Drama',
        ]);
    });

    it("splits the provider's list, each genre once, in the app language", () => {
        const meta = { title: 'Black Harbor', genre: 'Drama, Comedy | Drama' };
        expect(buildGenreChips(meta, 'fr')).toEqual([
            { label: 'Drame', facet: null },
            { label: 'Comédie', facet: null },
        ]);
        expect(buildGenreChips(meta).map((chip) => chip.label)).toEqual([
            'Drama',
            'Comedy',
        ]);
    });
});
