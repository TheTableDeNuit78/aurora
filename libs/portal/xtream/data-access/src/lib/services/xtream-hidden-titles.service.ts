import { DestroyRef, inject, Injectable, signal } from '@angular/core';
import {
    AURORA_HIDDEN_TITLES_STORAGE_KEY,
    AURORA_LISTS_TAKEN_EVENT,
} from '@iptvnator/shared/interfaces';

/**
 * « Masquer ce titre » (C73 B, Hugo, 18 Nov 2026 at 20:05; the old card menu,
 * `films.md` § 3.2 point 6): titles hidden one by one from Films or Series.
 * Like the old app, a title is hidden by its exact name — case and accents
 * aside —, on every account: a provider that lists it again under a new id
 * does not bring it back. Films and Series keep apart lists.
 */
export type HiddenTitleType = 'vod' | 'series';

export interface HiddenTitle {
    readonly type: HiddenTitleType;
    /** The name as the provider lists it, shown in the settings list. */
    readonly name: string;
}

/**
 * One list for this device, every account together; the PC's backup keeps it
 * (`apps/web/src/app/backup-lists.ts`).
 */
export const HIDDEN_TITLES_STORAGE_KEY = AURORA_HIDDEN_TITLES_STORAGE_KEY;
/** A list past this drops its oldest entries. */
export const MAX_HIDDEN_TITLES = 5000;

/** What two names compare on: no accents, no case, single spaces. */
export function hiddenTitleKey(name: string): string {
    return name
        .normalize('NFD')
        .replace(/\p{M}/gu, '')
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim();
}

const sameTitle = (a: HiddenTitle, b: HiddenTitle) =>
    a.type === b.type && hiddenTitleKey(a.name) === hiddenTitleKey(b.name);

function readHiddenTitles(): HiddenTitle[] {
    try {
        const saved = JSON.parse(
            localStorage.getItem(HIDDEN_TITLES_STORAGE_KEY) ?? '[]'
        ) as unknown;
        if (!Array.isArray(saved)) return [];
        const titles: HiddenTitle[] = [];
        for (const entry of saved as Partial<HiddenTitle>[]) {
            if (
                (entry?.type === 'vod' || entry?.type === 'series') &&
                typeof entry.name === 'string' &&
                hiddenTitleKey(entry.name) &&
                !titles.some((title) => sameTitle(title, entry as HiddenTitle))
            ) {
                titles.push({ type: entry.type, name: entry.name });
            }
        }
        return titles.slice(-MAX_HIDDEN_TITLES);
    } catch {
        return [];
    }
}

/**
 * The titles hidden by hand, oldest first, kept on this device. The Xtream
 * store filters Films and Series by them; the settings list them.
 */
@Injectable({ providedIn: 'root' })
export class XtreamHiddenTitlesService {
    private readonly list = signal<readonly HiddenTitle[]>(readHiddenTitles());
    readonly titles = this.list.asReadonly();

    constructor() {
        // A new PC took its list from the backup, this service already there.
        const again = () => this.list.set(readHiddenTitles());
        window.addEventListener(AURORA_LISTS_TAKEN_EVENT, again);
        inject(DestroyRef).onDestroy(() =>
            window.removeEventListener(AURORA_LISTS_TAKEN_EVENT, again)
        );
    }

    /** Hides `name` from `type`; null for a name with nothing to compare. */
    hide(type: HiddenTitleType, name: string): HiddenTitle | null {
        const trimmed = name.trim();
        if (!hiddenTitleKey(trimmed)) return null;
        const title: HiddenTitle = { type, name: trimmed };
        this.save([
            ...this.list().filter((entry) => !sameTitle(entry, title)),
            title,
        ]);
        return title;
    }

    unhide(title: HiddenTitle): void {
        this.save(this.list().filter((entry) => !sameTitle(entry, title)));
    }

    unhideAll(type: HiddenTitleType): void {
        this.save(this.list().filter((entry) => entry.type !== type));
    }

    private save(titles: readonly HiddenTitle[]): void {
        const kept = titles.slice(-MAX_HIDDEN_TITLES);
        const current = this.list();
        if (
            kept.length === current.length &&
            kept.every((title, index) => title === current[index])
        ) {
            return;
        }
        this.list.set(kept);
        try {
            localStorage.setItem(
                HIDDEN_TITLES_STORAGE_KEY,
                JSON.stringify(kept)
            );
        } catch {
            // A storage that refuses keeps the list for the session only.
        }
    }
}
