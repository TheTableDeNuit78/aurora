import type { ExternalPlayerSession } from '@iptvnator/shared/interfaces';
import { ownedExternalSession } from './vod-details-external-session';

/**
 * Which session « Sur la télé » (on hold) still has to close: only one that
 * may still hold the account. Its state decides; the ids are covered by
 * `vod-details-playback.service.spec.ts`.
 */
describe('ownedExternalSession — the state of the session', () => {
    const owned = {
        routePlaylistId: 'playlist-1',
        routeContentId: 650020,
        alternative: null,
    };

    function session(
        state: Pick<ExternalPlayerSession, 'status' | 'canClose'>
    ): ExternalPlayerSession {
        return {
            ...state,
            contentInfo: {
                playlistId: 'playlist-1',
                contentXtreamId: 650020,
                contentType: 'vod',
            },
        };
    }

    it.each(['launching', 'opened', 'playing'] as const)(
        'keeps a session that is %s',
        (status) => {
            const live = session({ status });

            expect(ownedExternalSession(live, owned)).toBe(live);
        }
    );

    it('keeps an errored session whose process may still be alive', () => {
        const unconfirmed = session({ status: 'error', canClose: true });

        expect(ownedExternalSession(unconfirmed, owned)).toBe(unconfirmed);
    });

    it.each([
        { status: 'closed', canClose: true },
        { status: 'closed' },
        { status: 'error', canClose: false },
        { status: 'error' },
    ] as const)('forgets a session that is over: %o', (state) => {
        expect(ownedExternalSession(session(state), owned)).toBeNull();
    });

    it('has nothing to keep without a session', () => {
        expect(ownedExternalSession(null, owned)).toBeNull();
    });
});
