import { effect, untracked, type Injector } from '@angular/core';
import { noteHeardFrenchTitles, SettingsStore } from '@iptvnator/services';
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

/** Whose rows an account lists: a PC's marked catalog, or the provider's. */
type ListedFrom = 'pc' | 'provider';
type Relist = (playlistId: string) => void;

type ListedAccounts = Map<
    string,
    { readonly from: ListedFrom; readonly relist: Relist }
>;

/** Per data source: the accounts listed under the box, and how to again. */
const listedAccounts = new WeakMap<PcCatalogOwner, ListedAccounts>();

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
 * This device's box, for an account being listed under it. The first one sets
 * the watch: the box changed, each account listed so far is listed again, once
 * (`relist`). One that a PC feeds, even in part, keeps the PC's way.
 */
export function followFrenchBox(
    owner: PcCatalogOwner,
    playlistId: string,
    from: ListedFrom,
    relist: Relist
): boolean {
    const settings = owner.injector.get(SettingsStore);
    const frenchOnly = () => frenchOnlyBox(settings);
    let accounts = listedAccounts.get(owner);
    if (!accounts) {
        const listed: ListedAccounts = new Map();
        accounts = listed;
        listedAccounts.set(owner, listed);
        let seen = untracked(frenchOnly);
        effect(
            () => {
                const now = frenchOnly();
                if (now === seen) return;
                seen = now;
                untracked(() => {
                    for (const [account, { relist }] of [...listed]) {
                        relist(account);
                    }
                });
            },
            { injector: owner.injector }
        );
    }
    if (from === 'pc' || accounts.get(playlistId)?.from !== 'pc') {
        accounts.set(playlistId, { from, relist });
    }
    return untracked(frenchOnly);
}

/**
 * Under which box the catalog is listed: `null` for an unmarked one (listed
 * as it came). The box changed, its account forgets its lists and its open
 * screens read them again — from the device's copy, under the new box.
 */
export function pcCatalogFrenchOnly(
    catalog: AuroraCatalog,
    owner?: PcCatalogOwner,
    playlistId?: string
): boolean | null {
    if (!isMarked(catalog)) return null;
    if (!owner || !playlistId) return true;
    return followFrenchBox(owner, playlistId, 'pc', (account) => {
        owner.clearCacheForPlaylist(account);
        owner.reloadOpenCatalogs(account);
    });
}

/**
 * Whether a marked row is listed under the box (`null`: unmarked, always).
 * Ticked: all but the hidden ones and those left out beside their French
 * copy. Unticked: every title — one heard in French back in its own category
 * — and every category but « Aussi en français », which exists only with the
 * box.
 */
export function listsPcRow(
    row: Row,
    frenchOnly: boolean | null,
    category = false
): boolean {
    if (frenchOnly === null) return true;
    if (frenchOnly)
        return (
            row['fr'] !== PC_CATALOG_FRENCH.hidden &&
            row['fr'] !== PC_CATALOG_FRENCH.leftOut
        );
    return !category || row['fr'] !== PC_CATALOG_FRENCH.alsoInFrench;
}

/**
 * Heard in French, out of the ticked box's lists beside its French copy: a
 * favorite or a history row of it must still find it, else the phone said it
 * gone from the catalog.
 */
export const isLeftOutPcRow = (row: Row, frenchOnly: boolean | null): boolean =>
    frenchOnly === true && row['fr'] === PC_CATALOG_FRENCH.leftOut;

/**
 * The titles of this catalog heard in French, for their « FR » label
 * (`provideHeardFrenchLabels`): those ranged under « Aussi en français » and
 * those left out beside their French copy. None unticked, as on the PC. A
 * catalog read for no screen (no account) says nothing.
 */
export function noteHeardFrenchRows(
    catalog: AuroraCatalog,
    frenchOnly: boolean | null,
    playlistId: string | undefined
): void {
    if (!playlistId || frenchOnly === null || catalog.type === 'live') return;
    const titles: string[] = [];
    if (frenchOnly) {
        for (const row of catalog.items as readonly (Row | null)[]) {
            const fr = row?.['fr'];
            if (
                fr !== PC_CATALOG_FRENCH.alsoInFrench &&
                fr !== PC_CATALOG_FRENCH.leftOut
            )
                continue;
            const title = row?.['title'];
            if (typeof title === 'string') titles.push(title);
        }
    }
    noteHeardFrenchTitles(`${playlistId}:${catalog.type}`, titles);
}

/**
 * A row the box ranges under « Aussi en français » takes that category's id,
 * as the PC's `getContent` gives it — one left out too: it says to the
 * favorites that it was heard (`HeardFrenchTitles`). Any other row as it is.
 */
export function pcRowUnderBox(
    row: Row,
    frenchOnly: boolean | null,
    type: AuroraCatalog['type']
): Row {
    return frenchOnly === true &&
        type !== 'live' &&
        (row['fr'] === PC_CATALOG_FRENCH.alsoInFrench ||
            row['fr'] === PC_CATALOG_FRENCH.leftOut)
        ? {
              ...row,
              category_id:
                  ALSO_IN_FRENCH_CATEGORY_IDS[
                      type === 'movie' ? 'movies' : 'series'
                  ],
          }
        : row;
}
