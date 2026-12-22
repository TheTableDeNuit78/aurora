import {
    AURORA_HOME_HIDDEN_CAP,
    auroraHomeHiddenAdd,
    auroraHomeHiddenMark,
    auroraHomeHiddenMarksOf,
    auroraHomeHiddenPass,
    auroraHomeHiddenSecond,
    auroraHomeHiddenTitle,
    auroraHomeHiddenWrite,
    parseAuroraHomeHiddenMark,
    parseAuroraHomeHiddenState,
    parseAuroraHomeHiddenStore,
    type AuroraHomeHiddenMarks,
    type AuroraHomeHiddenMemory,
    type AuroraHomeHiddenRequest,
    type AuroraHomeHiddenState,
} from './aurora-home-hidden-sync';

const T1 = 1_776_765_600; // 2026-04-21T10:00:00Z, in seconds
/** A mark of before: a row of this device only (C137 b). */
const OLD = JSON.stringify([
    'm3u',
    'm3u-1',
    'live',
    'u1',
    '2026-04-21T08:00:00.000Z',
]);

/** The server's contract, in memory: per title, the newest second wins. */
function fakeServer(known = ['acc']) {
    let revision = 0;
    const entries = new Map<string, [number, number]>();
    const applies: AuroraHomeHiddenRequest[] = [];
    const reads: number[] = [];
    const answer = (since: number): AuroraHomeHiddenState => {
        const sources: AuroraHomeHiddenState['sources'] = {};
        for (const [key, entry] of entries) {
            if (entry[1] <= since) continue;
            const [source, title] = key.split('/');
            (sources[source] ??= {})[title] = entry;
        }
        return { revision, full: false, known, sources };
    };
    const set = (key: string, second: number) => {
        if ((entries.get(key)?.[0] ?? 0) >= second) return;
        entries.set(key, [second, ++revision]);
    };
    return {
        set,
        reads,
        applies,
        read: async (since: number) => {
            reads.push(since);
            return answer(since);
        },
        apply: async (body: AuroraHomeHiddenRequest) => {
            applies.push(body);
            for (const [source, titles] of Object.entries(body.sources))
                for (const [title, second] of Object.entries(titles))
                    set(`${source}/${title}`, second);
            return answer(body.since);
        },
    };
}

/** A device's list, and one pass of it. */
function device(list: string[] = []) {
    let raw: string | null = JSON.stringify(list);
    const writeLocal = jest.fn(async (incoming: AuroraHomeHiddenMarks) => {
        const { next, added } = auroraHomeHiddenWrite(raw, incoming);
        if (next !== null) raw = next;
        return added;
    });
    return {
        writeLocal,
        list: () => parseAuroraHomeHiddenStore(raw),
        hide: (account: string, title: string, second: number) =>
            (raw = JSON.stringify([
                ...parseAuroraHomeHiddenStore(raw),
                auroraHomeHiddenMark(account, title, second),
            ])),
        pass: (
            server: ReturnType<typeof fakeServer>,
            memory: AuroraHomeHiddenMemory | null,
            sources: string[] | null = null
        ) =>
            auroraHomeHiddenPass({
                read: server.read,
                apply: server.apply,
                sources,
                readLocal: async (ids) => {
                    const all = auroraHomeHiddenMarksOf(
                        parseAuroraHomeHiddenStore(raw)
                    );
                    const mine: AuroraHomeHiddenMarks = Object.create(null);
                    for (const id of ids) if (all[id]) mine[id] = all[id];
                    return mine;
                },
                writeLocal,
                memory,
            }),
    };
}

