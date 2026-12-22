import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
    armXtreamBackgroundHold,
    runXtreamBackgroundProbeUnderHold,
    XTREAM_BACKGROUND_HOLD_ID,
    XTREAM_BACKGROUND_HOLD_TIMEOUT_MS,
    type XtreamBackgroundHoldClock,
} from './xtream-background-hold';
import type { XtreamControlHoldRequest } from './xtream-control-client';

/**
 * R5-e2e-banc-fond (30 Nov 2026): the background scenario holds the update's
 * series list on the mock while Aurora's actions run. A fake control and a
 * fake clock: no real wait.
 */
describe('Xtream background hold', () => {
    it('arms the series list of the update, then waits until the mock holds it', async () => {
        const control = new FakeControl({ heldAfterPolls: 3 });
        const clock = new FakeClock();

        const hold = await armXtreamBackgroundHold(control, clock);
        await hold.waitUntilHeld();

        assert.deepEqual(control.holds, [
            {
                action: 'get_series',
                id: XTREAM_BACKGROUND_HOLD_ID,
                occurrence: 1,
            },
        ]);
        assert.equal(control.polls, 3);
        assert.deepEqual(clock.sleeps, [10, 10]);
    });

    it('refuses to wait past its timeout when the list never comes', async () => {
        const control = new FakeControl({ heldAfterPolls: null });
        const clock = new FakeClock();
        const hold = await armXtreamBackgroundHold(control, clock);

        await assert.rejects(hold.waitUntilHeld(), {
            message: 'xtream-background-hold-not-reached',
        });
        assert.ok(clock.nowMs() >= XTREAM_BACKGROUND_HOLD_TIMEOUT_MS);
        assert.deepEqual(control.releases, []);
    });

    it('releases once; the quiet release after it does nothing and never throws', async () => {
        const control = new FakeControl({ heldAfterPolls: 1 });
        const hold = await armXtreamBackgroundHold(control, new FakeClock());

        await hold.release();
        await assert.rejects(hold.release(), {
            message: 'xtream-background-hold-released-twice',
        });
        await hold.releaseQuietly();
        assert.deepEqual(control.releases, [XTREAM_BACKGROUND_HOLD_ID]);

        const failing = new FakeControl({
            heldAfterPolls: 1,
            releaseFails: true,
        });
        const quiet = await armXtreamBackgroundHold(failing, new FakeClock());
        await quiet.releaseQuietly();
        assert.deepEqual(failing.releases, [XTREAM_BACKGROUND_HOLD_ID]);
    });

    it('runs the actions inside the hold, then lets the list go on', async () => {
        const events: string[] = [];
        const hold = {
            release: async () => void events.push('release'),
            releaseQuietly: async () => void events.push('release-quietly'),
            waitUntilHeld: async () => void events.push('held'),
        };
        const prepared = {
            runBackgroundProbe: async <Result>(
                probe: (input: { page: never }) => Promise<Result>
            ) => {
                events.push('probe-start');
                await probe({ page: 'page' as never });
                events.push('probe-end');
                return {} as never;
            },
        };

        await runXtreamBackgroundProbeUnderHold(
            prepared as never,
            hold,
            async (page) => {
                events.push(`actions:${String(page)}`);
            }
        );

        assert.deepEqual(events, [
            'probe-start',
            'held',
            'actions:page',
            'probe-end',
            'release',
        ]);
    });

    it('lets the list go on quietly and tells the failure itself when an action fails', async () => {
        const events: string[] = [];
        const hold = {
            release: async () => void events.push('release'),
            releaseQuietly: async () => void events.push('release-quietly'),
            waitUntilHeld: async () => void events.push('held'),
        };
        const prepared = {
            runBackgroundProbe: async <Result>(
                probe: (input: { page: never }) => Promise<Result>
            ) => probe({ page: 'page' as never }) as never,
        };

        await assert.rejects(
            runXtreamBackgroundProbeUnderHold(prepared as never, hold, () =>
                Promise.reject(new Error('xtream-ui-action-timeout:movies'))
            ),
            { message: 'xtream-ui-action-timeout:movies' }
        );
        assert.deepEqual(events, ['held', 'release-quietly']);
    });
});

class FakeControl {
    readonly holds: XtreamControlHoldRequest[] = [];
    readonly releases: string[] = [];
    polls = 0;

    constructor(
        private readonly options: {
            readonly heldAfterPolls: number | null;
            readonly releaseFails?: boolean;
        }
    ) {}

    async holdRequest(hold: XtreamControlHoldRequest): Promise<void> {
        this.holds.push(hold);
    }

    async releaseHeldRequest(id: string): Promise<void> {
        this.releases.push(id);
        if (this.options.releaseFails) {
            throw new Error('Xtream control release failed with HTTP 404');
        }
    }

    async state(): Promise<never> {
        this.polls += 1;
        const held =
            this.options.heldAfterPolls !== null &&
            this.polls >= this.options.heldAfterPolls;
        return { heldIds: held ? [XTREAM_BACKGROUND_HOLD_ID] : [] } as never;
    }
}

class FakeClock implements XtreamBackgroundHoldClock {
    readonly sleeps: number[] = [];
    private now = 0;

    nowMs(): number {
        return this.now;
    }

    async sleep(ms: number): Promise<void> {
        this.sleeps.push(ms);
        this.now += ms;
    }
}
