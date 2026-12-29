import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * One minute of a film with a sound Chromium plays itself (VP8 and Opus,
 * ten images and one key image a second), made by the ffmpeg Aurora
 * bundles. The clips of `playable-stream-fixture.ts` have no sound, and
 * Chromium treats a hidden film otherwise when it has one.
 */
export function makeFilmWithSound(): Buffer {
    const ffmpeg = require('ffmpeg-static') as string;
    const dir = mkdtempSync(join(tmpdir(), 'aurora-sound-film-'));
    const file = join(dir, 'film.webm');
    try {
        execFileSync(
            ffmpeg,
            [
                ...['-hide_banner', '-loglevel', 'error'],
                ...['-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=10'],
                ...['-f', 'lavfi', '-i', 'sine=frequency=440'],
                ...['-t', '60', '-ar', '48000'],
                ...['-c:v', 'libvpx', '-deadline', 'realtime'],
                ...['-cpu-used', '8', '-b:v', '150k', '-g', '10'],
                ...['-c:a', 'libopus', '-b:a', '24k'],
                file,
            ],
            { stdio: 'pipe', windowsHide: true }
        );
        return readFileSync(file);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}
