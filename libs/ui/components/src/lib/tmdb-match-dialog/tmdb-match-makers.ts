import {
    DestroyRef,
    Directive,
    ElementRef,
    inject,
    output,
} from '@angular/core';

/**
 * C204 d (C312 b; Hugo, C260 1: « les homonymes avec leur affiche, leur année
 * ET leur réalisateur »): who made each title of « Corriger la correspondance
 * TMDB », asked only for the rows shown, once per title in the session — a
 * search typed again, or the dialog opened again, asks nothing more. An error
 * is not kept: the next showing asks again. Bounded: the oldest goes first.
 */
const asked = new Map<string, Promise<string[]>>();
const KEPT = 300;

export interface TmdbMakersApi {
    getMakers(
        mediaType: 'movie' | 'tv',
        tmdbId: number,
        apiKey: string
    ): Promise<string[]>;
}

export function askTmdbMakers(
    api: TmdbMakersApi,
    mediaType: 'movie' | 'tv',
    tmdbId: number,
    apiKey: string
): Promise<string[]> {
    const key = `${mediaType}:${tmdbId}`;
    const kept = asked.get(key);
    if (kept) return kept;
    if (asked.size >= KEPT) {
        const oldest = asked.keys().next();
        if (!oldest.done) asked.delete(oldest.value);
    }
    const names = api.getMakers(mediaType, tmdbId, apiKey);
    asked.set(key, names);
    names.catch(() => {
        if (asked.get(key) === names) asked.delete(key);
    });
    return names;
}

/** Tests only: the session starts again. */
export function forgetTmdbMakers(): void {
    asked.clear();
}

/**
 * Says once that its element came on screen — through the dialog's own
 * scrolling too. Where nothing can tell (no IntersectionObserver), it says so
 * at once.
 */
@Directive({ selector: '[appShownOnce]' })
export class ShownOnceDirective {
    readonly shown = output<void>();

    constructor() {
        const element =
            inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
        // An output emitted once its row is gone throws (NG0953): never.
        let gone = false;
        const destroyRef = inject(DestroyRef);
        destroyRef.onDestroy(() => {
            gone = true;
        });
        if (typeof IntersectionObserver === 'undefined') {
            queueMicrotask(() => {
                if (!gone) this.shown.emit();
            });
            return;
        }
        const observer = new IntersectionObserver((entries) => {
            if (gone || !entries.some((entry) => entry.isIntersecting)) return;
            observer.disconnect();
            this.shown.emit();
        });
        observer.observe(element);
        destroyRef.onDestroy(() => observer.disconnect());
    }
}
