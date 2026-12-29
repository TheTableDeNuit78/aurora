import { signal } from '@angular/core';
import type {
    EpgProgram,
    ProgrammeSearchHit,
} from '@iptvnator/shared/interfaces';
import { eachRowItsLine } from './live-lines.test-fixture';
import {
    searchXtreamGuide,
    type XtreamGuideSearch,
} from './xtream-guide-programme-search';
import type { XtreamLiveChannelItem } from './xtream-live-channel-navigation.service';

// Idea 57, its other half: « La recherche du Guide TV y gagnerait aussi : elle
// demande aujourd'hui chaque chaîne à ton fournisseur, une par une ».
describe('the programme search of an account guide', () => {
    const channel = (
        xtream_id: number,
        category_id: number,
        title = `Channel ${xtream_id}`
    ): XtreamLiveChannelItem => ({
        id: xtream_id,
        xtream_id,
        category_id,
        title,
        epg_channel_id: `guide.${xtream_id}`,
    });
    const at = (hour: number) =>
        new Date(Date.UTC(2026, 11, 23, hour)).toISOString();
    const program = (
        hour: number,
        desc: string | null = 'Told.',
        title = 'Koh-Lanta'
    ): EpgProgram => ({
        title,
        desc,
        start: at(hour),
        stop: at(hour + 1),
        channel: 'provider',
        category: null,
        startTimestamp: Date.parse(at(hour)) / 1000,
        stopTimestamp: Date.parse(at(hour + 1)) / 1000,
    });
    /** What the guide on the PC answers: the programme, on these channels. */
    const answer = (
        hour: number,
        channels: readonly XtreamLiveChannelItem[],
        description: string | null = 'Told.'
    ): ProgrammeSearchHit => ({
        title: 'Koh-Lanta',
        description,
        start: at(hour),
        stop: at(hour + 1),
        channels: channels.map(({ xtream_id, category_id, title }) => ({
            xtreamId: xtream_id,
            categoryId: Number(category_id),
            title: title ?? '',
            posterUrl: null,
        })),
    });

    const looked = [channel(1, 7), channel(2, 7)];
    const others = [channel(3, 8), channel(4, 8)];
    const nowMs = Date.parse(at(20));
    const dbSearchProgrammes = jest.fn();
    const read = jest.fn<Promise<EpgProgram[]>, [XtreamLiveChannelItem]>();
    const checkCurrent = jest.fn();
    const report = jest.fn();
    let turn: XtreamGuideSearch['turn'];

    const search = (more: Partial<XtreamGuideSearch> = {}) =>
        searchXtreamGuide({
            playlistId: 'account',
            query: 'koh lanta',
            nowMs,
            scoped: looked,
            looksAtAll: false,
            items: [...looked, ...others],
            lines: eachRowItsLine(),
            reader: {
                order: () => null,
                read,
                checkCurrent,
            } as unknown as XtreamGuideSearch['reader'],
            hitOf: ({ xtream_id }, hit) => ({
                channelId: String(xtream_id),
                program: hit,
            }),
            report,
            turn,
            ...more,
        });
    /** « 1 @ 20 »: the channel, the hour. */
    const lines = (hits: Awaited<ReturnType<typeof search>>) =>
        hits.map(
            ({ channelId, program: { start } }) =>
                `${channelId} @ ${(Date.parse(start) - Date.parse(at(0))) / 3_600_000}`
        );
    const readChannels = () => read.mock.calls.map(([row]) => row.xtream_id);

    beforeEach(() => {
        turn = { reading: null };
        dbSearchProgrammes.mockReset().mockResolvedValue([]);
        read.mockReset().mockResolvedValue([]);
        checkCurrent.mockReset();
        report.mockReset();
        Object.defineProperty(window, 'electron', {
            configurable: true,
            value: { dbSearchProgrammes },
        });
    });
    afterEach(() => {
        Reflect.deleteProperty(window, 'electron');
    });

    it('asks the guide on this PC first, and the provider nothing once it filled the list', async () => {
        dbSearchProgrammes.mockResolvedValue(
            Array.from({ length: 20 }, (_, index) =>
                answer(20 + index, [looked[0]])
            )
        );
        // Full: the pause in the typing is not waited for.
        const hits = await search({ typed: new Promise(() => undefined) });

        expect(dbSearchProgrammes.mock.calls).toEqual([
            [
                {
                    playlistId: 'account',
                    term: 'koh lanta',
                    nowMs,
                    excludeHidden: true,
                    ahead: [1, 2],
                },
            ],
        ]);
        expect(hits).toHaveLength(20);
        expect(hits[0]).toEqual({
            channelId: '1',
            program: {
                title: 'Koh-Lanta',
                desc: 'Told.',
                start: at(20),
                stop: at(21),
                channel: 'guide.1',
                category: null,
                startTimestamp: Date.parse(at(20)) / 1000,
                stopTimestamp: Date.parse(at(21)) / 1000,
            },
        });
        expect(read).not.toHaveBeenCalled();
        expect(report.mock.calls).toEqual([
            [{ matches: hits, checked: 0, total: 4 }],
        ]);

        // Every channel is looked at: none goes ahead of the others.
        await search({ looksAtAll: true });
        expect(dbSearchProgrammes).toHaveBeenLastCalledWith(
            expect.objectContaining({ ahead: [] })
        );
    });

    it('shows what it found at once, then reads the channels for the rest', async () => {
        dbSearchProgrammes.mockResolvedValue([answer(21, [others[0]])]);
        read.mockImplementation(async ({ xtream_id }) =>
            xtream_id === 2 ? [program(18)] : []
        );
        const hits = await search();

        expect(lines(report.mock.calls[0][0].matches)).toEqual(['3 @ 21']);
        expect(report.mock.calls[0][0]).toMatchObject({ checked: 0, total: 4 });
        // The line already there does not move.
        expect(lines(hits)).toEqual(['3 @ 21', '2 @ 18']);
        expect(readChannels()).toEqual([1, 2, 3, 4]);
        expect(report).toHaveBeenLastCalledWith({
            matches: hits,
            checked: 4,
            total: 4,
        });
    });

    // The lock of the cause (5-GUIDE-RECHERCHE-CHAQUE-LETTRE-F1).
    it('answers from this PC while the letters are typed, and reads the channels once they pause', async () => {
        dbSearchProgrammes.mockResolvedValue([answer(21, [others[0]])]);
        const order = jest.fn(() => null);
        let pause!: () => void;
        const typed = new Promise<void>((resolve) => (pause = resolve));
        const found = search({
            typed,
            reader: { order, read, checkCurrent } as never,
        });
        await new Promise((resolve) => setTimeout(resolve));
        expect(report).toHaveBeenCalledTimes(1);
        expect(lines(report.mock.calls[0][0].matches)).toEqual(['3 @ 21']);
        expect(order).not.toHaveBeenCalled();
        expect(read).not.toHaveBeenCalled();

        pause();
        await found;
        expect(readChannels()).toEqual([1, 2, 3, 4]);

        // Another letter came with the pause: nothing is read for this one.
        read.mockClear();
        checkCurrent.mockReturnValueOnce(undefined).mockImplementation(() => {
            throw new DOMException('Given up', 'AbortError');
        });
        await expect(
            search({ typed: Promise.resolve() })
        ).rejects.toMatchObject({ name: 'AbortError' });
        expect(read).not.toHaveBeenCalled();
    });

    // Seen by the sixth window: the database answers in line and drops nothing.
    it('asks this PC one search at a time, and of the letters typed meanwhile only the last', async () => {
        let answered!: (hits: ProgrammeSearchHit[]) => void;
        dbSearchProgrammes.mockReturnValueOnce(
            new Promise((resolve) => (answered = resolve))
        );
        let typed = '';
        /** One letter more gives up the search of the one before. */
        const type = (query: string) => {
            typed = query;
            return search({
                query,
                reader: {
                    order: () => null,
                    read,
                    checkCurrent: () => {
                        if (query !== typed)
                            throw new DOMException('Given up', 'AbortError');
                    },
                } as never,
            });
        };
        const asked = () =>
            dbSearchProgrammes.mock.calls.map(([{ term }]) => term);

        const givenUp = ['ko', 'koh', 'koh l'].map((query) =>
            expect(type(query)).rejects.toMatchObject({ name: 'AbortError' })
        );
        const kept = type('koh la');
        await new Promise((resolve) => setTimeout(resolve));
        expect(asked()).toEqual(['ko']);
        answered([]);
        await Promise.all([...givenUp, kept]);
        expect(asked()).toEqual(['ko', 'koh la']);

        // One that fails leaves its place too.
        dbSearchProgrammes.mockRejectedValueOnce(new Error('locked'));
        await type('koh lan');
        await type('koh lant');
        expect(asked().slice(2)).toEqual(['koh lan', 'koh lant']);
    });

    it('never lets what is found elsewhere hide what is looked at', async () => {
        dbSearchProgrammes.mockResolvedValue(
            Array.from({ length: 20 }, (_, index) =>
                answer(20 + index, [others[0]])
            )
        );
        read.mockImplementation(async ({ xtream_id }) =>
            xtream_id === 2 ? [program(18), program(19)] : [program(50)]
        );
        const hits = await search();

        // Full: the last ones of elsewhere leave their place, the rest of the
        // account is not read.
        expect(lines(hits)).toEqual([
            ...Array.from({ length: 17 }, (_, index) => `3 @ ${20 + index}`),
            '1 @ 50',
            '2 @ 18',
            '2 @ 19',
        ]);
        expect(readChannels()).toEqual([1, 2]);
    });

    it('opens a programme on a channel looked at, not in HEVC if it can, never on one the guide does not list', async () => {
        const hevc = channel(5, 7, 'FR - ONE HEVC');
        const hd = channel(6, 7, 'FR - ONE HD');
        const elsewhere = channel(7, 8, 'FR - ONE');
        const twin = { ...hd, category_id: 9 };
        dbSearchProgrammes.mockResolvedValue([
            answer(20, [elsewhere, hevc, hd]),
            answer(21, [elsewhere, hevc]),
            answer(22, [hevc, elsewhere], 'Elsewhere only.'),
            answer(23, [twin]),
        ]);
        const hits = await search({
            scoped: [hevc, hd],
            items: [elsewhere, hevc, hd],
        });
        expect(lines(hits)).toEqual(['6 @ 20', '5 @ 21', '5 @ 22']);

        dbSearchProgrammes.mockResolvedValue([answer(20, [hevc, elsewhere])]);
        expect(
            lines(await search({ scoped: looked, items: [hevc, elsewhere] }))
        ).toEqual(['7 @ 20']);
    });

    // The guide on this PC knows every version of a channel; Direct and its
    // guide show one, which may have no guide of its own.
    it('opens the version a line shows, says a programme once and reads a channel once, one line per channel (idea 44)', async () => {
        const fhd = channel(10, 7, 'FR - CANAL+ FHD');
        const fourK = channel(11, 7, 'FR - CANAL+ 4K');
        const hevc = channel(12, 9, 'FR - CANAL+ HEVC');
        const arte = channel(20, 8, 'FR - ARTE FHD');
        const arteHd = channel(21, 8, 'FR - ARTE HD');
        const versions = [
            [fhd, fourK, hevc],
            [arte, arteHd],
        ];
        const rowsOf = <T>(row: T) =>
            versions.find((own) => own.includes(row as never)) as T[];
        const oneLine = {
            items: [fhd, fourK, hevc, arte, arteHd],
            lines: eachRowItsLine({
                oneLine: signal(true),
                linesOf: <T>() => [fhd, arte] as T[],
                rowsOf,
                lineOf: (row) => rowsOf(row)[0],
            }),
        };
        dbSearchProgrammes.mockResolvedValue([
            answer(20, [hevc, fourK]),
            // The same one, in the guide of another version.
            answer(20, [hevc], 'In other words.'),
            answer(21, [arteHd]),
        ]);
        read.mockResolvedValue([program(20, null), program(21, null)]);

        const inCategory = await search({ ...oneLine, scoped: [fhd] });
        expect(dbSearchProgrammes).toHaveBeenLastCalledWith(
            expect.objectContaining({ ahead: [10, 11, 12] })
        );
        expect(lines(inCategory)).toEqual([
            '10 @ 20',
            '20 @ 21',
            '10 @ 21',
            '20 @ 20',
        ]);
        expect(readChannels()).toEqual([10, 20]);
        expect(report.mock.calls[0][0]).toMatchObject({ total: 2 });

        // A favorite is the exact version starred, not the one its line shows.
        read.mockClear().mockResolvedValue([]);
        const favorite = await search({ ...oneLine, scoped: [fourK] });
        expect(lines(favorite)).toEqual(['11 @ 20', '20 @ 21']);
        expect(readChannels()).toEqual([11, 20]);
        // Two of them starred: the one whose guide has it.
        expect(
            lines(await search({ ...oneLine, scoped: [fhd, fourK] }))
        ).toEqual(['11 @ 20', '20 @ 21']);
    });

    it('says once a programme the channels give again', async () => {
        dbSearchProgrammes.mockResolvedValue([
            answer(20, [others[0], others[1]], null),
            answer(21, [looked[0]], 'The final.'),
        ]);
        read.mockImplementation(async ({ xtream_id }) => [
            // The channels it was found on, told in no words: the same one.
            // Elsewhere, nothing says it is.
            program(20, null),
            // Told in the same words, it is, wherever it is.
            program(21, xtream_id === 2 ? 'The final. ' : 'The final.'),
        ]);
        expect(lines(await search())).toEqual([
            '3 @ 20',
            '1 @ 21',
            '1 @ 20',
            '2 @ 20',
        ]);
    });

    it.each([
        [
            'no guide on this PC',
            () => Reflect.deleteProperty(window, 'electron'),
        ],
        [
            'a guide that fails',
            () => dbSearchProgrammes.mockRejectedValue(new Error('locked')),
        ],
        ['a word it does not hold', () => undefined],
    ])('reads the channels as before with %s', async (_, given) => {
        given();
        read.mockImplementation(async ({ xtream_id }) =>
            xtream_id === 3 ? [program(20)] : []
        );
        expect(lines(await search())).toEqual(['3 @ 20']);
        expect(readChannels()).toEqual([1, 2, 3, 4]);
        expect(report).toHaveBeenCalledTimes(4);
        expect(report.mock.calls[0][0]).toMatchObject({
            matches: [],
            checked: 1,
        });
    });

    it.each([
        ['koh lanta', [20, 22]],
        ['koh-lanta', [20, 22, 23]],
        ['KohLanta', [20, 22, 23]],
        ['l homme', [22]],
        ["l'homme", [22]],
        ['lhomme', [22]],
        ['lanta', [20, 21, 22, 23]],
    ])(
        'reads a hyphen or an apostrophe of a channel both ways: %s',
        async (query, hours) => {
            read.mockImplementation(async ({ xtream_id }) =>
                xtream_id === 3
                    ? [
                          program(20),
                          program(21, null, 'Lanta'),
                          program(
                              22,
                              'With « L’homme » and Koh-Lanta.',
                              'Quiz'
                          ),
                          program(23, null, 'KohLanta VIP'),
                      ]
                    : []
            );
            expect(lines(await search({ query }))).toEqual(
                hours.map((hour) => `3 @ ${hour}`)
            );
        }
    );

    it('drops an answer that comes once the search is given up', async () => {
        dbSearchProgrammes.mockResolvedValue([answer(20, [looked[0]])]);
        checkCurrent.mockImplementation(() => {
            throw new DOMException('Given up', 'AbortError');
        });
        await expect(search()).rejects.toMatchObject({ name: 'AbortError' });
        expect(report).not.toHaveBeenCalled();
        expect(read).not.toHaveBeenCalled();
    });
});
