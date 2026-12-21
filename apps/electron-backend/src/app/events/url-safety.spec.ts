import {
    assertRemoteUrlAllowed,
    isPrivateOrReservedIp,
    isPrivateNetworkUrlAccessAllowed,
    UnsafeUrlError,
    validateRemoteUrl,
} from './url-safety';

describe('url-safety', () => {
    describe('isPrivateOrReservedIp', () => {
        it.each([
            '127.0.0.1',
            '10.0.0.5',
            '192.168.1.1',
            '172.16.0.1',
            '169.254.169.254',
            '::1',
            'fd00::1',
            'fe80::1',
            'febf::1',
            '::ffff:127.0.0.1',
            '::ffff:7f00:1',
            '::ffff:c0a8:101',
        ])('flags %s as private/reserved', (ip) => {
            expect(isPrivateOrReservedIp(ip)).toBe(true);
        });

        it.each(['93.184.216.34', '8.8.8.8', '1.1.1.1'])(
            'allows public address %s',
            (ip) => {
                expect(isPrivateOrReservedIp(ip)).toBe(false);
            }
        );
    });

    describe('assertRemoteUrlAllowed', () => {
        const publicResolver = async () => ['93.184.216.34'];

        it('rejects non-http(s) protocols', async () => {
            await expect(
                assertRemoteUrlAllowed('file:///etc/passwd')
            ).rejects.toBeInstanceOf(UnsafeUrlError);
        });

        it('rejects embedded credentials', async () => {
            await expect(
                assertRemoteUrlAllowed('http://user:pass@example.com', {
                    resolveHostname: publicResolver,
                })
            ).rejects.toBeInstanceOf(UnsafeUrlError);
        });

        it('rejects loopback literal', async () => {
            await expect(
                assertRemoteUrlAllowed('http://127.0.0.1/admin')
            ).rejects.toBeInstanceOf(UnsafeUrlError);
        });

        it('rejects localhost hostname', async () => {
            await expect(
                assertRemoteUrlAllowed('http://localhost:8080')
            ).rejects.toBeInstanceOf(UnsafeUrlError);
        });

        it('rejects the cloud metadata address', async () => {
            await expect(
                assertRemoteUrlAllowed(
                    'http://169.254.169.254/latest/meta-data'
                )
            ).rejects.toBeInstanceOf(UnsafeUrlError);
        });

        it('rejects hex-form IPv4-mapped IPv6 loopback literals', async () => {
            await expect(
                assertRemoteUrlAllowed('http://[::ffff:7f00:1]/admin')
            ).rejects.toBeInstanceOf(UnsafeUrlError);
        });

        it('rejects a hostname that resolves to a private IP', async () => {
            await expect(
                assertRemoteUrlAllowed('http://rebind.example', {
                    resolveHostname: async () => ['10.0.0.1'],
                })
            ).rejects.toBeInstanceOf(UnsafeUrlError);
        });

        it('allows a public URL', async () => {
            const target = await validateRemoteUrl(
                'https://example.com/playlist.m3u',
                { resolveHostname: publicResolver }
            );
            expect(target.url.hostname).toBe('example.com');
            expect(target.addresses).toEqual(['93.184.216.34']);
        });

        // 3R-PC-REPRENDRE-CONTENEUR-F5: a PC with no network cannot resolve
        // its provider's name — the stream probe tells that from a refusal.
        it('keeps the resolver’s code when the host cannot be resolved, on either path', async () => {
            const gone = async () => {
                throw Object.assign(new Error('getaddrinfo ENOTFOUND'), {
                    code: 'ENOTFOUND',
                });
            };
            for (const policy of [
                { resolveHostname: gone },
                {
                    resolveHostname: gone,
                    allowPrivateNetworks: true,
                    pinAllowedPrivateNetworkHosts: true,
                },
            ]) {
                const error = await validateRemoteUrl(
                    'http://provider.invalid/movie/u/p/1.mkv',
                    policy
                ).catch((caught: unknown) => caught);
                expect(error).toBeInstanceOf(UnsafeUrlError);
                expect(error).toMatchObject({
                    message: 'URL host could not be resolved',
                    status: 400,
                    code: 'ENOTFOUND',
                });
            }
            // No code from the resolver, or a refusal of the guard: none.
            for (const resolveHostname of [
                async () => {
                    throw new Error('no code');
                },
                async () => {
                    throw null;
                },
                async () => {
                    throw Object.assign(new Error('odd'), { code: 7 });
                },
            ]) {
                const error = await validateRemoteUrl(
                    'http://provider.invalid/',
                    {
                        resolveHostname,
                    }
                ).catch((caught: unknown) => caught);
                expect(error).toBeInstanceOf(UnsafeUrlError);
                expect('code' in (error as object)).toBe(false);
            }
            const refused = await assertRemoteUrlAllowed(
                'http://127.0.0.1/admin'
            ).catch((caught: unknown) => caught);
            expect('code' in (refused as object)).toBe(false);
        });

        it('honors the allowPrivateNetworks override', async () => {
            const url = await assertRemoteUrlAllowed('http://127.0.0.1/probe', {
                allowPrivateNetworks: true,
            });
            expect(url.hostname).toBe('127.0.0.1');
        });
    });

    describe('isPrivateNetworkUrlAccessAllowed', () => {
        const originalValue = process.env.IPTVNATOR_ALLOW_PRIVATE_NETWORK_URLS;

        afterEach(() => {
            if (originalValue === undefined) {
                delete process.env.IPTVNATOR_ALLOW_PRIVATE_NETWORK_URLS;
            } else {
                process.env.IPTVNATOR_ALLOW_PRIVATE_NETWORK_URLS =
                    originalValue;
            }
        });

        it('requires an explicit environment opt-in', () => {
            delete process.env.IPTVNATOR_ALLOW_PRIVATE_NETWORK_URLS;
            expect(isPrivateNetworkUrlAccessAllowed()).toBe(false);

            process.env.IPTVNATOR_ALLOW_PRIVATE_NETWORK_URLS = ' TRUE ';
            expect(isPrivateNetworkUrlAccessAllowed()).toBe(true);
        });
    });
});
