import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from '@playwright/test';

/**
 * A Playwright trace of each Electron launch, for a red e2e replayed alone.
 *
 * `--trace` never follows an Electron app: the test runner starts its trace
 * from the browser-context hook, which `_electron.launch` does not call. With
 * AURORA_E2E_TRACE set to a folder, each launch records one trace there,
 * saved right before the app closes (`pnpm exec playwright show-trace <zip>`).
 * Unset, nothing changes. A diagnostic only: a trace that cannot start or be
 * saved is a warning, never a test failure.
 */
export const e2eTraceVariable = 'AURORA_E2E_TRACE';

type TraceOptions = {
    screenshots: boolean;
    snapshots: boolean;
    sources: boolean;
    title?: string;
};

type Tracing = {
    // Playwright 1.66.1 resolves a Disposable; nothing here reads it.
    start(options: TraceOptions): Promise<unknown>;
    stop(options: { path: string }): Promise<void>;
};

export type TraceableElectronApplication = {
    close(): Promise<void>;
    context(): { tracing: Tracing };
};

let launches = 0;

export async function startElectronTraceWhenAsked(
    application: TraceableElectronApplication,
    environment: NodeJS.ProcessEnv = process.env,
    title: string = currentTestTitle()
): Promise<string | undefined> {
    const folder = environment[e2eTraceVariable];
    if (!folder) {
        return undefined;
    }
    launches += 1;
    const path = join(
        folder,
        `${fileName(title)}-${process.pid}-${launches}.zip`
    );
    const tracing = await startTracing(application, folder, title, path);
    if (!tracing) {
        return undefined;
    }
    const close = application.close.bind(application);
    let saved = false;
    application.close = async () => {
        if (!saved) {
            saved = true;
            try {
                await tracing.stop({ path });
            } catch (error) {
                console.warn(`Could not save the E2E trace ${path}:`, error);
            }
        }
        return close();
    };
    return path;
}

async function startTracing(
    application: TraceableElectronApplication,
    folder: string,
    title: string,
    path: string
): Promise<Tracing | undefined> {
    try {
        const { tracing } = application.context();
        mkdirSync(folder, { recursive: true });
        await tracing.start({
            screenshots: true,
            snapshots: true,
            sources: true,
            title,
        });
        return tracing;
    } catch (error) {
        console.warn(`Could not start the E2E trace ${path}:`, error);
        return undefined;
    }
}

/** The running Playwright test's title; `electron` outside a test. */
export function currentTestTitle(): string {
    try {
        return test.info().title;
    } catch {
        return 'electron';
    }
}

/** A test title as a file name: letters, digits, `_` and `-`, 80 at most. */
export function fileName(title: string): string {
    const name = title
        .replace(/[^A-Za-z0-9_-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 80);
    return name || 'electron';
}
