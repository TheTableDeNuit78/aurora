import type { Settings } from '@iptvnator/shared/interfaces';

type ExternalPlayerArgumentsSetting = string | readonly unknown[];
type SettingsUpdatePayload = Omit<
    Partial<Settings>,
    | 'embeddedMpvFrameCopy'
    | 'language'
    | 'mpvPlayerArguments'
    | 'startupWindowMode'
    | 'vlcPlayerArguments'
> & {
    embeddedMpvFrameCopy?: boolean | number;
    language?: string;
    mpvPlayerArguments?: ExternalPlayerArgumentsSetting;
    startupWindowMode?: string;
    vlcPlayerArguments?: ExternalPlayerArgumentsSetting;
} & {
    // Fields an older renderer may still send (the embedded MPV ones, C318 c).
    [retired: string]: unknown;
};
type SettingsUpdateHandler = (
    event: unknown,
    settings: SettingsUpdatePayload
) => unknown;

const SETTINGS_UPDATE = 'SETTINGS_UPDATE';
const STORE_KEYS = {
    APP_UPDATE_CHANNEL: 'APP_UPDATE_CHANNEL',
    FRENCH_CONTENT_ONLY: 'FRENCH_CONTENT_ONLY',
    MPV_PLAYER_ARGUMENTS: 'MPV_PLAYER_ARGUMENTS',
    MPV_REUSE_INSTANCE: 'MPV_REUSE_INSTANCE',
    STARTUP_WINDOW_MODE: 'STARTUP_WINDOW_MODE',
    PORTAL_CONNECTIVITY_GUARD: 'PORTAL_CONNECTIVITY_GUARD',
    VLC_PLAYER_ARGUMENTS: 'VLC_PLAYER_ARGUMENTS',
    VLC_REUSE_INSTANCE: 'VLC_REUSE_INSTANCE',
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
    APP_UPDATE_CHANNEL: STORE_KEYS.APP_UPDATE_CHANNEL,
    FRENCH_CONTENT_ONLY: STORE_KEYS.FRENCH_CONTENT_ONLY,
    MPV_PLAYER_ARGUMENTS: STORE_KEYS.MPV_PLAYER_ARGUMENTS,
    MPV_REUSE_INSTANCE: STORE_KEYS.MPV_REUSE_INSTANCE,
    STARTUP_WINDOW_MODE: STORE_KEYS.STARTUP_WINDOW_MODE,
    PORTAL_CONNECTIVITY_GUARD: STORE_KEYS.PORTAL_CONNECTIVITY_GUARD,
    VLC_PLAYER_ARGUMENTS: STORE_KEYS.VLC_PLAYER_ARGUMENTS,
    VLC_REUSE_INSTANCE: STORE_KEYS.VLC_REUSE_INSTANCE,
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

    it('normalizes external-player arguments and preserves explicit false reuse settings', () => {
        settingsUpdateHandler(
            {},
            {
                mpvPlayerArguments: [' --screen=1 ', '', ' --hwdec=auto-safe '],
                mpvReuseInstance: false,
                vlcPlayerArguments:
                    ' --network-caching=1000 \r\n\n --fullscreen ',
                vlcReuseInstance: false,
            }
        );

        expect(mockStoreSet.mock.calls).toEqual([
            [STORE_KEYS.MPV_PLAYER_ARGUMENTS, '--screen=1\n--hwdec=auto-safe'],
            [
                STORE_KEYS.VLC_PLAYER_ARGUMENTS,
                '--network-caching=1000\n--fullscreen',
            ],
            [STORE_KEYS.MPV_REUSE_INSTANCE, false],
            [STORE_KEYS.VLC_REUSE_INSTANCE, false],
        ]);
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

    it('forgets the embedded MPV keys still in the config file at start, and only them', async () => {
        const kept = new Set([
            'EMBEDDED_MPV_FRAME_COPY',
            'EMBEDDED_MPV_EXTRA_OPTIONS',
            'EMBEDDED_MPV_AUTO_RECONNECT',
            STORE_KEYS.MPV_PLAYER_ARGUMENTS,
        ]);
        mockStoreHas.mockImplementation((key: string) => kept.has(key));
        const settingsEvents = (await import('./settings.events')).default;

        settingsEvents.bootstrapSettingsEvents();

        expect(mockStoreDelete.mock.calls.map(([key]) => key).sort()).toEqual([
            'EMBEDDED_MPV_AUTO_RECONNECT',
            'EMBEDDED_MPV_EXTRA_OPTIONS',
            'EMBEDDED_MPV_FRAME_COPY',
        ]);
    });

    it('rewrites nothing at start when no embedded MPV key is left', async () => {
        mockStoreHas.mockImplementation(() => false);
        const settingsEvents = (await import('./settings.events')).default;

        settingsEvents.bootstrapSettingsEvents();

        expect(mockStoreHas).toHaveBeenCalledWith('EMBEDDED_MPV_FRAME_COPY');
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

    it('mirrors the update channel into the main-process store and notifies the updater', async () => {
        const channelModule = await import('../services/app-update-channel');
        const listener = jest.fn();
        channelModule.onAppUpdateChannelChange(listener);

        settingsUpdateHandler({}, { updateChannel: 'nightly' });

        expect(mockStoreSet.mock.calls).toEqual([
            [STORE_KEYS.APP_UPDATE_CHANNEL, 'nightly'],
        ]);
        expect(listener).toHaveBeenCalledWith('nightly');
    });

    it('normalizes an unknown update channel to stable and stays quiet when nothing changed', async () => {
        const channelModule = await import('../services/app-update-channel');
        const listener = jest.fn();
        channelModule.onAppUpdateChannelChange(listener);

        settingsUpdateHandler(
            {},
            {
                updateChannel: 'canary' as unknown as 'stable',
            }
        );

        expect(mockStoreSet.mock.calls).toEqual([
            [STORE_KEYS.APP_UPDATE_CHANNEL, 'stable'],
        ]);
        expect(listener).not.toHaveBeenCalled();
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
    });
});
