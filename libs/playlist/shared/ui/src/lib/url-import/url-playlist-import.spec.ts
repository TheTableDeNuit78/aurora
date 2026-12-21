import { TestBed } from '@angular/core/testing';
import { Store } from '@ngrx/store';
import { DataService } from '@iptvnator/services';
import { Playlist } from '@iptvnator/shared/interfaces';
import { RENDERER_PERFORMANCE_PHASE_HOOK_KEY } from '@iptvnator/shared/logging';
import { createUrlPlaylistImport } from './url-playlist-import';

/** The plain sentence's helper failing to load (a chunk lost). */
let mockPlainSentenceFails = false;
/** Run while the plain sentence is read, once its helper has loaded. */
let mockWhilePlainSentenceLoads: (() => void) | null = null;
jest.mock('@iptvnator/shared/interfaces/host-unreachable', () => {
    const actual = jest.requireActual(
        '@iptvnator/shared/interfaces/host-unreachable'
    );
    return {
        ...actual,
        playlistFailureKey: (failure: unknown) => {
            if (mockPlainSentenceFails) throw new Error('chunk failed to load');
            mockWhilePlainSentenceLoads?.();
            return actual.playlistFailureKey(failure);
        },
    };
});

describe('dialog-owned URL playlist import', () => {
    const hookSymbol = Symbol.for(RENDERER_PERFORMANCE_PHASE_HOOK_KEY);
    const draft = { playlistUrl: 'https://fixture.example/list.m3u' };
    let fetchPlaylistDefinition: jest.Mock;
    let playlistImportRecovery: jest.Mock;
    let dispatch: jest.Mock;
    let state: ReturnType<typeof createUrlPlaylistImport>;
    let resolve: (playlist: Playlist) => void;
    let completed: jest.Mock;
    const playlist = { _id: 'fixture', title: 'Fetched playlist' } as Playlist;

    beforeEach(() => {
        mockPlainSentenceFails = false;
        mockWhilePlainSentenceLoads = null;
        fetchPlaylistDefinition = jest.fn(
            () =>
                new Promise<Playlist>((r) => {
                    resolve = r;
                })
        );
        dispatch = jest.fn();
        playlistImportRecovery = jest.fn();
        completed = jest.fn();
        TestBed.configureTestingModule({
            providers: [
                { provide: Store, useValue: { dispatch } },
                {
                    provide: DataService,
                    useValue: {
                        fetchPlaylistDefinition,
                        playlistImportRecovery,
                    },
                },
            ],
        });
        state = TestBed.runInInjectionContext(createUrlPlaylistImport);
    });

    afterEach(() => Reflect.deleteProperty(globalThis, hookSymbol));

    it('applies EPG opt-out after the single authorized acquisition', async () => {
        const pending = state.submit(
            { ...draft, autoImportEpg: false },
            completed
        );
        expect(fetchPlaylistDefinition).toHaveBeenCalledTimes(1);
        resolve({
            ...playlist,
            detectedEpgUrls: ['https://epg.test/guide.xml'],
            epgUrls: ['https://epg.test/guide.xml'],
        });
        await pending;
        expect(dispatch).toHaveBeenCalledWith(
            expect.objectContaining({
                playlist: expect.objectContaining({
                    autoImportEpg: false,
                    epgUrls: [],
                    detectedEpgUrls: ['https://epg.test/guide.xml'],
                }),
            })
        );
    });

    it('keeps dispatch inside the existing benchmark phase boundary', async () => {
        const boundaries: string[] = [];
        Reflect.set(
            globalThis,
            hookSymbol,
            (event: { phase: string; boundary: string }) => {
                if (event.phase === 'store.m3u-import-dispatch')
                    boundaries.push(event.boundary);
            }
        );
        dispatch.mockImplementation(() => boundaries.push('dispatch'));
        const pending = state.submit(draft, completed);
        expect(boundaries).toEqual([]);
        resolve(playlist);
        await pending;
        expect(boundaries).toEqual(['start', 'dispatch', 'end']);
    });

    it('keeps acquisition pending and joins rapid duplicate submits', async () => {
        const pending = state.submit(draft, completed);
        await state.submit(draft, completed);
        expect(state.pending()).toBe(true);
        expect(dispatch).not.toHaveBeenCalled();
        expect(fetchPlaylistDefinition).toHaveBeenCalledTimes(1);
        resolve(playlist);
        await pending;
        expect(dispatch).toHaveBeenCalledTimes(1);
        expect(completed).toHaveBeenCalledTimes(1);
        expect(state.pending()).toBe(false);
    });

    it.each(['cancel', 'destroy'])(
        'discards a late successful response after %s',
        async (action) => {
            const phaseHook = jest.fn();
            Reflect.set(globalThis, hookSymbol, phaseHook);
            const pending = state.submit(draft, completed);
            if (action === 'cancel') state.cancel();
            else TestBed.resetTestingModule();
            resolve(playlist);
            await pending;
            expect(dispatch).not.toHaveBeenCalled();
            expect(completed).not.toHaveBeenCalled();
            expect(phaseHook).not.toHaveBeenCalled();
        }
    );

    it('shows a bounded error and allows retry with the unchanged draft', async () => {
        fetchPlaylistDefinition.mockRejectedValueOnce({
            status: 404,
            message: 'private URL',
        });
        await state.submit(draft, completed);
        expect(state.errorKey()).toBe('HOME.URL_UPLOAD.ERROR_404');
        expect(state.pending()).toBe(false);
        expect(completed).not.toHaveBeenCalled();
        const retry = state.submit(draft, completed);
        resolve(playlist);
        await retry;
        expect(fetchPlaylistDefinition).toHaveBeenLastCalledWith(
            draft.playlistUrl,
            undefined
        );
        expect(state.errorKey()).toBeNull();
        expect(dispatch).toHaveBeenCalledTimes(1);
    });

    it('presents TLS recovery inline and retries the owned draft after confirmation', async () => {
        const run = jest.fn();
        const retry = jest.fn();
        playlistImportRecovery.mockReturnValue({
            messageKey: 'HOME.URL_UPLOAD.ERROR_INVALID_TLS',
            actionKey: 'HOME.URL_UPLOAD.TRUST_TLS_HOST',
            run,
        });
        fetchPlaylistDefinition.mockRejectedValueOnce(new Error('TLS'));
        await state.submit(draft, completed, retry);
        expect(state.errorKey()).toBe('HOME.URL_UPLOAD.ERROR_INVALID_TLS');
        expect(state.recovery()?.actionKey).toBe(
            'HOME.URL_UPLOAD.TRUST_TLS_HOST'
        );
        expect(run).not.toHaveBeenCalled();
        state.recovery()!.run();
        expect(run).toHaveBeenCalledTimes(1);
        playlistImportRecovery.mock.calls[0][1]();
        expect(retry).toHaveBeenCalledTimes(1);
    });

    it.each(['cancel', 'edit', 'destroy'])(
        'retires the TLS action and delayed retry after %s',
        async (action) => {
            const run = jest.fn();
            const retry = jest.fn();
            playlistImportRecovery.mockReturnValue({
                messageKey: 'HOME.URL_UPLOAD.ERROR_INVALID_TLS',
                actionKey: 'HOME.URL_UPLOAD.TRUST_TLS_HOST',
                run,
            });
            fetchPlaylistDefinition.mockRejectedValueOnce(new Error('TLS'));
            await state.submit(draft, completed, retry);
            const stale = state.recovery()!;
            if (action === 'cancel') state.cancel();
            else if (action === 'edit') state.clearError();
            else TestBed.resetTestingModule();
            expect(state.recovery()).toBeNull();
            stale.run();
            playlistImportRecovery.mock.calls[0][1]();
            expect(run).not.toHaveBeenCalled();
            expect(retry).not.toHaveBeenCalled();
        }
    );

    /**
     * 3R-TEL-BANDEAU-LISTE-CODE-F4 (C481 C, Hugo, 10 Dec 2026 at 14:14): a
     * list whose name is not found, or whose provider is silent, in plain
     * words on the PC and the phone — IPTVnator's raw code after the
     * sentence (#2041) is no longer shown, nor anything of the provider's.
     */
    const hostNotFound = 'HOME.URL_UPLOAD.ERROR_HOST_NOT_FOUND';
    const silent = 'PORTALS.REQUEST_ERRORS.PROVIDER_UNREACHABLE';

    it.each([
        ['ETIMEDOUT', silent],
        ['ENETUNREACH', silent],
        ['ECONNREFUSED', silent],
        ['EAI_AGAIN', hostNotFound],
        ['ENOTFOUND', hostNotFound],
    ])(
        'says the phone proxy network code %s in plain words, without the code or raw details',
        async (code, key) => {
            fetchPlaylistDefinition.mockRejectedValueOnce({
                status: 500,
                error: { code, message: 'https://user:secret@private.example' },
            });
            await state.submit(draft, completed);
            expect(state.errorKey()).toBe(key);
            expect(Object.keys(state)).not.toContain('errorCode');
            state.clearError();
            expect(state.errorKey()).toBeNull();
        }
    );

    it.each([
        [
            'its name not found',
            'UnsafeUrlError: URL host could not be resolved',
            hostNotFound,
        ],
        [
            'its name not resolved by axios',
            'Error: getaddrinfo ENOTFOUND liste-introuvable.invalid',
            hostNotFound,
        ],
        [
            'its provider refusing',
            'Error: connect ECONNREFUSED 127.0.0.1:1',
            silent,
        ],
        ['its provider too slow', 'Error: timeout of 30000ms exceeded', silent],
    ])(
        'says the PC list with %s in plain words',
        async (_label, error, key) => {
            fetchPlaylistDefinition.mockRejectedValueOnce(
                new Error(
                    `Error invoking remote method 'fetch-playlist-by-url': ${error}`
                )
            );
            await state.submit(draft, completed);
            expect(state.errorKey()).toBe(key);
            expect(state.pending()).toBe(false);
        }
    );

    it.each([
        ['a long code', 'E'.repeat(49)],
        ['a list too large', 'PROVIDER_RESPONSE_TOO_LARGE'],
        ['markup', '<script>'],
        ['a number', 504],
        ['nothing', null],
    ])('keeps the fetch sentence alone for %s', async (_label, code) => {
        fetchPlaylistDefinition.mockRejectedValueOnce({
            status: 500,
            error: { code },
        });
        await state.submit(draft, completed);
        expect(state.errorKey()).toBe('HOME.URL_UPLOAD.ERROR_FETCH_FAILED');
    });

    it('keeps the status sentence when the provider answered', async () => {
        fetchPlaylistDefinition.mockRejectedValueOnce({
            status: 413,
            error: { code: 'PROVIDER_RESPONSE_TOO_LARGE' },
        });
        await state.submit(draft, completed);
        expect(state.errorKey()).toBe('HOME.URL_UPLOAD.ERROR_413');
    });

    it('lets the TLS recovery speak over the plain sentence', async () => {
        playlistImportRecovery.mockReturnValue({
            messageKey: 'HOME.URL_UPLOAD.ERROR_INVALID_TLS',
            actionKey: 'HOME.URL_UPLOAD.TRUST_TLS_HOST',
            run: jest.fn(),
        });
        fetchPlaylistDefinition.mockRejectedValueOnce(
            new Error('Error: read ECONNRESET')
        );
        await state.submit(draft, completed);
        expect(state.errorKey()).toBe('HOME.URL_UPLOAD.ERROR_INVALID_TLS');
    });

    it.each(['cancel', 'destroy'])(
        'drops a failure whose sentence was still loading after %s',
        async (action) => {
            fetchPlaylistDefinition.mockRejectedValueOnce({
                status: 500,
                error: { code: 'ETIMEDOUT' },
            });
            mockWhilePlainSentenceLoads = () =>
                action === 'cancel'
                    ? state.cancel()
                    : TestBed.resetTestingModule();
            await state.submit(draft, completed);
            expect(state.errorKey()).toBeNull();
            expect(state.pending()).toBe(false);
            expect(playlistImportRecovery).not.toHaveBeenCalled();
        }
    );

    it('clears a previous failure before a new attempt and after success', async () => {
        fetchPlaylistDefinition.mockRejectedValueOnce({
            status: 500,
            error: { code: 'ETIMEDOUT' },
        });
        await state.submit(draft, completed);
        expect(state.errorKey()).toBe(silent);
        const pending = state.submit(draft, completed);
        expect(state.errorKey()).toBeNull();
        resolve(playlist);
        await pending;
        expect(state.errorKey()).toBeNull();
    });

    it('keeps the import sentence when the plain sentence did not load', async () => {
        mockPlainSentenceFails = true;
        fetchPlaylistDefinition.mockRejectedValueOnce({
            status: 500,
            error: { code: 'ETIMEDOUT' },
        });
        await state.submit(draft, completed);
        expect(state.errorKey()).toBe('HOME.URL_UPLOAD.ERROR_FETCH_FAILED');
        expect(state.pending()).toBe(false);
    });
});
