import type { Settings } from '@iptvnator/shared/interfaces';

type SettingsUpdatePayload = Omit<
    Partial<Settings>,
    'embeddedMpvFrameCopy' | 'language' | 'startupWindowMode'
> & {
    embeddedMpvFrameCopy?: boolean | number;
    language?: string;
    startupWindowMode?: string;
} & {
    // Fields an older renderer may still send (the embedded MPV ones, C318 c;
    // the outside MPV/VLC ones, 3R-LECTEURS-P18F-2-3; the remote control's,
    // 3R-TELECOMMANDE-SUPPRIMER-F5; the portal pause's,
    // OPTION-SUSPENDRE-REQUETES-F5).
    [retired: string]: unknown;
};
type SettingsUpdateHandler = (
    event: unknown,
    settings: SettingsUpdatePayload
) => unknown;

const SETTINGS_UPDATE = 'SETTINGS_UPDATE';
const STORE_KEYS = {
    FRENCH_CONTENT_ONLY: 'FRENCH_CONTENT_ONLY',
    STARTUP_WINDOW_MODE: 'STARTUP_WINDOW_MODE',
    PORTAL_CONNECTIVITY_GUARD: 'PORTAL_CONNECTIVITY_GUARD',
    WAIT_DURING_GAMES: 'WAIT_DURING_GAMES',
} as const;

const handlers = new Map<string, SettingsUpdateHandler>();
const mockStoreGet = jest.fn();
const mockStoreSet = jest.fn();
const mockStoreHas = jest.fn<boolean, [key: string]>(() => false);
const mockStoreDelete = jest.fn<void, [key: string]>();
const mockSetWaitDuringGames = jest.fn<void, [wait: boolean]>();
const mockIpcHandle = jest.fn(
    (channel: string, handler: SettingsUpdateHandler): void => {
        handlers.set(channel, handler);
    }
);

jest.mock('electron', () => ({
    ipcMain: {
        handle: mockIpcHandle,
    },
}));

jest.mock('../services/game/game-mode', () => ({
    setWaitDuringGames: mockSetWaitDuringGames,
}));

jest.mock('../services/store.service', () => ({
    FRENCH_CONTENT_ONLY: STORE_KEYS.FRENCH_CONTENT_ONLY,
    STARTUP_WINDOW_MODE: STORE_KEYS.STARTUP_WINDOW_MODE,
    WAIT_DURING_GAMES: STORE_KEYS.WAIT_DURING_GAMES,
    store: {
        get: mockStoreGet,
        set: mockStoreSet,
        has: mockStoreHas,
        delete: mockStoreDelete,
    },
}));

