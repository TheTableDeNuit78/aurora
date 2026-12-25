import type { APIRequestContext, Browser, CDPSession, Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import {
    announce,
    makeProfile,
    PROBE,
    servePortal,
    type Step,
    type Suite,
    WEB,
    withApp,
} from './ab-gestes';
import {
    resetMockServers,
    test,
    workspaceRoot,
} from './electron-test-fixtures';

// ---------------------------------------------------------------------------
// THROWAWAY (window 3, Dec 25): never on master. The same gestures as
// ab-gestes.ts, one version only, with Chrome's processor profile and trace
// around each: where their time goes, in the names of our own code (the page
// is the production one, built with its source maps).
// ---------------------------------------------------------------------------

const LAST_ROUND_ENDS_MS = 16.5 * 60_000;
/** GitHub keeps ten notices a step; the runner says one of its own. */
const NOTICES = 8;
const PLACE = 3800;

/** What this machine's trace records on top: the price of each selector. */
const extra: string[] = [];
/** The trace alone: the processor profile doubles the times (260 ms against 104). */
let light = false;
const NO_PROFILE = {
    nodes: [
        {
            id: 1,
            callFrame: {
                functionName: '(root)',
                url: '',
                lineNumber: -1,
                columnNumber: -1,
            },
        },
    ],
    samples: [],
    timeDeltas: [],
    startTime: 0,
    endTime: 0,
};

interface Version {
    nom: string;
    selecteurs: boolean;
    /** The functions the exe names ahead, named here too. */
    fonctions: boolean;
    /** The trace alone, no processor profile. */
    leger: boolean;
    /** Its files; null: the file does not exist in it. */
    files: Record<string, string | null>;
}
interface Played {
    geste?: string;
    prepare?: unknown;
}
interface Reader {
    MARQUE: string;
    origines(web: string): unknown;
    resumer(gesture: Record<string, unknown>): unknown;
    dire(title: string, launches: unknown[]): string;
    comparer(title: string, first: unknown[], second: unknown[]): string;
}

/** Called from a test() of the e2e file itself: GitHub files a test under the file that declares it. */
export async function profileGestures(
    name: string,
    machine: number,
    dataDir: string,
    request: APIRequestContext
): Promise<void> {
    test.setTimeout(19 * 60_000);
    const started = Date.now();
    const seconds = () => Math.round((Date.now() - started) / 1000);
    const suite = (
        require(join(PROBE, 'ab-suites.cjs')) as Record<string, Suite>
    )[name];
    const { jouer, TEMOIN } = require(
        join(PROBE, 'measure-gestes.cjs')
    ) as {
        TEMOIN: Played;
        jouer: (
            page: Page,
            steps: unknown[],
            said: Step[],
            output: string,
            profile: string
        ) => Promise<void>;
    };
    const reader = require(join(PROBE, 'ab-profil.cjs')) as Reader;
    const profile = join(dataDir, 'profil-essai');
    const template = join(dataDir, 'modele');
    const copy = (from: string, to: string) => {
        rmSync(to, {
            force: true,
            maxRetries: 40,
            recursive: true,
            retryDelay: 250,
        });
        cpSync(from, to, { recursive: true });
    };
    const read = new Map<string, unknown[]>();
    const trouble = new Map<string, number>();
    const say = (text: string) =>
        trouble.set(text, (trouble.get(text) ?? 0) + 1);
    let stage = 'the portal';
    const { origin, server } = await servePortal(suite.etranger);

    try {
        stage = 'the profile';
        await resetMockServers(request, ['xtream']);
        const counts = await makeProfile(profile, suite, origin);
        const profileDone = seconds();

        stage = 'the version';
        const { variantes } = JSON.parse(
            readFileSync(join(__dirname, 'ab-gestes-avant.json'), 'utf8')
        ) as { variantes: Version[] };
        const version = variantes[machine - 1];
        for (const [file, content] of Object.entries(version.files)) {
            const path = join(workspaceRoot, file);
            if (content === null) rmSync(path);
            else writeFileSync(path, content);
        }
        light = version.leger;
        if (version.selecteurs)
            extra.push(
                'disabled-by-default-blink.debug',
                'disabled-by-default-devtools.timeline.invalidationTracking'
            );

        stage = 'the build';
        execFileSync(
            'pnpm nx run web:build:production --excludeTaskDependencies --output-style=static --sourceMap=true',
            [],
            { cwd: workspaceRoot, shell: true, stdio: 'inherit' }
        );
        // The page as the exe carries it: without it, the profile counts code
        // the exe has compiled ahead (electron-before-pack.cjs).
        const packing = join(
            workspaceRoot,
            'tools/packaging/electron-before-pack.cjs'
        );
        const named = version.fonctions
            ? (
                  createRequire(packing)(packing) as {
                      hintScreens: (folder: string) => { functions: number };
                  }
              ).hintScreens(WEB).functions
            : 0;
        const origins = reader.origines(WEB);
        const buildDone = seconds();

        stage = 'the first launch';
        let port = 9400;
        await withApp(profile, ++port, async () => undefined);
        copy(profile, template);

        stage = 'the rounds';
        let rounds = 0;
        let longest = 0;
        while (Date.now() - started + longest < LAST_ROUND_ENDS_MS) {
            const roundStarted = Date.now();
            const said: Step[] = [];
            copy(template, profile);
            try {
                await withApp(profile, ++port, (page) =>
                    jouer(
                        page,
                        around(suite.etapes, TEMOIN, reader, (gesture) => {
                            const step = said.at(-1);
                            if (step?.ecran !== gesture.name) return;
                            if (typeof step.contenu !== 'number') return;
                            const key = `${gesture.name}, tour ${step.tour}`;
                            read.set(key, [
                                ...(read.get(key) ?? []),
                                reader.resumer({
                                    apresImage: step.apresImage,
                                    complet: step.complet,
                                    contenu: step.contenu,
                                    origine: origins,
                                    profil: gesture.profile,
                                    trace: gesture.trace,
                                }),
                            ]);
                        }),
                        said,
                        test.info().outputPath('ab.json'),
                        profile
                    )
                );
            } catch (error) {
                say((error as Error).message);
            }
            for (const { ecran, erreur, passe } of said)
                if (erreur || passe) say(`${ecran}: ${erreur ?? passe}`);
            rounds++;
            longest = Math.max(longest, Date.now() - roundStarted);
        }

        const text = [
            `${name} ; version « ${version.nom} » ; ${named} fonctions préparées ; machine ${machine} ; ${rounds} tours, ${Math.round(longest / 1000)} s le plus long ; profil ${profileDone} s, bâtir ${buildDone - profileDone} s, tout ${seconds()} s ; ${counts}`,
            `ratés : ${[...trouble].map(([what, n]) => `${n} x ${what.slice(0, 300)}`).join(' ; ') || 'aucun'}`,
            ...[...read].map(([title, launches]) =>
                // The room is short: only this gesture is read whole.
                title.startsWith('films-ouvrir')
                    ? reader.dire(title, launches)
                    : reader.dire(title, launches).split('\n').slice(0, 3).join('\n')
            ),
            reader.comparer(
                'films-ouvrir-souris',
                read.get('films-ouvrir-souris, tour 1') ?? [],
                read.get('films-ouvrir-souris, tour 2') ?? []
            ),
        ].join('\n');
        const packed = gzipSync(text, { level: 9 }).toString('base64');
        const parts = Math.ceil(packed.length / PLACE);
        for (let i = 0; i < Math.min(parts, NOTICES); i++)
            announce(
                `PROFIL ${name} ${machine} ${i + 1}/${parts}`,
                packed.slice(i * PLACE, (i + 1) * PLACE)
            );
    } catch (error) {
        announce(
            `PROFIL ${name} ${machine} panne`,
            `${stage}, ${seconds()} s : ${((error as Error).stack ?? String(error)).slice(0, 2500)}`
        );
        throw error;
    } finally {
        server.closeAllConnections();
        server.close();
    }
}

/** The steps, a profile and a trace started before each gesture, read after. */
function around(
    steps: readonly Played[],
    witness: Played,
    reader: Reader,
    use: (gesture: { name: string; profile: unknown; trace: unknown[] }) => void
): Played[] {
    let session: CDPSession;
    let browser: Browser;
    const start = async (page: Page) => {
        const owner = page.context().browser();
        if (!owner) throw new Error('no browser behind the page');
        browser = owner;
        session = await page.context().newCDPSession(page);
        await page.evaluate((mark) => {
            for (const type of ['click', 'keydown'])
                addEventListener(type, () => performance.mark(mark), {
                    capture: true,
                    once: true,
                });
        }, reader.MARQUE);
        if (!light) {
            await session.send('Profiler.enable');
            await session.send('Profiler.setSamplingInterval', {
                interval: 200,
            });
        }
        await browser.startTracing(page, {
            categories: [
                '-*',
                'blink.user_timing',
                'devtools.timeline',
                'disabled-by-default-devtools.timeline',
                light
                    ? 'disabled-by-default-v8.compile'
                    : 'disabled-by-default-devtools.timeline.stack',
                'toplevel',
                ...extra,
            ],
        });
        if (!light) await session.send('Profiler.start');
    };
    const stop = (name: string) => async () => {
        const { profile } = light
            ? { profile: NO_PROFILE }
            : await session.send('Profiler.stop');
        const { traceEvents } = JSON.parse(
            (await browser.stopTracing()).toString('utf8')
        ) as { traceEvents: unknown[] };
        await session.detach();
        use({ name, profile, trace: traceEvents });
    };
    return steps.flatMap((step) =>
        step.geste && step.geste !== witness.geste
            ? [{ prepare: start }, step, { prepare: stop(step.geste) }]
            : [step]
    );
}
