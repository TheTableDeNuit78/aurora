import type { Readable } from 'node:stream';
import { createPlaylistAgentFactory } from '../util/secure-https';
import {
    createInvalidTlsCertificateError,
    getHostnameFromErrorUrl,
    isInvalidTlsCertificateError,
} from '../util/security-errors';
import { requestWithValidatedRedirects } from '../util/validated-axios';

export interface PlaylistUrlProbeOptions {
    userAgent?: string;
    trustedInsecureTlsHosts?: readonly string[];
    /** The whole probe, response and first bytes. Tests inject a short one. */
    timeoutMs?: number;
}

export interface PlaylistUrlProbeResult {
    /** From the request to the response headers. */
    ms: number;
    status: number;
    isM3u: boolean;
}

/** What the welcome reads of a list: its first bytes, never the list. */
export const PLAYLIST_PROBE_MAX_BYTES = 64 * 1024;
export const PLAYLIST_PROBE_TIMEOUT_MS = 8000;

/**
 * The rule of IPTVnator's parser (iptv-playlist-parser, `parse`): the BOM
 * off, blank lines skipped, the first line starts with `#EXTM3U` (any case).
 * A list without it is refused when added, so the probe refuses it too.
 */
export function startsLikeM3u(head: string): boolean {
    const text = head.charCodeAt(0) === 0xfeff ? head.slice(1) : head;
    const first = text.split(/\r?\n/).find((line) => line.trim().length > 0);
    return /^#EXTM3U/i.test((first ?? '').trim());
}

/** Up to `maxBytes`, then the stream is destroyed (the socket with it). */
function readHead(stream: Readable, maxBytes: number): Promise<string> {
    return new Promise((resolve) => {
        const chunks: Buffer[] = [];
        let size = 0;
        let done = false;
        const finish = () => {
            if (done) return;
            done = true;
            stream.off('data', onData);
            stream.destroy();
            resolve(
                Buffer.concat(chunks).subarray(0, maxBytes).toString('utf8')
            );
        };
        const onData = (chunk: Buffer | string) => {
            const buffer =
                typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
            chunks.push(buffer);
            size += buffer.length;
            if (size >= maxBytes) finish();
        };
        // Kept after the end: a late abort must never be an unhandled error.
        stream.on('error', finish);
        stream.on('data', onData);
        stream.once('end', finish);
        stream.once('close', finish);
    });
}

/**
 * Whether a list answers, and whether it starts like a list, with the same
 * TLS trust and User-Agent as the import (`fetchPlaylistFromUrl`). Any HTTP
 * status is an answer; a network or TLS failure rejects.
 */
export async function probePlaylistUrl(
    url: string,
    options: PlaylistUrlProbeOptions = {}
): Promise<PlaylistUrlProbeResult> {
    const timeoutMs = options.timeoutMs ?? PLAYLIST_PROBE_TIMEOUT_MS;
    const userAgent = options.userAgent?.trim() || undefined;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const started = performance.now();
    try {
        const response = await requestWithValidatedRedirects<Readable>(
            url,
            {
                agentFactory: createPlaylistAgentFactory({
                    trustedInsecureTlsHosts: options.trustedInsecureTlsHosts,
                }),
                method: 'GET',
                ...(userAgent ? { headers: { 'User-Agent': userAgent } } : {}),
                responseType: 'stream',
                signal: controller.signal,
                timeout: timeoutMs,
                validateStatus: () => true,
            },
            { allowPrivateNetworks: true }
        );
        const ms = Math.max(0, Math.round(performance.now() - started));
        const ok = response.status >= 200 && response.status < 300;
        const head = ok
            ? await readHead(response.data, PLAYLIST_PROBE_MAX_BYTES)
            : '';
        if (!ok) response.data?.destroy?.();
        return { ms, status: response.status, isM3u: startsLikeM3u(head) };
    } catch (error) {
        if (isInvalidTlsCertificateError(error)) {
            throw createInvalidTlsCertificateError(
                getHostnameFromErrorUrl(error, url)
            );
        }
        throw error;
    } finally {
        clearTimeout(timer);
        // The request is cut once its first bytes are read.
        controller.abort();
    }
}
