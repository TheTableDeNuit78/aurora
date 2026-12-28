/** Between two `timeupdate`, as Chromium: the page counts, Android says nothing. */
export const TIME_UPDATE_MS = 250;

/** The place of a film Android plays, counted here from its last report. */
export class PhoneVideoClock {
    /** Seconds, when it was last known; and since when it moves from there. */
    private place = 0;
    private since: number | null = null;
    private end = Infinity;
    private speed = 1;
    /** Seconds it moved, before {@link place}. */
    private ran = 0;
    private timer: ReturnType<typeof setInterval> | null = null;

    constructor(private readonly tick: () => void) {}

    get moves(): boolean {
        return this.since !== null;
    }

    now(): number {
        if (this.since === null) return this.place;
        const seconds = (performance.now() - this.since) / 1000;
        return Math.min(this.place + seconds * this.speed, this.end);
    }

    /** The seconds it moved since {@link restart}. */
    played(): number {
        return this.ran + Math.max(0, this.now() - this.place);
    }

    /** Another film, or none: at its beginning, nothing of it played. */
    restart(): void {
        this.moveTo(0, false, Infinity);
        this.ran = 0;
    }

    /** `end`: never counted past it. */
    moveTo(place: number, moving = false, end = this.end): void {
        this.ran = this.played();
        this.place = place;
        this.end = end;
        this.since = moving ? performance.now() : null;
        if (moving) {
            this.timer ??= setInterval(this.tick, TIME_UPDATE_MS);
            return;
        }
        clearInterval(this.timer ?? undefined);
        this.timer = null;
    }

    /** Counted at the old speed up to now, at the new one from here. */
    changeSpeed(speed: number): void {
        this.moveTo(this.now(), this.moves);
        this.speed = speed;
    }
}
