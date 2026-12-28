import { Injectable, signal, type Signal } from '@angular/core';
import {
    HEARD_FRENCH_PREFIX,
    heardAsFrench,
    heardFrenchKey,
    isAlsoInFrenchCategory,
    parseHeardFrench,
    phoneApp,
} from '@iptvnator/shared/interfaces';
import { contentLanguageRevision } from './content-language-changes';

type AppStateBridge = {
    dbGetAppState?: (key: string) => Promise<string | null>;
};

/**
 * The films and series the desktop's background listening heard in French
 * (C142 a), for the screens that hide a foreign title themselves — the Home
 * page's favorites, « Reprendre » and history, the Favorites and History
 * pages (`withoutForeignLanguageTitles`): the catalog shows such a title
 * (`frenchContentCondition` in the database worker), so they show it too
 * (Hugo, 25 Nov 2026 at 16:15: « je ne veux pas cacher un film en fr »).
 *
 * Read from the same app-state row the worker reads (`aurora:heard-french:
 * <playlistId>`), weighed by the same rule (`heardAsFrench`) and matched on
 * the same title, so both say the same. An account is read the first time
 * one of its foreign titles is asked about, then again after each change the
 * listening announces (`contentLanguageRevision`): asked inside a `computed`,
 * the answer comes back on its own once read.
 *
 * The phone has no listening, but its catalog is the PC's: a title the PC
 * ranged under « Aussi en français » (`isAlsoInFrenchCategory`) was heard
 * there, and its category says so wherever the row goes — before, the phone
 * hid it, and its « Tout vider » never removed it (Hugo, 3 Dec 2026 at 15:08:
 * « tout est partie mais sauf "la comtesse de monte cristo" »).
 *
 * The phone app (4.7) has the row itself: it takes from Hugo's backup what his
 * PCs heard, and keeps it in the page under the same key.
 */
@Injectable({ providedIn: 'root' })
export class HeardFrenchTitles {
    private get bridge(): AppStateBridge | undefined {
        return typeof window === 'undefined'
            ? undefined
            : (window as { electron?: AppStateBridge }).electron;
    }
    /** Per account: `movie:<id>` / `series:<id>` → the title it was heard as. */
    private readonly shown = signal<
        ReadonlyMap<string, ReadonlyMap<string, string>>
    >(new Map());
    /** Per account: the revision its last read was asked at. */
    private readonly asked = new Map<string, number>();
    /**
     * Changes when an account's titles are read: an effect that asks `has`
     * outside a `computed` (the recommendations' kept seeds) reads it too.
     */
    readonly titles: Signal<unknown> = this.shown.asReadonly();

    /**
     * Did the listening hear this film or series in French, under this
     * title? `categoryId`: the row's category, « Aussi en français » on the
     * phone as on the PC.
     */
    has(
        playlistId: string | null | undefined,
        type: unknown,
        xtreamId: unknown,
        title: string | null | undefined,
        categoryId?: unknown
    ): boolean {
        if (isAlsoInFrenchCategory(type, categoryId)) return true;
        if (
            !playlistId ||
            (type !== 'movie' && type !== 'series') ||
            typeof title !== 'string' ||
            !(this.bridge?.dbGetAppState || phoneApp())
        ) {
            return false;
        }
        const revision = contentLanguageRevision();
        if (this.asked.get(playlistId) !== revision) {
            this.asked.set(playlistId, revision);
            this.read(playlistId, revision);
        }
        return (
            this.shown()
                .get(playlistId)
                ?.get(heardFrenchKey(type, Number(xtreamId))) === title
        );
    }

    private read(playlistId: string, revision: number): void {
        const key = `${HEARD_FRENCH_PREFIX}${playlistId}`;
        const read = this.bridge?.dbGetAppState?.(key) ?? keptInPage(key);
        void Promise.resolve(read).then(
            (raw) => {
                // A later change asked again: its read decides.
                if (this.asked.get(playlistId) !== revision) return;
                const titles = new Map<string, string>();
                for (const [key, entry] of Object.entries(
                    parseHeardFrench(raw)
                )) {
                    if (heardAsFrench(entry)) titles.set(key, entry.n);
                }
                const before = this.shown().get(playlistId);
                if (before && sameTitles(before, titles)) return;
                this.shown.update((all) =>
                    new Map(all).set(playlistId, titles)
                );
            },
            () => {
                // Unread: its foreign titles stay hidden, as before.
            }
        );
    }
}

function keptInPage(key: string): string | null {
    try {
        return localStorage.getItem(key);
    } catch {
        return null;
    }
}

function sameTitles(
    a: ReadonlyMap<string, string>,
    b: ReadonlyMap<string, string>
): boolean {
    if (a.size !== b.size) return false;
    for (const [key, title] of a) if (b.get(key) !== title) return false;
    return true;
}
