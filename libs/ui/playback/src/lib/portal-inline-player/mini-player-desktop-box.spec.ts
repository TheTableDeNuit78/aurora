import {
    MINI_DESKTOP_MARGIN,
    MINI_DESKTOP_MIN_WIDTH,
    MINI_DESKTOP_STORAGE_KEY,
    MINI_DESKTOP_WIDTH,
    MiniArea,
    MiniRect,
    clampMiniDesktopWidth,
    clearMiniDesktopRect,
    defaultMiniDesktopBox,
    maxMiniDesktopWidth,
    miniDesktopHeight,
    miniDesktopPictureHeight,
    miniDesktopRect,
    nearestMiniCorner,
    readMiniArea,
    readMiniDesktopBox,
    resizeMiniDesktopBox,
    saveMiniDesktopBox,
} from './mini-player-desktop-box';

/** mini.html's frame: 1280 × 800, its top bar 81 px high (18 + 44 + 18 + 1). */
const AREA: MiniArea = { left: 0, top: 81, width: 1280, height: 719 };

function memoryStorage(): Storage {
    const values = new Map<string, string>();
    return {
        get length() {
            return values.size;
        },
        clear: () => values.clear(),
        getItem: (key) => values.get(key) ?? null,
        key: (index) => Array.from(values.keys())[index] ?? null,
        removeItem: (key) => values.delete(key),
        setItem: (key, value) => values.set(key, String(value)),
    };
}

