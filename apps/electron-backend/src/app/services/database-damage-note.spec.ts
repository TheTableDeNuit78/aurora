/**
 * 4-24 c: what SQLite says to a worker marks the base for a check at the
 * next start — only « damaged », never a busy or full base.
 */

const mockMark = jest.fn();

jest.mock('@iptvnator/shared/database', () => ({
    // The real test of « damaged »: the one the open guard uses.
    isDatabaseDamageError: jest.requireActual('@iptvnator/shared/database')
        .isDatabaseDamageError,
    getDatabasePath: () => 'C:\\data\\databases\\iptvnator.db',
    markDatabaseForCheck: (...args: unknown[]) => mockMark(...args),
}));

import { noteDatabaseDamage } from './database-damage-note';

describe('a damage SQLite told a worker (4-24 c)', () => {
    beforeEach(() => mockMark.mockReset());

    it('marks the base on SQLITE_CORRUPT, with who saw it', () => {
        noteDatabaseDamage(
            Object.assign(new Error('database disk image is malformed'), {
                code: 'SQLITE_CORRUPT',
            }),
            'database-worker'
        );
        expect(mockMark).toHaveBeenCalledWith(
            'C:\\data\\databases\\iptvnator.db',
            'database-worker'
        );
    });

    it('marks it on the text alone, as the guide worker sends it', () => {
        noteDatabaseDamage('database disk image is malformed', 'epg-worker');
        noteDatabaseDamage('file is not a database', 'epg-worker');
        expect(mockMark).toHaveBeenCalledTimes(2);
    });

    it('never marks a busy, locked or full base, nor any other failure', () => {
        noteDatabaseDamage(
            Object.assign(new Error('database is locked'), {
                code: 'SQLITE_BUSY',
            }),
            'database-worker'
        );
        noteDatabaseDamage(
            Object.assign(new Error('database or disk is full'), {
                code: 'SQLITE_FULL',
            }),
            'database-worker'
        );
        noteDatabaseDamage('parse failed', 'epg-worker');
        noteDatabaseDamage(undefined, 'epg-worker');
        expect(mockMark).not.toHaveBeenCalled();
    });
});
