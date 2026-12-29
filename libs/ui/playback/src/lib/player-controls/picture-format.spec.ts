import { PLAYED_BY_ANDROID } from '../phone-player/phone-video.model';
import { measurePictureBars, type PictureStill } from './picture-bars';
import { lightThrough, shadeStops } from './picture-drawn-over';
import { readPictureBars } from './picture-enlarged';
import {
    PICTURE_FORMATS,
    applyPictureFormat,
    drawnPictureFormat,
    enlargedFormat,
    nextPictureFormat,
    pictureFormatLabelKey,
    supportedPictureFormats,
} from './picture-format';

const SCREEN = 16 / 9;
const TURNED_PHONE = 19.5 / 9;

/** Presses the button until it is back to the whole picture. */
function round(picture: number | undefined, screen: number): string[] {
    const seen: string[] = [];
    let format = 'no';
    do {
        format = nextPictureFormat(format, PICTURE_FORMATS, picture, screen);
        seen.push(format);
    } while (format !== 'no' && seen.length < 10);
    return seen;
}

function videoOf(width: number, height: number): HTMLVideoElement {
    const video = document.createElement('video');
    Object.defineProperty(video, 'videoWidth', { value: width });
    Object.defineProperty(video, 'videoHeight', { value: height });
    return video;
}

function stubSupports(answer: boolean | undefined): () => void {
    const before = Object.getOwnPropertyDescriptor(globalThis, 'CSS');
    Object.defineProperty(globalThis, 'CSS', {
        configurable: true,
        value: answer === undefined ? undefined : { supports: () => answer },
    });
    return () =>
        before
            ? Object.defineProperty(globalThis, 'CSS', before)
            : delete (globalThis as { CSS?: unknown }).CSS;
}

