import {
    accountHealth,
    sourceHealthError,
    sourceHealthKey,
    sourceHealthType,
    xtreamAccountHealth,
} from './source-health';

describe('source health evidence', () => {
    it.each(['inactive', 'disabled', 'banned', 'expired'])(
        'accepts explicit %s as a cleanup candidate',
        (status) => {
            expect(accountHealth(status).confirmedInactive).toBe(true);
        }
    );
    it.each([
        'Authorization failed.',
        'HTTP Error 403: Forbidden',
        'request timeout',
        'connection cooldown',
        'network error',
    ])('does not preselect %s', (message) => {
        expect(sourceHealthError(new Error(message)).confirmedInactive).toBe(
            false
        );
    });
    it('recognizes the shared guard refusal without classifying the hostname as auth failure', () => {
        expect(
            sourceHealthError(
                new Error(
                    'Portal authorization.example:8080 is not responding; skipped after repeated connection failures'
                )
            ).reason
        ).toBe('paused');
    });
    it('does not treat unknown account statuses as disabled', () => {
        expect(accountHealth('2').confirmedInactive).toBe(false);
        expect(accountHealth(undefined, undefined, true).state).toBe('active');
    });
    it('detects expiry only from a real timestamp', () => {
        expect(accountHealth('active', Date.now() / 1000 - 60).state).toBe(
            'expired'
        );
        expect(accountHealth('active').state).toBe('active');
    });
    it('takes an Xtream account its provider accepts as active, its date gone by only told, never one to delete', () => {
        const health = (user_info: Record<string, string | number>) =>
            xtreamAccountHealth({ user_info });
        const exp_date = '1577836800';
        expect(health({ auth: 1, status: 'Active', exp_date })).toEqual({
            state: 'active',
            reason: 'available',
            confirmedInactive: false,
            expiresAtSeconds: 1577836800,
        });
        expect(health({ auth: 1, status: 'Expired', exp_date })).toEqual({
            state: 'expired',
            reason: 'expired',
            confirmedInactive: true,
            expiresAtSeconds: 1577836800,
        });
        // Neither accepted nor refused: the date is the only word.
        expect(health({ exp_date }).state).toBe('expired');
        expect(health({ auth: 1, status: '2' }).state).toBe('active');
    });
    it('excludes local files and text, keys by connection rather than title', () => {
        expect(
            sourceHealthType({ _id: 'x', filePath: '/tmp/test.m3u' })
        ).toBeNull();
        const p = {
            _id: 'a',
            url: 'https://example.test/list',
            userAgent: 'A',
        };
        expect(sourceHealthType(p)).toBe('m3u');
        expect(sourceHealthKey(p)).toBe(
            sourceHealthKey({ ...p, title: 'Renamed' })
        );
        expect(sourceHealthKey(p)).not.toBe(
            sourceHealthKey({ ...p, userAgent: 'B' })
        );
    });
});
