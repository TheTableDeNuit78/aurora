// JETABLE (window 8, 24 Dec 2026): never on master. The gesture « recherche-rouvrir-ce-soir » of tools/aurora-speed/gestes-rouvrir.cjs, played whole:
// its real sowing in a real profile, the app opened on it, its real steps twice, by the real probe.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    buildM3uContent,
    closeElectronAppAndConfirmExit,
    createMutableTextServer,
    expect,
    importM3uPlaylistFromUrl,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import {
    holdIpcChannel,
    launchElectronWithChannelHolds,
} from './ipc-channel-hold';

const OUTILS = '../../../tools/aurora-speed';
interface Base {
    prepare(sql: string): { run(...values: unknown[]): unknown };
    close(): void;
}
const { DatabaseSync } = (
    process as unknown as { getBuiltinModule(id: string): unknown }
).getBuiltinModule('node:sqlite') as {
    DatabaseSync: new (path: string) => Base;
};
const PROGRAMMES = 'EPG_GET_PROGRAMS_FOR_CHANNELS';

interface Mesure {
    ecran: string;
    contenu: number | null;
    erreur?: string;
}
interface Etape {
    va?: string;
    prepare?: (page: Page) => Promise<void>;
    geste?: string;
}

const { aller, gesteDansLaPage } = require(`${OUTILS}/measure-gestes.cjs`) as {
    aller: (page: Page, etape: Etape) => Promise<void>;
    gesteDansLaPage: (etape: Etape) => Promise<Mesure>;
};
const serie = require(`${OUTILS}/gestes-rouvrir.cjs`) as Etape[];
const { semer } = require(`${OUTILS}/gestes-rouvrir-semer.cjs`) as {
    semer: (profil: string) => unknown;
};

/** One film and one series kept by TMDB, which the made-up downloads need. */
function garderDeuxFiches(profil: string): void {
    const db = new DatabaseSync(join(profil, 'databases', 'iptvnator.db'));
    const poser = db.prepare(
        "INSERT INTO tmdb_metadata (media_type, lookup_key, language, tmdb_id, payload) VALUES (?, ?, 'fr-FR', ?, ?)"
    );
    const fiche = { overview: 'Un résumé.', poster_path: '/a.jpg' };
    poser.run(
        'movie',
        'id:1',
        1,
        JSON.stringify({ ...fiche, id: 1, title: 'Un film' })
    );
    poser.run(
        'tv',
        'id:2',
        2,
        JSON.stringify({
            ...fiche,
            id: 2,
            name: 'Une série',
            number_of_seasons: 1,
        })
    );
    db.close();
}

test('@electron @epg @xtream the gesture « recherche-rouvrir-ce-soir »: the evening is there before the guide answers', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(300_000);
    await resetMockServers(request, ['xtream']);
    const profil = join(dataDir, 'profil-essai');
    mkdirSync(profil, { recursive: true });
    const liste = await createMutableTextServer(
        buildM3uContent([
            {
                name: 'FR - UNE CHAÎNE',
                groupTitle: 'Un groupe',
                url: 'https://example.com/live/une.m3u8',
            },
        ]),
        {
            contentType: 'application/x-mpegurl; charset=utf-8',
            resourcePath: '/geste.m3u',
        }
    );
    try {
        const avant = await launchElectronApp(profil);
        await importM3uPlaylistFromUrl(avant.mainWindow, liste.resourceUrl);
        await addXtreamPortal(avant.mainWindow);
        await waitForXtreamWorkspaceReady(avant.mainWindow);
        await closeElectronAppAndConfirmExit(avant);
        garderDeuxFiches(profil);
        semer(profil);

        const app = await launchElectronWithChannelHolds(profil, [PROGRAMMES]);
        const page = app.mainWindow;
        const mesures: Mesure[] = [];
        try {
            await page.setViewportSize({ width: 1264, height: 681 });
            // The account last open, as in the series; the M3U list comes after.
            await expect(page.getByTestId('bar-tab-movies')).toBeVisible();
            const la = serie.findIndex(
                ({ geste }) => geste === 'recherche-rouvrir-ce-soir'
            );
            const jouer = async (etapes: Etape[]) => {
                for (const etape of etapes) {
                    if (etape.va) await aller(page, etape);
                    else if (etape.prepare) await etape.prepare(page);
                    else if (etape !== serie[la])
                        mesures.push(
                            await page.evaluate(gesteDansLaPage, etape)
                        );
                    else {
                        const guide = await holdIpcChannel(app, PROGRAMMES);
                        mesures.push(
                            await page.evaluate(gesteDansLaPage, etape)
                        );
                        await guide.waitUntilHeld();
                        await guide.release();
                    }
                    await page.waitForTimeout(700);
                }
            };
            const montrer = async (nom: string) => {
                await page.evaluate(
                    (dit) => {
                        document.getElementById('mesures')?.remove();
                        const place = document.createElement('pre');
                        place.id = 'mesures';
                        place.textContent = dit;
                        place.style.cssText =
                            'position:fixed;left:0;bottom:0;z-index:99999;margin:0;padding:8px;background:#fff;color:#000;font:13px monospace;pointer-events:none';
                        document.body.append(place);
                    },
                    mesures.map((m) => JSON.stringify(m)).join('\n')
                );
                await page.screenshot({
                    path: test.info().outputPath(nom),
                });
                await page.evaluate(() =>
                    document.getElementById('mesures')?.remove()
                );
            };
            for (const tour of [1, 2]) {
                await jouer(serie.slice(la - 6, la + 1));
                await montrer(`geste-ce-soir-${tour}.png`);
            }
            expect(mesures.map(({ erreur }) => erreur)).toEqual([
                undefined,
                undefined,
            ]);
            // The gestures after it, untouched by it.
            await jouer(serie.slice(la + 1));
            await montrer('geste-m3u.png');
            expect(
                mesures.slice(2).map(({ ecran, erreur }) => [ecran, erreur])
            ).toEqual([
                ['m3u-retour-emission', undefined],
                ['m3u-retour-logo', undefined],
            ]);
        } finally {
            await closeElectronAppAndConfirmExit(app);
        }
    } finally {
        await liste.close();
    }
});