describe('the picture formats (3R-FORMAT-IMAGE-LECTEUR-F1)', () => {
    describe('what one press of the button goes to', () => {
        it.each([
            // The film's own bars, above and below: filled takes them off,
            // and enlarging it once more would change nothing.
            ['a 2.39:1 film on a PC', 2.39, SCREEN, ['cover', 'no']],
            // Nothing around a 16:9 file: only bars inside it can be left.
            ['a 16:9 film on a PC', SCREEN, SCREEN, ['zoom', 'no']],
            ['a 4:3 channel on a PC', 4 / 3, SCREEN, ['cover', 'zoom', 'no']],
            [
                'a 16:9 film on a turned phone',
                SCREEN,
                TURNED_PHONE,
                ['cover', 'zoom', 'no'],
            ],
            // Not known yet: every step, nothing guessed.
            [
                'a picture not there yet',
                undefined,
                SCREEN,
                ['cover', 'zoom', 'no'],
            ],
        ])('%s', (_name, picture, screen, steps) => {
            expect(round(picture, screen)).toEqual(steps);
        });

        it('comes back to the whole picture from a format chosen in ⚙', () => {
            for (const format of ['fill', '16:9', '4:3', 'unknown']) {
                expect(
                    nextPictureFormat(format, PICTURE_FORMATS, 4 / 3, SCREEN)
                ).toBe('no');
            }
        });

        it('never proposes a format the browser cannot draw', () => {
            const formats = PICTURE_FORMATS.filter(
                ({ value }) => value !== 'zoom'
            );
            expect(nextPictureFormat('cover', formats, 4 / 3, SCREEN)).toBe(
                'no'
            );
        });
    });

    it('offers the enlarged picture only with `object-view-box`', () => {
        const values = () =>
            supportedPictureFormats().map(({ value }) => value);
        for (const [answer, enlarged] of [
            [true, true],
            [false, false],
            [undefined, false],
        ] as const) {
            const restore = stubSupports(answer);
            try {
                expect(values().includes('zoom')).toBe(enlarged);
                expect(values()).toContain('cover');
            } finally {
                restore();
            }
        }
    });

    it('names each format, « 16:9 » by itself', () => {
        expect(pictureFormatLabelKey('cover')).toBe(
            'EMBEDDED_MPV.PLAYER.ASPECT_FILLED'
        );
        expect(pictureFormatLabelKey('16:9')).toBeNull();
    });

    describe('what it sets on the element', () => {
        const cut = (video: HTMLVideoElement) =>
            video.style.getPropertyValue('--picture-cut');
        const sides = (video: HTMLVideoElement) =>
            video.style.getPropertyValue('--picture-sides');

        it('the format, and nothing left of it back on the whole picture', () => {
            const video = videoOf(1920, 1080);
            applyPictureFormat(video, 'zoom');
            expect(video.dataset['pictureFormat']).toBe('zoom');
            applyPictureFormat(video, 'no');
            expect(video.hasAttribute('data-picture-format')).toBe(false);
            expect(cut(video)).toBe('');
        });

        it('enlarged: the bars of a 2.39:1 film inside a 16:9 file, 12.8 % above and below', () => {
            const video = videoOf(1920, 1080);
            applyPictureFormat(video, 'zoom');
            expect(cut(video)).toBe('12.81%');
        });

        it('enlarged: a file already that wide loses nothing', () => {
            const video = videoOf(2400, 1000);
            applyPictureFormat(video, 'zoom');
            expect(cut(video)).toBe('');
        });

        it('the other formats cut nothing of the file', () => {
            const video = videoOf(1920, 1080);
            applyPictureFormat(video, 'cover');
            expect(cut(video)).toBe('');
        });

        // Idea 3 (Hugo, 22 Dec 2026 at 17:40).
        it('enlarged: the bars measured in the film, on both axes', () => {
            const video = videoOf(1920, 1080);
            applyPictureFormat(video, 'zoom:5.56:12.50');
            expect(video.dataset['pictureFormat']).toBe('zoom');
            expect([cut(video), sides(video)]).toEqual(['5.56%', '12.50%']);

            applyPictureFormat(video, 'zoom:0.00:0.00');
            expect(video.dataset['pictureFormat']).toBe('zoom');
            expect([cut(video), sides(video)]).toEqual(['', '']);

            applyPictureFormat(video, 'zoom:5.56:12.50');
            applyPictureFormat(video, 'no');
            expect([cut(video), sides(video)]).toEqual(['', '']);
        });

        it.each(['zoom:50.00:0.00', 'zoom:0.00:50.00', 'zoom:12', 'zoom:-3:0'])(
            'enlarged: %s is no cut, the widest film’s is taken',
            (format) => {
                const video = videoOf(1920, 1080);
                applyPictureFormat(video, format);
                expect([cut(video), sides(video)]).toEqual(['12.81%', '']);
            }
        );
    });
});

/** A still of a 16:9 film, its bars in pixels, their noise under a film's. */
const STILL = { width: 320, height: 180 };

function stillOf(
    {
        top = 0,
        bottom = top,
        left = 0,
        right = left,
    }: { top?: number; bottom?: number; left?: number; right?: number } = {},
    paint: (x: number, y: number) => number | undefined = () => undefined
): PictureStill {
    const { width, height } = STILL;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const film =
                x >= left &&
                x < width - right &&
                y >= top &&
                y < height - bottom;
            const grey =
                paint(x, y) ??
                (film ? 90 + ((x * 7 + y * 13) % 100) : (x + y) % 6);
            data.fill(grey, (y * width + x) * 4, (y * width + x) * 4 + 3);
        }
    }
    return { data, width, height };
}

/** A bar of so many pixels: one more is cut, half of it may show there. */
const bar = (pixels: number, of: number) => (pixels + 1) / of;
const HEIGHT_239 = bar(23, STILL.height);

function expectBars(
    bars: unknown,
    expected: { height: number; width: number }
): void {
    expect(bars).toEqual({
        height: expect.closeTo(expected.height, 5),
        width: expect.closeTo(expected.width, 5),
    });
}

