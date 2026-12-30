import { Injectable } from '@angular/core';
import {
    AURORA_SHEET_CHOICE_KEY_PREFIX,
    type TmdbMediaType,
} from '@iptvnator/shared/interfaces';
import {
    parseTmdbMatchChoice,
    tellTmdbTitleChoice,
    tmdbMatchTitleKey,
} from './tmdb-title-choice';
import { createBrowserUserDataStorage } from '../user-data-storage';

export { onTmdbTitleChoice } from './tmdb-title-choice';

export interface TmdbMatchIdentity {
    provider: 'stalker' | 'xtream';
    playlistId: string;
    mediaType: TmdbMediaType;
    itemId: string;
    /** Stalker catalogs can reuse IDs; omitted values retain the VOD key. */
    catalog?: 'vod' | 'series';
    /**
     * C204 d: the provider's list name, as the item's card is keyed (« FR -
     * The Odyssey (2026) »). Given, the choice is kept for every copy of that
     * title and year, on every source (`tmdbMatchTitleKey`), and the cards
     * follow it; without it, for this item only, as before.
     */
    title?: string | null;
}

export interface TmdbMatchContext {
    identity: TmdbMatchIdentity;
    title: string;
    tmdbId?: number | null;
}

export type TmdbMatchChoice =
    { mode: 'provider' } | { mode: 'manual'; tmdbId: number; title: string };

export function tmdbMatchKey(identity: TmdbMatchIdentity): string {
    return (
        'iptvnator:tmdb-match:v1:' +
        JSON.stringify([
            identity.provider,
            identity.playlistId,
            identity.mediaType,
            identity.itemId,
            ...(identity.provider === 'stalker' && identity.catalog === 'series'
                ? ['series']
                : []),
        ])
    );
}

/** The item's key, then its title's when the sheet gave its list name. */
function keysOf(identity: TmdbMatchIdentity): string[] {
    const titleKey = tmdbMatchTitleKey(identity.mediaType, identity.title);
    return titleKey
        ? [tmdbMatchKey(identity), titleKey]
        : [tmdbMatchKey(identity)];
}

/**
 * 3R-SAUVEGARDE-FICHES-CHOISIES-F1: the choices a new PC just took from its
 * backup (`[key, text]`), told to the cards as a sheet's `save` tells them:
 * a card already named by the automatic match follows at once, not when that
 * match is asked again. The key gives back its title and year; one that does
 * not lead to the very same key, an item's own, or a text no choice writes is
 * told to nobody (the sheet still reads it).
 */
export function tellTmdbChoicesTaken(
    taken: readonly (readonly [key: string, stored: string])[]
): void {
    const start = `${AURORA_SHEET_CHOICE_KEY_PREFIX}title:`;
    for (const [key, stored] of taken) {
        const choice = parseTmdbMatchChoice(stored);
        if (!choice || !key.startsWith(start)) continue;
        let parts: unknown;
        try {
            parts = JSON.parse(key.slice(start.length));
        } catch {
            continue;
        }
        if (!Array.isArray(parts)) continue;
        const [mediaType, name, year] = parts as [
            TmdbMediaType,
            string,
            number | null,
        ];
        const title = year === null ? name : `${name} (${year})`;
        if (tmdbMatchTitleKey(mediaType, title) === key)
            tellTmdbTitleChoice({ mediaType, title, choice });
    }
}

/** Local choices, independent of disposable API caches. */
@Injectable({ providedIn: 'root' })
export class TmdbMatchService {
    private readonly storage = createBrowserUserDataStorage();
    private readonly versions = new Map<string, number>();
    // One current selection per owning store; replacing it releases its snapshot.
    private readonly selections = new Map<
        object,
        {
            keys: readonly string[];
            refresh: () => Promise<void>;
        }
    >();

    /**
     * C204 d: the title's choice first — the last one saved for any copy —,
     * then one kept for this item alone (saved before C204 d, or by a sheet
     * that did not know its list name).
     */
    read(identity: TmdbMatchIdentity): TmdbMatchChoice | null {
        const [itemKey, titleKey] = keysOf(identity);
        return (titleKey && this.readKey(titleKey)) || this.readKey(itemKey);
    }

    register(
        owner: object,
        identity: TmdbMatchIdentity,
        refresh: () => Promise<void>
    ): void {
        this.selections.set(owner, { keys: keysOf(identity), refresh });
    }

    /** Changes when this item's choice or its title's does. */
    version(identity: TmdbMatchIdentity): number {
        return keysOf(identity).reduce(
            (sum, key) => sum + (this.versions.get(key) ?? 0),
            0
        );
    }

    /**
     * C204 d: with the list name, the choice is written for the title and the
     * item's own goes (none left behind to differ); « Automatique » (null)
     * takes both away. Every sheet open on a copy of the title refreshes, and
     * the cards hear it (`tellTmdbTitleChoice`).
     */
    async save(
        identity: TmdbMatchIdentity,
        choice: TmdbMatchChoice | null
    ): Promise<void> {
        const keys = keysOf(identity);
        const [itemKey, titleKey] = keys;
        // Commit before changing the screen; storage failures reach the dialog.
        if (choice)
            this.storage.setItem(titleKey ?? itemKey, JSON.stringify(choice));
        if (titleKey && !choice) this.storage.removeItem(titleKey);
        if (titleKey || !choice) this.storage.removeItem(itemKey);
        for (const key of keys) {
            this.versions.set(key, (this.versions.get(key) ?? 0) + 1);
        }
        if (titleKey && identity.title) {
            tellTmdbTitleChoice({
                mediaType: identity.mediaType,
                title: identity.title,
                choice,
            });
        }
        await Promise.all(
            [...this.selections.values()]
                .filter((selection) =>
                    selection.keys.some((key) => keys.includes(key))
                )
                .map((selection) => selection.refresh())
        );
    }

    private readKey(key: string): TmdbMatchChoice | null {
        try {
            return parseTmdbMatchChoice(this.storage.getItem(key));
        } catch {
            /* Unavailable storage leaves automatic matching usable. */
            return null;
        }
    }
}
