import { TestBed } from '@angular/core/testing';
import Hls, {
    type ErrorData,
    type HlsConfig,
    type LevelLoadedData,
} from 'hls.js';
import { HLS_LIST_KEPT_MS, HlsListAhead } from './hls-list-ahead';
import {
    HLS_LIVE_FIRST_PIECE,
    showFirstPieceAsItComes,
} from './hls-live-first-piece';

const CHANNEL = 'http://tv.example/live/u/p/2.m3u8';
const OTHER = 'http://tv.example/live/u/p/3.m3u8';
/** Where the provider sends the list's request: its pieces are there. */
const SERVER = 'http://edge.example/hls/2.m3u8?token=t';
const LIST = [
    '#EXTM3U',
    '#EXT-X-VERSION:3',
    '#EXT-X-TARGETDURATION:10',
    '#EXT-X-MEDIA-SEQUENCE:7',
    '#EXTINF:10.0,',
    '7.ts',
    '#EXTINF:10.0,',
    '8.ts',
    '',
].join('\n');
/** Its place, 18 s in, is in the 2nd piece, and 2 s before the 3rd. */
const LONG_LIST = [
    '#EXTM3U',
    '#EXT-X-VERSION:3',
    '#EXT-X-TARGETDURATION:10',
    '#EXT-X-MEDIA-SEQUENCE:1',
    ...[10, 10, 10, 9, 9].map(
        (duration, index) => `#EXTINF:${duration}.0,\n${index + 1}.ts`
    ),
    '',
].join('\n');

/** The network, as hls.js's own loader reaches it. */
class FakeRequest {
    static sent: FakeRequest[] = [];
    readyState = 0;
    status = 0;
    statusText = '';
    responseType = '';
    responseText = '';
    response = '';
    responseURL = '';
    aborted = false;
    onreadystatechange: (() => void) | null = null;
    onprogress: (() => void) | null = null;
    url = '';

    open(_method: string, url: string): void {
        this.url = url;
        this.readyState = 1;
    }
    send(): void {
        FakeRequest.sent.push(this);
    }
    abort(): void {
        this.aborted = true;
    }
    setRequestHeader(): void {
        // Nothing reads them here.
    }
    getAllResponseHeaders(): string {
        return '';
    }
    answers(status: number, text = ''): void {
        this.readyState = 4;
        this.status = status;
        this.response = this.responseText = text;
        this.responseURL = SERVER;
        this.onreadystatechange?.();
    }
}

const urls = () => FakeRequest.sent.map(({ url }) => url);
const settle = () => new Promise((done) => setTimeout(done));

