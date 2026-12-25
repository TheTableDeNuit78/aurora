import type { Express, Request, Response } from 'express';
import { LIVE_STREAM_ID_BASE } from './generators/live.generator.js';
import { getScenario } from './scenarios.js';
import { SILENT_VERSION_CHANNELS, type SilentStep } from './silent-channels.js';

/** As CANAL+'s own list on Hugo's account (read on 25 Dec 2026 at 19:07). */
const SEGMENT_SECONDS = 10;
const SEGMENTS_LISTED = 6;
/** The requests kept: enough for a test, never a long run's. */
const MAX_ASKED = 1_000;

/** One request of a silent channel, as `GET /silent-live/asked` gives it. */
export interface SilentAsk {
    readonly at: number;
    readonly id: number;
    readonly what: 'playlist' | 'segment' | 'stream';
    /** How long it was held: 0 answered at once, null still open. */
    heldMs: number | null;
}

const asked: SilentAsk[] = [];

/** What the channel `streamId` never sends; null when it plays. */
function silentStepOf(streamId: string): SilentStep | null {
    return /^\d+$/u.test(streamId)
        ? (SILENT_VERSION_CHANNELS[Number(streamId) - LIVE_STREAM_ID_BASE]
              ?.silent ?? null)
        : null;
}

function note(id: string, what: SilentAsk['what'], held: boolean): SilentAsk {
    const ask: SilentAsk = {
        at: Date.now(),
        id: Number(id),
        what,
        heldMs: held ? null : 0,
    };
    asked.push(ask);
    if (asked.length > MAX_ASKED) asked.shift();
    return ask;
}

/** Leaves the request without its data until the player gives up. */
function hold(
    response: Response,
    id: string,
    what: SilentAsk['what'],
    headers: boolean
): void {
    const ask = note(id, what, true);
    response.once('close', () => (ask.heldMs = Date.now() - ask.at));
    if (headers) response.status(200).type('video/mp2t').flushHeaders();
}

/** A live playlist: one segment more every ten seconds, the oldest gone. */
export function silentPlaylist(now: number): string {
    const first = Math.floor(now / 1000 / SEGMENT_SECONDS) - SEGMENTS_LISTED;
    const lines = [
        '#EXTM3U',
        '#EXT-X-VERSION:3',
        `#EXT-X-TARGETDURATION:${SEGMENT_SECONDS}`,
        `#EXT-X-MEDIA-SEQUENCE:${first}`,
    ];
    for (let index = 0; index < SEGMENTS_LISTED; index++) {
        lines.push(`#EXTINF:${SEGMENT_SECONDS}.0,`, `${first + index}.ts`);
    }
    return `${lines.join('\n')}\n`;
}

/**
 * DEFAUT-CHAINE-MUETTE-SANS-RELEVE: with `liveTwinFixture:
 * 'silent-versions'`, some channels leave the player waiting, their
 * connection open (`SilentStep`), where a `muted` one closes at once. Their
 * playlist is redirected and read again over there, as the provider's: the
 * channel's own address is asked once. The others' `.ts` loops a real clip,
 * their `.m3u8` is refused. True when it answered.
 */
export function answerSilentLive(
    request: Request,
    response: Response
): boolean {
    const scenario = getScenario(
        String(request.params['username'] ?? ''),
        String(request.params['password'] ?? '')
    );
    if (scenario.liveTwinFixture !== 'silent-versions') return false;
    const id = String(request.params['streamId'] ?? '');
    const step = silentStepOf(id);
    if (!request.path.endsWith('.m3u8')) {
        if (!step) return false;
        hold(response, id, 'stream', true);
    } else if (!step || step === 'stream') {
        response.status(404).end();
    } else if (step === 'playlist') {
        hold(response, id, 'playlist', false);
    } else {
        response.redirect(`/silent-live/${id}/index.m3u8`);
    }
    return true;
}

/** Where the redirected playlists live, and what was asked there. */
export function installSilentLive(app: Express): void {
    app.get('/silent-live/asked', (_request, response) => {
        response.json({ asked });
    });
    app.get('/silent-live/:streamId/index.m3u8', (request, response) => {
        note(request.params['streamId'], 'playlist', false);
        response
            .type('application/vnd.apple.mpegurl')
            .set('Cache-Control', 'no-store')
            .send(silentPlaylist(Date.now()));
    });
    app.get('/silent-live/:streamId/:segment.ts', (request, response) => {
        const id = request.params['streamId'];
        hold(response, id, 'segment', silentStepOf(id) === 'segment-bytes');
    });
}

/** `/reset` forgets what was asked. */
export function resetSilentLive(): void {
    asked.length = 0;
}
