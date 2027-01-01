import {
    DestroyRef,
    InjectionToken,
    Signal,
    computed,
    effect,
    inject,
    signal,
    untracked,
} from '@angular/core';
import {
    phoneApp,
    phoneFilmBack,
    phoneHandedFilm,
} from '@iptvnator/shared/interfaces';
import { formatTime } from './controls-format.utils';
import { PLAYER_TITLE_SOURCE } from './controls-title-memory';
import type { PlayerControlsState } from './player-controls.model';

/** Resumed past this many seconds, the player offers to start over (the old player's 10 s). */
export const RESUME_OFFER_MIN_SECONDS = 10;
/** How long « Recommencer à 0:00 » stays once it shows. */
export const RESUME_OFFER_SECONDS = 10;
/** « Vu » starts at 0.9 of a film, the next episode's card 30 s before its end. */
const PLAYED_ELSEWHERE_MAX = 0.95;

/**
 * « Tu reprends à 1:23:45 — Recommencer à 0:00 » (C143 a; each part names its
 * own second since 3R-RECOMMENCER-PAS-A-ZERO-F1: « Reprise à 1:23:45 —
 * Recommencer depuis le début » read as starting over at 1:23:45), held by the
 * player view rather than by the controls: the view outlives the engine
 * remount a recovery or a source switch causes, so one launch offers it once
 * and a remount neither shows it again nor restarts its 10 s (the old
 * player's D313, where a republished playback re-decided the resume).
 */
export interface PlayerResumeOffer {
    /** Where this playback resumed, while the offer stands; null otherwise. */
    readonly position: Signal<number | null>;
    /** The controls show it: its 10 s start, once. */
    shown(): void;
    /**
     * The controls hid it — the title loads again (the sound relay taking
     * over, a remount): its 10 s wait until it shows again.
     */
    hidden(): void;
    /** Started over or closed: gone for this playback. */
    dismiss(): void;
}

/** Provided by the player view; absent, the controls offer nothing. */
export const PLAYER_RESUME_OFFER = new InjectionToken<PlayerResumeOffer>(
    'PLAYER_RESUME_OFFER'
);

export interface ControlsResumeDeps {
    readonly state: Signal<PlayerControlsState>;
    readonly canSeek: Signal<boolean>;
    readonly seekTo: (seconds: number) => void;
}

/** What the player controls give their resume offer. */
export interface ResumeControls {
    readonly state: Signal<PlayerControlsState>;
    readonly canSeek: Signal<boolean>;
    controller(): { readonly commands: { seekTo(seconds: number): void } };
}

/**
 * The resume offer of the player controls, which pass themselves while their
 * fields are still being set: each member is read when it is used.
 */
export function resumeOf(controls: ResumeControls): ControlsResumeDeps {
    return {
        state: computed(() => controls.state()),
        canSeek: computed(() => controls.canSeek()),
        seekTo: (seconds) => controls.controller().commands.seekTo(seconds),
    };
}

/**
 * What the bandeau says. `offer`: « Tu reprends à … — Recommencer à
 * 0:00 ». C491 A (Hugo, 10 Dec 2026 at 21:50: « 491A »), on a film its
 * server lets jump nowhere (`jumpsBlocked`), in place of an offer that would
 * lie — the film already plays from its start: `resume-refused`, « Ce film ne
 * peut pas reprendre à … : son serveur ne permet pas d'avancer. Il part du
 * début. »; `jumps-refused`, a jump asked on such a film that resumed nothing.
 * `sound-unread` (APK-MOBILE.md, 4.19), before any of them: the film plays
 * without its sound, which nothing in the phone reads; another player may.
 */
export type ControlsResumeKind =
    'offer' | 'resume-refused' | 'jumps-refused' | 'sound-unread';

/**
 * The bandeau shows once the engine plays (or holds, paused) the resumed
 * title — not while it still loads, so a slow stream does not spend its 10 s
 * on a black screen, which the old player did on its converted MKVs — and
 * offers to start over only where a seek can take it back to 0.
 */
export class ControlsResume {
    readonly visible: Signal<boolean>;
    /** What it says; null: nothing. */
    readonly kind: Signal<ControlsResumeKind | null>;
    /**
     * « 1:23:45 », where it resumed — the engine's word first, the one the
     * bar shows — or the position it could not reach.
     */
    readonly label: Signal<string>;
    /** « MP2 »: the sound nothing here reads. */
    readonly sound: Signal<string>;
    /** A refused jump says why again, for 10 s; null: it does not. */
    private readonly refusal = signal<
        'resume-refused' | 'jumps-refused' | null
    >(null);
    /** Said for 10 s, or closed: once a film, ⚙ says it after that. */
    private readonly soundSaid = signal(false);
    private readonly title = inject(PLAYER_TITLE_SOURCE, { optional: true });
    /** The resume this film could not reach, kept to say it again. */
    private readonly refusedPosition = signal<number | null>(null);
    /** Said again once per playback (C491 A: « le redisent une fois »). */
    private refusalSaid = false;

