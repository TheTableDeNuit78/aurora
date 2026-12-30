import { inject, Injectable, Injector, type Provider } from '@angular/core';
import { Store } from '@ngrx/store';
import { selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import {
    PORTAL_SHEET_PREFETCH,
    type PortalSheetPrefetch,
    type PortalSheetTarget,
} from '@iptvnator/portal/shared/util/tokens';
import {
    sheetAheadCredentials,
    type SheetAheadSource,
} from './xtream-sheet-ahead-source';
import { XtreamSheetPrefetch } from './xtream-sheet-prefetch';
import { XtreamStore } from './xtream.store';

/**
 * C145 d2 (Hugo, 25 Nov 2026 at 21:00: « C145 fait le meilleur possible
 * ect »): the sheet of a card outside the Xtream workspace — the home page's
 * rails and showcase, the global favorites and history, the global search —
 * asked ahead with the card's own playlist, open or not, so a title first
 * met on the home page also opens whole. Its opening, in that playlist's
 * workspace, finds it kept under the same playlist
 * (`XtreamKeptSheets.answers`).
 *
 * Nothing for a channel, nor a playlist that is not an Xtream account
 * (Stalker, M3U): no request its click would not make.
 * The open playlist's catalog is drawn in only when it is the card's
 * (`resolveXtreamVodDetailsSelection`).
 */
@Injectable({ providedIn: 'root' })
export class XtreamWorkspaceSheetPrefetch implements PortalSheetPrefetch {
    // Taken at the first card's hover, not when a page injects this: the
    // home page draws nothing more for it.
    private readonly injector = inject(Injector);
    private readonly playlists = inject(Store, {
        optional: true,
    })?.selectSignal(selectAllPlaylistsMeta);
    private get ahead(): XtreamSheetPrefetch {
        return this.injector.get(XtreamSheetPrefetch);
    }
    private get store() {
        return this.injector.get(XtreamStore);
    }

    /**
     * A target without its playlist — the similar titles and the saga of a
     * sheet opened inline on a global page — is the open playlist's: the
     * one that sheet set (`XtreamCollectionDetailComponent`).
     */
    prefetch(target: PortalSheetTarget, urgent: boolean): void {
        if (target.kind !== 'vod' && target.kind !== 'series') return;
        const playlistId =
            target.playlistId ?? this.store.currentPlaylist()?.id;
        const source = playlistId ? this.sourceOf(playlistId) : null;
        if (source) this.ahead.prefetchFrom(source, target, urgent);
    }

    /** The card's playlist as its opening will ask it, or null. */
    private sourceOf(playlistId: string): SheetAheadSource | null {
        const open = this.store.currentPlaylist();
        const playlist =
            open?.id === playlistId
                ? open
                : this.playlists?.().find((meta) => meta._id === playlistId);
        if (
            !playlist?.serverUrl ||
            !playlist.username ||
            !playlist.password ||
            ('macAddress' in playlist && playlist.macAddress)
        )
            return null;
        return {
            playlistId,
            credentials: sheetAheadCredentials({
                serverUrl: playlist.serverUrl,
                username: playlist.username,
                password: playlist.password,
                userAgent: playlist.userAgent,
            }),
            isCurrent: () => true,
        };
    }
}

/**
 * For a page outside the Xtream workspace whose cards ask their sheet ahead
 * (C145 d2): the home page, the global collections, the global search. The
 * workspace's own routes keep theirs (`provideXtreamWorkspaceRouteSession`).
 */
export function provideWorkspaceSheetPrefetch(): Provider {
    return {
        provide: PORTAL_SHEET_PREFETCH,
        useExisting: XtreamWorkspaceSheetPrefetch,
    };
}
