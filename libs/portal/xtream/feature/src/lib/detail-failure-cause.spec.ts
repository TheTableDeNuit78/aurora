import { buildHostConnectivityFastFailMessage } from '@iptvnator/shared/interfaces';
import { HOST_UNREACHABLE_MESSAGE } from '@iptvnator/shared/interfaces/host-unreachable';
import { PROVIDER_HTTP_ERROR_MESSAGE } from '@iptvnator/shared/interfaces/provider-http-error';
import { DETAIL_FAILURE_KEY, detailFailureCause } from './detail-failure-cause';

/**
 * 3R-FICHE-HORS-LIGNE-F5 (C487 C, Hugo, 10 Dec 2026 at 16:48 and 20:54): what
 * a sheet whose detail did not come says — and whether it comes back alone.
 */
describe('why a sheet’s detail did not come', () => {
    const failure = (
        message: string | null,
        status: number | null = null,
        code: string | null = null
    ) => ({ message, status, code });

    it('says « no connection » first, whatever else failed', () => {
        expect(detailFailureCause(failure('x', 0), false)).toBe('offline');
        expect(
            detailFailureCause(failure(HOST_UNREACHABLE_MESSAGE), false)
        ).toBe('offline');
    });

    it('says the PC is silent on a request with no answer at all (status 0)', () => {
        expect(detailFailureCause(failure('Http failure', 0), true)).toBe('pc');
    });

    // 3R-TEL-BANDEAU-SOURCE-OFFLINE-CLE-F4: the PC answered its check, but not
    // as Aurora (`source-proxy.ts`) — the silent PC, as the toast says it.
    it('says the PC is silent when its check failed', () => {
        expect(
            detailFailureCause(failure('SOURCE_SYNC.OFFLINE', 500), true)
        ).toBe('pc');
        expect(detailFailureCause(failure('SOURCE_SYNC.OFFLINE'), true)).toBe(
            'pc'
        );
        expect(detailFailureCause(failure('SOURCE_SYNC.OFFLINE'), false)).toBe(
            'offline'
        );
        expect(
            detailFailureCause(failure('SOURCE_SYNC.INSTANCE_CHANGED'), true)
        ).not.toBe('pc');
    });

    // APK-MOBILE.md, 4.37.
    it('says the provider is silent in the phone app, which has no PC', () => {
        Object.assign(globalThis, { AuroraPhone: { tell: () => undefined } });
        try {
            for (const silent of [
                failure('Http failure', 0),
                failure('SOURCE_SYNC.OFFLINE', 500),
            ])
                expect(detailFailureCause(silent, true)).toBe('provider');
        } finally {
            Reflect.deleteProperty(globalThis, 'AuroraPhone');
        }
    });

    it.each([
        ['the desktop’s sentence, bare', HOST_UNREACHABLE_MESSAGE, null],
        [
            'the desktop’s sentence, as Electron wraps it',
            `Error invoking remote method 'XTREAM_REQUEST': ${HOST_UNREACHABLE_MESSAGE}`,
            null,
        ],
        ['the phone’s proxy', 'HTTP Error 502: Bad Gateway (ENOTFOUND)', null],
        ['a name not found (the Internet cut)', 'Request failed', 'ENOTFOUND'],
        ['a provider that let nothing in', 'Request failed', 'ECONNREFUSED'],
        ['a provider too slow', 'timeout of 30000ms exceeded', 'ECONNABORTED'],
        ['a code only in the message', 'getaddrinfo EAI_AGAIN a.example', null],
        // 3R-PC-XTREAM-DELAI-APRES-CONNEXION-F5: the desktop hands the
        // renderer the message alone — axios's words, no code.
        [
            'a provider too slow, as Electron wraps it',
            `Error invoking remote method 'XTREAM_REQUEST': timeout of 30000ms exceeded`,
            null,
        ],
    ])('says the provider is silent: %s', (_label, message, code) => {
        expect(detailFailureCause(failure(message, 500, code), true)).toBe(
            'provider'
        );
    });

    // Built inside the case, never while the file loads (the load-time call check).
    it('says the provider is silent: the guard’s skip', () => {
        const skipped =
            buildHostConnectivityFastFailMessage('http://a.example');
        expect(detailFailureCause(failure(skipped, 500), true)).toBe(
            'provider'
        );
    });

    it.each([
        [
            'a sheet the provider does not have',
            'HTTP Error 404: Not Found',
            404,
        ],
        ['a broken answer', 'Unexpected token < in JSON', 500],
        ['no text', null, 404],
        ['the desktop’s failure with no status', 'Unknown error', null],
        ['a time-out of no length', 'timeout of ms exceeded', 500],
        ['a time-out inside a word', 'xtimeout of 30000ms exceeded', 500],
        // 3R-PC-XTREAM-5XX-DIT-CONNEXION-F5: the provider answered — the
        // sheet keeps « could not load » and its « Réessayer ».
        [
            'a provider that answered with an error, as Electron wraps it',
            `Error invoking remote method 'XTREAM_REQUEST': Error: ${PROVIDER_HTTP_ERROR_MESSAGE} (503)`,
            500,
        ],
    ])('says only « could not load » for %s', (_label, message, status) => {
        expect(detailFailureCause(failure(message, status), true)).toBe(
            'failed'
        );
    });

    it('gives each cause its own line, « could not load » for the rest', () => {
        expect(DETAIL_FAILURE_KEY).toEqual({
            offline: 'PORTALS.DETAIL.FAILED_OFFLINE',
            pc: 'PORTALS.DETAIL.FAILED_PC',
            provider: 'PORTALS.DETAIL.FAILED_PROVIDER',
            failed: 'PORTALS.DETAIL.LOAD_FAILED',
        });
    });
});