describe('HlsListAhead (5-CHAINE-LISTE-DES-L-APPUI-F5)', () => {
    const real = globalThis.XMLHttpRequest;
    const engines: Hls[] = [];
    const player = {};
    let ahead: HlsListAhead;

    beforeEach(() => {
        FakeRequest.sent = [];
        globalThis.XMLHttpRequest =
            FakeRequest as unknown as typeof XMLHttpRequest;
        ahead = TestBed.inject(HlsListAhead);
        ahead.opens(player, Hls.DefaultConfig);
    });

    afterEach(() => {
        jest.useRealTimers();
        for (const hls of engines.splice(0)) hls.destroy();
        globalThis.XMLHttpRequest = real;
    });

    /** The click: hls.js itself, with the loader a channel gives it. */
    function click(url: string, config: Partial<HlsConfig> = {}) {
        const hls = new Hls({
            ...config,
            pLoader: ahead.loader(),
            enableWorker: false,
        });
        engines.push(hls);
        const lists: string[] = [];
        const errors: ErrorData[] = [];
        hls.on(Hls.Events.LEVEL_LOADED, (_, { details }: LevelLoadedData) =>
            lists.push(details.fragments[0].url)
        );
        hls.on(Hls.Events.ERROR, (_, data) => errors.push(data));
        hls.loadSource(url);
        return { hls, lists, errors };
    }

    it('gives the click the list asked as the button went down, asked once', async () => {
        ahead.ask(CHANNEL);
        ahead.ask(CHANNEL);
        expect(urls()).toEqual([CHANNEL]);

        const { lists, errors } = click(CHANNEL);
        expect(urls()).toEqual([CHANNEL]);
        FakeRequest.sent[0].answers(200, LIST);
        await settle();

        expect(errors).toEqual([]);
        // Its pieces are where the provider sent the request.
        expect(lists).toEqual(['http://edge.example/hls/7.ts']);
        // Once: the same channel later asks for its list again.
        click(CHANNEL);
        expect(urls()).toEqual([CHANNEL, CHANNEL]);
    });

    it('gives it too when it was there before the click', async () => {
        ahead.ask(CHANNEL);
        FakeRequest.sent[0].answers(200, LIST);
        await settle();

        const { lists } = click(CHANNEL);
        await settle();

        expect(urls()).toEqual([CHANNEL]);
        expect(lists).toEqual(['http://edge.example/hls/7.ts']);
    });

    it('asks for its first piece without waiting for the video to open (5-CHAINE-MORCEAU-SANS-ATTENDRE-LA-VIDEO-F5)', async () => {
        ahead.ask(CHANNEL);
        FakeRequest.sent[0].answers(200, LONG_LIST);
        await settle();

        const { hls } = click(CHANNEL, HLS_LIVE_FIRST_PIECE);
        showFirstPieceAsItComes(hls, document.createElement('video'));
        await settle();

        // One piece, the one where the channel starts.
        expect(urls()).toEqual([CHANNEL, 'http://edge.example/hls/3.ts']);
    });

    it('asks again, as always, for one refused before the click', async () => {
        ahead.ask(CHANNEL);
        FakeRequest.sent[0].answers(403);
        await settle();

        const { errors } = click(CHANNEL);
        expect(urls()).toEqual([CHANNEL, CHANNEL]);
        expect(errors).toEqual([]);
    });

    it('asks again too for one refused after the click: the channel before may have held the place', async () => {
        ahead.ask(CHANNEL);
        const { lists, errors } = click(CHANNEL);
        // At once: hls.js waits 1 s before it asks again after a 503.
        FakeRequest.sent[0].answers(503);
        await settle();
        expect(urls()).toEqual([CHANNEL, CHANNEL]);
        expect(errors).toEqual([]);

        FakeRequest.sent[1].answers(200, LIST);
        await settle();
        expect(lists).toEqual(['http://edge.example/hls/7.ts']);
        expect(errors).toEqual([]);
    });

    it('tells hls.js of the second refusal, the one of the channel', async () => {
        ahead.ask(CHANNEL);
        const { errors } = click(CHANNEL);
        FakeRequest.sent[0].answers(403);
        await settle();
        FakeRequest.sent[1].answers(403);
        await settle();

        expect(errors).toEqual([
            expect.objectContaining({
                details: Hls.ErrorDetails.MANIFEST_LOAD_ERROR,
                response: expect.objectContaining({ code: 403 }),
            }),
        ]);
        expect(urls()).toEqual([CHANNEL, CHANNEL]);
    });

    it('stops the one asked for a channel that another press replaces, or that never starts', () => {
        jest.useFakeTimers();
        ahead.ask(CHANNEL);
        ahead.ask(OTHER);
        expect(FakeRequest.sent.map(({ aborted }) => aborted)).toEqual([
            true,
            false,
        ]);

        jest.advanceTimersByTime(HLS_LIST_KEPT_MS);
        expect(FakeRequest.sent[1].aborted).toBe(true);
        click(OTHER);
        expect(urls()).toEqual([CHANNEL, OTHER, OTHER]);

        // Asked as the mouse rested there (5-CHAINE-LISTE-DES-LE-SURVOL-F5):
        // coming back to it keeps an old list no longer.
        ahead.askAtRest(CHANNEL);
        jest.advanceTimersByTime(HLS_LIST_KEPT_MS - 1);
        ahead.askAtRest(CHANNEL);
        expect(FakeRequest.sent[3].aborted).toBe(false);
        jest.advanceTimersByTime(1);
        expect(FakeRequest.sent[3].aborted).toBe(true);
        // The button goes down just before its end: the click finds it.
        ahead.askAtRest(CHANNEL);
        jest.advanceTimersByTime(HLS_LIST_KEPT_MS - 1);
        ahead.ask(CHANNEL);
        jest.advanceTimersByTime(HLS_LIST_KEPT_MS - 1);
        click(CHANNEL);
        expect(urls().slice(3)).toEqual([CHANNEL, CHANNEL]);
        expect(FakeRequest.sent[4].aborted).toBe(false);
    });

    it('keeps waiting for a slow channel once clicked, and stops with its player', async () => {
        jest.useFakeTimers();
        ahead.ask(CHANNEL);
        const { hls, lists } = click(CHANNEL);
        jest.advanceTimersByTime(HLS_LIST_KEPT_MS * 2);
        expect(FakeRequest.sent[0].aborted).toBe(false);
        jest.useRealTimers();

        hls.destroy();
        expect(FakeRequest.sent[0].aborted).toBe(true);
        await settle();
        expect(lists).toEqual([]);
    });

    it('asks for nothing once no player is there to take it', () => {
        const next = {};
        ahead.opens(next, Hls.DefaultConfig);
        // The one before, gone after the next one came.
        ahead.closes(player);
        ahead.ask(CHANNEL);
        expect(urls()).toEqual([CHANNEL]);

        ahead.closes(next);
        ahead.ask(OTHER);
        expect(urls()).toEqual([CHANNEL]);
    });
});
