import type { Page } from '@playwright/test';

/** L'écran de chargement du compte, ou ce qui tient sa place. */
const ECRAN = '.aurora-loading, .aurora-loading-placeholder';

/**
 * L'import du compte fini : son écran de chargement absent 2 s de suite. Il
 * s'ouvre 450 ms après le début d'un import plus long et reste 1,4 s au
 * moins (`aurora-loading-screen.ts`) : une seule absence ne dit rien. La
 * page compte elle-même depuis quand il est absent, relue toutes les 100 ms.
 * Avant de toucher Films au téléphone : l'écran, ouvert par-dessus pendant
 * que les Séries arrivent, prenait le toucher et le focus (3R-TEL-LOUPE-FOCUS).
 */
export async function importFini(page: Page): Promise<void> {
    await page.evaluate(() => {
        (window as unknown as { __calme?: number }).__calme = undefined;
    });
    await page.waitForFunction(
        (ecran) => {
            const w = window as unknown as { __calme?: number };
            if (document.querySelector(ecran)) {
                w.__calme = undefined;
                return false;
            }
            if (w.__calme === undefined) {
                w.__calme = performance.now();
            }
            return performance.now() - w.__calme >= 2000;
        },
        ECRAN,
        { polling: 100, timeout: 30_000 }
    );
}

/**
 * L'import du compte retenu, à poser avant de recharger la page : le compte
 * ne répond pas, la fiche s'affiche, un lecteur peut s'ouvrir avant que le
 * travail du fournisseur commence. `lacher` le laisse partir, ses catégories
 * 1,5 s plus tard, et rend la main quand elles sont là : l'écran de
 * chargement, dû au bout de 450 ms, serait ouvert. `vus` : le nombre
 * d'images où il l'a été depuis.
 */
export async function importRetenu(page: Page): Promise<{
    lacher: () => Promise<void>;
    vus: () => Promise<number>;
}> {
    let laisser: () => void = () => undefined;
    const retenue = new Promise<void>((fin) => {
        laisser = fin;
    });
    await page.route('**/localhost:3000/xtream**', async (route) => {
        const action =
            new URL(route.request().url()).searchParams.get('action') ?? '';
        if (action === 'get_account_info') await retenue;
        if (/^get_(live|vod|series)_categories$/.test(action)) {
            await new Promise((fin) => setTimeout(fin, 1_500));
        }
        await route.fallback();
    });
    return {
        lacher: async () => {
            await page.evaluate((ecran) => {
                const w = window as unknown as { __ecrans: number };
                w.__ecrans = 0;
                const releve = () => {
                    if (document.querySelector(ecran)) w.__ecrans += 1;
                    requestAnimationFrame(releve);
                };
                requestAnimationFrame(releve);
            }, ECRAN);
            const categories = page.waitForResponse((reponse) =>
                /[?&]action=get_series_categories(&|$)/.test(reponse.url())
            );
            laisser();
            await categories;
        },
        vus: () =>
            page.evaluate(
                () => (window as unknown as { __ecrans: number }).__ecrans
            ),
    };
}

/** De combien de comptes les films (ou une autre liste) sont gardés dans ce téléphone (3.39). */
export async function filmsGardes(
    page: Page,
    liste: 'movie' | 'series' | 'live' = 'movie'
): Promise<number> {
    return page.evaluate(async (liste) => {
        // Jamais ouverte avant l'app : elle la créerait vide à sa place.
        const bases = await indexedDB.databases();
        if (!bases.some((base) => base.name === 'aurora-catalog')) return 0;
        return new Promise<number>((resolve) => {
            const ouverture = indexedDB.open('aurora-catalog');
            ouverture.onerror = () => resolve(0);
            ouverture.onsuccess = () => {
                const base = ouverture.result;
                const cles = base
                    .transaction('catalogs', 'readonly')
                    .objectStore('catalogs')
                    .getAllKeys();
                cles.onerror = () => resolve(0);
                cles.onsuccess = () => {
                    base.close();
                    // Les derniers ajoutés et ceux de « Nouveautés » ont leur
                    // clé : « …:recent:movie », « …:new:movie ».
                    const tete = new RegExp(
                        `^provider:.+(?<!:(?:recent|new)):${liste}$`
                    );
                    resolve(
                        cles.result.filter((cle) => tete.test(String(cle)))
                            .length
                    );
                };
            };
        });
    }, liste);
}
