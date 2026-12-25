import type { APIRequestContext, Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { announce, makeProfile, servePortal, withApp } from './ab-gestes';
import {
    resetMockServers,
    test,
    workspaceRoot,
} from './electron-test-fixtures';

// ---------------------------------------------------------------------------
// THROWAWAY (window 5, Dec 25, 2026): never on master. The witness of « Series
// first » (tools/aurora-speed/measure.cjs, MESURE_SERIES_D_ABORD=1): Series
// opened again after Live, animations off, timed by that very probe. One build,
// five ways, chosen in the page before each pair of clicks:
//   A   today;          B   today again, for what the machine alone makes vary;
//   L   the posters still in memory are not marked at once (2e0f718133 undone);
//   T   every element has « transition: all 0.001ms » again (576c145707 undone);
//   LT  both undone: the app until Dec 22 in the morning.
// ---------------------------------------------------------------------------

const WAYS = ['A', 'B', 'L', 'T', 'LT'] as const;
type Way = (typeof WAYS)[number];
const TIMES = ['contenu', 'complet', 'apresImage'] as const;
const LAUNCHES = 4;
const LAST_ROUND_ENDS_MS = 17 * 60_000;
/** The calm between two clicks (measure.cjs). */
const CALM_MS = 2000;

interface Step {
    ecran: string;
    contenu: number | null;
    complet: number | null;
    apresImage?: number;
    erreur?: string;
}

const { etapeDansLaPage } = require(
    join(workspaceRoot, 'tools/aurora-speed-ab/etape.cjs')
) as {
    etapeDansLaPage: (asked: { ecran: string; cible: string }) => Promise<Step>;
};

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Said long before the clicks it is for: the whole page's style is then settled. */
const choose = (page: Page, way: Way) =>
    page.evaluate((asked) => {
        const held = window as unknown as {
            __abTemoin?: string;
            __abRemede?: CSSStyleSheet;
        };
        held.__abTemoin = asked;
        if (!held.__abRemede) {
            held.__abRemede = new CSSStyleSheet();
            held.__abRemede.replaceSync(
                '@media (prefers-reduced-motion: reduce) { *, *::before, *::after { transition-property: none; } }'
            );
        }
        document.adoptedStyleSheets = [
            ...document.adoptedStyleSheets.filter(
                (sheet) => sheet !== held.__abRemede
            ),
            ...(asked.includes('T') ? [] : [held.__abRemede]),
        ];
    }, way);

/** A visit that is not timed: do the ways really differ, and what starts then? */
function watchVisit(): Promise<string> {
    let transitions = 0;
    const counted = () => transitions++;
    document.addEventListener('transitionrun', counted, true);
    const link = [...document.querySelectorAll<HTMLElement>('nav a')].find(
        (a) =>
            /\/series$/.test(a.getAttribute('href') ?? '') &&
            a.getBoundingClientRect().width
    );
    const start = performance.now();
    let inserted: number | null = null;
    const observer = new MutationObserver(() => {
        if (
            inserted === null &&
            /\/series/.test(location.href) &&
            document.querySelector('app-grid-list mat-card')
        )
            inserted = Math.round(performance.now() - start);
    });
    observer.observe(document.body, { childList: true, subtree: true });
    const rule = getComputedStyle(document.body).transitionProperty;
    link?.click();
    return new Promise((done) => {
        let first = '';
        const frame = () => {
            const at = Math.round(performance.now() - start);
            if (
                !first &&
                /\/series/.test(location.href) &&
                document.querySelector('app-grid-list mat-card')
            )
                first = `${at} ms, ${document.querySelectorAll('app-grid-list mat-card').length} cartes, ${document.querySelectorAll('app-grid-list img.is-loaded').length} affiches marquées sur ${document.querySelectorAll('app-grid-list img').length}`;
            if (at < 1000) {
                requestAnimationFrame(frame);
                return;
            }
            observer.disconnect();
            document.removeEventListener('transitionrun', counted, true);
            done(
                `règle « ${rule} » ; cartes posées à ${inserted} ms ; 1re image ${first || 'jamais'} ; ${transitions} transitions parties en 1 s`
            );
        };
        requestAnimationFrame(frame);
    });
}

/** Called from a test() of the e2e file itself: GitHub files a test under the file that declares it. */
export async function compareWitness(
    machine: number,
    dataDir: string,
    request: APIRequestContext
): Promise<void> {
    test.setTimeout(30 * 60_000);
    const started = Date.now();
    const seconds = () => Math.round((Date.now() - started) / 1000);
    const profile = join(dataDir, 'profil-essai');
    const read = Object.fromEntries(
        WAYS.map((way) => [way, [] as Step[]])
    ) as Record<Way, Step[]>;
    const seen: string[] = [];
    const trouble = new Map<string, number>();
    const say = (text: string) =>
        trouble.set(text, (trouble.get(text) ?? 0) + 1);
    const { origin, server } = await servePortal();
    let stage = 'the profile';
    let port = 9500;
    let view = '';

    try {
        await resetMockServers(request, ['xtream']);
        const counts = await makeProfile(
            profile,
            { compte: 'performance', etapes: [] },
            origin
        );
        const profileDone = seconds();

        stage = 'the build';
        execFileSync(
            'pnpm nx run web:build:production --excludeTaskDependencies --output-style=static',
            [],
            { cwd: workspaceRoot, shell: true, stdio: 'inherit' }
        );
        const buildDone = seconds();

        stage = 'the rounds';
        const step = async (page: Page, ecran: 'series' | 'direct') => {
            const result = await page.evaluate(etapeDansLaPage, {
                ecran,
                cible: ecran === 'series' ? '/series$' : '/live$',
            });
            await pause(CALM_MS);
            return result;
        };
        const roundMs: number[] = [];
        let rounds = 0;
        for (let launch = 0; launch < LAUNCHES; launch++) {
            const left = LAST_ROUND_ENDS_MS - (Date.now() - started);
            const ends = Date.now() + left / (LAUNCHES - launch);
            await withApp(profile, ++port, async (page) => {
                // The window of the PC's measures (« vue » in their files).
                const session = await page.context().newCDPSession(page);
                await session.send('Emulation.setDeviceMetricsOverride', {
                    deviceScaleFactor: 1,
                    height: 681,
                    mobile: false,
                    width: 1264,
                });
                await pause(1000);
                view = await page.evaluate(
                    () =>
                        `${innerWidth}x${innerHeight} dpr ${devicePixelRatio}`
                );
                await choose(page, 'A');
                const first = await step(page, 'series');
                if (first.contenu === null || first.erreur)
                    throw new Error(`Series never opened: ${first.erreur}`);
                for (let own = 0; ; own++) {
                    const longest = Math.max(25_000, ...roundMs.slice(-3));
                    if (own && Date.now() + longest > ends) break;
                    const roundStarted = Date.now();
                    const from = (machine + rounds) % WAYS.length;
                    const order = WAYS.map(
                        (_, i) => WAYS[(from + i) % WAYS.length]
                    );
                    if (rounds % 2) order.reverse();
                    for (const way of order) {
                        await choose(page, way);
                        const live = await step(page, 'direct');
                        if (live.contenu === null || live.erreur)
                            say(`${way} Direct : ${live.erreur ?? 'jamais vu'}`);
                        const back = await step(page, 'series');
                        if (back.contenu === null || back.erreur)
                            say(`${way} Séries : ${back.erreur ?? 'jamais vu'}`);
                        else read[way].push(back);
                    }
                    rounds++;
                    roundMs.push(Date.now() - roundStarted);
                }
                if (launch < LAUNCHES - 1) return;
                for (const way of WAYS) {
                    await choose(page, way);
                    await step(page, 'direct');
                    seen.push(`${way} : ${await page.evaluate(watchVisit)}`);
                    await pause(CALM_MS);
                }
                await page.screenshot({
                    path: test.info().outputPath('ab-temoin-series.png'),
                });
            });
        }

        const title = `TEMOIN ${machine}`;
        for (const time of TIMES)
            announce(
                `${title} ${time}`,
                WAYS.map(
                    (way) =>
                        `${way} ${read[way].map((one) => one[time] ?? '-').join(' ')}`
                ).join('\n')
            );
        announce(`${title} vu`, seen.join('\n'));
        announce(
            `${title} machine`,
            [
                `${rounds} tours en ${LAUNCHES} lancements ; profil ${profileDone} s, bâtir ${buildDone - profileDone} s, tout ${seconds()} s ; ${availableParallelism()} cœurs ; page ${view}`,
                counts,
            ].join('\n')
        );
        announce(
            `${title} rates`,
            [...trouble]
                .map(([text, n]) => `${n} x ${text.slice(0, 300)}`)
                .join('\n') || 'aucun'
        );
        const lost = WAYS.filter((way) => !read[way].length);
        if (lost.length) throw new Error(`never read: ${lost.join(', ')}`);
    } catch (error) {
        announce(
            `TEMOIN ${machine} panne`,
            `${stage}, ${seconds()} s : ${((error as Error).stack ?? String(error)).slice(0, 2500)}`
        );
        throw error;
    } finally {
        server.closeAllConnections();
        server.close();
    }
}
