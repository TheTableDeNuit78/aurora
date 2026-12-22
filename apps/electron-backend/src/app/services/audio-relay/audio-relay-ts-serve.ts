import type { IncomingMessage, ServerResponse } from 'node:http';
import {
    type AudioRelaySource,
    buildAudioRelayTsArgs,
} from './audio-relay-args';
import {
    type RelayTsPlan,
    relayTsHeaders,
    relayTsPadding,
    relayTsSecond,
    relayTsSlice,
} from './audio-relay-ts';
import type { RelayProcess, SpawnRelayProcess } from './audio-relay.server';

/** What runs ffmpeg for the relay: the TS here, the HLS list too. */
export interface RelayRunner {
    /** The ffmpeg to run, or null when this build has none. */
    readonly binary: () => string | null;
    readonly spawnProcess: SpawnRelayProcess;
    readonly warn?: (message: string) => void;
}

/** The film a DLNA TV reads, and its one ffmpeg at a time. */
export interface RelayTsSession {
    readonly source: AudioRelaySource;
    process: RelayProcess | null;
}

/**
 * `…/<token>/film.ts`, for a DLNA TV (`audio-relay-ts.ts`): the bytes it
 * asks for, from the second they stand for, never past the announced
 * length. A newer request stops the older ffmpeg, as for the player: the
 * TV reads the start, the middle and the end before it plays (1 Dec. 2026
 * at 16:18, `sonde-1617-coupe.txt`), and closes each one itself.
 */
export function serveRelayTs(
    runner: RelayRunner,
    session: RelayTsSession,
    plan: RelayTsPlan,
    request: IncomingMessage,
    response: ServerResponse
): void {
    const slice = relayTsSlice(request.headers.range, plan.sizeBytes);
    if (!slice) {
        response
            .writeHead(416, { 'Content-Range': `bytes */${plan.sizeBytes}` })
            .end();
        return;
    }
    const status = slice.partial ? 206 : 200;
    const headers = relayTsHeaders(slice, plan);
    if (request.method === 'HEAD') {
        response.writeHead(status, headers).end();
        return;
    }
    const binary = runner.binary();
    if (!binary) {
        response.writeHead(503).end();
        return;
    }

    session.process?.kill();
    const child = runner.spawnProcess(
        binary,
        buildAudioRelayTsArgs(session.source, relayTsSecond(slice.first, plan))
    );
    session.process = child;
    let stderr = '';
    child.stderr?.on('data', (chunk: Buffer) => {
        stderr = (stderr + chunk.toString()).slice(-2000);
    });
    let left = slice.last - slice.first + 1;
    // The film's end came before the announced length (never short):
    // empty packets up to it, then the TV stops on the film's last second.
    const pad = () => {
        const filler = relayTsPadding();
        while (left > 0 && !response.destroyed) {
            const part = filler.subarray(0, Math.min(left, filler.length));
            left -= part.length;
            if (!response.write(part)) {
                response.once('drain', pad);
                return;
            }
        }
        if (!response.destroyed) response.end();
    };
    const finish = (ended: boolean) => {
        if (response.destroyed || response.writableEnded) return;
        // Everything asked was sent: stopping ffmpeg is no failure.
        if (left <= 0) response.end();
        else if (!response.headersSent) response.writeHead(502).end();
        else if (ended) pad();
        // A failure in the middle: shorter than announced, so cut.
        else response.destroy();
    };
    child.once('error', (error) => {
        runner.warn?.(`Audio relay could not start ffmpeg: ${error.message}`);
        finish(false);
    });
    child.once('close', (code) => {
        if (session.process === child) session.process = null;
        if (code && left > 0 && !response.destroyed) {
            runner.warn?.(
                `Audio relay ffmpeg stopped (${code}): ${stderr.trim()}`
            );
        }
        finish(code === 0);
    });
    response.once('close', () => {
        if (session.process === child) session.process = null;
        child.kill();
    });
    const out = child.stdout;
    out?.on('data', (chunk: Buffer) => {
        if (response.destroyed || left <= 0) return;
        if (!response.headersSent) response.writeHead(status, headers);
        const part = chunk.length > left ? chunk.subarray(0, left) : chunk;
        left -= part.length;
        const flowing = response.write(part);
        if (left <= 0) {
            // The announced length is reached: nothing more was asked.
            response.end();
            child.kill();
        } else if (!flowing) {
            out.pause();
            response.once('drain', () => out.resume());
        }
    });
}