describe('SETTINGS_UPDATE', () => {
    let consoleLogSpy: jest.SpiedFunction<typeof console.log>;
    let settingsUpdateHandler: SettingsUpdateHandler;

    beforeEach(async () => {
        handlers.clear();
        jest.resetModules();
        mockIpcHandle.mockClear();
        mockStoreGet.mockReset();
        mockStoreSet.mockReset();
        mockStoreHas.mockClear();
        mockStoreDelete.mockClear();
        mockSetWaitDuringGames.mockClear();
        mockStoreGet.mockImplementation(
            (_key: string, fallbackValue: unknown): unknown => fallbackValue
        );
        consoleLogSpy = jest
            .spyOn(console, 'log')
            .mockImplementation(() => undefined);

        await import('./settings.events');

        const registeredHandler = handlers.get(SETTINGS_UPDATE);
        if (!registeredHandler) {
            throw new Error(`Missing ipcMain handler for ${SETTINGS_UPDATE}`);
        }
        settingsUpdateHandler = registeredHandler;
    });

    afterEach(() => {
        jest.useRealTimers();
        consoleLogSpy.mockRestore();
    });

    // Hugo, 30 Dec 2026 (#3332): the switch left Settings. An « off » saved
    // before, in the config file or by an older renderer, turns nothing off.
    it('always pauses a portal that does not answer, whatever an older version saved', async () => {
        mockStoreHas.mockImplementation(
            (key: string) => key === STORE_KEYS.PORTAL_CONNECTIVITY_GUARD
        );
        mockStoreGet.mockImplementation((key: string, fallback: unknown) =>
            key === STORE_KEYS.PORTAL_CONNECTIVITY_GUARD ? false : fallback
        );
        const warn = jest.spyOn(console, 'warn').mockImplementation();
        const settingsEvents = (await import('./settings.events')).default;
        settingsEvents.bootstrapSettingsEvents();
        expect(mockStoreDelete.mock.calls).toEqual([
            [STORE_KEYS.PORTAL_CONNECTIVITY_GUARD],
        ]);
        settingsUpdateHandler({}, { portalConnectivityGuard: false });
        expect(mockStoreSet).not.toHaveBeenCalled();

        const guard = await import('../util/host-connectivity-guard');
        const url = 'https://portal.example';
        for (let failure = 0; failure < 2; failure++)
            guard.reportGuardedHostFailure(
                guard.beginGuardedHostRequest(url),
                Object.assign(new Error('refused'), { code: 'ECONNREFUSED' })
            );
        expect(() => guard.beginGuardedHostRequest(url)).toThrow(
            'skipped after repeated connection failures'
        );
        warn.mockRestore();
    });

    // Idea 148, « Pendant un jeu, Aurora se fait oublier ».
    it('restores his choice to wait during games, on by default, and applies a change at once', async () => {
        const settingsEvents = (await import('./settings.events')).default;
        settingsEvents.bootstrapSettingsEvents();
        expect(mockSetWaitDuringGames).toHaveBeenLastCalledWith(true);
        mockStoreGet.mockImplementation((key: string, fallback: unknown) =>
            key === STORE_KEYS.WAIT_DURING_GAMES ? false : fallback
        );
        settingsEvents.bootstrapSettingsEvents();
        expect(mockSetWaitDuringGames).toHaveBeenLastCalledWith(false);

        mockSetWaitDuringGames.mockClear();
        settingsUpdateHandler({}, { showCaptions: true });
        expect(mockSetWaitDuringGames).not.toHaveBeenCalled();
        for (const wait of [true, false]) {
            settingsUpdateHandler({}, { waitDuringGames: wait });
            expect(mockStoreSet).toHaveBeenLastCalledWith(
                STORE_KEYS.WAIT_DURING_GAMES,
                wait
            );
            expect(mockSetWaitDuringGames).toHaveBeenLastCalledWith(wait);
        }
    });

    // "Show French content only" (Hugo, 17 Nov 2026 at 03:51): on by
    // default, restored before the worker starts, and applied at once.
    it('restores and mirrors the French-only setting for the database worker', async () => {
        const setting = await import('../services/french-content-only-setting');
        const settingsEvents = (await import('./settings.events')).default;

        settingsEvents.bootstrapSettingsEvents();
        expect(setting.getFrenchContentOnlySetting()).toBe(true);

        mockStoreGet.mockImplementation((key: string, fallback: unknown) =>
            key === STORE_KEYS.FRENCH_CONTENT_ONLY ? false : fallback
        );
        settingsEvents.bootstrapSettingsEvents();
        expect(setting.getFrenchContentOnlySetting()).toBe(false);

        settingsUpdateHandler({}, { showFrenchContentOnly: true });
        expect(setting.getFrenchContentOnlySetting()).toBe(true);
        expect(mockStoreSet).toHaveBeenCalledWith(
            STORE_KEYS.FRENCH_CONTENT_ONLY,
            true
        );

        mockStoreSet.mockClear();
        settingsUpdateHandler({}, { showCaptions: true });
        expect(setting.getFrenchContentOnlySetting()).toBe(true);
        expect(mockStoreSet).not.toHaveBeenCalledWith(
            STORE_KEYS.FRENCH_CONTENT_ONLY,
            expect.anything()
        );

        settingsUpdateHandler({}, { showFrenchContentOnly: false });
        expect(setting.getFrenchContentOnlySetting()).toBe(false);
    });

    // The parental lock left Aurora (Hugo, 17 Nov 2026 at 03:19): a flag an
    // older renderer's saved settings still carry is no longer stored.
    it('ignores the parental lock flag of older saved settings', () => {
        settingsUpdateHandler({}, {
            parentalLockEnabled: true,
            showCaptions: true,
        } as SettingsUpdatePayload);
        expect(mockStoreSet).not.toHaveBeenCalledWith(
            'PARENTAL_LOCK_ENABLED',
            expect.anything()
        );
    });

    it('stores nothing for the outside MPV/VLC fields an older renderer still sends (3R-LECTEURS-P18F-2-3)', () => {
        settingsUpdateHandler(
            {},
            {
                mpvPlayerArguments: [' --screen=1 ', '', ' --hwdec=auto-safe '],
                mpvReuseInstance: true,
                vlcPlayerArguments:
                    ' --network-caching=1000 \r\n\n --fullscreen ',
                vlcReuseInstance: false,
            }
        );

        expect(mockStoreSet).not.toHaveBeenCalled();
    });

    it('does not persist or reconcile an empty settings update', () => {
        settingsUpdateHandler({}, {});

        expect(mockStoreGet).not.toHaveBeenCalled();
        expect(mockStoreSet).not.toHaveBeenCalled();
    });

    it('stores nothing for the embedded MPV fields an older renderer still sends (C318 c)', () => {
        settingsUpdateHandler(
            {},
            {
                embeddedMpvFrameCopy: 1,
                embeddedMpvExtraOptions: 'hwdec=auto',
                embeddedMpvAutoReconnect: false,
            }
        );

        expect(mockStoreSet).not.toHaveBeenCalled();
    });

    it('forgets the retired player keys and the update channel still in the config file at start, and only them', async () => {
        const kept = new Set([
            'APP_UPDATE_CHANNEL',
            'EMBEDDED_MPV_FRAME_COPY',
            'EMBEDDED_MPV_EXTRA_OPTIONS',
            'EMBEDDED_MPV_AUTO_RECONNECT',
            'MPV_PLAYER_PATH',
            'MPV_PLAYER_ARGUMENTS',
            'VLC_REUSE_INSTANCE',
            'remoteControl',
            'remoteControlPort',
            STORE_KEYS.STARTUP_WINDOW_MODE,
        ]);
        mockStoreHas.mockImplementation((key: string) => kept.has(key));
        const settingsEvents = (await import('./settings.events')).default;

        settingsEvents.bootstrapSettingsEvents();

        expect(mockStoreDelete.mock.calls.map(([key]) => key).sort()).toEqual([
            'APP_UPDATE_CHANNEL',
            'EMBEDDED_MPV_AUTO_RECONNECT',
            'EMBEDDED_MPV_EXTRA_OPTIONS',
            'EMBEDDED_MPV_FRAME_COPY',
            'MPV_PLAYER_ARGUMENTS',
            'MPV_PLAYER_PATH',
            'VLC_REUSE_INSTANCE',
            'remoteControl',
            'remoteControlPort',
        ]);
    });

    it('rewrites nothing at start when no retired player key is left', async () => {
        mockStoreHas.mockImplementation(() => false);
        const settingsEvents = (await import('./settings.events')).default;

        settingsEvents.bootstrapSettingsEvents();

        expect(mockStoreHas).toHaveBeenCalledWith('EMBEDDED_MPV_FRAME_COPY');
        expect(mockStoreHas).toHaveBeenCalledWith('VLC_PLAYER_PATH');
        expect(mockStoreHas).toHaveBeenCalledWith('remoteControlPort');
        expect(mockStoreDelete).not.toHaveBeenCalled();
    });

    it('mirrors the startup window mode into the main-process store', () => {
        settingsUpdateHandler({}, { startupWindowMode: 'fullscreen' });

        expect(mockStoreSet.mock.calls).toEqual([
            [STORE_KEYS.STARTUP_WINDOW_MODE, 'fullscreen'],
        ]);
    });

    it('normalizes an unknown startup window mode to normal instead of storing junk', () => {
        settingsUpdateHandler({}, { startupWindowMode: 'kiosk' });

        expect(mockStoreSet.mock.calls).toEqual([
            [STORE_KEYS.STARTUP_WINDOW_MODE, 'normal'],
        ]);
    });

    it('stores nothing for the update channel an older renderer still sends (3R-CODE-MORT-MAJ-DEBRANCHEES-F1)', () => {
        settingsUpdateHandler({}, { updateChannel: 'nightly' });
        settingsUpdateHandler(
            {},
            { updateChannel: 'canary' as unknown as 'stable' }
        );

        expect(mockStoreSet).not.toHaveBeenCalled();
    });

    it('stores nothing and answers nothing for the remote-control fields an older renderer still sends (3R-TELECOMMANDE-SUPPRIMER-F5)', () => {
        const answer = settingsUpdateHandler(
            {},
            { remoteControl: true, remoteControlPort: 9988 }
        );

        expect(answer).toBeUndefined();
        expect(mockStoreGet).not.toHaveBeenCalled();
        expect(mockStoreSet).not.toHaveBeenCalled();
    });

    it('does not print a TMDB apiKey while retaining useful fields', () => {
        const apiKey = 'tmdb-settings-api-key-secret';

        settingsUpdateHandler(
            {},
            {
                language: 'de',
                tmdb: { apiKey, enabled: true },
            }
        );

        const output = JSON.stringify(consoleLogSpy.mock.calls);
        expect(output).not.toContain(apiKey);
        expect(output).toContain('language');
        expect(output).toContain('de');
        expect(output).toContain('enabled');
    });

    it('does not print credentials embedded in embedded MPV extra options', () => {
        const headerSecret = 'embedded-mpv-header-secret';

        settingsUpdateHandler(
            {},
            {
                language: 'de',
                embeddedMpvExtraOptions: `cache-secs=5\nhttp-header-fields=X-Playback-Key: ${headerSecret}`,
            }
        );

        const output = JSON.stringify(consoleLogSpy.mock.calls);
        expect(output).not.toContain(headerSecret);
        expect(output).toContain('language');
        // The player left (C318 c): its options are only kept out of the log.
        expect(mockStoreSet).not.toHaveBeenCalled();
    });

    it('does not print credentials embedded in external player arguments', () => {
        const authorizationSecret = 'player-authorization-secret';
        const cookieSecret = 'player-cookie-secret';

        settingsUpdateHandler(
            {},
            {
                language: 'de',
                mpvPlayerArguments: `--http-header-fields=Authorization: Bearer ${authorizationSecret}`,
                vlcPlayerArguments: `--http-referrer=https://example.com --http-cookie=Cookie: ${cookieSecret}`,
            }
        );

        const output = JSON.stringify(consoleLogSpy.mock.calls);
        expect(output).not.toContain(authorizationSecret);
        expect(output).not.toContain(cookieSecret);
        expect(output).toContain('language');
        expect(output).toContain('de');
        // Those players left (3R-LECTEURS-P18F-2-3): only kept out of the log.
        expect(mockStoreSet).not.toHaveBeenCalled();
    });
});
