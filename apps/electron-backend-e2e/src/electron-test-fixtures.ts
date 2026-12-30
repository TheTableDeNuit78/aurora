import {
    _electron as electron,
    APIRequestContext,
    ConsoleMessage,
    ElectronApplication,
    expect,
    Locator,
    Page,
    test as base,
} from '@playwright/test';
import { spawn, type ChildProcess } from 'child_process';
import { createServer, Server } from 'http';
import {
    existsSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'fs';
import { tmpdir } from 'os';
import { join, resolve } from 'path';
import {
    dataDirPrefix,
    reapOrphanedDataDirs,
    writeDataDirOwnerMarker,
} from './data-dir-reaper';
import {
    captureElectronProcess,
    closeElectronApplicationAndConfirmExit,
    type ElectronExitConfirmationOptions,
    prepareElectronApplication,
} from './electron-process-lifecycle';
import {
    openAuroraOnceReady,
    waitForXtreamImportCompleted,
    xtreamPlaylistIdFromUrl,
} from './xtream-import-wait';
import { findMainWindow } from './electron-main-window';
import { workerMockPort } from './e2e-mock-ports';
import { startElectronTraceWhenAsked } from './e2e-trace';
import { electronContentTraceWhenAsked } from './performance/e2e-content-trace';
import { openAddPlaylist, openBarTab } from './workspace-bar.helpers';
import { navigateWithinWorkspace } from './workspace-route.e2e-support';

export const workspaceRoot = resolve(__dirname, '../../..');
export const electronMainPath = join(
    workspaceRoot,
    'dist/apps/electron-backend/main.js'
);
export const packagedRendererIndexPath = join(
    workspaceRoot,
    'dist/apps/web/index.html'
);
/** Mutes the app and starts each new profile in English (see the file). */
export const e2eMainLoaderPath = join(__dirname, 'e2e-main-loader.cjs');
/** The frame preload the loader registers. */
export const e2eEnglishUiPreloadPath = join(
    __dirname,
    'e2e-english-ui.preload.cjs'
);
/** The frame preload that keeps the startup intro out of the tests. */
export const e2eNoIntroPreloadPath = join(
    __dirname,
    'e2e-no-intro.preload.cjs'
);
/** The frame preload that notes the intro's passage when it plays. */
export const e2eIntroWitnessPreloadPath = join(
    __dirname,
    'e2e-intro-witness.preload.cjs'
);
/** The frame preload that keeps the page's copies off the machine's clipboard. */
export const e2eClipboardPreloadPath = join(
    __dirname,
    'e2e-clipboard.preload.cjs'
);
/** The main window's size on a screen too small for it (the loader requires it). */
export const e2eWindowSizePath = join(__dirname, 'e2e-window-size.cjs');
/** The content trace's main-process half (the loader requires it when asked). */
export const e2eContentTraceMainPath = join(
    __dirname,
    'performance/e2e-content-trace.cjs'
);

/**
 * Aurora opens in French on a first start (choice C33 A, Hugo, 16 Nov 2026),
 * while this suite was written in English. The Electron windows get the
 * English hint from e2e-english-ui.preload.cjs; a PWA page that a test opens
 * itself gets it with `await context.addInitScript(startInEnglish)` right after
 * `browser.newContext()`. A page that already stored a language keeps it. Like
 * the preload, never at the birth of the page (e2e-main-loader.cjs says why).
 */
export function startInEnglish(): void {
    const key = 'iptvnator:preferred-language';
    document.addEventListener(
        'readystatechange',
        () => {
            try {
                if (
                    window.top === window &&
                    localStorage.getItem(key) === null
                ) {
                    localStorage.setItem(key, 'en');
                }
            } catch {
                // about:blank and other opaque origins have no storage.
            }
        },
        { once: true }
    );
}

export const m3uFixturePath = join(
    workspaceRoot,
    'apps/web-e2e/src/fixtures/test.m3u'
);
// One pair of mocks per Playwright worker when the runner asks for it
// (e2e-mock-ports.ts); worker 0, and IPTVnator's single worker, keep these.
export const stalkerMockPort = workerMockPort(
    process.env['MOCK_PORT'] ?? '3210'
);
export const xtreamMockPort = workerMockPort(
    process.env['XTREAM_MOCK_PORT'] ?? '3211'
);
export const stalkerMockServer = `http://localhost:${stalkerMockPort}`;
export const xtreamMockServer = `http://localhost:${xtreamMockPort}`;
export const defaultXtreamPortalName = 'Mock Xtream Portal';
export const defaultStalkerPortalName = 'Mock Stalker Portal';
export const defaultXtreamUsername = 'user1';
export const defaultXtreamPassword = 'pass1';
export const defaultStalkerMacAddress = '00:1A:79:00:00:01';
const electronAppCloseTimeoutMs = Number(
    process.env['IPTVNATOR_E2E_CLOSE_TIMEOUT_MS'] ?? '10000'
);
const electronAppKillWaitMs = 2000;

export type PortalProvider = 'stalker' | 'xtream';

export type M3uTestChannel = {
    groupTitle?: string;
    logo?: string;
    name: string;
    radio?: boolean;
    tvgCountry?: string;
    tvgId?: string;
    tvgLanguage?: string;
    tvgName?: string;
    url: string;
};

export type MutableTextServer = {
    close: () => Promise<void>;
    origin: string;
    resourceUrl: string;
    setBody: (body: string) => void;
};

type ElectronFixtures = {
    dataDir: string;
};

export type LaunchElectronAppOptions = {
    /** Test bootstrap that loads the real main entry after installing probes. */
    entryPoint?: string;
    /** Electron/Chromium switches — they must precede the entry point. */
    args?: readonly string[];
    /**
     * Arguments for the app itself, appended *after* the entry point so they
     * land in `process.argv` the way a file-association launch does.
     */
    appArgs?: readonly string[];
    environmentInheritance?: 'all' | 'runtime-only';
    env?: Record<string, string | undefined>;
    omitEnvKeys?: readonly string[];
};

export type PortalDebugEvent = {
    durationMs: number;
    operation: string;
    provider: PortalProvider;
    request: unknown;
    requestId: string;
    response?: unknown;
    startedAt: string;
    status: 'success' | 'error';
    transport: 'electron-main' | 'electron-renderer' | 'pwa-http';
};

export type DbOperationEvent = {
    operationId?: string;
    operation: string;
    playlistId?: string;
    status: 'started' | 'progress' | 'completed' | 'cancelled' | 'error';
    phase?: string;
    current?: number;
    total?: number;
    increment?: number;
    error?: string;
};

declare global {
    interface Window {
        __dbOperationEvents?: DbOperationEvent[];
        __dbOperationUnsubscribe?: (() => void) | undefined;
        __portalDebugEvents?: PortalDebugEvent[];
        __portalDebugUnsubscribe?: (() => void) | undefined;
        __rendererFrameCount?: number;
        __rendererFrameRequestId?: number;
    }
}

export type LaunchedElectronApp = {
    electronApp: ElectronApplication;
    mainWindow: Page;
};

export type CompetingElectronInstanceResult = {
    exitCode: number | null;
    signal: NodeJS.Signals | null;
    stderr: string;
    timedOut: boolean;
};

const competingInstanceStderrLimit = 4000;

/**
 * Removes a run's data directory, tolerating handles the OS has not released
 * yet.
 *
 * Electron's single-instance lock keeps `SingletonLock`/`SingletonSocket`
 * (`lockfile` on Windows) open for the whole process lifetime, and Windows
 * releases those handles asynchronously as the process dies — so a removal
 * issued right after `closeElectronApp` can still hit EBUSY. This is throwaway
 * temp state, so a stubborn directory is a warning, never a test failure.
 */
function removeDataDir(dataDir: string): void {
    try {
        rmSync(dataDir, {
            force: true,
            maxRetries: 20,
            recursive: true,
            retryDelay: 250,
        });
    } catch (error) {
        console.warn(`Could not remove E2E data dir ${dataDir}:`, error);
    }
}

let reapedOrphanedDataDirs = false;

export const test = base.extend<ElectronFixtures>({
    dataDir: async ({ browserName }, use) => {
        void browserName;
        if (!reapedOrphanedDataDirs) {
            reapedOrphanedDataDirs = true;
            reapOrphanedDataDirs();
        }
        const dataDir = mkdtempSync(join(tmpdir(), dataDirPrefix));
        writeDataDirOwnerMarker(dataDir);

        await use(dataDir);

        removeDataDir(dataDir);
    },
});

export { expect };

/**
 * Builds the argv every locally launched Electron process must share.
 *
 * Headless Linux CI has no usable sandbox or GPU, and an Electron started
 * without these flags there dies on a signal instead of running — so any
 * helper that spawns the app itself has to use the same list. `appArgs` land
 * after the entry point, which is where the OS puts an opened file's path.
 * Every launch also loads the E2E main loader: muted, and in English (Aurora
 * opens in French). Electron waits silently until the test times out when a
 * `-r` module is missing, so a moved loader fails here, by name.
 */
export function buildElectronLaunchArgs(
    extraArgs: readonly string[] = [],
    appArgs: readonly string[] = [],
    entryPoint = electronMainPath
): string[] {
    for (const required of [
        e2eMainLoaderPath,
        e2eEnglishUiPreloadPath,
        e2eNoIntroPreloadPath,
        e2eIntroWitnessPreloadPath,
        e2eClipboardPreloadPath,
        e2eWindowSizePath,
        e2eContentTraceMainPath,
    ]) {
        if (!existsSync(required)) {
            throw new Error(
                `E2E main loader file not found at ${required}. Every Electron launch loads it.`
            );
        }
    }
    return ['-r', e2eMainLoaderPath, ...extraArgs, entryPoint, ...appArgs];
}

export async function launchElectronApp(
    dataDir: string,
    options: LaunchElectronAppOptions = {}
): Promise<LaunchedElectronApp> {
    if (!existsSync(electronMainPath)) {
        throw new Error(
            `Electron build not found at ${electronMainPath}. Run the build before executing the E2E suite.`
        );
    }
    assertPackagedRendererBuildIsElectronSafe();

    const args = buildElectronLaunchArgs(
        options.args,
        options.appArgs,
        options.entryPoint
    );

    // The main process's content trace when asked (AURORA_E2E_CONTENT_TRACE):
    // the loader starts it, given its file, before the app is ready.
    const contentTrace = electronContentTraceWhenAsked();
    const electronApp = await electron.launch({
        args,
        env: {
            ...buildElectronLaunchEnvironment(dataDir, options),
            ...contentTrace?.launchEnvironment,
        },
    });
    const electronProcess = captureElectronProcess(electronApp);
    // A trace of the launch when a red e2e is replayed (AURORA_E2E_TRACE).
    await startElectronTraceWhenAsked(electronApp);
    contentTrace?.saveBeforeClose(electronApp);
    return prepareElectronApplication({
        application: electronApp,
        dispose: (application) =>
            closeElectronApplicationAndConfirmExit(application, {
                closeTimeoutMs: electronAppCloseTimeoutMs,
                exitTimeoutMs: electronAppKillWaitMs,
            }),
        prepare: async (application) => {
            attachElectronProcessDiagnostics(electronProcess);
            const mainWindow = await findMainWindow(application);
            await waitForAppReady(mainWindow);
            await startPortalDebugCapture(mainWindow);
            await startDbOperationCapture(mainWindow);
            await startRendererFrameCapture(mainWindow);
            return {
                electronApp: application,
                mainWindow,
            };
        },
    });
}

export function buildElectronLaunchEnvironment(
    dataDir: string,
    options: LaunchElectronAppOptions = {},
    inheritedEnvironment: NodeJS.ProcessEnv = process.env
): Record<string, string> {
    if (
        options.environmentInheritance !== undefined &&
        options.environmentInheritance !== 'all' &&
        options.environmentInheritance !== 'runtime-only'
    ) {
        throw new Error('Electron environment inheritance mode is invalid');
    }
    const runtimeOnly = options.environmentInheritance === 'runtime-only';
    const environment: Record<string, string | undefined> = {
        ...(runtimeOnly
            ? selectElectronRuntimeEnvironment(inheritedEnvironment)
            : inheritedEnvironment),
        // Electron E2E uses local mock HTTP servers for playlists, portals, and EPG sources.
        IPTVNATOR_ALLOW_PRIVATE_NETWORK_URLS: runtimeOnly
            ? '1'
            : (inheritedEnvironment['IPTVNATOR_ALLOW_PRIVATE_NETWORK_URLS'] ??
              '1'),
        ...options.env,
        ELECTRON_IS_DEV: '0',
        IPTVNATOR_E2E_DATA_DIR: dataDir,
        NODE_ENV: 'test',
    };
    for (const key of options.omitEnvKeys ?? []) {
        delete environment[key];
    }
    return Object.fromEntries(
        Object.entries(environment).filter(
            (entry): entry is [string, string] => typeof entry[1] === 'string'
        )
    );
}

export const ELECTRON_RUNTIME_ENVIRONMENT_KEYS = Object.freeze([
    'APPDATA',
    'COMSPEC',
    'DBUS_SESSION_BUS_ADDRESS',
    'DISPLAY',
    'HOME',
    'LANG',
    'LANGUAGE',
    'LC_ALL',
    'LC_CTYPE',
    'LOCALAPPDATA',
    'LOGNAME',
    'PATH',
    'PATHEXT',
    'SYSTEMROOT',
    'TEMP',
    'TMP',
    'TMPDIR',
    'USER',
    'USERPROFILE',
    'WAYLAND_DISPLAY',
    'WINDIR',
    'XAUTHORITY',
    'XDG_RUNTIME_DIR',
    'XDG_SESSION_TYPE',
    '__CF_USER_TEXT_ENCODING',
] as const);

function selectElectronRuntimeEnvironment(
    inheritedEnvironment: NodeJS.ProcessEnv
): Record<string, string> {
    const selected: Record<string, string> = {};
    const allowed = new Set(
        ELECTRON_RUNTIME_ENVIRONMENT_KEYS.map((key) => key.toUpperCase())
    );
    for (const [key, value] of Object.entries(inheritedEnvironment)) {
        if (typeof value === 'string' && allowed.has(key.toUpperCase())) {
            selected[key] = value;
        }
    }
    return selected;
}

function attachElectronProcessDiagnostics(childProcess: ChildProcess): void {
    if (!process.env['CI']) {
        return;
    }

    childProcess.stdout?.on('data', (chunk: Buffer) => {
        console.log(`[electron stdout] ${chunk.toString().trimEnd()}`);
    });
    childProcess.stderr?.on('data', (chunk: Buffer) => {
        console.error(`[electron stderr] ${chunk.toString().trimEnd()}`);
    });
    childProcess.once('exit', (code, signal) => {
        console.log(
            `[electron process exit] code=${code ?? '<null>'} signal=${
                signal ?? '<null>'
            }`
        );
    });
}

/**
 * Starts a raw second Electron process against an already-running instance's
 * data directory and reports how it terminated.
 *
 * Deliberately not `launchElectronApp`: the expected outcome is that no window
 * is ever created, because the single-instance guard hands the launch over to
 * the running app. Two live instances would share a Chromium profile whose
 * IndexedDB only one of them can lock, which is how settings silently stopped
 * persisting (issues #102, #1156).
 */
export async function launchCompetingElectronInstance(
    dataDir: string,
    options: {
        /** Arguments for the app itself, e.g. a playlist path to open. */
        appArgs?: readonly string[];
        timeoutMs?: number;
    } = {}
): Promise<CompetingElectronInstanceResult> {
    const { appArgs = [], timeoutMs = 30000 } = options;
    // In a Node context the `electron` package resolves to its binary path.
    const electronBinaryPath = require('electron') as unknown as string;
    const child = spawn(
        electronBinaryPath,
        buildElectronLaunchArgs([], appArgs),
        {
            env: {
                ...process.env,
                ELECTRON_IS_DEV: '0',
                IPTVNATOR_E2E_DATA_DIR: dataDir,
                NODE_ENV: 'test',
            },
            stdio: ['ignore', 'ignore', 'pipe'],
        }
    );

    // Kept for the assertion message: a competing launch that dies for an
    // unrelated reason (missing sandbox, missing GPU) looks exactly like a
    // refused one from the outside.
    let stderr = '';
    child.stderr?.on('data', (chunk: Buffer) => {
        stderr = `${stderr}${chunk.toString()}`.slice(
            -competingInstanceStderrLimit
        );
    });

    return new Promise((resolvePromise) => {
        const timer = setTimeout(() => {
            child.kill();
            resolvePromise({
                exitCode: null,
                signal: null,
                stderr,
                timedOut: true,
            });
        }, timeoutMs);

        child.once('exit', (code, signal) => {
            clearTimeout(timer);
            resolvePromise({
                exitCode: code,
                signal,
                stderr,
                timedOut: false,
            });
        });
    });
}

export async function closeElectronApp(
    app: LaunchedElectronApp
): Promise<void> {
    await closeElectronAppAndConfirmExit(app);
}

export async function closeElectronAppAndConfirmExit(
    app: LaunchedElectronApp
): Promise<void> {
    await closeElectronApplicationAndConfirmExit(
        app.electronApp,
        electronAppExitConfirmationOptions()
    );
}

/** The close/exit timeouts the shared fixture applies to every launch. */
export function electronAppExitConfirmationOptions(): ElectronExitConfirmationOptions {
    return {
        closeTimeoutMs: electronAppCloseTimeoutMs,
        exitTimeoutMs: electronAppKillWaitMs,
    };
}

function assertPackagedRendererBuildIsElectronSafe(): void {
    if (!existsSync(packagedRendererIndexPath)) {
        throw new Error(
            `Renderer build not found at ${packagedRendererIndexPath}. Run pnpm nx run electron-backend:build-e2e before executing the Electron E2E suite.`
        );
    }

    const indexHtml = readFileSync(packagedRendererIndexPath, 'utf8');
    const baseHrefMatch = indexHtml.match(/<base\s+href="([^"]*)"/i);
    const baseHref = baseHrefMatch?.[1] ?? '<missing>';

    if (baseHref !== './') {
        throw new Error(
            `Renderer build at ${packagedRendererIndexPath} is not file-safe for packaged Electron. Found base href ${JSON.stringify(baseHref)}. Run pnpm nx run electron-backend:build-e2e or use an Electron E2E Nx target so dist/apps/web is rebuilt with the electron-e2e configuration.`
        );
    }
}

