import { Injectable, computed, signal } from '@angular/core';
import { EpgProgram, epgProviderClockMs } from '@iptvnator/shared/interfaces';
import type { PlayerStartOverHost } from '@iptvnator/ui/playback';
import {
    canStartOverXtreamProgramme,
    getProgramTimestampSeconds,
    type XtreamReplayAhead,
} from './xtream-live-archive-actions';
import type { XtreamLiveChannelItem } from './xtream-live-channel-navigation.service';

/** What Direct tells its player's « Revoir depuis le début » (idea 17). */
export interface XtreamLiveStartOverSource {
    /**
     * The channel the built-in player plays live, when the account can play
     * an archive at all; null otherwise (an archive playing, an external
     * player, nothing).
     */
    readonly liveChannel: () => XtreamLiveChannelItem | null;
    /** The programme on air on that channel, from its guide. */
    readonly programOnAir: () => EpgProgram | null;
    /** The archive programme the built-in player plays, or null. */
    readonly archiveProgram: () => EpgProgram | null;
    /** Direct's clock (its 30 s tick), in local milliseconds. */
    readonly nowMs: () => number;
    /** The account's guide offset (`resolvedEpgOffsetMinutes`). */
    readonly offsetMinutes: () => number;
    /** Plays an archive programme, the way the programme dialog does. */
    readonly play: (
        program: EpgProgram,
        channel: XtreamLiveChannelItem
    ) => void;
    /** The button goes down on it (`askListAhead`). */
    readonly ahead: XtreamReplayAhead;
    /** Direct's « Retour au direct ». */
    readonly backToLive: () => void;
    /**
     * Nothing else on screen goes back to the broadcast (a phone, without the
     * PC's ribbon): the corner does, from any programme (the mobile app, 6.5).
     */
    readonly alone?: () => boolean;
}

/**
 * Idea 17 (CHOISIES.md:80-83, C105): « Revoir depuis le début » — the
 * programme on air on the channel Direct plays, replayed from its start out
 * of the channel's archive. The old Aurora left it unfinished (D628,
 * `docs/IDEES.md:46`); IPTVnator's programme dialog already replays a
 * programme on air (`epgDialogActionFor`), and this brings it to the player,
 * through the same `playCatchup`. Provided under `PLAYER_START_OVER`.
 */
@Injectable()
export class XtreamLiveStartOver implements PlayerStartOverHost {
    private readonly source = signal<XtreamLiveStartOverSource | null>(null);

    private readonly onAir = computed(() => {
        const source = this.source();
        const channel = source?.liveChannel() ?? null;
        const program = source?.programOnAir() ?? null;
        if (!source || !channel || !program) return null;
        const now = epgProviderClockMs(source.nowMs(), source.offsetMinutes());
        return canStartOverXtreamProgramme(channel, program, now)
            ? { channel, program }
            : null;
    });

    readonly programTitle = computed(
        () => this.onAir()?.program.title?.trim() || null
    );

    private judged: { program: EpgProgram; airing: boolean } | null = null;

    /**
     * An archive of a programme that was on air when it started: judged once
     * per programme, when it starts playing, so the way back stays while the
     * replay runs past the broadcast's end.
     */
    readonly replaying = computed(() => {
        const source = this.source();
        const program = source?.archiveProgram() ?? null;
        if (!source || !program) return false;
        if (source.alone?.()) return true;
        if (this.judged?.program !== program) {
            const now = epgProviderClockMs(Date.now(), source.offsetMinutes());
            const start = getProgramTimestampSeconds(
                program.start,
                program.startTimestamp
            );
            const stop = getProgramTimestampSeconds(
                program.stop,
                program.stopTimestamp
            );
            this.judged = {
                program,
                airing:
                    !!start &&
                    !!stop &&
                    start * 1000 <= now &&
                    now < stop * 1000,
            };
        }
        return this.judged.airing;
    });

    /** Direct's way to play an archive and to go back to the broadcast. */
    bind(source: XtreamLiveStartOverSource): void {
        this.source.set(source);
    }

    /** Only what the button names: a programme with no title shows none. */
    readonly startOver = (): void => {
        const onAir = this.onAir();
        if (onAir && this.programTitle())
            this.source()?.play(onAir.program, onAir.channel);
    };

    readonly startOverAhead = (event: PointerEvent): void => {
        const onAir = this.onAir();
        if (onAir) this.source()?.ahead(event, onAir.program, onAir.channel);
    };

    readonly backToLive = (): void => {
        if (this.replaying()) this.source()?.backToLive();
    };
}