    constructor(
        private readonly deps: ControlsResumeDeps,
        private readonly offer: PlayerResumeOffer | null = inject(
            PLAYER_RESUME_OFFER,
            { optional: true }
        )
    ) {
        const offered = computed<ControlsResumeKind | null>(() => {
            if ((this.offer?.position() ?? null) === null) return null;
            const { status, isLive, jumpsBlocked } = this.deps.state();
            if (isLive || (status !== 'playing' && status !== 'paused')) {
                return null;
            }
            if (jumpsBlocked) return 'resume-refused';
            return this.deps.canSeek() ? 'offer' : null;
        });
        this.sound = computed(() => this.deps.state().unheardSound ?? '');
        const unread = computed(() => {
            const { status } = this.deps.state();
            return (
                this.sound() !== '' &&
                !this.soundSaid() &&
                (status === 'playing' || status === 'paused')
            );
        });
        this.kind = computed(() =>
            unread() ? 'sound-unread' : (this.refusal() ?? offered())
        );
        this.visible = computed(() => this.kind() !== null);
        effect((onCleanup) => {
            // The next film loads without a sound to speak of first.
            if (this.sound() === '') untracked(() => this.soundSaid.set(false));
            if (!unread()) return;
            const timer = setTimeout(
                () => this.soundSaid.set(true),
                RESUME_OFFER_SECONDS * 1000
            );
            onCleanup(() => clearTimeout(timer));
        });
        this.label = computed(() =>
            formatTime(
                this.deps.state().resumedSeconds ??
                    this.offer?.position() ??
                    this.refusedPosition() ??
                    0
            )
        );
        // 3R-HTML5-SAUT-EPISODE-SANS-SON (the 5th window, 4 Dec 2026): its
        // 10 s count while it shows only. A title whose sound the browser
        // drops plays 1 s or so, then goes to the sound relay, which loads
        // again (2.4 s in the e2e): the bandeau hid meanwhile and lost them.
        effect(() => {
            const kind = offered();
            const over = unread();
            untracked(() => {
                if (kind === 'resume-refused') {
                    this.refusedPosition.set(this.offer?.position() ?? null);
                }
                if (kind !== null && !over) this.offer?.shown();
                else this.offer?.hidden();
            });
        });
        // The next film in the same player (an episode, a remount of its
        // source) loads without a timeline first: what was said, and the
        // resume it could not reach, were the last film's.
        const blocked = computed(() => this.deps.state().jumpsBlocked === true);
        effect(() => {
            if (blocked()) return;
            untracked(() => {
                this.refusalSaid = false;
                this.refusedPosition.set(null);
                this.refusal.set(null);
            });
        });
        effect((onCleanup) => {
            if (this.refusal() === null) return;
            const timer = setTimeout(
                () => this.refusal.set(null),
                RESUME_OFFER_SECONDS * 1000
            );
            onCleanup(() => clearTimeout(timer));
        });
        inject(DestroyRef).onDestroy(() =>
            window.removeEventListener('aurora:app', this.goOnFromThere)
        );
    }

    /** « Recommencer à 0:00 »: back to 0, and the bandeau goes. */
    restart(): void {
        this.deps.seekTo(0);
        this.offer?.dismiss();
    }

    /** « Ouvrir dans un autre lecteur », where the film is. */
    openElsewhere(): void {
        const film = this.title?.resolvedPlayback?.();
        this.close();
        if (!film) return;
        const { positionSeconds: startTime, durationSeconds } =
            this.deps.state();
        const knownDurationSeconds =
            film.knownDurationSeconds ?? durationSeconds ?? undefined;
        phoneApp()?.tell(
            'openExternal',
            film.streamUrl,
            film.title,
            startTime,
            phoneHandedFilm({ ...film, startTime, knownDurationSeconds })
        );
        window.addEventListener('aurora:app', this.goOnFromThere);
    }

    /**
     * That player closed, this one goes on from where it left the film: its
     * own older second would be written over that one. A film played to its
     * end there is « Vu » here too, short of what starts the next episode.
     */
    private readonly goOnFromThere = (event: Event): void => {
        const back = phoneFilmBack(event);
        const playing = this.title?.resolvedPlayback?.()?.streamUrl;
        if (!back || back.film.url !== playing) return;
        const { positionSeconds, durationSeconds = Infinity } = back.position;
        this.deps.seekTo(
            Math.min(positionSeconds, durationSeconds * PLAYED_ELSEWHERE_MAX)
        );
    };

    /** The ×: the bandeau goes, the playback stays where it resumed. */
    close(): void {
        // What it covered shows then, its own 10 s whole.
        if (this.kind() === 'sound-unread') return this.soundSaid.set(true);
        this.refusal.set(null);
        this.offer?.dismiss();
    }

    /**
     * C491 A: a jump asked (±10 s, the arrows, the bar) on a film that cannot
     * jump. The bandeau says why again — the resume it could not reach, else
     * that its server lets it jump nowhere — once per playback, and never
     * over itself.
     */
    refuseJump(): void {
        if (this.refusalSaid || this.visible()) return;
        this.refusalSaid = true;
        this.refusal.set(
            this.refusedPosition() !== null ? 'resume-refused' : 'jumps-refused'
        );
    }
}