export async function waitForAppReady(page: Page): Promise<void> {
    await page.waitForLoadState('domcontentloaded');
    await page.waitForSelector('app-root', { timeout: 30000 });
    try {
        await page.waitForFunction(
            () => {
                const appRoot = document.querySelector('app-root');

                return Boolean(appRoot && appRoot.innerHTML.trim().length > 0);
            },
            { timeout: 30000 }
        );
    } catch (error) {
        const diagnostics = await page.evaluate(() => ({
            appRootLength:
                document.querySelector('app-root')?.innerHTML.trim().length ??
                0,
            baseHref:
                document.querySelector('base')?.getAttribute('href') ??
                '<missing>',
            readyState: document.readyState,
            title: document.title,
            url: location.href,
        }));

        const reason =
            error instanceof Error ? error.message : 'unknown startup error';

        throw new Error(
            `Electron app did not render visible app-root within 30000ms. ${reason}. Diagnostics: ${JSON.stringify(
                diagnostics
            )}`,
            { cause: error }
        );
    }

    // The old startup sleep also hid the rail's entrance animation. Keep
    // geometry-sensitive tests ready for interaction without a fixed delay.
    const rail = page.locator('.app-rail');
    // Source inventory can keep the workspace hidden after app-root mounts.
    // Its entrance animations only start when that startup gate opens.
    await page
        .locator('.app-rail:visible, app-startup-status [role="alert"]:visible')
        .first()
        .waitFor({ state: 'visible' });
    // Failed migrations expose recovery controls while keeping the rail hidden.
    if (!(await rail.isVisible())) return;
    await rail.evaluate(async (rail) => {
        await document.fonts.ready;
        await Promise.all(
            rail
                .getAnimations({ subtree: true })
                .filter(
                    (animation) =>
                        animation.effect?.getTiming().iterations !== Infinity
                )
                .map((animation) => animation.finished.catch(() => undefined))
        );
    });
}

export async function openAddPlaylistDialog(page: Page): Promise<void> {
    await openAddPlaylist(page);
    await expect(page.locator('mat-dialog-container').last()).toBeVisible();
}

