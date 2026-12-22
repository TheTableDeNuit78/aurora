import {
    type CaptureProcess,
    captureRowValues,
    type FinishedRecordingStatus,
    reserveCaptureFile,
    type ScheduledEntry,
    type ScheduledRecordingsDeps,
} from './scheduled-recording-entry';
import {
    buildRecordingArgs,
    MAX_RESTARTS,
    restartDelayMs,
    timerSliceMs,
} from './scheduled-recording-plan';

/** What the list of scheduled entries hears back from a capture. */
export interface CaptureHooks {
    /** The entry's saved state changed (now recording, or a new row). */
    changed(): void;
    /** The capture is over: the entry leaves the list. */
    finished(entry: ScheduledEntry): void;
    /** The capture could not start at all. */
    failedToStart(entry: ScheduledEntry): void;
}

interface Capture {
    entry: ScheduledEntry;
    binary: string;
    filePath: string;
    rowId: number;
    attempt: number;
    process: CaptureProcess | null;
    stopRequested: boolean;
    timers: Set<unknown>;
}

/** ffmpeg gets this long to write its last bytes after `q`. */
const STOP_GRACE_MS = 10_000;

/**
 * The captures under way: one ffmpeg per programme, its `recordings` row,
 * its stop at the planned time, and its retries.
 *
 * A dropped stream is tried again: into the same file while nothing was
 * written, otherwise the partial row ends `interrupted` and a new file
 * carries on, the way IPTVnator's own recordings end on a reconnect.
 */
export class ScheduledCaptures {
    private readonly captures = new Map<string, Capture>();
    /** Rows still `recording` in the database while they finish. */
    private readonly finishingRows = new Set<number>();

    constructor(
        private readonly deps: ScheduledRecordingsDeps,
        private readonly hooks: CaptureHooks
    ) {}

    has(entryId: string): boolean {
        return this.captures.has(entryId);
    }

    /** Asks the capture of an entry to stop now; false when none runs. */
    stop(entryId: string): boolean {
        const capture = this.captures.get(entryId);
        if (!capture) return false;
        this.requestStop(capture);
        return true;
    }

    /** `RECORDINGS_STOP` on a `scheduled:` row; false when it is not ours. */
    stopRow(rowId: number): boolean {
        for (const capture of this.captures.values()) {
            if (capture.rowId === rowId) {
                this.requestStop(capture);
                return true;
            }
        }
        return false;
    }

    /** Rows this process is writing: startup recovery must leave them alone. */
    activeRowIds(): Set<number> {
        const ids = new Set(this.finishingRows);
        for (const capture of this.captures.values()) ids.add(capture.rowId);
        return ids;
    }

    /** App quit: ffmpeg must not outlive Aurora; the rows stay open. */
    shutdown(): void {
        for (const capture of this.captures.values()) {
            for (const handle of capture.timers) this.deps.clearTimer(handle);
            capture.timers.clear();
            capture.stopRequested = true;
            capture.process?.kill();
        }
        this.captures.clear();
    }

    async start(entry: ScheduledEntry): Promise<void> {
        const binary = this.deps.binary();
        const filePath = binary ? reserveCaptureFile(this.deps, entry) : null;
        if (!binary || !filePath) {
            this.hooks.failedToStart(entry);
            return;
        }
        // Claimed before the insert resolves, so a second start cannot
        // capture the same programme twice.
        const capture: Capture = {
            entry,
            binary,
            filePath,
            rowId: -1,
            attempt: 0,
            process: null,
            stopRequested: false,
            timers: new Set(),
        };
        this.captures.set(entry.id, capture);
        const rowId = await this.insertRow(entry, filePath);
        if (rowId === null) {
            this.captures.delete(entry.id);
            this.hooks.failedToStart(entry);
            return;
        }
        capture.rowId = rowId;
        if (capture.stopRequested) {
            // Cancelled while the row was being written (after a quit,
            // `finish` does nothing: recovery closes the row).
            await this.finish(capture, 'completed');
            return;
        }
        entry.state = 'recording';
        entry.recordingId = rowId;
        this.hooks.changed();
        this.armDeadline(capture, entry.stopAtMs, () =>
            this.requestStop(capture)
        );
        this.runAttempt(capture);
    }

    /** The row id, or null (its file removed) when the row was refused. */
    private async insertRow(
        entry: ScheduledEntry,
        filePath: string
    ): Promise<number | null> {
        try {
            return await this.deps.insertRow(
                captureRowValues(entry, filePath, this.deps.now())
            );
        } catch (error) {
            this.deps.removeFile(filePath);
            this.deps.warn?.(
                `[Recordings] scheduled capture not saved: ${String(error)}`
            );
            return null;
        }
    }

