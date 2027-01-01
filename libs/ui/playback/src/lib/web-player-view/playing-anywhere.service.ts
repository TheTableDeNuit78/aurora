import { HttpClient } from '@angular/common/http';
import {
    computed,
    DestroyRef,
    inject,
    Injectable,
    signal,
    untracked,
    type Signal,
} from '@angular/core';
import { LIVE_ELSEWHERE, type LiveElsewhere } from '@iptvnator/services';
import {
    AURORA_ELSEWHERE_LOST_GLOBAL,
    AURORA_ELSEWHERE_PLAYING_EVENT,
    AURORA_ELSEWHERE_PLAYING_GLOBAL,
    hearOthersSeen,
    parseAuroraPlayingStopped,
    parseAuroraPlayingUrls,
    type AuroraElsewhereStop,
    type OtherPlayerReads,
} from '@iptvnator/shared/interfaces';
import { firstValueFrom, from, map, timeout } from 'rxjs';
import {
    readElsewhereSeen,
    readElsewhereStops,
    readElsewhereUrls,
} from './elsewhere-globals';
import { SeenThisEveningService } from './seen-this-evening.service';
import { pcStopsUrl } from './pc-stops-url';
import { PlayingStreamsService } from './playing-streams.service';

/**
 * C407 D, the other way: the phone asks its PC's server for the stops it
 * keeps right before « Compte plein » would show, and shows it after this
 * long at most (an answer of a few hundred bytes on the home Wi-Fi): a PC
 * that does not answer only delays the sheet as it was before.
 */
export const PC_STOPS_READ_TIMEOUT_MS = 2_000;

/**
 * T3, step 5 (« le téléphone lit »): what this app's players read
 * and what Hugo's phone reads, as the PC's server tells the page — for the
 * downloads' pause (3R-T3-tel-pendant-telechargement): the provider keeps the most
 * recent connection, so the phone and this PC's download of a one-place
 * account would cut each other, as this app's player did before C226 b.
 * What the phone reads never counts for « Compte plein » or a 407: there the
 * phone is someone else, as the provider sees it. So its stops are not this
 * app's (`stoppedWithin`): a stream the phone just let go, still counted by
 * the provider, must not be taken for ours, or a refusal would read as a dead
 * channel. C407 D (Hugo, 8 Dec 2026 at 13:04: « tu fais le D »): except the
 * stops the phone SAID, for « Compte plein » alone
 * ({@link elsewhereStoppedWithin}) — the place the provider keeps ~5 min
 * after Hugo closed a film on his phone is his, not someone else's. And the
 * other way, on the phone: the stops its PC said ({@link
 * refreshElsewhereStops}), read only when « Compte plein » would show. Who
 * either saw on an account this evening comes with them (`SeenThisEveningService`).
 */
@Injectable({ providedIn: 'root' })
export class PlayingAnywhereService {
    private readonly streams = inject(PlayingStreamsService);
    private readonly othersSeen = inject(SeenThisEveningService);
    /** The phone's read of its PC's stops, signed by the source interceptor. */
    private readonly http = inject(HttpClient);
    private readonly liveElsewhere = inject(LIVE_ELSEWHERE);
    private readonly elsewhere = signal<readonly string[]>(
        readElsewhereUrls(AURORA_ELSEWHERE_PLAYING_GLOBAL)
    );
    private readonly elsewhereLost = signal<readonly string[]>([]);
    private readonly elsewhereStops =
        signal<readonly AuroraElsewhereStop[]>(readElsewhereStops());
    private readonly pcReading = signal<readonly string[]>([]);
    /**
     * On his PC, the films handed to VLC or another player
     * (DEFAUT-PC-VLC-PERD-LA-PLACE-F5), as the app says them. Never for
     * « Compte plein »: a film that starts here does not close that window.
     */
    readonly otherPlayer = signal<OtherPlayerReads>({
        playing: [],
        resting: [],
    });

    /** What the phone alone reads now (none of this app's players). */
    readonly elsewhereNow: Signal<readonly string[]> =
        this.elsewhere.asReadonly();

    /**
     * 3R-TEL-PLACE-PERDUE-DITE-AU-PC-F1: of {@link elsewhereNow}, what holds
     * a place — for « Compte plein » alone: a film cut on the phone holds
     * none, whoever cut it does, and the sheet must not say « ton
     * téléphone ». The downloads' pause keeps the whole list: a download that
     * went on then would take the place back from that person.
     */
    readonly elsewhereHeldNow: Signal<readonly string[]> = computed(() => {
        const lost = this.elsewhereLost();
        return this.elsewhere().filter((url) => !lost.includes(url));
    });

    /**
     * 4-IDEE-13-COMPTE-PLEIN-DIT-TON-TELEPHONE-F1 (2/2): on the phone, what
     * its PC said it reads, as {@link refreshElsewhereStops} last read it —
     * for « Compte plein » alone, to say « ton PC ». Never on the PC.
     */
    readonly pcReadingNow: Signal<readonly string[]> =
        this.pcReading.asReadonly();

