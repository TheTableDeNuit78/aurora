import {
    getStalkerReturnByHistoryState,
    isStalkerReturnByHistoryFor,
    resolveStalkerBackNavigation,
    STALKER_RETURN_BY_HISTORY_STATE_KEY,
} from './collection-detail-portal-navigation';

describe('the history-return marker', () => {
    it('holds only for the item it was set for', () => {
        const state = { [STALKER_RETURN_BY_HISTORY_STATE_KEY]: 'movie-5' };

        expect(getStalkerReturnByHistoryState(state)).toBe('movie-5');
        expect(isStalkerReturnByHistoryFor(state, { id: 'movie-5' })).toBe(
            true
        );
        // A lazy episode id keeps its parent identity.
        expect(isStalkerReturnByHistoryFor(state, { id: 'movie-5:12' })).toBe(
            true
        );
        // Any other title on the same history entry is a stale match.
        expect(isStalkerReturnByHistoryFor(state, { id: 'movie-9' })).toBe(
            false
        );
        expect(isStalkerReturnByHistoryFor(state, undefined)).toBe(false);
    });

    it('does not treat other navigation state as history-returnable', () => {
        expect(getStalkerReturnByHistoryState(null)).toBeNull();
        expect(getStalkerReturnByHistoryState(undefined)).toBeNull();
        expect(
            getStalkerReturnByHistoryState({
                stalkerReturnTo: '/workspace/dashboard',
            })
        ).toBeNull();
        // A non-string or blank marker carries no identity to bind to.
        expect(
            getStalkerReturnByHistoryState({ stalkerReturnByHistory: true })
        ).toBeNull();
        expect(
            getStalkerReturnByHistoryState({ stalkerReturnByHistory: '   ' })
        ).toBeNull();
    });
});

describe('resolveStalkerBackNavigation', () => {
    const handoff = {
        stalkerReturnTo: '/workspace/global-favorites',
        stalkerReturnByHistory: 'movie-5',
    };

    it('steps back for the title its marker was bound to', () => {
        expect(
            resolveStalkerBackNavigation(handoff, { id: 'movie-5' })
        ).toEqual({ kind: 'history-back' });
        expect(
            resolveStalkerBackNavigation(handoff, { id: 'movie-5:3' })
        ).toEqual({ kind: 'history-back' });
    });

    it('matches the id shape buildStalkerSelectedVodItem() produces', () => {
        // That normalizer derives `id` from `id ?? stream_id` only, so those
        // are the sole fields the opened detail can still report.
        expect(
            resolveStalkerBackNavigation(handoff, { stream_id: 'movie-5' })
        ).toEqual({ kind: 'history-back' });
        // series_id/movie_id do not survive normalization, so the builder
        // pins a usable `id` instead of binding to them; a selection that
        // still reports only movie_id cannot match.
        expect(
            resolveStalkerBackNavigation(handoff, { movie_id: 'movie-5' })
        ).toEqual({ kind: 'none' });
    });

    it('suppresses the whole contract for a stale marker', () => {
        // Gating only the history step would let the equally stale
        // `stalkerReturnTo` re-navigate and produce the same unexpected exit.
        expect(
            resolveStalkerBackNavigation(handoff, { id: 'movie-9' })
        ).toEqual({ kind: 'none' });
        expect(resolveStalkerBackNavigation(handoff, undefined)).toEqual({
            kind: 'none',
        });
    });

    it('re-navigates for a plain returnTo handoff', () => {
        expect(
            resolveStalkerBackNavigation(
                { stalkerReturnTo: '/workspace/dashboard' },
                { id: 'movie-5' }
            )
        ).toEqual({ kind: 'navigate', url: '/workspace/dashboard' });
    });

    it('does nothing without any return target', () => {
        expect(resolveStalkerBackNavigation({}, { id: 'movie-5' })).toEqual({
            kind: 'none',
        });
        expect(resolveStalkerBackNavigation(null, { id: 'movie-5' })).toEqual({
            kind: 'none',
        });
    });
});
