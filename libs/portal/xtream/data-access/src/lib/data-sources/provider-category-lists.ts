import { createBrowserUserDataStorage } from '@iptvnator/services';
import {
    keepPhoneCategories,
    readPhoneCategories,
} from '@iptvnator/services/xtream-phone-categories';
import {
    isForeignLanguageCategory,
    PC_CATALOG_FRENCH,
    phoneApp,
    type AuroraCatalogType,
    type XtreamCategory,
} from '@iptvnator/shared/interfaces';
import { asHead, keyOf, sourceOf } from './provider-catalog-head';
import { providerCategoryChoices } from './provider-category-choices';
import { PWA_CATALOG_OBJECT_STORE } from './pwa-catalog-cache';
import type { PwaXtreamDataSource } from './pwa-xtream-data-source';
import type {
    DbCategoryType,
    XtreamPcCategory,
    XtreamPcCategoryChange,
} from './xtream-data-source.interface';

/**
 * « Gérer les catégories » in the phone app without a PC (the mobile app,
 * 4.5): the provider's own categories under what Hugo chose here, in the
 * shape the PC gives its own (`pwa-pc-category-lists`). The dialog, the
 * column's « ⊘ 12 d'une autre langue » and the switch of « Show French
 * content only » read them without knowing whose they are. `null`: not the
 * phone app, or an account whose lists were never opened here.
 */
export async function providerCategoryList(
    source: PwaXtreamDataSource,
    playlistId: string,
    type: AuroraCatalogType
): Promise<readonly XtreamPcCategory[] | null> {
    if (!phoneApp()) return null;
    const categories =
        source.categoryCache.get(
            `${playlistId}-${type === 'movie' ? 'vod' : type}-categories`
        ) ?? (await keptCategories(source, playlistId, type));
    if (!categories?.length) return null;
    const { hidden, shownByHand } = providerCategoryChoices(playlistId, type);
    const list: XtreamPcCategory[] = [];
    for (const { category_id, category_name: name } of categories) {
        const xtreamId = Number(category_id);
        if (!Number.isSafeInteger(xtreamId) || xtreamId <= 0) continue;
        list.push({
            xtreamId,
            name,
            hidden: hidden.has(xtreamId),
            fr:
                isForeignLanguageCategory(name) && !shownByHand.has(xtreamId)
                    ? PC_CATALOG_FRENCH.hidden
                    : PC_CATALOG_FRENCH.kept,
        });
    }
    return list;
}

/** Their head alone: never the 107,249 films of an account not on screen. */
async function keptCategories(
    source: PwaXtreamDataSource,
    playlistId: string,
    type: AuroraCatalogType
): Promise<readonly XtreamCategory[] | null> {
    const { store } = await source.auroraCatalogKit();
    const [database, playlist] = await Promise.all([
        store.open?.(),
        source.getPlaylist(playlistId),
    ]);
    if (!database || !playlist) return null;
    return new Promise((resolve) => {
        const request = database
            .transaction(PWA_CATALOG_OBJECT_STORE, 'readonly')
            .objectStore(PWA_CATALOG_OBJECT_STORE)
            .get(keyOf(playlistId, type));
        request.onerror = () => resolve(null);
        request.onsuccess = () => {
            const head = asHead(request.result);
            resolve(
                head?.source === sourceOf(playlist) ? head.categories : null
            );
        };
    });
}

/**
 * As the PC writes the same change. The open lists read it again by its event
 * (`followCategoryChoices`). `false`: not kept, the dialog says it.
 */
export function saveProviderCategories(
    playlistId: string,
    type: DbCategoryType,
    change: XtreamPcCategoryChange
): boolean {
    if (!phoneApp()) return false;
    const storage = createBrowserUserDataStorage();
    const before = readPhoneCategories(storage, playlistId, type);
    const shown = new Set(change.show);
    try {
        keepPhoneCategories(storage, playlistId, type, {
            hidden: [...before.hidden, ...change.hide].filter(
                (id) => !shown.has(id)
            ),
            // The box off: those shown by hand stay as they are, as on the PC.
            shownByHand: change.shownByHand ?? before.shownByHand,
        });
        return true;
    } catch {
        return false;
    }
}