describe('the PC mini-player box (4b-1, mini.html frame 1)', () => {
    it('is the mock-up size: 392 wide, a 220 px picture, 278 in all', () => {
        expect(Math.round(miniDesktopPictureHeight(MINI_DESKTOP_WIDTH))).toBe(
            219
        );
        expect(Math.round(miniDesktopHeight(MINI_DESKTOP_WIDTH))).toBe(277);
        // mini.html:95 (`.i2-cible` 392 × 278): the picture is laid out at 220.
        expect(miniDesktopHeight(MINI_DESKTOP_WIDTH)).toBeGreaterThan(277);
        expect(miniDesktopHeight(MINI_DESKTOP_WIDTH)).toBeLessThan(278);
    });

    it('starts bottom right, 392 wide, 28 px from the area edges', () => {
        const box = defaultMiniDesktopBox(AREA);
        expect(box).toEqual({ corner: 'bottom-right', width: 392 });
        const rect = miniDesktopRect(box.corner, box.width, AREA);
        expect(rect.x).toBe(1280 - MINI_DESKTOP_MARGIN - 392);
        expect(rect.y + rect.height).toBeCloseTo(800 - MINI_DESKTOP_MARGIN, 6);
    });

    it('sits in each corner 28 px from the area, under the top bar', () => {
        const width = 392;
        const height = miniDesktopHeight(width);
        expect(miniDesktopRect('top-left', width, AREA)).toEqual({
            x: 28,
            y: 81 + 28,
            width,
            height,
        });
        expect(miniDesktopRect('top-right', width, AREA)).toMatchObject({
            x: 1280 - 28 - width,
            y: 109,
        });
        expect(miniDesktopRect('bottom-left', width, AREA)).toMatchObject({
            x: 28,
            y: 800 - 28 - height,
        });
    });

    it('settles in the corner nearest to its middle', () => {
        const at = (x: number, y: number) =>
            nearestMiniCorner({ x, y, width: 392, height: 278 }, AREA);
        // mini.html:125: lifted at 300/299 under the bar → « en bas à gauche ».
        expect(at(300, 81 + 299)).toBe('bottom-left');
        expect(at(20, 90)).toBe('top-left');
        expect(at(900, 90)).toBe('top-right');
        expect(at(900, 500)).toBe('bottom-right');
    });

    describe('stands clear of what it must never cover', () => {
        /** 1280 × 720, its top bar 92 px high: the Settings as measured. */
        const LOW: MiniArea = { left: 0, top: 92, width: 1280, height: 628 };
        let HEIGHT: number;
        beforeEach(() => {
            HEIGHT = miniDesktopHeight(392);
        });
        const at = (
            corner: Parameters<typeof miniDesktopRect>[0],
            boxes: readonly MiniRect[],
            area = LOW
        ) =>
            clearMiniDesktopRect(
                miniDesktopRect(corner, 392, area),
                boxes,
                area
            );
        const box = (
            x: number,
            y: number,
            width: number,
            height: number
        ): MiniRect => ({ x, y, width, height });

        it('rises over the Settings cards, as near as the top bar lets it', () => {
            // The first two rows, their last two columns (156 px, 16 apart).
            const cards = [374, 546].flatMap((y) => [
                box(770, y, 227, 156),
                box(1013, y, 227, 156),
            ]);
            const rest = miniDesktopRect('bottom-right', 392, LOW);
            expect(rest.y + rest.height).toBeGreaterThan(546);

            const rect = at('bottom-right', cards);
            expect(rect).toEqual({ ...rest, y: 92 });
            expect(rect.y + rect.height).toBeLessThan(374);
        });

        it('stays at rest beside them, or when they have no size (hidden)', () => {
            const rest = miniDesktopRect('bottom-right', 392, LOW);
            expect(
                at('bottom-right', [
                    box(600, 500, 259, 156),
                    box(900, 500, 0, 0),
                    box(900, 200, 227, 156),
                ])
            ).toEqual(rest);
        });

        it('clears the save bar and the buttons together, at the nearest free place', () => {
            const buttons = box(880, 300, 120, 44);
            const bar = box(280, 630, 720, 62);
            // Over the bar alone, it would cover the buttons.
            expect(630 - 12 - HEIGHT).toBeLessThan(344);
            const free = at('bottom-right', [buttons, bar], {
                ...LOW,
                top: 0,
                height: 720,
            });
            expect(free.y).toBeCloseTo(300 - 12 - HEIGHT, 6);
            // Between them when it fits there.
            const between = at('bottom-right', [box(880, 100, 120, 44), bar]);
            expect(between.y).toBeCloseTo(630 - 12 - HEIGHT, 6);
        });

        it('comes down under them from a corner of the top, never lower than one of the bottom', () => {
            const rest = miniDesktopRect('top-right', 392, LOW);
            expect(at('top-right', [box(900, 130, 120, 44)])).toEqual({
                ...rest,
                y: 130 + 44 + 12,
            });
            expect(
                at('top-right', [box(900, 130, 120, 400)]).y
            ).toBeLessThanOrEqual(miniDesktopRect('bottom-right', 392, LOW).y);
        });

        it('covers the least it can when no place is free, the nearest to its rest', () => {
            const rest = miniDesktopRect('bottom-right', 392, LOW);
            // A card as high as the area: wherever it goes, it is on it.
            const wall = box(900, 92, 120, 628);
            expect(at('bottom-right', [wall])).toEqual(rest);
            // A button with it: that one at least is left free.
            const button = box(1100, 600, 120, 44);
            expect(at('bottom-right', [wall, button]).y).toBeCloseTo(
                600 - 12 - HEIGHT,
                6
            );
        });
    });

    it('sizes from its grip, its corner fixed, 16/9 kept, within bounds', () => {
        const start = { corner: 'bottom-left' as const, width: 392 };
        // The grip faces the middle (top right here): right or up grows it.
        expect(resizeMiniDesktopBox(start, 40, 0, AREA).width).toBe(432);
        expect(resizeMiniDesktopBox(start, 0, -45, AREA).width).toBe(472);
        expect(resizeMiniDesktopBox(start, -40, 0, AREA).width).toBe(352);
        // Bottom right: the grip is top left, so left grows it.
        expect(
            resizeMiniDesktopBox(
                { corner: 'bottom-right', width: 392 },
                -40,
                0,
                AREA
            ).width
        ).toBe(432);
        // Top left: the grip is bottom right, so down grows it.
        expect(
            resizeMiniDesktopBox(
                { corner: 'top-left', width: 392 },
                0,
                45,
                AREA
            ).width
        ).toBe(472);
        expect(resizeMiniDesktopBox(start, -500, 0, AREA).width).toBe(
            MINI_DESKTOP_MIN_WIDTH
        );
        expect(resizeMiniDesktopBox(start, 2000, 0, AREA).width).toBe(
            maxMiniDesktopWidth(AREA)
        );
        expect(resizeMiniDesktopBox(start, 40, 0, AREA).corner).toBe(
            'bottom-left'
        );
    });

    it('never grows past 60 % of the area, nor out of its height', () => {
        expect(maxMiniDesktopWidth(AREA)).toBe(1280 * 0.6);
        const short: MiniArea = { left: 0, top: 81, width: 1280, height: 400 };
        const max = maxMiniDesktopWidth(short);
        expect(miniDesktopHeight(max)).toBeCloseTo(400 - 2 * 28, 6);
        // An area too small for the minimum: the largest that fits.
        const tiny: MiniArea = { left: 0, top: 0, width: 360, height: 300 };
        expect(clampMiniDesktopWidth(392, tiny)).toBe(
            maxMiniDesktopWidth(tiny)
        );
    });

    it('keeps its corner and width between two sessions, apart from the phone', () => {
        const storage = memoryStorage();
        expect(readMiniDesktopBox(storage)).toBeNull();
        saveMiniDesktopBox(storage, { corner: 'top-left', width: 431.6 });
        expect(storage.getItem(MINI_DESKTOP_STORAGE_KEY)).toBe(
            '{"corner":"top-left","width":432}'
        );
        expect(readMiniDesktopBox(storage)).toEqual({
            corner: 'top-left',
            width: 432,
        });
        expect(storage.getItem('aurora:mini-lecteur')).toBeNull();
    });

    it('reads nothing from a broken, foreign or refused entry', () => {
        const storage = memoryStorage();
        for (const raw of [
            '{',
            '{"corner":"middle","width":400}',
            '{"corner":"top-left","width":-3}',
            '{"corner":"top-left","width":"400"}',
            'null',
        ]) {
            storage.setItem(MINI_DESKTOP_STORAGE_KEY, raw);
            expect(readMiniDesktopBox(storage)).toBeNull();
        }
        const refusing = {
            getItem: () => {
                throw new Error('refused');
            },
            setItem: () => {
                throw new Error('full');
            },
        } as unknown as Storage;
        expect(readMiniDesktopBox(refusing)).toBeNull();
        expect(() =>
            saveMiniDesktopBox(refusing, { corner: 'top-left', width: 400 })
        ).not.toThrow();
        expect(readMiniDesktopBox(null)).toBeNull();
    });

    it('reads the area under the top bar', () => {
        const header = document.createElement('app-workspace-shell-header');
        document.body.appendChild(header);
        header.getBoundingClientRect = () =>
            ({ top: 0, bottom: 81, height: 81 }) as DOMRect;
        const area = readMiniArea(document);
        expect(area.top).toBe(81);
        expect(area.height).toBe(window.innerHeight - 81);
        header.remove();
        expect(readMiniArea(document).top).toBe(0);
    });
});
