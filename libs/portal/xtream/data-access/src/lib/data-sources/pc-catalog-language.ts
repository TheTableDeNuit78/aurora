import { effect, untracked, type Injector } from '@angular/core';
import { SettingsStore } from '@iptvnator/services';
import {
    ALSO_IN_FRENCH_CATEGORY_IDS,
    PC_CATALOG_FRENCH,
    type AuroraCatalog,
} from '@iptvnator/shared/interfaces';

/**
 * The phone's « Show French content only » on the PC's catalog
 * (3R-DIRECT-FR-TOUJOURS-F5 and 3R-FILMS-SERIES-FR-TOUT-F5, Hugo, 8 Dec 2026
 * at 14:35: « direct peut importe si la case est coche ou non j'ai
 * limpression quil y a que du fracnais » ; 14:50: « pour film et serie la
 * case francais coche j'ai quand même tout les langues »). The PC used to
 * send its catalog filtered by ITS box: the phone's changed nothing. It now
 * sends every row, each marked `fr` by its own rule (`PC_CATALOG_FRENCH`,
 * with the categories shown by hand and the titles heard in French that only
 * it knows); this lists them under the phone's box, and again each time the
 * box changes, as the PC's screens read their database again.
 *
 * Loaded with the catalog module only, never at startup.
 */

/** What the data source lends: its injector and its session's lists. */
export interface PcCatalogOwner {
    readonly injector: Injector;
    clearCacheForPlaylist(playlistId: string): void;
    reloadOpenCatalogs(playlistId: string): void;
}

type Row = Readonly<Record<string, unknown>>;

/** Per data source: the accounts listed from a marked catalog. */
const listedAccounts = new WeakMap<PcCatalogOwner, Set<string>>();

/** A catalog of a PC that marks its rows; an older PC's was filtered by it. */
function isMarked(catalog: AuroraCatalog): boolean {
    const first = (catalog.categories[0] ?? catalog.items[0]) as
        Row | null | undefined;
    return typeof first?.['fr'] === 'number';
}

/** This device's « Show French content only »: ticked unless it says no. */
export function frenchOnlyBox(settings: {
    showFrenchContentOnly?: () => boolean | undefined;
}): boolean {
    return settings.showFrenchContentOnly?.() !== false;
}

/**
 * Under the box as given, with no watch (3R-TEL-ACCUEIL-TMDB-F5: the phone's
 * title matcher, which keys its index by the box): `null` for an unmarked
 * catalog.
 */
export function pcCatalogFrenchOnlyUnder(
    catalog: AuroraCatalog,
    box: boolean
): boolean | null {
    return isMarked(catalog) ? box : null;
}

/**
 * Under which box the catalog is listed: `null` for an unmarked one (listed
 * as it came). The first marked one sets the watch: the box changed, each
 * account listed so far forgets its lists and its open screens read them
 * again — from the device's copy, under the new box.
 */
export function pcCatalogFrenchOnly(
    catalog: AuroraCatalog,
    owner?: PcCatalogOwner,
    playlistId?: string
): boolean | null {
    if (!isMarked(catalog)) return null;
    if (!owner || !playlistId) return true;
    const settings = owner.injector.get(SettingsStore);
    const frenchOnly = () => frenchOnlyBox(settings);
    let accounts = listedAccounts.get(owner);
    if (!accounts) {
        const listed = new Set<string>();
        accounts = listed;
        listedAccounts.set(owner, listed);
        let seen = untracked(frenchOnly);
        effect(
            () => {
                const now = frenchOnly();
                if (now === seen) return;
                seen = now;
                untracked(() => {
                    for (const account of [...listed]) {
                        owner.clearCacheForPlaylist(account);
                        owner.reloadOpenCatalogs(account);
                    }
                });
            },
            { injector: owner.injector }
        );
    }
    accounts.add(playlistId);
    return untracked(frenchOnly);
}

/**
 * Whether a marked row is listed under the box (`null`: unmarked, always).
 * Ticked: all but the hidden ones. Unticked: every title — one heard in
 * French back in its own category — and every category but « Aussi en
 * français », which exists only with the box.
 */
export function listsPcRow(
    row: Row,
    frenchOnly: boolean | null,
    category = false
): boolean {
    if (frenchOnly === null) return true;
    if (frenchOnly) return row['fr'] !== PC_CATALOG_FRENCH.hidden;
    return !category || row['fr'] !== PC_CATALOG_FRENCH.alsoInFrench;
}

/**
 * A row the box ranges under « Aussi en français » takes that category's id,
 * as the PC's `getContent` gives it; any other row as it is.
 */
export function pcRowUnderBox(
    row: Row,
    frenchOnly: boolean | null,
    type: AuroraCatalog['type']
): Row {
    return frenchOnly === true &&
        type !== 'live' &&
        row['fr'] === PC_CATALOG_FRENCH.alsoInFrench
        ? {
              ...row,
              category_id:
                  ALSO_IN_FRENCH_CATEGORY_IDS[
                      type === 'movie' ? 'movies' : 'series'
                  ],
          }
        : row;
}
