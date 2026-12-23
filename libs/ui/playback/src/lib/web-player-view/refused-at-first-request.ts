import type { PlaybackDiagnostic } from '@iptvnator/playback/util';

/**
 * 3R-C179-M3U8-F4: the server opened no place for the stream — it refused it
 * at its first request (a 4xx or 5xx on the address itself, or on an HLS or
 * DASH stream's own manifest), or nothing at all answered that request: hls.js
 * failed to load the manifest, mpegts.js its request, with no status (its
 * picture, had one come, notes the place before: `answered`).
 * Chromium turns a 407 met without a proxy into such a failure
 * (`net::ERR_UNEXPECTED_PROXY_AUTH`, the page sees status 0: measured on
 * 10 Dec 2026, `c179-m3u8/chromium-407.cjs`) — Hugo's provider's refusal
 * while somebody else is on his account. Never a wait cut short (the server
 * may have taken the request and sent nothing yet), an answer the player
 * could not read, a segment after a manifest it answered, nor a source
 * already read before.
 */
export function refusedAtFirstRequest(
    issue: PlaybackDiagnostic,
    status: number | undefined
): boolean {
    if (issue.sourceReadBefore === true) return false;
    if (status !== undefined)
        return (
            status >= 400 &&
            status < 600 &&
            (!issue.hls || issue.hls.stage === 'manifest') &&
            (!issue.shaka || issue.shaka.stage === 'manifest')
        );
    if (issue.hls) {
        const details: string = issue.hls.engineDetails;
        return details === 'manifestLoadError';
    }
    return issue.mpegTs?.engineDetails === 'Exception';
}
