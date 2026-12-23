import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cutLoopingLives } from './looping-live.js';
import { createXtreamMockApp } from './server.js';
import {
    type RunningTestServer,
    startLoopbackServer,
} from './testing/http-server.fixture.js';

jest.mock('@faker-js/faker', () => ({
    faker: { seed: jest.fn() },
}));

const clip = readFileSync(
    join(process.cwd(), 'apps/xtream-mock-server/src/fixtures/live.mpegts')
);
const base = '/live/live-fallback/live-fallback';

let running: RunningTestServer;

beforeEach(async () => {
    cutLoopingLives();
    running = await startLoopbackServer(
        createXtreamMockApp({ host: '127.0.0.1', port: 0 })
    );
});

afterEach(async () => {
    cutLoopingLives();
    await running.close();
});

// H26-5-1b: the player brings back a live the provider closes. A live sent
// in one piece and closed read as such a close, so the auto live format's
// e2e tests saw their playable `.ts` asked for twice.
test('a playable live .ts never ends on its own, as a provider’s does', async () => {
    const live = await fetch(`${running.origin}${base}/10000.ts`, {
        headers: { 'user-agent': 'live-format-fixture-spec' },
    });
    expect(live.status).toBe(200);
    expect(live.headers.get('content-type')).toContain('video/mp2t');
    expect(live.headers.get('cache-control')).toBe('no-store');
    expect(live.headers.get('x-fixture-user-agent')).toBe(
        'live-format-fixture-spec'
    );
    const reader = (live.body as ReadableStream<Uint8Array>).getReader();
    const received: Uint8Array[] = [];
    let length = 0;
    while (length < clip.length) {
        const { done, value } = await reader.read();
        if (done || !value) {
            throw new Error(`the live ended after ${length} bytes`);
        }
        received.push(value);
        length += value.length;
    }
    expect(Buffer.concat(received).subarray(0, clip.length).equals(clip)).toBe(
        true
    );

    // The whole clip is there, and the stream stays open: no clean end.
    const next = reader.read();
    next.catch(() => undefined);
    const after = await Promise.race([
        next.then((chunk) => (chunk.done ? 'ended' : 'more')),
        new Promise((resolve) => setTimeout(() => resolve('open'), 400)),
    ]);
    expect(after).toBe('open');

    // Until a cut breaks it off, as the network does.
    const cut = await fetch(`${running.origin}/cut-live`, { method: 'POST' });
    expect(await cut.json()).toMatchObject({ cut: 1 });
    await expect(next).rejects.toThrow();
});

test('the refusals and the playlists stay as the auto format tests need them', async () => {
    const status = async (file: string) =>
        (await fetch(`${running.origin}${base}/${file}`)).status;
    expect(await status('10001.m3u8')).toBe(403);
    expect(await status('10002.ts')).toBe(403);
    expect(await status('denied-segment.ts')).toBe(403);

    const playlist = async (file: string) => {
        const response = await fetch(`${running.origin}${base}/${file}`);
        expect(response.status).toBe(200);
        return response.text();
    };
    expect(await playlist('10000.m3u8')).toContain('\ndenied-segment.ts\n');
    expect(await playlist('10003.m3u8')).toContain('\ndelayed-segment.ts\n');
    expect(cutLoopingLives()).toBe(0);
});

// The playback journey's account (J3) plays the same local media; another
// account would be redirected to the public HLS stub, so nothing follows it.
test('journey-live serves the same local media', async () => {
    const journey = '/live/journey-live/journey-live';
    const fetchLocal = (file: string) =>
        fetch(`${running.origin}${journey}/${file}`, { redirect: 'manual' });
    expect((await fetchLocal('10001.m3u8')).status).toBe(403);
    expect((await fetchLocal('10002.ts')).status).toBe(403);
    const playlist = await fetchLocal('10003.m3u8');
    expect(playlist.status).toBe(200);
    expect(await playlist.text()).toContain('\ndelayed-segment.ts\n');

    const live = await fetchLocal('10000.ts');
    expect(live.status).toBe(200);
    expect(live.headers.get('content-type')).toContain('video/mp2t');
    await live.body?.cancel();
});
