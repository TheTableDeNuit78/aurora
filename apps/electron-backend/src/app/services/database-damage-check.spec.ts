/**
 * 4-24 c: the main process's side of the check — a worker of its own for a
 * marked base before the open, the box once it is rebuilt, the weekly check.
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import { join } from 'node:path';

const mockDialog = jest.fn();
const mockMarked = jest.fn();
const mockMark = jest.fn();
const mockSetHook = jest.fn();
const mockHandle = jest.fn();
const mockRequest = jest.fn();
const mockShutdown = jest.fn();
const mockGameOver = jest.fn();
const mockClients: unknown[] = [];
let mockBase = '';

jest.mock('electron', () => ({
    dialog: { showMessageBox: (...args: unknown[]) => mockDialog(...args) },
    ipcMain: { handle: (...args: unknown[]) => mockHandle(...args) },
}));
jest.mock('@iptvnator/shared/database', () => ({
    getDatabasePath: () => mockBase,
    isDatabaseMarkedForCheck: (path: string) => mockMarked(path),
    markDatabaseForCheck: (...args: unknown[]) => mockMark(...args),
    setDatabaseCheckBeforeOpen: (hook: unknown) => mockSetHook(hook),
}));
jest.mock('./game/game-mode', () => ({ whenGameOver: () => mockGameOver() }));
jest.mock('./database-worker-client', () => ({
    DatabaseWorkerClient: class {
        constructor() {
            mockClients.push(this);
        }
        request(...args: unknown[]) {
            return mockRequest(...args);
        }
        shutdown() {
            return mockShutdown();
        }
    },
}));

import {
    announceDatabaseRebuilt,
    databaseCheckOutcomeForTests,
    installDatabaseCheckBeforeOpen,
    LAST_CHECK_SUFFIX,
    ownTablesLabel,
    runWeeklyDatabaseCheck,
    scheduleWeeklyDatabaseCheck,
    WEEKLY_CHECK_DELAY_MS,
} from './database-damage-check';
import { ENGLISH_NATIVE_STRINGS } from './native-strings';

const DAY = 24 * 60 * 60 * 1000;
const FOLDER = 'C:\\data\\$&\\databases\\base-abimee-2026-12-16_02-18-00';

/** The hook `initDatabase` waits for, as installed. */
function installedHook(): (filePath: string) => Promise<void> {
    mockSetHook.mockReset();
    installDatabaseCheckBeforeOpen();
    expect(mockSetHook).toHaveBeenCalledTimes(1);
    return mockSetHook.mock.calls[0][0];
}

