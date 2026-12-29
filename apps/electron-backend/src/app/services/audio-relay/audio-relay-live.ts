import type { IncomingMessage, ServerResponse } from 'node:http';
import {
    type AudioRelaySource,
    buildAudioRelayLiveArgs,
} from './audio-relay-args';
import type { RelayRunner } from './audio-relay-ts-serve';
import type { RelayProcess } from './audio-relay.server';

/**
 * No length, no byte ranges: a channel has neither. The page reads it by
 * `fetch` (mpegts.js), from another origin: without the last header it would
 * hear neither the stream nor a failure's status.
 */
const LIVE_HEADERS = {
    'Content-Type': 'video/mp2t',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
};

/** The channel being read, and its one ffmpeg at a time. */
export interface RelayLiveSession {
    readonly source: AudioRelaySource;
    process: RelayProcess | null;
    /** {@link processOver} of its last ffmpeg, even let go of (`process`). */
    over: Promise<void>;
}

/**
 * DEFAUT-REPLAY-SON-AC3-F7: once `child` is over, and its connection at the
 * provider with it. Killed, it holds the account's place a moment more.
 */
export function processOver(child: RelayProcess): Promise<void> {
    return new Promise((resolve) => {
        child.once('close', () => resolve());
        child.once('error', () => resolve());
    });
}

/**
 * DEFAUT-CHAINE-SON-AC3-F7: `…/audio-relay/<token>` of a channel whose sound
 * Chromium refuses, from now on, as the MPEG-TS mpegts.js reads. One ffmpeg
 * at a time: a request (the channel started again after a cut) stops the
 * older first, whose connection is the account's place. ffmpeg never connects
 * again by itself: the page asks for the place, then asks here.
 */
export function serveRelayLive(
    runner: RelayRunner,
    session: RelayLiveSession,
    request: IncomingMessage,
    response: ServerResponse
): void {
    if (request.method === 'HEAD') {
        response.writeHead(200, LIVE_HEADERS).end();
        return;
    }
    const binary = runner.binary();
    if (!binary) {
        response.writeHead(503, LIVE_HEADERS).end();
        return;
    }
    session.process?.kill();
    const child = runner.spawnProcess(
        binary,
        buildAudioRelayLiveArgs(session.source)
    );
    session.process = child;
    session.over = processOver(child);
    // Read, or a full pipe would stop ffmpeg; never told: it names the
    // channel's address, and the account's password is in it.
    child.stderr?.resume();

    // No status before ffmpeg's first byte: a 200 that ends empty would say
    // that the channel sends nothing, not that it could not be opened.
    const finish = () => {
        if (response.destroyed || response.writableEnded) return;
        if (!response.headersSent) response.writeHead(502, LIVE_HEADERS);
        response.end();
    };
    child.once('error', (error) => {
        runner.warn?.(`Audio relay could not start ffmpeg: ${error.message}`);
        finish();
    });
    child.once('close', (code) => {
        if (session.process === child) session.process = null;
        if (code && !response.destroyed) {
            runner.warn?.(`Audio relay ffmpeg stopped on a channel (${code})`);
        }
        finish();
    });
    response.once('close', () => {
        // The page let go: another channel, or the player closed.
        if (session.process === child) session.process = null;
        child.kill();
    });
    child.stdout?.once('data', (first: Buffer) => {
        if (response.destroyed) return;
        response.writeHead(200, LIVE_HEADERS);
        response.write(first);
        child.stdout?.pipe(response);
    });
}