    readonly playingNow: Signal<readonly string[]> = computed(() =>
        joined(
            this.streams.playingNow(),
            this.elsewhere(),
            this.otherPlayer().playing
        )
    );

    /** {@link playingNow} without this app's films asleep (IDEE-160). */
    readonly connectedNow: Signal<readonly string[]> = computed(() =>
        joined(
            this.streams.connectedNow(),
            this.elsewhere(),
            this.otherPlayer().playing
        )
    );

    /**
     * {@link playingNow}, and what VLC left in a long pause: he may play it
     * again there, and nothing but the downloads' pause has to remember it.
     */
    readonly openNow: Signal<readonly string[]> = computed(() =>
        joined(this.playingNow(), this.otherPlayer().resting)
    );

    constructor() {
        if (typeof window === 'undefined') return;
        const take = () => {
            this.elsewhere.set(
                readElsewhereUrls(AURORA_ELSEWHERE_PLAYING_GLOBAL)
            );
            // Cut on the phone: this app's stops from before go too.
            const known = this.elsewhereLost();
            const lost = readElsewhereUrls(AURORA_ELSEWHERE_LOST_GLOBAL);
            for (const url of lost)
                if (!known.includes(url)) this.streams.noteLoss(url);
            this.elsewhereLost.set(lost);
            this.elsewhereStops.set(readElsewhereStops());
            this.othersSeen.learn(readElsewhereSeen());
        };
        untracked(take);
        window.addEventListener(AURORA_ELSEWHERE_PLAYING_EVENT, take);
        inject(DestroyRef).onDestroy(() =>
            window.removeEventListener(AURORA_ELSEWHERE_PLAYING_EVENT, take)
        );
    }

    /**
     * C407 D: the streams the phone said it stopped less than `withinMs` ago,
     * one per stop as {@link PlayingStreamsService.stoppedWithin} — for
     * « Compte plein » alone, never a 407.
     */
    elsewhereStoppedWithin(withinMs: number, nowMs: number): string[] {
        return untracked(this.elsewhereStops)
            .filter(
                (stop) =>
                    nowMs - stop.at < withinMs &&
                    this.streams.losses.mayCount(stop)
            )
            .map(({ url }) => url);
    }

    /**
     * C407 D, the other way: on the phone served by the PC, the stops its PC
     * and the other phones said, asked of the PC's server — this phone's own
     * left out, it counts them itself — right before « Compte plein » would
     * show; never on a timer. Read: {@link elsewhereStoppedWithin} gives
     * them now. Nothing asked on the PC (its main process hands them over)
     * nor on a page with no PC's server; no answer in time: what was read
     * before stays. 4-IDEE-13-COMPTE-PLEIN-DIT-TON-TELEPHONE-F1 (2/2): in the
     * same answer, what the PC reads now ({@link pcReadingNow}); with no
     * answer, nothing — a PC not heard is never named. And the places the PC
     * lost (3R-TEL-IGNORE-PLACE-PERDUE-DU-PC-F1): this phone's stops from
     * before go, so it is asked too when they alone would let a start go.
     * The mobile app, 5.1: the phone's app asks his backup instead
     * ({@link LIVE_ELSEWHERE}), and hears each of his devices.
     */
    async refreshElsewhereStops(nowMs: () => number = Date.now): Promise<void> {
        if (typeof window === 'undefined' || window.electron) return;
        const url = pcStopsUrl();
        const asked = url
            ? this.http
                  .get<unknown>(url)
                  .pipe(map((body) => saidByPc(body, nowMs())))
            : this.liveElsewhere && from(this.liveElsewhere());
        if (!asked) return;
        try {
            const said = await firstValueFrom(
                asked.pipe(timeout(PC_STOPS_READ_TIMEOUT_MS))
            );
            this.elsewhereStops.set(said?.stopped ?? []);
            this.pcReading.set(said?.pcPlaying ?? []);
            for (const { url, at } of said?.pcLost ?? [])
                this.streams.noteLoss(url, at);
            this.othersSeen.learn(said?.seen ?? [], nowMs());
        } catch {
            // No answer in time, or a failure: what was read before stays;
            // the PC's reading, never guessed, goes.
            this.pcReading.set([]);
        }
    }
}

/** The first list itself when there is nothing to add: it did not change. */
function joined(
    first: readonly string[],
    ...others: readonly (readonly string[])[]
): readonly string[] {
    return others.some(({ length }) => length)
        ? first.concat(...others)
        : first;
}

/** Its server's answer, « how long ago » on its clock, on this one's. */
function saidByPc(body: unknown, at: number): LiveElsewhere {
    const answer = body as {
        stopped?: unknown;
        pc?: unknown;
        pcLost?: unknown;
        othersSeen?: unknown;
    } | null;
    const stops = (said: unknown) =>
        parseAuroraPlayingStopped(said).map(({ url, agoMs }) => ({
            url,
            at: at - agoMs,
        }));
    return {
        stopped: stops(answer?.stopped),
        pcPlaying: parseAuroraPlayingUrls(answer?.pc),
        pcLost: stops(answer?.pcLost),
        seen: hearOthersSeen(answer?.othersSeen, at),
    };
}
