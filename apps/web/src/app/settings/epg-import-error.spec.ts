import { ELECTRON_BRIDGE_SECURITY_ERROR_CODES } from '@iptvnator/shared/interfaces';
import { epgImportErrorText } from './epg-import-error';

// Seen in the exe on 23 Nov 2026: « URL host could not be resolved », in
// English, under an EPG source in an app that speaks French.
describe('epgImportErrorText', () => {
    it('names each known cause', () => {
        expect(
            epgImportErrorText({ error: 'URL host could not be resolved' })
        ).toEqual({ key: 'EPG.IMPORT_ERROR_HOST' });
        expect(
            epgImportErrorText({ error: 'getaddrinfo ENOTFOUND epg.example' })
        ).toEqual({ key: 'EPG.IMPORT_ERROR_HOST' });
        expect(
            epgImportErrorText({ error: 'HTTP error! status: 404' })
        ).toEqual({ key: 'EPG.IMPORT_ERROR_HTTP', params: { status: '404' } });
        expect(
            epgImportErrorText({
                error: 'EPG fetch timed out after 300 seconds',
            })
        ).toEqual({ key: 'EPG.IMPORT_ERROR_TIMEOUT' });
        expect(
            epgImportErrorText({ error: 'EPG file not found: C:\\guide.xml' })
        ).toEqual({ key: 'EPG.IMPORT_ERROR_FILE' });
        expect(
            epgImportErrorText({
                error: 'URL points to a private or local network address',
            })
        ).toEqual({ key: 'EPG.IMPORT_ERROR_PRIVATE_NETWORK' });
    });

    it('says the status in axios’s words, the only ones a server’s refusal has', () => {
        // Real: epg.e2e.ts reads them in the main process for a 404. The app
        // looked for words it never wrote, and the status was never said.
        for (const status of ['404', '503'])
            expect(
                epgImportErrorText({
                    error: `Request failed with status code ${status}`,
                })
            ).toEqual({ key: 'EPG.IMPORT_ERROR_HTTP', params: { status } });
    });

    it('names a local file the user would not let the app read', () => {
        // EPG_LOCAL_SOURCE_REFUSED_MESSAGE (epg-local-source-authorizer.ts).
        expect(
            epgImportErrorText({
                error: 'Reading this local file was not allowed. Retry to be asked again.',
            })
        ).toEqual({ key: 'EPG.IMPORT_ERROR_FILE_REFUSED' });
    });

    it('reads the security codes before the words', () => {
        expect(
            epgImportErrorText({
                error: 'anything',
                errorCode:
                    ELECTRON_BRIDGE_SECURITY_ERROR_CODES.EpgPrivateNetworkBlocked,
            })
        ).toEqual({ key: 'EPG.IMPORT_ERROR_PRIVATE_NETWORK' });
        expect(
            epgImportErrorText({
                error: 'self-signed certificate',
                errorCode:
                    ELECTRON_BRIDGE_SECURITY_ERROR_CODES.InvalidTlsCertificate,
            })
        ).toEqual({ key: 'EPG.IMPORT_ERROR_TLS' });
    });

    it('says « Impossible de charger l’EPG. » for any other cause', () => {
        expect(
            epgImportErrorText({ error: 'Worker exited unexpectedly (code 1)' })
        ).toEqual({ key: 'EPG.ERROR' });
        expect(epgImportErrorText({ error: 'Response body is null' })).toEqual({
            key: 'EPG.ERROR',
        });
        expect(epgImportErrorText({})).toEqual({ key: 'EPG.ERROR' });
    });
});
