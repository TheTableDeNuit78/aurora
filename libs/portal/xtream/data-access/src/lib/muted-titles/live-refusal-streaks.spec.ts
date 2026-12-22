import {
    LIVE_REFUSAL_MIN_GAP_MS,
    LiveRefusalStreaks,
} from './live-refusal-streaks';
import { LIVE_SWEEP_FRESH_MS } from './live-muted-sweep';

describe('LiveRefusalStreaks (C255 b)', () => {
    let clock: number;
    const now = () => clock;
    const own = async () => true;
    const others = async () => false;

    beforeEach(() => (clock = 1_000_000));

    it('the first own refusal gives no verdict; the second, at least the gap later, gives ⚠', async () => {
        const streaks = new LiveRefusalStreaks();
        expect(await streaks.confirm('acc', 5, false, own, { now })).toBe(
            false
        );
        expect([...streaks.due('acc', { now })]).toEqual([]);
        clock += LIVE_REFUSAL_MIN_GAP_MS;
        expect([...streaks.due('acc', { now })]).toEqual([5]);
        expect(await streaks.confirm('acc', 5, false, own, { now })).toBe(true);
        // Counted: the next refusal starts again from one.
        expect([...streaks.due('acc', { now })]).toEqual([]);
    });

    it('a refusal right after the first counts no more than the first', async () => {
        const streaks = new LiveRefusalStreaks();
        await streaks.confirm('acc', 5, false, own, { now });
        clock += LIVE_REFUSAL_MIN_GAP_MS - 1;
        expect(await streaks.confirm('acc', 5, false, own, { now })).toBe(
            false
        );
        // The first one's time is kept: due at the gap after it.
        clock += 1;
        expect(await streaks.confirm('acc', 5, false, own, { now })).toBe(true);
    });

    it('a clear answer between two refusals starts the count again', async () => {
        const streaks = new LiveRefusalStreaks();
        await streaks.confirm('acc', 5, false, own, { now });
        streaks.clear('acc', 5);
        clock += LIVE_REFUSAL_MIN_GAP_MS;
        expect(await streaks.confirm('acc', 5, false, own, { now })).toBe(
            false
        );
    });

    it('a first refusal older than half an hour counts no more', async () => {
        const streaks = new LiveRefusalStreaks();
        await streaks.confirm('acc', 5, false, own, { now });
        clock += LIVE_SWEEP_FRESH_MS + 1;
        expect([...streaks.due('acc', { now })]).toEqual([]);
        expect(await streaks.confirm('acc', 5, false, own, { now })).toBe(
            false
        );
    });

    it('a channel already muted stays muted on an own refusal', async () => {
        const streaks = new LiveRefusalStreaks();
        expect(await streaks.confirm('acc', 5, true, own, { now })).toBe(true);
    });

    it('a refusal somebody else causes, or an unreadable count, is never counted', async () => {
        const streaks = new LiveRefusalStreaks();
        expect(await streaks.confirm('acc', 5, false, others, { now })).toBe(
            false
        );
        expect(
            await streaks.confirm(
                'acc',
                5,
                true,
                () => Promise.reject(new Error('down')),
                { now }
            )
        ).toBe(false);
        clock += LIVE_REFUSAL_MIN_GAP_MS;
        expect([...streaks.due('acc', { now })]).toEqual([]);
        expect(await streaks.confirm('acc', 5, false, own, { now })).toBe(
            false
        );
    });

    it('keeps each account and each channel apart', async () => {
        const streaks = new LiveRefusalStreaks();
        await streaks.confirm('acc', 5, false, own, { now });
        clock += LIVE_REFUSAL_MIN_GAP_MS;
        expect(await streaks.confirm('other', 5, false, own, { now })).toBe(
            false
        );
        expect(await streaks.confirm('acc', 6, false, own, { now })).toBe(
            false
        );
        expect(await streaks.confirm('acc', 5, false, own, { now })).toBe(true);
    });
});
