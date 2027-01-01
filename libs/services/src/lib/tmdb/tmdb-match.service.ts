import { Injectable } from '@angular/core';
import {
    AURORA_OWN_LISTS_EVENT,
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

/** The sheets' service, once there is one: it hears the choices taken. */
let hearTaken: ((keys: readonly string[]) => Promise<void>) | null = null;

/**
 * 3R-SAUVEGARDE-FICHES-CHOISIES-F1: the choices just taken from his backup
 * (the key, its text, the text it had here), told as a sheet's `save` tells
 * them: the sheet open on that title follows, and a card already named by the
 * automatic match does at once, not when that match is asked again. One that
 * says what was already chosen here is told to nobody.
 *
 * The key gives back its title and year; one that does not lead to the very
 * same key, or an item's own, names no card.
 */
export function tellTmdbChoicesTaken(
    taken: readonly (readonly [
        key: string,
        stored: string,
        before: string | null,
    ])[]
): void {
    const start = `${AURORA_SHEET_CHOICE_KEY_PREFIX}title:`;
    const moved: string[] = [];
    for (const [key, stored, before] of taken) {
        const choice = parseTmdbMatchChoice(stored);
        const had = parseTmdbMatchChoice(before);
        if (JSON.stringify(choice) === JSON.stringify(had)) continue;
        moved.push(key);
        if (!key.startsWith(start)) continue;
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
    void hearTaken?.(moved).catch(() => {
        // The sheet stays as it was: it follows when it is opened again.
    });
}

/** What a stored text says of itself; nothing for one no app writes. */
function storedFields(text: string): { mode?: unknown; at?: unknown } {
    try {
        const raw: unknown = JSON.parse(text);
        return typeof raw === 'object' && raw !== null ? raw : {};
    } catch {
        return {};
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

    constructor() {
        hearTaken = (keys) => this.changed(keys);
    }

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
     *
     * The mobile app, 5.1: each gesture is dated and leaves with his backup,
     * so his other devices follow the latest one (`aurora-own-lists.ts`).
     */
    async save(
        identity: TmdbMatchIdentity,
        choice: TmdbMatchChoice | null
    ): Promise<void> {
        const keys = keysOf(identity);
        const [itemKey, titleKey] = keys;
        // Commit before changing the screen; storage failures reach the dialog.
        this.write(titleKey ?? itemKey, choice);
        if (titleKey) this.write(itemKey, null);
        window.dispatchEvent(new Event(AURORA_OWN_LISTS_EVENT));
        if (titleKey && identity.title) {
            tellTmdbTitleChoice({
                mediaType: identity.mediaType,
                title: identity.title,
                choice,
            });
        }
        await this.changed(keys);
    }

    /** What is chosen under these keys moved: the sheets open on them follow. */
    private async changed(keys: readonly string[]): Promise<void> {
        for (const key of keys) {
            this.versions.set(key, (this.versions.get(key) ?? 0) + 1);
        }
        await Promise.all(
            [...this.selections.values()]
                .filter((selection) =>
                    selection.keys.some((key) => keys.includes(key))
                )
                .map((selection) => selection.refresh())
        );
    }

    /**
     * The choice, with the date of its gesture. « Automatique » leaves a trace
     * where there was one, read as none: a key only taken away would come back
     * from his backup.
     */
    private write(key: string, choice: TmdbMatchChoice | null): void {
        const before = this.storage.getItem(key);
        const had = before === null ? null : storedFields(before);
        if (!choice && (!had || had.mode === 'automatic')) return;
        // Now, or right after the last gesture a clock ahead of ours dated.
        const last = Number.isSafeInteger(had?.at) ? Number(had?.at) : 0;
        const at = Math.max(Date.now(), last + 1);
        this.storage.setItem(
            key,
            JSON.stringify({ ...(choice ?? { mode: 'automatic' }), at })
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
