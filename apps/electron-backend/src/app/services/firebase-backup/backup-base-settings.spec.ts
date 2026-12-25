import type Database from 'better-sqlite3';

/**
 * 3R-FIREBASE-TOUT-PETIT: after a read-back that wrote settings, the base
 * tells the windows (all the settings it now keeps); after one that wrote
 * none, nothing. A sealed kind's keys on this PC, for its deleted traces.
 * The SQL itself is tried in the base library (`backup-kind-setting.spec.ts`).
 */

const mockApply = jest.fn();
const mockReadSettings = jest.fn();
const mockReadKeys = jest.fn();
const mockTakenBack = jest.fn();

jest.mock('@iptvnator/shared/database', () => ({
    refreshTakenBackHeardFrench: (...args: unknown[]) => mockTakenBack(...args),
    addBackupMarks: jest.fn(),
    applyBackupItems: (...args: unknown[]) => mockApply(...args),
    clearBackupMarks: jest.fn(),
    readBackupItem: jest.fn(),
    readBackupKeys: (...args: unknown[]) => mockReadKeys(...args),
    readBackupMarks: jest.fn(),
    readMirroredAppSettings: (...args: unknown[]) => mockReadSettings(...args),
}));

import { backupBaseOf, backupBaseOfDrizzle } from './backup-base';

const RESULT = {
    applied: 1,
    kept: 0,
    waiting: 0,
    unchanged: 0,
    ignored: 0,
    failed: 0,
};
const sqlite = {
    prepare: () => ({ all: () => [] }),
} as unknown as Database.Database;

/** `applyBackupItems` that wrote these kinds. */
function wrote(kinds: string[]): void {
    mockApply.mockImplementation(
        (
            _db: unknown,
            _items: unknown,
            onApplied?: (kinds: ReadonlySet<string>) => void
        ) => {
            if (kinds.length > 0) onApplied?.(new Set(kinds));
            return RESULT;
        }
    );
}

describe('backupBaseOf: the settings read back, told to the windows', () => {
    beforeEach(() => {
        mockApply.mockReset();
        mockReadSettings.mockReset();
        mockReadKeys.mockReset();
        mockTakenBack.mockReset();
        mockTakenBack.mockReturnValue([]);
    });

    it('tells them all the kept settings once a setting was written', () => {
        wrote(['favorite', 'setting']);
        mockReadSettings.mockReturnValue({ theme: 'dark' });
        const told = jest.fn();
        expect(backupBaseOf(sqlite, told).apply([])).toBe(RESULT);
        expect(mockReadSettings).toHaveBeenCalledWith(sqlite);
        expect(told).toHaveBeenCalledTimes(1);
        expect(told).toHaveBeenCalledWith({ theme: 'dark' });
    });

    it('says nothing when no setting was written', () => {
        wrote(['favorite', 'position']);
        const told = jest.fn();
        backupBaseOf(sqlite, told).apply([]);
        wrote([]);
        backupBaseOf(sqlite, told).apply([]);
        expect(told).not.toHaveBeenCalled();
        expect(mockReadSettings).not.toHaveBeenCalled();
    });

    it('never throws: no one to tell, or settings it cannot read', () => {
        wrote(['setting']);
        expect(backupBaseOf(sqlite).apply([])).toBe(RESULT);
        mockReadSettings.mockImplementation(() => {
            throw new Error('SQLITE_BUSY');
        });
        const told = jest.fn();
        expect(backupBaseOf(sqlite, told).apply([])).toBe(RESULT);
        expect(told).not.toHaveBeenCalled();
    });

    it('the drizzle base passes the same way to tell them', () => {
        wrote(['setting']);
        mockReadSettings.mockReturnValue({ language: 'fr' });
        const told = jest.fn();
        backupBaseOfDrizzle({ $client: sqlite }, told).apply([]);
        expect(told).toHaveBeenCalledWith({ language: 'fr' });
    });

    it('tells of the titles heard only once some were written (3R-ECOUTE-TOUT)', () => {
        const told = jest.fn();
        wrote(['favorite', 'setting']);
        backupBaseOf(sqlite, undefined, told).apply([]);
        wrote([]);
        backupBaseOf(sqlite, undefined, told).apply([]);
        expect(told).not.toHaveBeenCalled();
        wrote(['position', 'heard']);
        backupBaseOf(sqlite, undefined, told).apply([]);
        expect(told).toHaveBeenCalledTimes(1);
        wrote(['heard']);
        backupBaseOfDrizzle({ $client: sqlite }, undefined, told).apply([]);
        expect(told).toHaveBeenCalledTimes(2);
    });

    // 3R-FIREBASE-CATEGORIES-2-RELANCES: a category read back reaches the
    // lists at once, not two starts later.
    it('tells the lists to read again once a category was written', () => {
        const told = jest.fn();
        wrote(['favorite', 'position']);
        backupBaseOf(sqlite, undefined, told).apply([]);
        expect(told).not.toHaveBeenCalled();
        wrote(['category']);
        backupBaseOfDrizzle({ $client: sqlite }, undefined, told).apply([]);
        expect(told).toHaveBeenCalledTimes(1);
        wrote(['category', 'heard']);
        backupBaseOf(sqlite, undefined, told).apply([]);
        expect(told).toHaveBeenCalledTimes(2);
    });

    it('a failure to tell of the titles heard throws nothing, and the settings are still told', () => {
        wrote(['setting', 'heard']);
        mockReadSettings.mockReturnValue({ theme: 'dark' });
        const settings = jest.fn();
        const heard = jest.fn(() => {
            throw new Error('worker gone');
        });
        expect(backupBaseOf(sqlite, settings, heard).apply([])).toBe(RESULT);
        expect(heard).toHaveBeenCalledTimes(1);
        expect(settings).toHaveBeenCalledWith({ theme: 'dark' });
        expect(backupBaseOf(sqlite).apply([])).toBe(RESULT);
    });

    it('tells of the titles an account read back took again from its provider on this PC (C335 c)', () => {
        const told = jest.fn();
        wrote(['account']);
        mockTakenBack.mockReturnValue([['aurora:heard-french:n', '{}']]);
        expect(backupBaseOf(sqlite, undefined, told).apply([])).toBe(RESULT);
        expect(mockTakenBack).toHaveBeenCalledWith(sqlite);
        expect(told).toHaveBeenCalledTimes(1);
        // Nothing taken back: nothing to tell; a failure throws nothing.
        mockTakenBack.mockReturnValue([]);
        backupBaseOf(sqlite, undefined, told).apply([]);
        mockTakenBack.mockImplementation(() => {
            throw new Error('SQLITE_BUSY');
        });
        expect(backupBaseOf(sqlite, undefined, told).apply([])).toBe(RESULT);
        expect(told).toHaveBeenCalledTimes(1);
    });

    it("gives a kind's keys on this PC, that kind only", () => {
        mockReadKeys.mockReturnValue([
            { kind: 'setting', key: 'app.theme' },
            { kind: 'setting', key: 'lists.muted' },
        ]);
        expect(backupBaseOf(sqlite).localKeys?.('setting')).toEqual([
            'app.theme',
            'lists.muted',
        ]);
        expect(mockReadKeys).toHaveBeenCalledWith(sqlite, ['setting']);
    });
});
