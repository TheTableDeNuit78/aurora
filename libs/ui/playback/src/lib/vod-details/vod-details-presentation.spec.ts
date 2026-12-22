import {
    buildGenreChips,
    buildPrimaryAction,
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
    startPending: false,
};

function rows(input: Partial<typeof BASE>) {
    return buildVodMenuSections({ ...BASE, ...input }).flatMap(
        (section) => section.items
    );
}

describe('buildVodMenuSections', () => {
    it('never offers the external player, and offers the progress reset while nothing plays', () => {
        // 3R-LECTEURS-HTML5-SEUL-F5: HTML5 only — not even the action id is left.
        expect(Object.values(VOD_DETAILS_MENU_ACTION)).not.toContain(
            'external-player'
        );
        const states: Partial<typeof BASE>[] = [
            {},
            { startPending: true },
            { hasPlaybackPosition: false, hasStoredProgress: false },
        ];
        for (const state of states) {
            expect(rows(state).map((row) => row.id)).not.toContain(
                'external-player'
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
        expect(
            rows({}).find((row) => row.id === VOD_DETAILS_MENU_ACTION.StartOver)
                ?.disabled
        ).toBe(false);
    });

    it('disables the progress reset while a start still resolves', () => {
        // The player about to start would write the position right back.
        const reset = rows({ startPending: true }).find(
            (row) => row.id === VOD_DETAILS_MENU_ACTION.ResetProgress
        );
        expect(reset?.disabled).toBe(true);
    });
});

describe('buildPrimaryAction', () => {
    const translate = (key: string) => key;
    const BASE_PRIMARY = {
        isOfflinePrimary: false,
        hasPlaybackPosition: false,
        positionSeconds: null,
        durationSeconds: 0,
        formattedPosition: '',
    };

    it('is the HTML5 « Lire » only: no MPV/VLC label, icon or state is left', () => {
        // 3R-LECTEURS-HTML5-SEUL-F5: the old « Ouverture dans MPV… » /
        // « Arrêter VLC » states came from a session no page starts any more.
        expect(buildPrimaryAction(BASE_PRIMARY, translate)).toEqual({
            label: 'XTREAM.PLAY',
            meta: null,
            icon: 'play_arrow',
            state: 'idle',
        });
        expect(
            buildPrimaryAction(
                { ...BASE_PRIMARY, isOfflinePrimary: true },
                translate
            )
        ).toEqual({
            label: 'DOWNLOADS.PLAY_LOCAL',
            meta: null,
            icon: 'play_circle',
            state: 'idle',
        });
        expect(
            buildPrimaryAction(
                {
                    ...BASE_PRIMARY,
                    hasPlaybackPosition: true,
                    positionSeconds: 754,
                    formattedPosition: '12:34',
                },
                translate
            )
        ).toMatchObject({
            label: 'WORKSPACE.DASHBOARD.HERO_CONTINUE',
            icon: 'play_arrow',
            state: 'idle',
        });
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
