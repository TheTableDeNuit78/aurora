import type { APIRequestContext, Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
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
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { WEB, announce, makeProfile, servePortal, withApp } from './ab-gestes';
import {
    resetMockServers,
    test,
    workspaceRoot,
} from './electron-test-fixtures';

// ---------------------------------------------------------------------------
// THROWAWAY (window 5, Dec 25, 2026): never on master. The witness of « Series
// first » (tools/aurora-speed/measure.cjs, MESURE_SERIES_D_ABORD=1) in the page
// of five hours of Dec 22, on one machine, the engine of the evening for all:
//   M 09:00 ; N 12:27 ; P 17:57 ; V 20:49 ; S 21:43 ; Z a copy of S.
// One launch: Series, Live, SERIES (the witness: the first return, as on the
// PC), Live, Series (one more return, kept apart). Nothing is judged here.
// ---------------------------------------------------------------------------

const VERSIONS = ['M', 'N', 'P', 'V', 'S', 'Z'] as const;
type Version = (typeof VERSIONS)[number];
const OLDER = ['M', 'N', 'P', 'V'] as const;
const LAST_ROUND_ENDS_MS = 26 * 60_000;
/** The calm between two clicks (measure.cjs). */
const CALM_MS = 2000;
const KEPT = join(workspaceRoot, 'dist/ab-versions');

interface Step {
    contenu: number | null;
    complet: number | null;
    apresImage?: number | null;
    erreur?: string;
}
type Launch = Record<'series1' | 'direct1' | 'temoin' | 'series3', Step>;

/** Each older version against S: its files by content; null: not there yet. */
interface Older {
    blobs: Record<string, string>;
    versions: Record<(typeof OLDER)[number], Record<string, string | null>>;
}

const { etapeDansLaPage } = require(
    join(workspaceRoot, 'tools/aurora-speed-ab/etape.cjs')
) as {
    etapeDansLaPage: (asked: { ecran: string; cible: string }) => Promise<Step>;
};

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

function buildPage(): void {
    execFileSync(
        'pnpm nx run web:build:production --excludeTaskDependencies --output-style=static',
        [],
        { cwd: workspaceRoot, shell: true, stdio: 'inherit' }
    );
}

/** The files of an older version in place; gives back what undoes it. */
function goBack(
    files: Record<string, string | null>,
    blobs: Record<string, string>
): () => void {
    const evening = Object.keys(files).map((file) => {
        const path = join(workspaceRoot, file);
        return { content: existsSync(path) ? readFileSync(path) : null, path };
    });
    for (const [file, blob] of Object.entries(files)) {
        const path = join(workspaceRoot, file);
        if (blob === null) rmSync(path, { force: true });
        else {
            mkdirSync(join(path, '..'), { recursive: true });
            writeFileSync(path, blobs[blob]);
        }
    }
    return () => {
        for (const { content, path } of evening)
            if (content === null) rmSync(path, { force: true });
            else {
                mkdirSync(join(path, '..'), { recursive: true });
                writeFileSync(path, content);
            }
    };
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

const scripts = (folder: string) =>
    readdirSync(folder)
        .filter((file) => file.endsWith('.js'))
        .sort()
        .join(' ');

/** Called from a test() of the e2e file itself: GitHub files a test under the file that declares it. */
export async function compareVersions(
    machine: number,
    dataDir: string,
    request: APIRequestContext
): Promise<void> {
    test.setTimeout(33 * 60_000);
    const started = Date.now();
    const seconds = () => Math.round((Date.now() - started) / 1000);
    const older = JSON.parse(
        readFileSync(join(__dirname, 'ab-versions.json'), 'utf8')
    ) as Older;
    const read = Object.fromEntries(
        VERSIONS.map((version) => [version, [] as Launch[]])
    ) as Record<Version, Launch[]>;
    const trouble = new Map<string, number>();
    const say = (text: string) =>
        trouble.set(text, (trouble.get(text) ?? 0) + 1);
    const profileOf = (version: Version) => join(dataDir, `profil-${version}`);
    const pageOf = (version: Version) => join(KEPT, version);
    const { origin, server } = await servePortal();
    let stage = 'the profile';
    let port = 9500;
    let view = '';

    const step = async (page: Page, ecran: 'series' | 'direct') => {
        const result = await page.evaluate(etapeDansLaPage, {
            ecran,
            cible: ecran === 'series' ? '/series$' : '/live$',
        });
        await pause(CALM_MS);
        return result;
    };
    const launch = async (version: Version, image?: string) => {
        const steps: Launch[] = [];
        await move(pageOf(version), WEB);
        try {
            await withApp(profileOf(version), ++port, async (page) => {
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
                const series1 = await step(page, 'series');
                const direct1 = await step(page, 'direct');
                const temoin = await step(page, 'series');
                if (image)
                    await page.screenshot({
                        path: test.info().outputPath(image),
                    });
                await step(page, 'direct');
                const series3 = await step(page, 'series');
                steps.push({ series1, direct1, temoin, series3 });
            });
        } finally {
            await move(WEB, pageOf(version));
        }
        return steps[0];
    };

    try {
        await resetMockServers(request, ['xtream']);
        const counts = await makeProfile(
            join(dataDir, 'profil-essai'),
            { compte: 'performance', etapes: [] },
            origin
        );
        for (const version of VERSIONS)
            cpSync(join(dataDir, 'profil-essai'), profileOf(version), {
                recursive: true,
            });
        const profileDone = seconds();

        stage = 'the pages';
        rmSync(KEPT, { force: true, recursive: true });
        mkdirSync(KEPT, { recursive: true });
        buildPage();
        cpSync(WEB, pageOf('Z'), { recursive: true });
        await move(WEB, pageOf('S'));
        for (const version of OLDER) {
            stage = `the page of ${version}`;
            const comeBack = goBack(older.versions[version], older.blobs);
            try {
                buildPage();
            } finally {
                comeBack();
            }
            await move(WEB, pageOf(version));
        }
        const pages = VERSIONS.map((version) => scripts(pageOf(version)));
        if (new Set(pages.slice(0, 5)).size < 5)
            throw new Error('two versions are the same page');
        if (pages[4] !== pages[5]) throw new Error('Z is not S');
        const buildDone = seconds();

        stage = 'the first launch of each version';
        for (const version of VERSIONS)
            await launch(
                version,
                machine === 1 && (version === 'M' || version === 'S')
                    ? `ab-versions-${version}.png`
                    : undefined
            );

        stage = 'the rounds';
        let rounds = 0;
        let longest = 150_000;
        while (Date.now() - started + longest < LAST_ROUND_ENDS_MS) {
            const roundStarted = Date.now();
            const from = (machine + rounds) % VERSIONS.length;
            const order = VERSIONS.map(
                (_, i) => VERSIONS[(from + i) % VERSIONS.length]
            );
            if (rounds % 2) order.reverse();
            for (const version of order) {
                try {
                    const steps = await launch(version);
                    if (!steps) throw new Error('no steps');
                    for (const [name, { contenu, erreur }] of Object.entries(
                        steps
                    ))
                        if (contenu === null || erreur)
                            say(`${version} ${name} : ${erreur ?? 'jamais vu'}`);
                    read[version].push(steps);
                } catch (error) {
                    say(`${version} : ${(error as Error).message}`);
                }
            }
            rounds++;
            longest = Math.max(
                rounds === 1 ? 0 : longest,
                Date.now() - roundStarted
            );
        }

        const title = `VERSIONS ${machine}`;
        const table = (step: keyof Launch, time: keyof Step) =>
            announce(
                `${title} ${step}-${time}`,
                VERSIONS.map(
                    (version) =>
                        `${version} ${read[version].map((one) => (one[step].erreur ? '-' : (one[step][time] ?? '-'))).join(' ')}`
                ).join('\n')
            );
        table('temoin', 'contenu');
        table('temoin', 'complet');
        table('temoin', 'apresImage');
        table('series3', 'contenu');
        table('series1', 'contenu');
        table('direct1', 'contenu');
        announce(
            `${title} machine`,
            [
                `${rounds} tours, ${Math.round(longest / 1000)} s le plus long ; profil ${profileDone} s, bâtir ${buildDone - profileDone} s, tout ${seconds()} s ; ${availableParallelism()} cœurs ; page ${view}`,
                counts,
            ].join('\n')
        );
        announce(
            `${title} rates`,
            [...trouble]
                .map(([text, n]) => `${n} x ${text.slice(0, 300)}`)
                .join('\n') || 'aucun'
        );
        const lost = VERSIONS.filter((version) => !read[version].length);
        if (lost.length) throw new Error(`never read: ${lost.join(', ')}`);
    } catch (error) {
        announce(
            `VERSIONS ${machine} panne`,
            `${stage}, ${seconds()} s : ${((error as Error).stack ?? String(error)).slice(0, 2500)}`
        );
        throw error;
    } finally {
        server.closeAllConnections();
        server.close();
    }
}
