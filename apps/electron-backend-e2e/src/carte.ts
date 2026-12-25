// THROWAWAY (window 4, Dec 25): never on master. The app started alone, nobody attached, its own trace read afterwards:
// when its window is shown, when its pictures go to the screen, and how many drawing programs the graphics card prepares.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import {
    copyFileSync,
    cpSync,
    existsSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import {
    buildElectronLaunchArgs,
    buildElectronLaunchEnvironment,
    workspaceRoot,
} from './electron-test-fixtures';

export const WEB = join(workspaceRoot, 'dist/apps/web');
const SOURCE = join(workspaceRoot, 'apps/web/src');
const ELECTRON = join(workspaceRoot, 'node_modules/electron/dist/electron.exe');
/** GitHub's machines have no graphics card: Windows' own software one (WARP) stands for it, behind the same ANGLE and the same HLSL compiler. */
const CARD = [
    '--ignore-gpu-blocklist',
    '--enable-gpu-rasterization',
    '--use-angle=d3d11-warp',
];
/** What a verdict needs, and no more. */
export const LIGHT = [
    'devtools.timeline',
    'disabled-by-default-devtools.timeline',
    'disabled-by-default-devtools.timeline.frame',
    'toplevel',
    'blink.user_timing',
    'loading',
    'disabled-by-default-skia.shaders',
];
/** With the name of each drawing. */
export const FULL = [
    ...LIGHT,
    'disabled-by-default-skia.gpu',
    'gpu',
    'viz',
    'cc',
];

export const pause = (ms: number) =>
    new Promise((done) => setTimeout(done, ms));
export const median = (values: number[]) => {
    const sorted = values
        .filter((value) => Number.isFinite(value))
        .sort((a, b) => a - b);
    if (!sorted.length) return NaN;
    const middle = sorted.length >> 1;
    return sorted.length % 2
        ? sorted[middle]
        : (sorted[middle - 1] + sorted[middle]) / 2;
};

/** The PC's own witness (measure.cjs), started by the page itself. */
function witness(): string {
    const source = readFileSync(
        join(workspaceRoot, 'tools/aurora-speed/measure.cjs'),
        'utf8'
    )
        .replaceAll('\r\n', '\n')
        .match(/^function demarrageDansLaPage\(\) \{\n[\s\S]*?^\}\n/m)?.[0];
    if (!source?.includes('accueilContenu'))
        throw new Error('demarrageDansLaPage is not in measure.cjs as expected');
    return source;
}

/** The page built as Hugo has it, with its clock in main.ts; the sources are given back. */
export function buildWithClock(): void {
    const main = join(SOURCE, 'main.ts');
    const file = join(SOURCE, 'carte-page.ts');
    const before = readFileSync(main);
    const text = before.toString('utf8').replaceAll('\r\n', '\n');
    const lastImport = "} from './qr-pairing';\n";
    if (text.split(lastImport).length !== 2)
        throw new Error('main.ts: its last import is not where expected');
    writeFileSync(file, `// @ts-nocheck\nexport ${witness()}`);
    writeFileSync(
        main,
        text.replace(
            lastImport,
            () => `${lastImport}import { demarrageDansLaPage } from './carte-page';
const carte: Record<string, unknown> = { corps: performance.now() };
(window as unknown as Record<string, unknown>)['__carte'] = carte;
void (demarrageDansLaPage as () => Promise<unknown>)().then((demarrage) => {
    carte['demarrage'] = demarrage;
});
`
        )
    );
    try {
        execFileSync(
            'pnpm nx run web:build:production --excludeTaskDependencies --output-style=static',
            [],
            { cwd: workspaceRoot, shell: true, stdio: 'inherit' }
        );
    } finally {
        writeFileSync(main, before);
        rmSync(file, { force: true });
    }
    copyFileSync(join(WEB, 'index.html'), join(WEB, 'index-sans.html'));
}

/** The built page, with `added` drawn over the splash's background and taken away with it; nothing: the page as it is. */
function setPage(added: string): void {
    const kept = readFileSync(join(WEB, 'index-sans.html'), 'utf8');
    const end = /(<\/form>\s*)(<\/div>)/;
    if (!end.test(kept)) throw new Error('index.html: no splash as expected');
    writeFileSync(
        join(WEB, 'index.html'),
        added
            ? kept.replace(
                  end,
                  (_all, form: string, close: string) =>
                      `${form}<div aria-hidden="true" style="position:absolute;left:0;top:0;width:320px;height:320px;overflow:hidden;color:#1f1f24">${added}</div>${close}`
              )
            : kept
    );
}

