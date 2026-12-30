import {
    dataCosts,
    internetWorks,
    lacksInternet,
    heavyWaits,
    savesData,
} from './phone-network';

/** The app around the page, saying `network`; undefined: it said nothing. */
function inTheApp(network?: object): void {
    Object.assign(globalThis, {
        AuroraPhone: { tell: () => undefined, network },
    });
}

function browserSays(connection?: object): void {
    Object.defineProperty(navigator, 'connection', {
        configurable: true,
        value: connection,
    });
}

function browserIsOnline(value: boolean): void {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value });
}

const HOME = {
    state: 'internet',
    counted: false,
    abroad: false,
    saving: false,
    waits: false,
};
const OUTSIDE = { ...HOME, counted: true, waits: true };

describe('phone-network', () => {
    afterEach(() => {
        Reflect.deleteProperty(globalThis, 'AuroraPhone');
        Reflect.deleteProperty(navigator, 'connection');
        Reflect.deleteProperty(navigator, 'onLine');
    });

    it.each([
        ['the Wi-Fi at home', HOME, false, false, false],
        ['a mobile network', OUTSIDE, true, false, true],
        ['data saved', { ...OUTSIDE, saving: true }, true, true, true],
        // 4.62: his lists come over it (C729), a trailer by itself never.
        [
            'his mobile data allowed',
            { ...OUTSIDE, waits: false },
            false,
            false,
            true,
        ],
        [
            'a network abroad',
            { ...HOME, abroad: true, waits: true },
            true,
            false,
            true,
        ],
    ])('in the app, %s: the app’s word', (_, network, waits, saves, costs) => {
        // Of the first two, the browser's own guess says the opposite.
        browserSays({ type: waits ? 'wifi' : 'cellular', saveData: !saves });
        inTheApp(network);
        expect([heavyWaits(), savesData(), dataCosts()]).toEqual([
            waits,
            saves,
            costs,
        ]);
    });

    // 4.37: a hotel's Wi-Fi is « online » for the browser, and only Android
    // knows that the Internet answers.
    it.each([
        ['signIn', true, false],
        ['unproven', false, false],
        ['internet', false, true],
    ])('in the app, « %s »: lacks it %s, works %s', (state, lacks, works) => {
        browserIsOnline(true);
        inTheApp({ ...HOME, state });
        expect([lacksInternet(), internetWorks()]).toEqual([lacks, works]);
    });

    it('no network at all: the browser’s word, in the app too', () => {
        for (const online of [true, false]) {
            browserIsOnline(online);
            Reflect.deleteProperty(globalThis, 'AuroraPhone');
            expect([lacksInternet(), internetWorks()]).toEqual([
                !online,
                false,
            ]);
            // The browser hears of it first: Android's last word is old.
            inTheApp({ ...HOME, state: online ? 'none' : 'internet' });
            expect(lacksInternet()).toBe(!online);
        }
    });

    it.each([
        ['nothing', undefined, false, false],
        ['Wi-Fi', { type: 'wifi', saveData: false }, false, false],
        ['mobile data', { type: 'cellular' }, true, false],
        ['data saved', { type: 'wifi', saveData: true }, true, true],
    ])('a browser that says %s', (_, connection, counted, saves) => {
        const says = () => [heavyWaits(), savesData(), dataCosts()];
        browserSays(connection);
        expect(says()).toEqual([counted, saves, counted]);
        // The app, before Android's first word: the same.
        inTheApp();
        expect(says()).toEqual([counted, saves, counted]);
    });
});
