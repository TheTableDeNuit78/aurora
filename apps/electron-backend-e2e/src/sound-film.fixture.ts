import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * A film with a sound Chromium plays itself (Opus). The clips of
 * `playable-stream-fixture.ts` have none, and Chromium treats a hidden film
 * otherwise when it has one.
 */
export function makeFilmWithSound(): Buffer {
    return makeFilm([
        ...['-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=10'],
        ...['-f', 'lavfi', '-i', 'sine=frequency=440'],
        ...['-ar', '48000', '-c:a', 'libopus', '-b:a', '24k'],
    ]);
}

/**
 * Idea 3: a 2.00:1 film in a 16:9 file, its black bars drawn in the picture,
 * ten lines of its 180 above and as many below.
 */
export function makeFilmWithBars(): Buffer {
    return makeFilm([
        ...['-f', 'lavfi', '-i', 'testsrc2=size=320x160:rate=10'],
        ...['-vf', 'pad=320:180:0:10:black'],
    ]);
}

/**
 * One minute of VP8, ten images and one key image a second, made by the
 * ffmpeg Aurora bundles.
 */
function makeFilm(film: readonly string[]): Buffer {
    const ffmpeg = require('ffmpeg-static') as string;
    const dir = mkdtempSync(join(tmpdir(), 'aurora-sound-film-'));
    const file = join(dir, 'film.webm');
    try {
        execFileSync(
            ffmpeg,
            [
                ...['-hide_banner', '-loglevel', 'error'],
                ...film,
                ...['-t', '60', '-c:v', 'libvpx', '-deadline', 'realtime'],
                ...['-cpu-used', '8', '-b:v', '150k', '-g', '10'],
                file,
            ],
            { stdio: 'pipe', windowsHide: true }
        );
        return readFileSync(file);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}