describe('C277 b1 — « Retirer de ton accueil », the shared format', () => {
    it('the same view of the PC and of the phone gives the same title and second', () => {
        // The PC: a number, ISO or SQLite's UTC; the phone: a string, ms.
        const pc = [
            auroraHomeHiddenTitle('series', 501),
            auroraHomeHiddenSecond('2026-04-21T10:00:00.000Z'),
            auroraHomeHiddenSecond('2026-04-21 10:00:00'),
        ];
        const phone = [
            auroraHomeHiddenTitle('series', '501'),
            auroraHomeHiddenSecond('2026-04-21T10:00:00.900Z'),
            auroraHomeHiddenSecond(1_776_765_600_900),
        ];
        expect(pc).toEqual(['series:501', T1, T1]);
        expect(phone).toEqual(['series:501', T1, T1]);
        expect(auroraHomeHiddenSecond(T1)).toBe(T1);
        for (const [kind, id] of [
            ['film', 501],
            ['movie', 0],
            ['movie', '0501'],
            ['movie', 'abc'],
            ['movie', null],
            ['movie', 5.5],
        ] as const)
            expect(auroraHomeHiddenTitle(kind, id)).toBeNull();
        for (const date of [null, '', 'never', undefined])
            expect(auroraHomeHiddenSecond(date)).toBeNull();
    });

    it('a shared mark reads back; a mark of before is not one', () => {
        const mark = auroraHomeHiddenMark('acc', 'movie:7', T1);
        expect(parseAuroraHomeHiddenMark(mark)).toEqual({
            account: 'acc',
            title: 'movie:7',
            second: T1,
        });
        for (const other of [
            OLD,
            'not json',
            JSON.stringify(['shared', 'acc', 'film:7', T1]),
            JSON.stringify(['shared', 'acc', 'movie:7', 0]),
            JSON.stringify(['shared', 'acc', 'movie:7']),
        ])
            expect(parseAuroraHomeHiddenMark(other)).toBeNull();
    });

    it('a list reads as its strings, each once, in order; anything else as none', () => {
        const mark = auroraHomeHiddenMark('acc', 'movie:7', T1);
        expect(
            parseAuroraHomeHiddenStore(JSON.stringify([OLD, 4, mark, OLD]))
        ).toEqual([OLD, mark]);
        for (const raw of [null, undefined, '', '{', '{}', '"x"'])
            expect(parseAuroraHomeHiddenStore(raw)).toEqual([]);
    });

    it('per title, the latest second hidden; marks of before left aside', () => {
        expect(
            auroraHomeHiddenMarksOf([
                OLD,
                auroraHomeHiddenMark('acc', 'movie:7', T1 + 9),
                auroraHomeHiddenMark('acc', 'movie:7', T1),
                auroraHomeHiddenMark('other', 'live:3', T1),
            ])
        ).toEqual({
            acc: { 'movie:7': T1 + 9 },
            other: { 'live:3': T1 },
        });
    });

    it('adding: a later view replaces the mark at the end, an earlier or the same one changes nothing, the cap keeps the latest', () => {
        const a = auroraHomeHiddenMark('acc', 'movie:1', T1);
        const b = auroraHomeHiddenMark('acc', 'movie:2', T1 + 1);
        const later = auroraHomeHiddenAdd([a, OLD, b], {
            acc: { 'movie:1': T1 + 5, 'movie:2': T1 + 1 },
        });
        expect(later).toEqual({
            store: [OLD, b, auroraHomeHiddenMark('acc', 'movie:1', T1 + 5)],
            added: 1,
        });
        expect(
            auroraHomeHiddenAdd([a], { acc: { 'movie:1': T1 - 5 } })
        ).toEqual({ store: [a], added: 0 });
        expect(
            auroraHomeHiddenWrite(JSON.stringify([a]), {
                acc: { 'movie:1': T1 },
            })
        ).toEqual({ next: null, added: 0 });

        const capped = auroraHomeHiddenAdd(
            [OLD, a],
            { acc: { 'movie:9': T1 + 9, 'movie:8': T1 + 8 } },
            3
        );
        expect(capped.store).toEqual([
            a,
            auroraHomeHiddenMark('acc', 'movie:8', T1 + 8),
            auroraHomeHiddenMark('acc', 'movie:9', T1 + 9),
        ]);
        expect(AURORA_HOME_HIDDEN_CAP).toBe(2000);
    });

    it('reads a server answer, and refuses what is not one', () => {
        const state: AuroraHomeHiddenState = {
            revision: 4,
            full: false,
            known: ['acc'],
            sources: { acc: { 'movie:7': [T1, 4] } },
        };
        expect(parseAuroraHomeHiddenState(state)).toEqual(state);
        for (const body of [null, 'x', {}, { ...state, revision: -1 }])
            expect(parseAuroraHomeHiddenState(body)).toBeNull();
    });

    it('a first pass reads everything, takes the server’s marks and sends only its later ones', async () => {
        const server = fakeServer();
        server.set('acc/movie:1', T1);
        server.set('acc/movie:2', T1 + 10);
        const phone = device([
            OLD,
            auroraHomeHiddenMark('acc', 'movie:2', T1 + 10),
            auroraHomeHiddenMark('acc', 'series:3', T1 + 20),
        ]);

        const first = await phone.pass(server, null);

        expect(server.reads[0]).toBe(0);
        expect(server.applies.map(({ sources }) => sources)).toEqual([
            { acc: { 'series:3': T1 + 20 } },
        ]);
        expect(first).toMatchObject({ sent: 1, written: 1 });
        expect(phone.list()).toEqual([
            OLD,
            auroraHomeHiddenMark('acc', 'movie:2', T1 + 10),
            auroraHomeHiddenMark('acc', 'series:3', T1 + 20),
            auroraHomeHiddenMark('acc', 'movie:1', T1),
        ]);
        expect(first.memory).toMatchObject({
            revision: 3,
            known: ['acc'],
            marks: {
                acc: {
                    'movie:1': T1,
                    'movie:2': T1 + 10,
                    'series:3': T1 + 20,
                },
            },
        });

        // In step: only what changed since is asked, nothing is written.
        phone.writeLocal.mockClear();
        const next = await phone.pass(server, first.memory);
        expect(server.reads.slice(-1)).toEqual([3]);
        expect(next).toMatchObject({ sent: 0, written: 0 });
        expect(phone.writeLocal).not.toHaveBeenCalled();
    });

    it('an earlier second from the server never lowers this device’s mark', async () => {
        const server = fakeServer();
        const pc = device([auroraHomeHiddenMark('acc', 'live:4', T1 + 30)]);
        const first = await pc.pass(server, null);
        // A server that holds an earlier view of the same title.
        const behind = fakeServer();
        behind.set('acc/live:4', T1);
        const pass = await pc.pass(behind, null);
        expect(pass.written).toBe(0);
        expect(pc.list()).toEqual([
            auroraHomeHiddenMark('acc', 'live:4', T1 + 30),
        ]);
        expect(behind.applies.map(({ sources }) => sources)).toEqual([
            { acc: { 'live:4': T1 + 30 } },
        ]);
        expect(first.sent).toBe(1);
    });

    it('a failed pass answers no memory and writes nothing', async () => {
        const server = fakeServer();
        server.set('acc/movie:1', T1);
        const phone = device([auroraHomeHiddenMark('acc', 'movie:5', T1)]);
        const failing = {
            ...server,
            apply: async () => {
                throw new Error('offline');
            },
        };
        await expect(phone.pass(failing, null)).rejects.toThrow('offline');
        expect(phone.writeLocal).not.toHaveBeenCalled();
        expect(phone.list()).toEqual([
            auroraHomeHiddenMark('acc', 'movie:5', T1),
        ]);
    });

    it('an account the server does not know is neither sent nor written', async () => {
        const server = fakeServer(['acc']);
        const pc = device([auroraHomeHiddenMark('gone', 'movie:5', T1)]);
        const pass = await pc.pass(server, null, ['acc', 'gone']);
        expect(server.applies).toEqual([]);
        expect(pass.memory.known).toEqual(['acc']);
        expect(Object.keys(pass.memory.marks)).toEqual(['acc']);
    });
});
