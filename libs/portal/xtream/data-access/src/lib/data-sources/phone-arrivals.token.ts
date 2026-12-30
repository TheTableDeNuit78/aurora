import { InjectionToken } from '@angular/core';
import type { AuroraCatalogType } from '@iptvnator/shared/interfaces';
import type { XtreamContentItem } from './xtream-data-source.interface';

/** An account whose lists changed on this phone, and which ones. */
export interface PhoneNews {
    readonly playlistId: string;
    readonly types: readonly AuroraCatalogType[];
}

/** A search, as he asked it. */
export interface KeptSearch {
    readonly term: string;
    readonly types: readonly string[];
    readonly excludeHidden: boolean;
}

/** The lists this phone has, read once for all that is asked of them. */
export interface KeptListsReader {
    /** What each term finds in the lists that changed, the best first. */
    search(
        news: PhoneNews,
        wanted: readonly KeptSearch[]
    ): Promise<ReadonlyMap<string, XtreamContentItem[]>>;
    /** The series of these ids, as the lists write them. */
    series(
        playlistId: string,
        ids: ReadonlySet<number>
    ): Promise<ReadonlyMap<number, XtreamContentItem>>;
}

/**
 * Resolves once everything was looked at; what is to say follows by itself.
 * No news: only what an earlier opening found, and he has not seen.
 * `byNight` (6.2): nobody looks; what came is told to Android, not said here.
 */
export type PhoneArrivalsCheck = (
    news: readonly PhoneNews[],
    kept: KeptListsReader,
    byNight?: boolean
) => Promise<void>;

/**
 * The mobile app, 4.47: « Me prévenir quand il arrive » and « Nouvel épisode »
 * after each update of the lists it makes itself (`provider-arrivals`). What
 * he waits for and its messages live in the app (Nx boundaries), hence a
 * token; the app gives a loader, none of it on the startup path.
 */
export const PHONE_ARRIVALS = new InjectionToken<PhoneArrivalsCheck | null>(
    'PHONE_ARRIVALS',
    { providedIn: 'root', factory: () => null }
);