/** The account an address has open (`/workspace/xtreams/<id>/…`), or null. */
function openAccountId(url: string): string | null {
    const match = /\/workspace\/(?:xtreams|stalker|playlists)\/([^/?#]+)/.exec(
        url
    );
    return match ? match[1] : null;
}

/**
 * Sends the add dialog (`submit`) and returns once the app has opened the new
 * account. The dialog closes as soon as it is sent, but the app opens the
 * account only once the database has it (`addPlaylist$`, libs/m3u-state): a
 * tab clicked in between was taken back by that late opening, « Live TV »
 * ended on Movies and « Sources » on the account. The id is compared, never
 * the whole address: `/xtreams/A` becomes `/xtreams/A/vod` by itself.
 */
export async function untilNewAccountOpens(
    page: Page,
    submit: () => Promise<void>
): Promise<void> {
    const before = openAccountId(page.url());
    await submit();
    await page.waitForURL(
        (url) => {
            const opened = openAccountId(url.href);
            return opened !== null && opened !== before;
        },
        { timeout: 30000 }
    );
}

async function getActiveDialog(page: Page): Promise<Locator> {
    const dialog = page.locator('mat-dialog-container').last();
    await expect(dialog).toBeVisible();
    return dialog;
}

export async function stubNativePlaylistFileDialog(
    electronApp: ElectronApplication,
    filePath: string
): Promise<void> {
    await electronApp.evaluate(async ({ dialog }, selectedFilePath) => {
        dialog.showOpenDialog = async () =>
            ({
                canceled: false,
                filePaths: [selectedFilePath],
            }) as any;
    }, filePath);
}

export async function importM3uPlaylistFromNativeDialog(
    app: LaunchedElectronApp,
    filePath: string
): Promise<void> {
    await openAddPlaylistDialog(app.mainWindow);
    const dialog = await getActiveDialog(app.mainWindow);
    await clickDialogCategoryOption(dialog, /^m3u$/i);
    await clickDialogSubtypeOption(
        dialog,
        /m3u\s*file|add\s+via\s+file\s+upload/i,
        'mat-button-toggle[value="file"]'
    );
    const fileInput = dialog.locator('input[type="file"][name="playlist"]');

    await fileInput.evaluate((element, selectedFilePath) => {
        (element as HTMLInputElement).dataset['filePathOverride'] =
            selectedFilePath;
    }, filePath);
    await fileInput.setInputFiles(filePath);
    await expect(
        dialog.getByRole('button', { name: /add playlist/i })
    ).toBeEnabled({ timeout: 10000 });
    await untilNewAccountOpens(app.mainWindow, () =>
        dialog.getByRole('button', { name: /add playlist/i }).click()
    );
    await dialog.waitFor({ state: 'detached' });
}

export async function dropM3uPlaylistOntoWorkspace(
    page: Page,
    filePath: string
): Promise<void> {
    await expect(page.locator('.workspace-shell')).toBeVisible({
        timeout: 20000,
    });

    const inputHandle = await page.evaluateHandle(() => {
        const input = document.createElement('input');
        input.type = 'file';
        input.style.position = 'fixed';
        input.style.left = '-9999px';
        document.body.append(input);
        return input;
    });
    const inputElement = inputHandle.asElement();
    if (!inputElement) {
        await inputHandle.dispose();
        throw new Error('Could not create temporary file input.');
    }

    await inputElement.setInputFiles(filePath);

    await page.evaluate((element) => {
        const input = element as HTMLInputElement;
        const file = input.files?.[0];
        if (!file) {
            throw new Error('Temporary file input did not receive a file.');
        }

        const target = document.querySelector('.workspace-shell');
        if (!target) {
            throw new Error('Workspace drop target was not found.');
        }

        const dataTransfer = new DataTransfer();
        dataTransfer.items.add(file);

        for (const type of ['dragenter', 'dragover', 'drop']) {
            target.dispatchEvent(
                new DragEvent(type, {
                    bubbles: true,
                    cancelable: true,
                    dataTransfer,
                })
            );
        }

        input.remove();
    }, inputElement);
    await inputHandle.dispose();
}

export async function addXtreamPortal(
    page: Page,
    options: {
        /** C96-2 B: typed in « Additional settings », one per line. */
        backupServerUrls?: string;
        contentTypes?: ('live' | 'movie' | 'series')[];
        name?: string;
        password?: string;
        serverUrl?: string;
        username?: string;
    } = {}
): Promise<void> {
    const {
        name = defaultXtreamPortalName,
        password = defaultXtreamPassword,
        serverUrl = xtreamMockServer,
        username = defaultXtreamUsername,
    } = options;

    await openAddPlaylistDialog(page);
    const dialog = await getActiveDialog(page);
    await clickDialogCategoryOption(
        dialog,
        /xtream(\s+credentials)?/i,
        'mat-button-toggle[value="xtream"]'
    );

    await setInputValue(dialog.locator('#title'), name);
    await setInputValue(dialog.locator('#serverUrl'), serverUrl);
    await setInputValue(dialog.locator('#username'), username);
    await setInputValue(dialog.locator('#password'), password);
    if (options.backupServerUrls !== undefined) {
        await dialog
            .getByTestId('xtream-advanced-settings')
            .locator('summary')
            .click();
        await setInputValue(
            dialog.getByTestId('xtream-backup-urls'),
            options.backupServerUrls
        );
    }
    if (options.contentTypes) {
        for (const type of ['live', 'movie', 'series'] as const) {
            await dialog
                .getByTestId(`xtream-load-${type}`)
                .getByRole('checkbox')
                .setChecked(options.contentTypes.includes(type));
        }
    }
    const addButton = dialog
        .getByRole('button', { name: /^(add|add playlist)$/i })
        .last();

    await expect(addButton).toBeEnabled({ timeout: 10000 });
    await untilNewAccountOpens(page, () => addButton.click());
    await dialog.waitFor({ state: 'detached' });
}

async function setInputValue(input: Locator, value: string): Promise<void> {
    await input.fill('');
    await input.fill(value);

    if ((await input.inputValue()) === value) {
        return;
    }

    await input.click();
    await input.press('Control+A');
    await input.press('Backspace');
    await input.type(value);

    if ((await input.inputValue()) === value) {
        return;
    }

    await input.evaluate((element, nextValue) => {
        const inputElement = element as HTMLInputElement;
        inputElement.value = nextValue;
        inputElement.dispatchEvent(new Event('input', { bubbles: true }));
        inputElement.dispatchEvent(new Event('change', { bubbles: true }));
        inputElement.dispatchEvent(new Event('blur', { bubbles: true }));
    }, value);

    await expect(input).toHaveValue(value);
}

/**
 * Pick a source method on the Add Playlist dialog. Since v0.22 the dialog
 * exposes a single flat 5-card radiogroup ("M3U URL", "M3U file", "Xtream
 * credentials", "Stalker portal", "Raw m3u text") instead of the legacy
 * 2-level category × subtype tabs/toggles. The helper still falls through
 * to the old tab/button/legacy-selector lookups so we don't have to rewrite
 * every call-site on each redesign — but the radio-based picker is the
 * primary path now.
 */
async function clickDialogMethodOption(
    dialog: Locator,
    label: RegExp,
    legacySelector?: string
): Promise<void> {
    const optionByRadio = dialog.getByRole('radio', { name: label }).first();
    if ((await optionByRadio.count()) > 0) {
        await optionByRadio.click();
        return;
    }

    for (const tablistLabel of [
        'Source method',
        'Playlist category',
        'M3U source',
    ]) {
        const tablist = dialog
            .locator(`[role="tablist"][aria-label="${tablistLabel}"]`)
            .first();
        if ((await tablist.count()) > 0) {
            const optionByTabRole = tablist
                .getByRole('tab', { name: label })
                .first();
            if ((await optionByTabRole.count()) > 0) {
                await optionByTabRole.click();
                return;
            }
        }
    }

    const optionByGlobalTabRole = dialog
        .getByRole('tab', { name: label })
        .first();
    if ((await optionByGlobalTabRole.count()) > 0) {
        await optionByGlobalTabRole.click();
        return;
    }

    const optionByButtonRole = dialog
        .getByRole('button', { name: label })
        .first();
    if ((await optionByButtonRole.count()) > 0) {
        await optionByButtonRole.click();
        return;
    }

    if (!legacySelector) {
        throw new Error(`Could not find dialog option matching ${label}.`);
    }

    await dialog.locator(legacySelector).click();
}

// Backwards-compat shims for the legacy two-step flow. Both helpers now route
// through `clickDialogMethodOption` and use the patterns of the new flat
// picker. `clickDialogCategoryOption` is a no-op for "M3U" since the new
// picker has no parent "M3U" tile — callers immediately follow up with a
// `clickDialogSubtypeOption` which picks the concrete M3U URL/file/text card.
async function clickDialogCategoryOption(
    dialog: Locator,
    label: RegExp,
    legacySelector?: string
): Promise<void> {
    // The legacy "M3U" category is now implicit — the new picker has no
    // standalone "M3U" radio; callers always immediately specialise via
    // `clickDialogSubtypeOption` below. Skip the click to avoid matching
    // unrelated radios (e.g. "M3U URL" when caller wanted "M3U file").
    if (/^\^?m3u\$?$/i.test(label.source)) {
        return;
    }
    await clickDialogMethodOption(dialog, label, legacySelector);
}

async function clickDialogSubtypeOption(
    dialog: Locator,
    label: RegExp,
    legacySelector?: string
): Promise<void> {
    await clickDialogMethodOption(dialog, label, legacySelector);
}

export async function addStalkerPortal(
    page: Page,
    options: {
        macAddress?: string;
        name?: string;
        portalUrl?: string;
    } = {}
): Promise<void> {
    const {
        macAddress = defaultStalkerMacAddress,
        name = defaultStalkerPortalName,
        portalUrl = `${stalkerMockServer}/portal.php`,
    } = options;

    const dialog = await openAddPlaylistDialogWithStalker(page);
    await clickDialogCategoryOption(
        dialog,
        /stalker(\s+portal)?/i,
        'mat-button-toggle[value="stalker"]'
    );

    await setInputValue(dialog.locator('input#title'), name);
    await setInputValue(dialog.locator('input#portalUrl'), portalUrl);
    await setInputValue(dialog.locator('input#macAddress'), macAddress);
    const addButton = dialog
        .getByRole('button', { name: /^(add|add playlist)$/i })
        .last();

    await expect(addButton).toBeEnabled({ timeout: 10000 });
    await untilNewAccountOpens(page, () => addButton.click());
    await dialog.waitFor({ state: 'detached' });
}

/**
 * « Stalker portals » (C546 D, 3R-STALKER-REGLAGE-D-F1 — Hugo, 14 Dec 2026:
 * « Est-ce qu'il n'y a pas moyen juste de le désactiver? […] dans un
 * paramètre ou quoi, je vais le réactiver »): off by default in Settings →
 * General, it hides Stalker where an account is added until it is switched
 * on or a portal is already there. Settings → General by the app's router,
 * the switch on and saved, then back to the page the test was on.
 */
export async function showStalkerPortals(page: Page): Promise<void> {
    const url = new URL(page.url());
    const at = url.pathname.lastIndexOf('/workspace');
    const back = at >= 0 ? url.pathname.slice(at) : null;
    const settings = '/workspace/settings/general';
    const toggle = page.locator(
        '[data-test-id="show-stalker-portals-toggle"] [role="switch"]'
    );
    // Right after a launch, the router's first navigation (and its redirect)
    // can land after this one: tried again until Settings is there.
    for (let attempt = 1; ; attempt++) {
        await navigateWithinWorkspace(page, settings);
        try {
            await toggle.waitFor({ state: 'visible', timeout: 5_000 });
            break;
        } catch (error) {
            if (attempt === 3) throw error;
        }
    }
    // Already on: nothing to save (the save bar only comes with a change).
    if (!(await toggle.isChecked())) {
        await setSwitch(toggle, true);
        await saveSettings(page);
    }
    if (back && back !== settings) {
        await navigateWithinWorkspace(page, back);
    }
}

/**
 * The add dialog with its « Stalker portal » method. Without it — the
 * setting off and no portal yet — the dialog is closed, the setting switched
 * on (`showStalkerPortals`), and the dialog opened again.
 */
async function openAddPlaylistDialogWithStalker(page: Page): Promise<Locator> {
    await openAddPlaylistDialog(page);
    let dialog = await getActiveDialog(page);
    // The pills come with the dialog: the first one drawn means all are.
    await expect(dialog.getByRole('radio').first()).toBeVisible();
    const stalker = () =>
        dialog.getByRole('radio', { name: /stalker(\s+portal)?/i });
    if ((await stalker().count()) === 0) {
        await page.keyboard.press('Escape');
        await expect(page.locator('mat-dialog-container')).toHaveCount(0);
        await showStalkerPortals(page);
        await openAddPlaylistDialog(page);
        dialog = await getActiveDialog(page);
    }
    await expect(stalker()).toBeVisible();
    return dialog;
}

/**
 * The rail link opens the settings' summary (mock-up reglages.html, frame 1);
 * the callers start on General, its first card, as they did before it.
 */
export async function openSettings(page: Page): Promise<void> {
    await page.locator('a[href$="/workspace/settings"]').click();
    await page.waitForURL(/\/workspace\/settings\/overview$/);
    await expect(page.getByTestId('settings-container')).toBeVisible();
    await openSettingsSection(page, 'general');
}

/**
 * From a section of the Settings back to the page before them, by Back alone:
 * a section goes back to the summary first (Hugo, 29 Dec 2026, #3217), and the
 * summary to the page the Settings were opened from.
 */
export async function leaveSettings(page: Page): Promise<void> {
    await page.goBack();
    await page.waitForURL(/\/workspace\/settings\/overview$/);
    await page.goBack();
}

/**
 * Settings render one section page at a time (`/workspace/settings/:section`),
 * so a control can only be interacted with after its section page is open.
 */
export async function openSettingsSection(
    page: Page,
    sectionId: string
): Promise<void> {
    // Often called right after an option was picked.
    await waitForSelectToClose(page);
    await page.getByTestId(`settings-section-${sectionId}`).click();
    await page.waitForURL(new RegExp(`/workspace/settings/${sectionId}$`));
}

/**
 * Material slide toggles render `aria-checked` after Angular's next change
 * detection, later than Playwright's `check()` looks, which then reports
 * that the click changed nothing. Click when needed and wait for the state.
 */
export async function setSwitch(
    toggle: Locator,
    checked: boolean
): Promise<void> {
    if ((await toggle.isChecked()) !== checked) {
        await toggle.click();
    }
    await expect(toggle).toBeChecked({ checked });
}

export async function saveSettings(page: Page): Promise<void> {
    const saveButton = page.getByTestId('save-settings');
    const dialogSaveButton = page.getByTestId('unsaved-dialog-save');

    // The save control is a native form submit (`<button type="submit">`
    // inside `<form (ngSubmit)="onSubmit()">`). Clicking it makes Chromium
    // register a form-submission navigation, which Angular's `ngSubmit`
    // handler immediately cancels via `preventDefault()` — no real navigation
    // ever happens. Playwright's default post-click "wait for signals" barrier
    // still observes that requested-then-cancelled navigation and waits for it
    // to settle; on slow/loaded CI runners that wait can stall for the full
    // timeout ("waiting for scheduled navigations to finish"). We never depend
    // on a navigation here, so opt out of the barrier and instead assert the
    // deterministic post-save state below.
    if (await dialogSaveButton.isVisible()) {
        await dialogSaveButton.click();
        await expect(dialogSaveButton).toBeHidden();
    } else {
        // A click that Playwright retries forces, on its 1st, 2nd and 3rd
        // retries, `scrollIntoView({ block: 'end' | 'center' | 'start' })` on
        // the button. The save bar is `position: sticky` at the end of the
        // form, so that scroll takes the page towards its bottom: the page then
        // closes scrolled or not depending on timing, and the captures taken at
        // close differ from run to run (C530, the 4 and the 5, 12 Dec 2026,
        // seen with DEBUG=pw:api). Two things made it retry, both settled here
        // so that its first attempt clicks: the transparent backdrop of a
        // select that just closed, still over the page (« … intercepts pointer
        // events »), and the bar still sliding in (`unsaved-bar-enter`, 0.2 s:
        // « element is not stable »).
        await waitForSelectToClose(page);
        await finishAnimationsMoving(saveButton);
        await saveButton.click({ noWaitAfter: true });
    }
    // `onSubmit()` calls `applyChangedSettings()` -> `markAsPristine()` once the
    // settings write resolves, which hides the whole unsaved-changes bar.
    // Awaiting that is a stronger, race-free confirmation that the save
    // actually committed.
    await expect(saveButton).toBeHidden();
    // Let the fire-and-forget `window.electron.updateSettings(...)` IPC flush to
    // the main process before callers may relaunch the app to assert persistence.
    await page.waitForTimeout(300);
}

/**
 * Jumps every finite animation running on the element or on one of its
 * ancestors (what moves it on screen) to its end, as Playwright's own
 * `animations: 'disabled'` does for screenshots. Nothing is waited for: an
 * animation the compositor has not started yet (a window it does not paint)
 * would otherwise hold the click, then move the element under it.
 */
export async function finishAnimationsMoving(locator: Locator): Promise<void> {
    await locator.evaluate((element) => {
        for (const animation of element.ownerDocument.getAnimations()) {
            const effect = animation.effect;
            const target =
                effect instanceof KeyframeEffect ? effect.target : null;
            const end = effect?.getComputedTiming().endTime;
            if (
                target?.contains(element) &&
                typeof end === 'number' &&
                Number.isFinite(end)
            ) {
                animation.finish();
            }
        }
    });
}

/**
 * Waits until no select is still closing. Material leaves the select's
 * transparent backdrop over the whole page while its panel plays the closing
 * animation (up to 200 ms): a click sent meanwhile is intercepted, and
 * Playwright's retries scroll the page (see `saveSettings`). The class is what
 * to read, not what lies under the click: this backdrop only turns
 * `visibility: visible` a frame after the select opens, and until then the page
 * answers « the button » although the backdrop is about to cover it.
 */
export async function waitForSelectToClose(page: Page): Promise<void> {
    await expect(
        page.locator(
            '.cdk-overlay-transparent-backdrop.cdk-overlay-backdrop-showing'
        )
    ).toHaveCount(0);
}

export async function goToDashboard(page: Page): Promise<void> {
    const dashboardLink = page
        .locator('app-workspace-shell-rail a[href$="/workspace/dashboard"]')
        .first();

    await expect(dashboardLink).toBeVisible();
    await dashboardLink.click();
    await page.waitForURL(/\/workspace\/dashboard$/);
}

export async function openSources(page: Page): Promise<void> {
    await openBarTab(page, 'Sources');
    await page.waitForURL(/\/workspace\/sources(?:\?.*)?$/);
}

export async function restartElectronApp(
    app: LaunchedElectronApp,
    dataDir: string,
    options: LaunchElectronAppOptions = {}
): Promise<LaunchedElectronApp> {
    await closeElectronApp(app);
    return launchElectronApp(dataDir, options);
}

export async function importM3uPlaylistFromUrl(
    page: Page,
    playlistUrl: string,
    userAgent?: string
): Promise<void> {
    await openAddPlaylistDialog(page);
    const dialog = await getActiveDialog(page);
    await clickDialogCategoryOption(dialog, /^m3u$/i);
    await clickDialogSubtypeOption(
        dialog,
        /m3u\s*url|add\s+via\s+url/i,
        'mat-button-toggle[value="url"]'
    );

    await setInputValue(
        dialog.locator('input[formcontrolname="playlistUrl"]'),
        playlistUrl
    );
    if (userAgent !== undefined) {
        await dialog
            .locator('[data-test-id="url-advanced-settings"] > summary')
            .click();
        await setInputValue(
            dialog.getByRole('textbox', { name: 'User agent', exact: true }),
            userAgent
        );
    }
    await untilNewAccountOpens(page, () =>
        dialog.getByRole('button', { name: /Add playlist/i }).click()
    );
    await dialog.waitFor({ state: 'detached' });
}

export function buildM3uContent(channels: M3uTestChannel[]): string {
    const lines = ['#EXTM3U'];

    for (const channel of channels) {
        const attributes = [
            channel.tvgId ? `tvg-id="${channel.tvgId}"` : '',
            channel.tvgCountry ? `tvg-country="${channel.tvgCountry}"` : '',
            channel.tvgLanguage ? `tvg-language="${channel.tvgLanguage}"` : '',
            channel.tvgName ? `tvg-name="${channel.tvgName}"` : '',
            channel.logo ? `tvg-logo="${channel.logo}"` : '',
            channel.groupTitle ? `group-title="${channel.groupTitle}"` : '',
            channel.radio ? 'radio="true"' : '',
        ]
            .filter(Boolean)
            .join(' ');

        lines.push(
            `#EXTINF:-1${attributes ? ` ${attributes}` : ''},${channel.name}`
        );
        lines.push(channel.url);
    }

    return `${lines.join('\n')}\n`;
}

export function writeTemporaryM3uFile(
    dataDir: string,
    fileName: string,
    channels: M3uTestChannel[]
): string {
    const filePath = join(dataDir, fileName);
    writeFileSync(filePath, buildM3uContent(channels), 'utf8');
    return filePath;
}

export function parseM3uFixture(filePath: string): M3uTestChannel[] {
    const content = readFileSync(filePath, 'utf8');
    const items: M3uTestChannel[] = [];
    const lines = content.split(/\r?\n/);
    let pending:
        | {
              groupTitle?: string;
              logo?: string;
              name: string;
              radio?: boolean;
              tvgId?: string;
              tvgName?: string;
          }
        | undefined;

    for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line) {
            continue;
        }

        if (line.startsWith('#EXTINF:')) {
            pending = {
                groupTitle:
                    line.match(/group-title="([^"]*)"/)?.[1]?.trim() ?? '',
                logo: line.match(/tvg-logo="([^"]*)"/)?.[1]?.trim() ?? '',
                name: line.split(',').at(-1)?.trim() ?? '',
                radio: /radio="true"/i.test(line),
                tvgId: line.match(/tvg-id="([^"]*)"/)?.[1]?.trim() ?? '',
                tvgName: line.match(/tvg-name="([^"]*)"/)?.[1]?.trim() ?? '',
            };
            continue;
        }

        if (!pending || line.startsWith('#')) {
            continue;
        }

        items.push({
            ...pending,
            url: line,
        });
        pending = undefined;
    }

    return items.filter((item) => item.name.length > 0);
}

