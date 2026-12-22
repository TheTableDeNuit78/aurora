/**
 * Waits until jsdom's history has settled: every `history.back()` already
 * asked for has landed, with its `popstate`, and whatever those set off.
 *
 * jsdom lands a traversal on two nested 0 ms timers (SessionHistory.js:19-26,
 * 50-75), then fires `popstate`, whose listeners may start another one.
 * Timers of the same delay run in the order they were set, so a traversal
 * asked for before us lands by our second 0 ms turn whatever the load; we
 * start over after each `popstate`, until two turns in a row see none.
 *
 * 3R-MINI-LECTEUR-SPEC-SOUS-CHARGE-F4 (9 Dec 2026): a 20 ms wall-clock wait
 * handed back before the `popstate` whenever the machine stalled longer — 17
 * false kills under Stryker while another window ran its tests. Ten 0 ms
 * turns would hold too, but a 0 ms timer takes ~15 ms on Windows: this costs
 * what the 20 ms did (~31 ms) when nothing is on its way.
 */
export async function historySettled(): Promise<void> {
    let seen = 0;
    const count = () => {
        seen += 1;
    };
    window.addEventListener('popstate', count);
    try {
        for (;;) {
            const before = seen;
            await nextTurn();
            await nextTurn();
            if (seen === before) {
                return;
            }
        }
    } finally {
        window.removeEventListener('popstate', count);
    }
}

function nextTurn(): Promise<void> {
    return new Promise((resolve) => window.setTimeout(resolve, 0));
}
