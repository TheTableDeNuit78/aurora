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
import { sourceHealthError } from './source-health';
import { isStalkerAuthFailureMessage } from './stalker-auth-failure.util';

/**
 * 3R-BANDEAU-XTREAM-TECHNIQUE-F4 (the 4th window, 10 Dec 2026): what an Xtream
 * request whose portal let no connection in says across the Electron IPC
 * boundary (xtream.events.ts), and what the renderer reads in it.
 */
describe('a portal that let no connection in', () => {
    const wrapped = `Error invoking remote method 'XTREAM_REQUEST': ${HOST_UNREACHABLE_MESSAGE}`;

    it('is told bare or as Electron wraps it', () => {
        expect(isHostUnreachableMessage(HOST_UNREACHABLE_MESSAGE)).toBe(true);
        expect(isHostUnreachableMessage(wrapped)).toBe(true);
    });

    it.each([
        ['another failure', 'connect ECONNREFUSED 10.0.0.1:8080'],
        [
            '`[object Object]`',
            "Error invoking remote method 'XTREAM_REQUEST': [object Object]",
        ],
        ['no text', undefined],
        ['an error object', new Error(HOST_UNREACHABLE_MESSAGE)],
    ])('is not %s', (_label, message) => {
        expect(isHostUnreachableMessage(message)).toBe(false);
    });

    it('names no address and is not the guard: nothing is paused yet', () => {
        expect(HOST_UNREACHABLE_MESSAGE).not.toMatch(/https?:|\d+\.\d+|:\d/);
        expect(isHostConnectivityFastFailMessage(wrapped)).toBe(false);
        // Nor the other way round: the guard's sentence is not this one.
        expect(
            isHostUnreachableMessage(
                buildHostConnectivityFastFailMessage('http://a.example')
            )
        ).toBe(false);
    });

    // The contract the guard's message keeps (host-connectivity.util.ts):
    // read as the network failure it replaces — not paused, not a timeout,
    // not refused credentials, not an HTTP answer.
    it('reads as a network failure, as `[object Object]` did', () => {
        const before = sourceHealthError(
            new Error(
                "Error invoking remote method 'XTREAM_REQUEST': [object Object]"
            )
        );

        expect(sourceHealthError(new Error(wrapped))).toEqual(before);
        expect(before.reason).toBe('network');
        expect(isStalkerAuthFailureMessage(wrapped)).toBe(false);
        expect(wrapped).not.toMatch(/HTTP Error|timeout|timed out|deadline/i);
    });

    // The initial-bytes ratchet: a module the main entry exports is on the
    // startup path as soon as any screen uses it (aurora-sync-keys.spec.ts).
    // Measured on 10 Dec 2026: 1,197,161 bytes at the launch while these two
    // lived in host-connectivity.util.ts, 88 over the ratchet.
    it('is an entry of its own, never exported by the main entry', () => {
        expect('HOST_UNREACHABLE_MESSAGE' in barrel).toBe(false);
        expect('isHostUnreachableMessage' in barrel).toBe(false);
        expect('isProxyHostUnreachable' in barrel).toBe(false);
        expect('playlistFailureKey' in barrel).toBe(false);
        expect('isHostConnectivityFastFailMessage' in barrel).toBe(true);
        const index = readFileSync(join(__dirname, '..', 'index.ts'), 'utf8');
        expect(index).not.toMatch(/host-unreachable/);
    });
});

/**
 * 3R-TEL-BANDEAU-STALKER-F4 (the 4th window, 10 Dec 2026): on the phone, what
 * the PC's proxy answers for a portal that let no connection in, as the
 * phone throws it (pwa.service.ts: `HTTP Error <status>: <message>`) or as
 * Angular rejects the registration of its address.
 */
