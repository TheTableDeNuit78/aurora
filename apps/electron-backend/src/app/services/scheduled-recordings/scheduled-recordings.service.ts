import type {
    ScheduledRecording,
    ScheduledRecordingMissedReason,
    ScheduleRecordingRequest,
    ScheduleRecordingResult,
} from '@iptvnator/shared/interfaces';
import { ScheduledCaptures } from './scheduled-captures';
import {
    parseEntries,
    type ScheduledEntry,
    type ScheduledRecordingsDeps,
    toScheduledRecording,
} from './scheduled-recording-entry';
import {
    decideSchedule,
    recordingWindow,
    timerSliceMs,
} from './scheduled-recording-plan';

/**
 * Records guide programmes at the time they air, with ffmpeg, whether or not
 * anything plays — see `scheduled-recording-plan.ts` for the rules, and
 * `scheduled-captures.ts` for a capture under way.
 *
 * The list lives in one `app_state` value; a capture is an ordinary
 * `recordings` row whose `sessionId` is `scheduled:<id>`.
 */
export class ScheduledRecordingsService {
    private entries: ScheduledEntry[] = [];
    private ready: Promise<void> | null = null;
    private readonly waitTimers = new Map<string, unknown>();
    private saving: Promise<void> = Promise.resolve();
    private readonly captures: ScheduledCaptures;

    constructor(private readonly deps: ScheduledRecordingsDeps) {
        this.captures = new ScheduledCaptures(deps, {
            changed: () => this.commit(),
            finished: (entry) => {
                this.forget(entry);
                this.commit();
            },
            failedToStart: (entry) => {
                entry.state = 'missed';
                entry.missedReason = 'error';
                this.commit();
            },
        });
    }

    /** Loads the list and settles every entry; a miss then means Aurora was closed. */
    start(): Promise<void> {
        return this.recheck('closed');
    }

    /** Settles every waiting entry again — on launch, and on wake from sleep. */
    async recheck(reason: ScheduledRecordingMissedReason): Promise<void> {
        await this.load();
        let changed = false;
        for (const entry of [...this.entries]) {
            if (this.captures.has(entry.id)) continue;
            if (entry.state === 'missed') continue;
            if (entry.state === 'recording') {
                // The process that captured it is gone; startup recovery
                // closes its row as a partial recording. What still airs is
                // captured into a new file; a programme that ended since is
                // not "missed" — its partial is in the list already.
                entry.state = 'scheduled';
                entry.recordingId = undefined;
                changed = true;
                if (decideSchedule(entry, this.deps.now()).kind === 'missed') {
                    this.forget(entry);
                    continue;
                }
            }
            changed = this.settle(entry, reason) || changed;
        }
        if (changed) this.commit();
    }

    async schedule(
        request: ScheduleRecordingRequest
    ): Promise<ScheduleRecordingResult> {
        await this.load();
        const programStopMs = Date.parse(request.program.stop);
        const window = recordingWindow(
            Date.parse(request.program.start),
            programStopMs,
            this.deps.now()
        );
        if (!window) return { ok: false, reason: 'ended' };
        if (!this.deps.binary()) return { ok: false, reason: 'unavailable' };

        const existing = this.entries.find(
            (entry) =>
                entry.state !== 'missed' &&
                entry.request.url === request.url &&
                entry.request.program.start === request.program.start &&
                entry.request.program.stop === request.program.stop
        );
        if (existing) {
            return { ok: true, scheduled: toScheduledRecording(existing) };
        }

        const entry: ScheduledEntry = {
            id: this.deps.newId(),
            state: 'scheduled',
            request,
            startAtMs: window.startAtMs,
            stopAtMs: window.stopAtMs,
            programStopMs,
        };
        this.entries.push(entry);
        this.settle(entry, 'error');
        this.commit();
        return { ok: true, scheduled: toScheduledRecording(entry) };
    }

    async list(): Promise<ScheduledRecording[]> {
        await this.load();
        return [...this.entries]
            .sort((a, b) => a.startAtMs - b.startAtMs)
            .map(toScheduledRecording);
    }

    /**
     * Forgets a waiting or missed entry; a capture under way stops now and
     * keeps what it recorded.
     */
    async cancel(id: string): Promise<boolean> {
        await this.load();
        const entry = this.entries.find((candidate) => candidate.id === id);
        if (!entry) return false;
        if (this.captures.stop(id)) return true;
        this.forget(entry);
        this.commit();
        return true;
    }

    /** `RECORDINGS_STOP` on a `scheduled:` row; false when it is not ours. */
    stopRow(rowId: number): boolean {
        return this.captures.stopRow(rowId);
    }

    /** Rows this process is writing: startup recovery must leave them alone. */
    activeRowIds(): Set<number> {
        return this.captures.activeRowIds();
    }

    /**
     * App quit: ffmpeg must not outlive Aurora. The rows stay `recording`
     * and the next launch's recovery closes them; what still airs then is
     * captured again.
     */
    shutdown(): void {
        for (const handle of this.waitTimers.values()) {
            this.deps.clearTimer(handle);
        }
        this.waitTimers.clear();
        this.captures.shutdown();
    }

    private load(): Promise<void> {
        this.ready ??= this.deps.load().then(
            (json) => {
                this.entries = parseEntries(json, this.deps.now());
            },
            (error) => {
                this.deps.warn?.(
                    `[Recordings] scheduled list unreadable: ${String(error)}`
                );
                this.entries = [];
            }
        );
        return this.ready;
    }

    /** Arms, starts or misses one entry; true when its saved state changed. */
    private settle(
        entry: ScheduledEntry,
        reason: ScheduledRecordingMissedReason
    ): boolean {
        this.clearWait(entry);
        const decision = decideSchedule(entry, this.deps.now());
        if (decision.kind === 'missed') {
            entry.state = 'missed';
            entry.missedReason = reason;
            return true;
        }
        if (decision.kind === 'wait') {
            this.waitTimers.set(
                entry.id,
                this.deps.setTimer(() => {
                    this.waitTimers.delete(entry.id);
                    // On time, it starts; late, only sleep held the timer.
                    if (this.settle(entry, 'asleep')) this.commit();
                }, timerSliceMs(decision.inMs))
            );
            return false;
        }
        void this.captures.start(entry);
        return false;
    }

    private clearWait(entry: ScheduledEntry): void {
        const pending = this.waitTimers.get(entry.id);
        if (pending !== undefined) {
            this.deps.clearTimer(pending);
            this.waitTimers.delete(entry.id);
        }
    }

    private forget(entry: ScheduledEntry): void {
        this.clearWait(entry);
        this.entries = this.entries.filter((candidate) => candidate !== entry);
    }

    /** Saves the list (in order, one write at a time) and tells the renderer. */
    private commit(): void {
        const json = JSON.stringify(this.entries);
        this.saving = this.saving
            .then(() => this.deps.save(json))
            .catch((error) =>
                this.deps.warn?.(
                    `[Recordings] scheduled list not saved: ${String(error)}`
                )
            );
        this.deps.broadcast();
    }
}
