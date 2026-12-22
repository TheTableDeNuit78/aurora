import { parseStalkerDate } from './stalker-account-snapshot';

describe('parseStalkerDate', () => {
    it('accepts unix seconds, unix milliseconds, and date strings', () => {
        expect(parseStalkerDate(1_790_000_000)).toBe(1_790_000_000);
        expect(parseStalkerDate('1790000000')).toBe(1_790_000_000);
        expect(parseStalkerDate(1_790_000_000_000)).toBe(1_790_000_000);
        expect(parseStalkerDate('2026-10-01')).toBe(
            Math.round(new Date(2026, 9, 1).getTime() / 1000)
        );
    });

    it('reads a bare date as a local calendar day, not UTC midnight', () => {
        // Date.parse('2026-10-01') is UTC midnight, which renders as
        // September 30 anywhere west of UTC.
        const parsed = parseStalkerDate('2026-10-01') as number;
        const rendered = new Date(parsed * 1000);

        expect(rendered.getFullYear()).toBe(2026);
        expect(rendered.getMonth()).toBe(9);
        expect(rendered.getDate()).toBe(1);
    });

    it('keeps timestamps that carry a time or offset on standard parsing', () => {
        expect(parseStalkerDate('2026-10-01T12:00:00Z')).toBe(
            Math.round(Date.parse('2026-10-01T12:00:00Z') / 1000)
        );
    });

    it('rejects empty, zero, and placeholder dates', () => {
        expect(parseStalkerDate(undefined)).toBeUndefined();
        expect(parseStalkerDate(null)).toBeUndefined();
        expect(parseStalkerDate('')).toBeUndefined();
        expect(parseStalkerDate(0)).toBeUndefined();
        expect(parseStalkerDate('0000-00-00')).toBeUndefined();
        expect(parseStalkerDate('not a date')).toBeUndefined();
    });

    it('rejects out-of-range calendar components instead of normalizing them', () => {
        // new Date(2026, -1, 0) silently becomes Nov 30, 2025 — a
        // placeholder must not fabricate an expiry.
        expect(parseStalkerDate('2026-00-00')).toBeUndefined();
        expect(parseStalkerDate('2026-02-30')).toBeUndefined();
        expect(parseStalkerDate('2026-13-01')).toBeUndefined();
    });

    it('rejects negative unlimited-expiry sentinels instead of parsing them as dates', () => {
        // V8 reads Date.parse('-1') as January 1, 2001 — an unlimited
        // account must not render as expired.
        expect(parseStalkerDate('-1')).toBeUndefined();
        expect(parseStalkerDate(-1)).toBeUndefined();
        expect(parseStalkerDate('0')).toBeUndefined();
    });
});
