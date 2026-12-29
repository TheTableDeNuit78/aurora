import { TestBed } from '@angular/core/testing';
import { NetworkStatusService } from './network-status.service';

// 4-29 (idea 65; Hugo, 9 Dec 2026 at 20:50): the device's network, as the
// browser tells it.
describe('NetworkStatusService', () => {
    let onLine: jest.SpyInstance<boolean, []>;

    beforeEach(() => {
        onLine = jest.spyOn(window.navigator, 'onLine', 'get');
    });

    afterEach(() => {
        jest.restoreAllMocks();
        TestBed.resetTestingModule();
    });

    it('starts from navigator.onLine, offline included', () => {
        onLine.mockReturnValue(false);
        expect(TestBed.inject(NetworkStatusService).online()).toBe(false);
    });

    it('follows the offline and online events, and tells how long ago the network came back', () => {
        let now = 1_000;
        jest.spyOn(performance, 'now').mockImplementation(() => now);
        onLine.mockReturnValue(true);
        const network = TestBed.inject(NetworkStatusService);
        expect(network.online()).toBe(true);
        // An « online » that ends no absence is no return.
        window.dispatchEvent(new Event('online'));
        expect(network.sinceReturn()).toBe(Infinity);

        onLine.mockReturnValue(false);
        window.dispatchEvent(new Event('offline'));
        expect(network.online()).toBe(false);
        expect(network.sinceReturn()).toBe(Infinity);

        now = 5_000;
        onLine.mockReturnValue(true);
        window.dispatchEvent(new Event('online'));
        expect(network.online()).toBe(true);
        now = 5_400;
        window.dispatchEvent(new Event('online'));
        expect(network.sinceReturn()).toBe(400);
    });

    it('stops listening once destroyed', () => {
        onLine.mockReturnValue(true);
        const network = TestBed.inject(NetworkStatusService);
        TestBed.resetTestingModule();

        onLine.mockReturnValue(false);
        window.dispatchEvent(new Event('offline'));
        expect(network.online()).toBe(true);
    });

    // APK-MOBILE.md, 4.37: the browser is « online » on a hotel's Wi-Fi.
    it('in the phone app, a Wi-Fi to sign in to first is no Internet, until Android says otherwise', () => {
        const says = (state: string) => {
            Object.assign(window, {
                AuroraPhone: { tell: jest.fn(), network: { state } },
            });
            window.dispatchEvent(
                new CustomEvent('aurora:app', { detail: { order: 'network' } })
            );
        };
        onLine.mockReturnValue(true);
        const network = TestBed.inject(NetworkStatusService);
        try {
            says('signIn');
            expect([network.online(), network.signIn()]).toEqual([false, true]);
            says('internet');
            expect([network.online(), network.signIn()]).toEqual([true, false]);

            TestBed.resetTestingModule();
            says('signIn');
            expect(network.online()).toBe(true);
        } finally {
            Reflect.deleteProperty(window, 'AuroraPhone');
        }
    });

    // 4-27-RESEAU-UN-SEUL-SERVICE-F1: the time the network went, the
    // player's (injectNetworkState of 4-27, now this service).
    describe('offlineSince (4-27)', () => {
        let clock: number;

        beforeEach(() => {
            clock = 1_000;
            jest.spyOn(Date, 'now').mockImplementation(() => clock);
        });

        it('offline at first: the time it was read', () => {
            onLine.mockReturnValue(false);
            const network = TestBed.inject(NetworkStatusService);
            expect(network.online()).toBe(false);
            expect(network.offlineSince()).toBe(1_000);
        });

        it('online at first, no time; « offline » keeps its first time, « online » clears it', () => {
            onLine.mockReturnValue(true);
            const network = TestBed.inject(NetworkStatusService);
            expect(network.online()).toBe(true);
            expect(network.offlineSince()).toBeNull();
            onLine.mockReturnValue(false);
            window.dispatchEvent(new Event('offline'));
            expect(network.offlineSince()).toBe(1_000);

            clock = 5_000;
            window.dispatchEvent(new Event('offline'));
            expect(network.offlineSince()).toBe(1_000);

            onLine.mockReturnValue(true);
            window.dispatchEvent(new Event('online'));
            expect(network.online()).toBe(true);
            expect(network.offlineSince()).toBeNull();
        });

        it('an event that says the opposite of the device is not taken at its word', () => {
            onLine.mockReturnValue(true);
            const network = TestBed.inject(NetworkStatusService);
            window.dispatchEvent(new Event('offline'));
            expect(network.online()).toBe(true);
            expect(network.offlineSince()).toBeNull();
        });
    });

    // Chromium does not always send « online » (detail-failure-watch.ts).
    describe('check()', () => {
        it('catches up the « online » the window never sent, for every reader', () => {
            onLine.mockReturnValue(false);
            const network = TestBed.inject(NetworkStatusService);
            expect(network.online()).toBe(false);

            // The network is back; no event comes.
            onLine.mockReturnValue(true);
            expect(network.online()).toBe(false);
            expect(network.check()).toBe(true);
            expect(network.online()).toBe(true);
            expect(network.offlineSince()).toBeNull();
        });

        it('says offline as the device does, and keeps the first time', () => {
            jest.spyOn(Date, 'now').mockReturnValue(2_000);
            onLine.mockReturnValue(true);
            const network = TestBed.inject(NetworkStatusService);

            onLine.mockReturnValue(false);
            expect(network.check()).toBe(false);
            expect(network.offlineSince()).toBe(2_000);

            jest.spyOn(Date, 'now').mockReturnValue(9_000);
            expect(network.check()).toBe(false);
            expect(network.offlineSince()).toBe(2_000);
        });
    });
});
