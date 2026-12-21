import {
    dashboardKnownTitleKeys,
    dashboardTitleKey,
    isNewTitle,
    NEW_TITLE_DAYS,
} from './dashboard-new-title.utils';

describe('dashboard « Nouveau » mark (C46)', () => {
    const now = Date.UTC(2026, 10, 17, 18, 0, 0);
    const daysAgo = (days: number) =>
        String(Math.floor((now - days * 86_400_000) / 1000));

    it('marks a title the provider added within the last two weeks', () => {
        expect(NEW_TITLE_DAYS).toBe(14);
        expect(isNewTitle(daysAgo(0), now)).toBe(true);
        expect(isNewTitle(daysAgo(13.9), now)).toBe(true);
        expect(isNewTitle(Number(daysAgo(3)), now)).toBe(true);
    });

    it('drops the mark after two weeks', () => {
        expect(isNewTitle(daysAgo(14), now)).toBe(false);
        expect(isNewTitle(daysAgo(40), now)).toBe(false);
    });

    it('never marks a title without a usable date', () => {
        for (const value of [undefined, null, '', '0', 'abc', '-5', NaN]) {
            expect(isNewTitle(value as string, now)).toBe(false);
        }
    });

    it('keys one title of one account, so another account or kind stays apart', () => {
        const film = {
            playlist_id: 'p1',
            xtream_id: 7,
            type: 'movie' as const,
        };
        expect(dashboardTitleKey(film)).toBe('p1::7::movie');
        const known = dashboardKnownTitleKeys([film]);
        expect(known.has(dashboardTitleKey({ ...film, xtream_id: '7' }))).toBe(
            true
        );
        expect(
            known.has(dashboardTitleKey({ ...film, playlist_id: 'p2' }))
        ).toBe(false);
        expect(known.has(dashboardTitleKey({ ...film, type: 'series' }))).toBe(
            false
        );
    });
});
