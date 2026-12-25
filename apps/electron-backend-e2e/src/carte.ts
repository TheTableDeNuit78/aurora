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
import { type CardRead, readTrace } from './carte-lire';

export { type CardRead, median, slices } from './carte-lire';

export const WEB = join(workspaceRoot, 'dist/apps/web');
const SOURCE = join(workspaceRoot, 'apps/web/src');
const ELECTRON = join(workspaceRoot, 'node_modules/electron/dist/electron.exe');
/** GitHub's machines have no graphics card: Windows' own software one (WARP) stands for it, behind the same ANGLE and the same HLSL compiler. */
const CARD = [
    '--ignore-gpu-blocklist',
    '--enable-gpu-rasterization',
    '--use-angle=d3d11-warp',
    // GitHub's Windows asks for less motion: the intro would not play.
    '--force-prefers-no-reduced-motion',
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
    const splash = "        requestAnimationFrame(() => {\n            document.getElementById('initial-splash')?.remove();\n        });\n";
    const clocked = readFileSync(main, 'utf8');
    if (clocked.split(splash).length !== 2)
        throw new Error('main.ts: the splash does not go where expected');
    writeFileSync(
        main,
        clocked.replace(splash, () => "        const dropSplash = () =>\n            requestAnimationFrame(() => {\n                document.getElementById('initial-splash')?.remove();\n            });\n        if (document.documentElement.dataset['attend'])\n            void Promise.resolve(startupIntro).then(() =>\n                document.querySelector('.aurora-intro')\n                    ? document.getElementById('initial-splash')?.remove()\n                    : dropSplash()\n            );\n        else dropSplash();\n")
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
function setPage(added: string, waits: boolean): void {
    const whole = readFileSync(join(WEB, 'index-sans.html'), 'utf8');
    if (!whole.includes('<html')) throw new Error('index.html: no <html');
    const kept = waits ? whole.replace('<html', '<html data-attend="1"') : whole;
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

export interface Launch {
    /** The window shown as soon as the page is there (V1), or as soon as it is created (VC). */
    tot: boolean | 'creation';
    /** The splash stays until the intro covers the page (VCI). */
    attend?: boolean;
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
    { ajout = '', attend = false, categories = LIGHT, image, tot }: Launch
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
    setPage(ajout, attend);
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
                AURORA_CARTE_TOT: tot === 'creation' ? '2' : tot ? '1' : '',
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
