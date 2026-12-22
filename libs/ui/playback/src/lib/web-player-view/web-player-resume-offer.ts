import {
    DestroyRef,
    Injectable,
    InjectionToken,
    type Provider,
    type Signal,
    type Type,
    computed,
    effect,
    forwardRef,
    inject,
    signal,
    untracked,
} from '@angular/core';
import {
    PLAYER_RESUME_OFFER,
    type PlayerResumeOffer,
    RESUME_OFFER_MIN_SECONDS,
    RESUME_OFFER_SECONDS,
} from '../player-controls';

/** What the offer reads of the player view. */
export interface ResumeOfferSource {
    readonly playbackSessionKey: Signal<string>;
    /** The host's resume position: never `effectiveStartTime`. */
    readonly startTime: Signal<number>;
    readonly resolvedIsLive: Signal<boolean>;
}

const RESUME_OFFER_SOURCE = new InjectionToken<ResumeOfferSource>(
    'RESUME_OFFER_SOURCE'
);

/**
 * The player view's « Recommencer depuis le début » (C143 a): decided once
 * per playback (its session key), from the position the host resumed it at —
 * never from the view's own recovery restart, which resumes where the failed
 * engine stopped (`effectiveStartTime`). Living in the view, it outlives the
 * engine remounts of one playback: a recovery or a source switch neither
 * offers it again nor restarts its 10 s (the old player's D313).
 */
@Injectable()
export class WebPlayerResumeOffer implements PlayerResumeOffer {
    private readonly offered = signal<number | null>(null);
    private decidedFor: string | null = null;
    private timer: ReturnType<typeof setTimeout> | null = null;
    /** What is left of its 10 s, counted while it shows only. */
    private leftMs = RESUME_OFFER_SECONDS * 1000;
    private shownAt = 0;

    readonly position = computed(() => this.offered());

    constructor() {
        inject(DestroyRef).onDestroy(() => this.clearTimer());
        // Made when the first engine's controls ask for it, then kept by the
        // view: it follows each playback the host gives it.
        const view = inject(RESUME_OFFER_SOURCE, { optional: true });
        if (!view) return;
        effect(() => {
            const sessionKey = view.playbackSessionKey();
            const startTime = view.startTime();
            const isLive = view.resolvedIsLive();
            untracked(() => this.observe(sessionKey, startTime, isLive));
        });
    }

    /**
     * A playback begins (or the host re-sends the same one). Only the first
     * look at a session key decides: resumed past 10 s, not live, the offer
     * stands; another key replaces whatever stood.
     */
    observe(sessionKey: string, startTime: number, isLive: boolean): void {
        if (sessionKey === this.decidedFor) return;
        this.decidedFor = sessionKey;
        this.clearTimer();
        this.leftMs = RESUME_OFFER_SECONDS * 1000;
        this.offered.set(
            !isLive &&
                Number.isFinite(startTime) &&
                startTime > RESUME_OFFER_MIN_SECONDS
                ? startTime
                : null
        );
    }

    shown(): void {
        if (this.timer !== null || this.offered() === null) return;
        this.shownAt = Date.now();
        this.timer = setTimeout(() => this.dismiss(), this.leftMs);
    }

    /** Hidden while it stands: what is left of its 10 s waits. */
    hidden(): void {
        if (this.timer === null) return;
        this.leftMs = Math.max(0, this.leftMs - (Date.now() - this.shownAt));
        this.clearTimer();
    }

    dismiss(): void {
        this.clearTimer();
        this.offered.set(null);
    }

    private clearTimer(): void {
        if (this.timer === null) return;
        clearTimeout(this.timer);
        this.timer = null;
    }
}

/**
 * One offer per player view, for every engine it mounts:
 * `provideWebPlayerResumeOffer(() => View)`. Without a view (the controls'
 * spec), nothing is offered until `observe` is called.
 */
export function provideWebPlayerResumeOffer(
    view?: () => Type<ResumeOfferSource>
): Provider[] {
    return [
        view
            ? { provide: RESUME_OFFER_SOURCE, useExisting: forwardRef(view) }
            : [],
        WebPlayerResumeOffer,
        { provide: PLAYER_RESUME_OFFER, useExisting: WebPlayerResumeOffer },
    ];
}
