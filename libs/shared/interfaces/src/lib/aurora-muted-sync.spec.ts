import {
    auroraMutedChanges,
    auroraMutedKey,
    auroraMutedPass,
    auroraMutedRebase,
    auroraMutedTarget,
    parseAuroraMutedList,
    parseAuroraMutedState,
    type AuroraMutedRequest,
    type AuroraMutedState,
} from './aurora-muted-sync';

const state = (
    sources: AuroraMutedState['sources'],
    extra: Partial<AuroraMutedState> = {}
): AuroraMutedState => ({
    revision: 10,
    full: false,
    known: ['acc'],
    sources,
    ...extra,
});

describe('C246 a — the ⚠ titles shared by the PC and its phone', () => {
    it('uses the checker’s key and reads its lists as it does', () => {
        expect(auroraMutedKey('pc-1', 'live')).toBe(
            'aurora-muted-titles-pc-1-live'
        );
        expect(parseAuroraMutedList('[3,1,3,-2,0,1.5,"7",2]')).toEqual([
            3, 1, 2,
        ]);
        expect(parseAuroraMutedList('{"a":1}')).toEqual([]);
        expect(parseAuroraMutedList('not json')).toEqual([]);
        expect(parseAuroraMutedList(null)).toEqual([]);
    });

    it('sends what was added and what left since the last pass', () => {
        expect(
            auroraMutedChanges(
                { acc: { live: [1, 2, 4], vod: [9] }, other: { vod: [5] } },
                { acc: { live: [1, 2, 3], vod: [9] } },
                ['acc']
            )
        ).toEqual({ acc: { live: { 4: true, 3: false } } });
        expect(
            auroraMutedChanges({ acc: { live: [1] } }, { acc: { live: [1] } }, [
                'acc',
            ])
        ).toEqual({});
    });

    it('takes the server’s entries: kept titles keep their order, new ones follow by time', () => {
        const answer = state({
            acc: {
                live: {
                    2: [0, 5, 7],
                    8: [1, 9, 9],
                    6: [1, 3, 8],
                    1: [1, 1, 2],
                },
            },
        });
        expect(auroraMutedTarget([1, 2, 3], answer, 'acc', 'live')).toEqual([
            1, 3, 6, 8,
        ]);
        // A full answer is the whole truth: 3, unknown to it, leaves.
        expect(
            auroraMutedTarget(
                [1, 2, 3],
                { ...answer, full: true },
                'acc',
                'live'
            )
        ).toEqual([1, 6, 8]);
    });

    it('keeps what the checker changed while the pass was away, and the cap', () => {
        // read [1,2,3]; target drops 2, adds 9; meanwhile the checker
        // dropped 3 and added 4.
        expect(auroraMutedRebase([1, 3, 9], [1, 2, 3], [1, 2, 4])).toEqual([
            1, 9, 4,
        ]);
        // A title the server just sent is not in the page yet: it comes in.
        expect(auroraMutedRebase([1, 9], [1], [1])).toEqual([1, 9]);
        expect(auroraMutedRebase([1, 2, 3, 4], [], [], 3)).toEqual([2, 3, 4]);
    });

    it('refuses an answer that is not one', () => {
        expect(parseAuroraMutedState(null)).toBeNull();
        expect(
            parseAuroraMutedState({ revision: 1, full: false, known: ['a'] })
        ).toBeNull();
        expect(
            parseAuroraMutedState(state({ acc: { live: { 0: [1, 1, 1] } } }))
        ).toBeNull();
        expect(
            parseAuroraMutedState(
                state({ acc: { live: { 5: [2, 1, 1] as never } } })
            )
        ).toBeNull();
        const good = state({ acc: { vod: { 5: [1, 1, 1] } } });
        expect(parseAuroraMutedState(good)).toEqual(good);
    });

    describe('a pass', () => {
        function fakeServer() {
            let revision = 0;
            const entries = new Map<string, [0 | 1, number, number]>();
            const answer = (since: number): AuroraMutedState => {
                const sources: AuroraMutedState['sources'] = {};
                for (const [key, entry] of entries) {
                    if (entry[2] <= since) continue;
                    const [acc, kind, id] = key.split('/');
                    const byKind = (sources[acc] ??= {});
                    (byKind[kind as 'live'] ??= {})[id] = entry;
                }
                return { revision, full: false, known: ['acc'], sources };
            };
            return {
                set(id: number, muted: boolean, kind = 'live') {
                    entries.set(`acc/${kind}/${id}`, [
                        muted ? 1 : 0,
                        revision + 1,
                        ++revision,
                    ]);
                },
                read: async (since: number) => answer(since),
                apply: async (request: AuroraMutedRequest) => {
                    for (const [acc, kinds] of Object.entries(request.sources))
                        for (const [kind, ids] of Object.entries(kinds))
                            for (const [id, muted] of Object.entries(ids ?? {}))
                                if (
                                    entries.get(`${acc}/${kind}/${id}`)?.[0] !==
                                    (muted ? 1 : 0)
                                )
                                    entries.set(`${acc}/${kind}/${id}`, [
                                        muted ? 1 : 0,
                                        revision + 1,
                                        ++revision,
                                    ]);
                    return answer(request.since);
                },
            };
        }
        function device(server: ReturnType<typeof fakeServer>) {
            const lists = new Map<string, number[]>();
            let memory:
                Awaited<ReturnType<typeof auroraMutedPass>>['memory'] | null =
                null;
            return {
                lists,
                pass: async () => {
                    const result = await auroraMutedPass({
                        read: server.read,
                        apply: server.apply,
                        sources: null,
                        readLocal: async (sources) =>
                            Object.fromEntries(
                                sources.map((acc) => [
                                    acc,
                                    { live: lists.get(acc) ?? [] },
                                ])
                            ),
                        writeLocal: async (writes) => {
                            for (const write of writes)
                                if (write.kind === 'live')
                                    lists.set(
                                        write.sourceId,
                                        auroraMutedRebase(
                                            write.target,
                                            write.read,
                                            lists.get(write.sourceId) ?? []
                                        )
                                    );
                            return writes.length;
                        },
                        memory,
                    });
                    memory = result.memory;
                    return result;
                },
            };
        }

        it('the first pass takes the server’s word and sends only what it never saw', async () => {
            const server = fakeServer();
            server.set(7, false); // 7 answered again, on the PC
            server.set(3, true);
            const phone = device(server);
            phone.lists.set('acc', [7, 8]);
            const first = await phone.pass();
            expect(first.sent).toBe(1); // 8 only
            expect(phone.lists.get('acc')).toEqual([8, 3]);
        });

        it('a title leaves every device when it answers again — not an union', async () => {
            const server = fakeServer();
            const pc = device(server);
            const phone = device(server);
            pc.lists.set('acc', [11, 12]);
            await pc.pass();
            await phone.pass();
            expect(phone.lists.get('acc')).toEqual([11, 12]);
            pc.lists.set('acc', [12]); // 11 answers again on the PC
            await pc.pass();
            await phone.pass();
            expect(phone.lists.get('acc')).toEqual([12]);
            // And back: the phone's change reaches the PC.
            phone.lists.set('acc', [12, 40]);
            expect((await phone.pass()).sent).toBe(1);
            await pc.pass();
            expect(pc.lists.get('acc')).toEqual([12, 40]);
            // Nothing new: nothing sent, nothing moves.
            expect((await pc.pass()).sent).toBe(0);
            expect(pc.lists.get('acc')).toEqual([12, 40]);
        });
    });
});
