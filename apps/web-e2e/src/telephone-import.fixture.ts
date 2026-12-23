import type { Page } from '@playwright/test';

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
        () => {
            const w = window as unknown as { __calme?: number };
            if (
                document.querySelector(
                    '.aurora-loading, .aurora-loading-placeholder'
                )
            ) {
                w.__calme = undefined;
                return false;
            }
            if (w.__calme === undefined) {
                w.__calme = performance.now();
            }
            return performance.now() - w.__calme >= 2000;
        },
        undefined,
        { polling: 100, timeout: 30_000 }
    );
}

/** De combien de comptes les films sont gardés dans ce téléphone (3.39). */
export async function filmsGardes(page: Page): Promise<number> {
    return page.evaluate(async () => {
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
                    // Les derniers ajoutés ont leur clé : « …:recent:movie ».
                    resolve(
                        cles.result.filter((cle) =>
                            /^provider:.+(?<!:recent):movie$/.test(String(cle))
                        ).length
                    );
                };
            };
        });
    });
}
