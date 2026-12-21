import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as barrel from '../index';
import {
    buildHostConnectivityFastFailMessage,
    isHostConnectivityFastFailMessage,
} from './host-connectivity.util';
import {
    HOST_UNREACHABLE_MESSAGE,
    isHostUnreachableMessage,
    isProxyHostUnreachable,
    playlistFailureKey,
} from './host-unreachable.util';
import {
    PROVIDER_HTTP_ERROR_MESSAGE,
    isProviderHttpErrorMessage,
    providerHttpErrorMessage,
} from './provider-http-error.util';
import { sourceHealthError } from './source-health';
import { isStalkerAuthFailureMessage } from './stalker-auth-failure.util';

/**
 * 3R-PC-XTREAM-5XX-DIT-CONNEXION-F5 (the 5th window, 11 Dec 2026): what an
 * Xtream request whose provider answered with an error status says across the
 * Electron IPC boundary (xtream-renderer-error.ts), and what the renderer
 * reads in it.
 */
describe('a provider that answered with an error status', () => {
    const wrapped = () =>
        `Error invoking remote method 'XTREAM_REQUEST': Error: ${providerHttpErrorMessage(503)}`;

    it('says its status', () => {
        expect(providerHttpErrorMessage(503)).toBe(
            'Provider answered this request with an error (503)'
        );
        expect(providerHttpErrorMessage(404)).toBe(
            `${PROVIDER_HTTP_ERROR_MESSAGE} (404)`
        );
    });

    it('is told bare or as Electron wraps it', () => {
        expect(isProviderHttpErrorMessage(PROVIDER_HTTP_ERROR_MESSAGE)).toBe(
            true
        );
        expect(isProviderHttpErrorMessage(wrapped())).toBe(true);
    });

    it.each([
        ['axios’s own words', 'Request failed with status code 503'],
        [
            '`[object Object]`',
            "Error invoking remote method 'XTREAM_REQUEST': [object Object]",
        ],
        ['the host-unreachable message', HOST_UNREACHABLE_MESSAGE],
        ['no text', undefined],
        ['an error object', new Error(PROVIDER_HTTP_ERROR_MESSAGE)],
    ])('is not %s', (_label, message) => {
        expect(isProviderHttpErrorMessage(message)).toBe(false);
    });

    it('names no address, and is none of the other failures', () => {
        expect(wrapped()).not.toMatch(/https?:|\d+\.\d+\.\d+/);
        expect(isHostUnreachableMessage(wrapped())).toBe(false);
        expect(isHostConnectivityFastFailMessage(wrapped())).toBe(false);
        expect(isProxyHostUnreachable(wrapped())).toBe(false);
        expect(playlistFailureKey(wrapped())).toBeNull();
        expect(
            isProviderHttpErrorMessage(
                buildHostConnectivityFastFailMessage('http://a.example')
            )
        ).toBe(false);
    });

    // The contract of the host-unreachable message: read as the network
    // failure `[object Object]` was — not paused, not a timeout, not refused
    // credentials, not an HTTP answer (which `HTTP Error` would say).
    it('reads as a network failure, as `[object Object]` did', () => {
        const before = sourceHealthError(
            new Error(
                "Error invoking remote method 'XTREAM_REQUEST': [object Object]"
            )
        );

        expect(sourceHealthError(new Error(wrapped()))).toEqual(before);
        expect(before.reason).toBe('network');
        expect(isStalkerAuthFailureMessage(wrapped())).toBe(false);
        expect(wrapped()).not.toMatch(
            /HTTP Error|timeout|timed out|deadline|abort|cancel|guard|paused/i
        );
    });

    // The initial-bytes ratchet: the welcome reaches `host-unreachable`, so
    // whatever it holds is on the startup path; this entry is read by the
    // failure toast's helper alone, loaded with the first failure.
    it('is an entry of its own, never in the main entry nor in host-unreachable', () => {
        expect('PROVIDER_HTTP_ERROR_MESSAGE' in barrel).toBe(false);
        expect('isProviderHttpErrorMessage' in barrel).toBe(false);
        expect('providerHttpErrorMessage' in barrel).toBe(false);
        const index = readFileSync(join(__dirname, '..', 'index.ts'), 'utf8');
        expect(index).not.toMatch(/provider-http-error/);
        const hostUnreachable = readFileSync(
            join(__dirname, 'host-unreachable.util.ts'),
            'utf8'
        );
        expect(hostUnreachable).not.toMatch(/provider-http-error/);
    });
});
