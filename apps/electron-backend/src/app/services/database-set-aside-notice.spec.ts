/**
 * 4-24: the box that says where a set-aside base is kept, and the one that
 * says why Aurora cannot start when the base could not be kept.
 */

const mockDialog = jest.fn();
const mockQuit = jest.fn();
const mockSetAside = jest.fn();
const mockSetHandler = jest.fn();

jest.mock('electron', () => ({
    app: { quit: () => mockQuit() },
    dialog: { showMessageBox: (...args: unknown[]) => mockDialog(...args) },
}));
jest.mock('@iptvnator/shared/database', () => {
    class DatabaseNotKeptError extends Error {
        constructor(
            readonly path: string,
            readonly reason: string
        ) {
            super('not kept');
        }
    }
    class DatabaseTooRecentError extends Error {
        restorableCopy: { path: string; takenAt: Date } | null = null;

        constructor(
            readonly path: string,
            readonly generation: number
        ) {
            super('too recent');
        }
    }
    return {
        DatabaseNotKeptError,
        DatabaseTooRecentError,
        databaseSetAsideAtOpen: () => mockSetAside(),
        setTooRecentDatabaseHandler: (handler: unknown) =>
            mockSetHandler(handler),
    };
});

import {
    DatabaseNotKeptError,
    DatabaseTooRecentError,
} from '@iptvnator/shared/database';
import {
    announceDatabaseSetAside,
    askAboutTooRecentDatabase,
    explainDatabaseNotKept,
    installTooRecentDatabaseQuestion,
    isTooRecentDatabaseQuit,
    resetTooRecentChoiceForTests,
} from './database-set-aside-notice';
import { ENGLISH_NATIVE_STRINGS } from './native-strings';

// A folder whose name holds `$&`: said as it is, never read as a pattern.
const FOLDER = 'C:\\data\\$&\\databases\\base-illisible-2026-12-16_00-14-05';

describe('the set-aside base, said (4-24)', () => {
    beforeEach(() => {
        mockDialog.mockReset();
        mockQuit.mockReset();
        mockSetAside.mockReset();
    });

    it('says nothing when the base opened as it was', () => {
        mockSetAside.mockReturnValue(null);
        announceDatabaseSetAside();
        expect(mockDialog).not.toHaveBeenCalled();
    });

    it('says where an unreadable base is kept, without holding the app back', () => {
        mockSetAside.mockReturnValue({ reason: 'unreadable', folder: FOLDER });
        // The box never answers: the app goes on all the same.
        mockDialog.mockReturnValue(new Promise(() => undefined));
        expect(announceDatabaseSetAside()).toBeUndefined();
        expect(mockDialog).toHaveBeenCalledTimes(1);
        const box = mockDialog.mock.calls[0][0];
        expect(box).toEqual(
            expect.objectContaining({
                type: 'warning',
                message: ENGLISH_NATIVE_STRINGS.databaseUnreadableMessage,
                buttons: [ENGLISH_NATIVE_STRINGS.ok],
            })
        );
        expect(box.detail).toContain(`\n${FOLDER}\n`);
        expect(box.detail).not.toContain('{{path}}');
        expect(mockQuit).not.toHaveBeenCalled();
    });

    it('names a failed update apart, and a box that fails costs nothing', async () => {
        mockSetAside.mockReturnValue({
            reason: 'migration-failed',
            folder: FOLDER,
        });
        mockDialog.mockReturnValue(Promise.reject(new Error('no window')));
        announceDatabaseSetAside();
        await new Promise((next) => setImmediate(next));
        expect(mockDialog.mock.calls[0][0].message).toBe(
            ENGLISH_NATIVE_STRINGS.databaseMigrationFailedMessage
        );
    });

    it('a base that could not be kept: the box says where it stays, then Aurora quits', async () => {
        const order: string[] = [];
        mockDialog.mockImplementation(async () => {
            order.push('box');
            return { response: 0 };
        });
        mockQuit.mockImplementation(() => order.push('quit'));
        const error = new DatabaseNotKeptError(
            'C:\\data\\$&\\databases\\iptvnator.db',
            'unreadable'
        );
        await expect(explainDatabaseNotKept(error)).resolves.toBe(true);
        expect(order).toEqual(['box', 'quit']);
        const box = mockDialog.mock.calls[0][0];
        expect(box).toEqual(
            expect.objectContaining({
                type: 'error',
                message: ENGLISH_NATIVE_STRINGS.databaseNotKeptMessage,
                buttons: [ENGLISH_NATIVE_STRINGS.quit],
            })
        );
        expect(box.detail).toContain(
            '\nC:\\data\\$&\\databases\\iptvnator.db\n'
        );
    });

    it('quits even when its box cannot open', async () => {
        mockDialog.mockReturnValue(Promise.reject(new Error('no window')));
        await expect(
            explainDatabaseNotKept(
                new DatabaseNotKeptError('C:\\x.db', 'migration-failed')
            )
        ).resolves.toBe(true);
        expect(mockQuit).toHaveBeenCalledTimes(1);
    });

    it('leaves any other error to the startup, as before', async () => {
        await expect(
            explainDatabaseNotKept(new Error('SQLITE_BUSY'))
        ).resolves.toBe(false);
        expect(mockDialog).not.toHaveBeenCalled();
        expect(mockQuit).not.toHaveBeenCalled();
    });
});

