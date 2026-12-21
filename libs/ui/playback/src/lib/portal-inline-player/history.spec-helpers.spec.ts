import { historySettled } from './history.spec-helpers';

/** The event loop held up, as when another window runs its tests. */
function stall(ms: number): void {
    const end = Date.now() + ms;
    while (Date.now() < end) {
        // busy: no timer can run
    }
}

describe('historySettled (3R-MINI-LECTEUR-SPEC-SOUS-CHARGE-F4)', () => {
    let seen: number;
    const count = () => {
        seen += 1;
    };

    beforeEach(() => {
        seen = 0;
        window.addEventListener('popstate', count);
    });

    afterEach(async () => {
        window.removeEventListener('popstate', count);
        await historySettled();
    });

    it('waits for a back that lands after the machine stalled longer than 20 ms', async () => {
        history.pushState({ helper: 1 }, '');
        history.back();
        // The stall comes while the wait is on, as under another window's
        // tests: every timer set before it has expired at once on waking.
        const settled = historySettled();
        stall(60);
        await settled;
        expect(seen).toBe(1);
    });

    it('waits for a back that a popstate starts, under the same stall', async () => {
        history.pushState({ helper: 1 }, '');
        history.pushState({ helper: 2 }, '');
        const again = () => {
            window.removeEventListener('popstate', again);
            stall(60);
            history.back();
        };
        window.addEventListener('popstate', again);
        history.back();
        stall(60);
        await historySettled();
        expect(seen).toBe(2);
    });

    it('stops listening once settled', async () => {
        const add = jest.spyOn(window, 'addEventListener');
        const remove = jest.spyOn(window, 'removeEventListener');
        await historySettled();
        const added = add.mock.calls.filter(([type]) => type === 'popstate');
        const removed = remove.mock.calls.filter(
            ([type]) => type === 'popstate'
        );
        expect(added).toHaveLength(1);
        expect(removed).toHaveLength(1);
        expect(removed[0][1]).toBe(added[0][1]);
        add.mockRestore();
        remove.mockRestore();
    });
});
