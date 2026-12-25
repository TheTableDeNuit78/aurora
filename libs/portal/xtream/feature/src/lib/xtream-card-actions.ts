import { computed, inject, type Signal, signal } from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';
import { TranslateService } from '@ngx-translate/core';
import { normalizeDateLocale } from '@iptvnator/pipes/date-format';
import {
    PORTAL_PLAYBACK_POSITIONS,
    type PortalCatalogCardActions,
    VOD_WATCHED_FEEDBACK_KEYS,
    createLogger,
    createVodWatchedToggle,
    isPortalPlaybackWatched,
} from '@iptvnator/portal/shared/util';
import {
    XtreamApiService,
    type XtreamCredentials,
    XtreamKeptSheets,
    XtreamStore,
    XtreamUrlService,
    hiddenTitleNameOf,
} from '@iptvnator/portal/xtream/data-access';
import { DownloadsService } from '@iptvnator/services';
import { copyTextToClipboard } from '@iptvnator/services/clipboard-copy';
import {
    accountTitlesToldApart,
    phoneSaysCopied,
    titleDisplay,
    type XtreamVodDetails,
} from '@iptvnator/shared/interfaces';
import { createXtreamCatalogCountryScope } from './xtream-catalog-country-scope';

/** The film page's toasts: 5 s for « vu » (its toggle), 3 s for the link. */
const WATCHED_TOAST_MS = 5000;
const LINK_TOAST_MS = 3000;

/** The card whose « vu » is written, and the account it is of. */
interface PointedCard {
    readonly playlistId: string;
    readonly id: number;
    readonly name: string;
}

/** A film's sheet asked for as the menu opened on its card. */
interface PreparedSheet {
    readonly id: number;
    readonly playlistId: string;
    readonly details: Promise<XtreamVodDetails>;
}

