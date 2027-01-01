import { InjectionToken } from '@angular/core';

/**
 * Keeps each showcase title on screen for its time by the wall clock.
 *
 * The rotation follows the active dot's fill animation (its `animationend`
 * shows the next title), and that animation's clock can fall behind the
 * real one: while the compositor draws nothing — a loaded machine, a game in
 * front — the fill stands still and the time it stood is never made up
 * (fenêtre 1, 18 Nov 2026 at 00:16: one title out of 100 lasted 7.2 s, its
 * fill at 5 912 ms when 7 109 ms had passed, around a 1 288 ms gap with no
 * frame and no long task; Hugo, 00:01: « la barre s'arrete quelques secondes
 * puis repart »). The guard moves the fill forward to the time really spent
 * — never back, never past its end — so the title still ends at its time.
 * Pauses (the button, keyboard focus, a hidden page, the startup intro) are
 * left out.
 */
export class HeroRotationClock {
    private startedAt: number;
    private pausedAt: number | null = null;
    private pausedTotal = 0;
    /** The fill of the title on screen, as last seen running. */
    private fill: object | null = null;

    constructor(private readonly now: () => number) {
        this.startedAt = now();
    }

    /** A new title is on screen. */
    restart(paused: boolean): void {
        const time = this.now();
        this.startedAt = time;
        this.pausedTotal = 0;
        this.pausedAt = paused ? time : null;
        this.fill = null;
    }

    /**
     * The fill running now. Another one for the same title: its page was kept
     * out of the document and is back (5-TEL-ONGLETS-LENTS-F5), where the
     * browser starts its animations anew. The title's time starts with it,
     * else the time spent elsewhere would end it at once.
     */
    follow(fill: object): void {
        if (this.fill && this.fill !== fill) this.restart(false);
        this.fill = fill;
    }

    setPaused(paused: boolean): void {
        const time = this.now();
        if (paused && this.pausedAt === null) {
            this.pausedAt = time;
        } else if (!paused && this.pausedAt !== null) {
            this.pausedTotal += time - this.pausedAt;
            this.pausedAt = null;
        }
    }

    /** Time the title on screen has run, its pauses left out. */
    elapsed(): number {
        const time = this.pausedAt ?? this.now();
        return Math.max(0, time - this.startedAt - this.pausedTotal);
    }
}

/** Behind by more than this, the fill is moved: a frame or two is not. */
export const HERO_CLOCK_LAG_MS = 250;

/**
 * How often the guard compares the fill with the wall clock: a title whose
 * frames stopped overruns its time by this much at most. Four reads of one
 * element's animation a second, and no change detection (zoneless app).
 */
export const HERO_CLOCK_CHECK_MS = 250;

/**
 * Where to put the fill, or null to leave it: only forward, to the time
 * spent, at most to its end (which ends it, and shows the next title). Once
 * the title's time is up it ends, however little of the fill is left.
 */
export function heroClockCatchUp(
    elapsed: number,
    currentTime: number | null,
    endTime: number | null
): number | null {
    if (
        currentTime === null ||
        endTime === null ||
        !Number.isFinite(currentTime) ||
        !Number.isFinite(endTime) ||
        !Number.isFinite(elapsed)
    ) {
        return null;
    }
    if (elapsed >= endTime) {
        return currentTime < endTime ? endTime : null;
    }
    return elapsed - currentTime > HERO_CLOCK_LAG_MS ? elapsed : null;
}

/** The wall clock the guard reads; tests give their own. */
export const DASHBOARD_HERO_CLOCK = new InjectionToken<() => number>(
    'DASHBOARD_HERO_CLOCK',
    { providedIn: 'root', factory: () => () => performance.now() }
);