describe('the PC proxy saying a portal let no connection in', () => {
    const unresolved = 'Provider URL host could not be resolved';

    it.each([
        'ECONNREFUSED',
        'ENOTFOUND',
        'EAI_AGAIN',
        'EHOSTUNREACH',
        'ENETUNREACH',
    ])('is told for %s, bare or as the phone throws it', (code) => {
        expect(isProxyHostUnreachable(`Bad Gateway (${code})`)).toBe(true);
        expect(
            isProxyHostUnreachable(
                new Error(`HTTP Error 502: Bad Gateway (${code})`)
            )
        ).toBe(true);
    });

    it('is told for a name the PC cannot resolve, on a request or its registration', () => {
        expect(
            isProxyHostUnreachable(new Error(`HTTP Error 400: ${unresolved}`))
        ).toBe(true);
        expect(
            isProxyHostUnreachable({
                message:
                    'Http failure response for http://pc.local:3000/provider-targets: 400 Bad Request',
                status: 400,
                error: { message: unresolved, status: 400 },
            })
        ).toBe(true);
    });

    it.each([
        [
            'a timeout before any answer',
            'HTTP Error 502: Bad Gateway (ECONNABORTED)',
        ],
        [
            'an operating-system timeout',
            'HTTP Error 502: Bad Gateway (ETIMEDOUT)',
        ],
        ['a reset connection', 'HTTP Error 502: Bad Gateway (ECONNRESET)'],
        ['no code at all', 'HTTP Error 502: Bad Gateway'],
        ['the portal answering', 'HTTP Error 404: Not Found'],
        ['another code that starts the same', 'Bad Gateway (ENOTFOUNDX)'],
        ['a word that ends the same', 'NotBad Gateway (ENOTFOUND)'],
        ['the desktop sentence', HOST_UNREACHABLE_MESSAGE],
        [
            'a private address the PC refuses',
            'HTTP Error 400: Provider URL points to a private or local network address',
        ],
        ['no text', undefined],
        ['nothing at all', null],
        ['a number', 502],
        ['a message that is not text', { message: 502 }],
        // Not text, though it reads as the PC's sentence once made one.
        [
            'a message that only reads as the PC’s',
            { message: ['Bad Gateway (ENOTFOUND)'] },
        ],
        [
            'a body message that only reads as the PC’s',
            { error: { message: ['Provider URL host could not be resolved'] } },
        ],
        [
            'a registration refused for another reason',
            {
                message:
                    'Http failure response for http://pc.local:3000/provider-targets: 400 Bad Request',
                error: { message: 'Missing url', status: 400 },
            },
        ],
        [
            'a registration with no body',
            {
                message:
                    'Http failure response for http://pc.local:3000/provider-targets: 0 Unknown Error',
                error: null,
            },
        ],
    ])('is not %s', (_label, failure) => {
        expect(isProxyHostUnreachable(failure)).toBe(false);
    });

    // The guard's own sentence is the guard's to say (isHostConnectivityFast-
    // FailMessage), not the proxy's; built here, never as the file loads.
    it('is not the guard', () => {
        expect(
            isProxyHostUnreachable(
                buildHostConnectivityFastFailMessage('http://a.example')
            )
        ).toBe(false);
    });
});

/**
 * 3R-TEL-BANDEAU-LISTE-CODE-F4 (C481 C, Hugo, 10 Dec 2026 at 14:14): a list
 * by address that could not be fetched, in plain words on the PC and the
 * phone — in its toast, the add dialog and the welcome — never the raw code.
 * The PC's texts are the main's own (axios through Electron's IPC, read on
 * 10 Dec 2026: notes/fenetre-4-travail/apres-nuit-10dec/liste-code/
 * preuve-texte-pc.cjs); the phone's, its proxy's bodies (provider-error.ts,
 * provider-url-policy.ts).
 */
