import {
    DestroyRef,
    effect,
    inject,
    Signal,
    signal,
    untracked,
} from '@angular/core';
import { PlaylistContextFacade } from '@iptvnator/playlist/shared/util';
import { XTREAM_DATA_SOURCE } from '@iptvnator/portal/xtream/data-access';
import { contentLanguageRevision } from '@iptvnator/services';
import { XTREAM_CATALOG_CHANGED_EVENT } from './dashboard-recently-added-reload';

type IdleScheduler = (run: () => void, options: { timeout: number }) => number;

/** Idle at last: past it, the read is worth more than the wait. */
const IDLE_MS = 5000;

function idle(): Promise<void> {
    const request = (globalThis as { requestIdleCallback?: IdleScheduler })
        .requestIdleCallback;
    return new Promise((resolve) => {
        if (request) {
            request(() => resolve(), { timeout: IDLE_MS });
        } else {
            setTimeout(resolve, 0);
        }
    });
}

/**
 * The first visit of Films waited for its saved list to be read (about 200 ms
 * of 500, 22 Dec 2026). Once the home page has its own rows and nothing to
 * do, it reads Films', Séries' then Direct's of the account their tabs open,
 * one after the other: the database answers one read at a time. Direct's also
 * serve Films and Séries, which publish the channels before their own titles.
 * Again when the catalog or the titles heard in French changed since: the
 * lists read before are no longer the database's, and the click would wait as
 * before.
 */
export function injectCatalogReadAhead(ready: Signal<boolean>): void {
    const source = inject(XTREAM_DATA_SOURCE, { optional: true });
    // The PC's database alone reads ahead: the web keeps its lists in memory.
    if (!source?.readAhead) {
        return;
    }
    const context = inject(PlaylistContextFacade);
    let readFor: string | null = null;
    let left = false;
    const changes = signal(0);
    const catalogChanged = (): void => changes.update((count) => count + 1);
    window.addEventListener(XTREAM_CATALOG_CHANGED_EVENT, catalogChanged);
    inject(DestroyRef).onDestroy(() => {
        left = true;
        window.removeEventListener(
            XTREAM_CATALOG_CHANGED_EVENT,
            catalogChanged
        );
    });

    const read = async (account: string, asked: string): Promise<void> => {
        for (const type of ['movie', 'series', 'live'] as const) {
            await idle();
            if (left || readFor !== asked) {
                return;
            }
            await source.readAhead?.(account, type);
        }
    };

    effect(() => {
        const account =
            context.activeProvider() === 'xtreams'
                ? (context.activePlaylist()?._id ?? null)
                : null;
        const asked = `${account}:${changes()}:${contentLanguageRevision()}`;
        if (!ready() || account === null || asked === readFor) {
            return;
        }
        readFor = asked;
        // A failed read is the click's to make again.
        untracked(() => void read(account, asked).catch(() => undefined));
    });
}
