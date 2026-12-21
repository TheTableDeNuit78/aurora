import { signal, type Signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    EpgImportProgress,
    EpgRuntimeBridgeService,
} from './epg-runtime-bridge.service';
import {
    EpgPreferencesService,
    EpgSourceSettingsService,
    SettingsStore,
} from '@iptvnator/services';
import { ELECTRON_BRIDGE_SECURITY_ERROR_CODES } from '@iptvnator/shared/interfaces';
import { EpgProgressService } from './epg-progress.service';

/** Spec-only double: capability flags are read-only getters on the real class. */
type WritablePartial<T> = { -readonly [K in keyof T]?: T[K] };

describe('EpgProgressService', () => {
    let epgBridge: WritablePartial<EpgRuntimeBridgeService>;
    let sources: { waitForReconciliation: jest.Mock };
    let preferences: { enabled: Signal<boolean> };
    let settingsStore: {
        getSettings: jest.Mock;
        getTrustOptions: jest.Mock;
        updateSettings: jest.Mock;
    };

    beforeEach(() => {
        preferences = { enabled: signal(true) };
        sources = {
            waitForReconciliation: jest.fn().mockResolvedValue(undefined),
        };
        epgBridge = {
            forceFetchEpg: jest.fn().mockResolvedValue({ success: true }),
            onProgress: jest.fn(),
            supportsDataManagement: false,
            supportsProgress: true,
        };
        settingsStore = {
            getSettings: jest.fn(() => ({
                trustedPrivateNetworkEpgUrls: ['http://192.168.1.20/guide.xml'],
                trustedInsecureTlsHosts: ['playlist.local'],
            })),
            getTrustOptions: jest.fn(() => ({
                trustedPrivateNetworkEpgUrls: ['http://192.168.1.20/guide.xml'],
                trustedInsecureTlsHosts: ['playlist.local'],
            })),
            updateSettings: jest.fn().mockResolvedValue(undefined),
        };
    });

    afterEach(() => {
        jest.useRealTimers();
        TestBed.resetTestingModule();
        jest.restoreAllMocks();
    });

    function configureService(): EpgProgressService {
        TestBed.configureTestingModule({
            providers: [
                EpgProgressService,
                { provide: EpgSourceSettingsService, useValue: sources },
                { provide: EpgPreferencesService, useValue: preferences },
                {
                    provide: EpgRuntimeBridgeService,
                    useValue: epgBridge,
                },
                {
                    provide: SettingsStore,
                    useValue: settingsStore,
                },
            ],
        });

        return TestBed.inject(EpgProgressService);
    }

    const url = 'https://example.com/epg.xml';
    const emit = (progress: EpgImportProgress) =>
        (epgBridge.onProgress as jest.Mock).mock.calls[0][0](progress);
    const errorRow = (source = url) =>
        emit({
            url: source,
            status: 'error',
            generation: 0,
            errorCode:
                ELECTRON_BRIDGE_SECURITY_ERROR_CODES.InvalidTlsCertificate,
        });

    it('removes retained actionable errors when their source is cancelled', async () => {
        epgBridge.supportsDataManagement = true;
        const service = configureService();
        errorRow();
        expect(service.failures()).toHaveLength(1);
        emit({ url, status: 'cancelled', generation: 0 });
        expect(service.failures()).toEqual([]);
        await service.retry(url);
        expect(epgBridge.forceFetchEpg).not.toHaveBeenCalled();
    });

    it.each([true, false])(
        'waits for source reconciliation before retrying (removed=%s)',
        async (removed) => {
            epgBridge.supportsDataManagement = true;
            let finish!: () => void;
            sources.waitForReconciliation.mockReturnValue(
                new Promise<void>((resolve) => {
                    finish = resolve;
                })
            );
            const service = configureService();
            errorRow();
            const retry = service.retry(url);
            expect(epgBridge.forceFetchEpg).not.toHaveBeenCalled();
            if (removed) emit({ url, status: 'cancelled', generation: 0 });
            finish();
            await retry;
            expect(epgBridge.forceFetchEpg).toHaveBeenCalledTimes(
                removed ? 0 : 1
            );
        }
    );

    it.each(['private', 'tls'])(
        'does not retry a removed/replaced row after a pending %s trust write',
        async (kind) => {
            epgBridge.supportsDataManagement = true;
            let finish!: () => void;
            settingsStore.updateSettings.mockReturnValue(
                new Promise<void>((resolve) => {
                    finish = resolve;
                })
            );
            const service = configureService();
            errorRow();
            const retry =
                kind === 'private'
                    ? service.trustPrivateNetworkSourceAndRetry(url)
                    : service.trustInsecureTlsHostAndRetry(url);
            emit({ url, status: 'cancelled', generation: 0 });
            emit({ url, status: 'loading', generation: 2 });
            finish();
            await retry;
            expect(epgBridge.forceFetchEpg).not.toHaveBeenCalled();
            expect(service.imports().map((item) => item.status)).toEqual([
                'loading',
            ]);
        }
    );

    it('does not let an old dismissal timer remove a replacement import', () => {
        jest.useFakeTimers();
        const service = configureService();
        emit({ url, status: 'complete', generation: 0 });
        emit({ url, status: 'cancelled', generation: 0 });
        emit({ url, status: 'loading', generation: 2 });
        jest.advanceTimersByTime(5000);
        expect(service.imports().map((item) => item.status)).toEqual([
            'loading',
        ]);
        jest.useRealTimers();
    });

    // IPTVnator's panel dropped an ordinary failure after five seconds. The
    // panel is gone (Hugo, 19 Dec 2026 at 01:13): the failure waits in
    // Réglages ▸ EPG, however late the page is opened.
    it('keeps an ordinary failure until the source is settled', () => {
        jest.useFakeTimers();
        const service = configureService();
        emit({ url, status: 'error', error: 'HTTP error! status: 404' });
        jest.advanceTimersByTime(60 * 60 * 1000);
        expect(service.failures().map((item) => item.url)).toEqual([url]);

        emit({ url, status: 'loading', generation: 1 });
        expect(service.failures()).toEqual([]);
        emit({ url, status: 'complete', generation: 1 });
        jest.advanceTimersByTime(5000);
        expect(service.imports()).toEqual([]);
    });

    it('lists the failures alone, and closes only the one asked', () => {
        const service = configureService();
        const other = 'https://example.com/other.xml';
        emit({ url: 'https://example.com/loading.xml', status: 'loading' });
        errorRow();
        errorRow(other);
        expect(service.failures().map((item) => item.url)).toEqual([
            url,
            other,
        ]);

        service.dismiss(url);
        expect(service.failures().map((item) => item.url)).toEqual([other]);
    });

    it('says nothing of a failure while the guide is turned off', () => {
        const enabled = signal(true);
        preferences = { enabled };
        const service = configureService();
        errorRow();
        expect(service.failures()).toHaveLength(1);
        enabled.set(false);
        expect(service.failures()).toEqual([]);
    });

    it('does not subscribe to progress events when EPG progress support is disabled', () => {
        epgBridge.supportsProgress = false;
        configureService();

        expect(epgBridge.onProgress).not.toHaveBeenCalled();
    });

    it('removes a retired queued import immediately on cancellation', () => {
        epgBridge.supportsProgress = true;
        const service = configureService();
        const listener = (epgBridge.onProgress as jest.Mock).mock.calls[0][0];
        const url = 'https://removed.example/guide.xml';
        listener({ url, status: 'queued' });
        expect(service.imports()).toHaveLength(1);
        listener({ url, status: 'cancelled' });
        expect(service.imports()).toEqual([]);
    });

    it('keeps a replacement import when an older queued batch finally cancels', () => {
        epgBridge.supportsProgress = true;
        const service = configureService();
        const listener = (epgBridge.onProgress as jest.Mock).mock.calls[0][0];
        const url = 'https://readded.example/guide.xml';
        listener({ url, status: 'queued', generation: 0 });
        listener({ url, status: 'loading', generation: 2 });
        listener({ url, status: 'cancelled', generation: 0 });
        expect(service.imports().map((item) => item.status)).toEqual([
            'loading',
        ]);
    });

    it('does not force retry when EPG data management is disabled', async () => {
        const service = configureService();

        errorRow();
        await service.retry('https://example.com/epg.xml');

        expect(epgBridge.forceFetchEpg).not.toHaveBeenCalled();
    });

    it('forces retry through the EPG runtime bridge when data management is enabled', async () => {
        epgBridge.supportsDataManagement = true;
        const service = configureService();

        errorRow();
        await service.retry('https://example.com/epg.xml');

        expect(epgBridge.forceFetchEpg).toHaveBeenCalledWith(
            'https://example.com/epg.xml',
            {
                trustedPrivateNetworkEpgUrls: ['http://192.168.1.20/guide.xml'],
                trustedInsecureTlsHosts: ['playlist.local'],
            }
        );
    });

    it('trusts a private-network source and retries it', async () => {
        epgBridge.supportsDataManagement = true;
        const service = configureService();

        errorRow('http://192.168.1.30/guide.xml');
        await service.trustPrivateNetworkSourceAndRetry(
            'http://192.168.1.30/guide.xml'
        );

        expect(settingsStore.updateSettings).toHaveBeenCalledWith({
            trustedPrivateNetworkEpgUrls: [
                'http://192.168.1.20/guide.xml',
                'http://192.168.1.30/guide.xml',
            ],
        });
        expect(epgBridge.forceFetchEpg).toHaveBeenCalledWith(
            'http://192.168.1.30/guide.xml',
            expect.any(Object)
        );
    });

    it('updates imports from EPG runtime bridge progress events', () => {
        let listener: ((progress: EpgImportProgress) => void) | undefined;
        epgBridge.onProgress = jest.fn((callback) => {
            listener = callback;
        });
        epgBridge.supportsProgress = true;
        const service = configureService();

        listener?.({
            url: 'https://example.com/epg.xml',
            status: 'loading',
        });

        expect(epgBridge.onProgress).toHaveBeenCalledTimes(1);
        expect(service.imports()).toEqual([
            {
                url: 'https://example.com/epg.xml',
                status: 'loading',
            },
        ]);
    });
});