describe('playlistFailureKey', () => {
    const hostNotFound = 'HOME.URL_UPLOAD.ERROR_HOST_NOT_FOUND';
    const silent = 'PORTALS.REQUEST_ERRORS.PROVIDER_UNREACHABLE';
    const pc = (error: string) =>
        new Error(
            `Error invoking remote method 'fetch-playlist-by-url': ${error}`
        );
    const phone = (body: unknown) => ({
        message:
            'Http failure response for http://pc.local:3000/parse?targetId=t: 502 Bad Gateway',
        error: body,
    });

    it.each([
        [
            'the PC could not resolve its name',
            () => pc('Error: getaddrinfo ENOTFOUND liste-introuvable.invalid'),
        ],
        [
            'the PC had no name server',
            () => pc('Error: getaddrinfo EAI_AGAIN liste.example'),
        ],
        [
            "the PC's URL check could not resolve it",
            () => pc('UnsafeUrlError: URL host could not be resolved'),
        ],
        ['a bare text of the PC', () => 'getaddrinfo ENOTFOUND liste.example'],
        [
            "the phone's proxy named the code",
            () =>
                phone({
                    message: 'Bad Gateway (ENOTFOUND)',
                    code: 'ENOTFOUND',
                }),
        ],
        [
            "the phone's proxy gave only the code",
            () => phone({ code: 'EAI_AGAIN' }),
        ],
        [
            "the phone's proxy refused to register it",
            () =>
                phone({
                    message: 'Provider URL host could not be resolved',
                    status: 400,
                }),
        ],
    ])('says the address is not found when %s', (_label, failure) => {
        expect(playlistFailureKey(failure())).toBe(hostNotFound);
    });

    it.each([
        ['ETIMEDOUT', () => pc('Error: connect ETIMEDOUT 203.0.113.9:80')],
        ['ECONNREFUSED', () => pc('Error: connect ECONNREFUSED 127.0.0.1:1')],
        ['ENETUNREACH', () => pc('Error: connect ENETUNREACH 203.0.113.9:80')],
        [
            'EHOSTUNREACH',
            () => pc('Error: connect EHOSTUNREACH 203.0.113.9:80'),
        ],
        ['ECONNRESET', () => pc('Error: read ECONNRESET')],
        ['ECONNABORTED', () => phone({ code: 'ECONNABORTED' })],
        ["axios's time-out", () => pc('Error: timeout of 30000ms exceeded')],
        [
            "the phone's ETIMEDOUT (#1400)",
            () =>
                phone({
                    message: 'Error, something went wrong (ETIMEDOUT)',
                    status: 500,
                    code: 'ETIMEDOUT',
                }),
        ],
        [
            "the phone's ENETUNREACH",
            () => phone({ message: 'Bad Gateway (ENETUNREACH)' }),
        ],
    ])('says the provider is not answering for %s', (_label, failure) => {
        expect(playlistFailureKey(failure())).toBe(silent);
    });

    it('says the address first when the texts disagree', () => {
        expect(
            playlistFailureKey({
                message: 'getaddrinfo ENOTFOUND liste.example',
                error: { code: 'ETIMEDOUT' },
            })
        ).toBe(hostNotFound);
    });

    it.each([
        ['nothing', null],
        ['undefined', undefined],
        ['a failure without a text', {}],
        ['a number', 42],
        ['a code that is not a string', phone({ code: 404 })],
        ['a body that is not an object', phone('ENOTFOUND')],
        ['an HTTP status', pc('Error: Request failed with status code 404')],
        [
            'a list too large',
            phone({
                message: 'Provider response is too large',
                code: 'PROVIDER_RESPONSE_TOO_LARGE',
            }),
        ],
        ['another network code', pc('Error: write EPROTO')],
        ['a code inside a word', pc('Error: XENOTFOUND XETIMEDOUT')],
        ['a code followed by letters', pc('Error: ENOTFOUNDX ETIMEDOUTX')],
        ['a time-out without its number', pc('Error: timeout of ms exceeded')],
        ['a time-out inside a word', pc('Error: xtimeout of 30ms exceeded')],
        // Not text, though each reads as the PC's once made one.
        [
            'a message that only reads as a name not found',
            { message: ['getaddrinfo ENOTFOUND liste.example'] },
        ],
        [
            'a body code that only reads as silence',
            phone({ code: ['ETIMEDOUT'] }),
        ],
    ])('leaves the caller its own sentence for %s', (_label, failure) => {
        expect(playlistFailureKey(failure)).toBeNull();
    });
});