describe('the bars of a film, read in one still of it (idea 3)', () => {
    it.each([
        ['a 2.39:1 film', { top: 23 }, { height: HEIGHT_239, width: 0 }],
        [
            'a 2.00:1 series',
            { top: 10 },
            { height: bar(10, STILL.height), width: 0 },
        ],
        [
            'a 4:3 series',
            { left: 40 },
            { height: 0, width: bar(40, STILL.width) },
        ],
        [
            'bars all around',
            { top: 10, left: 40 },
            {
                height: bar(10, STILL.height),
                width: bar(40, STILL.width),
            },
        ],
        ['a film without bars', {}, { height: 0, width: 0 }],
        [
            'two bars a pixel apart',
            { top: 22, bottom: 23 },
            { height: HEIGHT_239, width: 0 },
        ],
        // The film is dark on one side: the other one tells its bar.
        [
            'a dark ground',
            { top: 23, bottom: 60 },
            { height: HEIGHT_239, width: 0 },
        ],
    ])('%s', (_name, bars, expected) => {
        expectBars(measurePictureBars(stillOf(bars)), expected);
    });

    it('does not tell from a black picture, nor from half a still', () => {
        expect(measurePictureBars(stillOf({}, () => 5))).toBeNull();
        expect(
            measurePictureBars({ ...stillOf(), data: new Uint8Array(400) })
        ).toBeNull();
    });

    it('does not tell from a lit shape alone in the dark', () => {
        // A lozenge: its sides start on no common edge.
        const lozenge = (x: number, y: number) =>
            Math.abs(x - 160) + Math.abs(y - 90) * 1.7 < 150 ? 120 : 0;
        expect(measurePictureBars(stillOf({}, lozenge))).toBeNull();
    });

    it('trusts the bars above and below when the sides are too dark', () => {
        // Lit all along its top, less and less under it.
        const beam = (x: number, y: number) =>
            y >= 23 && Math.abs(x - 160) < 130 - (y - 23) * 0.9 ? 120 : 0;
        expectBars(measurePictureBars(stillOf({}, beam)), {
            height: HEIGHT_239,
            width: 0,
        });
        // No bar above either: nothing proves the film has its whole width.
        expect(
            measurePictureBars(stillOf({}, (x, y) => beam(x, y + 23)))
        ).toBeNull();
    });

    it('takes the middle of an edge that compression softened', () => {
        const soft = (x: number, y: number) =>
            Math.min(y, STILL.height - 1 - y) >= 22 + (x % 3) ? 120 : 0;
        expectBars(measurePictureBars(stillOf({}, soft)), {
            height: HEIGHT_239,
            width: 0,
        });
    });

    it('looks past the specks of a bar, and the grain of a single line', () => {
        const specks = (x: number, y: number) =>
            y === 7 ||
            (x % 100 === 50 && Math.abs(Math.min(y, 179 - y) - 8) < 4)
                ? 200
                : undefined;
        expectBars(measurePictureBars(stillOf({ top: 23 }, specks)), {
            height: HEIGHT_239,
            width: 0,
        });
    });

    it('skips what is drawn over a bar', () => {
        const words = (x: number, y: number) =>
            x >= 96 && x < 224 && y >= 164 && y < 172 ? 255 : undefined;
        const still = stillOf({ top: 23 }, words);
        expectBars(measurePictureBars(still), {
            height: bar(8, STILL.height),
            width: 0,
        });
        expectBars(
            measurePictureBars(still, {
                hidden: [{ left: 0.3, top: 0.91, right: 0.7, bottom: 0.96 }],
                light: () => 1,
            }),
            { height: HEIGHT_239, width: 0 }
        );
        // Lines of subtitles all along the bottom: the top tells.
        expectBars(
            measurePictureBars(still, {
                hidden: [{ left: 0, top: 0.6, right: 1, bottom: 1 }],
                light: () => 1,
            }),
            { height: HEIGHT_239, width: 0 }
        );
        // A line of words along the top: the bottom tells.
        const above = stillOf({ top: 23 }, (_x, y) =>
            y >= 8 && y < 16 ? 255 : undefined
        );
        expectBars(
            measurePictureBars(above, {
                hidden: [{ left: 0, top: 0, right: 1, bottom: 0.1 }],
                light: () => 1,
            }),
            { height: HEIGHT_239, width: 0 }
        );
        // A panel all along one side: the other side tells.
        for (const [left, right] of [
            [0, 0.3],
            [0.7, 1],
        ]) {
            expectBars(
                measurePictureBars(stillOf({ left: 40 }), {
                    hidden: [{ left, top: 0, right, bottom: 1 }],
                    light: () => 1,
                }),
                { height: 0, width: bar(40, STILL.width) }
            );
        }
        // Almost nothing left to read: it does not tell.
        expect(
            measurePictureBars(still, {
                hidden: [{ left: 0, top: 0, right: 0.8, bottom: 1 }],
                light: () => 1,
            })
        ).toBeNull();
    });

    it('takes no film under the player’s shades for a bar', () => {
        const light = (at: number) => (at < 0.25 || at > 0.75 ? 0.18 : 1);
        const shaded = (bars: { top?: number }) => {
            const { data, ...size } = stillOf(bars);
            return {
                ...size,
                data: Uint8ClampedArray.from(data, (value, at) => {
                    const y = Math.floor(at / 4 / STILL.width);
                    return value * light((y + 0.5) / STILL.height);
                }),
            };
        };
        expectBars(measurePictureBars(shaded({}), { hidden: [], light }), {
            height: 0,
            width: 0,
        });
        expectBars(
            measurePictureBars(shaded({ top: 23 }), { hidden: [], light }),
            { height: HEIGHT_239, width: 0 }
        );
    });
});

