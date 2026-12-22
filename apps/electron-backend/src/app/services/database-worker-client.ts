import { app } from 'electron';
import { randomUUID } from 'crypto';
import * as path from 'path';
import { pathToFileURL } from 'url';
import { Worker } from 'worker_threads';
import type {
    DbMainProcessWorkerOperation,
    DbOperationEvent,
    DbWorkerMessage,
    DbWorkerOperation,
} from '../workers/database-worker.types';
import {
    isDbTraceEnabled,
    performanceCounters,
    roundTraceDuration,
    summarizeForTrace,
    trace,
} from './debug-trace';
import { PERFORMANCE_COUNTER } from './performance-counters';
import {
    getFrenchContentOnlySetting,
    onFrenchContentOnlySettingChange,
} from './french-content-only-setting';
import {
    DB_WORKER_SQL_STATEMENTS_MESSAGE_TYPE,
    readSqlStatementsMessageCount,
} from '../workers/database-worker-sql-statement-count';
import { resolveWorkerRuntimeBootstrap } from '../workers/worker-runtime-paths';
import { noteDatabaseDamage } from './database-damage-note';

type PendingRequest = {
    resolve: (value: unknown) => void;
    reject: (reason?: unknown) => void;
    onEvent?: (event: DbOperationEvent) => void;
    operation: DbWorkerOperation | DbMainProcessWorkerOperation;
    startedAt: number;
};

type RequestOptions = {
    onEvent?: (event: DbOperationEvent) => void;
};

function createWorkerError(error: {
    message: string;
    name?: string;
    stack?: string;
    code?: string;
}): Error {
    const workerError = new Error(error.message);
    workerError.name = error.name || 'DatabaseWorkerError';
    workerError.stack = error.stack || workerError.stack;
    // 4-24 c: SQLite's code, as better-sqlite3 puts it on its errors.
    if (error.code) {
        Object.assign(workerError, { code: error.code });
    }
    return workerError;
}

export class DatabaseWorkerClient {
    private worker: Worker | null = null;
    private readyPromise: Promise<void> | null = null;
    private readyResolve: (() => void) | null = null;
    private readyReject: ((reason?: unknown) => void) | null = null;
    private pendingRequests = new Map<string, PendingRequest>();

    async request<TResult>(
        operation: DbWorkerOperation | DbMainProcessWorkerOperation,
        payload: unknown,
        options?: RequestOptions
    ): Promise<TResult> {
        const worker = await this.ensureWorker();
        if (this.worker !== worker) {
            throw new Error('Database worker shut down or replaced');
        }

        const requestId = randomUUID();
        const startedAt = Date.now();

        if (isDbTraceEnabled()) {
            trace('db-request', 'dispatch', {
                operation,
                payload: summarizeForTrace(payload),
                requestId,
            });
        }

        return new Promise<TResult>((resolve, reject) => {
            this.pendingRequests.set(requestId, {
                resolve: resolve as (value: unknown) => void,
                reject,
                onEvent: options?.onEvent,
                operation,
                startedAt,
            });

            worker.postMessage({
                type: 'request',
                requestId,
                operation,
                payload,
            });
        });
    }

    async cancel(operationId: string): Promise<{ success: boolean }> {
        if (!operationId) {
            return { success: false };
        }

        const worker = await this.ensureWorker();
        if (this.worker !== worker) {
            throw new Error('Database worker shut down or replaced');
        }
        worker.postMessage({
            type: 'cancel',
            operationId,
        });

        return { success: true };
    }

    /**
     * Pushes "Show French content only" to the running worker. A worker not
     * created yet reads the setting from `workerData` instead, so nothing
     * starts one just for this; posted on the request port, so a read sent
     * after it observes the new value.
     */
    setFrenchContentOnly(active: boolean): void {
        this.worker?.postMessage({
            type: 'french-content-only',
            active: active === true,
        });
    }

    /**
     * Starts the worker ahead of the first request, so loading its bundle
     * and native module overlaps the window's load and `initDatabase()`
     * instead of following them. The worker posts `ready` once its module
     * has loaded and opens the database only on its first request, so this
     * runs no SQL. Never throws: a failure here is reported to the first
     * request, which starts a fresh worker.
     */
    prewarm(): void {
        if (this.worker) return;
        try {
            this.createWorker();
        } catch {
            // Reported again by the first request, which retries.
        }
    }

    /**
     * Whether the running worker has loaded: `true` once it posted `ready`,
     * `false` when none runs or it failed first. Starts nothing, never
     * rejects.
     */
    loaded(): Promise<boolean> {
        if (!this.readyPromise) return Promise.resolve(false);
        return this.readyPromise.then(
            () => true,
            () => false
        );
    }

    async shutdown(): Promise<void> {
        const currentWorker = this.worker;
        const error = new Error('Database worker shut down');
        this.readyReject?.(error);
        this.resetWorkerState();
        this.rejectAllPending(error);

        await currentWorker?.terminate();
    }

    private async ensureWorker(): Promise<Worker> {
        const worker = this.worker ?? this.createWorker();
        await this.readyPromise;
        return worker;
    }

