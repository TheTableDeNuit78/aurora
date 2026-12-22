import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { XtreamApiService } from '@iptvnator/portal/xtream/data-access';
import { DownloadsService } from '@iptvnator/services';
import type { EpgProgram } from '@iptvnator/shared/interfaces';
import { PlayingStreamsService } from '@iptvnator/ui/playback';
import { LiveStreamLayoutComponent } from './live-stream-layout.component';
import { LiveChannelChecker } from '@iptvnator/portal/xtream/muted-titles';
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
        xtreamStore,
        streamFailover,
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
    it('3R-T1: tells the app’s one checker what it shows, and hears its verdicts', () => {
        const checker = TestBed.inject(LiveChannelChecker);
        const show = jest.spyOn(checker, 'show');
        const fixture = TestBed.createComponent(LiveStreamLayoutComponent);
        fixture.detectChanges();

        expect(show).toHaveBeenCalledWith(
            expect.stringMatching(/^direct-/),
            expect.objectContaining({ id: playlist.id }),
            expect.objectContaining({ visible: [], ahead: [] })
        );
        // The minute recheck is the checker's now: Direct asks nothing itself.
        expect(mutedTitles.probeTitle).not.toHaveBeenCalled();
        fixture.destroy();
    });

    // C239 r (Hugo, 30 Nov 2026 at 19:32: « si on fait direct une autre
    // recherche il arrête et fait la nouvelle »).
    it('C239 r: a new search hands the checker the first tiles it draws, once', () => {
        const term = signal('');
        const store = xtreamStore as unknown as Record<string, unknown>;
        store['categorySearchTerm'] = term;
        try {
            const checker = TestBed.inject(LiveChannelChecker);
            const searched = jest
                .spyOn(checker, 'searched')
                .mockImplementation(() => undefined);
            const fixture = TestBed.createComponent(LiveStreamLayoutComponent);
            fixture.detectChanges();
            const muted = fixture.componentInstance.liveMuted;
            muted.onVisible([{ xtream_id: 1 }]);
            expect(searched).not.toHaveBeenCalled();

            term.set('tf1');
            fixture.detectChanges();
            muted.onVisible([{ xtream_id: 7 }, { xtream_id: 8 }]);
            expect(searched).toHaveBeenCalledWith(
                expect.stringMatching(/^direct-/),
                [7, 8]
            );
            // A scroll after it is no new search.
            muted.onVisible([{ xtream_id: 9 }]);
            expect(searched).toHaveBeenCalledTimes(1);
            fixture.destroy();
        } finally {
            delete store['categorySearchTerm'];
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

    // 3R-WARN-DES-ECHEC (C361 a's choice (b), taken by the 5th window the
    // night of 5 Dec 2026): Hugo's dead channel answered the player, sent
    // nothing, failed at +11 s — and its ⚠ came only at +83 s, once the
    // provider let the failed player's place go (case B in the exe).
    describe('3R-WARN-DES-ECHEC: its server answered, no picture came', () => {
        const url = 'https://example.com/live.ts';
        const dead = [
            'live',
            playlist.id,
            sampleChannel.xtream_id,
            true,
        ] as const;
        const flush = async () => {
            for (let i = 0; i < 6; i++) await Promise.resolve();
        };
        /** The fresh ask waits: the provider still counts the failed player. */
        const askWaits = () =>
            mutedTitles.probeTitle.mockReturnValueOnce(
                new Promise<boolean | null>(() => undefined)
            );

        it('its ⚠ at once, before the fresh ask’s verdict', async () => {
            const { component } = playing();
            askWaits();
            TestBed.inject(PlayingStreamsService).answered(url);

            component.onInlinePlaybackFailed('network-error');
            await flush();

            expect(mutedTitles.recordVerdict).toHaveBeenCalledTimes(1);
            expect(mutedTitles.recordVerdict).toHaveBeenCalledWith(...dead);
            // The fresh ask still goes: its verdict takes the ⚠ away if the
            // channel answers.
            expect(mutedTitles.probeTitle).toHaveBeenCalledTimes(1);
        });

        it('none when its picture had come (as before)', async () => {
            const { component } = playing();
            askWaits();
            component.onInlinePlaybackStarted(heldPlayback(component));
            TestBed.inject(PlayingStreamsService).answered(url);

            component.onInlinePlaybackFailed('network-error');
            await flush();

            expect(mutedTitles.recordVerdict).not.toHaveBeenCalledWith(
                ...dead
            );
        });

        it('none for a 407 or no answer: nothing was opened (C179)', async () => {
            const { component } = playing();
            askWaits();

            component.onInlinePlaybackFailed('network-error');
            await flush();

            expect(mutedTitles.recordVerdict).not.toHaveBeenCalled();
        });

        it('none for another attempt’s answer, 2 s old or more', async () => {
            const { component } = playing();
            askWaits();
            TestBed.inject(PlayingStreamsService).answered(
                url,
                Date.now() - 2_000
            );

            component.onInlinePlaybackFailed('network-error');
            await flush();

            expect(mutedTitles.recordVerdict).not.toHaveBeenCalled();
        });

        it('none when another address of the account takes over', async () => {
            const { component } = playing();
            askWaits();
            streamFailover.moveOn.mockResolvedValueOnce(true);
            TestBed.inject(PlayingStreamsService).answered(url);

            component.onInlinePlaybackFailed('network-error');
            await flush();

            expect(mutedTitles.recordVerdict).not.toHaveBeenCalledWith(
                ...dead
            );
        });

        it('never after the fresh ask’s verdict', async () => {
            const { component } = playing();
            let release: (moved: boolean) => void = () => undefined;
            streamFailover.moveOn.mockReturnValueOnce(
                new Promise<boolean>((resolve) => (release = resolve))
            );
            mutedTitles.probeTitle.mockResolvedValueOnce(false);
            TestBed.inject(PlayingStreamsService).answered(url);

            component.onInlinePlaybackFailed('network-error');
            await flush();
            release(false);
            await flush();

            expect(mutedTitles.recordVerdict).not.toHaveBeenCalledWith(
                ...dead
            );
        });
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
