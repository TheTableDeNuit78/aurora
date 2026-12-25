import { Injector, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    AURORA_PLAYING_DEVICE_PATTERN,
    type AuroraOthersSeen,
    type AuroraPlayingReport,
    type SourceServerRequest,
    type SourceServerResponse,
} from '@iptvnator/shared/interfaces';
import type { AuroraPlayingFilm } from '@iptvnator/shared/interfaces/aurora-playing-film';
import {
    AURORA_PLAYING_DEVICE_KEY,
    auroraPlayingDevice,
    startAuroraPlayingReport,
} from './aurora-playing-report';

const TV = 'http://provider.test/live/u/p/1.ts';
const FILM = 'http://provider.test/movie/u/p/2.mp4';
const settle = async () => {
    TestBed.tick();
    for (let i = 0; i < 10; i++) await Promise.resolve();
};

// A page over plain http (the phone's) has no crypto.randomUUID; put back
// after each test.
const nativeRandomUuid = crypto.randomUUID;
const withoutRandomUuid = () =>
    Object.defineProperty(crypto, 'randomUUID', {
        configurable: true,
        value: undefined,
    });
afterEach(() =>
    Object.defineProperty(crypto, 'randomUUID', {
        configurable: true,
        value: nativeRandomUuid,
    })
);

function setup(
    options: {
        joined?: boolean;
        answer?: (report: AuroraPlayingReport) => Promise<SourceServerResponse>;
        /** The two requests of « Continuer ici » on the PC (idea 174). */
        film?: (request: SourceServerRequest) => Promise<SourceServerResponse>;
    } = {}
) {
    localStorage.setItem(AURORA_PLAYING_DEVICE_KEY, 'phone-1');
    const sent: string[][] = [];
    const lost: (string[] | undefined)[] = [];
    const films: (AuroraPlayingFilm | undefined)[] = [];
    const seen: AuroraPlayingReport['seen'][] = [];
    const request = jest.fn(
        async (
            sentRequest: SourceServerRequest
        ): Promise<SourceServerResponse> => {
            if (sentRequest.operation !== 'playing-report')
                return options.film
                    ? options.film(sentRequest)
                    : new Promise(() => undefined);
            const report = sentRequest.playing as AuroraPlayingReport;
            expect(report.device).toBe('phone-1');
            sent.push(report.urls);
            lost.push(report.lost);
            seen.push(report.seen);
            films.push(report.film);
            return options.answer ? options.answer(report) : { status: 200 };
        }
    );
    let renewal: (() => void) | null = null;
    let later: { run: () => void; ms: number } | null = null;
    const win = {
        setTimeout: jest.fn((run: () => void, ms: number) => {
            later = { run, ms };
            return 8;
        }),
        clearTimeout: jest.fn((id?: number) => {
            if (id === 8) later = null;
        }),
        setInterval: jest.fn((fn: () => void, ms: number) => {
            expect(ms).toBe(15_000);
            renewal = fn;
            return 7;
        }),
        clearInterval: jest.fn(),
    };
    const playingNow = signal<readonly string[]>([]);
    const withoutPlaceNow = signal<readonly string[]>([]);
    const filmNow = signal<AuroraPlayingFilm | null>(null);
    const seenHere = signal<readonly AuroraOthersSeen[]>([]);
    let instance: string | null = options.joined === false ? null : 'pc-1';
    const stop = startAuroraPlayingReport(win as unknown as Window, {
        storage: localStorage,
        request,
        instanceId: () => instance,
        playingNow,
        withoutPlaceNow,
        filmNow,
        seenHere,
        injector: TestBed.inject(Injector),
    });
    return {
        sent,
        lost,
        films,
        filmNow,
        seen,
        seenHere,
        later: () => later,
        request,
        win,
        playingNow,
        withoutPlaceNow,
        stop,
        renew: () => renewal?.(),
        join: () => (instance = 'pc-1'),
    };
}

