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
    return makeFilm('film.webm', [
        ...['-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=10'],
        ...['-f', 'lavfi', '-i', 'sine=frequency=440'],
        ...['-t', '60', '-ar', '48000'],
        ...['-c:v', 'libvpx', '-deadline', 'realtime'],
        ...['-cpu-used', '8', '-b:v', '150k', '-g', '10'],
        ...['-c:a', 'libopus', '-b:a', '24k'],
    ]);
}

/**
 * Idea 3: a 2.00:1 film in a 16:9 file, its black bars drawn in the picture,
 * ten lines of its 180 above and as many below. Its sound keeps it in the
 * page: a silent film goes to the sound relay, whose ffmpeg opens the address
 * itself and plays the mock's own film, without a bar (`local-vod.ts`).
 */
export function makeFilmWithBars(): Buffer {
    return makeFilm('bars.webm', [
        ...['-f', 'lavfi', '-i', 'testsrc2=size=320x160:rate=10'],
        ...['-f', 'lavfi', '-i', 'sine=frequency=440'],
        ...['-vf', 'pad=320:180:0:10:black', '-t', '60', '-ar', '48000'],
        ...['-c:v', 'libvpx', '-deadline', 'realtime'],
        ...['-cpu-used', '8', '-b:v', '150k', '-g', '10'],
        ...['-c:a', 'libopus', '-b:a', '24k'],
    ]);
}

/** Its index first: Chromium never asks for the end of the file. */
const INDEX_FIRST = ['-cues_to_front', '1'];

/**
 * Five minutes of a film as heavy as a provider's (5 Mbit/s, 190 MB; H.264
 * and AAC in Matroska). Chromium reads ahead by the megabyte, and the system
 * holds tens of them on their way (57 MB had left at a pause, on GitHub's
 * Linux): a lighter film is sent at once, and nothing is left of its
 * connection to look at.
 */
export function makeHeavyFilm(): Buffer {
    return makeFilm(
        'film.mkv',
        [
            ...['-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=25'],
            ...['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000'],
            ...['-t', '60', '-c:v', 'libx264', '-preset', 'ultrafast'],
            ...['-pix_fmt', 'yuv420p', '-g', '25', '-b:v', '5M'],
            ...['-minrate', '5M', '-maxrate', '5M', '-bufsize', '5M'],
            ...['-x264-params', 'nal-hrd=cbr', '-c:a', 'aac', '-b:a', '64k'],
            ...INDEX_FIRST,
        ],
        5
    );
}

/** `times`: the film made once, then copied end to end, nothing re-encoded. */
function makeFilm(name: string, options: readonly string[], times = 1): Buffer {
    const dir = mkdtempSync(join(tmpdir(), 'aurora-sound-film-'));
    const film = join(dir, name);
    const ffmpeg = (args: readonly string[]) =>
        execFileSync(
            require('ffmpeg-static') as string,
            ['-hide_banner', '-loglevel', 'error', ...args],
            { stdio: 'pipe', windowsHide: true }
        );
    try {
        ffmpeg([...options, film]);
        if (times === 1) return readFileSync(film);
        const long = join(dir, `long-${name}`);
        ffmpeg([
            ...['-stream_loop', String(times - 1), '-i', film],
            ...['-c', 'copy', ...INDEX_FIRST, long],
        ]);
        return readFileSync(long);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}
