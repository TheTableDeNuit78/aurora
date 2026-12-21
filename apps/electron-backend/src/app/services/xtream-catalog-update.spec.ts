import type { XtreamCatalogSyncResult } from '@iptvnator/shared/interfaces';
import {
    updateXtreamCatalog,
    XtreamListAnswerError,
    type XtreamCatalogUpdateDeps,
} from './xtream-catalog-update';

jest.mock('../util/validated-axios', () => ({
    requestWithValidatedRedirects: jest.fn(),
}));
jest.mock('./database-worker-client', () => ({
    databaseWorkerClient: { request: jest.fn() },
}));

const applied: XtreamCatalogSyncResult = {
    success: true,
    applied: true,
    added: 1,
    updated: 0,
    removed: 0,
    categoriesAdded: 0,
    categoriesRenamed: 0,
    categoriesRemoved: 0,
};
const request = {
    playlistId: 'p',
    types: ['movie', 'series'] as Array<'live' | 'movie' | 'series'>,
    url: 'http://principal.invalid:8080',
    fallbackUrls: ['http://backup.invalid:8080'],
    username: 'user',
    password: 'secret-pass',
};
const bytes = (text: string) => new TextEncoder().encode(text);

function deps(
    answer: (host: string, action: string) => Uint8Array | Error
): XtreamCatalogUpdateDeps & { calls: string[]; logs: string[] } {
    const calls: string[] = [];
    const logs: string[] = [];
    return {
        calls,
        logs,
        readList: jest.fn(async (url: string) => {
            const parsed = new URL(url);
            const action = parsed.searchParams.get('action') ?? '';
            calls.push(`read ${parsed.hostname} ${action}`);
            const result = answer(parsed.hostname, action);
            if (result instanceof Error) throw result;
            return result;
        }),
        sync: jest.fn(async (_playlistId, type) => {
            calls.push(`sync ${type}`);
            return applied;
        }),
        log: (message) => logs.push(message),
    };
}

describe('updateXtreamCatalog (R5)', () => {
    it('asks every list before anything changes, in the order of the types', async () => {
        const fake = deps(() => bytes('[]'));
        const outcome = await updateXtreamCatalog(request, fake);
        expect(fake.calls).toEqual([
            'read principal.invalid get_vod_categories',
            'read principal.invalid get_vod_streams',
            'read principal.invalid get_series_categories',
            'read principal.invalid get_series',
            'sync movie',
            'sync series',
        ]);
        expect(outcome).toEqual({
            types: [
                { type: 'movie', downloaded: true, ...applied },
                { type: 'series', downloaded: true, ...applied },
            ],
        });
    });

    it('lifts the shrink guard only for the catalogs Hugo accepted (C221 c)', async () => {
        const fake = deps(() => bytes('[]'));
        await updateXtreamCatalog(
            { ...request, acceptShrunk: ['movie'] },
            fake
        );
        await updateXtreamCatalog(request, fake);
        expect(
            (fake.sync as jest.Mock).mock.calls.map(([, type, , , accept]) => [
                type,
                accept,
            ])
        ).toEqual([
            ['movie', true],
            ['series', false],
            ['movie', false],
            ['series', false],
        ]);
    });

    it('keeps a catalog whose list fails and still updates the others', async () => {
        const fake = deps((_host, action) =>
            action === 'get_vod_streams'
                ? new XtreamListAnswerError(403)
                : bytes('[]')
        );
        const outcome = await updateXtreamCatalog(request, fake);
        expect(outcome.types).toEqual([
            { type: 'movie', downloaded: false },
            expect.objectContaining({ type: 'series', downloaded: true }),
        ]);
        // An answer about the account: the backup is not asked.
        expect(fake.calls.some((call) => call.includes('backup'))).toBe(false);
        expect(fake.calls).not.toContain('sync movie');
    });

    it('passes to the backup when the principal does not answer, and stays there', async () => {
        const silent = Object.assign(new Error('connect'), {
            code: 'ECONNREFUSED',
        });
        const fake = deps((host) =>
            host === 'principal.invalid' ? silent : bytes('[]')
        );
        const outcome = await updateXtreamCatalog(request, fake);
        expect(fake.calls.filter((call) => call.startsWith('read'))).toEqual([
            'read principal.invalid get_vod_categories',
            'read backup.invalid get_vod_categories',
            'read backup.invalid get_vod_streams',
            'read backup.invalid get_series_categories',
            'read backup.invalid get_series',
        ]);
        expect(outcome.servedBy).toBe('http://backup.invalid:8080');
        expect(outcome.types.every((type) => type.downloaded)).toBe(true);
    });

    it('stops asking once every address is silent, and logs no password', async () => {
        const silent = Object.assign(
            new Error('http://x/?password=secret-pass'),
            {
                code: 'ETIMEDOUT',
            }
        );
        const fake = deps(() => silent);
        const outcome = await updateXtreamCatalog(
            { ...request, types: ['live', 'movie', 'series'] },
            fake
        );
        expect(fake.calls).toEqual([
            'read principal.invalid get_live_categories',
            'read backup.invalid get_live_categories',
        ]);
        expect(outcome.types).toEqual([
            { type: 'live', downloaded: false },
            { type: 'movie', downloaded: false },
            { type: 'series', downloaded: false },
        ]);
        expect(fake.sync).not.toHaveBeenCalled();
        expect(fake.logs.join('\n')).not.toContain('secret-pass');
        expect(fake.logs.join('\n')).toContain('ETIMEDOUT');
    });
});
