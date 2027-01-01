import { MiniPlayerObstacles } from '@iptvnator/ui/components/mini-player-keep-clear';
import { watchMiniObstacles } from './mini-player-obstacle-watch';

/** jsdom lays nothing out: the sizes change by hand (`fire`). */
class FakeSizes {
    static all: FakeSizes[] = [];
    readonly observed = new Set<Element>();
    constructor(private readonly callback: () => void) {
        FakeSizes.all.push(this);
    }
    observe(element: Element): void {
        this.observed.add(element);
    }
    unobserve(element: Element): void {
        this.observed.delete(element);
    }
    disconnect(): void {
        this.observed.clear();
    }
    fire(): void {
        this.callback();
    }
}

describe('watchMiniObstacles (4b-1, what the PC mini must not cover moves)', () => {
    const view = window as unknown as { ResizeObserver: unknown };
    const real = view.ResizeObserver;
    let obstacles: MiniPlayerObstacles;
    let page: HTMLElement;
    let changed: jest.Mock;
    let stop: (() => void) | null;

    beforeEach(() => {
        FakeSizes.all = [];
        view.ResizeObserver = FakeSizes;
        obstacles = new MiniPlayerObstacles();
        page = document.body.appendChild(document.createElement('main'));
        changed = jest.fn();
        stop = null;
    });

    afterEach(() => {
        stop?.();
        page.remove();
        view.ResizeObserver = real;
    });

    const start = () => {
        stop = watchMiniObstacles(document, obstacles, changed);
        changed.mockClear();
        return FakeSizes.all[0];
    };
    const child = (parent: HTMLElement) =>
        parent.appendChild(document.createElement('div'));
    const frame = () =>
        new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

    it('follows the size of each mark and of all that is around it, until it is gone', async () => {
        const column = child(page);
        const release = obstacles.add(child(column));
        const sizes = start();

        expect(sizes.observed.has(column)).toBe(true);
        expect(sizes.observed.has(page)).toBe(true);
        expect(sizes.observed.has(document.body)).toBe(true);
        sizes.fire();
        expect(changed).toHaveBeenCalledTimes(1);

        release();
        await Promise.resolve();
        expect(changed).toHaveBeenCalledTimes(2);
        expect(sizes.observed.size).toBe(0);
    });

    it('follows a mark that comes later, and the buttons that come and go in a row', async () => {
        const sizes = start();
        const row = child(page);
        obstacles.add(row, 'parts');
        await Promise.resolve();
        expect(changed).toHaveBeenCalledTimes(1);

        const button = child(row);
        await Promise.resolve();
        expect(changed).toHaveBeenCalledTimes(2);
        expect(sizes.observed.has(button)).toBe(true);

        button.remove();
        await Promise.resolve();
        expect(changed).toHaveBeenCalledTimes(3);
        expect(sizes.observed.has(button)).toBe(false);
    });

    it('reads again as any part of the page scrolls', () => {
        obstacles.add(child(page));
        start();
        page.dispatchEvent(new Event('scroll'));
        expect(changed).toHaveBeenCalledTimes(1);
    });

    it('reads again once what was moving it has settled: an entrance, a glide', async () => {
        const column = child(page);
        obstacles.add(child(column));
        let settle: () => void = () => undefined;
        const glide = {
            playState: 'running',
            finished: new Promise<void>((resolve) => (settle = resolve)),
        };
        column.getAnimations = () => [glide as unknown as Animation];
        const sizes = start();
        await frame();
        sizes.fire();
        await frame();
        changed.mockClear();

        settle();
        await glide.finished;
        await Promise.resolve();
        // Once, though the same glide was seen twice.
        expect(changed).toHaveBeenCalledTimes(1);
    });

    it('lets go of everything once the mini is gone', async () => {
        const row = child(page);
        obstacles.add(row, 'parts');
        const sizes = start();
        stop?.();

        page.dispatchEvent(new Event('scroll'));
        child(row);
        obstacles.add(child(page));
        await Promise.resolve();
        await frame();
        expect(changed).not.toHaveBeenCalled();
        expect(sizes.observed.size).toBe(0);
    });
});