/** A plain picture, `width` × `height`, in the splash's colour but one step: a PNG in a data address. */
export function picture(width: number, height: number): string {
    const table = Array.from({ length: 256 }, (_, n) => {
        let c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        return c >>> 0;
    });
    const chunk = (type: string, data: Buffer) => {
        const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
        let crc = 0xffffffff;
        for (const byte of body)
            crc = table[(crc ^ byte) & 0xff] ^ (crc >>> 8);
        const size = Buffer.alloc(4);
        size.writeUInt32BE(data.length);
        const sum = Buffer.alloc(4);
        sum.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
        return Buffer.concat([size, body, sum]);
    };
    const head = Buffer.alloc(13);
    head.writeUInt32BE(width, 0);
    head.writeUInt32BE(height, 4);
    head.set([8, 2, 0, 0, 0], 8);
    const row = Buffer.alloc(1 + width * 3);
    for (let x = 0; x < width; x++)
        row.set([0x1f, 0x1f, x % 2 ? 0x23 : 0x24], 1 + x * 3);
    const png = Buffer.concat([
        Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
        chunk('IHDR', head),
        chunk('IDAT', deflateSync(Buffer.concat(Array(height).fill(row)))),
        chunk('IEND', Buffer.alloc(0)),
    ]);
    return `data:image/png;base64,${png.toString('base64')}`;
}

interface TraceEvent {
    name: string;
    cat?: string;
    ph: string;
    ts: number;
    dur?: number;
    pid: number;
    tid: number;
    args?: Record<string, unknown> & { data?: Record<string, unknown> };
}

export interface CardRead {
    /** All in ms from the start of the page. */
    montree: number;
    corps: number;
    introPartie: number;
    introFinie: number;
    accueilContenu: number;
    accueilComplet: number;
    /** The first picture the page sends. */
    premiere: number;
    /** The longest time without one, from the first to 1 000 ms, then from the first to the home page + 300 ms. */
    trou1000: number;
    trouAccueil: number;
    trouOu: string;
    /** Programs prepared: before the app's code, up to the home page, to the end of the intro, at rest, down the page. */
    programmes: number[];
    /** The time the card's main thread spends on them, the same slices. */
    temps: number[];
    puce: string;
    descente: string;
    /** For the list: who asks for them. */
    taches: string[];
}

const SLICES = ['avant le code', 'jusqu’à l’Accueil', 'intro', 'repos', 'descente'];
export const slices = () => SLICES.join(' / ');

function readTrace(file: string, said: Record<string, never>): CardRead {
    const events = (
        JSON.parse(readFileSync(file, 'utf8')) as { traceEvents: TraceEvent[] }
    ).traceEvents;
    const starts = events.filter(
        ({ args, name }) =>
            name === 'navigationStart' &&
            /\/web\/(?:browser\/)?index\.html/.test(
                String(args?.data?.['documentLoaderURL'] ?? '')
            )
    );
    const start = starts.at(-1);
    if (!start) throw new Error('no start of the page in the trace');
    const at = (ts: number) => (ts - start.ts) / 1000;
    const processes = new Map<number, string>();
    const threads = new Map<string, string>();
    for (const { args, name, pid, tid } of events) {
        if (name === 'process_name') processes.set(pid, String(args?.['name']));
        if (name === 'thread_name')
            threads.set(`${pid}/${tid}`, String(args?.['name']));
    }
    const card = [...processes].find(([, name]) => /GPU/.test(name))?.[0];
    const mark = (name: string) => {
        const event = events.find((one) => one.name === name && one.ph !== 'E');
        return event ? at(event.ts) : NaN;
    };
    const times = said as unknown as {
        corps: number;
        origine: number;
        demarrage: Record<
            'introPartie' | 'introFinie' | 'accueilContenu' | 'accueilComplet',
            number | null
        >;
        heures: Record<string, number>;
        descente: number[];
        fenetre: string;
        puce: Record<string, string>;
    };
    const time = (name: keyof typeof times.demarrage) =>
        times.demarrage[name] ?? NaN;
    const edges = [
        -Infinity,
        times.corps,
        time('accueilContenu') + 300,
        Math.max(time('introFinie'), time('accueilContenu') + 300) + 100,
        mark('carte-descente'),
        Infinity,
    ];
    const slice = (ms: number) => {
        let n = 0;
        while (n < 4 && ms >= edges[n + 1]) n++;
        return n;
    };
    const misses = events.filter(
        ({ name, ph, pid }) => pid === card && name === 'cache_miss' && ph !== 'E'
    );
    const programmes = [0, 0, 0, 0, 0];
    for (const { ts } of misses) programmes[slice(at(ts))]++;
    const temps = [0, 0, 0, 0, 0];
    for (const { dur, name, pid, ts } of events)
        if (pid === card && name === 'shader_compile')
            temps[slice(at(ts))] += (dur ?? 0) / 1000;

    const draws = events
        .filter(
            ({ name, pid, ts }) =>
                pid === start.pid && name === 'DrawFrame' && at(ts) >= 0
        )
        .map(({ ts }) => at(ts))
        .sort((a, b) => a - b);
    const hole = (until: number) => {
        // The hole still open at the end counts: a picture that never came is not a good one.
        const seen = [...draws.filter((ms) => ms < until), until];
        let longest = [NaN, NaN];
        for (let i = 1; i < seen.length; i++)
            if (!(seen[i] - seen[i - 1] <= longest[1] - longest[0]))
                longest = [seen[i - 1], seen[i]];
        return longest;
    };
    const [from, to] = hole(1000);
    const [from2, to2] = hole(time('accueilContenu') + 300);

    // The tasks of the card's main thread that prepared something, with the names of what they drew.
    const main = [...threads].find(
        ([key, name]) => key.startsWith(`${card}/`) && name === 'CrGpuMain'
    )?.[0];
    const own = events
        .filter(
            ({ dur, ph, pid, tid }) =>
                ph === 'X' && dur !== undefined && `${pid}/${tid}` === main
        )
        .sort((a, b) => a.ts - b.ts || (b.dur ?? 0) - (a.dur ?? 0));
    const tasks: { end: number; from: number; inside: TraceEvent[] }[] = [];
    for (const event of own) {
        const last = tasks.at(-1);
        if (last && event.ts < last.end) last.inside.push(event);
        else
            tasks.push({
                end: event.ts + (event.dur ?? 0),
                from: event.ts,
                inside: [event],
            });
    }
    const taches = tasks
        .map((task) => ({
            ...task,
            missed: task.inside.filter(({ name }) => name === 'cache_miss')
                .length,
        }))
        .filter(({ missed }) => missed > 0)
        .map(({ end, from: begun, inside, missed }) => {
            const drawn = new Map<string, number>();
            for (const { args, name } of inside) {
                if (!/^SurfaceDrawContext::draw|^SurfaceFillContext::|GaussianBlur/.test(name))
                    continue;
                const said = name.replace(/^Surface(Draw|Fill)Context::/, '');
                const key =
                    name === 'GaussianBlur'
                        ? `flou ${Number(args?.['sigmaX']).toFixed(1)}`
                        : said;
                drawn.set(key, (drawn.get(key) ?? 0) + 1);
            }
            const screen = inside.some(({ name }) =>
                /SkiaOutputSurfaceImplOnGpu/.test(name)
            );
            return `${at(begun).toFixed(0)} ms, ${((end - begun) / 1000).toFixed(0)} long, ${missed} prog., ${screen ? 'écran' : 'page'} : ${[...drawn].map(([name, n]) => `${name} ${n}`).join(', ')}`;
        });

    return {
        montree: (times.heures['montree'] ?? NaN) - times.origine,
        corps: times.corps,
        introPartie: time('introPartie'),
        introFinie: time('introFinie'),
        accueilContenu: time('accueilContenu'),
        accueilComplet: time('accueilComplet'),
        premiere: draws[0] ?? NaN,
        trou1000: to - from,
        trouAccueil: to2 - from2,
        trouOu: `${from2?.toFixed(0)}-${to2?.toFixed(0)}`,
        programmes,
        temps,
        puce: `compositing ${times.puce['gpu_compositing']}, raster ${times.puce['rasterization']}, ${times.fenetre}`,
        descente: times.descente.join('-'),
        taches,
    };
}

