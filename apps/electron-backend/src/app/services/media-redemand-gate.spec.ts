import {
    AURORA_PLAYING_STOPPED_MS,
    PLAYBACK_FILMS_RESTED,
    PLAYBACK_REDEMAND_ANSWERED,
    PLAYBACK_REDEMAND_ASKED,
} from '@iptvnator/shared/interfaces';
import { beforeRequestsOf } from './before-request';
import {
    MediaRedemandGate,
    REDEMAND_ANSWER_MS,
    registerMediaRedemandGate,
} from './media-redemand-gate';
import { redirectMovedPictures } from './moved-pictures';

const mockWebRequest = {
    onBeforeRequest: jest.fn(),
    onErrorOccurred: jest.fn(),
    onCompleted: jest.fn(),
};
const mockIpcOn = jest.fn();

jest.mock('electron', () => ({
    ipcMain: { on: (...args: unknown[]) => mockIpcOn(...args) },
    session: {
        defaultSession: {
            get webRequest() {
                return mockWebRequest;
            },
        },
    },
}));

jest.mock('./store.service', () => ({
    MOVED_PICTURE_SITES: 'MOVED_PICTURE_SITES',
    store: { get: jest.fn() },
}));

const FILM = 'http://fournisseur.test/movie/u/p/1.mkv';
const ELSEWHERE = 'http://cdn.test/abc/1.mkv?jeton=1';
const CUT = 'net::ERR_CONNECTION_RESET';