describe('auroraPlayingDevice (T3, step 5)', () => {
    beforeEach(() => localStorage.clear());

    it('makes a name once and keeps it', () => {
        expect(auroraPlayingDevice(localStorage, () => 'ab-12')).toBe('ab-12');
        expect(auroraPlayingDevice(localStorage, () => 'other')).toBe('ab-12');
    });

    it('replaces a name the server would refuse', () => {
        localStorage.setItem(AURORA_PLAYING_DEVICE_KEY, 'bad name!');
        expect(auroraPlayingDevice(localStorage, () => 'a{b}c')).toBe('abc');
        expect(localStorage.getItem(AURORA_PLAYING_DEVICE_KEY)).toBe('abc');
        localStorage.clear();
        expect(auroraPlayingDevice(localStorage, () => '{}')).toBe('device');
    });

    it('cuts a long name to the 64 signs the server takes, and keeps it', () => {
        const made = auroraPlayingDevice(localStorage, () => 'a'.repeat(100));
        expect(made).toBe('a'.repeat(64));
        expect(auroraPlayingDevice(localStorage, () => 'other')).toBe(made);
    });

    it('never takes the PC’s name, which the server refuses to a phone (C407 D)', () => {
        localStorage.setItem(AURORA_PLAYING_DEVICE_KEY, 'pc');
        expect(auroraPlayingDevice(localStorage, () => 'ab-12')).toBe('ab-12');
        localStorage.clear();
        expect(auroraPlayingDevice(localStorage, () => 'p{c}')).toBe('device');
        expect(localStorage.getItem(AURORA_PLAYING_DEVICE_KEY)).toBe('device');
    });

    it('keeps it where the phone’s read of its PC’s stops finds it', () => {
        expect(AURORA_PLAYING_DEVICE_KEY).toBe('aurora-playing-device');
    });

    // The phone opens its PC's page over plain http on the LAN: no
    // crypto.randomUUID there (a secure page only).
    it('makes a name the server takes on a page without crypto.randomUUID, and keeps it', () => {
        withoutRandomUuid();
        const made = auroraPlayingDevice(localStorage);
        expect(made).toMatch(AURORA_PLAYING_DEVICE_PATTERN);
        expect(made).not.toBe('device');
        expect(localStorage.getItem(AURORA_PLAYING_DEVICE_KEY)).toBe(made);
        expect(auroraPlayingDevice(localStorage)).toBe(made);
    });
});

