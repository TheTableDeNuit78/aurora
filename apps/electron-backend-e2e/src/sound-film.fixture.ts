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
 * One minute of a film as heavy as a provider's (5 Mbit/s, 38 MB; H.264 and
 * AAC in Matroska). Chromium reads ahead by the megabyte: it reads a light
 * film whole at once, and nothing is left of its connection to look at.
 */
export function makeHeavyFilm(): Buffer {
    return makeFilm('film.mkv', [
        ...['-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=25'],
        ...['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000'],
        ...['-t', '60', '-c:v', 'libx264', '-preset', 'ultrafast'],
        ...['-pix_fmt', 'yuv420p', '-g', '25', '-b:v', '5M'],
        ...['-minrate', '5M', '-maxrate', '5M', '-bufsize', '5M'],
        ...['-x264-params', 'nal-hrd=cbr', '-c:a', 'aac', '-b:a', '64k'],
        ...['-cues_to_front', '1'],
    ]);
}

function makeFilm(name: string, options: readonly string[]): Buffer {
    const ffmpeg = require('ffmpeg-static') as string;
    const dir = mkdtempSync(join(tmpdir(), 'aurora-sound-film-'));
    const file = join(dir, name);
    try {
        execFileSync(
            ffmpeg,
            ['-hide_banner', '-loglevel', 'error', ...options, file],
            { stdio: 'pipe', windowsHide: true }
        );
        return readFileSync(file);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}