    private runAttempt(capture: Capture): void {
        const process = this.deps.spawn(
            capture.binary,
            buildRecordingArgs(capture.entry.request, capture.filePath)
        );
        capture.process = process;
        process.onExit((code, errorTail) => {
            if (capture.process === process) capture.process = null;
            void this.afterExit(capture, code, errorTail);
        });
    }

    private isCurrent(capture: Capture): boolean {
        return this.captures.get(capture.entry.id) === capture;
    }

    private isDue(capture: Capture): boolean {
        return (
            capture.stopRequested || this.deps.now() >= capture.entry.stopAtMs
        );
    }

    private async afterExit(
        capture: Capture,
        code: number | null,
        errorTail: string
    ): Promise<void> {
        if (!this.isCurrent(capture)) return;
        if (this.isDue(capture)) {
            await this.finish(capture, 'completed');
            return;
        }
        // The stream dropped before the end.
        capture.attempt += 1;
        if (capture.attempt > MAX_RESTARTS) {
            await this.finish(
                capture,
                'interrupted',
                errorTail || `ffmpeg exited (${code ?? 'no code'})`
            );
            return;
        }
        const size = await this.deps.fileSize(capture.filePath);
        if (!this.isCurrent(capture)) return;
        if (
            size !== null &&
            size > 0 &&
            !(await this.nextFile(capture, size))
        ) {
            return;
        }
        const handle = this.deps.setTimer(() => {
            capture.timers.delete(handle);
            if (!this.isCurrent(capture)) return;
            if (this.isDue(capture)) {
                void this.finish(capture, 'completed');
                return;
            }
            this.runAttempt(capture);
        }, restartDelayMs(capture.attempt));
        capture.timers.add(handle);
    }

    /**
     * What reached the disk is kept as its own partial recording; the rest
     * goes to a new file and row. False when the capture ended meanwhile.
     */
    private async nextFile(capture: Capture, size: number): Promise<boolean> {
        await this.closeRow(capture.rowId, 'interrupted', size);
        const filePath = reserveCaptureFile(this.deps, capture.entry);
        const rowId = filePath
            ? await this.insertRow(capture.entry, filePath)
            : null;
        if (!filePath || rowId === null || !this.isCurrent(capture)) {
            if (filePath && rowId !== null) {
                // Stopped while the new row was being written.
                this.deps.removeFile(filePath);
                await this.closeRow(rowId, 'failed', 0);
            }
            if (this.isCurrent(capture)) {
                this.captures.delete(capture.entry.id);
                this.hooks.finished(capture.entry);
            }
            return false;
        }
        capture.filePath = filePath;
        capture.rowId = rowId;
        capture.entry.recordingId = rowId;
        this.hooks.changed();
        return true;
    }

    private requestStop(capture: Capture): void {
        if (capture.stopRequested) return;
        capture.stopRequested = true;
        const process = capture.process;
        if (!process) {
            // Between two tries, or the row is still being written.
            if (capture.rowId >= 0) void this.finish(capture, 'completed');
            return;
        }
        process.requestStop();
        const handle = this.deps.setTimer(() => {
            capture.timers.delete(handle);
            process.kill();
        }, STOP_GRACE_MS);
        capture.timers.add(handle);
    }

    private async finish(
        capture: Capture,
        status: FinishedRecordingStatus,
        errorMessage?: string
    ): Promise<void> {
        if (!this.isCurrent(capture)) return;
        this.captures.delete(capture.entry.id);
        for (const handle of capture.timers) this.deps.clearTimer(handle);
        capture.timers.clear();
        const size = await this.deps.fileSize(capture.filePath);
        // Nothing reached the reserved file: it would only clutter the folder.
        if (size === 0) this.deps.removeFile(capture.filePath);
        await this.closeRow(capture.rowId, status, size, errorMessage);
        this.hooks.finished(capture.entry);
    }

    /** Ends a row: empty or absent means nothing was captured — `failed`. */
    private async closeRow(
        rowId: number,
        status: FinishedRecordingStatus,
        size: number | null,
        errorMessage?: string
    ): Promise<void> {
        this.finishingRows.add(rowId);
        try {
            await this.deps.finishRow(
                rowId,
                size === 0 ? 'failed' : status,
                size === 0 ? null : size,
                errorMessage
            );
        } catch (error) {
            this.deps.warn?.(
                `[Recordings] scheduled capture not closed: ${String(error)}`
            );
        } finally {
            this.finishingRows.delete(rowId);
        }
    }

    /** Arms `callback` at `deadlineMs`, in day-long slices. */
    private armDeadline(
        capture: Capture,
        deadlineMs: number,
        callback: () => void
    ): void {
        const inMs = deadlineMs - this.deps.now();
        if (inMs <= 0) {
            callback();
            return;
        }
        const handle = this.deps.setTimer(() => {
            capture.timers.delete(handle);
            this.armDeadline(capture, deadlineMs, callback);
        }, timerSliceMs(inMs));
        capture.timers.add(handle);
    }
}