describe('startAuroraPlayingReport (T3, step 5: « le téléphone lit »)', () => {
    beforeEach(() => localStorage.clear());

    it('tells the start state, then each change, never the same list twice', async () => {
        const phone = setup();
        await settle();
        // At once: « nothing », which clears what a page closed while
        // reading left on the server.
        expect(phone.sent).toEqual([[]]);

        phone.playingNow.set([TV]);
        await settle();
        phone.playingNow.set([TV]);
        await settle();
        phone.playingNow.set([TV, FILM]);
        await settle();
        phone.playingNow.set([]);
        await settle();
        expect(phone.sent).toEqual([[], [TV], [TV, FILM], []]);
    });

    // 3R-TEL-PLACE-PERDUE-DITE-AU-PC-F1 (22 Dec 2026): a parent cut his film
    // on the phone; closed there, the PC took its place for his.
    it('says which film holds no place: at once, at each renewal, until he has it back', async () => {
        const phone = setup();
        phone.playingNow.set([TV, FILM]);
        await settle();
        phone.withoutPlaceNow.set([FILM, 'http://provider.test/closed.mkv']);
        await settle();
        phone.renew();
        await settle();
        phone.withoutPlaceNow.set([]);
        await settle();
        // The film stays among what it reads: the PC's downloads still wait.
        expect(phone.sent).toEqual(Array(4).fill([TV, FILM]));
        expect(phone.lost).toEqual([undefined, [FILM], [FILM], undefined]);
    });

    // DEFAUT-PARENT-COUPE-SIX-MINUTES (24 Dec 2026): the PC did not know
    // whom his phone saw on the account, and could cut them.
    it('says whom it saw on the account, playing or not: at once, by how long ago at each time', async () => {
        jest.spyOn(Date, 'now').mockReturnValue(100_000);
        try {
            const phone = setup();
            await settle();
            phone.seenHere.set([{ username: 'u', at: 95_000 }]);
            await settle();
            jest.mocked(Date.now).mockReturnValue(101_000);
            phone.playingNow.set([TV]);
            await settle();
            expect(phone.sent).toEqual([[], [], [TV]]);
            expect(phone.seen).toEqual([
                undefined,
                [{ username: 'u', agoMs: 5_000 }],
                [{ username: 'u', agoMs: 6_000 }],
            ]);
        } finally {
            jest.restoreAllMocks();
        }
    });

    it('keeps the server rules: web addresses only, four at most', async () => {
        const phone = setup();
        await settle();
        const many = [1, 2, 3, 4, 5].map(
            (id) => `http://provider.test/live/u/p/${id}.ts`
        );
        phone.playingNow.set(['file:///C:/x.mkv', ...many]);
        await settle();
        expect(phone.sent.at(-1)).toEqual(many.slice(0, 4));
    });

    it('renews every 15 s while it reads, and not when it does not', async () => {
        const phone = setup();
        await settle();
        phone.renew();
        await settle();
        expect(phone.sent).toEqual([[]]);

        phone.playingNow.set([TV]);
        await settle();
        phone.renew();
        await settle();
        phone.renew();
        await settle();
        expect(phone.sent).toEqual([[], [TV], [TV], [TV]]);
    });

    it('says nothing before the phone joins a server, then tells the next change', async () => {
        const phone = setup({ joined: false });
        phone.playingNow.set([TV]);
        await settle();
        expect(phone.request).not.toHaveBeenCalled();

        phone.join();
        phone.renew();
        await settle();
        expect(phone.sent).toEqual([[TV]]);
    });

    it('sends one request at a time, in order: a stop never overtakes its start', async () => {
        const answers: (() => void)[] = [];
        const phone = setup({
            answer: () =>
                new Promise((resolve) =>
                    answers.push(() => resolve({ status: 200 }))
                ),
        });
        await settle();
        phone.playingNow.set([TV]);
        await settle();
        phone.playingNow.set([]);
        await settle();
        expect(phone.sent).toEqual([[]]);
        answers.shift()?.();
        await settle();
        expect(phone.sent).toEqual([[], [TV]]);
        answers.shift()?.();
        await settle();
        expect(phone.sent).toEqual([[], [TV], []]);
    });

    it('tries again at the next renewal after a failure', async () => {
        let fail = true;
        const phone = setup({
            answer: async () => {
                if (fail) throw new Error('offline');
                return { status: 200 };
            },
        });
        await settle();
        phone.playingNow.set([TV]);
        await settle();
        fail = false;
        phone.renew();
        await settle();
        expect(phone.sent).toEqual([[], [TV], [TV]]);
    });

    it('stops for good on a server without the route (404), and on its stop', async () => {
        const old = setup({ answer: async () => ({ status: 404 }) });
        await settle();
        expect(old.win.clearInterval).toHaveBeenCalledWith(7);
        old.playingNow.set([TV]);
        await settle();
        old.renew();
        await settle();
        expect(old.sent).toEqual([[]]);

        const phone = setup();
        await settle();
        phone.stop();
        expect(phone.win.clearInterval).toHaveBeenCalledWith(7);
        phone.playingNow.set([TV]);
        await settle();
        phone.renew();
        await settle();
        expect(phone.sent).toEqual([[]]);
    });

    // 3R-TELEPHONE-RAPPORT-LECTURE-HTTP-F1: on the phone itself — its PC's
    // page over plain http — the report never started (a TypeError at its
    // first name), and the PC never knew what the phone read.
    it('starts on the phone’s plain http page, where crypto.randomUUID is missing', async () => {
        withoutRandomUuid();
        const devices: string[] = [];
        const request = jest.fn(
            async (
                sent: SourceServerRequest
            ): Promise<SourceServerResponse> => {
                devices.push((sent.playing as AuroraPlayingReport).device);
                return { status: 200 };
            }
        );
        const stop = startAuroraPlayingReport(
            {
                setInterval: jest.fn(() => 7),
                clearInterval: jest.fn(),
                clearTimeout: jest.fn(),
            } as unknown as Window,
            {
                storage: localStorage,
                request,
                instanceId: () => 'pc-1',
                playingNow: signal<readonly string[]>([TV]),
                withoutPlaceNow: signal<readonly string[]>([]),
                filmNow: signal<AuroraPlayingFilm | null>(null),
                seenHere: signal<readonly AuroraOthersSeen[]>([]),
                injector: TestBed.inject(Injector),
            }
        );
        await settle();
        expect(request).toHaveBeenCalledTimes(1);
        expect(devices[0]).toMatch(AURORA_PLAYING_DEVICE_PATTERN);
        expect(devices[0]).not.toBe('device');
        expect(localStorage.getItem(AURORA_PLAYING_DEVICE_KEY)).toBe(
            devices[0]
        );
        stop();
    });
});

