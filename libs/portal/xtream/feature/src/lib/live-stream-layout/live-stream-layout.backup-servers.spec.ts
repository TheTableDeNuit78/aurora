import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import type { EpgProgram } from '@iptvnator/shared/interfaces';
import { LiveStreamLayoutComponent } from './live-stream-layout.component';
import { setupLiveStreamLayoutNativeFixture } from './live-stream-layout-native.test-fixture';
import {
    StubWebPlayerViewComponent,
    sampleChannel,
} from './live-stream-layout-stubs.spec-data';

/** Lets the `.then` after `moveOn` run. */
const settle = async () => {
    for (let i = 0; i < 3; i++) await Promise.resolve();
};

// C96-2 B, the playback step (Hugo, 20 Nov 2026 at 14:07): a channel of an
// account with backup addresses that stops on the network starts again on
// the address that answers.
describe('Direct plays a channel again on the address of the account that answers', () => {
    const { emptyList, restoreElectron, streamFailover, xtreamStore } =
        setupLiveStreamLayoutNativeFixture();

    afterEach(restoreElectron);

    function playing() {
        // Another channel, by its own name: under the same name it would be
        // the channel's twin, which takes over a stopped stream (idea 3).
        const next = {
            ...sampleChannel,
            xtream_id: sampleChannel.xtream_id + 1,
            name: 'Channel 102',
        };
        emptyList.set([sampleChannel, next]);
        const fixture = TestBed.createComponent(LiveStreamLayoutComponent);
        fixture.detectChanges();
        const component = fixture.componentInstance;
        component.playLive(sampleChannel, true);
        fixture.detectChanges();
        xtreamStore.constructStreamUrl.mockClear();
        xtreamStore.addRecentItem.mockClear();
        return { fixture, component, next };
    }

    it('listens to the inline player and starts the channel again once a backup answers', async () => {
        streamFailover.moveOn.mockResolvedValue(true);
        const { fixture, component } = playing();
        const player = fixture.debugElement.query(
            By.directive(StubWebPlayerViewComponent)
        ).componentInstance as StubWebPlayerViewComponent;

        player.playbackFailed.emit('network-error');
        await settle();

        expect(streamFailover.moveOn).toHaveBeenCalledWith(
            expect.objectContaining({
                serverUrl: xtreamStore.currentPlaylist().serverUrl,
                username: xtreamStore.currentPlaylist().username,
            }),
            'https://example.com/live.ts'
        );
        expect(xtreamStore.constructStreamUrl).toHaveBeenCalledTimes(1);
        expect(xtreamStore.constructStreamUrl).toHaveBeenLastCalledWith(
            sampleChannel
        );
        expect(component.activePlayback()?.streamUrl).toBe(
            'https://example.com/live.ts'
        );
    });

    it('keeps the player’s own error when the same address still answers', async () => {
        const { component } = playing();

        component.onInlinePlaybackFailed('network-error');
        await settle();

        expect(streamFailover.moveOn).toHaveBeenCalledTimes(1);
        expect(xtreamStore.constructStreamUrl).not.toHaveBeenCalled();
    });

    // A stream cut mid-way is « UnrecoverableEarlyEof » for mpegts.js, which
    // the player reported as a decode error until 9b (22 Nov 2026), and other
    // engines may still; seen in the e2e of 20 Nov 2026 at 18:05. The account
    // check tells, whatever the code (the network error is above).
    it.each([
        'media-decode-error',
        'unknown-playback-error',
        'unsupported-container',
        'browser-access-error',
    ] as const)(
        'asks the account after a %s, as a cut stream may report it',
        async (code) => {
            streamFailover.moveOn.mockResolvedValue(true);
            const { component } = playing();

            component.onInlinePlaybackFailed(code);
            await settle();

            expect(streamFailover.moveOn).toHaveBeenCalledTimes(1);
            expect(xtreamStore.constructStreamUrl).toHaveBeenLastCalledWith(
                sampleChannel
            );
        }
    );

    it('asks nothing for a codec or DRM error, which a backup serves the same', async () => {
        const { component } = playing();

        component.onInlinePlaybackFailed('unsupported-codec');
        component.onInlinePlaybackFailed('drm-or-encryption');
        await settle();

        expect(streamFailover.moveOn).not.toHaveBeenCalled();
    });

    it('never starts the old channel again once another one is chosen', async () => {
        let answer: (moved: boolean) => void = () => undefined;
        streamFailover.moveOn.mockReturnValueOnce(
            new Promise<boolean>((resolve) => (answer = resolve))
        );
        const { component, next } = playing();

        component.onInlinePlaybackFailed('network-error');
        component.playLive(next, true);
        answer(true);
        await settle();

        expect(xtreamStore.constructStreamUrl).toHaveBeenCalledTimes(1);
        expect(xtreamStore.constructStreamUrl).toHaveBeenLastCalledWith(next);
    });

    it('leaves a catch-up programme to the player', async () => {
        streamFailover.moveOn.mockResolvedValue(true);
        const { component } = playing();
        component['panelCatchupProgram'].set({
            title: 'Journal',
        } as EpgProgram);

        component.onInlinePlaybackFailed('network-error');
        component.onInlinePlaybackReconnecting();
        await settle();

        expect(streamFailover.moveOn).not.toHaveBeenCalled();
    });

    // C96-2 B, again since H26-5-1b (ef43e7134): a .ts or HLS channel cut by
    // its provider starts again on the same address by the player's own
    // recovery, so no failure comes; xtream-backup-servers.e2e.ts:164 saw it.
    describe('while the player’s own recovery takes over', () => {
        it('listens to the inline player and starts the channel on the backup that answers', async () => {
            streamFailover.moveOn.mockResolvedValue(true);
            const { fixture, component } = playing();
            const player = fixture.debugElement.query(
                By.directive(StubWebPlayerViewComponent)
            ).componentInstance as StubWebPlayerViewComponent;

            player.playbackReconnecting.emit();
            await settle();

            expect(streamFailover.moveOn).toHaveBeenCalledWith(
                expect.objectContaining({
                    serverUrl: xtreamStore.currentPlaylist().serverUrl,
                    username: xtreamStore.currentPlaylist().username,
                }),
                'https://example.com/live.ts'
            );
            expect(xtreamStore.constructStreamUrl).toHaveBeenCalledTimes(1);
            expect(xtreamStore.constructStreamUrl).toHaveBeenLastCalledWith(
                sampleChannel
            );
            expect(component.activePlayback()?.streamUrl).toBe(
                'https://example.com/live.ts'
            );
        });

        it('asks one check at a time, and again at the next try once the address still answered', async () => {
            let answer: (moved: boolean) => void = () => undefined;
            streamFailover.moveOn.mockReturnValueOnce(
                new Promise<boolean>((resolve) => (answer = resolve))
            );
            const { component } = playing();

            component.onInlinePlaybackReconnecting();
            component.onInlinePlaybackReconnecting();
            expect(streamFailover.moveOn).toHaveBeenCalledTimes(1);

            answer(false);
            await settle();
            expect(xtreamStore.constructStreamUrl).not.toHaveBeenCalled();

            // The address may go down later in the same playback.
            streamFailover.moveOn.mockResolvedValueOnce(true);
            component.onInlinePlaybackReconnecting();
            await settle();
            expect(streamFailover.moveOn).toHaveBeenCalledTimes(2);
            expect(xtreamStore.constructStreamUrl).toHaveBeenLastCalledWith(
                sampleChannel
            );
        });

        it('opens no stream of its own: the muted-channel probe stays out', async () => {
            const { component } = playing();
            const stalled = jest.spyOn(component['liveMuted'], 'stalled');

            component.onInlinePlaybackReconnecting();
            await settle();

            expect(stalled).not.toHaveBeenCalled();
            expect(xtreamStore.constructStreamUrl).not.toHaveBeenCalled();
        });

        it('never starts the old channel again once another one is chosen', async () => {
            let answer: (moved: boolean) => void = () => undefined;
            streamFailover.moveOn.mockReturnValueOnce(
                new Promise<boolean>((resolve) => (answer = resolve))
            );
            const { component, next } = playing();

            component.onInlinePlaybackReconnecting();
            component.playLive(next, true);
            answer(true);
            await settle();

            expect(xtreamStore.constructStreamUrl).toHaveBeenCalledTimes(1);
            expect(xtreamStore.constructStreamUrl).toHaveBeenLastCalledWith(
                next
            );
        });
    });
});
