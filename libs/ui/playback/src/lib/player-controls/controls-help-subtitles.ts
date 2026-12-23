import {
    InjectionToken,
    type Signal,
    computed,
    effect,
    inject,
    signal,
    untracked,
} from '@angular/core';
import type { ControlsTitleMemory } from './controls-title-memory';
import type {
    PlayerController,
    PlayerControlsState,
    PlayerTrack,
} from './player-controls.model';
import { findFullSubtitleTrack, isForcedTrack } from './preferred-language';
import { keptLabel, trackByLabel } from './track-by-label';

/**
 * Idea 16: the subtitles that come by themselves — while the sound is cut,
 * and after a short jump back, up to where the film was.
 */
export interface PlayerHelpSubtitles {
    readonly whenMuted: Signal<boolean>;
    readonly afterBack: Signal<boolean>;
    /** Their language: the settings' one for subtitles, else the app's. */
    readonly language: Signal<string>;
}

/** Provided by the player view; absent, no subtitle comes by itself. */
export const PLAYER_HELP_SUBTITLES = new InjectionToken<PlayerHelpSubtitles>(
    'PLAYER_HELP_SUBTITLES'
);

/** Further back, another passage is looked for, not a missed sentence. */
export const HELP_BACK_MAX_SECONDS = 30;
/**
 * A film just opened first gets its own subtitles: those its title
 * remembers, those of the « show subtitles » setting.
 */
export const HELP_SETTLED_MS = 1500;
/** Jumps this close to each other are one move: ±10 s pressed again. */
export const HELP_SAME_MOVE_MS = 3000;
/** Right after a jump, the picture may still be read where it was. */
const JUMP_SLACK_SECONDS = 3;

/** By name too: the next episode may give the same number to another track. */
interface ShownSubtitles {
    readonly track: PlayerTrack;
    /** What showed before it, by its label; undefined: nothing did. */
    readonly before: string | undefined;
}

/** What the player controls give, themselves. */
export interface HelpSubtitlesControls {
    readonly controller: Signal<PlayerController>;
    readonly state: Signal<PlayerControlsState>;
    readonly hasVolume: Signal<boolean>;
    readonly displayVolume: Signal<number>;
    readonly titleMemory: Pick<ControlsTitleMemory, 'subtitlesChosen'>;
}

/**
 * Shows the full subtitles of {@link PlayerHelpSubtitles.language} while a
 * reason stands, then puts back what showed before. It speaks to the engine
 * itself, not through the memory per title: nothing is remembered as chosen
 * for the film. Subtitles already on stay as they are — only a forced track,
 * nearly empty, gives its place —, and a choice made in the menu meanwhile
 * wins until the reason ends.
 *
 * Only tracks already listed: a film the element plays as it is lists none
 * before it moves to the relay, which reloads the picture; cutting the sound
 * never asks for that.
 */
export class ControlsHelpSubtitles {
    private readonly settings = inject(PLAYER_HELP_SUBTITLES, {
        optional: true,
    });
    /** The second the film had reached when it jumped back. */
    private readonly until = signal<number | null>(null);
    /** Where the move of the last jump began, and when that jump was. */
    private began = 0;
    private jumpedAt = -Infinity;
    /** The picture was seen before that second: reaching it ends the help. */
    private behind = false;
    private engine: PlayerController | null = null;
    private runningSince: number | null = null;
    private shown: ShownSubtitles | null = null;
    /** Its track left the list: a relay that restarts brings it back. */
    private lost = false;
    private chosen = 0;
    private declined = false;

    private readonly wanted = computed(() => {
        const { settings, controls } = this;
        if (!settings) return false;
        const muted =
            settings.whenMuted() &&
            controls.hasVolume() &&
            controls.displayVolume() === 0;
        return muted || (settings.afterBack() && this.until() !== null);
    });

    constructor(private readonly controls: HelpSubtitlesControls) {
        if (!this.settings) return;
        effect(() => {
            const state = controls.state();
            const engine = controls.controller();
            const chosen = controls.titleMemory.subtitlesChosen();
            untracked(() => this.heard(state.positionSeconds));
            const wanted = this.wanted();
            untracked(() => this.follow(engine, state, chosen, wanted));
        });
    }

