import type { TmdbCardSheetSource } from '../database/operations/tmdb-card-sheet-source.operations';
import {
    readTmdbCardProviderSheet,
    type ProviderSheetRead,
} from './tmdb-card-provider-sheet';

const SOURCE: TmdbCardSheetSource = {
    serverUrl: 'http://provider.example:8080',
    username: 'synthetic-user',
    password: 'synthetic-secret',
    userAgent: null,
    xtreamId: 1698,
};

describe('the provider sheet a window asks for (C204 c)', () => {
    it('asks get_vod_info of the film once and gives back its info only', async () => {
        const read = jest.fn<
            ReturnType<ProviderSheetRead>,
            Parameters<ProviderSheetRead>
        >(async () => ({
            info: { tmdb_id: '1698863', director: 'Synthetic Asylum' },
            movie_data: { stream_id: 1698, container_extension: 'mkv' },
        }));
        const sheet = await readTmdbCardProviderSheet(SOURCE, read);
        expect(sheet).toEqual({
            info: { tmdb_id: '1698863', director: 'Synthetic Asylum' },
        });
        expect(read).toHaveBeenCalledTimes(1);
        const [url, userAgent] = read.mock.calls[0];
        const asked = new URL(url);
        expect(asked.searchParams.get('action')).toBe('get_vod_info');
        expect(asked.searchParams.get('vod_id')).toBe('1698');
        expect(userAgent).toBe('VLC/3.0.18 LibVLC/3.0.18');
    });

    it('sends the account’s own user agent', async () => {
        const read = jest.fn<
            ReturnType<ProviderSheetRead>,
            Parameters<ProviderSheetRead>
        >(async () => ({ info: {} }));
        await readTmdbCardProviderSheet(
            { ...SOURCE, userAgent: 'Synthetic/1.0' },
            read
        );
        expect(read.mock.calls[0][1]).toBe('Synthetic/1.0');
    });

    it.each<[string, unknown]>([
        ['no sheet yet', { info: [] }],
        ['an empty answer', ''],
        ['no answer', null],
        ['an answer without info', { movie_data: {} }],
    ])('says « no info » for %s', async (_, answer) => {
        await expect(
            readTmdbCardProviderSheet(SOURCE, async () => answer)
        ).resolves.toEqual({ failed: 'no info' });
    });

    it('says why a sheet was not read, never with the account in it', async () => {
        const leaky = Object.assign(
            new Error(
                'connect ECONNREFUSED http://provider.example:8080/player_api.php?username=synthetic-user&password=synthetic-secret'
            ),
            { code: 'ECONNREFUSED' }
        );
        const answers = await Promise.all([
            readTmdbCardProviderSheet(SOURCE, async () => {
                throw new Error('HTTP 404');
            }),
            readTmdbCardProviderSheet(SOURCE, async () => {
                throw leaky;
            }),
            readTmdbCardProviderSheet(SOURCE, async () => {
                throw Object.assign(new Error(leaky.message), {
                    response: { status: 403 },
                });
            }),
            readTmdbCardProviderSheet(SOURCE, async () => {
                throw new Error(leaky.message);
            }),
        ]);
        expect(answers).toEqual([
            { failed: 'HTTP 404' },
            { failed: 'ECONNREFUSED' },
            { failed: 'HTTP 403' },
            { failed: 'unreachable' },
        ]);
        const told = JSON.stringify(answers);
        expect(told).not.toContain('synthetic-secret');
        expect(told).not.toContain('synthetic-user');
        expect(told).not.toContain('provider.example');
    });

    it('asks nothing without a source (no shown row left), nor with a broken one', async () => {
        const read = jest.fn<
            ReturnType<ProviderSheetRead>,
            Parameters<ProviderSheetRead>
        >(async () => ({ info: {} }));
        await expect(readTmdbCardProviderSheet(null, read)).resolves.toBeNull();
        await expect(
            readTmdbCardProviderSheet(undefined, read)
        ).resolves.toBeNull();
        await expect(
            readTmdbCardProviderSheet({ success: true }, read)
        ).resolves.toBeNull();
        await expect(
            readTmdbCardProviderSheet({ ...SOURCE, xtreamId: '1698' }, read)
        ).resolves.toBeNull();
        expect(read).not.toHaveBeenCalled();
    });
});
