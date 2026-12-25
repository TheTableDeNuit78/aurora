import type { APIRequestContext, Browser, CDPSession, Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { cpSync, rmSync } from 'node:fs';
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
const NOTICES = 7;
const PLACE = 3800;

interface Played {
    geste?: string;
    prepare?: unknown;
}
interface Reader {
    MARQUE: string;
    origines(web: string): unknown;
    resumer(gesture: Record<string, unknown>): unknown;
    dire(title: string, launches: unknown[]): string;
}

/** Called from a test() of the e2e file itself: GitHub files a test under the file that declares it. */
export async function profileGestures(
    name: string,
    machine: number,
    dataDir: string,
    request: APIRequestContext
): Promise<void> {
    test.setTimeout(40 * 60_000);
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

        stage = 'the build';
        execFileSync(
            'pnpm nx run web:build:production --excludeTaskDependencies --output-style=static --sourceMap=true',
            [],
            { cwd: workspaceRoot, shell: true, stdio: 'inherit' }
        );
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
                                    ecrits: gesture.writes,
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
            if (rounds === 1)
                announce(
                    `PROFIL ${name} ${machine} premier tour`,
                    `${Math.round(longest / 1000)} s, fini à ${seconds()} s ; ratés : ${[...trouble.keys()].map((what) => what.slice(0, 200)).join(' ; ') || 'aucun'}`
                );
        }

        const text = [
            `${name} ; machine ${machine} ; ${rounds} tours, ${Math.round(longest / 1000)} s le plus long ; profil ${profileDone} s, bâtir ${buildDone - profileDone} s, tout ${seconds()} s ; ${counts}`,
            `ratés : ${[...trouble].map(([what, n]) => `${n} x ${what.slice(0, 300)}`).join(' ; ') || 'aucun'}`,
            ...[...read].map(([title, launches]) =>
                reader.dire(title, launches)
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

/**
 * In the page, from the click on: each custom property written on a box of a
 * hundred elements or more, its value before and after. It restyles them all.
 */
function watchBigWrites(): void {
    const scope = window as unknown as {
        abWrites?: { ms: number; quoi: string }[];
        abClick?: number;
    };
    scope.abWrites?.splice(0);
    scope.abClick = undefined;
    for (const type of ['click', 'keydown'])
        addEventListener(type, () => (scope.abClick = performance.now()), {
            capture: true,
            once: true,
        });
    if (scope.abWrites) return;
    const said: { ms: number; quoi: string }[] = [];
    scope.abWrites = said;
    const owners = new WeakMap<object, Element>();
    const style = Object.getOwnPropertyDescriptor(
        HTMLElement.prototype,
        'style'
    );
    const read = style?.get;
    if (!style || !read) throw new Error('no style accessor to watch');
    Object.defineProperty(HTMLElement.prototype, 'style', {
        ...style,
        get(this: HTMLElement) {
            const own = read.call(this) as CSSStyleDeclaration;
            owners.set(own, this);
            return own;
        },
    });
    const write = CSSStyleDeclaration.prototype.setProperty;
    CSSStyleDeclaration.prototype.setProperty = function (name, value, how) {
        const box = owners.get(this);
        if (scope.abClick !== undefined && name.startsWith('--') && box) {
            const held = box.getElementsByTagName('*').length;
            const before = this.getPropertyValue(name);
            if (held >= 100 && before !== value)
                said.push({
                    ms: performance.now() - scope.abClick,
                    quoi: `${name} « ${before} » → « ${value} » sur ${box.localName}.${String(box.className).split(' ')[0]} (${Math.round(held / 50) * 50} éléments)`,
                });
        }
        return write.call(this, name, value, how);
    };
}

/** The steps, a profile and a trace started before each gesture, read after. */
function around(
    steps: readonly Played[],
    witness: Played,
    reader: Reader,
    use: (gesture: {
        name: string;
        profile: unknown;
        trace: unknown[];
        writes: unknown[];
    }) => void
): Played[] {
    let session: CDPSession;
    let browser: Browser;
    let shown: Page;
    const start = async (page: Page) => {
        const owner = page.context().browser();
        if (!owner) throw new Error('no browser behind the page');
        browser = owner;
        shown = page;
        session = await page.context().newCDPSession(page);
        await page.evaluate((mark) => {
            for (const type of ['click', 'keydown'])
                addEventListener(type, () => performance.mark(mark), {
                    capture: true,
                    once: true,
                });
        }, reader.MARQUE);
        await page.evaluate(watchBigWrites);
        await session.send('Profiler.enable');
        await session.send('Profiler.setSamplingInterval', { interval: 200 });
        await browser.startTracing(page, {
            categories: [
                '-*',
                'blink.user_timing',
                'devtools.timeline',
                'disabled-by-default-devtools.timeline',
                'disabled-by-default-devtools.timeline.stack',
                'toplevel',
            ],
        });
        await session.send('Profiler.start');
    };
    const stop = (name: string) => async () => {
        const { profile } = await session.send('Profiler.stop');
        const writes = await shown.evaluate(
            () =>
                (
                    window as unknown as { abWrites?: unknown[] }
                ).abWrites?.splice(0) ?? []
        );
        const { traceEvents } = JSON.parse(
            (await browser.stopTracing()).toString('utf8')
        ) as { traceEvents: unknown[] };
        await session.detach();
        use({ name, profile, trace: traceEvents, writes });
    };
    return steps.flatMap((step) =>
        step.geste && step.geste !== witness.geste
            ? [{ prepare: start }, step, { prepare: stop(step.geste) }]
            : [step]
    );
}