    private createWorker(): Worker {
        const bootstrap = resolveWorkerRuntimeBootstrap({
            isPackaged: app.isPackaged,
            workerFilename: 'database.worker.js',
            developmentWorkerDir: path.join(__dirname, 'workers'),
            resourcesPath: (
                process as NodeJS.Process & { resourcesPath?: string }
            ).resourcesPath,
            appPath: app.getAppPath(),
        });

        this.readyPromise = new Promise<void>((resolve, reject) => {
            this.readyResolve = resolve;
            this.readyReject = reject;
        });
        // Every request still awaits it and sees the failure; a worker that
        // fails before anyone waits (prewarm) must not leave it unhandled.
        this.readyPromise.catch(() => undefined);

        try {
            const workerURL = pathToFileURL(bootstrap.workerPath);

            if (isDbTraceEnabled()) {
                trace('db-worker', 'create', {
                    nativeModuleSearchPaths:
                        bootstrap.nativeModuleSearchPaths?.length ?? 0,
                    workerPath: bootstrap.workerPath,
                });
            }

            this.worker = new Worker(workerURL, {
                workerData: {
                    nativeModuleSearchPaths: bootstrap.nativeModuleSearchPaths,
                    // Seeded here rather than posted afterwards, so a
                    // (re)started worker never answers a read unfiltered.
                    frenchContentOnly: getFrenchContentOnlySetting(),
                },
            });
        } catch (error) {
            this.readyReject?.(error);
            this.resetWorkerState();
            throw error;
        }

        const currentWorker = this.worker;
        currentWorker.on('message', (message: DbWorkerMessage) => {
            if (this.worker === currentWorker) {
                this.handleMessage(message);
            }
        });
        currentWorker.on('error', (error) => {
            if (this.worker === currentWorker) {
                this.handleWorkerFailure(error);
            }
        });
        currentWorker.on('exit', (code) => {
            if (this.worker === currentWorker) {
                this.handleWorkerExit(code);
            }
        });
        return currentWorker;
    }

    private handleMessage(message: DbWorkerMessage): void {
        if (message.type === 'ready') {
            if (isDbTraceEnabled()) {
                trace('db-worker', 'ready');
            }
            this.readyResolve?.();
            this.readyResolve = null;
            this.readyReject = null;
            return;
        }

        if (message.type === 'event') {
            if (isDbTraceEnabled()) {
                trace('db-event', 'worker-event', {
                    event: message.event,
                    requestId: message.requestId,
                });
            }
            this.pendingRequests
                .get(message.requestId)
                ?.onEvent?.(message.event);
            return;
        }

        if (message.type === 'performance-cancel-received') {
            return;
        }

        if (message.type === DB_WORKER_SQL_STATEMENTS_MESSAGE_TYPE) {
            const count = readSqlStatementsMessageCount(message);
            if (count !== null) {
                performanceCounters.increment(
                    PERFORMANCE_COUNTER.SQL_STATEMENTS,
                    count
                );
            }
            return;
        }

        const pendingRequest = this.pendingRequests.get(message.requestId);
        if (!pendingRequest) {
            return;
        }

        this.pendingRequests.delete(message.requestId);

        if (message.success) {
            if (isDbTraceEnabled()) {
                trace('db-request', 'resolved', {
                    durationMs: roundTraceDuration(
                        Date.now() - pendingRequest.startedAt
                    ),
                    operation: pendingRequest.operation,
                    requestId: message.requestId,
                    result: summarizeForTrace(message.result),
                });
            }
            pendingRequest.resolve(message.result);
            return;
        }

        if (isDbTraceEnabled()) {
            trace('db-request', 'failed', {
                durationMs: roundTraceDuration(
                    Date.now() - pendingRequest.startedAt
                ),
                error: message.error,
                operation: pendingRequest.operation,
                requestId: message.requestId,
            });
        }

        const error = createWorkerError(
            message.error ?? { message: 'Database worker request failed' }
        );
        // 4-24 c: SQLite said « damaged » — the base is checked at the next
        // start; any other failure leaves it as it is.
        noteDatabaseDamage(error, 'database-worker');
        pendingRequest.reject(error);
    }

    private handleWorkerFailure(error: Error): void {
        if (isDbTraceEnabled()) {
            trace('db-worker', 'error', error);
        }

        if (this.readyReject) {
            this.readyReject(error);
        }

        this.resetWorkerState();
        this.rejectAllPending(error);
    }

    private handleWorkerExit(code: number): void {
        if (isDbTraceEnabled()) {
            trace('db-worker', 'exit', { code });
        }

        const error =
            code === 0
                ? new Error('Database worker exited unexpectedly')
                : new Error(`Database worker stopped with exit code ${code}`);

        if (this.readyReject) {
            this.readyReject(error);
        }

        this.resetWorkerState();
        this.rejectAllPending(error);
    }

    private resetWorkerState(): void {
        this.worker = null;
        this.readyPromise = null;
        this.readyResolve = null;
        this.readyReject = null;
    }

    private rejectAllPending(error: Error): void {
        const pendingRequests = [...this.pendingRequests.values()];
        this.pendingRequests.clear();

        pendingRequests.forEach((request) => {
            request.reject(error);
        });
    }
}

export const databaseWorkerClient = new DatabaseWorkerClient();

onFrenchContentOnlySettingChange((active) =>
    databaseWorkerClient.setFrenchContentOnly(active)
);