describe('the shades of the player over its picture (idea 3)', () => {
    const INK = 'rgba(0, 0, 0, 0.82) 0%, rgba(0, 0, 0, 0) 100%';

    it('reads a black shade, upward or downward', () => {
        const up = [
            { at: 0, opacity: 0 },
            { at: 1, opacity: 0.82 },
        ];
        const down = [
            { at: 0, opacity: 0.82 },
            { at: 1, opacity: 0 },
        ];
        expect(shadeStops(`linear-gradient(to top, ${INK})`)).toEqual(up);
        expect(shadeStops(`linear-gradient(0deg, ${INK})`)).toEqual(up);
        expect(shadeStops(`linear-gradient(to bottom, ${INK})`)).toEqual(down);
        // Chromium leaves « to bottom » out: it is where they go by themselves.
        expect(shadeStops(`linear-gradient(${INK})`)).toEqual(down);
    });

    it.each([
        'none',
        'linear-gradient(to right, rgba(0, 0, 0, 0.8) 0%, rgba(0, 0, 0, 0) 100%)',
        'linear-gradient(rgba(14, 14, 18, 0.9) 0%, rgba(0, 0, 0, 0) 100%)',
        'linear-gradient(rgb(0, 0, 0) 0%)',
    ])('%s is no shade', (background) => {
        expect(shadeStops(background)).toBeNull();
    });

    it('says the light left at each height, its own fading counted', () => {
        const shade = {
            stops: [
                { at: 0, opacity: 0 },
                { at: 1, opacity: 0.8 },
            ],
            top: 0.5,
            bottom: 1,
            opacity: 1,
        };
        expect(lightThrough(shade, 0.4)).toBe(1);
        expect(lightThrough(shade, 0.75)).toBeCloseTo(0.6);
        expect(lightThrough(shade, 1)).toBeCloseTo(0.2);
        expect(lightThrough({ ...shade, opacity: 0.5 }, 1)).toBeCloseTo(0.6);
        // Black from its very edge: nothing of it shows past that edge.
        const black = [
            { at: 0, opacity: 0.8 },
            { at: 1, opacity: 0.8 },
        ];
        expect(lightThrough({ ...shade, stops: black, bottom: 0.9 }, 0.4)).toBe(
            1
        );
        expect(
            lightThrough({ ...shade, stops: black, bottom: 0.9 }, 0.95)
        ).toBe(1);
    });
});

