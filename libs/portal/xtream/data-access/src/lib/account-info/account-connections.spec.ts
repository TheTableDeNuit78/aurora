import {
    isXtreamAccountStreamUrl,
    NOTHING_HELD,
    RELEASED_STREAM_GRACE_MS,
    ReleasedStreamLedger,
    xtreamConnectionState,
} from './account-connections';

const info = (active_cons: string, max_connections: string) => ({
    active_cons,
    max_connections,
});

describe('xtreamConnectionState (the "account full" check, point 15)', () => {
    it('is null without account info', () => {
        expect(xtreamConnectionState(null)).toBeNull();
        expect(xtreamConnectionState(undefined)).toBeNull();
    });

    it('is full when someone else holds the only connection', () => {
        const state = xtreamConnectionState(info('1', '1'));
        expect(state).toEqual({
            active: 1,
            max: 1,
            others: 1,
            held: NOTHING_HELD,
            full: true,
        });
    });

    it('is not full when the built-in player holds it: the new title takes its place', () => {
        const state = xtreamConnectionState(info('1', '1'), {
            ...NOTHING_HELD,
            player: true,
        });
        expect(state?.others).toBe(0);
        expect(state?.full).toBe(false);
    });

    it('is not full when only this app is involved (a download, then a start)', () => {
        const state = xtreamConnectionState(info('1', '1'), {
            ...NOTHING_HELD,
            downloads: 1,
        });
        expect(state?.others).toBe(0);
        expect(state?.full).toBe(false);
    });

    it('is full when a download and another device fill a plan of 2', () => {
        const state = xtreamConnectionState(info('2', '2'), {
            ...NOTHING_HELD,
            downloads: 1,
        });
        expect(state?.others).toBe(1);
        expect(state?.full).toBe(true);
    });

    it('a stream stopped here less than 6 minutes ago is not someone else', () => {
        const state = xtreamConnectionState(info('1', '1'), {
            ...NOTHING_HELD,
            recentlyReleased: 1,
        });
        expect(state?.others).toBe(0);
        expect(state?.full).toBe(false);
    });

    it('a free connection left: not full', () => {
        expect(xtreamConnectionState(info('1', '2'))?.full).toBe(false);
        expect(xtreamConnectionState(info('0', '1'))?.full).toBe(false);
    });

    it('a plan that does not say its limit is never full', () => {
        for (const max of ['', '0', 'unlimited', '-3']) {
            const state = xtreamConnectionState(info('4', max));
            expect(state?.max).toBe(0);
            expect(state?.full).toBe(false);
        }
    });

    it('reads odd counts as 0, never as NaN', () => {
        const state = xtreamConnectionState(info('', ''), {
            ...NOTHING_HELD,
            externalPlayers: Number.NaN,
            downloads: -2,
        });
        expect(state).toMatchObject({ active: 0, max: 0, others: 0 });
        expect(state?.full).toBe(false);
    });
});

describe('isXtreamAccountStreamUrl', () => {
    const account = { username: 'hugo', password: 's3cr/et' };

    it('finds the account in every Xtream path form, whatever the server', () => {
        for (const url of [
            'http://a.example:8080/live/hugo/s3cr%2Fet/12.ts',
            'http://b.example/movie/hugo/s3cr%2Fet/99.mkv',
            'https://c.example/series/hugo/s3cr%2Fet/5.mp4',
            'http://a.example/timeshift/hugo/s3cr%2Fet/60/2026-11-17:09-00/12.ts',
            'http://a.example/hugo/s3cr%2Fet/12',
        ]) {
            expect(isXtreamAccountStreamUrl(url, account)).toBe(true);
        }
    });

    it('another account, a lone user name, or no address: no', () => {
        expect(
            isXtreamAccountStreamUrl(
                'http://a.example/live/other/s3cr%2Fet/12.ts',
                account
            )
        ).toBe(false);
        expect(
            isXtreamAccountStreamUrl('http://a.example/live/hugo/12.ts', account)
        ).toBe(false);
        expect(isXtreamAccountStreamUrl('not a url', account)).toBe(false);
        expect(
            isXtreamAccountStreamUrl('http://a.example/live//x/12.ts', {
                username: '',
                password: '',
            })
        ).toBe(false);
    });
});

describe('ReleasedStreamLedger', () => {
    it('counts a stop for 6 minutes, per account, then forgets it', () => {
        const ledger = new ReleasedStreamLedger();
        ledger.release('a', 1_000);
        ledger.release('a', 2_000);
        ledger.release('b', 1_000);
        expect(ledger.recentlyReleased('a', 2_000)).toBe(2);
        expect(ledger.recentlyReleased('b', 2_000)).toBe(1);
        expect(
            ledger.recentlyReleased('a', 1_000 + RELEASED_STREAM_GRACE_MS)
        ).toBe(1);
        expect(
            ledger.recentlyReleased('a', 2_000 + RELEASED_STREAM_GRACE_MS)
        ).toBe(0);
        expect(ledger.recentlyReleased('unknown', 0)).toBe(0);
    });
});
