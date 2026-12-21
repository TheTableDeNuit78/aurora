import { fillStartDelayMs } from './series-backdrop-fill.instance';
import { xtreamDailyUpdateStartDelayMs } from './xtream-daily-update-start';

describe('xtreamDailyUpdateStartDelayMs (R5)', () => {
    it('starts after the first screens and before the backdrop fill, off in the e2e runs unless asked', () => {
        expect(xtreamDailyUpdateStartDelayMs({})).toBe(30_000);
        // Before the fill: it then finds the updated accounts filled.
        expect(xtreamDailyUpdateStartDelayMs({})).toBeLessThan(
            fillStartDelayMs({}) ?? 0
        );
        expect(
            xtreamDailyUpdateStartDelayMs({ IPTVNATOR_E2E_DATA_DIR: 'C:/e2e' })
        ).toBe(-1);
        expect(
            xtreamDailyUpdateStartDelayMs({
                IPTVNATOR_E2E_DATA_DIR: 'C:/e2e',
                AURORA_XTREAM_DAILY_UPDATE_START_MS: '0',
            })
        ).toBe(0);
        expect(
            xtreamDailyUpdateStartDelayMs({
                AURORA_XTREAM_DAILY_UPDATE_START_MS: 'soon',
            })
        ).toBe(30_000);
    });
});
