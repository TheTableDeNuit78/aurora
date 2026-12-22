import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { XtreamApiService } from '@iptvnator/portal/xtream/data-access';
import { DownloadsService } from '@iptvnator/services';
import type { EpgProgram } from '@iptvnator/shared/interfaces';
import { LiveStreamLayoutComponent } from './live-stream-layout.component';
import { LIVE_RECHECK_FIRST_MS } from './live-muted-recheck';
import { setupLiveStreamLayoutNativeFixture } from './live-stream-layout-native.test-fixture';
import {
    StubWebPlayerViewComponent,
    sampleChannel,
    playlist,
} from './live-stream-layout-stubs.spec-data';

// C103 A (Hugo, 21 Nov 2026 at 21:21: « faudrait masque ceux qui ne repond
// pas pour film serie et direct »): as the old player did when a stream
// stopped for good (`PlayerHost.tsx:693-732`, D1228), Direct asks the
// provider again, with a fresh verdict, and keeps a channel that answers
// without a byte; a channel whose picture comes leaves the list.
describe('Direct keeps the channels that answer without a byte', () => {
    const {
        mutedTitles,
        mutedLive,
        hideMutedLive,
        restoreElectron,
        streamFailover,
        xtreamStore,
    } = setupLiveStreamLayoutNativeFixture();

    afterEach(restoreElectron);

    function playing() {
        const fixture = TestBed.createComponent(LiveStreamLayoutComponent);
        fixture.detectChanges();
        const component = fixture.componentInstance;
        component.playLive(sampleChannel, true);
        fixture.detectChanges();
        return { fixture, component };
    }

    /** The playback Direct holds once a channel was played. */
    function heldPlayback(component: LiveStreamLayoutComponent) {
        const playback = component.activePlayback();
        if (!playback) throw new Error('No channel is playing.');
        return playback;
    }

    it('reads the account’s list and switches back as Direct opens', () => {
        playing();

        expect(mutedTitles.restore).toHaveBeenCalledWith(playlist.id);
    });

    it('asks the provider again, with a fresh verdict, once the channel stops', () => {
        const { component } = playing();

        component.onInlinePlaybackFailed('network-error');

        expect(mutedTitles.probeTitle).toHaveBeenCalledTimes(1);
        expect(mutedTitles.probeTitle).toHaveBeenCalledWith(
            'live',
            playlist.id,
            sampleChannel.xtream_id,
            'https://example.com/live.ts',
            { userAgent: undefined, referer: undefined, origin: undefined },
            // S2-1: a 407 asks the account whether the refusal is the channel's.
            { fresh: true, confirmRefusal: expect.any(Function) }
        );
    });

    // S2-1 (Hugo, 28 Nov 2026 at 20:30): Ciné+ Classic's 407 gets the ⚠ once
    // the account shows nobody else on it; the refused address is not counted.
    it('hands the probe an account check for a 407, on the refused channel’s account', async () => {
        const getAccountInfo = jest.fn(async () => ({
            user_info: { active_cons: '1', max_connections: '1' },
        }));
        TestBed.overrideProvider(XtreamApiService, {
            useValue: { getAccountInfo, cancelSession: jest.fn() },
        });
        TestBed.overrideProvider(DownloadsService, {
            useValue: { downloads: () => [] },
        });
        const { component } = playing();

        component.onInlinePlaybackFailed('network-error');
        const call = mutedTitles.probeTitle.mock.calls[0] as
            unknown[] | undefined;
        const options = call?.[5] as
            { confirmRefusal?: () => Promise<boolean> } | undefined;

        // The provider counts one place, and this app holds none of it but
        // the refused address, which opened nothing: someone else is on it.
        await expect(options?.confirmRefusal?.()).resolves.toBe(false);
        expect(getAccountInfo).toHaveBeenCalledWith(
            {
                serverUrl: playlist.serverUrl,
                username: playlist.username,
                password: playlist.password,
                userAgent: undefined,
            },
            expect.objectContaining({ suppressErrorLog: true })
        );
        getAccountInfo.mockResolvedValueOnce({
            user_info: { active_cons: '0', max_connections: '1' },
        });
        await expect(options?.confirmRefusal?.()).resolves.toBe(true);
    });

    // C179 (Hugo, 29 Nov 2026 at 02:27: « s'il y a déjà une personne dessus,
    // mettre du coup le message. Pour dire qu'il y a quelqu'un sur le
    // compte »).
    it('tells the player somebody else is on the account once a 407 meets one, until the channel plays (C179)', async () => {
        const getAccountInfo = jest.fn(async () => ({
            user_info: { active_cons: '1', max_connections: '1' },
        }));
        TestBed.overrideProvider(XtreamApiService, {
            useValue: { getAccountInfo, cancelSession: jest.fn() },
        });
        TestBed.overrideProvider(DownloadsService, {
            useValue: { downloads: () => [] },
        });
        const { fixture, component } = playing();
        const player = fixture.debugElement.query(
            By.directive(StubWebPlayerViewComponent)
        ).componentInstance as StubWebPlayerViewComponent;
        expect(player.accountInUse()).toBe(false);

        component.onInlinePlaybackFailed('network-error');
        const call = mutedTitles.probeTitle.mock.calls[0] as
            unknown[] | undefined;
        const options = call?.[5] as
            { confirmRefusal?: () => Promise<boolean> } | undefined;
        await expect(options?.confirmRefusal?.()).resolves.toBe(false);
        fixture.detectChanges();
        expect(player.accountInUse()).toBe(true);

        // Nobody else any more: the channel's own refusal, no message.
        getAccountInfo.mockResolvedValueOnce({
            user_info: { active_cons: '0', max_connections: '1' },
        });
        await expect(options?.confirmRefusal?.()).resolves.toBe(true);
        fixture.detectChanges();
        expect(player.accountInUse()).toBe(false);

        // Somebody again, then the picture comes: the message goes.
        await options?.confirmRefusal?.();
        fixture.detectChanges();
        expect(player.accountInUse()).toBe(true);
        player.playbackStarted.emit(heldPlayback(component));
        fixture.detectChanges();
        expect(player.accountInUse()).toBe(false);
    });

    // S2-2 (Hugo, 28 Nov 2026 at 20:30: « que la pastille se mette à jour dès
    // que la chaîne remarche. Genre automatiquement sans changer d'écran »).
    it('asks its muted channels again on its own, fresh, a minute after Direct opens', async () => {
        jest.useFakeTimers();
        try {
            TestBed.overrideProvider(XtreamApiService, {
                useValue: {
                    getAccountInfo: jest.fn(async () => ({
                        user_info: { active_cons: '0', max_connections: '1' },
                    })),
                    cancelSession: jest.fn(),
                },
            });
            mutedLive.set(new Set([sampleChannel.xtream_id]));
            const fixture = TestBed.createComponent(LiveStreamLayoutComponent);
            fixture.detectChanges();

            await jest.advanceTimersByTimeAsync(LIVE_RECHECK_FIRST_MS - 1);
            expect(mutedTitles.probeTitle).not.toHaveBeenCalled();
            await jest.advanceTimersByTimeAsync(1);

            expect(mutedTitles.probeTitle).toHaveBeenCalledTimes(1);
            expect(mutedTitles.probeTitle).toHaveBeenCalledWith(
                'live',
                playlist.id,
                sampleChannel.xtream_id,
                'https://example.com/live.ts',
                { userAgent: undefined, referer: undefined, origin: undefined },
                {
                    fresh: true,
                    confirmRefusal: expect.any(Function),
                    // R4: its verdict is dropped if a playback started meanwhile.
                    keepIf: expect.any(Function),
                }
            );
            fixture.destroy();
        } finally {
            jest.useRealTimers();
        }
    });

    it('asks nothing after a codec or DRM error: bytes came', () => {
        const { component } = playing();

        component.onInlinePlaybackFailed('unsupported-codec');
        component.onInlinePlaybackFailed('drm-or-encryption');

        expect(mutedTitles.probeTitle).not.toHaveBeenCalled();
    });

    it('asks nothing for a catch-up programme: the channel itself may answer', () => {
        const { component } = playing();
        component['panelCatchupProgram'].set({
            title: 'Journal',
        } as EpgProgram);

        component.onInlinePlaybackFailed('network-error');

        expect(mutedTitles.probeTitle).not.toHaveBeenCalled();
    });

    // Video.js never fails a live HLS stream (VHS retries without end): its
    // wait notice is when the provider is asked (the 5, 22 Nov 2026 at 00:04).
    it('asks the provider when the player waits on the channel, keeping the 10 min verdict, and tries no backup', async () => {
        const { fixture } = playing();
        const player = fixture.debugElement.query(
            By.directive(StubWebPlayerViewComponent)
        ).componentInstance as StubWebPlayerViewComponent;

        player.playbackStalled.emit();
        for (let i = 0; i < 3; i++) await Promise.resolve();

        expect(mutedTitles.probeTitle).toHaveBeenCalledTimes(1);
        expect(mutedTitles.probeTitle).toHaveBeenCalledWith(
            'live',
            playlist.id,
            sampleChannel.xtream_id,
            'https://example.com/live.ts',
            { userAgent: undefined, referer: undefined, origin: undefined },
            { fresh: false, confirmRefusal: expect.any(Function) }
        );
        expect(streamFailover.moveOn).not.toHaveBeenCalled();
    });

    it('asks nothing when the player waits on a catch-up programme', () => {
        const { component } = playing();
        component['panelCatchupProgram'].set({
            title: 'Journal',
        } as EpgProgram);

        component.onInlinePlaybackStalled();

        expect(mutedTitles.probeTitle).not.toHaveBeenCalled();
    });

    it('lets a muted channel whose picture came leave the list', () => {
        mutedLive.set(new Set([sampleChannel.xtream_id]));
        const { component } = playing();

        component.onInlinePlaybackStarted(heldPlayback(component));

        expect(mutedTitles.recordVerdict).toHaveBeenCalledWith(
            'live',
            playlist.id,
            sampleChannel.xtream_id,
            false
        );
    });

    it('writes nothing when a channel not on the list plays', () => {
        const { component } = playing();

        component.onInlinePlaybackStarted(heldPlayback(component));

        expect(mutedTitles.recordVerdict).not.toHaveBeenCalled();
    });

    it('gives the tiles the muted channels, and the toolbar their count and switch', () => {
        const { component } = playing();
        expect(component.liveMuted.ids()).toBeNull();
        expect(component.liveMuted.count()).toBe(0);

        mutedLive.set(new Set([101, 205]));
        hideMutedLive.set(true);

        expect([...(component.liveMuted.ids() ?? [])]).toEqual(['101', '205']);
        expect(component.liveMuted.count()).toBe(2);
        expect(component.liveMuted.hidden()).toBe(true);
        expect(mutedTitles.idsOf).toHaveBeenCalledWith('live');
        expect(mutedTitles.hiddenOn).toHaveBeenCalledWith('live');

        component.liveMuted.setHidden(false);
        expect(mutedTitles.setEnabled).toHaveBeenCalledWith(false, 'live');
        expect(xtreamStore.selectedContentType()).toBe('live');
    });
});