describe('the film a phone plays, for its PC to go on with (idea 174)', () => {
    const SAID = { title: 'Le film', image: 'http://img.test/2.jpg' };
    const TAKEN = { playlistId: 'a', url: '/workspace/xtream/a/vod/1/2' };
    let clock = 0;
    beforeEach(() => {
        localStorage.clear();
        clock = 1_000_000;
        jest.spyOn(Date, 'now').mockImplementation(() => clock);
    });
    afterEach(() => jest.restoreAllMocks());

    /** A phone whose PC's server answers its open request on demand. */
    function listener(options: Parameters<typeof setup>[0] = {}) {
        const open: ((answer: SourceServerResponse) => void)[] = [];
        const asked: SourceServerRequest[] = [];
        const phone = setup({
            film: (request) => {
                asked.push(request);
                return request.operation === 'film-wait'
                    ? new Promise((resolve) => open.push(resolve))
                    : Promise.resolve({ status: 200 });
            },
            ...options,
        });
        return {
            ...phone,
            asked,
            open,
            play: async () => {
                phone.playingNow.set([FILM]);
                phone.filmNow.set(SAID);
                await settle();
            },
            /** The server's answer, `after` ms. */
            hear: async (after: number, answer: SourceServerResponse) => {
                clock += after;
                open.shift()?.(answer);
                await settle();
                await settle();
            },
        };
    }
    const nothing = { status: 200, body: { take: false } };
    const take = { status: 200, body: { take: true } };

    it('says it with what it reads, held open without reading too, again at each renewal, until it closes', async () => {
        const phone = setup();
        await settle();
        phone.filmNow.set(SAID);
        await settle();
        phone.renew();
        await settle();
        phone.playingNow.set([FILM]);
        await settle();
        phone.filmNow.set(null);
        phone.playingNow.set([]);
        await settle();
        phone.renew();
        await settle();
        expect(phone.sent).toEqual([[], [], [], [FILM], []]);
        expect(phone.films).toEqual([undefined, SAID, SAID, SAID, undefined]);
    });

    it('listens while a film plays, again as each request ends; its PC heard, it closes, says so, then gives it', async () => {
        const stops: (() => void)[] = [];
        const phone = listener({
            answer: (report) =>
                report.urls.length
                    ? Promise.resolve({ status: 200 })
                    : new Promise((resolve) =>
                          stops.push(() => resolve({ status: 200 }))
                      ),
        });
        await settle();
        stops.shift()?.();
        // A channel is no film.
        phone.playingNow.set([TV]);
        await settle();
        expect(phone.asked).toEqual([]);

        await phone.play();
        expect(phone.asked).toEqual([
            { operation: 'film-wait', id: 'phone-1' },
        ]);
        await phone.hear(10_000, nothing);
        expect(phone.open).toHaveLength(1);

        Object.assign(phone.win, {
            __auroraTakePcFilm: async () => {
                phone.filmNow.set(null);
                phone.playingNow.set([]);
                TestBed.tick();
                return TAKEN;
            },
        });
        await phone.hear(4_000, take);
        // Its stop is on its way: the PC's « Compte plein » must know it.
        expect(phone.sent.at(-1)).toEqual([]);
        expect(phone.asked).toHaveLength(2);
        stops.shift()?.();
        await settle();
        await settle();
        expect(phone.asked.slice(2)).toEqual([
            {
                operation: 'film-give',
                film: { device: 'phone-1', film: TAKEN },
            },
        ]);
        // Nothing plays: nothing is asked any more.
        expect(phone.open).toEqual([]);
        expect(phone.later()).toBeNull();
    });

    it('closed meanwhile, it gives none; woken too late, it keeps its film: the PC gave up', async () => {
        const phone = listener();
        await phone.play();
        await phone.hear(1_000, take);
        expect(phone.asked.at(-2)).toEqual({
            operation: 'film-give',
            film: { device: 'phone-1', film: null },
        });

        const close = jest.fn();
        Object.assign(phone.win, { __auroraTakePcFilm: close });
        await phone.hear(12_000, take);
        expect(close).not.toHaveBeenCalled();
        expect(phone.open).toHaveLength(1);
    });

    it('waits 15 s after a failure, before it is joined, or when another of its pages listens', async () => {
        const failing = jest.fn(async (): Promise<SourceServerResponse> => {
            throw new Error('offline');
        });
        const offline = setup({ film: failing });
        offline.filmNow.set(SAID);
        await settle();
        expect(failing).toHaveBeenCalledTimes(1);
        expect(offline.later()?.ms).toBe(15_000);
        offline.later()?.run();
        await settle();
        expect(failing).toHaveBeenCalledTimes(2);

        const phone = listener({ joined: false });
        await phone.play();
        expect(phone.asked).toEqual([]);
        expect(phone.later()?.ms).toBe(15_000);
        phone.join();
        phone.later()?.run();
        await settle();
        expect(phone.open).toHaveLength(1);
        await phone.hear(10, nothing);
        expect(phone.open).toEqual([]);
        expect(phone.later()?.ms).toBe(15_000);
        phone.later()?.run();
        await settle();
        await phone.hear(0, { status: 503 });
        expect(phone.later()?.ms).toBe(15_000);
        // The film closed: the timer finds nothing to listen for.
        phone.filmNow.set(null);
        await settle();
        phone.later()?.run();
        await settle();
        expect(phone.open).toEqual([]);
    });

    it('never again on an older server, nor once stopped; what it reads is told still', async () => {
        const old = listener();
        await old.play();
        await old.hear(0, { status: 404 });
        expect(old.later()).toBeNull();
        old.filmNow.set({ title: 'Un autre' });
        await settle();
        expect(old.asked).toHaveLength(1);
        expect(old.films.at(-1)).toEqual({ title: 'Un autre' });

        const phone = listener();
        await phone.play();
        phone.stop();
        await phone.hear(10_000, nothing);
        expect(phone.asked).toHaveLength(1);
        expect(phone.later()).toBeNull();
    });
});
