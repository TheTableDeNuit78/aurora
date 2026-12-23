const getDatabase = jest.fn();

jest.mock('electron', () => ({
    ipcMain: {
        handle: jest.fn(),
    },
}));

jest.mock('../../database/connection', () => ({
    getDatabase: (...args: unknown[]) => getDatabase(...args),
}));

function getRegisteredChannels(): string[] {
    const { ipcMain } = jest.requireMock('electron') as {
        ipcMain: { handle: jest.Mock };
    };
    return (
        ipcMain.handle.mock.calls as Array<
            [string, (...args: unknown[]) => unknown]
        >
    ).map(([registeredChannel]) => registeredChannel);
}

function getIpcMainHandler(channel: string): (...args: unknown[]) => unknown {
    const { ipcMain } = jest.requireMock('electron') as {
        ipcMain: { handle: jest.Mock };
    };
    const calls = ipcMain.handle.mock.calls as Array<
        [string, (...args: unknown[]) => unknown]
    >;
    const match = calls.find(
        ([registeredChannel]) => registeredChannel === channel
    );

    if (!match) {
        throw new Error(`Missing ipcMain handler for ${channel}`);
    }

    return match[1];
}

describe('epg-db.events', () => {
    let consoleErrorSpy: jest.SpyInstance;

    beforeEach(async () => {
        jest.resetModules();
        getDatabase.mockReset();
        const { ipcMain } = jest.requireMock('electron') as {
            ipcMain: { handle: jest.Mock };
        };
        ipcMain.handle.mockClear();
        consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation();

        await import('./epg-db.events');
    });

    afterEach(() => {
        consoleErrorSpy.mockRestore();
    });

    it('registers only the programme-search channel', () => {
        // Every other EPG persistence/lookup path lives in the EPG worker and
        // epg-query.service.ts; the removed EPG_DB_* handlers must not return.
        expect(getRegisteredChannels()).toEqual(['EPG_DB_SEARCH_PROGRAMS']);
    });

    it('returns an empty result for a blank search term without querying', async () => {
        const all = jest.fn();
        getDatabase.mockResolvedValue({ all });

        await expect(
            getIpcMainHandler('EPG_DB_SEARCH_PROGRAMS')({}, '   ')
        ).resolves.toEqual([]);

        expect(all).not.toHaveBeenCalled();
    });

    it('asks the word index for the trimmed term, and maps what it gives', async () => {
        const rows = [
            {
                channel_id: 'nhk.jp',
                start: '2026-09-06T16:00:00.000Z',
                stop: '2026-09-06T16:30:00.000Z',
                title: 'News',
                description: 'Evening bulletin',
                category: 'news',
                icon_url: 'https://x/icon.png',
                rating: null,
                episode_num: 'S1E2',
                channel_name: 'NHK',
            },
        ];
        const all = jest.fn().mockResolvedValueOnce(rows).mockResolvedValue([]);
        getDatabase.mockResolvedValue({ all });

        // Raw snake_case columns become the public `EpgProgram` shape.
        await expect(
            getIpcMainHandler('EPG_DB_SEARCH_PROGRAMS')({}, '  news  ', 25)
        ).resolves.toEqual([
            {
                start: '2026-09-06T16:00:00.000Z',
                stop: '2026-09-06T16:30:00.000Z',
                channel: 'nhk.jp',
                title: 'News',
                desc: 'Evening bulletin',
                category: 'news',
                iconUrl: 'https://x/icon.png',
                rating: null,
                episodeNum: 'S1E2',
                channelName: 'NHK',
            },
        ]);

        // Those to come, then those over, in the places left.
        expect(all).toHaveBeenCalledTimes(2);
        const [toCome, over] = all.mock.calls.map(([query]) =>
            JSON.stringify(query)
        );
        expect(toCome).toContain(JSON.stringify('"news" *').slice(1, -1));
        expect(over).toContain(JSON.stringify('"news" *').slice(1, -1));
        const placesOf = ([query]: unknown[]) =>
            (query as { queryChunks: unknown[] }).queryChunks.find(
                (chunk) => typeof chunk === 'number'
            );
        expect(all.mock.calls.map(placesOf)).toEqual([25, 24]);
    });

    it('stops reading the guide whole once another search is asked for', async () => {
        const slices: string[] = [];
        const all = jest.fn(async (query: unknown) => {
            const text = JSON.stringify(query);
            if (text.includes('max(id)')) return [{ first: 1, last: 20_000 }];
            if (text.includes('LIKE')) slices.push(text);
            return [];
        });
        getDatabase.mockResolvedValue({ all });
        const search = getIpcMainHandler('EPG_DB_SEARCH_PROGRAMS');

        const [first, second] = await Promise.all([
            search({}, 'nault'),
            search({}, 'enault'),
        ]);
        expect([first, second]).toEqual([[], []]);
        expect(slices.filter((text) => text.includes('%nault%'))).toEqual([]);
        expect(slices.filter((text) => text.includes('%enault%'))).toHaveLength(
            4
        );
    });
});
