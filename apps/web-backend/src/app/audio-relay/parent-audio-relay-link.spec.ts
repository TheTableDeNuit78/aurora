import type { HostedServerWorkerMessage } from '@iptvnator/shared/interfaces';
import { createParentAudioRelayLink } from './parent-audio-relay-link';

describe('createParentAudioRelayLink (C329 a)', () => {
    it("numbers each request, and gives each its own answer from the PC's channel", async () => {
        const posted: HostedServerWorkerMessage[] = [];
        const link = createParentAudioRelayLink((message) =>
            posted.push(message)
        );

        const first = link.ask({ kind: 'close', token: 'a' });
        const second = link.ask({
            kind: 'subtitles',
            token: 'b',
            after: 3,
        });

        expect(posted).toEqual([
            { audioRelayRequest: { id: 1, kind: 'close', token: 'a' } },
            {
                audioRelayRequest: {
                    id: 2,
                    kind: 'subtitles',
                    token: 'b',
                    after: 3,
                },
            },
        ]);
        expect(
            link.receive({
                audioRelayAnswer: { id: 2, kind: 'subtitles', update: null },
            })
        ).toBe(true);
        expect(link.receive({ audioRelayAnswer: { id: 1, kind: 'close' } })).toBe(
            true
        );
        await expect(second).resolves.toEqual({
            id: 2,
            kind: 'subtitles',
            update: null,
        });
        await expect(first).resolves.toEqual({ id: 1, kind: 'close' });
    });

    it.each([['stop'], [{ changed: '/v1/sources/a' }], [null], [42]])(
        'leaves the other messages of the PC alone (%p)',
        (message) => {
            const link = createParentAudioRelayLink(() => undefined);
            expect(link.receive(message)).toBe(false);
        }
    );

    it('gives null when the PC does not answer in time: the phone plays the file as it is', async () => {
        const link = createParentAudioRelayLink(() => undefined, 20);

        await expect(
            link.ask({ kind: 'close', token: 'a' })
        ).resolves.toBeNull();
        // A late answer finds nobody, and throws nothing.
        expect(link.receive({ audioRelayAnswer: { id: 1, kind: 'close' } })).toBe(
            true
        );
    });

    it("waits an ask's own time when it gives one (C510 B: a probe may pass the link's)", async () => {
        jest.useFakeTimers();
        try {
            const link = createParentAudioRelayLink(() => undefined, 20);
            let heard: unknown = 'waiting';
            const probe = { url: 'http://provider.example/1.ts', method: 'GET' as const };
            void link
                .ask({ kind: 'probe', probe }, 1_000)
                .then((answer) => (heard = answer));
            let quick: unknown = 'waiting';
            void link
                .ask({ kind: 'close', token: 'a' })
                .then((answer) => (quick = answer));

            await jest.advanceTimersByTimeAsync(999);
            // The link's own 20 ms still holds for an ask that gives none.
            expect(quick).toBeNull();
            expect(heard).toBe('waiting');
            link.receive({
                audioRelayAnswer: {
                    id: 1,
                    kind: 'probe',
                    response: { status: 200 },
                },
            });
            await jest.advanceTimersByTimeAsync(0);
            expect(heard).toEqual({
                id: 1,
                kind: 'probe',
                response: { status: 200 },
            });

            let late: unknown = 'waiting';
            void link
                .ask({ kind: 'probe', probe }, 1_000)
                .then((answer) => (late = answer));
            await jest.advanceTimersByTimeAsync(1_000);
            expect(late).toBeNull();
        } finally {
            jest.useRealTimers();
        }
    });

    it('gives null at once when the channel is gone', async () => {
        const link = createParentAudioRelayLink(() => {
            throw new Error('channel closed');
        });

        await expect(
            link.ask({ kind: 'close', token: 'a' })
        ).resolves.toBeNull();
    });

    it('closes a relay the PC opened after the phone stopped waiting', async () => {
        const posted: HostedServerWorkerMessage[] = [];
        const link = createParentAudioRelayLink(
            (message) => posted.push(message),
            20
        );

        await expect(
            link.ask({
                kind: 'open',
                payload: { url: 'http://provider.example/movie/1.mkv' },
            })
        ).resolves.toBeNull();
        link.receive({
            audioRelayAnswer: {
                id: 1,
                kind: 'open',
                result: { ok: true, token: 'late', url: 'http://127.0.0.1:1/x' },
            },
        });

        expect(posted[1]).toEqual({
            audioRelayRequest: { id: 2, kind: 'close', token: 'late' },
        });
    });

    it('answers null to what waits, and to what comes, once the server stops', async () => {
        const posted: HostedServerWorkerMessage[] = [];
        const link = createParentAudioRelayLink((message) =>
            posted.push(message)
        );
        const waiting = link.ask({ kind: 'close', token: 'a' });

        link.stop();

        await expect(waiting).resolves.toBeNull();
        await expect(
            link.ask({ kind: 'close', token: 'b' })
        ).resolves.toBeNull();
        expect(posted).toHaveLength(1);
    });
});
