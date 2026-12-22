import { ComponentFixture, TestBed } from '@angular/core/testing';
import { VodDetailsRouteComponent } from './vod-details-route.component';
import {
    configureVodDetailsRouteTestBed,
    createVodDetailsRouteStubs,
    resetVodDetailsRouteStubs,
    silenceRouteLogging,
} from './vod-details-route.harness';

/**
 * Auto-failover: what happens when the preference is stored, or cannot be.
 * Split from the playback-actions spec to keep both inside the repository's
 * file-size rule.
 */
describe('VodDetailsRouteComponent — auto-failover', () => {
    let fixture: ComponentFixture<VodDetailsRouteComponent>;
    let restoreLogging: (() => void) | undefined;
    const stubs = createVodDetailsRouteStubs();
    const { snackBarOpen, updateSettings } = stubs;

    beforeEach(async () => {
        restoreLogging = silenceRouteLogging();
        resetVodDetailsRouteStubs(stubs);
        await configureVodDetailsRouteTestBed(stubs);

        fixture = TestBed.createComponent(VodDetailsRouteComponent);
    });

    afterEach(() => {
        restoreLogging?.();
    });

    beforeEach(() => {
        updateSettings.mockReset().mockResolvedValue(undefined);
        snackBarOpen.mockClear();
    });

    it('tells the user when the preference could not be stored', async () => {
        // updateSettings patches memory and REJECTS on a failed write, so
        // without this the toggle looks saved and silently reverts on the
        // next start — and the rejection is unhandled.
        updateSettings.mockRejectedValue(new Error('disk full'));

        fixture.componentInstance.setAutoFailover(true);
        await Promise.resolve();
        await Promise.resolve();

        expect(snackBarOpen).toHaveBeenCalledWith(
            'SETTINGS.SETTINGS_SAVE_FAILED',
            'CLOSE',
            expect.anything()
        );
    });

    it('stays quiet when the write succeeds', async () => {
        fixture.componentInstance.setAutoFailover(true);
        await Promise.resolve();
        await Promise.resolve();

        expect(updateSettings).toHaveBeenCalledWith({
            vodAutoFailover: true,
        });
        expect(snackBarOpen).not.toHaveBeenCalled();
    });
});
