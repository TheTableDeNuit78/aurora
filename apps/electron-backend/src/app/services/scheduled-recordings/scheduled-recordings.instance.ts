/**
 * The scheduled-recordings service wired to Electron: the bundled ffmpeg,
 * the user's folders, the `recordings` table and one `app_state` value.
 */
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { closeSync, mkdirSync, openSync } from 'node:fs';
import { stat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import { app, powerMonitor } from 'electron';
import { getDatabase } from '../../database/connection';
import * as schema from '../../database/schema';
import { broadcastRecordingsUpdate } from '../../events/database/recording-broadcast';
import { resolveBundledFfmpeg } from '../audio-relay/audio-relay-binary';
import type { CaptureProcess } from './scheduled-recording-entry';
import { ScheduledRecordingsService } from './scheduled-recordings.service';

export const SCHEDULED_RECORDINGS_KEY = 'aurora-scheduled-recordings';

/** Same bound as the recording tracker: a dead network mount must not hang. */
const FILE_SIZE_TIMEOUT_MS = 3_000;

let bundledFfmpeg: string | null | undefined;

/** ffmpeg with `q` on stdin to stop, and the last line it complained with. */
export function spawnCapture(binary: string, args: string[]): CaptureProcess {
    const child = spawn(binary, args, {
        windowsHide: true,
        stdio: ['pipe', 'ignore', 'pipe'],
    });
    let errorTail = '';
    let listener: ((code: number | null, tail: string) => void) | null = null;
    let exited = false;
    const finish = (code: number | null) => {
        if (exited) return;
        exited = true;
        const lastLine = errorTail.trim().split(/\r?\n/).pop() ?? '';
        listener?.(code, lastLine);
    };
    child.stderr?.on('data', (chunk: Buffer) => {
        errorTail = (errorTail + chunk.toString()).slice(-600);
    });
    // `q` written after ffmpeg exited would raise EPIPE.
    child.stdin?.on('error', () => undefined);
    child.once('error', () => finish(null));
    child.once('close', (code) => finish(code));
    return {
        requestStop: () => {
            try {
                child.stdin?.end('q');
            } catch {
                // Already gone: its exit is on its way.
            }
        },
        kill: () => {
            child.kill();
        },
        onExit: (callback) => {
            listener = callback;
        },
    };
}

/**
 * Creates the folder, then a new empty file `<name>.ts` (or `<name>-2.ts`…),
 * the way IPTVnator reserves its own recordings: `wx` never takes over a file
 * that already exists.
 */
export function reserveRecordingFile(
    directory: string,
    fileName: string
): string {
    mkdirSync(directory, { recursive: true });
    const base = fileName.replace(/\.ts$/, '');
    let candidate = join(directory, `${base}.ts`);
    for (let suffix = 2; ; suffix += 1) {
        try {
            closeSync(openSync(candidate, 'wx'));
            return candidate;
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
            candidate = join(directory, `${base}-${suffix}.ts`);
        }
    }
}

async function fileSize(filePath: string): Promise<number | null> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), FILE_SIZE_TIMEOUT_MS);
    });
    const probe = stat(filePath).then(
        (stats) => (stats.isFile() ? stats.size : 0),
        (error: NodeJS.ErrnoException) => (error.code === 'ENOENT' ? 0 : null)
    );
    try {
        return await Promise.race([probe, timedOut]);
    } finally {
        if (timer !== undefined) clearTimeout(timer);
    }
}

export const scheduledRecordings = new ScheduledRecordingsService({
    now: () => Date.now(),
    newId: () => randomUUID(),
    load: async () => {
        const db = await getDatabase();
        const row = await db
            .select()
            .from(schema.appState)
            .where(eq(schema.appState.key, SCHEDULED_RECORDINGS_KEY))
            .limit(1);
        return row[0]?.value ?? null;
    },
    save: async (json) => {
        const db = await getDatabase();
        const record = {
            key: SCHEDULED_RECORDINGS_KEY,
            value: json,
            updatedAt: new Date().toISOString(),
        };
        await db
            .insert(schema.appState)
            .values(record)
            .onConflictDoUpdate({ target: schema.appState.key, set: record });
    },
    binary: () => (bundledFfmpeg ??= resolveBundledFfmpeg()),
    spawn: spawnCapture,
    reserveFile: reserveRecordingFile,
    defaultDirectory: () => app.getPath('downloads'),
    fileSize,
    removeFile: (filePath) => {
        void unlink(filePath).catch(() => undefined);
    },
    insertRow: async (values) => {
        const db = await getDatabase();
        const result = await db.insert(schema.recordings).values({
            ...values,
            // Startup recovery tells a crashed run's rows by this.
            ownerPid: process.pid,
            status: 'recording',
        });
        return Number(result.lastInsertRowid);
    },
    finishRow: async (rowId, status, fileSizeBytes, errorMessage) => {
        const db = await getDatabase();
        const now = new Date().toISOString();
        await db
            .update(schema.recordings)
            .set({
                status,
                endedAt: now,
                fileSizeBytes,
                ...(errorMessage ? { errorMessage } : {}),
                updatedAt: now,
            })
            .where(
                and(
                    eq(schema.recordings.id, rowId),
                    eq(schema.recordings.status, 'recording')
                )
            );
    },
    broadcast: broadcastRecordingsUpdate,
    setTimer: (callback, ms) => setTimeout(callback, ms),
    clearTimer: (handle) =>
        clearTimeout(handle as ReturnType<typeof setTimeout>),
    warn: (message) => console.warn(message),
});

let started = false;

/**
 * After startup recovery closed the rows a previous run left open: settles
 * every saved entry, then again each time the PC wakes up.
 */
export async function startScheduledRecordings(): Promise<void> {
    if (started) return;
    started = true;
    powerMonitor.on('resume', () => {
        void scheduledRecordings.recheck('asleep');
    });
    await scheduledRecordings.start();
}
