import {
    extractXtreamCredentialsFromUrl,
    normalizeXtreamServerUrl,
    resolveXtreamPortalExpiration,
    resolveXtreamPortalStatus,
} from './xtream-portal.utils';

describe('xtream portal utilities', () => {
    describe('normalizeXtreamServerUrl', () => {
        it.each([
            [' https://example.com/ ', 'https://example.com'],
            ['https://example.com/base/', 'https://example.com/base'],
            [
                'https://example.com/get.php?username=user&password=pass&type=m3u_plus',
                'https://example.com',
            ],
            [
                'https://example.com/base/player_api.php?username=user&password=pass',
                'https://example.com/base',
            ],
        ])('normalizes %s to %s', (input, expected) => {
            expect(normalizeXtreamServerUrl(input)).toBe(expected);
        });

        it('rejects non-http portal URLs', () => {
            expect(() =>
                normalizeXtreamServerUrl('file://example.com/portal')
            ).toThrow('Only http and https Xtream URLs are supported');
        });
    });

    describe('extractXtreamCredentialsFromUrl', () => {
        it('extracts and trims credentials from a full Xtream playlist URL', () => {
            expect(
                extractXtreamCredentialsFromUrl(
                    'https://example.com/get.php?username=%20user%20&password=%20pass%20&type=m3u_plus'
                )
            ).toEqual({
                username: 'user',
                password: 'pass',
            });
        });

        it('returns null when the URL has no usable credentials', () => {
            expect(
                extractXtreamCredentialsFromUrl('https://example.com/get.php')
            ).toBeNull();
        });
    });

    describe('resolveXtreamPortalStatus', () => {
        it('accepts active status case-insensitively and treats exp_date 0 as unlimited', () => {
            expect(
                resolveXtreamPortalStatus({
                    user_info: { auth: 1, status: 'active', exp_date: '0' },
                })
            ).toBe('active');
        });

        it('uses auth=1 as active when status is missing', () => {
            expect(
                resolveXtreamPortalStatus({
                    user_info: { auth: '1', exp_date: '4102444800' },
                })
            ).toBe('active');
        });

        it('marks explicit auth failure as inactive', () => {
            expect(
                resolveXtreamPortalStatus({
                    user_info: {
                        auth: 0,
                    },
                })
            ).toBe('inactive');
        });

        // DEFAUT-COMPTE-DIT-EXPIRE-MAIS-ACCEPTE-F6: on a PC with nothing
        // saved, the app stayed empty for an account its provider accepted.
        it('believes the provider, not the date: accepted stays active, « Expired » is expired', () => {
            const status = (user_info: Record<string, string | number>) =>
                resolveXtreamPortalStatus({ user_info });
            const past = '1577836800';
            expect(status({ auth: 1, status: 'Active', exp_date: past })).toBe(
                'active'
            );
            expect(status({ auth: 1, exp_date: past })).toBe('active');
            expect(
                status({ auth: 1, status: 'Expired', exp_date: '4102444800' })
            ).toBe('expired');
            expect(status({ auth: 0, status: 'Active', exp_date: past })).toBe(
                'inactive'
            );
        });
    });

    describe('resolveXtreamPortalExpiration', () => {
        it('parses numeric-string exp_date into unix seconds', () => {
            expect(
                resolveXtreamPortalExpiration({
                    user_info: { exp_date: '1790000000' },
                })
            ).toBe(1_790_000_000);
        });

        it('treats unlimited and absent expirations as null', () => {
            expect(
                resolveXtreamPortalExpiration({
                    user_info: { exp_date: '0' },
                })
            ).toBeNull();
            expect(
                resolveXtreamPortalExpiration({
                    user_info: { exp_date: '' },
                })
            ).toBeNull();
            expect(resolveXtreamPortalExpiration({ user_info: {} })).toBeNull();
            expect(resolveXtreamPortalExpiration(null)).toBeNull();
        });

        it('rejects non-numeric exp_date values', () => {
            expect(
                resolveXtreamPortalExpiration({
                    user_info: { exp_date: 'never' },
                })
            ).toBeNull();
        });
    });
});