describe('MediaRedemandGate: a film cut while it plays, asked again by the player', () => {
    let now: number;
    let ask: jest.Mock<Promise<boolean>, [string, boolean]>;
    let gate: MediaRedemandGate;

    beforeEach(() => {
        now = 1_000_000;
        ask = jest.fn().mockResolvedValue(true);
        gate = new MediaRedemandGate({ now: () => now, ask });
    });

    it.each([
        ['a jump, or the film closed', 'net::ERR_ABORTED'],
        ['his own network gone', 'net::ERR_INTERNET_DISCONNECTED'],
        ['a request dropped here', 'net::ERR_BLOCKED_BY_CLIENT'],
    ])('asks nothing after %s', async (_what, error) => {
        expect(await gate.before({ id: 1, url: FILM })).toBe(true);
        gate.failed({ id: 1 }, error);
        expect(await gate.before({ id: 2, url: FILM })).toBe(true);
        gate.completed({ id: 2 });
        expect(await gate.before({ id: 3, url: FILM })).toBe(true);
        expect(ask).not.toHaveBeenCalled();
    });

    it('holds the request after a cut until the page answers, then lets it go', async () => {
        let answer!: (free: boolean) => void;
        ask.mockReturnValue(new Promise((resolve) => (answer = resolve)));
        await gate.before({ id: 1, url: FILM });
        gate.failed({ id: 1 }, CUT);
        now += 25;
        const left = jest.fn();
        const request = gate.before({ id: 2, url: FILM }).then(left);
        await Promise.resolve();
        expect(ask).toHaveBeenCalledWith(FILM, true);
        expect(left).not.toHaveBeenCalled();
        answer(true);
        await request;
        expect(left).toHaveBeenCalledWith(true);
        // Mended: a jump just after leaves unasked.
        expect(await gate.before({ id: 3, url: FILM })).toBe(true);
        expect(ask).toHaveBeenCalledTimes(1);
    });

    it('holds a jump made while the page has not answered, however long', async () => {
        const answers: ((free: boolean) => void)[] = [];
        ask.mockImplementation(
            () => new Promise((resolve) => answers.push(resolve))
        );
        await gate.before({ id: 1, url: FILM });
        await gate.before({ id: 1, url: ELSEWHERE });
        gate.failed({ id: 1 }, CUT);
        void gate.before({ id: 2, url: FILM });
        now += 30_000;
        // The player drops the request held, and asks from another byte.
        gate.failed({ id: 2 }, 'net::ERR_ABORTED');
        const jumps = [FILM, ELSEWHERE].map((url, at) =>
            gate.before({ id: 3 + at, url })
        );
        expect(ask).toHaveBeenCalledTimes(3);
        for (const answer of answers) answer(false);
        expect(await Promise.all(jumps)).toEqual([false, false]);
    });

    it('drops it when somebody holds the place, and each of the tries after it', async () => {
        ask.mockResolvedValue(false);
        await gate.before({ id: 1, url: FILM });
        gate.failed({ id: 1 }, CUT);
        for (let tried = 0; tried < 30; tried++) {
            now += 300 + 50 * tried;
            expect(await gate.before({ id: 2 + tried, url: FILM })).toBe(false);
            gate.failed({ id: 2 + tried }, 'net::ERR_BLOCKED_BY_CLIENT');
        }
        expect(ask).toHaveBeenCalledTimes(30);
    });

    // Paused, its reserve full, the player hears of the cut at « Lecture ».
    it('asks after each cut, however long after', async () => {
        await gate.before({ id: 1, url: FILM });
        for (const [id, later] of [
            [1, 25],
            [2, 240_000],
            [3, 3_600_000],
        ]) {
            gate.failed({ id }, CUT);
            now += later;
            expect(await gate.before({ id: id + 1, url: FILM })).toBe(true);
            expect(ask).toHaveBeenCalledTimes(id);
            expect(ask).toHaveBeenLastCalledWith(FILM, true);
        }
    });

    // The provider keeps the most recent connection: a jump may cut his own.
    it('takes for no cut a request ended while another of the film is open', async () => {
        await gate.before({ id: 1, url: FILM });
        await gate.before({ id: 2, url: FILM });
        gate.failed({ id: 1 }, CUT);
        expect(await gate.before({ id: 3, url: FILM })).toBe(true);
        expect(ask).not.toHaveBeenCalled();
        // Then somebody takes the place: both end.
        gate.failed({ id: 2 }, CUT);
        gate.failed({ id: 3 }, CUT);
        await gate.before({ id: 4, url: FILM });
        expect(ask).toHaveBeenCalledTimes(1);
    });

    it.each([
        ['the film address', FILM],
        ['the address it was sent to', ELSEWHERE],
    ])('follows a film sent elsewhere: %s asked again', async (_what, url) => {
        ask.mockResolvedValue(false);
        await gate.before({ id: 1, url: FILM });
        expect(await gate.before({ id: 1, url: ELSEWHERE })).toBe(true);
        gate.failed({ id: 1 }, CUT);
        expect(await gate.before({ id: 2, url })).toBe(false);
        // Always the film the page knows.
        expect(ask).toHaveBeenCalledWith(FILM, true);
    });

    it('knows it still after a jump, which asks for that address alone', async () => {
        ask.mockResolvedValue(false);
        await gate.before({ id: 1, url: FILM });
        await gate.before({ id: 1, url: ELSEWHERE });
        await gate.before({ id: 2, url: ELSEWHERE });
        gate.failed({ id: 1 }, 'net::ERR_ABORTED');
        gate.failed({ id: 2 }, CUT);
        expect(await gate.before({ id: 3, url: ELSEWHERE })).toBe(false);
        expect(ask).toHaveBeenCalledWith(FILM, true);
    });

    // 3R-LECTURE-APRES-PAUSE-PREND-LA-PLACE-F1: paused while small or hidden,
    // the film is put to sleep and its connection closed.
    describe('a film whose connection closed in a pause', () => {
        it.each<[string, (id: number) => void]>([
            ['put to sleep', (id) => gate.failed({ id }, 'net::ERR_ABORTED')],
            ['read to its end', (id) => gate.completed({ id })],
        ])('%s: asked about once its place is not his', async (_what, end) => {
            await gate.before({ id: 1, url: FILM });
            await gate.before({ id: 1, url: ELSEWHERE });
            now += 3_600_000;
            end(1);
            now += AURORA_PLAYING_STOPPED_MS - 1;
            // The provider still counts ours: « full » would be of ourselves.
            expect(await gate.before({ id: 2, url: FILM })).toBe(true);
            expect(ask).not.toHaveBeenCalled();

            end(2);
            now += AURORA_PLAYING_STOPPED_MS;
            ask.mockResolvedValue(false);
            for (const [at, url] of [FILM, ELSEWHERE].entries()) {
                expect(await gate.before({ id: 3 + at, url })).toBe(false);
                expect(ask).toHaveBeenLastCalledWith(FILM, false);
            }

            // The place is free: it leaves, and is his again.
            ask.mockResolvedValue(true);
            expect(await gate.before({ id: 5, url: FILM })).toBe(true);
            expect(await gate.before({ id: 6, url: FILM })).toBe(true);
            expect(ask).toHaveBeenCalledTimes(3);
        });

        // IDEE-160: the page gave its place back, and may ask for it.
        it.each([FILM, ELSEWHERE])(
            'put to sleep by the page (%s): asked about however soon, until it goes on',
            async (url) => {
                await gate.before({ id: 1, url: FILM });
                await gate.before({ id: 1, url: ELSEWHERE });
                gate.failed({ id: 1 }, 'net::ERR_ABORTED');
                gate.rested([url]);
                now += 1_000;
                ask.mockResolvedValueOnce(false);
                expect(await gate.before({ id: 2, url: FILM })).toBe(false);
                expect(ask).toHaveBeenLastCalledWith(FILM, false);
                expect(await gate.before({ id: 3, url: FILM })).toBe(true);
                expect(ask).toHaveBeenCalledTimes(2);
                // His again: a jump leaves unasked.
                expect(await gate.before({ id: 4, url: FILM })).toBe(true);
                expect(ask).toHaveBeenCalledTimes(2);
            }
        );

        it('asks nothing while another of its requests is open', async () => {
            await gate.before({ id: 1, url: FILM });
            await gate.before({ id: 2, url: FILM });
            gate.completed({ id: 2 });
            now += AURORA_PLAYING_STOPPED_MS;
            expect(await gate.before({ id: 3, url: FILM })).toBe(true);
            expect(ask).not.toHaveBeenCalled();
        });

        it('does not count as open a request dropped while it waited', async () => {
            await gate.before({ id: 1, url: FILM });
            gate.completed({ id: 1 });
            now += AURORA_PLAYING_STOPPED_MS;
            const dropped = gate.before({ id: 2, url: FILM });
            gate.failed({ id: 2 }, 'net::ERR_ABORTED');
            await dropped;
            await gate.before({ id: 3, url: FILM });
            expect(ask).toHaveBeenCalledTimes(2);
        });
    });

    it('never holds another film', async () => {
        await gate.before({ id: 1, url: FILM });
        gate.failed({ id: 1 }, CUT);
        await gate.before({
            id: 2,
            url: 'http://fournisseur.test/movie/u/p/2.mkv',
        });
        expect(ask).not.toHaveBeenCalled();
    });

    it('drops it when the page cannot answer, or stays silent', async () => {
        ask.mockRejectedValueOnce(new Error('page gone'));
        await gate.before({ id: 1, url: FILM });
        gate.failed({ id: 1 }, CUT);
        expect(await gate.before({ id: 2, url: FILM })).toBe(false);

        jest.useFakeTimers();
        try {
            ask.mockReturnValue(new Promise(() => undefined));
            const request = gate.before({ id: 3, url: FILM });
            jest.advanceTimersByTime(REDEMAND_ANSWER_MS);
            expect(await request).toBe(false);
        } finally {
            jest.useRealTimers();
        }
    });
});

