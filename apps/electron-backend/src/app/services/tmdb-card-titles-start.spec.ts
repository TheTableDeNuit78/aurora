import { tmdbCardTitlesStartDelayMs } from './tmdb-card-titles-start';

// C144 a: the renderer's first TMDB pass waits a minute, the e2e none.
describe('tmdbCardTitlesStartDelayMs', () => {
    it('waits a minute by default, and a bad value keeps the minute', () => {
        expect(tmdbCardTitlesStartDelayMs({})).toBe(60_000);
        expect(
            tmdbCardTitlesStartDelayMs({
                AURORA_TMDB_CARD_TITLES_START_MS: '-5',
            })
        ).toBe(60_000);
        expect(
            tmdbCardTitlesStartDelayMs({
                AURORA_TMDB_CARD_TITLES_START_MS: 'soon',
            })
        ).toBe(60_000);
    });

    it('takes the delay the e2e sets', () => {
        expect(
            tmdbCardTitlesStartDelayMs({
                AURORA_TMDB_CARD_TITLES_START_MS: '0',
            })
        ).toBe(0);
    });

    it('stays off in the Electron e2e runs, unless one sets its delay', () => {
        const e2e = { IPTVNATOR_E2E_DATA_DIR: 'C:/synthetic/e2e' };
        expect(tmdbCardTitlesStartDelayMs(e2e)).toBe(-1);
        expect(
            tmdbCardTitlesStartDelayMs({
                ...e2e,
                AURORA_TMDB_CARD_TITLES_START_MS: '0',
            })
        ).toBe(0);
    });
});
