import { hiddenTitleKeysOf } from '@iptvnator/portal/xtream/data-access';
import {
    isHiddenDashboardTitle,
    withoutHiddenDashboardTitles,
} from './dashboard-hidden-titles.util';

describe('withoutHiddenDashboardTitles (C77 A)', () => {
    let keys: ReturnType<typeof hiddenTitleKeysOf>;
    beforeEach(() => {
        keys = hiddenTitleKeysOf([
            { type: 'vod', name: 'Le Règne du Feu' },
            { type: 'series', name: 'Wild Cards' },
        ]);
    });

    it('leaves out a hidden film by its name, case and accents aside', () => {
        const items = [
            { type: 'movie', title: 'le regne du  feu' },
            { type: 'movie', title: 'Bury the Devil' },
        ];

        expect(withoutHiddenDashboardTitles(items, keys)).toEqual([
            { type: 'movie', title: 'Bury the Devil' },
        ]);
    });

    it('keeps films and series apart', () => {
        expect(
            isHiddenDashboardTitle(
                { type: 'series', title: 'Le Règne du Feu' },
                keys
            )
        ).toBe(false);
        expect(
            isHiddenDashboardTitle({ type: 'movie', title: 'Wild Cards' }, keys)
        ).toBe(false);
        expect(
            isHiddenDashboardTitle(
                { type: 'series', title: 'Wild Cards' },
                keys
            )
        ).toBe(true);
    });

    it('never hides a channel', () => {
        expect(
            isHiddenDashboardTitle({ type: 'live', title: 'Wild Cards' }, keys)
        ).toBe(false);
    });

    it('gives back the same list when nothing in it is hidden', () => {
        const items = [{ type: 'movie', title: 'Bury the Devil' }];

        expect(withoutHiddenDashboardTitles(items, keys)).toBe(items);
        expect(withoutHiddenDashboardTitles(items, hiddenTitleKeysOf([]))).toBe(
            items
        );
    });
});
