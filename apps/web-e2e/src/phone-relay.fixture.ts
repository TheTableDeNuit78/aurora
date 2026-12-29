import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Route } from '@playwright/test';

/**
 * The phone's films through the PC's relay (`phone-audio-relay.e2e.ts`,
 * `aurora-telephone-sous-titres.e2e.ts`): a clip with a sound this Chromium
 * decodes, served with byte ranges.
 */

/**
 * 30 s of tiny VP8 with an Opus sine: a sound this Chromium decodes, as the
 * relay's AAC is for the phone. `indexFirst`: its index at the start of the
 * file, where a jump reads it without asking for the end.
 */
export function makeSoundClip({ indexFirst = false } = {}): Buffer {
    const ffmpeg = require('ffmpeg-static') as string;
    const dir = mkdtempSync(join(tmpdir(), 'aurora-phone-relay-'));
    const file = join(dir, 'relay.webm');
    try {
        execFileSync(
            ffmpeg,
            [
                '-hide_banner',
                '-loglevel',
                'error',
                '-f',
                'lavfi',
                '-i',
                'testsrc=size=64x36:rate=5',
                '-f',
                'lavfi',
                '-i',
                'sine=frequency=440:sample_rate=48000',
                '-t',
                '30',
                '-c:v',
                'libvpx',
                '-b:v',
                '50k',
                '-c:a',
                'libopus',
                '-b:a',
                '32k',
                ...(indexFirst ? ['-cues_to_front', '1'] : []),
                file,
            ],
            { windowsHide: true, stdio: 'ignore' }
        );
        return readFileSync(file);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

/** Serves `bytes` with byte ranges, as Chromium's media pipeline asks. */
export async function fulfillBytes(route: Route, bytes: Buffer): Promise<void> {
    const range = /^bytes=(\d*)-(\d*)$/.exec(
        route.request().headers()['range'] ?? ''
    );
    const last = bytes.length - 1;
    const start = range?.[1] ? Number(range[1]) : 0;
    const end = range?.[2] ? Math.min(Number(range[2]), last) : last;
    await route.fulfill({
        status: range ? 206 : 200,
        headers: {
            'accept-ranges': 'bytes',
            'content-length': String(end - start + 1),
            'content-type': 'video/webm',
            ...(range
                ? { 'content-range': `bytes ${start}-${end}/${bytes.length}` }
                : {}),
        },
        body: bytes.subarray(start, end + 1),
    });
}
