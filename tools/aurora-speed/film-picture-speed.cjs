// How long a film stands still when a small picture comes above its bar (window 2, 29 Dec 2026,
// 5-PETITE-IMAGE-1RE-FOIS-FILM-FIGE-300MS-F6). Always by film-picture-speed.sh:
//   node film-picture-speed.cjs prepare <out> [<films>]          the page and the app's own film server, built from this copy
//   electron film-picture-speed.cjs <out> <pass> [--avant]       one launch → <out>/passage-<pass>.json
//   node film-picture-speed.cjs judge <out> <ceilings>           0 holds, 1 falls, 3 loaded machine, 2 a pass is missing
// The film: the heaviest 4K one of the folder, only read, its name never said (AURORA_FILM_4K=<file> names another).
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../..');
const END_MS = 75_000;
const NEAR_MS = 700;
const PASSES = 3;
const PICTURES = 5;

/** The heaviest film whose name says 4K, two folders down at most. */
function heaviestFilm(folder, depth = 2) {
    let best = null;
    let entries;
    try {
        entries = fs.readdirSync(folder, { withFileTypes: true });
    } catch {
        return null;
    }
    for (const entry of entries) {
        const file = path.join(folder, entry.name);
        let found = null;
        if (entry.isDirectory() && depth > 0) {
            found = heaviestFilm(file, depth - 1);
        } else if (
            entry.isFile() &&
            /\.(mkv|mp4|m4v)$/i.test(entry.name) &&
            /2160|\b4k\b|uhd/i.test(entry.name)
        ) {
            found = { file, size: fs.statSync(file).size };
        }
        if (found && found.size > (best?.size ?? 1e9)) best = found;
    }
    return best;
}

/**
 * The longest time without a new frame of the film, in ms: near a small picture (it started at most 700 ms after one was asked for),
 * and away from all of them, the witness.
 */
function gaps({ frames, gestures }) {
    const longest = { picture: 0, witness: 0 };
    for (let i = 1; i < frames.length; i++) {
        const asked = gestures.filter(({ at }) => at <= frames[i]).at(-1);
        const near = asked && frames[i - 1] - asked.at <= NEAR_MS;
        const where = near ? 'picture' : 'witness';
        longest[where] = Math.max(longest[where], frames[i] - frames[i - 1]);
    }
    return longest;
}

/** What is wrong with a pass, or nothing: a picture that never came would hold every ceiling. */
function wrong(pass) {
    if (!pass) return 'rien écrit';
    if (pass.error) return pass.error;
    if (!(pass.frames?.length > 100)) return 'le film n’a pas joué';
    const seen = (pass.gestures ?? []).filter((g) => g.seen !== null).length;
    return seen === PICTURES ? '' : `${seen} petites images sur ${PICTURES}`;
}

async function prepare(out, films = 'E:/Films') {
    const named = process.env.AURORA_FILM_4K;
    const film = named
        ? { file: named, size: fs.statSync(named).size }
        : heaviestFilm(films);
    if (!film) throw new Error(`aucun film 4K dans ${films}`);
    const esbuild = require(path.join(ROOT, 'node_modules/esbuild'));
    const shared = {
        bundle: true,
        logLevel: 'silent',
        nodePaths: [path.join(ROOT, 'node_modules')],
        tsconfig: path.join(ROOT, 'tsconfig.base.json'),
    };
    await esbuild.build({
        ...shared,
        entryPoints: [path.join(__dirname, 'film-picture-page.mjs')],
        outfile: path.join(out, 'page.js'),
        platform: 'browser',
        format: 'iife',
        target: 'es2022',
    });
    await esbuild.build({
        ...shared,
        entryPoints: [
            path.join(
                ROOT,
                'apps/electron-backend/src/app/services/local-film/local-film.server.ts'
            ),
        ],
        outfile: path.join(out, 'server.cjs'),
        platform: 'node',
        format: 'cjs',
        target: 'node22',
        external: ['electron'],
    });
    fs.writeFileSync(
        path.join(out, 'page.html'),
        '<!doctype html><meta charset="utf-8"><style>html,body{margin:0;height:100%;background:#000}video{width:100%;height:100%}</style><video></video><script src="page.js"></script>\n'
    );
    fs.writeFileSync(path.join(out, 'film.json'), JSON.stringify(film));
    console.log(`un film 4K de ${(film.size / 1e9).toFixed(1)} Go`);
}