describe('the enlarged format, with the bars it cuts (idea 3)', () => {
    it('carries them; without bars it cuts nothing, unknown it says nothing', () => {
        expect(enlargedFormat({ height: 0.1281, width: 0 })).toBe(
            'zoom:12.81:0.00'
        );
        expect(enlargedFormat({ height: 0.005, width: 0.005 })).toBe(
            'zoom:0.00:0.00'
        );
        expect(enlargedFormat(null)).toBe('zoom');
    });

    it('is « enlarged » whatever it cuts', () => {
        const without = PICTURE_FORMATS.filter(({ value }) => value !== 'zoom');
        expect(pictureFormatLabelKey('zoom:12.81:0.00')).toBe(
            'EMBEDDED_MPV.PLAYER.ASPECT_ENLARGED'
        );
        expect(drawnPictureFormat('zoom:12.81:0.00', PICTURE_FORMATS)).toBe(
            'zoom:12.81:0.00'
        );
        expect(drawnPictureFormat('zoom:12.81:0.00', without)).toBe('cover');
        expect(drawnPictureFormat(undefined, PICTURE_FORMATS)).toBeUndefined();
    });
});

describe('the bars of the picture that shows (idea 3)', () => {
    const WHOLE_239 = { height: HEIGHT_239, width: 0 };
    /** What the page may read of its own video; null: it may not. */
    let own: PictureStill | null;
    let photograph: jest.Mock;

    beforeEach(() => {
        own = null;
        photograph = jest.fn().mockResolvedValue(stillOf({ top: 23 }));
        jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
            drawImage: jest.fn(),
            getImageData: () => {
                if (!own) {
                    throw new Error('tainted');
                }
                return own;
            },
        } as never);
        Object.defineProperty(window, 'electron', {
            configurable: true,
            value: { photographPicture: photograph },
        });
    });

    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
        delete (window as { electron?: unknown }).electron;
    });

    /** A film on a screen of jsdom's window: 1024 × 768. */
    function shownFilm({
        box = new DOMRect(0, 96, 1024, 576),
        film = 'https://provider.test/film.mkv',
        size = [1920, 1080],
    } = {}): HTMLVideoElement & { play(film: string): void } {
        const video = videoOf(size[0], size[1]);
        const play = (playing: string) =>
            Object.defineProperty(video, 'currentSrc', {
                configurable: true,
                value: playing,
            });
        play(film);
        video.getBoundingClientRect = () => box;
        return Object.assign(video, { play });
    }

    it('reads its own picture where the page may, without a photo', async () => {
        own = stillOf({ top: 10 });
        expectBars(await readPictureBars(shownFilm()), {
            height: bar(10, STILL.height),
            width: 0,
        });
        expect(photograph).not.toHaveBeenCalled();
    });

    it('asks the PC for a photo of its place where it may not', async () => {
        expectBars(await readPictureBars(shownFilm()), WHOLE_239);
        expect(photograph.mock.calls).toEqual([
            [{ left: 0, top: 0.125, right: 1, bottom: 0.875 }],
        ]);
    });

    it('photographs the picture, never the empty screen beside it', async () => {
        await readPictureBars(shownFilm({ box: new DOMRect(0, 0, 1024, 768) }));
        await readPictureBars(shownFilm({ box: new DOMRect(0, 0, 1024, 288) }));
        // Stretched, the picture is as large as its screen.
        const stretched = shownFilm({ box: new DOMRect(0, 0, 1024, 768) });
        stretched.dataset['pictureFormat'] = 'fill';
        await readPictureBars(stretched);
        expect(photograph.mock.calls).toEqual([
            [{ left: 0, top: 0.125, right: 1, bottom: 0.875 }],
            [{ left: 0.25, top: 0, right: 0.75, bottom: 0.375 }],
            [{ left: 0, top: 0, right: 1, bottom: 1 }],
        ]);
    });

    it('adds what a filled picture leaves off the screen already', async () => {
        const video = shownFilm({ box: new DOMRect(0, 0, 1024, 480) });
        video.dataset['pictureFormat'] = 'cover';
        // A sixth of the height is off screen, half of it on each side.
        photograph.mockResolvedValueOnce(stillOf({ top: 8 }));
        expectBars(await readPictureBars(video), {
            height: 1 / 12 + bar(8, STILL.height) * (5 / 6),
            width: 0,
        });
        // On a taller screen, an eighth of the width on each side.
        const tall = shownFilm({ box: new DOMRect(0, 0, 1024, 768) });
        tall.dataset['pictureFormat'] = 'cover';
        photograph.mockResolvedValueOnce(stillOf({ left: 4 }));
        expectBars(await readPictureBars(tall), {
            height: 0,
            width: 1 / 8 + bar(4, STILL.width) * (3 / 4),
        });
        // No bar left to see: what is off screen is not known to be one.
        photograph.mockResolvedValueOnce(stillOf());
        expectBars(await readPictureBars(video), { height: 0, width: 0 });
    });

    it('keeps the cut there is when it cannot be seen any more', async () => {
        const video = shownFilm();
        video.dataset['pictureFormat'] = 'zoom';
        expect(await readPictureBars(video)).toBe('keep');
        expect(photograph).not.toHaveBeenCalled();
    });

    it('drops the measure of a film that is gone', async () => {
        const video = shownFilm();
        const asked = readPictureBars(video);
        video.play('https://provider.test/next.mkv');
        expect(await asked).toBe('keep');
    });

    it('waits 400 ms for a photo, 1.5 s for one of a film Android plays, no longer', async () => {
        jest.useFakeTimers();
        photograph.mockReturnValue(new Promise(() => undefined));
        const page = globalThis as { AuroraPhone?: unknown };
        page.AuroraPhone = { tell: jest.fn(), photograph };
        const byAndroid = shownFilm();
        PLAYED_BY_ANDROID.add(byAndroid);
        try {
            for (const [video, patience] of [
                [shownFilm(), 400],
                [byAndroid, 1500],
            ] as const) {
                const heard = jest.fn();
                const asked = readPictureBars(video).then(heard);
                await jest.advanceTimersByTimeAsync(patience - 1);
                expect(heard).not.toHaveBeenCalled();
                await jest.advanceTimersByTimeAsync(1);
                await asked;
                expect(heard).toHaveBeenCalledWith(null);
            }
        } finally {
            delete page.AuroraPhone;
        }
    });

    it('believes no bars that leave the shape of no film', async () => {
        photograph.mockResolvedValueOnce(stillOf({ top: 54 }));
        expect(await readPictureBars(shownFilm())).toBeNull();
        photograph.mockResolvedValueOnce(stillOf({ left: 64 }));
        expect(await readPictureBars(shownFilm())).toBeNull();
        // One filmed upright has the shape it has: nothing to cut.
        photograph.mockResolvedValueOnce(stillOf());
        expectBars(await readPictureBars(shownFilm({ size: [1080, 1920] })), {
            height: 0,
            width: 0,
        });
    });

    it('does not tell without a photo, nor before the first picture', async () => {
        photograph.mockResolvedValueOnce(null);
        expect(await readPictureBars(shownFilm())).toBeNull();
        photograph.mockRejectedValueOnce(new Error('gone'));
        expect(await readPictureBars(shownFilm())).toBeNull();

        photograph.mockClear();
        expect(await readPictureBars(videoOf(0, 0))).toBeNull();
        expect(
            await readPictureBars(shownFilm({ box: new DOMRect(0, 0, 0, 0) }))
        ).toBeNull();
        // The mini out of the app plays in a window of its own.
        const mini = document.implementation.createHTMLDocument();
        expect(await readPictureBars(mini.adoptNode(shownFilm()))).toBeNull();
        delete (window as { electron?: unknown }).electron;
        expect(await readPictureBars(shownFilm())).toBeNull();
        expect(photograph).not.toHaveBeenCalled();
    });

    it('in the phone app: a photo of its place too; of a film Android plays, of all of it', async () => {
        const page = globalThis as { AuroraPhone?: unknown };
        const video = shownFilm();
        delete (window as { electron?: unknown }).electron;
        page.AuroraPhone = { tell: jest.fn(), photograph };
        try {
            expectBars(await readPictureBars(video), WHOLE_239);
            // The element under it is empty, and even enlarged all of it is there.
            own = stillOf({}, () => 0);
            PLAYED_BY_ANDROID.add(video);
            video.dataset['pictureFormat'] = 'zoom';
            expectBars(await readPictureBars(video), WHOLE_239);
            expect(photograph.mock.calls).toEqual([
                [{ left: 0, top: 0.125, right: 1, bottom: 0.875 }],
                [],
            ]);
            // An app older than the page takes none.
            page.AuroraPhone = { tell: jest.fn() };
            expect(await readPictureBars(video)).toBeNull();
        } finally {
            delete page.AuroraPhone;
        }
    });

    it('reads past the lines the film’s own subtitles show', async () => {
        const video = shownFilm();
        photograph.mockResolvedValue(
            stillOf({ top: 23 }, (_x, y) =>
                y >= 150 && y < 170 ? 255 : undefined
            )
        );
        const track = { mode: 'showing', activeCues: [{}] };
        Object.defineProperty(video, 'textTracks', { value: [track] });
        expectBars(await readPictureBars(video), WHOLE_239);
        // None now: whatever is lit there belongs to the picture.
        for (const none of [
            { mode: 'showing', activeCues: [] },
            { mode: 'hidden', activeCues: [{}] },
        ]) {
            Object.assign(track, none);
            expectBars(await readPictureBars(video), {
                height: bar(10, STILL.height),
                width: 0,
            });
        }
    });

    it('reads past all that the player draws over the picture', async () => {
        // A film dark at its top: the bar below is the only one to tell, under
        // the shade of the controls, a button, a title and a panel.
        const light = (y: number) =>
            Math.min(1, 1 - 0.82 * (((y + 0.5) / STILL.height - 0.5) * 2));
        const drawn = (x: number, y: number) =>
            y >= 164 && y < 172 && (x < 64 || (x >= 96 && x < 160) || x >= 256);
        photograph.mockResolvedValue(
            stillOf({}, (x, y) =>
                drawn(x, y)
                    ? 255
                    : (y >= 60 && y < 157 ? 40 : (x + y) % 6) * light(y)
            )
        );
        const styles = new Map<Element, Partial<CSSStyleDeclaration>>();
        jest.spyOn(window, 'getComputedStyle').mockImplementation(
            (element) =>
                ({
                    backgroundColor: 'rgba(0, 0, 0, 0)',
                    backgroundImage: 'none',
                    opacity: '1',
                    ...styles.get(element),
                }) as CSSStyleDeclaration
        );
        const player = document.createElement('app-portal-inline-player');
        const add = (
            name: string,
            box: DOMRect,
            style: Partial<CSSStyleDeclaration> = {}
        ) => {
            const element = player.appendChild(document.createElement(name));
            element.getBoundingClientRect = () => box;
            styles.set(element, style);
            return element;
        };
        const WHOLE = new DOMRect(0, 96, 1024, 576);
        const line = (left: number, width: number) =>
            new DOMRect(left, 96 + 524, width, 30);
        const video = shownFilm();
        add('div', WHOLE, { backgroundColor: 'rgb(0, 0, 0)' }).append(video);
        add('div', new DOMRect(0, 384, 1024, 288), {
            backgroundImage:
                'linear-gradient(to top, rgb(0, 0, 0) 0%, rgba(0, 0, 0, 0) 100%)',
            opacity: '0.82',
        });
        // A narrow one is a panel, and darkens nothing beside it.
        add('div', line(520, 60), {
            backgroundImage:
                'linear-gradient(rgb(0, 0, 0) 0%, rgb(0, 0, 0) 100%)',
        });
        // Under the picture, not over it.
        add('div', new DOMRect(0, 680, 1024, 60), {
            backgroundColor: 'rgb(20, 20, 30)',
        });
        add('button', line(0, 205));
        add('div', line(819, 205), { backgroundColor: 'rgb(0, 0, 0)' });
        // A title as wide as the picture, its words much less.
        add('p', WHOLE).textContent = 'The title';
        jest.spyOn(document, 'createRange').mockReturnValue({
            selectNodeContents: jest.fn(),
            getBoundingClientRect: () => line(307, 205),
        } as never);
        // Not on the screen now: it hides nothing.
        Object.assign(add('div', WHOLE, { backgroundColor: 'rgb(0, 0, 0)' }), {
            checkVisibility: () => false,
        });
        expectBars(await readPictureBars(video), WHOLE_239);
    });
});
