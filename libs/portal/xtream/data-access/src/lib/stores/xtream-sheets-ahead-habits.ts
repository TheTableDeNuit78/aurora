/** How many of an account's last sheets tell its habits, and from how many. */
const SHEETS_KNOWN = 20;
const SHEETS_NEEDED = 3;

/**
 * 5-SERIE-SURVOLEE-FICHE-ENTIERE-TARD-F3: how long the sheets asked ahead
 * lately took to be whole, for each account and sort of sheet. The opening of
 * a series keeps the grid on screen for one on its way, 150 ms at most
 * (C156 b); a provider that takes 600 ms to tell a series (34 out of 36,
 * 25 Dec 2026) is never in time for a click 400 ms after the pointer came:
 * the grid stayed for nothing, then the sheet opened with its head first.
 */
export function createSheetsAheadHabits() {
    const byAccount = new Map<string, number[]>();
    /** `series:<playlist>`, of `series:<playlist>:<id>`. */
    const account = (key: string) => key.slice(0, key.lastIndexOf(':'));
    return {
        /** The sheet `key`, asked of the provider, was whole after `ms`. */
        took(key: string, ms: number): void {
            const known = byAccount.get(account(key)) ?? [];
            byAccount.set(account(key), [...known, ms].slice(-SHEETS_KNOWN));
        },
        /** Even the quickest of the last ones took longer than `ms`. */
        alwaysLongerThan(key: string, ms: number): boolean {
            const known = byAccount.get(account(key)) ?? [];
            return known.length >= SHEETS_NEEDED && Math.min(...known) > ms;
        },
    };
}
