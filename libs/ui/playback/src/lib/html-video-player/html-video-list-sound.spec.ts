import type { FragmentLoaderContext, HlsConfig, LoaderCallbacks } from 'hls.js';
import {
    firstPieceTold,
    type ListedSound,
    listedSound,
    streamTableTold,
} from './html-video-list-sound';
import {
    AAC,
    AC3,
    DVB_EAC3,
    EAC3,
    H264,
    LATM,
    picturePacket,
    piece,
    programsPacket,
    streamsPacket,
    type TableStream,
} from './html-video-list-sound.spec-fixtures';

/**
 * DEFAUT-CHAINE-SON-AC3-PAR-LA-LISTE-F7: hls.js plays a Dolby channel's picture
 * alone, or nothing. Its first bytes say it before hls.js has them.
 */
describe('the sound of a list, by the table of its first piece', () => {
    const registered = (name: string): TableStream => [
        0x06,
        0x05,
        4,
        ...[...name].map((letter) => letter.charCodeAt(0)),
    ];
    const MUTE = { mute: true, relayed: true, black: false };
    const HEARD = { mute: false, relayed: false, black: false };
    /** Heard by its TS, without the relay. */
    const BY_TS = { mute: true, relayed: false, black: false };

    it.each<[string, readonly TableStream[], ListedSound]>([
        ['AC-3', [AC3], MUTE],
        ['E-AC-3', [EAC3], { ...MUTE, black: true }],
        ['a DVB AC-3', [[0x06, 0x6a, 1, 0]], MUTE],
        ['a DVB E-AC-3', [DVB_EAC3], MUTE],
        ['a DVB DTS', [[0x06, 0x7b, 1, 0]], MUTE],
        ['a DVB E-AC-3, another first', [[0x06, 0x0a, 1, 0, 0x7a, 0]], MUTE],
        ['a registered AC-3', [registered('AC-3')], MUTE],
        ['LATM', [LATM], BY_TS],
        ['LATM after a DVB E-AC-3', [DVB_EAC3, LATM], BY_TS],
        ['LATM after AC-3, which mpegts.js takes', [AC3, LATM], MUTE],
        ['LATM next to AAC', [LATM, AAC], HEARD],
        ['AAC', [AAC], HEARD],
        ['MPEG', [[0x03]], HEARD],
        ['AAC next to AC-3', [AC3, AAC], HEARD],
        ['AAC next to E-AC-3', [AAC, EAC3], { ...HEARD, black: true }],
        ['no sound', [], HEARD],
        ['a teletext', [[0x06, 0x56, 1, 0]], HEARD],
    ])('%s', (_, sounds, told) => {
        expect(listedSound(piece(H264, ...sounds))).toEqual(told);
    });

    // DEFAUT-CHAINE-ENTRELACEE-MUETTE-F6: neither hls.js nor mpegts.js says a
    // word of a picture it does not know: black, the sound alone.
    it.each<[string, readonly [TableStream, ...TableStream[]], boolean]>([
        ['MPEG-1', [[0x01], [0x03]], true],
        ['MPEG-2', [[0x02], [0x03]], true],
        ['MPEG-2, its sound in Dolby', [[0x02], DVB_EAC3], true],
        ['MPEG-4 part 2', [[0x10], AAC], true],
        ['MPEG-2 next to H.264', [[0x02], H264, AAC], false],
        ['HEVC', [[0x24], AAC], false],
        ['a radio', [AAC], false],
    ])('an old picture is the relay’s to convert: %s', (_, streams, old) => {
        const told = listedSound(piece(...streams));
        expect(told?.oldPicture ?? false).toBe(old);
        if (old) expect(told).toMatchObject({ relayed: true, black: true });
    });

    it('is told of a `.ts` as soon as its bytes bring it, once; none waited for past a second', () => {
        const tell = jest.fn<void, [ListedSound]>();
        const read = streamTableTold(tell);
        const bytes = piece([0x02], AAC);
        expect(read(bytes.subarray(0, 100))).toBe(false);
        expect(read(bytes.subarray(100, 300))).toBe(false);
        expect(tell).not.toHaveBeenCalled();
        expect(read(bytes.subarray(300))).toBe(true);
        expect(tell.mock.calls).toEqual([
            [expect.objectContaining({ oldPicture: true })],
        ]);

        const other = streamTableTold(tell);
        const half = new Uint8Array(600_000);
        expect([other(half), other(half)]).toEqual([false, true]);
        expect(tell).toHaveBeenCalledTimes(1);
    });

    it('is found past other packets, bytes lost at its start, and adaptation fields', () => {
        const bytes = Uint8Array.from([
            ...[1, 2, 3],
            ...picturePacket(),
            ...streamsPacket([H264, AAC]),
            ...programsPacket({ adaptation: 7 }),
            ...streamsPacket([H264, AAC], { starts: false }),
            ...streamsPacket([H264, AC3], { adaptation: 0 }),
        ]);
        expect(listedSound(bytes)).toEqual(MUTE);
    });

    it('never says mute of a table longer than its packet, whose end it has not', () => {
        const long = Array<TableStream>(12).fill([
            ...DVB_EAC3,
            ...[0x0a, 8, 0, 0, 0, 0, 0, 0, 0, 0],
        ]);
        expect(listedSound(piece(H264, ...long, AAC))).toEqual(HEARD);
        expect(listedSound(piece(H264, EAC3, ...long, AAC))).toEqual({
            ...HEARD,
            black: true,
        });
    });

    it.each([
        ['nothing', []],
        ['an MP4', Array<number>(600).fill(0x20)],
        ['no table', [...picturePacket(), ...picturePacket()]],
        ['no table of the streams', [...programsPacket(), ...picturePacket()]],
    ])('says nothing of %s', (_, bytes) => {
        expect(listedSound(Uint8Array.from(bytes))).toBeNull();
    });
});

