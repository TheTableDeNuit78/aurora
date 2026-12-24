import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ChannelLogoOutlineDirective } from './channel-logo-outline.directive';

@Component({
    imports: [ChannelLogoOutlineDirective],
    changeDetection: ChangeDetectionStrategy.OnPush,
    template: `@for (logo of logos(); track $index) {
        <img [appChannelLogoOutline]="44" [src]="logo" alt="" />
    }`,
})
class HostComponent {
    readonly logos = signal<string[]>([]);
}

const FRANCE_3 = 'https://logos.example/france-3.png';
const BREIZH = 'https://logos.example/tv-breizh.png';

/** The PC and the browser's drawing, which jsdom does not have. */
describe('ChannelLogoOutlineDirective', () => {
    const page = window as unknown as { electron?: unknown };
    const before = page.electron;
    const urls = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
    const decode = HTMLImageElement.prototype.decode;
    const { devicePixelRatio, matchMedia } = window;
    let bytes: jest.Mock;
    let pen: Record<string, unknown> & { drawImage: jest.Mock };
    let lines: number;

    beforeEach(() => {
        lines = 0;
        bytes = jest.fn(async () => new Uint8Array([1]));
        page.electron = { channelLogoBytes: bytes };
        pen = { drawImage: jest.fn() };
        const canvas = HTMLCanvasElement.prototype;
        jest.spyOn(canvas, 'getContext').mockImplementation(() => pen as never);
        jest.spyOn(canvas, 'toDataURL').mockImplementation(
            () => `data:image/png;base64,line${++lines}`
        );
        const image = HTMLImageElement.prototype;
        jest.spyOn(image, 'complete', 'get').mockReturnValue(false);
        jest.spyOn(image, 'naturalWidth', 'get').mockReturnValue(200);
        jest.spyOn(image, 'naturalHeight', 'get').mockReturnValue(100);
        image.decode = async () => undefined;
        URL.createObjectURL = () => 'blob:logo';
        URL.revokeObjectURL = () => undefined;
    });

    afterEach(() => {
        jest.restoreAllMocks();
        page.electron = before;
        HTMLImageElement.prototype.decode = decode;
        URL.createObjectURL = urls.create;
        URL.revokeObjectURL = urls.revoke;
        Object.assign(window, { devicePixelRatio, matchMedia });
    });

    const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
    const open = () => {
        const fixture = TestBed.createComponent(HostComponent);
        const images = () => [
            ...(fixture.nativeElement as HTMLElement).querySelectorAll('img'),
        ];
        return {
            images,
            show: (...logos: string[]) => {
                fixture.componentInstance.logos.set(logos);
                fixture.detectChanges();
                return images();
            },
        };
    };
    const load = async (...images: HTMLImageElement[]) => {
        for (const image of images) image.dispatchEvent(new Event('load'));
        await settle();
    };
    const line = (image: HTMLImageElement) =>
        /line\d+/.exec(image.style.content)?.[0] ?? null;

    it('draws a logo’s line once for all its rows, only when it has loaded, and has it at once when it comes back', async () => {
        const list = open();
        const rows = list.show(FRANCE_3, FRANCE_3);
        await settle();
        // Far down the list, a lazy logo asks for nothing.
        expect(bytes).not.toHaveBeenCalled();

        await load(...rows);
        expect(rows.map(line)).toEqual(['line1', 'line1']);
        expect(bytes.mock.calls).toEqual([[FRANCE_3]]);
        // 200 × 100 in a square of 44: 44 × 22 in its middle, the line around
        // it. The blur of `drop-shadow(0 0 1px)` is 2 here.
        expect(pen).toMatchObject({ shadowColor: '#fff', shadowBlur: 2 });
        expect(pen.drawImage.mock.calls).toEqual([
            [expect.any(HTMLImageElement), 0, 11, 44, 22],
        ]);
        // The picture stays the logo's: what else reads it sees no change.
        expect(rows[0].src).toBe(FRANCE_3);

        list.show();
        const [back] = list.show(FRANCE_3);
        expect(line(back)).toBe('line1');
        await load(back);
        expect(bytes).toHaveBeenCalledTimes(1);
    });

    it('never shows the logo of the channel a row had before', async () => {
        const answers: ((value: Uint8Array) => void)[] = [];
        bytes.mockImplementation(
            () => new Promise((resolve) => answers.push(resolve))
        );
        const list = open();
        const [row] = list.show(FRANCE_3);
        await load(row);
        expect(list.show(BREIZH)[0]).toBe(row);

        answers[0](new Uint8Array([1]));
        await settle();
        expect(lines).toBe(1);
        expect(line(row)).toBeNull();

        // Drawn and shown, it goes as soon as the next one has loaded.
        list.show(FRANCE_3);
        await load(row);
        expect(line(row)).toBe('line1');
        list.show(BREIZH);
        await load(row);
        expect(line(row)).toBeNull();
        answers[1](new Uint8Array([1]));
        await settle();
        expect(line(row)).toBe('line2');
    });

    it('draws the logos of the page again when the window goes to a screen of another scale', async () => {
        const asked: { media: string; change: () => void }[] = [];
        window.matchMedia = ((media: string) => ({
            addEventListener: (_: string, change: () => void) =>
                asked.push({ media, change }),
        })) as never;
        const goTo = async (scale: number) => {
            window.devicePixelRatio = scale;
            asked.at(-1)?.change();
            await settle();
        };
        jest.spyOn(
            HTMLImageElement.prototype,
            'complete',
            'get'
        ).mockReturnValue(true);
        window.devicePixelRatio = 1;
        const list = open();
        const [row, gone] = list.show(FRANCE_3, BREIZH);
        await settle();
        expect([row, gone].map(line)).toEqual(['line1', 'line2']);
        list.show(FRANCE_3);

        await goTo(1.5);
        expect(line(row)).toBe('line3');
        expect(pen.drawImage.mock.calls.at(-1)?.slice(1)).toEqual([
            0, 16.5, 66, 33,
        ]);
        await goTo(1);
        expect(line(row)).toBe('line1');
        expect(asked.map(({ media }) => media)).toEqual([
            '(resolution: 1dppx)',
            '(resolution: 1.5dppx)',
            '(resolution: 1dppx)',
        ]);
        // Two at first, then the one still there.
        expect(bytes).toHaveBeenCalledTimes(3);
    });

    it.each([
        ['on the phone’s page, without the PC', () => delete page.electron],
        ['with no picture there', () => bytes.mockResolvedValue(null)],
        ['with a PC that fails', () => bytes.mockRejectedValue(new Error())],
        [
            'when it cannot be read',
            () =>
                (HTMLImageElement.prototype.decode = () =>
                    Promise.reject(new Error())),
        ],
    ])('leaves the logo as it is, and asks once, %s', async (_, broken) => {
        broken();
        const list = open();
        await load(...list.show(FRANCE_3));
        list.show();
        const [row] = list.show(FRANCE_3);
        await load(row);
        expect(line(row)).toBeNull();
        expect(bytes.mock.calls.length).toBeLessThanOrEqual(1);
    });

    it('draws four logos at a time, the next as soon as one is done', async () => {
        const answers: ((value: Uint8Array) => void)[] = [];
        bytes.mockImplementation(
            () => new Promise((resolve) => answers.push(resolve))
        );
        const list = open();
        const logos = [1, 2, 3, 4, 5, 6].map((n) => `${FRANCE_3}?${n}`);
        await load(...list.show(...logos));
        expect(bytes).toHaveBeenCalledTimes(4);

        answers[0](new Uint8Array([1]));
        await settle();
        expect(bytes).toHaveBeenCalledTimes(5);
        expect(list.images().map(line)).toEqual([
            'line1',
            null,
            null,
            null,
            null,
            null,
        ]);
    });
});
