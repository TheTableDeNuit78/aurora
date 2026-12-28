import { TestBed } from '@angular/core/testing';
import type { HlsConfig } from 'hls.js';
import mpegts from 'mpegts.js';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HlsListAhead } from './hls-list-ahead';
import { TS_KEPT_MS, TsAhead } from './ts-ahead';

const PROGRAMME = 'http://tv.example/timeshift/u/p/60/2026-12-25:20-00/2.ts';
const OTHER = 'http://tv.example/timeshift/u/p/30/2026-12-25:21-00/2.ts';

/** A stream asked for, which waits for its provider's answer. */
interface Asked {
    readonly url: string;
    readonly cut: () => boolean | undefined;
    readonly answers: (status: number, reads?: Promise<Uint8Array>[]) => void;
}

/** A track of {@link Source}: what it is given is read a moment later. */
class Track extends EventTarget {
    updating = false;
    read = 0;
    readonly buffered = { length: 0 };

    appendBuffer({ byteLength }: ArrayBuffer): void {
        this.updating = true;
        void Promise.resolve().then(() => {
            this.updating = false;
            this.read += byteLength;
            this.dispatchEvent(new Event('updateend'));
        });
    }

    abort(): void {
        // Nothing is on its way.
    }
}

/** As Chromium's: no other track once those there have read their beginning. */
class Source extends EventTarget {
    readyState = 'closed';
    readonly tracks: Record<string, Track> = {};

    addSourceBuffer(type: string): Track {
        const there = Object.values(this.tracks);
        if (there.length > 0 && there.every(({ read }) => read > 0))
            throw new DOMException('no other track', 'QuotaExceededError');
        return (this.tracks[type.split('/')[0]] = new Track());
    }

    removeSourceBuffer(): void {
        // Its player goes with it.
    }

    endOfStream(): void {
        // Nothing plays it.
    }

    opens(): void {
        this.readyState = 'open';
        this.dispatchEvent(new Event('sourceopen'));
    }
}

const PACKET = 188;
/** `live.mpegts` cut here: its picture is told, its sound not yet (28 to 103). */
const PICTURE_ALONE = 60 * PACKET;
/** Empty packets, past the 64 KB mpegts.js keeps before it reads any. */
const EMPTY = 400 * PACKET;

/** What mpegts.js takes from the page, which jsdom does not have. */
const PAGE = {
    MediaSource: class extends EventTarget {
        readonly readyState = 'closed';
    },
    ReadableStream: class {},
    Headers: class {
        append(): void {
            // Nothing reads them here.
        }
    },
};

const settle = () => new Promise((done) => setTimeout(done));

