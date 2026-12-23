import { createLatestRequestGuard } from './latest-request-guard';

describe('createLatestRequestGuard', () => {
    it('owns its only request, retires it when a newer one starts, even when responses settle out of order', () => {
        const guard = createLatestRequestGuard();

        const first = guard.start();
        expect(guard.isLatest(first)).toBe(true);
        const second = guard.start();

        // The stale response settling last must not reclaim ownership
        expect(guard.isLatest(second)).toBe(true);
        expect(guard.isLatest(first)).toBe(false);
    });

    it('never reports an unclaimed token as latest', () => {
        const guard = createLatestRequestGuard();

        expect(guard.isLatest(0)).toBe(false);

        guard.start();
        expect(guard.isLatest(99)).toBe(false);
    });

    it('isolates guards from each other', () => {
        const one = createLatestRequestGuard();
        const other = createLatestRequestGuard();

        const token = one.start();
        other.start();
        other.start();

        expect(one.isLatest(token)).toBe(true);
    });
});