    /**
     * The film jumped by `seconds` from `from` (`ControlsJumps.by`). Jumps
     * pressed one after the other count together: too far back in all, the next
     * one brings no subtitles either.
     */
    jumped(from: number, seconds: number): void {
        const now = Date.now();
        const same = now - this.jumpedAt < HELP_SAME_MOVE_MS;
        const to = Math.max(0, from + seconds);
        this.jumpedAt = now;
        this.began = Math.max(
            untracked(this.until) ?? (same ? this.began : 0),
            from
        );
        this.behind = false;
        this.until.set(
            to < this.began && this.began - to <= HELP_BACK_MAX_SECONDS
                ? this.began
                : null
        );
    }

    /** Ends the help of a jump back once the film is where it was. */
    private heard(position: number): void {
        const until = this.until();
        if (until === null) return;
        const elsewhere =
            position < until - HELP_BACK_MAX_SECONDS - JUMP_SLACK_SECONDS;
        const passed =
            position >= until &&
            (this.behind || position > until + JUMP_SLACK_SECONDS);
        if (elsewhere || passed) this.until.set(null);
        else if (position < until) this.behind = true;
    }

    private follow(
        engine: PlayerController,
        state: PlayerControlsState,
        chosen: number,
        wanted: boolean
    ): void {
        if (engine !== this.engine) {
            this.engine = engine;
            this.runningSince = null;
            this.shown = null;
            this.declined = false;
            this.jumpedAt = -Infinity;
        }
        if (state.status === 'playing' || state.status === 'paused') {
            this.runningSince ??= Date.now();
        }
        if (chosen !== this.chosen) {
            this.chosen = chosen;
            this.shown = null;
            this.declined = wanted;
        }
        if (!wanted) {
            this.declined = false;
            this.putBack(state);
        } else if (this.shown) {
            this.keep(state, this.shown);
        } else if (!this.declined) {
            this.show(state);
        }
    }

    private show(state: PlayerControlsState): void {
        const { settings, runningSince } = this;
        if (!settings || runningSince === null) return;
        if (Date.now() - runningSince < HELP_SETTLED_MS) return;
        const selected = state.subtitleTracks.find((track) => track.selected);
        if (selected && !isForcedTrack(selected)) return;
        const track = findFullSubtitleTrack(
            state.subtitleTracks,
            settings.language()
        );
        if (!track) return;
        this.shown = { track, before: selected && keptLabel(selected) };
        this.lost = false;
        this.select(track.id);
    }

    private keep(state: PlayerControlsState, shown: ShownSubtitles): void {
        const tracks = state.subtitleTracks;
        const track = findSame(tracks, shown.track);
        if (!track && tracks.length > 0) {
            // Another source: its own subtitles first, as when it opens.
            this.shown = null;
            this.runningSince = Date.now();
            return;
        }
        if (track && this.lost && !tracks.some(({ selected }) => selected)) {
            this.select(track.id);
        }
        this.lost = !track;
    }

    /**
     * What showed before, unless something else shows by now — a file picked
     * by hand. The track asked may not be said selected yet.
     */
    private putBack(state: PlayerControlsState): void {
        const shown = this.shown;
        if (!shown) return;
        this.shown = null;
        const tracks = state.subtitleTracks;
        const selected = tracks.find((track) => track.selected);
        const now = selected && keptLabel(selected);
        if (now && now !== keptLabel(shown.track) && now !== shown.before)
            return;
        this.select(trackByLabel(tracks, shown.before)?.id ?? -1);
    }

    /** The engine's own command: the memory per title keeps nothing of it. */
    private select(id: number): void {
        this.engine?.commands.setSubtitleTrack(id);
    }
}

function findSame(
    tracks: readonly PlayerTrack[],
    { id, label }: PlayerTrack
): PlayerTrack | undefined {
    return tracks.find((track) => track.id === id && track.label === label);
}
