import {
    clearDownloadOnArrival,
    DOWNLOAD_ON_ARRIVAL_STATE_KEY,
    readDownloadOnArrival,
    withDownloadOnArrival,
} from './download-on-arrival';
import {
    PLAY_ON_ARRIVAL_STATE_KEY,
    withPlayOnArrival,
} from './workspace-portal-navigation';

// The Films showcase's download round (the old Aurora's `.heroRond`).
describe('download on arrival', () => {
    afterEach(() => window.history.replaceState(null, ''));

    it('adds the request to a navigation state, keeping what it carried', () => {
        const state = withDownloadOnArrival({ added: true });
        expect(state).toEqual({
            added: true,
            [DOWNLOAD_ON_ARRIVAL_STATE_KEY]: true,
        });
        expect(withDownloadOnArrival(undefined)).toEqual({
            [DOWNLOAD_ON_ARRIVAL_STATE_KEY]: true,
        });
        expect(readDownloadOnArrival(state)).toBe(true);
    });

    it('is its own request, not the showcase’s « Lire »', () => {
        expect(readDownloadOnArrival(withPlayOnArrival({}))).toBe(false);
        expect(withDownloadOnArrival({})[PLAY_ON_ARRIVAL_STATE_KEY]).toBe(
            undefined
        );
    });

    it('reads only a true request', () => {
        for (const state of [
            null,
            undefined,
            'downloadOnArrival',
            {},
            { [DOWNLOAD_ON_ARRIVAL_STATE_KEY]: 'true' },
            { [DOWNLOAD_ON_ARRIVAL_STATE_KEY]: 1 },
            { [DOWNLOAD_ON_ARRIVAL_STATE_KEY]: false },
        ]) {
            expect(readDownloadOnArrival(state)).toBe(false);
        }
    });

    it('forgets the request on the history entry, the rest of it kept', () => {
        window.history.replaceState(
            withDownloadOnArrival({ navigationId: 4, added: true }),
            ''
        );
        clearDownloadOnArrival();
        expect(window.history.state).toEqual({ navigationId: 4, added: true });
        expect(readDownloadOnArrival(window.history.state)).toBe(false);
    });
});
