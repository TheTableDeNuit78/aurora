import { spawn, spawnSync } from 'node:child_process';
import {
    cpSync,
    existsSync,
    mkdirSync,
    readFileSync,
    readdirSync,
    renameSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { basename, join, relative } from 'node:path';
import { expect, test, workspaceRoot } from './electron-test-fixtures';

// ---------------------------------------------------------------------------
// V1 (C731 A; Hugo, 28 Dec 2026 at 18:57: « go le faire pour liberer ici »):
// the speed essays of Direct, before against after, on one GitHub machine.
// Never committed: put on the judged commit by faire-patch.cjs, under three
// names, one machine each:
//   ab-direct-liste.e2e.ts         aurora-live-list-speed (six launches a run)
//   ab-direct-joue-normal.e2e.ts   aurora-live-playing-speed (two launches a
//   ab-direct-joue-reduit.e2e.ts   run), with, then without animations: both
//                                  took 36 min of the machine's 45 with
//                                  nothing to build and nothing slowed down
//
// Two builds of the app, the essay itself the same on both sides, played in
// turn. The essay judges no time here (its ceilings are those of Hugo's PC);
// ab-juge.mjs compares the two sides, by the rule of the nine benches
// (.github/scripts/aurora-petits.mjs, comparerGeste): a gesture went up if all
// its passes are above all those of before, by a tenth and 10 ms at least.
// ab-direct.json: { files, attendu }. No file: the same build on both sides.
// ---------------------------------------------------------------------------

type Side = 'avant' | 'apres';
const NAME = basename(__filename).replace(/^ab-direct-([\w-]+)\..*$/, '$1');
const [PART, MODE] = NAME.split('-') as [string, string | undefined];
const PARTS: Record<string, { spec: string; out: string; runs: number }> = {
    // three launches of each mode in a run, each on its own new profile
    liste: { spec: 'aurora-live-list-speed', out: 'liste-vitesse', runs: 3 },
    // its three rounds share a launch: one pass a run
    joue: { spec: 'aurora-live-playing-speed', out: 'direct-joue', runs: 7 },
};
const PLAN = JSON.parse(
    readFileSync(join(__dirname, 'ab-direct.json'), 'utf8')
) as { files: Record<string, string | null>; attendu: unknown };
const JUDGE = join(__dirname, 'ab-juge.mjs');
const TREES = join(workspaceRoot, 'dist/ab-direct');
const RESULTS = join(TREES, 'passages');
const BUILT: Record<string, string> = {
    web: join(workspaceRoot, 'dist/apps/web'),
    backend: join(workspaceRoot, 'dist/apps/electron-backend'),
};
/** No run starts after it: a run cut by the 45 min of the machine says nothing. */
const LAST_START_MS = 38 * 60_000;
const RUN_MS = 6 * 60_000;
const MISSED_AT_MOST = 3;
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** A program to its end, its output kept; killed with its children when late. */
function run(
    args: string[],
    options: { cwd: string; env?: NodeJS.ProcessEnv; ms: number }
): Promise<{ code: number | null; text: string }> {
    return new Promise((done) => {
        const child = spawn(process.execPath, args, {
            cwd: options.cwd,
            env: options.env ?? process.env,
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        let text = '';
        for (const stream of [child.stdout, child.stderr])
            stream.on('data', (part) => (text += String(part)));
        const late = setTimeout(() => {
            text += `\ncut after ${options.ms / 60_000} min`;
            if (process.platform === 'win32')
                spawnSync('taskkill', ['/F', '/T', '/PID', String(child.pid)]);
            else child.kill('SIGKILL');
        }, options.ms);
        child.on('close', (code) => {
            clearTimeout(late);
            done({ code, text });
        });
    });
}

/** The files as they were before; gives back what puts the commit's again. */
function goBack(): () => void {
    const after = Object.keys(PLAN.files).map((file) => {
        const path = join(workspaceRoot, file);
        return { content: existsSync(path) ? readFileSync(path) : null, path };
    });
    for (const [file, content] of Object.entries(PLAN.files)) {
        const path = join(workspaceRoot, file);
        if (content === null) rmSync(path);
        else writeFileSync(path, content);
    }
    return () => {
        for (const { content, path } of after)
            if (content === null) rmSync(path, { force: true });
            else writeFileSync(path, content);
    };
}

/**
 * Of the two modes of the essay, this machine plays its own; gives back what
 * puts the essay again. Both sides play the same essay.
 *
 * Its witness too: one run a round, rounded, was six numbers for a pass. A
 * gesture that is mostly a fixed wait (the previous channel, 330 ms) moves by a
 * sixth when it is slowed down on purpose, less than that witness did: run
 * 52373987230 saw 15 gestures of 19. Nine runs a round, not rounded, and each
 * one kept for the judge.
 */
function keepOneMode(): () => void {
    if (!MODE) return () => undefined;
    const path = join(
        workspaceRoot,
        `apps/electron-backend-e2e/src/${PARTS[PART].spec}.e2e.ts`
    );
    const whole = readFileSync(path, 'utf8');
    const both = "const MODES: readonly Mode[] = ['normal', 'reduit'];";
    const once = 'witnesses.push(await page.evaluate(runWitness));';
    const rounded = 'const witness = Math.round(median(witnesses) ?? 0);';
    const said = '{ verdict, temoin: witness, times, fallen, measured }';
    let own = whole;
    for (const [from, to] of [
        [both, `const MODES: readonly Mode[] = ['${MODE}'];`],
        [once, `for (let taken = 0; taken < 9; taken++) ${once}`],
        [rounded, 'const witness = median(witnesses) ?? 0;'],
        [said, said.replace('times', 'temoins: witnesses, times')],
    ]) {
        if (own.split(from).length !== 2)
            throw new Error(
                `${PARTS[PART].spec}: « ${from} » is not where it was`
            );
        own = own.replace(from, to);
    }
    writeFileSync(path, own);
    return () => writeFileSync(path, whole);
}

async function build(): Promise<void> {
    const { code, text } = await run(
        [
            join(workspaceRoot, 'node_modules/nx/dist/bin/nx.js'),
            'run',
            'electron-backend:build-e2e',
            '--output-style=static',
        ],
        { cwd: workspaceRoot, ms: 12 * 60_000 }
    );
    if (code !== 0)
        throw new Error(`the build of before: ${code}\n${text.slice(-1500)}`);
}

/** Windows may still hold a file of the app that has just closed. */
async function move(from: string, to: string): Promise<void> {
    for (let attempt = 1; ; attempt++) {
        try {
            renameSync(from, to);
            return;
        } catch (error) {
            if (attempt === 40) throw error;
            await pause(250);
        }
    }
}

/** One side's folders, put where the app is started from, or taken back. */
async function place(side: Side, inPlace: boolean): Promise<void> {
    for (const [part, folder] of Object.entries(BUILT)) {
        const kept = join(TREES, side, part);
        await (inPlace ? move(kept, folder) : move(folder, kept));
    }
}

function filesOf(folder: string): Map<string, string> {
    return new Map(
        readdirSync(folder, { recursive: true, withFileTypes: true })
            .filter((entry) => entry.isFile())
            .map((entry) => {
                const file = join(entry.parentPath, entry.name);
                return [
                    relative(folder, file),
                    readFileSync(file).toString('latin1'),
                ];
            })
    );
}

function differences(): number {
    const [a, b] = ['avant', 'apres'].map((s) => filesOf(join(TREES, s)));
    return [...new Set([...a.keys(), ...b.keys()])].filter(
        (file) => a.get(file) !== b.get(file)
    ).length;
}

/** One run of the essay, on servers of its own; null, or why it says nothing. */
async function play(name: string): Promise<string | null> {
    const env: NodeJS.ProcessEnv = {
        ...process.env,
        AURORA_E2E_SORTIE: join(RESULTS, name),
        AURORA_LISTE_VITESSE_MESURE_SEULE: '1',
        FORCE_COLOR: '0',
        // this test holds 3210 and 3211, and « CI » refuses a server already there
        MOCK_PORT: '3410',
        XTREAM_MOCK_PORT: '3411',
    };
    for (const own of [
        'TEST_WORKER_INDEX',
        'TEST_PARALLEL_INDEX',
        'PLAYWRIGHT_JSON_OUTPUT_FILE',
        'NODE_OPTIONS',
    ])
        delete env[own];
    const { spec, out } = PARTS[PART];
    const { code, text } = await run(
        [
            join(workspaceRoot, 'node_modules/@playwright/test/cli.js'),
            'test',
            '--config=playwright.config.ts',
            '--reporter=line',
            '--retries=0',
            // its own folder: Playwright empties it first, and this test's is beside
            `--output=${join(TREES, 'sorties')}`,
            `[\\\\/]${spec}\\.e2e\\.ts$`,
        ],
        {
            cwd: join(workspaceRoot, 'apps/electron-backend-e2e'),
            env,
            ms: RUN_MS,
        }
    );
    const file = join(RESULTS, `${name}-${out}.json`);
    if (!existsSync(file)) return `code ${code}, ${text.trim().slice(-400)}`;
    const read = spawnSync(process.execPath, [JUDGE, 'lire', NAME, file], {
        encoding: 'utf8',
    });
    if (read.status === 0) return null;
    // not kept: the judge reads every file of the folder
    rmSync(file);
    return `${read.stdout}${read.stderr}`.trim().slice(0, 400);
}

/** What GitHub shows on the run's page: the only way back for a number. */
function announce(title: string, text: string): void {
    const parts: string[] = [''];
    for (const line of text.split('\n')) {
        if (parts[parts.length - 1].length + line.length > 3400) parts.push('');
        parts[parts.length - 1] += `${line}\n`;
    }
    parts.forEach((part, at) => {
        const clean = part
            .trimEnd()
            .replaceAll('%', '%25')
            .replaceAll('\r', '')
            .replaceAll('\n', '%0A');
        console.log(
            `\n::notice title=${title} ${at + 1} sur ${parts.length}::${clean}`
        );
    });
}

/** What the judge must find: the same for every name, or one for each. */
function expected(): unknown {
    const { attendu } = PLAN;
    if (attendu === null || typeof attendu !== 'object') return attendu;
    const own = (attendu as Record<string, unknown>)[NAME];
    if (own === undefined) throw new Error(`nothing expected for ${NAME}`);
    return own;
}

test.describe('Direct, before against after, on this machine', () => {
    test(`says which gestures went up (${NAME})`, async () => {
        test.setTimeout(44 * 60_000);
        const wanted = expected();
        const { runs } = PARTS[PART];
        const started = Date.now();
        const seconds = () => Math.round((Date.now() - started) / 1000);
        rmSync(TREES, { force: true, recursive: true });
        mkdirSync(RESULTS, { recursive: true });
        const bothModes = keepOneMode();
        try {
            for (const [part, folder] of Object.entries(BUILT))
                cpSync(folder, join(TREES, 'apres', part), { recursive: true });
            const changes = Object.keys(PLAN.files).length > 0;
            if (changes) {
                const comeBack = goBack();
                try {
                    await build();
                } finally {
                    comeBack();
                }
            }
            mkdirSync(join(TREES, 'avant'), { recursive: true });
            await place('avant', false);
            const changed = differences();
            if (changes)
                expect(
                    changed,
                    'both sides are the same build'
                ).toBeGreaterThan(0);
            else expect(changed, 'not the same build').toBe(0);
            const built = seconds();

            const good: Record<Side, number> = { avant: 0, apres: 0 };
            const missed: string[] = [];
            const times: number[] = [];
            for (let turn = 1; good.avant < runs || good.apres < runs; turn++) {
                const order: Side[] =
                    turn % 2 ? ['avant', 'apres'] : ['apres', 'avant'];
                for (const side of order) {
                    if (good[side] === runs) continue;
                    expect(
                        missed.length <= MISSED_AT_MOST &&
                            Date.now() - started < LAST_START_MS,
                        `${good.avant} and ${good.apres} runs of ${runs} after ${seconds()} s ; missed: ${missed.join(' ; ') || 'none'}`
                    ).toBe(true);
                    const from = Date.now();
                    await place(side, true);
                    let why: string | null;
                    try {
                        why = await play(`${side}-${turn}`);
                    } finally {
                        await place(side, false);
                    }
                    times.push(Math.round((Date.now() - from) / 1000));
                    if (why === null) good[side]++;
                    else missed.push(`${side} ${turn}: ${why}`);
                }
            }

            const judged = spawnSync(
                process.execPath,
                [JUDGE, 'juger', NAME, RESULTS, JSON.stringify(wanted)],
                { encoding: 'utf8' }
            );
            const said = `${judged.stdout}${judged.stderr}`.trim();
            announce(`Direct ${NAME} - avant contre apres`, said);
            announce(
                `Direct ${NAME} - la machine`,
                `${changed} fichier(s) batis differents ; ${built} s pour batir, ${seconds()} s en tout ; un passage : ${times.join(', ')} s ; rates : ${missed.join(' ; ') || 'aucun'}`
            );
            expect(judged.status, said.slice(0, 1500)).toBe(0);
        } finally {
            bothModes();
            for (const [part, folder] of Object.entries(BUILT))
                if (
                    !existsSync(folder) &&
                    existsSync(join(TREES, 'apres', part))
                )
                    cpSync(join(TREES, 'apres', part), folder, {
                        recursive: true,
                    });
        }
    });
});