export async function createMutableTextServer(
    initialBody: string,
    options: {
        contentType?: string;
        resourcePath?: string;
        requiredUserAgent?: string;
    } = {}
): Promise<MutableTextServer> {
    const {
        contentType = 'text/plain; charset=utf-8',
        resourcePath = '/resource.txt',
    } = options;
    let body = initialBody;

    const server = createServer((req, res) => {
        const pathname = (req.url ?? '').split('?')[0];

        if (pathname !== resourcePath) {
            res.writeHead(404, {
                'Content-Type': 'application/json; charset=utf-8',
            });
            res.end(JSON.stringify({ error: 'Not found' }));
            return;
        }

        if (
            options.requiredUserAgent &&
            req.headers['user-agent'] !== options.requiredUserAgent
        ) {
            res.writeHead(403);
            res.end('User-Agent required');
            return;
        }

        res.writeHead(200, { 'Content-Type': contentType });
        res.end(body);
    });

    await listenOnRandomPort(server);
    const address = server.address();

    if (!address || typeof address === 'string') {
        throw new Error('Failed to resolve the temporary HTTP server address.');
    }

    const origin = `http://127.0.0.1:${address.port}`;

    return {
        close: () => closeServer(server),
        origin,
        resourceUrl: `${origin}${resourcePath}`,
        setBody(nextBody: string) {
            body = nextBody;
        },
    };
}

export async function openWorkspaceSection(
    page: Page,
    label: string
): Promise<void> {
    if (label === 'Favorites') {
        await openPlaylistFavorites(page);
        return;
    }

    if (label === 'Recently viewed') {
        await openPlaylistRecent(page);
        return;
    }

    // In the bar while it fits, under its "More" otherwise (a narrow window,
    // or a page with a player and its side panels).
    await openBarTab(page, label);
}

export async function openPlaylistFavorites(page: Page): Promise<void> {
    await openGlobalFavorites(page);
    await switchUnifiedCollectionScope(page, 'This playlist');
}

export async function openPlaylistRecent(page: Page): Promise<void> {
    await openGlobalRecent(page);
    await switchUnifiedCollectionScope(page, 'This playlist');
}

export async function openGlobalFavorites(page: Page): Promise<void> {
    await openWorkspaceSection(page, 'Global favorites');
    await page.waitForURL(/\/workspace\/global-favorites(?:\?.*)?$/);
}

