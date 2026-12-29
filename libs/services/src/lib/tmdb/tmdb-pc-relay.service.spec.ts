import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TmdbApiClient, tmdbRelay } from '@iptvnator/shared/tmdb';
import { SettingsStore } from '../settings-store.service';
import { verifySourceInstance } from '../source-sync/source-authorization';
import { saveBrowserSourceConnection } from '../source-sync/source-browser-settings';
import { prepareSourceConnection } from '../source-sync/source-connection';
import { TmdbPcRelayService } from './tmdb-pc-relay.service';
import { TmdbRuntimeService } from './tmdb-runtime.service';

const connection = { apiUrl: 'http://192.168.1.10:4334/api', instanceId: 'pc' };
const instance = {
    service: 'iptvnator',
    apiVersion: 1,
    storage: 'server',
    instanceId: connection.instanceId,
    capabilities: ['sources-v1'],
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('the phone follows its PC TMDB (3R-TEL-ACTEUR-TMDB-F5)', () => {
    const originalFetch = globalThis.fetch;
    const originalElectron = window.electron;
    const tmdb = signal({ enabled: false, apiKey: '' });
    let lent: boolean;
    let calls: { url: string; headers: Record<string, string> }[];

    const statusCalls = () =>
        calls.filter(({ url }) => url.endsWith('/tmdb/status')).length;

    beforeEach(async () => {
        Reflect.deleteProperty(window, 'electron');
        localStorage.clear();
        sessionStorage.clear();
        tmdb.set({ enabled: false, apiKey: '' });
        lent = true;
        calls = [];
        globalThis.fetch = jest.fn(
            async (input: RequestInfo | URL, init?: RequestInit) => {
                const url = String(input);
                calls.push({
                    url,
                    headers: (init?.headers ?? {}) as Record<string, string>,
                });
                const status = url.endsWith('/tmdb/status') || lent ? 200 : 503;
                const body = url.endsWith('/tmdb/status')
                    ? { available: lent }
                    : { id: 31, name: 'Tom Hanks' };
                return {
                    ok: status === 200,
                    status,
                    statusText: '',
                    json: async () => body,
                } as unknown as Response;
            }
        ) as typeof fetch;
        saveBrowserSourceConnection(connection, '123456');
        await prepareSourceConnection();
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: SettingsStore,
                    useValue: { tmdb, language: () => 'fr' },
                },
            ],
        });
    });

    afterEach(() => {
        TestBed.resetTestingModule();
        globalThis.fetch = originalFetch;
        window.electron = originalElectron;
    });

    it('asks the PC once the server is verified, then TMDB goes through the PC without a key', async () => {
        const relay = TestBed.inject(TmdbPcRelayService);
        const runtime = TestBed.inject(TmdbRuntimeService);
        relay.start();
        await settle();
        // Not verified yet: the code does not leave the phone.
        expect(calls).toEqual([]);
        expect(runtime.isEnabled()).toBe(false);

        verifySourceInstance(instance);
        await settle();
        expect(calls).toEqual([
            {
                url: `${connection.apiUrl}/tmdb/status`,
                headers: { Authorization: 'Bearer 123456' },
            },
        ]);
        expect(relay.available()).toBe(true);
        expect(runtime.isEnabled()).toBe(true);

        await new TmdbApiClient().getPersonDetails(
            31,
            runtime.language(),
            runtime.apiKey()
        );
        const url = calls[1].url;
        expect(url.startsWith(connection.apiUrl)).toBe(true);
        expect(url).not.toContain('api_key');
        expect(url).toBe(
            `${connection.apiUrl}/tmdb/3/person/31?language=fr-FR&append_to_response=combined_credits%2Ctranslations`
        );
        expect(calls[1].headers).toEqual({
            accept: 'application/json',
            Authorization: 'Bearer 123456',
        });
    });

    it('goes quiet when the PC takes its key back (503, then status false)', async () => {
        const relay = TestBed.inject(TmdbPcRelayService);
        const runtime = TestBed.inject(TmdbRuntimeService);
        verifySourceInstance(instance);
        relay.start();
        await settle();
        expect(runtime.isEnabled()).toBe(true);

        lent = false;
        const error = await new TmdbApiClient()
            .getPersonDetails(31, 'fr-FR', runtime.apiKey())
            .catch((caught: unknown) => caught);
        expect((error as { status?: number }).status).toBe(503);
        await settle();
        expect(statusCalls()).toBe(2);
        expect(relay.available()).toBe(false);
        expect(runtime.isEnabled()).toBe(false);
        expect(tmdbRelay()).toBeNull();
    });

    it('keeps TMDB in direct with a key of its own, as before', async () => {
        tmdb.set({ enabled: true, apiKey: 'own-key' });
        const relay = TestBed.inject(TmdbPcRelayService);
        const runtime = TestBed.inject(TmdbRuntimeService);
        verifySourceInstance(instance);
        relay.start();
        await settle();
        expect(runtime.isEnabled()).toBe(true);
        await new TmdbApiClient().getPersonDetails(
            31,
            'fr-FR',
            runtime.apiKey()
        );
        expect(calls[calls.length - 1].url).toBe(
            'https://api.themoviedb.org/3/person/31?language=fr-FR&append_to_response=combined_credits%2Ctranslations&api_key=own-key'
        );
        // Its own switch still rules it: off is off.
        tmdb.set({ enabled: false, apiKey: 'own-key' });
        expect(runtime.isEnabled()).toBe(false);
    });

    it('never asks anything on the PC itself', async () => {
        window.electron = {} as typeof window.electron;
        const relay = TestBed.inject(TmdbPcRelayService);
        const runtime = TestBed.inject(TmdbRuntimeService);
        relay.start();
        verifySourceInstance(instance);
        await settle();
        expect(calls).toEqual([]);
        expect(relay.available()).toBe(false);
        expect(runtime.isEnabled()).toBe(false);
        expect(tmdbRelay()).toBeNull();
    });

    it('asks again when back in front, at most every 30 s, and stops with the app', async () => {
        const visibility = jest
            .spyOn(document, 'visibilityState', 'get')
            .mockReturnValue('visible');
        const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
        const relay = TestBed.inject(TmdbPcRelayService);
        verifySourceInstance(instance);
        relay.start();
        await settle();
        expect(statusCalls()).toBe(1);
        document.dispatchEvent(new Event('visibilitychange'));
        await settle();
        expect(statusCalls()).toBe(1);
        now.mockReturnValue(1_000_000 + 30_001);
        lent = false;
        document.dispatchEvent(new Event('visibilitychange'));
        await settle();
        expect(statusCalls()).toBe(2);
        expect(relay.available()).toBe(false);

        TestBed.resetTestingModule();
        now.mockReturnValue(2_000_000);
        document.dispatchEvent(new Event('visibilitychange'));
        verifySourceInstance(instance);
        await settle();
        expect(statusCalls()).toBe(2);
        expect(tmdbRelay()).toBeNull();
        visibility.mockRestore();
        now.mockRestore();
    });
});
