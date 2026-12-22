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
    // the outside MPV/VLC ones, 3R-LECTEURS-P18F-2-3).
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
} as const;

const handlers = new Map<string, SettingsUpdateHandler>();
const mockStoreGet = jest.fn();
const mockStoreSet = jest.fn();
const mockStoreHas = jest.fn<boolean, [key: string]>(() => false);
const mockStoreDelete = jest.fn<void, [key: string]>();
const mockUpdateSettings = jest.fn();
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

jest.mock('../services/store.service', () => ({
    FRENCH_CONTENT_ONLY: STORE_KEYS.FRENCH_CONTENT_ONLY,
    STARTUP_WINDOW_MODE: STORE_KEYS.STARTUP_WINDOW_MODE,
    PORTAL_CONNECTIVITY_GUARD: STORE_KEYS.PORTAL_CONNECTIVITY_GUARD,
    store: {
        get: mockStoreGet,
        set: mockStoreSet,
        has: mockStoreHas,
        delete: mockStoreDelete,
    },
}));

jest.mock('../server/http-server', () => ({
    httpServer: {
        updateSettings: mockUpdateSettings,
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
        mockUpdateSettings.mockReset();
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

    it('restores the persisted preference before the renderer starts', async () => {
        mockStoreGet.mockReturnValue(false);
        const settingsEvents = (await import('./settings.events')).default;
        settingsEvents.bootstrapSettingsEvents();
        const guard = await import('../util/host-connectivity-guard');
        expect(
            guard.beginGuardedHostRequest('https://portal.example')
        ).toBeNull();
        settingsUpdateHandler({}, { portalConnectivityGuard: true });
        expect(
            guard.beginGuardedHostRequest('https://portal.example')
        ).not.toBeNull();
        expect(mockStoreSet).toHaveBeenCalledWith(
            STORE_KEYS.PORTAL_CONNECTIVITY_GUARD,
            true
        );
    });

    it('applies an opt-out immediately and preserves it through unrelated saves', async () => {
        const guard = await import('../util/host-connectivity-guard');
        settingsUpdateHandler({}, { portalConnectivityGuard: false });
        settingsUpdateHandler({}, { showCaptions: true });
        expect(
            guard.beginGuardedHostRequest('https://portal.example')
        ).toBeNull();
        expect(mockStoreSet).toHaveBeenCalledWith(
            STORE_KEYS.PORTAL_CONNECTIVITY_GUARD,
            false
        );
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
        expect(mockUpdateSettings).not.toHaveBeenCalled();
    });

    it('does not persist or reconcile an empty settings update', () => {
        settingsUpdateHandler({}, {});

        expect(mockStoreGet).not.toHaveBeenCalled();
        expect(mockStoreSet).not.toHaveBeenCalled();
        expect(mockUpdateSettings).not.toHaveBeenCalled();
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
        expect(mockUpdateSettings).not.toHaveBeenCalled();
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
        ]);
    });

    it('rewrites nothing at start when no retired player key is left', async () => {
        mockStoreHas.mockImplementation(() => false);
        const settingsEvents = (await import('./settings.events')).default;

        settingsEvents.bootstrapSettingsEvents();

        expect(mockStoreHas).toHaveBeenCalledWith('EMBEDDED_MPV_FRAME_COPY');
        expect(mockStoreHas).toHaveBeenCalledWith('VLC_PLAYER_PATH');
        expect(mockStoreDelete).not.toHaveBeenCalled();
    });

    it('mirrors the startup window mode into the main-process store', () => {
        settingsUpdateHandler({}, { startupWindowMode: 'fullscreen' });

        expect(mockStoreSet.mock.calls).toEqual([
            [STORE_KEYS.STARTUP_WINDOW_MODE, 'fullscreen'],
        ]);
        expect(mockUpdateSettings).not.toHaveBeenCalled();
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
        expect(mockUpdateSettings).not.toHaveBeenCalled();
    });

    it('reconciles an enabled remote-control update with the stored port', () => {
        mockStoreGet.mockImplementation(
            (key: string, fallbackValue: unknown): unknown =>
                key === 'remoteControlPort' ? 9988 : fallbackValue
        );

        settingsUpdateHandler({}, { remoteControl: true });

        expect(mockStoreGet.mock.calls).toEqual([['remoteControlPort', 8765]]);
        expect(mockStoreSet.mock.calls).toEqual([['remoteControl', true]]);
        expect(mockUpdateSettings).toHaveBeenCalledTimes(1);
        expect(mockUpdateSettings).toHaveBeenCalledWith(true, 9988);
    });

    it('returns remote-control startup failures to the settings caller', async () => {
        const failure = Object.assign(
            new Error('Port 9988 is already in use'),
            {
                code: 'EADDRINUSE',
            }
        );
        const update = Promise.reject(failure);
        void update.catch(() => undefined);
        mockUpdateSettings.mockReturnValue(update);

        await expect(
            Promise.resolve(settingsUpdateHandler({}, { remoteControl: true }))
        ).rejects.toBe(failure);
    });

    it('reconciles a remote-control port update with the stored enabled state', () => {
        mockStoreGet.mockImplementation(
            (key: string, fallbackValue: unknown): unknown =>
                key === 'remoteControl' ? true : fallbackValue
        );

        settingsUpdateHandler({}, { remoteControlPort: 9123 });

        expect(mockStoreGet.mock.calls).toEqual([['remoteControl', false]]);
        expect(mockStoreSet.mock.calls).toEqual([['remoteControlPort', 9123]]);
        expect(mockUpdateSettings).toHaveBeenCalledTimes(1);
        expect(mockUpdateSettings).toHaveBeenCalledWith(true, 9123);
    });

    it('preserves explicit false and zero remote-control values', () => {
        settingsUpdateHandler(
            {},
            { remoteControl: false, remoteControlPort: 0 }
        );

        expect(mockStoreGet).not.toHaveBeenCalled();
        expect(mockStoreSet.mock.calls).toEqual([
            ['remoteControl', false],
            ['remoteControlPort', 0],
        ]);
        expect(mockUpdateSettings).toHaveBeenCalledTimes(1);
        expect(mockUpdateSettings).toHaveBeenCalledWith(false, 0);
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
