const forgetRetiredBackupLists = jest.fn();
const keepBackupLists = jest.fn();
const readBackupLists = jest.fn();
jest.mock('@iptvnator/shared/database', () => ({
    forgetRetiredBackupLists: (...args: unknown[]) =>
        forgetRetiredBackupLists(...args),
    keepBackupLists: (...args: unknown[]) => keepBackupLists(...args),
    readBackupLists: (...args: unknown[]) => readBackupLists(...args),
}));

import { keepListsForBackup, readKeptLists } from './backup-lists-mirror';

/** 3R-FIREBASE-TOUT-PETIT: the titles off the Home page, kept for the backup. */
describe('backup-lists-mirror', () => {
    const client = { prepare: () => undefined, transaction: () => undefined };
    const log = jest.fn();
    const lists = { homeHidden: '["a"]' };

    beforeEach(() => {
        forgetRetiredBackupLists.mockReset();
        keepBackupLists.mockReset();
        readBackupLists.mockReset();
        log.mockReset();
    });

    it('keeps the lists in the base it is given', async () => {
        keepBackupLists.mockReturnValue(2);
        await expect(
            keepListsForBackup(
                { database: async () => ({ $client: client }), log },
                lists
            )
        ).resolves.toBe(2);
        expect(keepBackupLists).toHaveBeenCalledTimes(1);
        expect(keepBackupLists).toHaveBeenCalledWith(client, lists);
        expect(log).not.toHaveBeenCalled();
    });

    it('never throws: no base, a base that fails, a write that fails', async () => {
        await expect(
            keepListsForBackup({ database: async () => ({}), log }, lists)
        ).resolves.toBe(0);
        expect(keepBackupLists).not.toHaveBeenCalled();
        expect(log).not.toHaveBeenCalled();

        await expect(
            keepListsForBackup(
                {
                    database: async () => {
                        throw new Error('closed');
                    },
                    log,
                },
                lists
            )
        ).resolves.toBe(0);
        expect(log).toHaveBeenCalledTimes(1);

        keepBackupLists.mockImplementation(() => {
            throw new Error('SQLITE_BUSY');
        });
        await expect(
            keepListsForBackup(
                { database: async () => ({ $client: client }), log },
                lists
            )
        ).resolves.toBe(0);
        expect(log).toHaveBeenCalledTimes(2);
        expect(log.mock.calls[1][1]).toEqual(new Error('SQLITE_BUSY'));
    });

    it('reads the kept lists for a new PC, then forgets what an Aurora of before kept', async () => {
        readBackupLists.mockReturnValue(lists);
        await expect(
            readKeptLists({ database: async () => ({ $client: client }), log })
        ).resolves.toEqual(lists);
        expect(readBackupLists).toHaveBeenCalledWith(client);
        expect(forgetRetiredBackupLists).toHaveBeenCalledTimes(1);
        expect(forgetRetiredBackupLists).toHaveBeenCalledWith(client);
        expect(log).not.toHaveBeenCalled();
    });

    it('still answers the kept lists when the retired ones could not be forgotten, and says so', async () => {
        readBackupLists.mockReturnValue(lists);
        forgetRetiredBackupLists.mockImplementation(() => {
            throw new Error('SQLITE_BUSY');
        });
        await expect(
            readKeptLists({ database: async () => ({ $client: client }), log })
        ).resolves.toEqual(lists);
        expect(log).toHaveBeenCalledTimes(1);
        expect(log.mock.calls[0][1]).toEqual(new Error('SQLITE_BUSY'));
    });

    it('reads {} without a base, from a base that rejects or a read that fails, and says so', async () => {
        await expect(
            readKeptLists({ database: async () => null, log })
        ).resolves.toEqual({});
        expect(readBackupLists).not.toHaveBeenCalled();

        await expect(
            readKeptLists({
                database: () => Promise.reject(new Error('closed')),
                log,
            })
        ).resolves.toEqual({});
        expect(log).toHaveBeenCalledTimes(1);

        readBackupLists.mockImplementation(() => {
            throw new Error('SQLITE_CORRUPT');
        });
        await expect(
            readKeptLists({ database: async () => ({ $client: client }), log })
        ).resolves.toEqual({});
        expect(log).toHaveBeenCalledTimes(2);
    });
});