/**
 * « Recently viewed », the bar's « History » tab (`workspace-bar-tabs.ts`,
 * `/workspace/global-recent`), since the command palette and its « Open
 * recently viewed » leave the app (3R-PALETTE-CTRL-K-SUPPRIMER-F1, P2).
 */
export async function openGlobalRecent(page: Page): Promise<void> {
    await openBarTab(page, 'Recently viewed');
    await page.waitForURL(/\/workspace\/global-recent(?:\?.*)?$/);
}

export async function switchUnifiedCollectionScope(
    page: Page,
    scopeLabel: 'This playlist' | 'All playlists'
): Promise<void> {
    const toggleGroup = page.locator('.scope-toggle');
    // Favourites with a single account draw no « This account / All
    // accounts » switch — both scopes hold the same rows — and say so on
    // their header. Pass without a click only there: no switch and no mark
    // still fails.
    const singleAccount = page.locator(
        '.collection-header[data-scope-switch="single-account"]'
    );

    await expect(toggleGroup.or(singleAccount).first()).toBeVisible();
    if (
        (await toggleGroup.count()) === 0 &&
        (await singleAccount.count()) > 0
    ) {
        return;
    }
    await expect(toggleGroup).toBeVisible();
    await clickButtonToggleOption(toggleGroup, scopeLabel);
}

const FAVORITES_PILL_OF = {
    'Live TV': 'live',
    Movies: 'movie',
    Series: 'series',
} as const;

export async function switchUnifiedCollectionContent(
    page: Page,
    contentLabel: 'Live TV' | 'Movies' | 'Series'
): Promise<void> {
    // Favourites (T14 F3) and the history (T16) trade IPTVnator's switch for
    // the old app's pills, and they are the page's only two modes: its
    // `.content-toggle` is gone. Never branch on a one-off count: a page
    // still leaving would choose for the one arriving (recent.e2e.ts:566,
    // 20 Nov 2026). The history's bar stays inert while its rows load: wait
    // for it to wake.
    const pill = page
        .locator('.fav-pills, .hist-toolbar:not([inert]) .hist-chips')
        .locator(`[data-pill="${FAVORITES_PILL_OF[contentLabel]}"]`);
    await expect(pill).toBeVisible();
    if ((await pill.getAttribute('aria-pressed')) !== 'true') {
        await pill.click();
    }
    await expect(pill).toHaveAttribute('aria-pressed', 'true');
}

export async function clearCurrentUnifiedCollection(page: Page): Promise<void> {
    const clear = page.getByRole('button', {
        name: /Clear .* favorites|Clear recently viewed /i,
    });
    // « Tout » holds no Clear: it acts on one kind at a time, so take the
    // first kind's pill that holds any (T14 F4).
    const allPressed = page.locator(
        '.fav-pill[data-pill="all"][aria-pressed="true"]'
    );
    // The history's « Tout vider » (T16) clears every row at once.
    const clearHistory = page.locator('button.hist-clear');
    await expect(clear.or(allPressed).or(clearHistory).first()).toBeVisible();
    if ((await clearHistory.count()) > 0) {
        await clearHistory.click();
        const dialog = page.locator('mat-dialog-container').last();
        await expect(dialog).toBeVisible();
        await dialog
            .getByRole('button', { name: 'Clear all', exact: true })
            .click();
        await expect(dialog).toBeHidden();
        return;
    }
    if ((await allPressed.count()) > 0) {
        const counted = page
            .locator('.fav-pill:not([data-pill="all"])')
            .filter({ has: page.locator('.fav-pill__count') })
            .first();
        await counted.click();
        await expect(counted).toHaveAttribute('aria-pressed', 'true');
    }
    await clear.click();

    const dialog = page.locator('mat-dialog-container').last();
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Clear', exact: true }).click();
    await expect(dialog).toBeHidden();
}

async function clickButtonToggleOption(
    toggleGroup: Locator,
    label: string
): Promise<void> {
    const toggle = toggleGroup
        .locator('mat-button-toggle')
        .filter({ hasText: flexibleTextPattern(label) })
        .first();

    await expect(toggle).toBeVisible();

    if (!(await isButtonToggleSelected(toggle))) {
        await toggle.click();
    }

    await expect
        .poll(() => isButtonToggleSelected(toggle), {
            timeout: 10000,
        })
        .toBe(true);
}

/**
 * The channels of « Toutes les chaînes » of an M3U playlist: tiles while
 * nothing plays, then the list's rows beside the player
 * (3R-ECRANS-IPTVNATOR-M3U-STALKER-F5, 19 Dec 2026); never both at once.
 */
export function m3uChannels(page: Page): Locator {
    return page
        .getByTestId('channel-item')
        .or(page.locator('app-m3u-live-tiles mat-card.grid-card--tile'));
}

/** The star inside a channel, a row's or a tile's. */
export const CHANNEL_STAR = '.favorite-button, [data-test-id="grid-card-fav"]';

export function channelItemByTitle(page: Page, title: string): Locator {
    const pattern = flexibleTextPattern(title);
    const row = page.getByTestId('channel-item').filter({
        has: page.locator('.channel-name', { hasText: pattern }),
    });
    // C63 A (Hugo, 18 Nov 2026 at 12:55): a category of Direct keeps its
    // tiles until a channel plays; a click on the tile plays it, as the row's
    // does. Never both at once: the list replaces the tiles.
    // Favourites' « Tout » draws its channels as the same tiles (T14 F4); a
    // click plays the channel in the « Chaînes » list.
    const tile = page
        .locator(
            'app-live-stream-layout mat-card.grid-card--tile, app-m3u-live-tiles mat-card.grid-card--tile, app-unified-favorites-families mat-card.grid-card--tile'
        )
        .and(page.getByTitle(pattern));
    // The history's « Tout » draws its channels as the old app's rows (T16);
    // a click plays the channel in the « Chaînes » list, as a tile does.
    return row.or(tile).or(historyRowByTitle(page, title, 'live'));
}

/**
 * A row of the history's « Tout » (T16, the old app's « Historique »), by
 * its title: `live` for channels, `vod` for films and series.
 */
export function historyRowByTitle(
    page: Page,
    title: string,
    kind: 'live' | 'vod'
): Locator {
    const rows = page.locator(
        kind === 'live'
            ? 'app-unified-history-days li.hist-row[data-kind="live"]'
            : 'app-unified-history-days li.hist-row:not([data-kind="live"])'
    );
    return rows
        .filter({
            has: page.locator('.hist-title', {
                hasText: flexibleTextPattern(title),
            }),
        })
        .locator('button.hist-main');
}

export function contentCardByTitle(page: Page, title: string): Locator {
    return page
        .locator('app-content-card')
        .filter({
            has: page.locator('h3', {
                hasText: flexibleTextPattern(title),
            }),
        })
        .or(historyRowByTitle(page, title, 'vod'));
}

export async function expectVisibleContentCardTitle(
    page: Page,
    title: string
): Promise<void> {
    await expect
        .poll(
            async () => {
                const titles = await visibleContentCardTitles(page);
                return titles.some(
                    (visibleTitle) =>
                        normalizeVisibleText(visibleTitle) ===
                        normalizeVisibleText(title)
                );
            },
            { timeout: 20000 }
        )
        .toBe(true);
}

export async function expectPathname(
    page: Page,
    pattern: RegExp
): Promise<void> {
    await expect.poll(() => new URL(page.url()).pathname).toMatch(pattern);
}

/**
 * The title of the source the app has active. IPTVnator's switcher named it
 * in the bar; R3 (C206 a, Hugo, 29 Nov 2026 at 20:15) took the switcher out,
 * so it is read where the app keeps it: the address's source, else the one
 * `PlaylistContextFacade` stored (`playlist-switcher:last-active-playlist-id`).
 * Its title comes from where that app stores its accounts: Electron's
 * database, or — on the PWA page of the sync e2e, which has no
 * `window.electron` (3R-E2E-SYNCHRO-8-ROUGES-30NOV-F5: 7 of them stopped
 * there) — its IndexedDB `playlists` store (`dbConfig`, keyed by `_id`),
 * local (`iptvnator`) or a server's (`iptvnator-server:<instance>`).
 */