describe('a base of a newer Aurora, asked about (4-24 b)', () => {
    beforeEach(() => {
        mockDialog.mockReset();
        mockQuit.mockReset();
        mockSetAside.mockReset();
        mockSetHandler.mockReset();
        resetTooRecentChoiceForTests();
    });

    it('asks, Quit first and on Escape; Quit quits and leaves the base', async () => {
        mockDialog.mockResolvedValue({ response: 0 });
        await expect(askAboutTooRecentDatabase()).resolves.toBe('quit');
        expect(mockDialog).toHaveBeenCalledTimes(1);
        expect(mockDialog.mock.calls[0][0]).toEqual(
            expect.objectContaining({
                type: 'warning',
                message: ENGLISH_NATIVE_STRINGS.databaseTooRecentMessage,
                detail: ENGLISH_NATIVE_STRINGS.databaseTooRecentDetail,
                buttons: [
                    ENGLISH_NATIVE_STRINGS.quit,
                    ENGLISH_NATIVE_STRINGS.databaseStartFresh,
                ],
                defaultId: 0,
                cancelId: 0,
            })
        );
        expect(mockQuit).toHaveBeenCalledTimes(1);
    });

    it('« Start from a fresh database »: the open goes on, nothing quits', async () => {
        mockDialog.mockResolvedValue({ response: 1 });
        await expect(askAboutTooRecentDatabase()).resolves.toBe('start-fresh');
        expect(mockQuit).not.toHaveBeenCalled();
    });

    it('asks once per run: every later call gets the same answer', async () => {
        mockDialog.mockResolvedValue({ response: 1 });
        const first = askAboutTooRecentDatabase();
        const second = askAboutTooRecentDatabase();
        await expect(Promise.all([first, second])).resolves.toEqual([
            'start-fresh',
            'start-fresh',
        ]);
        await expect(askAboutTooRecentDatabase()).resolves.toBe('start-fresh');
        expect(mockDialog).toHaveBeenCalledTimes(1);
    });

    it('a box that cannot open counts as Quit: the base is never replaced unasked', async () => {
        mockDialog.mockReturnValue(Promise.reject(new Error('no window')));
        await expect(askAboutTooRecentDatabase()).resolves.toBe('quit');
        expect(mockQuit).toHaveBeenCalledTimes(1);
    });

    it('hands the question to the database, and knows its refusal', () => {
        installTooRecentDatabaseQuestion();
        expect(mockSetHandler).toHaveBeenCalledWith(askAboutTooRecentDatabase);
        expect(
            isTooRecentDatabaseQuit(new DatabaseTooRecentError('C:\\x.db', 2))
        ).toBe(true);
        expect(isTooRecentDatabaseQuit(new Error('SQLITE_BUSY'))).toBe(false);
    });

    describe('with a copy the newer Aurora took before its update (4-24 d)', () => {
        const withCopy = () => {
            const error = new DatabaseTooRecentError('C:\\x.db', 2);
            error.restorableCopy = {
                path: 'C:\\data\\databases\\avant-mise-a-jour-2026-12-16_02-22-00.db',
                takenAt: new Date(2026, 11, 16, 2, 22, 0),
            };
            return error;
        };

        it('offers it between Quit and a fresh base, its day written out; Quit stays first', async () => {
            mockDialog.mockResolvedValue({ response: 0 });
            await expect(askAboutTooRecentDatabase(withCopy())).resolves.toBe(
                'quit'
            );
            expect(mockDialog.mock.calls[0][0]).toEqual(
                expect.objectContaining({
                    buttons: [
                        ENGLISH_NATIVE_STRINGS.quit,
                        'Take back your data of 16 décembre 2026',
                        ENGLISH_NATIVE_STRINGS.databaseStartFresh,
                    ],
                    defaultId: 0,
                    cancelId: 0,
                })
            );
            expect(mockQuit).toHaveBeenCalledTimes(1);
        });

        it('« Reprendre tes données du … »: the copy is taken back, nothing quits', async () => {
            mockDialog.mockResolvedValue({ response: 1 });
            await expect(askAboutTooRecentDatabase(withCopy())).resolves.toBe(
                'restore-copy'
            );
            expect(mockQuit).not.toHaveBeenCalled();
        });

        it('a fresh base is still the last button', async () => {
            mockDialog.mockResolvedValue({ response: 2 });
            await expect(askAboutTooRecentDatabase(withCopy())).resolves.toBe(
                'start-fresh'
            );
            expect(mockQuit).not.toHaveBeenCalled();
        });

        it('without a copy, the two buttons of before', async () => {
            mockDialog.mockResolvedValue({ response: 1 });
            await expect(
                askAboutTooRecentDatabase(
                    new DatabaseTooRecentError('C:\\x.db', 2)
                )
            ).resolves.toBe('start-fresh');
            expect(mockDialog.mock.calls[0][0].buttons).toEqual([
                ENGLISH_NATIVE_STRINGS.quit,
                ENGLISH_NATIVE_STRINGS.databaseStartFresh,
            ]);
        });
    });

    it('then says where the newer base is kept', () => {
        mockSetAside.mockReturnValue({ reason: 'too-recent', folder: FOLDER });
        mockDialog.mockReturnValue(new Promise(() => undefined));
        announceDatabaseSetAside();
        const box = mockDialog.mock.calls[0][0];
        expect(box.message).toBe(
            ENGLISH_NATIVE_STRINGS.databaseTooRecentSetAsideMessage
        );
        expect(box.detail).toContain(`\n${FOLDER}\n`);
    });

    it('his data taken back: the box says the day, never a fresh base (3R-REPRENDRE-DONNEES-CATALOGUE-F5)', () => {
        mockSetAside.mockReturnValue({
            reason: 'too-recent',
            folder: FOLDER,
            restoredFrom: new Date(2026, 11, 16, 2, 22, 0),
        });
        mockDialog.mockReturnValue(new Promise(() => undefined));
        announceDatabaseSetAside();
        expect(mockDialog).toHaveBeenCalledTimes(1);
        const box = mockDialog.mock.calls[0][0];
        expect(box.type).toBe('info');
        expect(box.message).toBe('Your data of 16 décembre 2026 is back');
        expect(box.detail).toContain('catalogue and guide load again');
        expect(box.detail).toContain(`\n${FOLDER}`);
        expect(box.detail).not.toContain('fresh database');
        expect(box.detail).not.toContain('{{');
    });
});
