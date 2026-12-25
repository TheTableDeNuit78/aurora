// THE SPLASH KEPT, ALONE (Dec 25, 08:16): V0 as it is, VB with the splash gone in the frame that shows the intro; the window shown at the
// same moment in both. THE RULE, written before: 16 films of VB, not one white picture, no black for 50 ms, no picture between the splash and the intro
// that is neither.
// THROWAWAY (window 8, Dec 25): never on master. Does the window shown as soon as it is created (VC) flash white, or black, before the
// splash? The screen itself is filmed, 60 pictures a second, while the app starts: V0 (as it is) and VC, three times each.
// The first film (run 51723713409): no flash, but VC lets the home page's skeleton be seen between the splash and the intro. VCI is VC with
// the splash kept until the intro covers the page.
// THE RULES, written before this film: (1) a way is closed if one of its three films holds one white picture (half of the window's middle at
// 200 or more on the three colours), or a black one for 50 ms or more, that V0 has not; (2) or one picture that is neither the splash nor
// the intro's night between the two, that V0 has not. What is read is said raw, picture by picture.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { announce, makeProfile, servePortal } from './ab-gestes';
import { buildWithClock, launchCard, pause } from './carte';
import type { APIRequestContext } from '@playwright/test';
import { resetMockServers, test } from './electron-test-fixtures';

const FFMPEG = require('ffmpeg-static') as string;
const WIDTH = 160;
const HEIGHT = 90;
const RATE = 60;
const SIZE = WIDTH * HEIGHT * 3;
const SECONDS = 14;
/** The splash's colour, `#1f1f23`. */
const PLAIN = [0x1f, 0x1f, 0x23];
/** The intro's, `--night: #0a0a0e`. */
const NIGHT = [0x0a, 0x0a, 0x0e];
const TURNS = [
    ...(['V0', 'VB', 'VB', 'V0', 'V0', 'VB', 'VB', 'V0'] as Way[]),
    ...(['VB', 'V0', 'V0', 'VB', 'VB', 'V0', 'V0', 'VB'] as Way[]),
];
type Way = 'V0' | 'VB';
const WAYS = {
    V0: { tot: false },
    VB: { tot: false, attend: true },
} as const;

/** Films the middle of the screen, where the window opens; ends by itself. */
function film(file: string): { ended: Promise<string> } {
    rmSync(file, { force: true });
    const recorder = spawn(
        FFMPEG,
        [
            ...['-hide_banner', '-loglevel', 'error', '-y'],
            ...['-f', 'gdigrab', '-framerate', String(RATE)],
            ...['-draw_mouse', '0', '-i', 'desktop', '-t', String(SECONDS)],
            '-vf',
            `crop=640:360:(iw-640)/2:(ih-360)/2,scale=${WIDTH}:${HEIGHT}:flags=area`,
            ...['-r', String(RATE), '-pix_fmt', 'rgb24', '-f', 'rawvideo', file],
        ],
        { stdio: ['ignore', 'ignore', 'pipe'] }
    );
    let words = '';
    recorder.stderr.on('data', (piece: Buffer) => (words += piece));
    return {
        ended: new Promise((done) => {
            recorder.once('error', (error) => done(`pas lancé : ${error.message}`));
            recorder.once('close', () => done(words.trim()));
        }),
    };
}

/** What one picture shows. `first`: the desktop, before the app. */
function name(picture: Buffer, first: Buffer): string {
    let white = 0;
    let black = 0;
    let plain = 0;
    let night = 0;
    let bright = 0;
    let moved = 0;
    const sum = [0, 0, 0];
    for (let at = 0; at < SIZE; at += 3) {
        const [r, g, b] = [picture[at], picture[at + 1], picture[at + 2]];
        sum[0] += r;
        sum[1] += g;
        sum[2] += b;
        if (Math.min(r, g, b) >= 200) white++;
        if (Math.max(r, g, b) <= 8) black++;
        if (Math.max(r, g, b) >= 70) bright++;
        if (
            Math.abs(r - PLAIN[0]) <= 4 &&
            Math.abs(g - PLAIN[1]) <= 4 &&
            Math.abs(b - PLAIN[2]) <= 4
        )
            plain++;
        if (
            Math.abs(r - NIGHT[0]) <= 3 &&
            Math.abs(g - NIGHT[1]) <= 3 &&
            Math.abs(b - NIGHT[2]) <= 3
        )
            night++;
        moved +=
            Math.abs(r - first[at]) +
            Math.abs(g - first[at + 1]) +
            Math.abs(b - first[at + 2]);
    }
    const all = WIDTH * HEIGHT;
    if (moved / SIZE < 2) return 'bureau';
    if (white / all >= 0.5) return 'BLANC';
    if (plain / all >= 0.9) return bright ? 'Aurora' : 'uni';
    if (night / all >= 0.9) return 'nuit';
    if (black / all >= 0.9) return 'NOIR';
    return `autre ${sum.map((one) => Math.round(one / all)).join(',')}`;
}

