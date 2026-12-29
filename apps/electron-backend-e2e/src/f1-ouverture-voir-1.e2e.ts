import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import {
    appendFileSync,
    copyFileSync,
    cpSync,
    existsSync,
    mkdirSync,
    readFileSync,
    readdirSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { basename, join } from 'node:path';
import { brotliCompressSync } from 'node:zlib';
import sharp = require('sharp');
import { expect, test, workspaceRoot } from './electron-test-fixtures';

// ---------------------------------------------------------------------------
// The part « ouverture » of the speed locks on GitHub's machines (window 1,
// 29 Dec 2026, C731): the page the PC serves to a phone, opened a first time,
// then after Aurora started again. The PC's own bench, phone-page-speed.mts,
// untouched: its browser with no window, its slow network, its witness page. A
// measure played once, never committed.
//
// One page built, three archives: C, the page; D, the same; L, the page with
// 90 ms of work before it starts and, once it shows, 31 more files asked for.
// The file's name says the machine and what it plays: « normal », or « voir »,
// one pass of C and one of L. With f1-ouverture-avant.json beside it, A, the
// page and the server before a change the PC has already judged, takes the place
// of L: the server is read from the sources, so they go back for each of its
// passes. The judge: juger.cjs.
//
// No app opened, no account, nothing leaves the machine.
// ---------------------------------------------------------------------------

/** M: the page that never opens, played by « voir » alone. */
type Side = 'A' | 'C' | 'D' | 'L' | 'M';
/** The files as the app before had them; null: it did not have the file. */
const BEFORE_FILE = join(__dirname, 'f1-ouverture-avant.json');
const BEFORE = existsSync(BEFORE_FILE)
    ? (JSON.parse(readFileSync(BEFORE_FILE, 'utf8')) as {
          files: Record<string, string | null>;
          serveur: boolean;
      })
    : null;
const THIRD: Side = BEFORE ? 'A' : 'L';
/** Every order once over the six machines, each then played backwards. */
const ORDERS = ['CDL', 'LDC', 'DLC', 'CLD', 'LCD', 'DCL'];
const [, KIND = 'normal', NUMBER = '1'] =
    /-(voir|normal)-(\d)\.e2e\./.exec(basename(__filename)) ?? [];
const MACHINE = Number(NUMBER);
const ORDER = ORDERS[(MACHINE - 1) % ORDERS.length]
    .replace('L', THIRD)
    .split('') as Side[];
const PASSES: Side[] =
    KIND === 'voir' ? ['C', THIRD] : [...ORDER, ...[...ORDER].reverse()];
const LAST_START_MS = 30 * 60_000;
const SLOWER_MS = 90;
const ROUNDS = 5;
const HOME = join(workspaceRoot, 'dist/course-ouverture');
/** The page as the package takes it (electron-builder.json, « hosted-pwa »). */
const PAGE = join(workspaceRoot, 'dist/apps/hosted-pwa/browser');
const archiveOf = (side: Side) => join(HOME, `${side}.asar`);

interface Opening {
    ms: number;
    ko: number;
    demandes: number;
}
interface Bench {
    now: { ouverture: Opening[]; redemarrage: Opening[] };
    temoin: number[];
}

/** An archive with that page alone, as unpackPage reads it (phone-page-server.mjs). */
function pack(page: string, to: string): void {
    const bodies: Buffer[] = [];
    let place = 0;
    const table = (folder: string): { files: Record<string, object> } => ({
        files: Object.fromEntries(
            readdirSync(folder, { withFileTypes: true }).map((entry) => {
                const path = join(folder, entry.name);
                if (entry.isDirectory()) return [entry.name, table(path)];
                const body = readFileSync(path);
                const offset = String(place);
                place += body.length;
                bodies.push(body);
                return [entry.name, { offset, size: body.length }];
            })
        ),
    });
    const names = Buffer.from(
        JSON.stringify({ files: { 'hosted-pwa': table(page) } })
    );
    const head = Buffer.alloc(16);
    head.writeUInt32LE(4, 0);
    head.writeUInt32LE(names.length + 8, 4);
    head.writeUInt32LE(names.length + 4, 8);
    head.writeUInt32LE(names.length, 12);
    writeFileSync(to, Buffer.concat([head, names, ...bodies]));
}

/** The phone's page built the way an exe takes it: the desktop's own, its base changed. */
function buildPage(side: Side): void {
    execFileSync(
        'pnpm nx run web:build:production --excludeTaskDependencies --output-style=static',
        [],
        { cwd: workspaceRoot, shell: true, stdio: 'inherit' }
    );
    execFileSync(
        process.execPath,
        [join(workspaceRoot, 'tools/packaging/hosted-pwa-from-web.mjs')],
        { cwd: workspaceRoot, stdio: 'inherit' }
    );
    pack(PAGE, archiveOf(side));
}

/** The page made slower and heavier on purpose: the judge must see all of it. */
function packSlower(): void {
    const page = join(HOME, 'page-L');
    cpSync(PAGE, page, { recursive: true });
    const mains = readdirSync(page).filter((file) =>
        /^main[.-].*\.js$/.test(file)
    );
    expect(mains, 'the page has one main script').toHaveLength(1);
    const more = join(page, 'assets/course');
    mkdirSync(more, { recursive: true });
    // Random: gzip leaves it at its size, whatever the server does.
    writeFileSync(join(more, 'lourd.bin'), randomBytes(400 * 1024));
    const names = ['lourd.bin'];
    for (let n = 1; n <= 30; n++) {
        names.push(`petit-${n}.json`);
        writeFileSync(join(more, `petit-${n}.json`), `{"n":${n}}`);
    }
    const main = join(page, mains[0]);
    const code = readFileSync(main);
    writeFileSync(
        main,
        `{const t=performance.now();while(performance.now()-t<${SLOWER_MS});}\n`
    );
    appendFileSync(main, code);
    // Asked for once the first screen is there: the time stays the one above.
    appendFileSync(
        main,
        `\n;{const ask=()=>{for(const n of ${JSON.stringify(names)})fetch('/assets/course/'+n,{cache:'no-store'}).then((r)=>r.arrayBuffer());};const look=()=>document.querySelector('app-root *')&&!document.getElementById('initial-splash')?requestAnimationFrame(()=>requestAnimationFrame(ask)):requestAnimationFrame(look);look();}\n`
    );
    pack(page, archiveOf('L'));
}

/** The files of the app before in place; gives back what undoes it. */
function goBack(files: Record<string, string | null>): () => void {
    const after = Object.keys(files).map((file) => {
        const path = join(workspaceRoot, file);
        return { content: existsSync(path) ? readFileSync(path) : null, path };
    });
    for (const [file, content] of Object.entries(files)) {
        const path = join(workspaceRoot, file);
        if (content === null) rmSync(path);
        else {
            // A folder that went away since.
            mkdirSync(join(path, '..'), { recursive: true });
            writeFileSync(path, content);
        }
    }
    return () => {
        for (const { content, path } of after)
            if (content === null) rmSync(path, { force: true });
            else writeFileSync(path, content);
    };
}

const digest = (side: Side) =>
    createHash('sha1').update(readFileSync(archiveOf(side))).digest('hex');

/** The PC's bench on one page, as phone-page-speed.sh calls it, without its ceilings. */
async function bench(side: Side, pass: number): Promise<Bench> {
    const result = join(HOME, `passage-${pass}.json`);
    const loader = join(workspaceRoot, 'node_modules/tsx/dist/loader.mjs');
    // The PC's bench, word for word, that also says what held a page whose
    // first screen never came (parle.cjs): « MUET {…} ».
    const run = spawn(
        process.execPath,
        [
            '--import',
            `file:///${loader.replace(/\\/g, '/')}`,
            join(workspaceRoot, 'tools/aurora-speed/f1-phone-page-speed.mts'),
            archiveOf(side),
            '-',
            String(ROUNDS),
            result,
        ],
        {
            cwd: workspaceRoot,
            env: {
                ...process.env,
                TSX_TSCONFIG_PATH: join(workspaceRoot, 'tsconfig.base.json'),
            },
            stdio: ['ignore', 'pipe', 'pipe'],
        }
    );
    let said = '';
    for (const stream of [run.stdout, run.stderr])
        stream.on('data', (chunk: Buffer) => (said += chunk.toString()));
    const tooLong = setTimeout(() => run.kill(), 6 * 60_000);
    const code = await new Promise((done) => run.once('exit', done));
    clearTimeout(tooLong);
    if (code !== 0 || !existsSync(result)) {
        // The beginning of the error: what is wrong is said there.
        const plain = said.replace(/\u001b\[\d+m/g, '');
        const start = Math.max(0, plain.search(/\w*Error: /));
        const why =
            /MUET \{.+\}/.exec(plain)?.[0] ?? plain.slice(start, start + 900);
        throw new Error(`the bench, code ${code}: ${why}`);
    }
    return JSON.parse(readFileSync(result, 'utf8')) as Bench;
}

/** A page whose main script is empty: its first screen never comes, and the bench must say so. */
function packMute(): void {
    const page = join(HOME, 'page-M');
    cpSync(PAGE, page, { recursive: true });
    for (const file of readdirSync(page))
        if (/^main[.-].*\.js$/.test(file)) writeFileSync(join(page, file), '');
    pack(page, archiveOf('M'));
}

function median(values: number[]): number {
    const sorted = [...values].sort((a, b) => a - b);
    const half = sorted.length >> 1;
    return sorted.length % 2 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2;
}
const rounded = (value: number, digits = 0) => Number(value.toFixed(digits));

/** One pass, in one line: the middle of its rounds, and every time. */
function passLine(side: Side, tour: number, { now, temoin }: Bench): string {
    if (
        [now.ouverture, now.redemarrage, temoin].some(
            (list) => list.length !== ROUNDS
        )
    )
        throw new Error('the bench gave back fewer rounds than asked');
    const visit = (openings: Opening[]) => ({
        demandes: median(openings.map((one) => one.demandes)),
        ko: rounded(median(openings.map((one) => one.ko)), 2),
        ms: rounded(median(openings.map((one) => one.ms)), 1),
        tous: openings.map((one) => rounded(one.ms)),
    });
    return `PASSE ${JSON.stringify({
        cote: side,
        ouverture: visit(now.ouverture),
        redemarrage: visit(now.redemarrage),
        temoin: rounded(median(temoin), 1),
        tour,
    })}`;
}

// The numbers as grey squares: GitHub gives a picture back as a JPEG, where a
// long text cannot be read any more (read back by lire-carres.cjs).
const WIDE = 137;
const HIGH = 136;
const SQUARE = 8;
async function draw(path: string, lines: string[]): Promise<void> {
    const room = Math.floor((WIDE * HIGH) / 4);
    const packed = brotliCompressSync(Buffer.from(lines.join('\n')));
    if (packed.length + 2 > room)
        throw new Error(`${packed.length} bytes for a picture of ${room}`);
    const bytes = Buffer.alloc(room);
    bytes.writeUInt16BE(packed.length);
    packed.copy(bytes, 2);
    const width = WIDE * SQUARE;
    const points = Buffer.alloc(width * HIGH * SQUARE);
    for (let i = 0; i < WIDE * HIGH; i++) {
        const grey = ((bytes[i >> 2] >> (6 - 2 * (i & 3))) & 3) * 85;
        const left = (i % WIDE) * SQUARE;
        const top = Math.floor(i / WIDE) * SQUARE;
        for (let y = top; y < top + SQUARE; y++)
            points.fill(grey, y * width + left, y * width + left + SQUARE);
    }
    await sharp(points, {
        raw: { channels: 1, height: HIGH * SQUARE, width },
    })
        .png()
        .toFile(path);
}

test(`@electron @aurora « ouverture », la même page deux fois et ${BEFORE ? "celle d'avant" : 'une ralentie'}, ${KIND} (la 1, une mesure)`, async () => {
    test.setTimeout(40 * 60_000);
    const started = Date.now();
    const seconds = () => Math.round((Date.now() - started) / 1000);
    const lines = [
        `COURSE ${JSON.stringify({ machine: MACHINE, mode: 'normal', paire: !!BEFORE, partie: 'ouverture', PASSES })}`,
    ];
    const missed: string[] = [];
    const note = (what: string) => lines.push(`${seconds()} s : ${what}`);
    rmSync(HOME, { force: true, maxRetries: 20, recursive: true });
    mkdirSync(HOME, { recursive: true });
    try {
        // The bench's browser: a machine that plays Electron has none.
        execFileSync('pnpm exec playwright install chromium --only-shell', [], {
            cwd: workspaceRoot,
            shell: true,
            stdio: 'inherit',
        });
        note('le navigateur est là');
        if (BEFORE) {
            const comeBack = goBack(BEFORE.files);
            try {
                buildPage('A');
            } finally {
                comeBack();
            }
        }
        buildPage('C');
        copyFileSync(archiveOf('C'), archiveOf('D'));
        if (BEFORE) {
            const same = digest('A') === digest('C');
            note(`la page d'avant : ${same ? 'la même' : 'une autre'}`);
            expect(
                same && !BEFORE.serveur,
                'the page or the server moved'
            ).toBe(false);
        } else packSlower();
        note('trois pages prêtes');

        for (const [n, side] of PASSES.entries()) {
            if (Date.now() - started > LAST_START_MS) {
                missed.push(`${side}${n + 1} : plus le temps`);
                continue;
            }
            const from = Date.now();
            const comeBack =
                BEFORE && side === 'A' ? goBack(BEFORE.files) : null;
            try {
                lines.push(
                    passLine(side, n < 3 ? 1 : 2, await bench(side, n + 1))
                );
                note(`${side} en ${Math.round((Date.now() - from) / 1000)} s`);
            } catch (error) {
                missed.push(
                    `${side}${n + 1} : ${String(error).slice(0, 2000)}`
                );
            } finally {
                comeBack?.();
            }
        }
        if (KIND === 'voir') {
            packMute();
            const said = await bench('M', PASSES.length + 1).then(
                () => 'the page that never opens passed',
                (error) => String(error)
            );
            lines.push(`MUETTE ${said.slice(0, 2000)}`);
            expect(said, 'the bench says what held the page').toMatch(
                /MUET \{"ouverture":1,.*"depart":true/
            );
        }
        note('fini');
        expect(missed).toEqual([]);
    } catch (error) {
        lines.push(`ERREUR ${String(error).slice(0, 900)}`);
        throw error;
    } finally {
        lines.push(`RATÉS ${JSON.stringify(missed)}`);
        await draw(test.info().outputPath('sonde-mesures.png'), lines);
        rmSync(HOME, { force: true, maxRetries: 20, recursive: true });
    }
});