describe('registerMediaRedemandGate: the gate on the app’s own requests', () => {
    const send = jest.fn();
    let window: { isDestroyed: () => boolean; webContents: unknown } | null;

    beforeEach(() => {
        jest.clearAllMocks();
        window = { isDestroyed: () => false, webContents: { send } };
        registerMediaRedemandGate(
            () => window as unknown as Electron.BrowserWindow | null
        );
    });

    /**
     * What Electron does with a request: only the last listener set hears it,
     * for its own types. `cancel` false, it leaves.
     */
    const request = (id: number, url = FILM, resourceType = 'media') =>
        new Promise<{ cancel?: boolean; redirectURL?: string }>((resolve) => {
            const [filter, listener] =
                mockWebRequest.onBeforeRequest.mock.calls.at(-1) ?? [];
            if (filter?.types.includes(resourceType))
                listener({ id, url, resourceType }, resolve);
            else resolve({});
        });
    const cut = (id: number) =>
        mockWebRequest.onErrorOccurred.mock.calls[0][1]({ id, error: CUT });
    const answer = (question: number, mayGoOn: unknown) => {
        const [channel, listener] = mockIpcOn.mock.calls[0];
        expect(channel).toBe(PLAYBACK_REDEMAND_ANSWERED);
        listener({}, question, mayGoOn);
    };

    it('listens to films and episodes only, never to the lists or the pictures', () => {
        for (const listen of Object.values(mockWebRequest))
            expect(listen.mock.calls[0][0]).toEqual({
                urls: ['http://*/*', 'https://*/*'],
                types: ['media'],
            });
    });

    it.each([
        [true, false],
        [false, true],
        ['yes', true],
    ])('asks the page: %s answered, dropped %s', async (said, cancel) => {
        expect(await request(1)).toEqual({ cancel: false });
        cut(1);
        const held = request(2);
        await Promise.resolve();
        expect(send).toHaveBeenCalledWith(
            PLAYBACK_REDEMAND_ASKED,
            1,
            FILM,
            true
        );
        answer(1, said);
        expect(await held).toEqual({ cancel });
    });

    it('asks about the films the page put to sleep, whatever else it says', async () => {
        const listener = mockIpcOn.mock.calls.find(
            ([channel]) => channel === PLAYBACK_FILMS_RESTED
        )?.[1];
        await request(1);
        mockWebRequest.onCompleted.mock.calls[0][1]({ id: 1 });
        for (const said of [undefined, FILM, [42, null]]) listener({}, said);
        expect(await request(2)).toEqual({ cancel: false });
        expect(send).not.toHaveBeenCalled();
        mockWebRequest.onCompleted.mock.calls[0][1]({ id: 2 });
        listener({}, [42, FILM]);
        const held = request(3);
        await Promise.resolve();
        expect(send).toHaveBeenCalledWith(
            PLAYBACK_REDEMAND_ASKED,
            1,
            FILM,
            false
        );
        answer(1, true);
        expect(await held).toEqual({ cancel: false });
    });

    it('sends nothing for a window that is gone', async () => {
        await request(1);
        cut(1);
        window = null;
        expect(await request(2)).toEqual({ cancel: true });
        expect(send).not.toHaveBeenCalled();
    });

    // Idea 55 sends pictures elsewhere by the same event of Electron.
    it.each([
        ['no site of pictures moved', {}, {}],
        [
            'one did',
            { 'http://ancien.test': 'http://neuf.test' },
            { redirectURL: 'http://neuf.test/a.png' },
        ],
    ])('still holds a cut film when %s', async (_what, moved, picture) => {
        redirectMovedPictures(moved);
        try {
            expect(
                await request(9, 'http://ancien.test/a.png', 'image')
            ).toEqual(picture);
            expect(await request(1)).toEqual({ cancel: false });
            cut(1);
            const held = request(2);
            await Promise.resolve();
            expect(send).toHaveBeenCalledTimes(1);
            answer(send.mock.calls[0][1], false);
            expect(await held).toEqual({ cancel: true });
        } finally {
            redirectMovedPictures({});
        }
    });

    it.each([
        ['a film is dropped', 'media', true],
        ['a picture leaves as it is', 'image', false],
    ] as const)('answers when its taker fails: %s', async (_, kind, cancel) => {
        const said = jest.spyOn(console, 'error').mockImplementation();
        // As `new URL()` does: the error carries the address, password and all.
        const failure = Object.assign(new TypeError('Invalid URL'), {
            input: FILM,
        });
        beforeRequestsOf(kind, () => {
            throw failure;
        });
        try {
            expect(await request(1, FILM, kind)).toEqual({ cancel });
            expect(said.mock.calls).toEqual([
                [`[Requests] No answer for a ${kind}: TypeError: Invalid URL`],
            ]);
        } finally {
            beforeRequestsOf('image', null);
            said.mockRestore();
        }
    });

    it('forgets a film read to its end', async () => {
        await request(1);
        mockWebRequest.onCompleted.mock.calls[0][1]({ id: 1 });
        cut(1);
        expect(await request(2)).toEqual({ cancel: false });
        expect(send).not.toHaveBeenCalled();
    });
});
