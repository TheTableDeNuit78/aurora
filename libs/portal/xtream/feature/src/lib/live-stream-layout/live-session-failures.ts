import { Injectable, Injector, inject, signal } from '@angular/core';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import {
    NetworkStatusService,
    StreamProbeService,
    StreamRefusalService,
} from '@iptvnator/services';
import {
    missesConnection,
    PlayingStreamsService,
} from '@iptvnator/ui/playback';
import { askRefusalReason, isRefusal } from '../xtream-refusal-reason';
import {
    injectLiveRefusalCheck,
    REFUSED_STREAM_HTTP_STATUS,
    type RefusalAccount,
} from './live-channel-refusal';

/**
 * 3R-WARN-DES-ECHEC: a failure tells its server's answer in the same turn
 * (`notePlayingStream`); an answer older than this is another attempt's.
 */
export const LIVE_FAILED_ANSWER_MS = 2_000;

/** How long a channel's failure, or its picture, says something of it. */
export const LIVE_SESSION_KEPT_MS = 30 * 60_000;

/** A channel by the id its stream is asked with. */
interface PlayedChannel {
    readonly xtream_id: number;
}

/** What a channel's own player last did here. */
interface LastStart {
    readonly played: boolean;
    readonly at: number;
}

/**
 * What the player saw of the channels Hugo started himself, since the app
 * opened: those that failed on their own account, and those whose picture
 * came. Nothing is ever asked of the provider for it, nothing is kept on
 * disk, and no tile shows it (Hugo, 18 Dec 2026 at 23:19: « c'est chiant si
 * ça fouille en arrière-plan »). It only keeps the channel's twins and
 * versions (idea 3, C235 b, C236 a) from losing 22 s again on one that just
 * failed (3R-JUMELLES-MORTES-WARN).
 */
@Injectable({ providedIn: 'root' })
export class LiveSessionStarts {
    private readonly last = new Map<string, LastStart>();
    private readonly changes = signal(0);

    note(playlistId: string, channelId: number, played: boolean): void {
        this.last.set(`${playlistId}:${channelId}`, {
            played,
            at: Date.now(),
        });
        this.changes.update((count) => count + 1);
    }

    /** Its picture came (`true`), it failed (`false`), or nothing is known. */
    of(playlistId: string, channelId: number): boolean | null {
        this.changes();
        const start = this.last.get(`${playlistId}:${channelId}`);
        return start && Date.now() - start.at < LIVE_SESSION_KEPT_MS
            ? start.played
            : null;
    }
}

/**
 * Direct's share of {@link LiveSessionStarts}, for the account shown, and the
 * word said when somebody else is on that account (C179): read once on the
 * account (`player_api.php`, no stream, no place taken) after the player was
 * refused, never before.
 */
export function injectLiveSessionFailures() {
    const starts = inject(LiveSessionStarts);
    const store = inject(XtreamStore);
    const streams = inject(PlayingStreamsService);
    const network = inject(NetworkStatusService);
    const probes = inject(StreamProbeService);
    const refusals = inject(StreamRefusalService);
    const injector = inject(Injector);
    // C179 (Hugo, 29 Nov 2026 at 02:27): the address refused while somebody
    // else is on the account, for the player's message; null once one plays.
    const accountInUse = signal<string | null>(null);
    const refusalIsTheChannels = injectLiveRefusalCheck((url, verdict) => {
        if (verdict === 'others') accountInUse.set(url);
        else if (accountInUse() === url) accountInUse.set(null);
    });
    const lastOf = (channelId: number): boolean | null => {
        const playlistId = store.currentPlaylist()?.id;
        return playlistId ? starts.of(playlistId, channelId) : null;
    };
    const noConnection = (streamUrl: string): boolean =>
        missesConnection(streamUrl, network.offlineSince(), probes);
    const justNow = (at: number | undefined): boolean =>
        at !== undefined && Date.now() - at < LIVE_FAILED_ANSWER_MS;
    const titleOf = (channel: PlayedChannel) => `live:${channel.xtream_id}`;
    /**
     * 4.29: on a network paid by the gigabyte, the provider may refuse them
     * all: its account is asked, and the player says it. Anywhere else, a
     * channel refused is the channel's own, and nothing is read.
     */
    const tellWhy = async (
        channel: PlayedChannel,
        streamUrl: string,
        status: number | null | undefined
    ): Promise<void> => {
        const account = store.currentPlaylist();
        if (!account || !refusals.onCountedNetwork()) return;
        const reason = await askRefusalReason(
            injector,
            account,
            titleOf(channel),
            status
        );
        // He went to another channel meanwhile: its own words stay.
        if (streams.refusalStatus(streamUrl) !== undefined)
            refusals.tell(streamUrl, reason);
    };
    return {
        /** It failed on its own account less than 30 min ago. */
        failed: (channelId: number): boolean => lastOf(channelId) === false,
        /** Its picture came less than 30 min ago. */
        works: (channelId: number): boolean => lastOf(channelId) === true,
        /** The player says « Pas de connexion Internet » of this address. */
        noConnection,
        /** The address refused while somebody else is on the account (C179). */
        accountInUse: accountInUse.asReadonly(),
        /**
         * The channel stopped for good, refused at its first request. A 404
         * or a 410 is the channel's own, whoever is on the account; another
         * error says nothing of it. A 407 — no status at all, to Chromium —
         * is read on the account: somebody else holds it (C179), or the
         * refusal is the channel's own (S2-1).
         */
        stopped(
            account: RefusalAccount,
            channel: PlayedChannel,
            streamUrl: string
        ): void {
            const status = streams.refusalStatus(streamUrl);
            refusals.tell(streamUrl, null);
            if (isRefusal(status) && status !== REFUSED_STREAM_HTTP_STATUS)
                void tellWhy(channel, streamUrl, status);
            if (status === 404 || status === 410)
                return starts.note(account.id, channel.xtream_id, false);
            if (status !== null && status !== REFUSED_STREAM_HTTP_STATUS)
                return;
            void refusalIsTheChannels(account, streamUrl).then((own) => {
                if (own) starts.note(account.id, channel.xtream_id, false);
            });
        },
        /**
         * 3R-WARN-DES-ECHEC: its server answered our player (a 2xx) right
         * before it failed — a 407 or no answer never did.
         */
        answeredNow: (streamUrl: string): boolean =>
            justNow(streams.answeredAt(streamUrl)),
        /**
         * DEFAUT-CHAINE-MUETTE-SANS-RELEVE: our player just gave up waiting
         * for it. Without the Internet, that says nothing of the channel.
         */
        silentNow: (streamUrl: string): boolean =>
            justNow(streams.silences.at(streamUrl)) && !noConnection(streamUrl),
        /**
         * No picture, and no doubt it is the channel's: its server answered,
         * or it said nothing while another version of it plays. Dead now.
         */
        failedWithoutPicture(
            account: Pick<RefusalAccount, 'id'>,
            channel: PlayedChannel
        ): void {
            starts.note(account.id, channel.xtream_id, false);
        },
        /** Its picture came: the account's word goes. */
        playing(
            account: Pick<RefusalAccount, 'id'>,
            channel: PlayedChannel
        ): void {
            accountInUse.set(null);
            refusals.played(account.id, titleOf(channel));
            starts.note(account.id, channel.xtream_id, true);
        },
    };
}
