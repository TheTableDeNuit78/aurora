import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Express, Request, Response } from 'express';

/**
 * A film made on this machine, in place of the public HLS film the mock
 * redirects its films and episodes to (`HLS_STUB`), for the Electron E2E
 * runs (`XTREAM_MOCK_LOCAL_VOD=1`, set by their Playwright config).
 *
 * Their page plays a silent local clip (`playable-stream-fixture.ts`), so the
 * PC's player hands the title to the sound relay, whose ffmpeg opens the
 * provider address itself, outside the page's routes: redirected to the
 * public stream, every such test read a real film over the Internet — red
 * when the network is slow or down, and never the media the test believes it
 * plays (3O-E2E-RELAIS-FLUX-INTERNET-F1). This one has the public film's
 * shape, so the relay takes the same path: an HLS VOD of MPEG-TS segments of
 * ten seconds, H.264 + AAC, as long as it (64 segments, 634.584 s, read on
 * 15 Dec 2026) — a test pattern and a sine, made once by ffmpeg-static.
 */
export const LOCAL_VOD_ROUTE = '/local-vod';
export const LOCAL_VOD_PLAYLIST = 'index.m3u8';
export const LOCAL_VOD_SECONDS = 634.584;
const LOCAL_VOD_FILE = /^(index\.m3u8|segment\d{3}\.ts)$/;
/** Raised whenever the arguments change: an older film is never reused. */
const LOCAL_VOD_VERSION = 2;

/** Makes the film's playlist and segments in a directory that exists. */
export type LocalVodMaker = (directory: string) => Promise<void>;

/** Where the film is kept between runs: one per version, for every mock. */
export function localVodDirectory(root: string = tmpdir()): string {
    return join(root, `xtream-mock-local-vod-v${LOCAL_VOD_VERSION}`);
}

export function buildLocalVodArgs(directory: string): string[] {
    return [
        '-hide_banner',
        '-loglevel',
        'error',
        '-y',
        '-f',
        'lavfi',
        '-i',
        'testsrc2=size=160x90:rate=10',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:sample_rate=48000',
        '-t',
        String(LOCAL_VOD_SECONDS),
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-pix_fmt',
        'yuv420p',
        // A key frame every second: segments cut on the ten-second grid.
        '-g',
        '10',
        '-c:a',
        'aac',
        '-b:a',
        '32k',
        // The film starts at 0, not at the MPEG-TS muxer's 1.4 s: relayed from
        // a hair past 0 (`-ss 0.002721`, the clip's own few milliseconds),
        // ffmpeg's copy began at 2.151 s, and "a moment watched" read 2.15 s
        // in dashboard-continue-watching (0.018 s measured with these two
        // flags; the public film gave 0.348 s).
        '-muxdelay',
        '0',
        '-muxpreload',
        '0',
        '-f',
        'hls',
        '-hls_time',
        '10',
        '-hls_playlist_type',
        'vod',
        '-hls_segment_filename',
        join(directory, 'segment%03d.ts'),
        join(directory, LOCAL_VOD_PLAYLIST),
    ];
}

export function ffmpegLocalVodMaker(
    load: () => unknown = () => require('ffmpeg-static')
): LocalVodMaker {
    return (directory) =>
        new Promise((resolve, reject) => {
            const ffmpeg = load();
            if (typeof ffmpeg !== 'string' || !ffmpeg) {
                reject(new Error('ffmpeg-static has no binary here'));
                return;
            }
            execFile(
                ffmpeg,
                buildLocalVodArgs(directory),
                { windowsHide: true, timeout: 120_000 },
                (error) => (error ? reject(error) : resolve())
            );
        });
}

/**
 * The film's directory, made on the first call and kept: later calls share
 * the same promise, and a failed making is tried again on the next call. It
 * is made beside its place and renamed there whole, so a mock never serves a
 * half-written playlist, and two mocks (two windows) making it at once only
 * keep the first one.
 */
export function createLocalVod(
    options: { directory?: string; make?: LocalVodMaker } = {}
): () => Promise<string> {
    const directory = options.directory ?? localVodDirectory();
    const make = options.make ?? ffmpegLocalVodMaker();
    let ready: Promise<string> | null = null;
    return () =>
        (ready ??= prepareLocalVod(directory, make).catch((error: unknown) => {
            ready = null;
            throw error;
        }));
}

async function prepareLocalVod(
    directory: string,
    make: LocalVodMaker
): Promise<string> {
    const playlist = join(directory, LOCAL_VOD_PLAYLIST);
    if (existsSync(playlist)) return directory;
    const part = `${directory}.part-${process.pid}-${Date.now()}`;
    mkdirSync(part, { recursive: true });
    try {
        await make(part);
        if (!existsSync(join(part, LOCAL_VOD_PLAYLIST))) {
            throw new Error('the local film was made without its playlist');
        }
        try {
            renameSync(part, directory);
        } catch (error) {
            // Another mock renamed its own first: that one is served.
            if (!existsSync(playlist)) throw error;
        }
    } finally {
        rmSync(part, { recursive: true, force: true });
    }
    return directory;
}

/** Where a film or an episode is redirected: this mock's own film. */
export function localVodUrl(request: Request): string {
    return `${request.protocol}://${request.get('host')}${LOCAL_VOD_ROUTE}/${LOCAL_VOD_PLAYLIST}`;
}

/** `true`: the film made by ffmpeg-static; a function: where one is (specs). */
export type LocalVodOption = boolean | (() => Promise<string>) | undefined;

/**
 * Where the mock sends a film or an episode it has no fixture for: the
 * public stub, or — `option` set — its own film, whose routes it installs
 * and whose making starts now, so a run's first relay does not wait for it.
 */
export function installLocalVod(
    app: Express,
    option: LocalVodOption,
    publicStub: string
): (request: Request) => string {
    if (!option) return () => publicStub;
    const localVod = option === true ? createLocalVod() : option;
    installLocalVodRoutes(app, localVod);
    localVod().catch((error: unknown) =>
        console.error('[xtream-mock] the local film could not be made:', error)
    );
    return localVodUrl;
}

export function installLocalVodRoutes(
    app: Express,
    localVod: () => Promise<string>
): void {
    app.get(
        `${LOCAL_VOD_ROUTE}/:file`,
        async (request: Request, response: Response) => {
            const file = String(request.params['file'] ?? '');
            if (!LOCAL_VOD_FILE.test(file)) {
                response.status(404).json({ error: 'not-a-local-vod-file' });
                return;
            }
            let directory: string;
            try {
                directory = await localVod();
            } catch (error) {
                response.status(503).json({
                    error: 'local-vod-unavailable',
                    message:
                        error instanceof Error ? error.message : String(error),
                });
                return;
            }
            response
                .type(
                    file.endsWith('.m3u8')
                        ? 'application/vnd.apple.mpegurl'
                        : 'video/mp2t'
                )
                .sendFile(join(directory, file));
        }
    );
}
