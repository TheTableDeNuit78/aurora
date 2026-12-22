import assert from 'node:assert/strict';
import test from 'node:test';

import {
    onJourneyRendererClock,
    readJourneyRendererClock,
} from './journey-renderer-clock';

test('a request the click caused stays after it when the clocks have drifted apart', async () => {
    // The renderer's clock is 7 ms ahead; the readings take 4, 1 and 9 ms,
    // and only the shortest one is answered halfway.
    let hostMs = 1_000;
    const trips = [4, 1, 9, 4, 4, 4, 4, 4, 4];
    let reading = 0;
    const clock = await readJourneyRendererClock(
        async () => {
            const tripMs = trips[reading] ?? 0;
            reading += 1;
            const answeredMs = tripMs === 1 ? hostMs + 0.5 : hostMs;
            hostMs += tripMs;
            return answeredMs + 7;
        },
        () => hostMs
    );
    assert.equal(reading, trips.length);
    assert.deepEqual(clock, { aheadMs: 7, roundTripMs: 1 });

    // Host time: clicked at 2 000, the request 3 ms later. The renderer
    // stamped the click 2 007; the ledger alone would say 2 003, before it.
    const clickEpochMs = 2_007;
    const caused = {
        epochMs: 2_003,
        method: 'GET',
        route: '/player_api.php?action=get_account_info',
        sequence: 8,
    };
    assert.ok(caused.epochMs < clickEpochMs);
    const [placed] = onJourneyRendererClock([caused], clock);
    assert.deepEqual(placed, { ...caused, epochMs: 2_010 });
});

test('a clock that cannot be read fails the iteration', async () => {
    await assert.rejects(
        readJourneyRendererClock(async () => Number.NaN),
        /journey-renderer-clock-unreadable/
    );
});
