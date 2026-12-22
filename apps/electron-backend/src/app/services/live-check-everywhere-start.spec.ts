import { liveCheckEverywhereDelayMs } from './live-check-everywhere-start';

describe('liveCheckEverywhereDelayMs (3R-T1, C230 a′)', () => {
    it('starts 20 s after the launch in the app', () => {
        expect(liveCheckEverywhereDelayMs({})).toBe(20_000);
    });

    it('stays off in the e2e runs and the speed benches', () => {
        expect(
            liveCheckEverywhereDelayMs({ IPTVNATOR_E2E_DATA_DIR: 'C:/e2e' })
        ).toBe(-1);
    });

    it('takes the delay one sets, the e2e runs included', () => {
        expect(
            liveCheckEverywhereDelayMs({
                IPTVNATOR_E2E_DATA_DIR: 'C:/e2e',
                AURORA_LIVE_CHECK_EVERYWHERE_MS: '1500',
            })
        ).toBe(1500);
        expect(
            liveCheckEverywhereDelayMs({ AURORA_LIVE_CHECK_EVERYWHERE_MS: '0' })
        ).toBe(0);
    });

    it('a wrong value is no delay', () => {
        for (const value of ['', ' ', 'soon', '-5'])
            expect(
                liveCheckEverywhereDelayMs({
                    AURORA_LIVE_CHECK_EVERYWHERE_MS: value,
                })
            ).toBe(20_000);
    });
});