export interface Launch {
    /** The window shown as soon as the page is there (V1). */
    tot: boolean;
    /** What is drawn over the splash's background (V2). */
    ajout?: string;
    categories?: string[];
    /** Where to keep the picture of the end. */
    image?: string;
}

/** One launch, on a fresh copy of the profile. */
export async function launchCard(
    template: string,
    dataDir: string,
    { ajout = '', categories = LIGHT, image, tot }: Launch
): Promise<CardRead> {
    rmSync(dataDir, {
        force: true,
        maxRetries: 40,
        recursive: true,
        retryDelay: 250,
    });
    cpSync(template, dataDir, { recursive: true });
    const out = `${dataDir}-lu`;
    for (const end of ['.json', '.png', '.trace.json'])
        rmSync(out + end, { force: true });
    setPage(ajout);
    const app = spawn(
        ELECTRON,
        buildElectronLaunchArgs([
            '-r',
            join(__dirname, 'carte-temoin.cjs'),
            ...CARD,
        ]),
        {
            cwd: workspaceRoot,
            env: {
                ...buildElectronLaunchEnvironment(dataDir),
                AURORA_CARTE_CATEGORIES: categories.join(','),
                AURORA_CARTE_SORTIE: out,
                AURORA_CARTE_TOT: tot ? '1' : '',
                IPTVNATOR_E2E_INTRO: 'play',
            },
            stdio: 'ignore',
        }
    );
    const exited = new Promise<void>((done) => app.once('exit', () => done()));
    await Promise.race([exited, pause(75_000)]);
    if (app.exitCode === null && app.pid)
        spawnSync('taskkill', ['/F', '/T', '/PID', String(app.pid)]);
    if (!existsSync(`${out}.json`)) throw new Error('the app said nothing');
    const said = JSON.parse(readFileSync(`${out}.json`, 'utf8'));
    if (said.erreur) throw new Error(said.erreur);
    if (image) copyFileSync(`${out}.png`, image);
    try {
        return readTrace(`${out}.trace.json`, said);
    } finally {
        rmSync(`${out}.trace.json`, { force: true });
    }
}
