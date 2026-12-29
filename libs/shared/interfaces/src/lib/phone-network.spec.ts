import {
    internetWorks,
    lacksInternet,
    onCountedNetwork,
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
};

describe('phone-network', () => {
    afterEach(() => {
        Reflect.deleteProperty(globalThis, 'AuroraPhone');
        Reflect.deleteProperty(navigator, 'connection');
        Reflect.deleteProperty(navigator, 'onLine');
    });

    it.each([
        ['the Wi-Fi at home', HOME, false, false],
        ['a mobile network', { ...HOME, counted: true }, true, false],
        ['data saved', { ...HOME, counted: true, saving: true }, true, true],
        ['abroad, even free', { ...HOME, abroad: true }, true, false],
    ])('in the app, %s: Android’s word', (_, network, counted, saves) => {
        // The browser's own guess says the opposite each time.
        browserSays({ type: counted ? 'wifi' : 'cellular', saveData: !saves });
        inTheApp(network);
        expect([onCountedNetwork(), savesData()]).toEqual([counted, saves]);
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
        browserSays(connection);
        expect([onCountedNetwork(), savesData()]).toEqual([counted, saves]);
        // The app, before Android's first word: the same.
        inTheApp();
        expect([onCountedNetwork(), savesData()]).toEqual([counted, saves]);
    });
});
