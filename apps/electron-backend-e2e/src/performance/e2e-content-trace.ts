import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { currentTestTitle, fileName } from '../e2e-trace';

/**
 * A content trace of each Electron launch (Electron's contentTracing: every
 * process on one timeline, the main process's JavaScript sampled), for an
 * e2e whose main process is slow. With AURORA_E2E_CONTENT_TRACE set to a
 * folder, each `launchElectronApp` writes one there, named after its test
 * and saved right before the app closes; open it in Perfetto
 * (ui.perfetto.dev) or chrome://tracing, or read its slow main-process
 * tasks with notes/a-deux-outils/principal-lent.cjs. Unset, nothing
 * changes.
 *
 * The recording starts in the main process, before the app is ready
 * (e2e-content-trace.cjs, through the E2E main loader); this side names the
 * file, hands it to the launch (AURORA_E2E_CONTENT_TRACE_FILE) and saves it.
 * A diagnostic only: a trace that cannot be saved is a warning, never a test
 * failure. A save cut by the close timeout (IPTVNATOR_E2E_CLOSE_TIMEOUT_MS)
 * loses the trace, not the test.
 */
export const e2eContentTraceVariable = 'AURORA_E2E_CONTENT_TRACE';
/** Read by e2e-content-trace.cjs in the main process: keep them equal. */
export const e2eContentTraceFileVariable = 'AURORA_E2E_CONTENT_TRACE_FILE';

type ContentTracingElectron = {
    contentTracing: { stopRecording(resultFilePath?: string): Promise<string> };
};

export type ContentTracedElectronApplication = {
    close(): Promise<void>;
    evaluate(
        pageFunction: (
            electron: ContentTracingElectron,
            path: string
        ) => Promise<string>,
        path: string
    ): Promise<string>;
};

export type ElectronContentTrace = {
    /** Where the trace is saved. */
    readonly path: string;
    /** Merged into the launch's environment: it starts the recording. */
    readonly launchEnvironment: Readonly<Record<string, string>>;
    /** Saves the trace once, right before the application closes. */
    saveBeforeClose(application: ContentTracedElectronApplication): void;
};

let launches = 0;

export function electronContentTraceWhenAsked(
    environment: NodeJS.ProcessEnv = process.env,
    title: string = currentTestTitle()
): ElectronContentTrace | undefined {
    const folder = environment[e2eContentTraceVariable];
    if (!folder) {
        return undefined;
    }
    launches += 1;
    const path = join(
        folder,
        `${fileName(title)}-${process.pid}-${launches}.json`
    );
    try {
        mkdirSync(folder, { recursive: true });
    } catch (error) {
        console.warn(
            `Could not create the E2E content trace folder ${folder}:`,
            error
        );
        return undefined;
    }
    return {
        path,
        launchEnvironment: { [e2eContentTraceFileVariable]: path },
        saveBeforeClose: (application) => saveBeforeClose(application, path),
    };
}

function saveBeforeClose(
    application: ContentTracedElectronApplication,
    path: string
): void {
    const close = application.close.bind(application);
    let saved = false;
    application.close = async () => {
        if (!saved) {
            saved = true;
            try {
                await application.evaluate(
                    ({ contentTracing }, file) =>
                        contentTracing.stopRecording(file),
                    path
                );
            } catch (error) {
                console.warn(
                    `Could not save the E2E content trace ${path}:`,
                    error
                );
            }
        }
        return close();
    };
}
