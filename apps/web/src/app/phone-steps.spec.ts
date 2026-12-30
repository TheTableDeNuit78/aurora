import { keepPhoneSteps } from './phone-steps';

interface Entry {
    key: string;
    index: number;
    url: string;
    state: unknown;
}

/** A page and its history as Chromium keeps them; jsdom has no `navigation`. */
class PhonePage extends EventTarget {
    private made = 0;
    private at = 0;
    private list: Entry[] = [this.entry('/', null)];
    readonly navigation = Object.assign(new EventTarget(), {
        entries: () => this.list.map((entry, index) => ({ ...entry, index })),
    });
    readonly history = {
        back: jest.fn(() => this.go(this.at - 1)),
        pushState: (state: unknown, _unused: string, url: string) => {
            this.list = [
                ...this.list.slice(0, this.at + 1),
                this.entry(url, state),
            ];
            this.go(this.at + 1);
        },
        replaceState: (state: unknown, _unused: string, url?: string) => {
            Object.assign(this.list[this.at], {
                state,
                url: url ?? this.list[this.at].url,
            });
            this.go(this.at);
        },
    };
    readonly location = { search: '?q=1', hash: '' };

    constructor(AuroraReopenSteps?: string) {
        super();
        if (AuroraReopenSteps !== undefined)
            Object.assign(this, { AuroraReopenSteps });
        const { navigation, history, location } = this;
        Object.defineProperties(navigation, {
            currentEntry: { get: () => navigation.entries()[this.at] },
            canGoBack: { get: () => this.at > 0 },
        });
        Object.defineProperty(history, 'state', {
            get: () => this.list[this.at].state,
        });
        Object.defineProperty(location, 'pathname', {
            get: () => this.list[this.at].url,
        });
    }

    private entry(url: string, state: unknown): Entry {
        return { key: `k${this.made++}`, index: 0, url, state };
    }

    private go(to: number): void {
        this.at = to;
        this.navigation.dispatchEvent(new Event('currententrychange'));
    }

    steps(): [string, unknown][] {
        return this.list.map(({ url, state }) => [url, state]);
    }

    asks(order: string): void {
        this.dispatchEvent(
            new CustomEvent('aurora:app', { detail: { order, args: [] } })
        );
    }
}

const HOME = { url: '/home', state: { navigationId: 1 } };
const FILMS = { url: '/films', state: { auroraPlace: { list: 40 } } };
const SHEET = { url: '/films/41', state: { item: 'film' } };

describe('phone-steps (APK-MOBILE.md, 3.14)', () => {
    const app = window as unknown as { AuroraPhone?: { tell: jest.Mock } };
    let tell: jest.Mock;

    const open = (handed?: unknown): PhonePage => {
        const page = new PhonePage(
            handed === undefined || typeof handed === 'string'
                ? handed
                : JSON.stringify(handed)
        );
        keepPhoneSteps(page as unknown as Window);
        return page;
    };
    const told = (order: string) =>
        tell.mock.calls
            .filter(([said]) => said === order)
            .map(([, arg]) => arg);
    const lastSteps = () =>
        JSON.parse(told('steps').at(-1) ?? 'null') as (typeof HOME)[] | null;

    beforeEach(() => {
        jest.useFakeTimers();
        tell = jest.fn();
        app.AuroraPhone = { tell };
    });
    afterEach(() => {
        jest.useRealTimers();
        delete app.AuroraPhone;
    });

    it('takes every step again, the last one on the screen', () => {
        const page = open([HOME, FILMS, SHEET]);

        expect(page.steps()).toEqual([
            [HOME.url, HOME.state],
            [FILMS.url, FILMS.state],
            [SHEET.url, SHEET.state],
        ]);
        expect(page.location).toMatchObject({ pathname: SHEET.url });
    });

    it('has them already when it was read again before it was ready', () => {
        const page = new PhonePage(JSON.stringify([HOME, SHEET]));
        page.history.replaceState(HOME.state, '', HOME.url);
        page.history.pushState(SHEET.state, '', SHEET.url);

        keepPhoneSteps(page as unknown as Window);

        expect(page.steps()).toHaveLength(2);
        expect(told('stepsBehind')).toEqual([true]);
    });

    it.each(['{', 'null', '{}', '[{}]', '[{"url":"//x/y"}]'])(
        'opens on its first screen for what are no steps: %s',
        (handed) => {
            expect(open(handed).steps()).toEqual([['/', null]]);
        }
    );

    it('tells where it is, with what each step last kept', () => {
        const page = open();
        page.history.replaceState(HOME.state, '', HOME.url);
        page.history.pushState(null, '', FILMS.url);
        page.history.replaceState(FILMS.state, '');
        expect(told('steps')).toEqual([]);

        jest.advanceTimersByTime(300);

        expect(told('steps')).toHaveLength(1);
        expect(lastSteps()).toEqual([
            { ...HOME, url: '/home?q=1' },
            { ...FILMS, url: '/films?q=1' },
        ]);

        page.history.back();
        jest.advanceTimersByTime(300);
        expect(lastSteps()).toEqual([{ ...HOME, url: '/home?q=1' }]);
    });

    it('tells it at once when the app is hidden', () => {
        const page = open([HOME, SHEET]);

        page.dispatchEvent(new Event('aurora:leave'));

        expect(lastSteps()).toHaveLength(2);
        jest.advanceTimersByTime(300);
        expect(told('steps')).toHaveLength(1);
    });

    it('leaves the oldest steps out of what the app keeps', () => {
        const heavy = { item: 'x'.repeat(100 * 1024) };
        open([HOME, { ...FILMS, state: heavy }, { ...SHEET, state: heavy }]);
        jest.advanceTimersByTime(300);
        expect(lastSteps()).toHaveLength(3);

        tell.mockClear();
        const heavier = { item: 'x'.repeat(200 * 1024) };
        open([HOME, { ...FILMS, state: heavy }, { ...SHEET, state: heavier }]);
        jest.advanceTimersByTime(300);
        expect(lastSteps()?.map(({ url }) => url)).toEqual(['/films/41?q=1']);
    });

    it('answers for the steps it was handed until none is left', () => {
        const page = open([HOME, SHEET]);
        expect(told('stepsBehind').at(-1)).toBe(true);

        page.asks('takeBack');
        expect(page.history.back).not.toHaveBeenCalled();

        page.asks('stepBack');
        expect(page.location).toMatchObject({ pathname: HOME.url });
        expect(told('stepsBehind').at(-1)).toBe(false);

        // Asked all the same: the app must hear that there is none.
        tell.mockClear();
        page.asks('stepBack');
        expect(page.history.back).toHaveBeenCalledTimes(1);
        expect(told('stepsBehind')).toEqual([false]);
    });

    it('leaves Back to Android when it was handed nothing', () => {
        const page = open();
        page.history.pushState(null, '', FILMS.url);

        expect(told('stepsBehind')).toEqual([]);
    });
});