/** The film told in stretches: what is seen, from when (ms after the first change), for how long. */
function tell(frames: Buffer): { from: number; after: number; words: string } {
    const count = Math.floor(frames.length / SIZE);
    const at = (n: number) => frames.subarray(n * SIZE, (n + 1) * SIZE);
    const names = Array.from({ length: count }, (_, n) => name(at(n), at(0)));
    const from = names.findIndex((one) => one !== 'bureau');
    if (from < 0)
        return { from, after: 0, words: `rien vu en ${count} images` };
    const splash = names.lastIndexOf('Aurora');
    const after = splash < 0 ? from : splash + 1;
    const ms = (n: number) => Math.round((n * 1000) / RATE);
    const night = names.findIndex((one, n) => n >= after && one === 'nuit');
    const until = night < 0 ? count : night;
    let dark = 0;
    let longest = 0;
    for (let n = from; n < until; n++) {
        dark = names[n] === 'NOIR' ? dark + 1 : 0;
        longest = Math.max(longest, dark);
    }
    const whites = names.slice(from).filter((one) => one === 'BLANC').length;
    const strange = names
        .slice(after, until)
        .filter((one) => !/^(uni|Aurora|nuit)$/.test(one)).length;
    const verdict = `blanches ${whites}, noir ${ms(longest)} ms, étrangères ${night < 0 ? 'nuit jamais vue' : strange}`;
    const stretches: string[] = [];
    let begun = from;
    for (let n = from + 1; n <= count && stretches.length < 10; n++) {
        const last = names[begun].split(' ')[0];
        if (n < count && names[n].split(' ')[0] === last) continue;
        stretches.push(`${ms(begun - from)} ${names[begun]} (${ms(n - begun)} ms)`);
        begun = n;
    }
    return {
        from,
        after,
        words: `${verdict} | ${count} images ; ${stretches.join(' ; ')}`,
    };
}

export async function filmLaunches(
    machine: number,
    dataDir: string,
    request: APIRequestContext
): Promise<void> {
    const kept = new Set<Way>();
    if (!existsSync(FFMPEG)) throw new Error(`no ffmpeg here: ${FFMPEG}`);
    const template = `${dataDir}-modele`;
    const film0 = `${dataDir}-film.rgb`;
    const { origin, server } = await servePortal();
    const said: string[] = [];
    let seen = 0;
    try {
        await resetMockServers(request, ['xtream']);
        await makeProfile(
            template,
            { compte: 'performance', etapes: [] },
            origin
        );
        buildWithClock();
        // Not counted: the first start of this build.
        await launchCard(template, dataDir, { tot: false }).catch(() => null);
        for (const [turn, way] of TURNS.entries()) {
                const { ended } = film(film0);
                await pause(1_500);
                const hours = await launchCard(
                    template,
                    dataDir,
                    WAYS[way]
                ).then(
                    (read) =>
                        `montree ${read.montree.toFixed(0)}, 1re image ${read.premiere.toFixed(0)}, intro ${read.introPartie.toFixed(0)} à ${read.introFinie.toFixed(0)}`,
                    (error: Error) => `raté : ${error.message.slice(0, 120)}`
                );
                const wrong = await ended;
                const frames = existsSync(film0)
                    ? readFileSync(film0)
                    : Buffer.alloc(0);
                const { from, after, words } = tell(frames);
                said.push(`${way} ${turn + 1} (${hours}) : ${words} ${wrong.slice(0, 200)}`);
                if (from < 0) continue;
                seen++;
                if (kept.has(way)) continue;
                kept.add(way);
                // Every picture, from four before the splash goes: 0.4 s of it.
                const start = Math.max(0, after - 4);
                spawnSync(FFMPEG, [
                    ...['-hide_banner', '-loglevel', 'error', '-y'],
                    ...['-f', 'rawvideo', '-pix_fmt', 'rgb24'],
                    ...['-s', `${WIDTH}x${HEIGHT}`, '-r', String(RATE), '-i', film0],
                    '-vf',
                    `select='between(n,${start},${start + 23})',tile=6x4`,
                    ...['-frames:v', '1', test.info().outputPath(`eclair-${way}-${machine}.png`)],
                ]);
            }
    } finally {
        for (let part = 0; part * 6 < Math.max(1, said.length); part++)
            announce(
                `ECLAIR ${machine} ${part + 1}`,
                said.slice(part * 6, part * 6 + 6).join('\n') || 'rien'
            );
        rmSync(film0, { force: true });
        server.closeAllConnections();
        server.close();
        rmSync(template, { force: true, maxRetries: 20, recursive: true });
    }
    if (seen < TURNS.length)
        throw new Error(
            `the window was seen ${seen} times out of ${TURNS.length}`
        );
}