export async function activeAccountTitle(page: Page): Promise<string | null> {
    return page.evaluate(async () => {
        const fromAddress =
            /\/workspace\/(?:playlists|xtreams|stalker)\/([^/?#]+)/.exec(
                location.href
            )?.[1];
        const id = fromAddress
            ? decodeURIComponent(fromAddress)
            : localStorage.getItem('playlist-switcher:last-active-playlist-id');
        if (!id) return null;
        if (window.electron) {
            const rows = await window.electron.dbGetAppPlaylists();
            return rows.find((row) => row._id === id)?.title ?? null;
        }
        const names = (await indexedDB.databases())
            .map((database) => database.name ?? '')
            .filter(
                (name) =>
                    name === 'iptvnator' || name.startsWith('iptvnator-server:')
            );
        for (const name of names) {
            const title = await new Promise<string | null>((resolve) => {
                const open = indexedDB.open(name);
                open.onerror = () => resolve(null);
                open.onsuccess = () => {
                    const database = open.result;
                    if (!database.objectStoreNames.contains('playlists')) {
                        database.close();
                        resolve(null);
                        return;
                    }
                    const read = database
                        .transaction('playlists', 'readonly')
                        .objectStore('playlists')
                        .get(id);
                    read.onsuccess = () => {
                        database.close();
                        const row = read.result as
                            { title?: unknown } | undefined;
                        resolve(
                            typeof row?.title === 'string' ? row.title : null
                        );
                    };
                    read.onerror = () => {
                        database.close();
                        resolve(null);
                    };
                };
            });
            if (title !== null) return title;
        }
        return null;
    });
}

/** The active source is `title` (a part of its title unless `exact`). */
export async function expectActiveAccount(
    page: Page,
    title: string,
    options: { exact?: boolean } = {}
): Promise<void> {
    await expect
        .poll(() => activeAccountTitle(page), {
            message: `the active source is « ${title} »`,
        })
        .toEqual(options.exact ? title : expect.stringContaining(title));
}

export function gridListCardByTitle(page: Page, title: string): Locator {
    return page.locator('.category-content-layout mat-card').filter({
        has: page.locator('.title', {
            hasText: flexibleTextPattern(title),
        }),
    });
}

/**
 * Waits for the first grid card to appear (skeleton loading done) and returns
 * its display title. Use this instead of picking from fixture order, since the
 * grid sorts by date-desc and may paginate items off the first page.
 */
export async function waitForFirstGridListCardTitle(
    page: Page
): Promise<string> {
    const card = page.locator('.category-content-layout mat-card').first();
    await expect(card).toBeVisible({ timeout: 20000 });
    return ((await card.locator('.title').textContent()) ?? '').trim();
}

/**
 * Waits for the first grid card to appear with a non-empty title, clicks it,
 * and returns the title. Use this instead of waitForFirstGridListCardTitle +
 * clickGridListCardByTitle to avoid a race condition where the grid re-renders
 * between the title read and the subsequent search-by-title click.
 */
export async function clickFirstGridListCard(page: Page): Promise<string> {
    const card = page.locator('.category-content-layout mat-card').first();
    await expect(card).toBeVisible({ timeout: 20000 });
    const titleEl = card.locator('.title');
    let title = '';
    await expect(async () => {
        title = ((await titleEl.textContent()) ?? '').trim();
        expect(title.length).toBeGreaterThan(0);
    }).toPass({ timeout: 10000 });
    await card.click();
    return title;
}

export async function clickGridListCardByTitle(
    page: Page,
    title: string
): Promise<void> {
    const card = gridListCardByTitle(page, title).first();

    await expect(card).toBeVisible({ timeout: 20000 });
    await card.click();
}

/**
 * Puts the pointer where no card can come under it: the window's top-left
 * corner. A card that comes in under a resting pointer is hovered, and after
 * 0.15 s its sheet is asked ahead (C145 d2, `sheet-prefetch.directive.ts`), as
 * for anyone whose mouse stays there. A test that sets what the portal answers
 * before it opens a card must not leave the pointer where a grid will come in:
 * after the portal's « Add », a category or a card (seen on 26 Nov 2026: the
 * card that came in under the « Add » of the closed dialog was asked before
 * its test set its look, and opened as the portal first sent it).
 */
export async function restPointerOffTheCards(page: Page): Promise<void> {
    await page.mouse.move(0, 0);
    expect(
        await page.evaluate(
            () =>
                !!document.elementFromPoint(0, 0)?.closest('[appsheetprefetch]')
        )
    ).toBe(false);
}

export async function clickCategoryById(
    page: Page,
    categoryId: string
): Promise<void> {
    const category = page.locator(
        `app-workspace-context-panel .category-item[data-category-id="${categoryId}"]:visible`
    );

    await expect(category.first()).toBeVisible({ timeout: 20000 });
    await category.first().scrollIntoViewIfNeeded();
    await category.first().click();
    await expect
        .poll(async () => {
            const pathname = new URL(page.url()).pathname;
            const isSelected =
                (await category.first().getAttribute('aria-current')) ===
                'true';

            return (
                isSelected ||
                pathname.endsWith(`/${categoryId}`) ||
                pathname.includes(`/${categoryId}/`)
            );
        })
        .toBe(true);
}

/**
 * Films and Series at the PC's width: the categories column starts below the
 * showcase and rises with the page (`workspace-shell.component.scss`), so a
 * line under the window's foot is reached as anyone reaches it, the page
 * turned down first. A line already in the window: nothing moves. The last one
 * ends on the window's foot itself, give or take a part of a pixel.
 */
export async function bringCategoryIntoWindow(
    page: Page,
    line: Locator
): Promise<void> {
    const isUnderTheWindow = async () => {
        await line.scrollIntoViewIfNeeded();
        return line.evaluate(
            (element) =>
                element.getBoundingClientRect().bottom > innerHeight + 1
        );
    };
    if (!(await isUnderTheWindow())) return;
    // Right of the column, on the page whatever stands there.
    const { x, y } = await page.evaluate(() => ({
        x: innerWidth * 0.75,
        y: innerHeight / 2,
    }));
    await page.mouse.move(x, y);
    await expect
        .poll(
            async () => {
                await page.mouse.wheel(0, 400);
                return isUnderTheWindow();
            },
            { timeout: 15_000 }
        )
        .toBe(false);
}

export async function clickCategoryByNameExact(
    page: Page,
    categoryName: string
): Promise<void> {
    const categories = page
        .locator('app-workspace-context-panel .category-item:visible')
        .filter({
            has: page.locator('.nav-item-label', {
                hasText: new RegExp(`^\\s*${escapeRegex(categoryName)}\\s*$`),
            }),
        });
    const category = await pickPreferredCategory(categories);

    await expect(category).toBeVisible();
    await expect(category).toBeEnabled();
    await bringCategoryIntoWindow(page, category);
    const categoryId =
        (await category.getAttribute('data-category-id'))?.trim() ?? '';
    await category.click();
    const selectedCategory =
        categoryId.length > 0
            ? page
                  .locator(
                      `app-workspace-context-panel .category-item[data-category-id="${categoryId}"]:visible`
                  )
                  .first()
            : category;
    await expect(selectedCategory).toHaveAttribute('aria-current', 'true', {
        timeout: 20000,
    });
}

export function sourceRowByTitle(page: Page, title: string): Locator {
    return page.locator('app-workspace-sources app-source-row').filter({
        hasText: flexibleTextPattern(title),
    });
}

export async function getVisibleSourceTitles(page: Page): Promise<string[]> {
    return page
        .locator('app-workspace-sources app-source-row')
        .evaluateAll((elements) =>
            elements
                .map((element) => {
                    const titleElement =
                        element.querySelector('.source-row__name');
                    return titleElement?.textContent?.trim() ?? '';
                })
                .filter((title) => title.length > 0)
        );
}

export async function selectSourceSort(
    page: Page,
    sortLabel:
        | 'Date added (Newest first)'
        | 'Date added (Oldest first)'
        | 'Last updated'
        | 'Name (A-Z)'
        | 'Name (Z-A)'
        | 'Most channels'
        | 'Custom order'
): Promise<void> {
    const sortTrigger = page.locator('app-workspace-sources .sort-trigger');

    await expect(sortTrigger).toBeVisible();
    await sortTrigger.click();

    const option = page
        .locator('.cdk-overlay-pane [role="menuitemradio"]')
        .filter({
            hasText: flexibleTextPattern(sortLabel),
        })
        .first();

    await expect(option).toBeVisible();
    await option.click();
    await expect(option).toBeHidden();
}

export async function dragSourceBefore(
    page: Page,
    sourceTitle: string,
    targetTitle: string
): Promise<void> {
    const source = sourceRowByTitle(page, sourceTitle).locator(
        '.source-row__handle'
    );
    const target = sourceRowByTitle(page, targetTitle).locator('.source-row');

    await expect(source.first()).toBeVisible();
    await expect(target.first()).toBeVisible();

    const sourceBox = await source.first().boundingBox();
    const targetBox = await target.first().boundingBox();

    if (!sourceBox || !targetBox) {
        throw new Error('Could not resolve source or target bounds for drag.');
    }

    await page.mouse.move(
        sourceBox.x + sourceBox.width / 2,
        sourceBox.y + sourceBox.height / 2
    );
    await page.mouse.down();
    await page.mouse.move(
        targetBox.x + targetBox.width / 2,
        targetBox.y + targetBox.height / 3,
        {
            steps: 15,
        }
    );
    await page.mouse.up();
}

/**
 * S2-6 (C167 b, Hugo, 28 Nov 2026 at 21:26: « je veux vraiment comme la
 * maquette »): with an Xtream or Stalker account, « Comptes » is the
 * mock-up's poster alone. A source's controls are then its row on
 * IPTVnator's list (« Playlists M3U », or a library without an account), or
 * the poster's buttons for the account it shows — a card shows another one.
 */
type SourceControls =
    | { readonly kind: 'row'; readonly row: Locator }
    | { readonly kind: 'poster'; readonly poster: Locator };

async function findSourceControls(
    page: Page,
    title: string
): Promise<SourceControls> {
    const row = sourceRowByTitle(page, title).first();
    const poster = page.getByTestId('account-poster');
    const m3uScreen = page.locator('app-workspace-sources .sources-page--m3u');
    await expect(row.or(poster).or(m3uScreen).first()).toBeVisible();
    if (await row.isVisible()) {
        return { kind: 'row', row };
    }
    if (await m3uScreen.isVisible()) {
        // « Playlists M3U » shows no account: back to « Comptes » (the bar's
        // « Sources »). An M3U playlist found there after all comes back to
        // its own tab below.
        await openBarTab(page, 'Sources');
        await expect(row.or(poster).first()).toBeVisible();
        if (await row.isVisible()) {
            return { kind: 'row', row };
        }
    }

    const pattern = flexibleTextPattern(title);
    const name = poster.locator('.poster__name');
    if (pattern.test((await name.textContent()) ?? '')) {
        return { kind: 'poster', poster };
    }
    const card = page
        .getByTestId('account-card')
        .filter({ has: page.locator('.card__name', { hasText: pattern }) })
        .first();
    if ((await card.count()) > 0) {
        await card.click();
        await expect(name).toHaveText(pattern);
        return { kind: 'poster', poster };
    }

    // Not an account: an M3U playlist, on its own tab.
    await openBarTab(page, 'M3U playlists');
    await expect(row).toBeVisible();
    return { kind: 'row', row };
}

export async function openSourceEditor(
    page: Page,
    title: string
): Promise<Locator> {
    const controls = await findSourceControls(page, title);
    if (controls.kind === 'row') {
        await controls.row.hover();
        await controls.row.locator('.source-row__edit').click();
    } else {
        await controls.poster.getByTestId('account-edit').click();
    }
    const dialog = page.locator('mat-dialog-container').last();

    await expect(dialog).toBeVisible();
    // Material applies its initial focus after the opening transition.
    await dialog.evaluate(async (element) => {
        await Promise.all(
            element
                .getAnimations({ subtree: true })
                .map((animation) => animation.finished.catch(() => undefined))
        );
    });
    // It does so on a timer of its own, late on a busy machine: the focus then
    // left a field between the selection and the Delete key of a `fill('')`,
    // which emptied nothing (sources.e2e.ts, 25 Dec 2026).
    await expect
        .poll(() =>
            dialog.evaluate((element) =>
                element.contains(document.activeElement)
            )
        )
        .toBe(true);
    return dialog;
}

export async function updateSourceDialog(
    dialog: Locator,
    updates: Partial<
        Record<
            | 'macAddress'
            | 'password'
            | 'portalUrl'
            | 'serverUrl'
            | 'stalkerDeviceId1'
            | 'stalkerDeviceId2'
            | 'stalkerSerialNumber'
            | 'stalkerSignature1'
            | 'stalkerSignature2'
            | 'title'
            | 'url'
            | 'userAgent'
            | 'username',
            string
        > & {
            autoRefresh: boolean;
        }
    >
): Promise<void> {
    for (const [field, value] of Object.entries(updates)) {
        if (field === 'autoRefresh' || value == null) {
            continue;
        }

        await setInputValue(
            dialog.locator(`input[formcontrolname="${field}"]`),
            value as string
        );
    }

    if (typeof updates.autoRefresh === 'boolean') {
        const checkbox = dialog.locator(
            'mat-checkbox[formcontrolname="autoRefresh"] input[type="checkbox"]'
        );

        if (updates.autoRefresh) {
            await checkbox.check();
        } else {
            await checkbox.uncheck();
        }
    }
}

export async function saveSourceDialog(
    page: Page,
    dialog: Locator
): Promise<void> {
    // Refused, the app keeps the dialog and says why in its console only: a
    // plain wait ended on « still there after 30 s », its reason lost.
    const refusals: string[] = [];
    const hear = (message: ConsoleMessage) => {
        if (message.type() === 'error')
            refusals.push(message.text().slice(0, 300));
    };
    page.on('console', hear);
    try {
        await dialog
            .locator('mat-dialog-actions')
            .getByRole('button', { name: 'Save', exact: true })
            .click();
        await expect
            .poll(
                async () =>
                    (await page.locator('mat-dialog-container').count()) === 0
                        ? 'closed'
                        : `still open: ${refusals.join(' | ')}`,
                // The success message read next stays 3 s only.
                { timeout: 30_000, intervals: [100] }
            )
            .toBe('closed');
    } finally {
        page.off('console', hear);
    }
    await expectPlaylistUpdatedToast(page);
}

export async function expectSourceDialogValues(
    dialog: Locator,
    expected: Partial<
        Record<
            | 'macAddress'
            | 'password'
            | 'portalUrl'
            | 'serverUrl'
            | 'stalkerDeviceId1'
            | 'stalkerDeviceId2'
            | 'stalkerSerialNumber'
            | 'stalkerSignature1'
            | 'stalkerSignature2'
            | 'title'
            | 'url'
            | 'userAgent'
            | 'username',
            string
        > & {
            autoRefresh: boolean;
        }
    >
): Promise<void> {
    for (const [field, value] of Object.entries(expected)) {
        if (field === 'autoRefresh' || value == null) {
            continue;
        }

        await expect(
            dialog.locator(`input[formcontrolname="${field}"]`)
        ).toHaveValue(value as string);
    }

    if (typeof expected.autoRefresh === 'boolean') {
        const checkbox = dialog.locator(
            'mat-checkbox[formcontrolname="autoRefresh"] input[type="checkbox"]'
        );

        if (expected.autoRefresh) {
            await expect(checkbox).toBeChecked();
        } else {
            await expect(checkbox).not.toBeChecked();
        }
    }
}

/**
 * Deletes a source from its ⋯ menu, or an account with the poster's bin (the
 * same removal, with Undo: `removeAccount`). It leaves at once; the delete
 * itself runs when the Undo toast closes, so this waits for the toast to go
 * before the caller checks persisted state.
 */
export async function deleteSource(page: Page, title: string): Promise<void> {
    const controls = await findSourceControls(page, title);
    if (controls.kind === 'row') {
        await controls.row.hover();
        await controls.row.locator('.source-row__more').click();
        await page
            .locator('.cdk-overlay-pane [mat-menu-item]')
            .filter({ hasText: 'Remove playlist' })
            .click();
    } else {
        await controls.poster.getByTestId('account-delete').click();
    }
    const toast = page.locator('mat-snack-bar-container.app-toast');
    await expect(toast).toContainText('Removed');
    await expect(toast).toBeHidden({ timeout: 15000 });
}

export async function refreshSource(
    page: Page,
    title: string,
    options: {
        confirm?: boolean;
    } = {}
): Promise<void> {
    const { confirm = false } = options;
    const controls = await findSourceControls(page, title);
    if (controls.kind === 'row') {
        await controls.row.hover();
        await controls.row.locator('.source-row__refresh').click();
    } else {
        // « Prepare »: the same `PlaylistRefreshActionService.refresh`.
        await controls.poster.getByTestId('account-prepare').click();
    }

    if (confirm) {
        await confirmDialog(page, 'Refresh playlist');
    }
}

/**
 * How « Refresh » ends since R5 (C216 a): `updated`, the lists were read and
 * applied (« … is up to date. », or « … is up to date: 1 new movie » when
 * the lists brought titles, C322 A — `hasText` matches what both begin
 * with); `not-read`, an empty list or an HTTP failure kept the catalog as it
 * was (« … a list could not be read »); `not-read-partly`, only that list
 * did, the others are updated; `nothing-selected`, every type is unticked:
 * nothing is read (C597 B).
 */
export type RefreshInPlaceEnd =
    'updated' | 'not-read' | 'not-read-partly' | 'nothing-selected';

const REFRESH_IN_PLACE_END: Record<
    RefreshInPlaceEnd,
    (title: string) => string
> = {
    updated: (title) => `${title} is up to date`,
    'not-read': (title) => `${title}: a list could not be read`,
    'not-read-partly': (title) =>
        `${title}: some lists could not be read and stay as they were`,
    'nothing-selected': (title) => `${title}: no content is selected`,
};

interface RefreshInPlaceWatch {
    seen: { dialog: boolean; loading: boolean };
    stop(): void;
}

/**
 * « Refresh » since R5 (C216 a, Hugo, 29 Nov 2026): an account whose catalog
 * is fully imported is updated in place — no confirmation, no route change,
 * no loading screen, nothing emptied. `refresh` is the click (a source's row
 * or poster, or the open section's toolbar); the whole update is
 * watched, so a dialog or a loading screen shown in between — the
 * destructive re-import, kept for a type never imported and a restore
 * waiting for its catalog — fails here, even once it has gone.
 */
export async function expectRefreshInPlace(
    page: Page,
    title: string,
    refresh: () => Promise<void>,
    end: RefreshInPlaceEnd = 'updated'
): Promise<void> {
    const endMessage = page
        .locator('mat-snack-bar-container')
        .filter({ hasText: REFRESH_IN_PLACE_END[end](title) });
    // A previous refresh's message (3 s, or 6 s) cannot stand for this one.
    await expect(endMessage).toHaveCount(0, { timeout: 10_000 });
    await page.evaluate(() => {
        const seen = { dialog: false, loading: false };
        const look = () => {
            // No refresh goes through a dialog since the command palette
            // left (3R-PALETTE-CTRL-K-SUPPRIMER-F1): any dialog counts.
            if (document.querySelector('mat-dialog-container'))
                seen.dialog = true;
            if (
                document.querySelector(
                    '.workspace-loading-overlay, [data-test-id="aurora-loading-screen"]'
                )
            )
                seen.loading = true;
        };
        look();
        const observer = new MutationObserver(look);
        observer.observe(document.body, { childList: true, subtree: true });
        (
            window as unknown as { __refreshInPlace?: RefreshInPlaceWatch }
        ).__refreshInPlace = { seen, stop: () => observer.disconnect() };
    });
    await refresh();
    await expect(endMessage).toBeVisible({ timeout: 60_000 });
    const seen = await page.evaluate(() => {
        const watch = (
            window as unknown as { __refreshInPlace?: RefreshInPlaceWatch }
        ).__refreshInPlace;
        watch?.stop();
        return watch?.seen ?? null;
    });
    expect(seen).toEqual({ dialog: false, loading: false });
}

export async function waitForSourceRowIdle(
    page: Page,
    title: string
): Promise<void> {
    const controls = await findSourceControls(page, title);
    if (controls.kind === 'poster') {
        // Held by a refresh, an import or a delete: the bin waits, and a
        // delete under way shows itself (C184 a).
        await expect(controls.poster.getByTestId('account-delete')).toBeEnabled(
            { timeout: 60000 }
        );
        await expect(controls.poster.getByTestId('account-busy')).toHaveCount(
            0,
            { timeout: 60000 }
        );
        return;
    }
    const row = controls.row;
    await expect(row.locator('.source-row__busy')).toHaveCount(0, {
        timeout: 60000,
    });
    await expect(row.locator('mat-spinner')).toHaveCount(0, {
        timeout: 60000,
    });
}

export async function waitForM3uCatalog(page: Page): Promise<void> {
    await page.waitForURL(/\/workspace\/playlists\/.+\/all$/);
    await expect(m3uChannels(page).first()).toBeVisible({
        timeout: 20000,
    });
}

type XtreamCatalogWaitOptions = {
    /** For an imported source opened from outside the Xtream workspace. */
    readonly cached?: true;
};

export async function waitForXtreamCatalog(
    page: Page,
    options?: XtreamCatalogWaitOptions
): Promise<void> {
    await page.waitForURL(/\/workspace\/xtreams\/.+/);
    await waitForXtreamImportToFinish(page, options);

    const categories = page.locator(
        'app-workspace-context-panel .category-item'
    );
    await expect(categories.first()).toBeVisible({ timeout: 20000 });

    const contentItems = page.locator(
        '.content-card, [data-test-id="channel-item"], mat-card'
    );

    try {
        await expect(contentItems.first()).toBeVisible({ timeout: 5000 });
        return;
    } catch {
        const category = await pickPreferredCategory(categories);
        await category.scrollIntoViewIfNeeded();
        await category.click();
        await expect(contentItems.first()).toBeVisible({ timeout: 20000 });
    }
}

export async function waitForXtreamWorkspaceReady(page: Page): Promise<void> {
    await waitForXtreamCatalog(page);
}

export async function expectPlaylistUpdatedToast(page: Page): Promise<void> {
    await expect(
        page
            .locator('.mat-mdc-snack-bar-label')
            .filter({
                hasText: 'Success! The playlist was successfully updated.',
            })
            .last()
    ).toBeVisible({
        timeout: 20000,
    });
}

export async function waitForXtreamImportToFinish(
    page: Page,
    options?: XtreamCatalogWaitOptions
): Promise<void> {
    const overlay = page.locator(
        '.workspace-loading-overlay, [data-test-id="aurora-loading-screen"]'
    );

    if (!options?.cached) {
        // An account already imported never shows the overlay: its page says
        // the catalog is ready, and waiting for the overlay cost 5 s each time.
        const catalogReady = page.locator(
            '.xtream-route-content[data-xtream-catalog-ready="true"]'
        );
        try {
            await overlay
                .or(catalogReady)
                .filter({ visible: true })
                .first()
                .waitFor({ state: 'visible', timeout: 5000 });
        } catch {
            // The overlay may already be gone, or not shown yet: it appears only
            // once the portal has answered, so the import status decides below.
        }
    }

    const playlistId = xtreamPlaylistIdFromUrl(page.url());
    if (playlistId) {
        await waitForXtreamImportCompleted(page, playlistId);
    }
    await openAuroraOnceReady(page);

    if (options?.cached) {
        await expect(page.locator('.xtream-route-content')).toHaveAttribute(
            'data-xtream-catalog-ready',
            'true',
            { timeout: 30000 }
        );
    }

    await expect(overlay).toHaveCount(0, { timeout: 30000 });
}

async function pickPreferredCategory(categories: Locator): Promise<Locator> {
    const count = await categories.count();
    let fallback: Locator | null = null;

    for (let index = 0; index < count; index += 1) {
        const candidate = categories.nth(index);

        if (!(await candidate.isVisible())) {
            continue;
        }

        fallback ??= candidate;

        const countText =
            (await candidate.locator('.item-count').first().textContent()) ??
            '';
        const itemCount = Number.parseInt(countText.trim(), 10);

        if (Number.isFinite(itemCount) && itemCount > 0) {
            return candidate;
        }
    }

    return fallback ?? categories.first();
}

export async function waitForStalkerCatalog(page: Page): Promise<void> {
    await page.waitForURL(/\/workspace\/stalker\/.+/);

    const categories = page.locator('.category-item');
    await expect(categories.first()).toBeVisible({ timeout: 20000 });
    await categories.first().click();

    const contentItems = page.locator(
        '.content-card, [data-test-id="channel-item"], mat-card'
    );
    await expect(contentItems.first()).toBeVisible({ timeout: 20000 });
}

/**
 * A router move to an address, without reloading the window (the pattern of
 * `search-groups.e2e.ts`). For the pages « ⋯ » no longer opens (R3, Hugo,
 * 29 Nov 2026 at 20:15 and 20:42) while their own door waits for his word:
 * the global search (C218) and a Stalker portal's search (C217).
 */
export async function openInApp(page: Page, path: string): Promise<void> {
    await pushInApp(page, path);
    const wanted = path.split('?')[0];
    await page.waitForFunction(
        (end) => location.pathname.endsWith(end),
        wanted
    );
}

/**
 * An old address the router leads elsewhere (R3, C215 a: `/workspace/search`,
 * the global search page that left the app): the same router move, without
 * waiting on its own path — the test checks where it lands.
 */
export async function openOldAddress(page: Page, path: string): Promise<void> {
    await pushInApp(page, path);
}

async function pushInApp(page: Page, path: string): Promise<void> {
    await page.evaluate((target) => {
        // The app's own prefix before `/workspace` is kept.
        const url = new URL(window.location.href);
        const at = url.pathname.lastIndexOf('/workspace');
        const base = at >= 0 ? url.pathname.slice(0, at) : '';
        const next = new URL(`${base}${target}`, url.origin);
        url.pathname = next.pathname;
        url.search = next.search;
        url.hash = '';
        window.history.pushState(null, '', url);
        window.dispatchEvent(new PopStateEvent('popstate'));
    }, path);
}

export async function fillWorkspaceSearch(
    page: Page,
    term: string,
    options: {
        submit?: boolean;
    } = {}
): Promise<void> {
    // The bar's loupe: since the global search page left the app (R3,
    // C215 a), the only search field.
    const input = page.locator(
        'app-workspace-shell-header .search-field input[type="search"]'
    );

    await expect(input).toBeEnabled();
    await input.fill(term);

    if (options.submit) {
        await input.press('Enter');
    }
}

/**
 * The list's own field on Xtream's Films and Series (C61 1 B, the old
 * « Rechercher dans cette liste… »): there, the bar searches the whole
 * account and the list is filtered from its toolbar.
 */
export const catalogListSearchSelector =
    '.category-content-layout [data-test-id="catalog-list-search"]';

export async function fillCatalogListSearch(
    page: Page,
    term: string
): Promise<void> {
    const input = page.locator(catalogListSearchSelector);

    await expect(input).toBeEnabled();
    await input.fill(term);
}

/**
 * Direct's own field (C70 A) at the head of a category's channel list; over
 * the live root's tiles it is the shared `catalogListSearchSelector` one.
 */
export const liveSidebarListSearchSelector =
    'app-live-stream-layout .sidebar [data-test-id="catalog-list-search"]';

export async function fillLiveSidebarListSearch(
    page: Page,
    term: string
): Promise<void> {
    const input = page.locator(liveSidebarListSearchSelector);

    await expect(input).toBeEnabled();
    await input.fill(term);
}

/**
 * The bar writes no scope chip in its field any more (C61 1 B, Hugo on
 * 18 Nov 2026 at 14:12: « c'est déjà écrit dedans Series et tout élément.
 * Faudrait l'enlever »): the column shows the category instead.
 */
export async function expectNoWorkspaceSearchScope(page: Page): Promise<void> {
    await expect(
        page.locator('app-workspace-shell-header .search-chip--scope')
    ).toHaveCount(0);
    await expect(page.getByTestId('workspace-search-scope-clear')).toHaveCount(
        0
    );
}

/** The degraded-search hint chip must be absent (e.g. complete local search). */
export async function expectNoWorkspaceSearchStatus(page: Page): Promise<void> {
    await expect(
        page.locator('app-workspace-shell-header .search-chip--status')
    ).toHaveCount(0);
}

async function startPortalDebugCapture(page: Page): Promise<void> {
    await page.evaluate(() => {
        const electronApi = window.electron as typeof window.electron & {
            onPortalDebugEvent?: (
                callback: (event: PortalDebugEvent) => void
            ) => (() => void) | undefined;
        };

        window.__portalDebugUnsubscribe?.();
        window.__portalDebugEvents = [];

        if (!electronApi.onPortalDebugEvent) {
            return;
        }

        window.__portalDebugUnsubscribe = electronApi.onPortalDebugEvent(
            (event: PortalDebugEvent) => {
                window.__portalDebugEvents?.push(event as PortalDebugEvent);
            }
        );
    });
}

async function startDbOperationCapture(page: Page): Promise<void> {
    await page.evaluate(() => {
        const electronApi = window.electron as typeof window.electron & {
            onDbOperationEvent?: (
                callback: (event: DbOperationEvent) => void
            ) => (() => void) | undefined;
        };

        window.__dbOperationUnsubscribe?.();
        window.__dbOperationEvents = [];

        if (!electronApi.onDbOperationEvent) {
            return;
        }

        window.__dbOperationUnsubscribe = electronApi.onDbOperationEvent(
            (event: DbOperationEvent) => {
                window.__dbOperationEvents?.push(event);
            }
        );
    });
}

async function startRendererFrameCapture(page: Page): Promise<void> {
    await page.evaluate(() => {
        if (window.__rendererFrameRequestId) {
            window.cancelAnimationFrame(window.__rendererFrameRequestId);
        }

        window.__rendererFrameCount = 0;

        const tick = () => {
            window.__rendererFrameCount =
                (window.__rendererFrameCount ?? 0) + 1;
            window.__rendererFrameRequestId =
                window.requestAnimationFrame(tick);
        };

        window.__rendererFrameRequestId = window.requestAnimationFrame(tick);
    });
}

export async function expectPortalDebugSuccess(
    page: Page,
    provider: PortalProvider
): Promise<void> {
    await expect
        .poll(
            async () => {
                return page.evaluate((targetProvider) => {
                    return (
                        window.__portalDebugEvents?.filter(
                            (event) =>
                                event.provider === targetProvider &&
                                event.status === 'success' &&
                                event.transport === 'electron-main'
                        ).length ?? 0
                    );
                }, provider);
            },
            { timeout: 20000 }
        )
        .toBeGreaterThan(0);
}

export async function waitForPortalDebugEvent(
    page: Page,
    options: {
        operation: string;
        predicate?: (event: PortalDebugEvent) => boolean;
        provider: PortalProvider;
        timeoutMs?: number;
    }
): Promise<PortalDebugEvent> {
    const { operation, predicate, provider, timeoutMs = 20000 } = options;
    const startedAt = Date.now();

    while (Date.now() - startedAt <= timeoutMs) {
        const events = await page.evaluate(
            () => window.__portalDebugEvents ?? []
        );
        const match = events.find((event) => {
            if (
                event.provider !== provider ||
                event.operation !== operation ||
                event.status !== 'success' ||
                event.transport !== 'electron-main'
            ) {
                return false;
            }

            return predicate ? predicate(event) : true;
        });

        if (match) {
            return match;
        }

        await page.waitForTimeout(200);
    }

    const recentEvents = await page.evaluate(() =>
        (window.__portalDebugEvents ?? []).slice(-10)
    );

    throw new Error(
        `Timed out waiting for ${provider}:${operation}. Recent events: ${JSON.stringify(
            recentEvents,
            null,
            2
        )}`
    );
}

export async function waitForDbOperationEvent(
    page: Page,
    options: {
        operation: string;
        operationId?: string;
        phase?: string;
        playlistId?: string;
        predicate?: (event: DbOperationEvent) => boolean;
        status?: DbOperationEvent['status'];
        timeoutMs?: number;
    }
): Promise<DbOperationEvent> {
    const {
        operation,
        operationId,
        phase,
        playlistId,
        predicate,
        status,
        timeoutMs = 20000,
    } = options;
    const startedAt = Date.now();

    while (Date.now() - startedAt <= timeoutMs) {
        const events = await page.evaluate(
            () => window.__dbOperationEvents ?? []
        );
        const match = events.find((event) => {
            if (event.operation !== operation) {
                return false;
            }

            if (operationId && event.operationId !== operationId) {
                return false;
            }

            if (status && event.status !== status) {
                return false;
            }

            if (phase && event.phase !== phase) {
                return false;
            }

            if (playlistId && event.playlistId !== playlistId) {
                return false;
            }

            return predicate ? predicate(event) : true;
        });

        if (match) {
            return match;
        }

        await page.waitForTimeout(200);
    }

    const recentEvents = await page.evaluate(() =>
        (window.__dbOperationEvents ?? []).slice(-20)
    );

    throw new Error(
        `Timed out waiting for DB event ${operation}. Recent events: ${JSON.stringify(
            recentEvents,
            null,
            2
        )}`
    );
}

export async function getRendererFrameCount(page: Page): Promise<number> {
    return page.evaluate(() => window.__rendererFrameCount ?? 0);
}

export async function expectRendererFramesAdvance(
    page: Page,
    options: {
        minimumDelta?: number;
        sampleMs?: number;
    } = {}
): Promise<void> {
    const { minimumDelta = 4, sampleMs = 300 } = options;
    const startCount = await getRendererFrameCount(page);

    await page.waitForTimeout(sampleMs);

    await expect
        .poll(async () => (await getRendererFrameCount(page)) - startCount, {
            timeout: sampleMs + 1500,
        })
        .toBeGreaterThanOrEqual(minimumDelta);
}

export async function resetMockServers(
    request: APIRequestContext,
    providers: PortalProvider[]
): Promise<void> {
    for (const provider of providers) {
        const server =
            provider === 'stalker' ? stalkerMockServer : xtreamMockServer;
        const response = await request.post(`${server}/reset`);
        expect(response.ok()).toBeTruthy();
        if (provider === 'xtream') await expectLocalVod(request);
    }
}

/**
 * The Xtream mock must serve its films from the machine
 * (`XTREAM_MOCK_LOCAL_VOD=1`, playwright.config.ts): the sound relay reads
 * the provider address itself, and the public stub would have every relayed
 * test play a film over the Internet (3O-E2E-RELAIS-FLUX-INTERNET-F1). A
 * mock reused from a run without it answers 404 here. Asked once per worker,
 * this also waits for the film to be made, before any test times its relay.
 */
let localVodChecked: Promise<void> | null = null;
function expectLocalVod(request: APIRequestContext): Promise<void> {
    return (localVodChecked ??= (async () => {
        const playlist = await request.get(
            `${xtreamMockServer}/local-vod/index.m3u8`,
            { timeout: 120_000 }
        );
        expect(
            playlist.status(),
            'the Xtream mock serves no local film: stop the mock reused from a run without XTREAM_MOCK_LOCAL_VOD=1'
        ).toBe(200);
    })().catch((error: unknown) => {
        localVodChecked = null;
        throw error;
    }));
}

async function confirmDialog(page: Page, buttonLabel: string): Promise<void> {
    const dialog = page.locator('mat-dialog-container');

    await expect(dialog).toBeVisible();
    await dialog
        .getByRole('button', { name: buttonLabel, exact: true })
        .click();
    await page.waitForSelector('mat-dialog-container', { state: 'detached' });
}

async function listenOnRandomPort(server: Server): Promise<void> {
    await new Promise<void>((resolvePromise, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => {
            server.off('error', reject);
            resolvePromise();
        });
    });
}

