/** How many of an account's last sheets tell its habits, and from how many. */
const SHEETS_KNOWN = 20;
const SHEETS_NEEDED = 3;

export const SHEETS_AHEAD_HABITS_KEY = 'aurora-sheets-ahead-habits';

/** What the last launch knew; unreadable, nothing. */
function readHabits(): Map<string, number[]> {
    try {
        const kept = JSON.parse(
            localStorage.getItem(SHEETS_AHEAD_HABITS_KEY) ?? '[]'
        ) as [string, number[]][];
        return new Map(kept.filter(([, known]) => Array.isArray(known)));
    } catch {
        return new Map();
    }
}

/**
 * 5-SERIE-SURVOLEE-FICHE-ENTIERE-TARD-F3: how long the sheets asked ahead
 * lately took to be whole, for each account and sort of sheet. The opening of
 * a series keeps the grid on screen for one on its way, 150 ms at most
 * (C156 b); a provider that takes 600 ms to tell a series (34 out of 36,
 * 25 Dec 2026) is never in time for a click 400 ms after the pointer came:
 * the grid stayed for nothing, then the sheet opened with its head first.
 * Kept from a launch to the next: the first three series hovered after each
 * one would still wait (5-SERIE-SURVOLEE-TROIS-PREMIERES-ATTENDENT-F3).
 */
export function createSheetsAheadHabits() {
    let read: Map<string, number[]> | undefined;
    /** Read with the first sheet asked ahead, never at launch. */
    const byAccount = () => (read ??= readHabits());
    /** `series:<playlist>`, of `series:<playlist>:<id>`. */
    const account = (key: string) => key.slice(0, key.lastIndexOf(':'));
    return {
        /** The sheet `key`, asked of the provider, was whole after `ms`. */
        took(key: string, ms: number): void {
            const habits = byAccount();
            const known = habits.get(account(key)) ?? [];
            habits.set(
                account(key),
                [...known, Math.round(ms)].slice(-SHEETS_KNOWN)
            );
            try {
                localStorage.setItem(
                    SHEETS_AHEAD_HABITS_KEY,
                    JSON.stringify([...habits])
                );
            } catch {
                // Full, or denied: known until the app closes.
            }
        },
        /** Even the quickest of the last ones took longer than `ms`. */
        alwaysLongerThan(key: string, ms: number): boolean {
            const known = byAccount().get(account(key)) ?? [];
            return known.length >= SHEETS_NEEDED && Math.min(...known) > ms;
        },
    };
}
