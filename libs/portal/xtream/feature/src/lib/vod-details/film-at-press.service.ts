import { inject, Injectable } from '@angular/core';
import { NavigationStart, Router } from '@angular/router';
import {
    XtreamPositionsAhead,
    XtreamFilmSheetAhead,
    XtreamUrlService,
    type XtreamPlaylistData,
} from '@iptvnator/portal/xtream/data-access';
import { DownloadsService, VodSourcePinService } from '@iptvnator/services';
import { getXtreamVodInfo } from '@iptvnator/shared/interfaces';
import { FilmAhead } from '@iptvnator/ui/playback';
import { AccountFullCheckService } from '../account-full/account-full-check.service';
import { ACCOUNT_AHEAD_FRESH_MS } from '../account-full/account-place-ahead';
import { buildXtreamVodPlayback } from './vod-details-build-playback';
import { hasUsableXtreamVodMetadata } from './vod-details-fallback.util';
import { resolveVodMultiSourceMovie } from './vod-multi-source-identity';
import { pinKeysFor } from './vod-multi-source-pin';
import { isResumablePosition } from './vod-primary-action-position';

/**
 * 5-ACCUEIL-LIRE-UN-FILM-DE-LA-VITRINE-129MS-F4: « Lire » on the showcase
 * opens the film's sheet, and the sheet asked for the film once it was drawn,
 * 58 to 118 ms after the click (measured 30 Dec 2026). A hand presses the
 * button some 80 ms before its click: the film is asked right there, and the
 * sheet's own start takes it on its way (`FilmAhead.start`).
 *
 * Only a film the sheet would start by itself, the same address at the same
 * second, or the provider would count two streams for one click: its detail,
 * where it was left, the free place of its account and that no copy is pinned
 * are all known by then ({@link look}, and what the button's rest asks).
 * Anything missing: nothing is asked, and the click starts it as before.
 * On the PC alone.
 */
@Injectable({ providedIn: 'root' })
export class FilmAtPressService {
    private readonly sheets = inject(XtreamFilmSheetAhead);
    private readonly positions = inject(XtreamPositionsAhead);
    private readonly downloads = inject(DownloadsService);
    private readonly pins = inject(VodSourcePinService);
    private readonly urls = inject(XtreamUrlService);
    private readonly place = inject(AccountFullCheckService);
    private readonly ahead = inject(FilmAhead);
    private readonly router = inject(Router);
    /** The film last looked at, read without a pin, and when. */
    private unpinned: { readonly keys: string; readonly at: number } | null =
        null;

    /**
     * The pointer or the keyboard rests on the button: whether another copy of
     * its film is pinned, which the sheet would play instead. Read as soon as
     * its detail names the film: its TMDB merge comes up to 300 ms later, too
     * late for most presses. Read again once merged, if it is named otherwise.
     */
    async look(
        playlist: XtreamPlaylistData,
        id: string | number
    ): Promise<void> {
        // The first film of the session too has no header to wait for.
        this.ahead.prepare();
        await this.sheets.answered(playlist.id, String(id));
        const named = await this.readPin(playlist, id);
        await this.sheets.whole(playlist.id, String(id));
        const merged = this.pinKeys(playlist, id)?.join('\n');
        if (merged !== named) await this.readPin(playlist, id);
    }

    /** The keys read, one per line; undefined: the film has no name yet. */
    private async readPin(
        playlist: XtreamPlaylistData,
        id: string | number
    ): Promise<string | undefined> {
        const lookup = this.pinKeys(playlist, id);
        if (!lookup) return undefined;
        const keys = lookup.join('\n');
        const at = Date.now();
        const pin = lookup.length ? await this.pins.get([...lookup]) : null;
        this.unpinned = pin ? null : { keys, at };
        return keys;
    }

    /** The button goes down: its film is asked, if all of it is known. */
    press(playlist: XtreamPlaylistData, id: string | number): void {
        const vodId = Number(id);
        const position = this.positions.peek(playlist.id, vodId);
        if (position === undefined || this.onDisk(playlist.id, vodId)) return;
        if (!this.playsHere(playlist, id)) return;
        const playback = buildXtreamVodPlayback({
            vodItem: this.sheets.known(playlist, String(id)),
            playlist,
            streamUrlOf: (item) => this.urls.constructVodUrl(playlist, item),
            routeVodId: vodId,
            // As `playFromProviderSource` chooses between its two starts.
            position: isResumablePosition(position) ? position : null,
            savedLengthSeconds: position?.durationSeconds,
            savedAudioCodec: position?.audioCodec,
        });
        if (!playback) return;
        const drop = this.ahead.press(playback, () =>
            this.place.takesKnownPlace(playlist, playback.streamUrl)
        );
        if (drop) this.dropUnlessOpened(drop);
    }

    /** A copy here or coming plays instead; a list not read yet hides one. */
    private onDisk(playlistId: string, vodId: number): boolean {
        return (
            !this.downloads.hasAuthoritativeDownloadList() ||
            this.downloads.isDownloaded(vodId, playlistId, 'vod') ||
            this.downloads.isDownloading(vodId, playlistId, 'vod')
        );
    }

    /** No other copy is pinned, read a moment ago under the sheet's own keys. */
    private playsHere(
        playlist: XtreamPlaylistData,
        id: string | number
    ): boolean {
        const keys = this.pinKeys(playlist, id);
        const { unpinned } = this;
        if (!keys || unpinned?.keys !== keys.join('\n')) return false;
        const age = Date.now() - unpinned.at;
        return age >= 0 && age < ACCOUNT_AHEAD_FRESH_MS;
    }

    /** The keys the sheet looks its pin up under; null: the film has no name. */
    private pinKeys(
        playlist: XtreamPlaylistData,
        id: string | number
    ): readonly string[] | null {
        const vodItem = this.sheets.known(playlist, String(id));
        const movie = resolveVodMultiSourceMovie({
            playlistId: playlist.id,
            playlistName: playlist.name,
            vodId: Number(id),
            vodInfo: hasUsableXtreamVodMetadata(vodItem)
                ? getXtreamVodInfo(vodItem)
                : null,
            // The list's name, when the detail has none: not known here.
            catalogItem: null,
        });
        return movie && pinKeysFor(movie).lookup;
    }

    /**
     * The button let go without its click (the pointer left it first): the
     * film goes at once, its place with it. A click opens the sheet in the
     * very task that follows; Enter, in that of the press itself, before this
     * is even heard.
     */
    private dropUnlessOpened(drop: () => void): void {
        let opens = this.router.currentNavigation() !== null;
        const opening = this.router.events.subscribe((event) => {
            if (event instanceof NavigationStart) opens = true;
        });
        const ends = ['pointerup', 'pointercancel', 'dragend', 'keyup'];
        const over = (): void => {
            for (const end of ends) window.removeEventListener(end, over, true);
            setTimeout(() => {
                opening.unsubscribe();
                if (!opens) drop();
            });
        };
        for (const end of ends) window.addEventListener(end, over, true);
    }
}
