import { accountDate, accountDaysLeft } from './account-end.util';

// Dates at noon UTC: no time zone moves their day.
const seconds = (...day: [number, number, number]) =>
    Date.UTC(day[0], day[1], day[2], 12) / 1000;

describe("an account's end", () => {
    it('counts a started day whole, and nothing left once the end has come', () => {
        const now = Date.UTC(2026, 11, 19, 12);
        const left = (at: number) => accountDaysLeft(at, now);
        expect(left(seconds(2026, 11, 26))).toBe(7);
        expect(left(seconds(2026, 11, 26) + 1)).toBe(8);
        expect(left(seconds(2026, 11, 19) + 60)).toBe(1);
        expect(left(seconds(2026, 11, 19))).toBeLessThanOrEqual(0);
        expect(left(seconds(2026, 11, 18))).toBe(-1);
    });

    it('writes the dates as the mock-up: « 1er février 2027 », « 2 novembre »', () => {
        const date = (...day: [number, number, number]) =>
            new Date(seconds(...day) * 1000);
        expect(accountDate(date(2027, 1, 1), 'fr')).toBe('1er février 2027');
        expect(accountDate(date(2026, 10, 2), 'fr', false)).toBe('2 novembre');
        expect(accountDate(date(2027, 2, 20), 'fr')).toBe('20 mars 2027');
        expect(accountDate(date(2027, 1, 1), 'en')).toBe('February 1, 2027');
    });
});