describe('the check of a damaged base, main side (4-24 c)', () => {
    let folder: string;

    beforeEach(() => {
        folder = fs.mkdtempSync(join(os.tmpdir(), 'aurora-424c-'));
        mockBase = join(folder, 'iptvnator.db');
        for (const mock of [
            mockDialog,
            mockMarked,
            mockMark,
            mockRequest,
            mockShutdown,
        ]) {
            mock.mockReset();
        }
        mockShutdown.mockResolvedValue(undefined);
        mockDialog.mockResolvedValue({ response: 0 });
        mockClients.length = 0;
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        announceDatabaseRebuilt(); // forgets an outcome a test left
        mockDialog.mockClear();
    });

    afterEach(() => {
        jest.restoreAllMocks();
        jest.useRealTimers();
        fs.rmSync(folder, { recursive: true, force: true });
    });

    it('an unmarked base costs no worker at all', async () => {
        mockMarked.mockReturnValue(false);
        await installedHook()(mockBase);
        expect(mockMarked).toHaveBeenCalledWith(mockBase);
        expect(mockClients).toHaveLength(0);
        announceDatabaseRebuilt();
        expect(mockDialog).not.toHaveBeenCalled();
    });

    it('a marked base: one worker of its own checks it, then is shut', async () => {
        mockMarked.mockReturnValue(true);
        mockRequest.mockResolvedValue({ state: 'sound' });
        await installedHook()(mockBase);
        expect(mockClients).toHaveLength(1);
        expect(mockRequest).toHaveBeenCalledWith(
            'DB_CHECK_MARKED_DATABASE',
            null
        );
        expect(mockShutdown).toHaveBeenCalledTimes(1);
        announceDatabaseRebuilt();
        expect(mockDialog).not.toHaveBeenCalled();
    });

    it('a worker that fails: the open goes on, nothing thrown, its worker shut', async () => {
        mockMarked.mockReturnValue(true);
        mockRequest.mockRejectedValue(new Error('Database worker shut down'));
        await expect(installedHook()(mockBase)).resolves.toBeUndefined();
        expect(mockShutdown).toHaveBeenCalledTimes(1);
        expect(databaseCheckOutcomeForTests()?.state).not.toBe('rebuilt');
        announceDatabaseRebuilt();
        expect(mockDialog).not.toHaveBeenCalled();
    });

    // 4-24C-MESURE-RECONSTRUCTION-F4: the startup screen asks why it waits.
    it.each(['sound', 'a worker that fails'])(
        'answers « running » only while the marked base is checked (%s)',
        async (end) => {
            const hook = installedHook();
            const [channel, running] = mockHandle.mock.calls.at(-1) ?? [];
            expect(channel).toBe('DATABASE:CHECK_RUNNING');
            expect(running()).toBe(false);

            mockMarked.mockReturnValue(false);
            const unmarked = hook(mockBase);
            expect(running()).toBe(false);
            await unmarked;

            mockMarked.mockReturnValue(true);
            let answer: () => void = () => undefined;
            mockRequest.mockReturnValue(
                new Promise((resolve, reject) => {
                    answer = () =>
                        end === 'sound'
                            ? resolve({ state: 'sound' })
                            : reject(new Error('Database worker shut down'));
                })
            );
            const checked = hook(mockBase);
            expect(running()).toBe(true);
            answer();
            await checked;
            expect(running()).toBe(false);
        }
    );

    it('a rebuilt base is said once, with its folder, never holding the app', async () => {
        mockMarked.mockReturnValue(true);
        mockRequest.mockResolvedValue({
            state: 'rebuilt',
            folder: FOLDER,
            rebuild: { ownPartial: [], cataloguePartial: ['content'], rows: 9 },
        });
        await installedHook()(mockBase);
        mockDialog.mockReturnValue(new Promise(() => undefined));
        expect(announceDatabaseRebuilt()).toBeUndefined();
        expect(mockDialog).toHaveBeenCalledTimes(1);
        const box = mockDialog.mock.calls[0][0];
        expect(box).toEqual(
            expect.objectContaining({
                type: 'warning',
                message: ENGLISH_NATIVE_STRINGS.databaseRebuiltMessage,
                buttons: [ENGLISH_NATIVE_STRINGS.ok],
            })
        );
        // The catalogue's loss is never told; `$&` in the path said as it is.
        expect(box.detail).toBe(
            ENGLISH_NATIVE_STRINGS.databaseRebuiltDetail.replace(
                '{{path}}',
                () => FOLDER
            )
        );
        announceDatabaseRebuilt();
        expect(mockDialog).toHaveBeenCalledTimes(1);
    });

    it('says what a damaged page took of his, by name, never a count', async () => {
        mockMarked.mockReturnValue(true);
        mockRequest.mockResolvedValue({
            state: 'rebuilt',
            folder: FOLDER,
            rebuild: {
                ownPartial: ['favorites', 'recently_viewed', 'app_state'],
                cataloguePartial: [],
                rows: 9,
            },
        });
        await installedHook()(mockBase);
        announceDatabaseRebuilt();
        const { detail } = mockDialog.mock.calls[0][0];
        expect(detail).toContain(
            'Part of your favourites, your history and where you stopped, your settings could not be read back'
        );
        expect(detail).toContain(FOLDER);
        expect(detail).not.toMatch(/\d+ (row|line)/);
    });

    it('names each of his tables once, the unknown ones as his settings', () => {
        expect(
            ownTablesLabel(
                [
                    'playback_positions',
                    'recently_viewed',
                    'playlists',
                    'downloads',
                    'backup_outbox',
                    'app_state',
                ],
                ENGLISH_NATIVE_STRINGS
            )
        ).toBe(
            'your history and where you stopped, your sources, your downloads, your settings'
        );
    });

    it('the weekly check: never before a week, then a worker of its own and the date', async () => {
        mockMarked.mockReturnValue(false);
        const now = Date.UTC(2026, 11, 16, 2, 0, 0);
        const stamp = mockBase + LAST_CHECK_SUFFIX;
        fs.writeFileSync(stamp, new Date(now - 6 * DAY).toISOString());
        await runWeeklyDatabaseCheck(now);
        expect(mockClients).toHaveLength(0);

        fs.writeFileSync(stamp, new Date(now - 7 * DAY).toISOString());
        mockRequest.mockResolvedValue([]);
        await runWeeklyDatabaseCheck(now);
        expect(mockRequest).toHaveBeenCalledWith('DB_QUICK_CHECK', null);
        expect(mockShutdown).toHaveBeenCalledTimes(1);
        expect(fs.readFileSync(stamp, 'utf8')).toBe(
            new Date(now).toISOString()
        );
        expect(mockMark).not.toHaveBeenCalled();
    });

    it('the weekly check, never run before: it runs, and a damage found marks the base', async () => {
        mockMarked.mockReturnValue(false);
        mockRequest.mockResolvedValue(['*** in database main ***']);
        await runWeeklyDatabaseCheck(Date.UTC(2026, 11, 16));
        expect(mockMark).toHaveBeenCalledWith(mockBase, 'weekly-check');
    });

    it('the weekly check: nothing on a base already marked, no date on a failure', async () => {
        mockMarked.mockReturnValue(true);
        await runWeeklyDatabaseCheck(Date.UTC(2026, 11, 16));
        expect(mockClients).toHaveLength(0);

        mockMarked.mockReturnValue(false);
        mockRequest.mockRejectedValue(new Error('no worker'));
        await expect(
            runWeeklyDatabaseCheck(Date.UTC(2026, 11, 16))
        ).resolves.toBeUndefined();
        expect(fs.existsSync(mockBase + LAST_CHECK_SUFFIX)).toBe(false);
        expect(mockMark).not.toHaveBeenCalled();
    });

    it('the weekly check waits well after the start, then for the end of a game (idea 148)', async () => {
        jest.useFakeTimers();
        mockMarked.mockReturnValue(false);
        mockRequest.mockResolvedValue([]);
        let over: (waited: boolean) => void = () => undefined;
        mockGameOver.mockReturnValue(
            new Promise<boolean>((resolve) => (over = resolve))
        );
        scheduleWeeklyDatabaseCheck();
        await jest.advanceTimersByTimeAsync(WEEKLY_CHECK_DELAY_MS - 1);
        expect(mockGameOver).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(1);
        expect(mockGameOver).toHaveBeenCalledTimes(1);
        expect(mockClients).toHaveLength(0);

        over(true);
        await jest.advanceTimersByTimeAsync(0);
        expect(mockClients).toHaveLength(1);
    });
});
