import { and, desc, eq, inArray } from 'drizzle-orm';
import type { Readable } from 'node:stream';
import * as schema from '../../database/schema';
import { requestWithValidatedRedirects } from '../../util/validated-axios';
import { resolveStoredDownloadHeaders } from './download-request-headers';
import type { DownloadsDatabase } from './download-task';

/** At most 40 MB per test: enough for a steady rate on a fast line. */
export const SPEED_TEST_MAX_BYTES = 40 * 1024 * 1024;
/** A test never lasts longer than this, whatever the line. */
export const SPEED_TEST_MAX_MS = 12_000;
/** One rate sample per window, for the result's small curve. */
export const SPEED_TEST_SAMPLE_MS = 500;

export interface SpeedTestMeasure {
    /** Bytes received before the cap, the deadline or the end. */
    bytes: number;
    seconds: number;
    /** Bytes per second, one per {@link SPEED_TEST_SAMPLE_MS} window. */
    samples: number[];
    /** The `Server` header, or the host when the provider hides it. */
    server: string;
}

/**
 * Reads up to {@link SPEED_TEST_MAX_BYTES} of `url` for at most
 * {@link SPEED_TEST_MAX_MS}, through the same validated request as a download
 * (redirect checks, identity encoding so the count is the wire's). A break
 * after some bytes still returns what was measured; only a test that received
 * nothing fails.
 */
export interface SpeedTestLimits {
    maxBytes?: number;
    maxMs?: number;
    sampleMs?: number;
    now?: () => number;
}

export async function measureDownloadSpeed(
    url: string,
    headers: Record<string, string> = {},
    {
        maxBytes = SPEED_TEST_MAX_BYTES,
        maxMs = SPEED_TEST_MAX_MS,
        sampleMs = SPEED_TEST_SAMPLE_MS,
        now = Date.now,
    }: SpeedTestLimits = {}
): Promise<SpeedTestMeasure> {
    const controller = new AbortController();
    const deadline = setTimeout(() => controller.abort(), maxMs);
    const started = now();
    const samples: number[] = [];
    let bytes = 0;
    let windowStart = started;
    let windowBytes = 0;
    let server = new URL(url).host;
    let body: Readable | undefined;
    try {
        const response = await requestWithValidatedRedirects<Readable>(
            url,
            {
                headers: {
                    ...headers,
                    'Accept-Encoding': 'identity',
                    Range: `bytes=0-${maxBytes - 1}`,
                },
                method: 'GET',
                responseType: 'stream',
                signal: controller.signal,
                validateStatus: (status) => status === 200 || status === 206,
            },
            { allowPrivateNetworks: true }
        );
        body = response.data;
        const named = response.headers?.['server'];
        if (typeof named === 'string' && named.trim()) server = named.trim();
        for await (const chunk of body) {
            const size = (chunk as Buffer).length;
            bytes += size;
            windowBytes += size;
            const at = now();
            if (at - windowStart >= sampleMs) {
                samples.push(
                    Math.round((windowBytes * 1000) / (at - windowStart))
                );
                windowStart = at;
                windowBytes = 0;
            }
            if (bytes >= maxBytes) break;
        }
    } catch (error) {
        if (bytes === 0) throw error;
    } finally {
        clearTimeout(deadline);
        controller.abort();
        body?.destroy();
    }
    return {
        bytes,
        seconds: Math.max(now() - started, 1) / 1000,
        samples,
        server,
    };
}

/**
 * The address the test reads: the latest finished film or episode of the
 * scope, with its stored headers. Chosen here, never sent by the page, so the
 * test opens no door to an address the renderer picks. A TV archive is left
 * out: it may arrive at the programme's pace, not the line's.
 */
export async function latestTestableDownload(
    db: DownloadsDatabase,
    playlistId?: string
): Promise<{ url: string; headers: Record<string, string> } | null> {
    const finished = and(
        eq(schema.downloads.status, 'completed'),
        inArray(schema.downloads.contentType, ['vod', 'episode'])
    );
    const rows = await db
        .select({
            url: schema.downloads.url,
            playlistId: schema.downloads.playlistId,
            requestHeaders: schema.downloads.requestHeaders,
        })
        .from(schema.downloads)
        .where(
            playlistId
                ? and(finished, eq(schema.downloads.playlistId, playlistId))
                : finished
        )
        .orderBy(desc(schema.downloads.updatedAt), desc(schema.downloads.id))
        .limit(1);
    const row = rows[0];
    if (!row) return null;
    const headers = await resolveStoredDownloadHeaders(db, row);
    return { url: row.url, headers: headers ?? {} };
}

export type SpeedTestOutcome =
    | ({ ok: true } & SpeedTestMeasure)
    | { ok: false; reason: 'nothing-to-test' | 'failed' };

let running: Promise<SpeedTestOutcome> | null = null;

/**
 * The `DOWNLOADS_SPEED_TEST` request: one test at a time — a second click
 * while one runs gets the same result instead of a second connection.
 */
export function speedTestRequest(
    getDb: () => Promise<DownloadsDatabase>,
    playlistId?: string,
    measure: typeof measureDownloadSpeed = measureDownloadSpeed
): Promise<SpeedTestOutcome> {
    running ??= (async (): Promise<SpeedTestOutcome> => {
        try {
            const target = await latestTestableDownload(
                await getDb(),
                playlistId
            );
            if (!target) return { ok: false, reason: 'nothing-to-test' };
            const measured = await measure(target.url, target.headers);
            return { ok: true, ...measured };
        } catch (error) {
            console.warn('[Downloads] Speed test failed:', error);
            return { ok: false, reason: 'failed' };
        } finally {
            running = null;
        }
    })();
    return running;
}