async function judge(out, ceilings) {
    const passes = Array.from({ length: PASSES }, (_, i) => {
        const file = path.join(out, `passage-${i + 1}.json`);
        return fs.existsSync(file)
            ? JSON.parse(fs.readFileSync(file, 'utf8'))
            : null;
    });
    const missing = passes
        .map((pass, i) => [i + 1, wrong(pass)])
        .filter(([, why]) => why);
    if (missing.length) {
        for (const [n, why] of missing) console.log(`passage ${n} : ${why}`);
        return 2;
    }
    const longest = passes.map(gaps);
    const times = {
        temoin: longest.map((g) => g.witness),
        gestes: { 'petite-image': longest.map((g) => g.picture) },
    };
    console.log(
        `passages, ms : ${times.gestes['petite-image'].map(Math.round).join(' ')} ; loin d’elles : ${times.temoin.map(Math.round).join(' ')}`
    );
    const { judgeEngine } = await import('./engine-ceiling.mjs');
    const { code, lignes } = judgeEngine(
        times,
        JSON.parse(fs.readFileSync(ceilings, 'utf8')),
        'temps de la petite image'
    );
    for (const line of lignes) console.log(line);
    return code;
}

/** One launch, its own data: the graphics card's kept shaders would hide the first time. */
function launch(electron, [out, n, before]) {
    const { app, BrowserWindow } = electron;
    app.setPath('userData', path.join(out, 'data', n));
    app.commandLine.appendSwitch('mute-audio');
    app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
    const end = (told) => {
        fs.writeFileSync(
            path.join(out, `passage-${n}.json`),
            JSON.stringify(told)
        );
        app.exit(told.error ? 1 : 0);
    };
    setTimeout(() => end({ error: `plus de ${END_MS / 1000} s` }), END_MS);
    app.on('window-all-closed', () => undefined);
    app.whenReady()
        .then(async () => {
            const { LocalFilmServer } = require(path.join(out, 'server.cjs'));
            const { file } = JSON.parse(
                fs.readFileSync(path.join(out, 'film.json'), 'utf8')
            );
            const window = new BrowserWindow({
                width: 1707,
                height: 960,
                webPreferences: { backgroundThrottling: false },
            });
            await window.loadFile(path.join(out, 'page.html'));
            const url = await new LocalFilmServer().open(file);
            end(
                await window.webContents.executeJavaScript(
                    `measure(${JSON.stringify(url)}, ${Number(n)}, ${before === '--avant'})`
                )
            );
        })
        .catch((error) =>
            end({ error: String(error.message).split('\n')[0].slice(0, 240) })
        );
}

module.exports = { gaps, heaviestFilm, wrong };

const args = process.argv.slice(2);
if (process.versions.electron && !process.env.ELECTRON_RUN_AS_NODE) {
    // Electron keeps its own switches among them: read from the folder on.
    const from = args.findIndex((a) =>
        fs.existsSync(path.join(a, 'film.json'))
    );
    if (from < 0) process.exit(2);
    launch(require('electron'), args.slice(from));
} else if (require.main === module) {
    const [what, ...rest] = args;
    const run = { prepare, judge }[what];
    Promise.resolve(run ? run(...rest) : 2).then(
        (code) => {
            process.exitCode = code ?? 0;
        },
        (error) => {
            console.error(`REFUS : ${String(error.message).slice(0, 600)}`);
            process.exitCode = 2;
        }
    );
}
