const mirrorAppSettings = jest.fn();
const mirrorAppSettingsAtStart = jest.fn();
const readMirroredAppSettings = jest.fn();
jest.mock('@iptvnator/shared/database', () => ({
    mirrorAppSettings: (...args: unknown[]) => mirrorAppSettings(...args),
    mirrorAppSettingsAtStart: (...args: unknown[]) =>
        mirrorAppSettingsAtStart(...args),
    readMirroredAppSettings: (...args: unknown[]) =>
        readMirroredAppSettings(...args),
}));

import {
    keepAppSettingsAtStart,
    keepAppSettingsForBackup,
    readKeptAppSettings,
    sqliteOfDrizzle,
} from './backup-settings-mirror';

/** 3R-FIREBASE-TOUT-PETIT: each saved version of the settings, kept for the backup. */
describe('backup-settings-mirror', () => {
    const client = { prepare: () => undefined, transaction: () => undefined };
    const log = jest.fn();

    beforeEach(() => {
        mirrorAppSettings.mockReset();
        mirrorAppSettingsAtStart.mockReset();
        readMirroredAppSettings.mockReset();
        log.mockReset();
    });

    it('finds the better-sqlite3 connection under drizzle, and nothing else', () => {
        expect(sqliteOfDrizzle({ $client: client })).toBe(client);
        expect(sqliteOfDrizzle(null)).toBeNull();
        expect(sqliteOfDrizzle({})).toBeNull();
        expect(sqliteOfDrizzle({ $client: { prepare: () => 1 } })).toBeNull();
    });

    it('keeps the settings in the base it is given', async () => {
        mirrorAppSettings.mockReturnValue(3);
        const settings = { theme: 'dark' };
        await expect(
            keepAppSettingsForBackup(
                { database: async () => ({ $client: client }), log },
                settings
            )
        ).resolves.toBe(3);
        expect(mirrorAppSettings).toHaveBeenCalledWith(client, settings);
        expect(log).not.toHaveBeenCalled();
    });

    it('never throws: no base, a base that fails, a write that fails', async () => {
        await expect(
            keepAppSettingsForBackup({ database: async () => ({}), log }, {})
        ).resolves.toBe(0);
        expect(mirrorAppSettings).not.toHaveBeenCalled();

        await expect(
            keepAppSettingsForBackup(
                {
                    database: async () => {
                        throw new Error('closed');
                    },
                    log,
                },
                {}
            )
        ).resolves.toBe(0);

        mirrorAppSettings.mockImplementation(() => {
            throw new Error('SQLITE_BUSY');
        });
        await expect(
            keepAppSettingsForBackup(
                { database: async () => ({ $client: client }), log },
                { theme: 'dark' }
            )
        ).resolves.toBe(0);
        expect(log).toHaveBeenCalledTimes(2);
    });

    // C426 B: at the window's start, the shared settings it must take back.
    it('at the window start, keeps the settings and says what to take; nothing when none or when it cannot', async () => {
        mirrorAppSettingsAtStart.mockReturnValue({
            showFrenchContentOnly: false,
        });
        const settings = { theme: 'dark', showFrenchContentOnly: true };
        await expect(
            keepAppSettingsAtStart(
                { database: async () => ({ $client: client }), log },
                settings
            )
        ).resolves.toEqual({ showFrenchContentOnly: false });
        expect(mirrorAppSettingsAtStart).toHaveBeenCalledWith(client, settings);
        expect(mirrorAppSettings).not.toHaveBeenCalled();
        expect(log).not.toHaveBeenCalled();

        // Nothing to take: nothing back, so the window loads nothing more.
        mirrorAppSettingsAtStart.mockReturnValue({});
        await expect(
            keepAppSettingsAtStart(
                { database: async () => ({ $client: client }), log },
                settings
            )
        ).resolves.toBeUndefined();

        await expect(
            keepAppSettingsAtStart({ database: async () => ({}), log }, settings)
        ).resolves.toBeUndefined();
        expect(mirrorAppSettingsAtStart).toHaveBeenCalledTimes(2);

        mirrorAppSettingsAtStart.mockImplementation(() => {
            throw new Error('SQLITE_BUSY');
        });
        await expect(
            keepAppSettingsAtStart(
                { database: async () => ({ $client: client }), log },
                settings
            )
        ).resolves.toBeUndefined();
        expect(log).toHaveBeenCalledTimes(1);
        expect(log).toHaveBeenCalledWith(
            'the settings were not kept for the backup',
            expect.any(Error)
        );
    });

    it('reads the kept settings for a new PC, and {} when it cannot', async () => {
        readMirroredAppSettings.mockReturnValue({ showCaptions: true });
        await expect(
            readKeptAppSettings({ database: async () => ({ $client: client }), log })
        ).resolves.toEqual({ showCaptions: true });
        expect(readMirroredAppSettings).toHaveBeenCalledWith(client);

        await expect(
            readKeptAppSettings({ database: async () => null, log })
        ).resolves.toEqual({});
        readMirroredAppSettings.mockImplementation(() => {
            throw new Error('SQLITE_CORRUPT');
        });
        await expect(
            readKeptAppSettings({ database: async () => ({ $client: client }), log })
        ).resolves.toEqual({});
        expect(log).toHaveBeenCalledTimes(1);
    });
});
