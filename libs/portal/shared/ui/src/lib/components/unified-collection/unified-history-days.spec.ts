import type { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
import {
    groupHistoryByDay,
    HISTORY_TODAY_KEY,
    HISTORY_YESTERDAY_KEY,
    historyRowTime,
} from './unified-history-days';

function row(name: string, viewedAt?: string): UnifiedCollectionItem {
    return {
        uid: `xtream::p1::${name}`,
        name,
        contentType: 'movie',
        sourceType: 'xtream',
        playlistId: 'p1',
        playlistName: 'Compte',
        viewedAt,
    };
}

function local(y: number, m: number, d: number, h = 12, min = 0): string {
    return new Date(y, m - 1, d, h, min).toISOString();
}

describe('groupHistoryByDay', () => {
    const now = new Date(2026, 10, 20, 9, 30);

    it('titles today and yesterday by their words, the older days in full', () => {
        const days = groupHistoryByDay(
            [
                row('A', local(2026, 11, 20, 8)),
                row('B', local(2026, 11, 20, 1)),
                row('C', local(2026, 11, 19, 23)),
                row('D', local(2026, 11, 17, 20)),
            ],
            'fr',
            now
        );

        expect(days.map((day) => day.items.map((item) => item.name))).toEqual([
            ['A', 'B'],
            ['C'],
            ['D'],
        ]);
        expect(days[0]).toMatchObject({
            titleKey: HISTORY_TODAY_KEY,
            title: null,
        });
        expect(days[1]).toMatchObject({
            titleKey: HISTORY_YESTERDAY_KEY,
            title: null,
        });
        expect(days[2]).toMatchObject({
            titleKey: null,
            title: 'mardi 17 novembre',
        });
    });

    it('takes yesterday from the calendar, not from 24 hours before', () => {
        // Monday 30 March 2026 at 00:30, the night after the change to
        // summer time: Sunday had 23 hours, so under a zone that changes
        // (Paris, where the app runs) 24 hours earlier is Saturday 23:30,
        // while the calendar says Sunday.
        const justAfterMidnight = new Date(2026, 2, 30, 0, 30);
        const days = groupHistoryByDay(
            [
                row('A', local(2026, 3, 29, 0, 10)),
                row('B', local(2026, 3, 28, 23, 50)),
            ],
            'fr',
            justAfterMidnight
        );

        expect(days.map((day) => day.titleKey)).toEqual([
            HISTORY_YESTERDAY_KEY,
            null,
        ]);
        expect(days[1].title).toBe('samedi 28 mars');
    });

    it('keeps a row without a date at the end, untitled', () => {
        const days = groupHistoryByDay(
            [row('A', local(2026, 11, 20)), row('B'), row('C', 'not a date')],
            'fr',
            now
        );

        expect(days.at(-1)).toEqual({
            key: 'undated',
            titleKey: null,
            title: null,
            items: [
                expect.objectContaining({ name: 'B' }),
                expect.objectContaining({ name: 'C' }),
            ],
        });
    });

    it('writes the days in the language on screen', () => {
        const days = groupHistoryByDay(
            [row('A', local(2026, 11, 17))],
            'en',
            now
        );

        expect(days[0].title).toBe('Tuesday, November 17');
    });
});

describe('historyRowTime', () => {
    it('says when the row was opened, as the old app did', () => {
        expect(historyRowTime(local(2026, 11, 5, 19, 26), 'fr')).toBe(
            '5 nov., 19:26'
        );
    });

    it('says nothing without a date', () => {
        expect(historyRowTime(undefined, 'fr')).toBe('');
        expect(historyRowTime('not a date', 'fr')).toBe('');
    });
});
