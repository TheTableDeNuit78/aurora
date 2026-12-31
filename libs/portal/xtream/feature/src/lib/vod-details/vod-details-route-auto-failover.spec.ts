import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NetworkStatusService } from '@iptvnator/services';
import { EMPTY } from 'rxjs';
import { VodDetailsRouteComponent } from './vod-details-route.component';
import {
    configureVodDetailsRouteTestBed,
    createVodDetailsRouteStubs,
    resetVodDetailsRouteStubs,
    silenceRouteLogging,
} from './vod-details-route.harness';
import { VodMultiSourceHostService } from './vod-multi-source-host.service';

/**
 * Auto-failover: what happens when the preference is stored, or cannot be, and
 * what the user is told when another copy takes over.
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
            autoFailover: true,
        });
        expect(snackBarOpen).not.toHaveBeenCalled();
    });

    it.each([
        [
            'the version, inside one account',
            { sameAccount: true, version: 'FR · ~720p', audioMayDiffer: false },
            'PORTALS.MULTI_SOURCE.SWITCHED_VERSION (FR · ~720p)',
        ],
        [
            'the account, and a dub that may change',
            { sameAccount: false, version: 'EN', audioMayDiffer: true },
            'PORTALS.MULTI_SOURCE.SWITCHED_TO (EN) — PORTALS.MULTI_SOURCE.SWITCH_AUDIO_WARNING',
        ],
        [
            'no brackets for a copy that says nothing',
            { sameAccount: true, version: '', audioMayDiffer: false },
            'PORTALS.MULTI_SOURCE.SWITCHED_VERSION',
        ],
    ])('tells %s', async (_case, told, expected) => {
        snackBarOpen.mockReturnValue({ onAction: () => EMPTY });
        jest.spyOn(
            fixture.debugElement.injector.get(VodMultiSourceHostService),
            'failover'
        ).mockResolvedValue({
            playlistName: 'Playlist 2',
            resumeSeconds: 12,
            ...told,
        });

        await fixture.componentInstance.onPlaybackFailed();

        expect(snackBarOpen).toHaveBeenCalledWith(
            expected,
            'PORTALS.MULTI_SOURCE.UNDO',
            expect.anything()
        );
    });

    it.each([
        [false, 0],
        [true, 1],
    ])(
        'spends no copy while the network is gone (online: %s)',
        async (online, asked) => {
            jest.spyOn(
                TestBed.inject(NetworkStatusService),
                'check'
            ).mockReturnValue(online);
            const failover = jest
                .spyOn(
                    fixture.debugElement.injector.get(
                        VodMultiSourceHostService
                    ),
                    'failover'
                )
                .mockResolvedValue(null);

            await fixture.componentInstance.onPlaybackFailed();

            expect(failover).toHaveBeenCalledTimes(asked);
        }
    );
});