describe("hls.js's loader of a channel's pieces, its first one read", () => {
    const DOLBY = piece(H264, AC3).buffer as ArrayBuffer;
    type Callbacks = LoaderCallbacks<FragmentLoaderContext>;

    function channel() {
        const events: string[] = [];
        const load = jest.fn();
        const inner = function () {
            return { load };
        };
        const tell = jest.fn<void, [ListedSound]>(() => {
            events.push('told');
        });
        const Pieces = firstPieceTold(tell);
        const hls = {
            onSuccess: jest.fn(() => events.push('hls.js: whole')),
            onProgress: jest.fn(() => events.push('hls.js: some')),
            onError: jest.fn(),
            onTimeout: jest.fn(),
        };
        /** A new loader for each piece, as hls.js does. */
        const ask = (type = 'main', callbacks: object = hls): Callbacks => {
            const context = { frag: { type } } as FragmentLoaderContext;
            const loader = new Pieces({
                loader: inner,
            } as unknown as HlsConfig);
            loader.load(context, {} as never, callbacks as Callbacks);
            const [asked, , given] = load.mock.lastCall as [
                unknown,
                unknown,
                Callbacks,
            ];
            expect(asked).toBe(context);
            return given;
        };
        return { ask, events, hls, tell };
    }
    const stats = {} as Parameters<Callbacks['onSuccess']>[1];
    const context = {} as FragmentLoaderContext;

    it('tells of its first bytes before hls.js has them, once', () => {
        const { ask, events, hls, tell } = channel();
        const given = ask();
        given.onProgress?.(stats, context, DOLBY, null);
        given.onProgress?.(stats, context, DOLBY, null);
        given.onSuccess({ url: '', data: DOLBY }, stats, context, null);
        expect(events).toEqual([
            'told',
            'hls.js: some',
            'hls.js: some',
            'hls.js: whole',
        ]);
        expect(tell).toHaveBeenCalledWith({
            mute: true,
            relayed: true,
            black: false,
        });
        // The next pieces are hls.js's alone.
        expect(ask()).toBe(hls);
    });

    it('reads a piece that comes whole, without making hls.js ask for it bit by bit', () => {
        const { ask, hls, tell } = channel();
        const { onSuccess } = hls;
        const given = ask('main', { onSuccess });
        expect(given.onProgress).toBeUndefined();
        // Empty, it says nothing yet.
        const empty = { url: '', data: new ArrayBuffer(0) };
        given.onSuccess(empty, stats, context, null);
        expect(tell).not.toHaveBeenCalled();
        given.onSuccess({ url: '', data: DOLBY }, stats, context, null);
        expect(tell).toHaveBeenCalledTimes(1);
        expect(onSuccess).toHaveBeenCalledTimes(2);
    });

    it('leaves a sound listed apart alone, and waits for the picture', () => {
        const { ask, hls, tell } = channel();
        expect(ask('audio')).toBe(hls);
        ask().onProgress?.(stats, context, DOLBY, null);
        expect(tell).toHaveBeenCalledTimes(1);
    });
});