describe('TsAhead (5-EMISSION-PASSEE-DEMARRE-F5)', () => {
    const page = globalThis as unknown as Record<string, unknown>;
    const names = ['fetch', ...Object.keys(PAGE)];
    const real = names.map((name) => page[name]);
    const { createObjectURL, revokeObjectURL } = URL;
    const engines: mpegts.Player[] = [];
    const player = {};
    let asked: Asked[];
    let ahead: TsAhead;

    /** The network, as `fetch` reaches it. */
    const network = (url: string, { signal }: RequestInit = {}) =>
        new Promise((answer, fail) => {
            // Cut already, the real one sends nothing.
            if (signal?.aborted) {
                fail(new Error('cut'));
                return;
            }
            signal?.addEventListener('abort', () => fail(new Error('cut')));
            asked.push({
                url,
                cut: () => signal?.aborted,
                answers: (status, reads = []) =>
                    answer({
                        ok: status === 200,
                        status,
                        url,
                        headers: { get: () => null },
                        body: {
                            getReader: () => ({
                                read: async () => {
                                    const value = await reads.shift();
                                    return { done: !value, value };
                                },
                            }),
                        },
                    }),
            });
        });
    const urls = () => asked.map(({ url }) => url);
    const cut = () => asked.map((stream) => stream.cut());

    beforeEach(() => {
        asked = [];
        Object.assign(page, PAGE, { fetch: network });
        Object.assign(URL, {
            createObjectURL: () => 'blob:programme',
            revokeObjectURL: () => undefined,
        });
        for (const method of ['load', 'pause'] as const)
            jest.spyOn(HTMLMediaElement.prototype, method).mockImplementation(
                () => undefined
            );
        TestBed.inject(HlsListAhead).opens(player, {} as HlsConfig);
        ahead = TestBed.inject(TsAhead);
    });

    afterEach(() => {
        for (const engine of engines.splice(0)) engine.destroy();
        jest.useRealTimers();
        names.forEach((name, index) => (page[name] = real[index]));
        Object.assign(URL, { createObjectURL, revokeObjectURL });
        jest.restoreAllMocks();
    });

    /** The click: mpegts.js itself, set and loaded as `HtmlVideoMpegTs` does. */
    function click(url: string) {
        const engine = mpegts.createPlayer(
            { type: 'mpegts', isLive: false, url },
            { deferLoadAfterSourceOpen: false }
        );
        engines.push(engine);
        const told: unknown[] = [];
        engine.on(mpegts.Events.LOADING_COMPLETE, () => told.push('read'));
        engine.on(
            mpegts.Events.ERROR,
            (_type: string, _details: string, { code }: { code: number }) =>
                told.push(code)
        );
        engine.attachMediaElement(document.createElement('video'));
        ahead.load(url, engine);
        return { engine, told };
    }

    it('gives the click the stream asked as the button went down, asked once', async () => {
        ahead.ask(PROGRAMME);
        ahead.ask(PROGRAMME);
        expect(urls()).toEqual([PROGRAMME]);

        const { told } = click(PROGRAMME);
        expect(page['fetch']).toBe(network);
        asked[0].answers(200);
        await settle();
        expect(urls()).toEqual([PROGRAMME]);
        expect(told).toEqual(['read']);

        // Once: the same programme later is asked for again.
        click(PROGRAMME);
        expect(urls()).toEqual([PROGRAMME, PROGRAMME]);
    });

    it('gives it too when it was there before the click', async () => {
        ahead.ask(PROGRAMME);
        asked[0].answers(200);
        await settle();

        const { told } = click(PROGRAMME);
        await settle();
        expect(urls()).toEqual([PROGRAMME]);
        expect(told).toEqual(['read']);
    });

    // DEFAUT-EMISSION-PASSEE-SANS-SON-A-L-APPUI-F2 (patches/mpegts.js@1.8.2.patch).
    it('keeps its sound when its picture was read before the video was ready', async () => {
        const sources: Source[] = [];
        page['MediaSource'] = class extends Source {
            constructor() {
                super();
                sources.push(this);
            }
        };
        const programme = new Uint8Array(
            readFileSync(
                join(
                    process.cwd(),
                    'apps/xtream-mock-server/src/fixtures/live.mpegts'
                )
            )
        );
        const start = new Uint8Array(EMPTY + PICTURE_ALONE).fill(0xff);
        for (let at = 0; at < EMPTY; at += PACKET)
            start.set([0x47, 0x1f, 0xff, 0x10], at);
        start.set(programme.subarray(0, PICTURE_ALONE), EMPTY);
        let goesOn: (rest: Uint8Array) => void = () => undefined;

        ahead.ask(PROGRAMME);
        asked[0].answers(200, [
            Promise.resolve(start),
            new Promise((give) => (goesOn = give)),
        ]);
        const { told } = click(PROGRAMME);
        await settle();
        const [source] = sources;
        source.opens();
        expect(Object.keys(source.tracks)).toEqual(['video']);

        await settle();
        goesOn(programme.slice(PICTURE_ALONE));
        await settle();
        await settle();
        const read = Object.entries(source.tracks).map(
            ([kind, track]) => `${kind} ${track.read > 0 ? 'read' : 'empty'}`
        );
        expect(read).toEqual(['video read', 'audio read']);
        expect(told).toEqual(['read']);
    });

    it.each(['before', 'after'])(
        'asks again, as always, for one refused %s the click: only that answer is the programme’s own',
        async (when) => {
            ahead.ask(PROGRAMME);
            if (when === 'before') asked[0].answers(403);
            await settle();
            const { told } = click(PROGRAMME);
            asked[0].answers(403);
            await settle();
            expect(urls()).toEqual([PROGRAMME, PROGRAMME]);
            expect(told).toEqual([]);

            asked[1].answers(403);
            await settle();
            expect(told).toEqual([403]);
        }
    );

    it('cuts the one asked for a programme that another press replaces, or that never starts', () => {
        jest.useFakeTimers();
        ahead.ask(PROGRAMME);
        ahead.ask(OTHER);
        expect(cut()).toEqual([true, false]);

        jest.advanceTimersByTime(TS_KEPT_MS);
        expect(cut()).toEqual([true, true]);
        click(OTHER);
        expect(urls()).toEqual([PROGRAMME, OTHER, OTHER]);
    });

    it('keeps waiting for a slow provider once clicked, and is cut with its player', async () => {
        jest.useFakeTimers();
        ahead.ask(PROGRAMME);
        const { engine, told } = click(PROGRAMME);
        await jest.advanceTimersByTimeAsync(TS_KEPT_MS * 2);
        expect(cut()).toEqual([false]);

        engine.unload();
        expect(cut()).toEqual([true]);
        await jest.advanceTimersByTimeAsync(0);
        expect(urls()).toEqual([PROGRAMME]);
        expect(told).toEqual([]);
    });

    // DEFAUT-CHAINE-ENTRELACEE-MUETTE-F6: the table of a channel's streams is
    // in its first bytes, and mpegts.js says nothing of what it leaves out.
    it.each(['asked as the button went down', 'asked by the click'])(
        'tells the first bytes of a stream %s before mpegts.js has them, then no more',
        async (how) => {
            const pieces = [1, 2, 3].map((byte) => Uint8Array.of(byte));
            const events: unknown[] = [];
            const answer = {
                ok: true,
                body: {
                    getReader: () => {
                        const left = [...pieces];
                        return {
                            read: async () => {
                                const value = left.shift();
                                return { done: !value, value };
                            },
                        };
                    },
                },
            };
            page['fetch'] = async () => answer;
            if (how === 'asked as the button went down') ahead.ask(PROGRAMME);

            let over!: Promise<void>;
            /** As mpegts.js does: one reader, read until its end. */
            const load = () => {
                over = fetch(PROGRAMME).then(async ({ body }) => {
                    const reader = body?.getReader();
                    for (;;) {
                        const { done, value } = (await reader?.read()) ?? {};
                        if (done) return;
                        events.push(value);
                    }
                });
            };
            ahead.load(PROGRAMME, { load }, (bytes) => {
                events.push(`told ${bytes[0]}`);
                return bytes[0] === 2;
            });
            await over;
            const [first, second, third] = pieces;
            expect(events).toEqual(['told 1', first, 'told 2', second, third]);
        }
    );

    it('leaves any other request alone, and cuts the one nothing took', () => {
        ahead.ask(PROGRAMME);
        ahead.load(PROGRAMME, { load: () => fetch(OTHER) });

        expect(urls()).toEqual([PROGRAMME, OTHER]);
        expect(cut()).toEqual([true, undefined]);
        expect(page['fetch']).toBe(network);
    });

    it('asks for nothing beside a `.ts` that plays, nor without a player to take it', () => {
        // A channel its player took to its `.ts` by itself, its list refused.
        const { engine } = click(OTHER);
        ahead.ask(PROGRAMME);
        expect(urls()).toEqual([OTHER]);
        ahead.closes(engine);
        ahead.ask(PROGRAMME);
        expect(urls()).toEqual([OTHER, PROGRAMME]);

        TestBed.inject(HlsListAhead).closes(player);
        ahead.ask(OTHER);
        expect(urls()).toEqual([OTHER, PROGRAMME]);
    });
});