/** A card's film id, as its progress and its star read it. */
function vodIdOf(item: Record<string, unknown>): number | null {
    const id = Number(item['xtream_id'] ?? item['stream_id']);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/**
 * The film rows of an Xtream card's menu (C75 A, Hugo, 19 Nov 2026 at
 * 14:29; the old card, `films.md` § 3.2). Nothing new behind them:
 * « Marquer comme vu » is the film page's toggle (`createVodWatchedToggle`,
 * the same full-progress row, the same refresh of the cards);
 * « Copier le lien du flux » copies the URL the film's player opens
 * (`XtreamUrlService`, the provider's container when the account's rows keep
 * none — the old one wrote `.mp4` for every film), asked for as the menu
 * opens, unless the card's hover just brought it; « Télécharger » is only
 * said possible here, the page opens the film's own download. Called in the
 * page's injection context, as the star is.
 */
export function createXtreamCardActions(
    contentType: Signal<string | null | undefined>
): PortalCatalogCardActions {
    const store = inject(XtreamStore);
    const playbackPositions = inject(PORTAL_PLAYBACK_POSITIONS);
    const api = inject(XtreamApiService);
    const urls = inject(XtreamUrlService);
    const kept = inject(XtreamKeptSheets);
    const downloads = inject(DownloadsService);
    const snackBar = inject(MatSnackBar);
    const translate = inject(TranslateService);
    const logger = createLogger('XtreamCardActions');

    const supported = computed(() => contentType() === 'vod');
    const toast = (message: string, duration: number) =>
        snackBar.open(message, undefined, {
            duration,
            panelClass: 'app-toast',
        });
    const positionOf = (id: number) =>
        store.playbackPositions().get(`vod_${id}`) ?? null;
    const positionsRead = computed(() => {
        const playlistId = store.currentPlaylist()?.id;
        return (
            !!playlistId &&
            store.positionsLoadState() === 'ready' &&
            store.positionsPlaylistId() === playlistId
        );
    });

    /**
     * The name the card wears (`gridCardLabels`): « FR - Cat Cam (2026) » is
     * « Cat Cam (2026) » under its poster, so in the toast too. The account's
     * set is the one its cards read already.
     */
    const countryScope = createXtreamCatalogCountryScope(contentType, store);
    const cardNameOf = (item: Record<string, unknown>): string => {
        const title = hiddenTitleNameOf(item);
        const account = countryScope();
        const countries = account && {
            apart: accountTitlesToldApart(account),
            language: normalizeDateLocale(
                translate.currentLang || translate.defaultLang
            ),
        };
        return titleDisplay(title, countries).cardName || title;
    };

    // One shared toggle, pointed at the card asked for before each write.
    const target = signal<PointedCard | null>(null);
    const watched = createVodWatchedToggle({
        playbackPositions,
        position: computed(() => {
            const card = target();
            return card ? positionOf(card.id) : null;
        }),
        // On the card at the click; `onPersisted` then reads the
        // account's rows again.
        applyPosition: (row) => {
            const card = target();
            if (card) store.showFilmPosition(card.playlistId, card.id, row);
        },
        positionReady: positionsRead,
        notify: (feedback) => {
            const name = target()?.name ?? '';
            toast(
                feedback === 'failed'
                    ? translate.instant(VOD_WATCHED_FEEDBACK_KEYS.failed)
                    : translate.instant(
                          feedback === 'marked'
                              ? 'WORKSPACE.CARD_MENU.MARKED_WATCHED'
                              : 'WORKSPACE.CARD_MENU.MARKED_UNWATCHED',
                          { name }
                      ),
                WATCHED_TOAST_MS
            );
        },
        // As the film page: never reload an account the viewer has left.
        onPersisted: (playlistId) =>
            store.currentPlaylist()?.id === playlistId
                ? store.loadAllPositions(playlistId)
                : undefined,
        logger,
    });

    const credentials = (): XtreamCredentials | null => {
        const playlist = store.currentPlaylist();
        if (!playlist?.serverUrl || !playlist.username) return null;
        return {
            serverUrl: playlist.serverUrl,
            username: playlist.username,
            password: playlist.password,
            userAgent: playlist.userAgent?.trim() || undefined,
            allowedOutputFormats: playlist.allowedOutputFormats,
        };
    };
    /**
     * The film's sheet: the answer its hovered card brought
     * (5-FILMS-COPIER-LIEN-DEJA-SU-F4), else asked of the provider.
     */
    const detailsOf = async (
        id: number,
        account: XtreamCredentials
    ): Promise<XtreamVodDetails> => {
        const playlistId = store.currentPlaylist()?.id;
        const known =
            playlistId && (await kept.answerJustAhead('vod', playlistId, id));
        return known
            ? (JSON.parse(known) as XtreamVodDetails)
            : api.getVodInfo(account, id);
    };
    /** The open menu's film: its link is ready by the click. */
    let prepared: PreparedSheet | null = null;
    const sheetOf = (id: number, account: XtreamCredentials) =>
        prepared?.id === id &&
        prepared.playlistId === store.currentPlaylist()?.id
            ? prepared.details
            : detailsOf(id, account);
    const ownLinkOf = (
        item: Record<string, unknown>,
        account: XtreamCredentials
    ) => urls.constructVodUrl(account, item as unknown as XtreamVodDetails);
    const linkOf = async (
        item: Record<string, unknown>,
        id: number,
        account: XtreamCredentials
    ): Promise<string> => {
        const own = ownLinkOf(item, account);
        if (own) return own;
        const details = await sheetOf(id, account);
        // A provider answering for another film must not give its link.
        if (Number(details?.movie_data?.stream_id) !== id) return '';
        return urls.constructVodUrl(account, details);
    };

    return {
        supported,
        canDownload: computed(() => supported() && downloads.isAvailable()),
        isWatched: (item) => {
            const id = vodIdOf(item);
            return id !== null && isPortalPlaybackWatched(positionOf(id));
        },
        canToggleWatched: (item) => {
            const id = vodIdOf(item);
            return (
                supported() && id !== null && positionsRead() && !watched.busy()
            );
        },
        toggleWatched: async (item) => {
            const id = vodIdOf(item);
            const playlistId = store.currentPlaylist()?.id;
            if (!supported() || id === null || !playlistId) return false;
            // The card being written keeps its name and its row.
            if (watched.busy()) return false;
            target.set({ playlistId, id, name: cardNameOf(item) });
            return watched.toggle({
                playlistId,
                contentXtreamId: id,
                stillCurrent: () => store.currentPlaylist()?.id === playlistId,
            });
        },
        prepareLink: (item) => {
            prepared = null;
            const id = vodIdOf(item);
            const account = credentials();
            const playlistId = store.currentPlaylist()?.id;
            if (!supported() || id === null || !account || !playlistId) return;
            if (ownLinkOf(item, account)) return;
            const now = { id, playlistId, details: detailsOf(id, account) };
            prepared = now;
            // Failed before the click: forgotten, the click asks again.
            void now.details.catch(() => {
                if (prepared === now) prepared = null;
            });
        },
        copyLink: async (item) => {
            const id = vodIdOf(item);
            const account = credentials();
            try {
                const link =
                    supported() && id !== null && account
                        ? await linkOf(item, id, account)
                        : '';
                if (!link) throw new Error('No stream link for this film');
                await copyTextToClipboard(link);
                // The old toast's words, « Lien copié ».
                if (!phoneSaysCopied())
                    toast(
                        translate.instant('WORKSPACE.CARD_MENU.LINK_COPIED'),
                        LINK_TOAST_MS
                    );
                return true;
            } catch (error) {
                logger.error('Copying the film link failed', error);
                toast(
                    translate.instant('DOWNLOADS.URL_COPY_FAILED'),
                    LINK_TOAST_MS
                );
                return false;
            }
        },
    };
}
