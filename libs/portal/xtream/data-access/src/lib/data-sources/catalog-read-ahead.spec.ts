import { CatalogReadAhead } from './catalog-read-ahead';

describe('the lists read ahead of a first visit', () => {
    let revision: number | null;
    let ahead: CatalogReadAhead;

    beforeEach(() => {
        revision = 7;
        ahead = new CatalogReadAhead(async () => revision);
    });

    const start = (key: string, read: () => Promise<unknown[]>) =>
        ahead.start([{ key, read }]);

    it('gives the list once, then lets it go', async () => {
        await start('a:movie', async () => ['film']);
        expect(await ahead.take('a:movie')).toEqual(['film']);
        expect(await ahead.take('a:movie')).toBeUndefined();
    });

    it('gives nothing for another account or type', async () => {
        await start('a:movie', async () => ['film']);
        expect(await ahead.take('b:movie')).toBeUndefined();
        expect(await ahead.take('a:series')).toBeUndefined();
    });

    it('reads no more what a visit took, until its account is left', async () => {
        const read = jest.fn(async () => ['film']);
        await ahead.take('a:movie');
        await start('a:movie', read);
        ahead.forget('b');
        await start('a:movie', read);
        expect(read).not.toHaveBeenCalled();
        ahead.forget('a');
        await start('a:movie', read);
        expect(read).toHaveBeenCalledTimes(1);
        expect(await ahead.take('a:movie')).toEqual(['film']);
    });

    it('reads again only a list the catalog changed', async () => {
        const read = jest.fn(async () => [`film ${revision}`]);
        await start('a:movie', read);
        await start('a:movie', read);
        expect(read).toHaveBeenCalledTimes(1);
        revision = 8;
        await start('a:movie', read);
        expect(read).toHaveBeenCalledTimes(2);
        expect(await ahead.take('a:movie')).toEqual(['film 8']);
    });

    it('reads again a list whose read failed', async () => {
        const read = jest
            .fn<Promise<unknown[]>, []>()
            .mockRejectedValueOnce(new Error('the database is busy'))
            .mockResolvedValue(['film']);
        await start('a:movie', read);
        await start('a:movie', read);
        expect(await ahead.take('a:movie')).toEqual(['film']);
    });

    it('gives a click in the middle the lists still to come', async () => {
        let answer: (rows: string[]) => void = () => undefined;
        const films = jest.fn(async () => ['film']);
        const started = ahead.start([
            {
                key: 'a:categories',
                read: () =>
                    new Promise<string[]>((resolve) => (answer = resolve)),
            },
            { key: 'a:movie', read: films },
        ]);
        const taken = Promise.all([
            ahead.take('a:categories'),
            ahead.take('a:movie'),
        ]);
        for (let turn = 0; turn < 6; turn++) await Promise.resolve();
        expect(films).not.toHaveBeenCalled();
        answer(['category']);
        await started;
        expect(await taken).toEqual([['category'], ['film']]);
        expect(films).toHaveBeenCalledTimes(1);
    });

    it('drops the list when the catalog changed since', async () => {
        await start('a:movie', async () => ['old film']);
        revision = 8;
        expect(await ahead.take('a:movie')).toBeUndefined();
    });

    it('drops the list while an import runs', async () => {
        await start('a:movie', async () => ['old film']);
        revision = null;
        expect(await ahead.take('a:movie')).toBeUndefined();
    });

    it('reads nothing ahead while an import runs', async () => {
        revision = null;
        const read = jest.fn(async () => ['half a catalog']);
        await start('a:movie', read);
        expect(read).not.toHaveBeenCalled();
        revision = 7;
        expect(await ahead.take('a:movie')).toBeUndefined();
    });

    it('sees a change that lands while the click waits for the rows', async () => {
        let answer: (rows: string[]) => void = () => undefined;
        const started = start(
            'a:movie',
            () => new Promise<string[]>((resolve) => (answer = resolve))
        );
        for (let turn = 0; turn < 6; turn++) await Promise.resolve();
        const taken = ahead.take('a:movie');
        revision = 8;
        answer(['old film']);
        await started;
        expect(await taken).toBeUndefined();
    });

    it('leaves a failed read to the usual one', async () => {
        await start('a:movie', async () => {
            throw new Error('the database is busy');
        });
        expect(await ahead.take('a:movie')).toBeUndefined();
    });
});