async function closeServer(server: Server): Promise<void> {
    await new Promise<void>((resolvePromise, reject) => {
        server.close((error) => {
            if (error) {
                reject(error);
                return;
            }

            resolvePromise();
        });
    });
}

function escapeRegex(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function flexibleTextPattern(value: string): RegExp {
    return new RegExp(
        value
            .trim()
            .split(/\s+/)
            .map((part) => escapeRegex(part))
            .join('\\s+'),
        'i'
    );
}

async function isButtonToggleSelected(toggle: Locator): Promise<boolean> {
    try {
        return await toggle.evaluate((element) => {
            const host = element as HTMLElement;
            const selectedDescendant = host.querySelector(
                '[aria-checked="true"], [aria-pressed="true"]'
            );

            return (
                host.classList.contains('mat-button-toggle-checked') ||
                host.getAttribute('aria-checked') === 'true' ||
                host.getAttribute('aria-pressed') === 'true' ||
                selectedDescendant !== null
            );
        });
    } catch {
        return false;
    }
}

async function visibleContentCardTitles(page: Page): Promise<string[]> {
    return page
        .locator(
            'app-content-card h3, app-unified-history-days li.hist-row:not([data-kind="live"]) .hist-title'
        )
        .allInnerTexts()
        .then((titles) => titles.map((title) => title.trim()).filter(Boolean));
}

function normalizeVisibleText(value: string): string {
    return value.trim().replace(/\s+/g, ' ').toLowerCase();
}
