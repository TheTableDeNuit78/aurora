import { ComponentFixture, TestBed } from '@angular/core/testing';
import {
    MatSnackBar,
    MatSnackBarRef,
    TextOnlySnackBar,
} from '@angular/material/snack-bar';
import { LiveStreamLayoutComponent } from './live-stream-layout.component';
import { setupLiveStreamLayoutNativeFixture } from './live-stream-layout-native.test-fixture';
import { sampleChannel } from './live-stream-layout-stubs.spec-data';

// 3R-DIRECT-ATTENTE-MOT (Hugo, 7 Dec 2026 at 16:17: « defois ile st long le
// rond et donc au debut je pensais quil ne voulait jamais partir »): Direct
// tried another address, a twin, a version in silence under the same
// spinner, ~11 s each, and no word said it was working. Past 5 s without a
// picture, a word at the bottom of the screen; at once as another source is
// tried; gone with the spinner — the first picture, the stop, another click,
// Direct left, the account changed, nothing more to try.

const SLOW = 'XTREAM.LIVE_START.SLOW';
const OTHER_SOURCE = 'XTREAM.LIVE_START.TRYING_ANOTHER_SOURCE';

/** What the word uses of the bar's ref: its close. */
type SlowNoticeRef = Pick<MatSnackBarRef<TextOnlySnackBar>, 'dismiss'>;

/** What the word uses of the bar: `open`, whose ref is a {@link SlowNoticeRef}. */
interface NoticeBar {
    open(...args: Parameters<MatSnackBar['open']>): SlowNoticeRef;
}

/** Lets the promises and the timers due now run (fake timers). */
async function settle(): Promise<void> {
    for (let i = 0; i < 10; i++) await jest.advanceTimersByTimeAsync(0);
}

describe('Direct says so when a channel is slow to start (3R-DIRECT-ATTENTE-MOT)', () => {
    const {
        accountFull,
        streamFailover,
        emptyList,
        xtreamStore,
        restoreElectron,
    } = setupLiveStreamLayoutNativeFixture();
    // Its twin: another id of the same channel, as in the « Compte plein »
    // spec.
    const twin = { ...sampleChannel, xtream_id: sampleChannel.xtream_id + 1 };
    let fixture: ComponentFixture<LiveStreamLayoutComponent> | null = null;
    // Each word its own ref; every close counted in one place.
    let dismiss = jest.fn<void, []>();
    let snackOpen = jest.fn<SlowNoticeRef, Parameters<MatSnackBar['open']>>();

    beforeEach(() => {
        dismiss = jest.fn<void, []>();
        snackOpen = jest.fn<SlowNoticeRef, Parameters<MatSnackBar['open']>>(
            () => ({ dismiss: () => dismiss() })
        );
        const snackBar: NoticeBar = { open: snackOpen };
        TestBed.overrideProvider(MatSnackBar, { useValue: snackBar });
        jest.useFakeTimers();
    });

    afterEach(() => {
        fixture?.destroy();
        fixture = null;
        jest.useRealTimers();
        restoreElectron();
    });

    function open(channels: readonly (typeof sampleChannel)[] = []) {
        emptyList.set(
            channels.length > 0 ? [...channels] : [sampleChannel, twin]
        );
        fixture = TestBed.createComponent(LiveStreamLayoutComponent);
        fixture.detectChanges();
        const component = fixture.componentInstance;
        /** The playing stream's first picture. */
        const picture = () => {
            const playback = component.activePlayback();
            expect(playback).not.toBeNull();
            if (playback) component.onInlinePlaybackStarted(playback);
        };
        return { component, fixture, picture };
    }

    it('a first click: 5 s without a picture says it is slow; a twin tried in silence says so; the first picture ends it for good', async () => {
        accountFull.holds.mockReturnValue(false);
        const { component, picture } = open();
        component.playLive(sampleChannel, true);
        await settle();
        expect(accountFull.confirmStart).toHaveBeenCalledTimes(1);

        // 1. 5 s without a picture: the « slow » word; before, nothing.
        await jest.advanceTimersByTimeAsync(4_999);
        expect(snackOpen).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(1);
        expect(snackOpen).toHaveBeenCalledTimes(1);
        expect(snackOpen.mock.calls[0][0]).toBe(SLOW);
        expect(snackOpen.mock.calls[0][2]?.duration).toBeUndefined();

        // 2. Another source tried in silence: its word, one at a time.
        component.onInlinePlaybackFailed('network-error');
        await settle();
        expect(snackOpen).toHaveBeenCalledTimes(2);
        expect(snackOpen.mock.calls.at(-1)?.[0]).toBe(OTHER_SOURCE);
        expect(snackOpen.mock.calls.at(-1)?.[2]?.duration).toBeUndefined();
        expect(dismiss).toHaveBeenCalledTimes(1);
        // The twin plays under the same spinner.
        expect(component['liveStartingIds']().size).toBe(1);

        // 3. The first picture: the word goes, and nothing comes after.
        const before = snackOpen.mock.calls.length;
        picture();
        expect(dismiss).toHaveBeenCalled();
        expect(dismiss).toHaveBeenCalledTimes(2);
        await jest.advanceTimersByTimeAsync(60_000);
        expect(snackOpen).toHaveBeenCalledTimes(before);
    });

    it.each([
        ['a first click', false],
        ['a zap', true],
    ])('%s with a picture in 2 s: never a word', async (_name, holds) => {
        accountFull.holds.mockReturnValue(holds);
        const { component, picture } = open();
        component.playLive(sampleChannel, true);
        await settle();
        await jest.advanceTimersByTimeAsync(2_000);
        picture();
        await jest.advanceTimersByTimeAsync(60_000);
        // 4. A picture in 2 s: never a word.
        expect(snackOpen).not.toHaveBeenCalled();
        expect(dismiss).not.toHaveBeenCalled();
    });

    it('a zap shows no spinner, and still says it is slow past 5 s', async () => {
        const { component, picture } = open();
        component.playLive(sampleChannel, true);
        await settle();
        expect(accountFull.confirmStart).not.toHaveBeenCalled();
        expect(component['liveStartingIds']().size).toBe(0);
        await jest.advanceTimersByTimeAsync(4_999);
        expect(snackOpen).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(1);
        expect(snackOpen).toHaveBeenCalledTimes(1);
        expect(snackOpen.mock.calls[0][0]).toBe(SLOW);
        picture();
        expect(dismiss).toHaveBeenCalledTimes(1);
    });

    it('a second click while the word shows: the older word goes, the new click counts its own 5 s', async () => {
        const { component } = open();
        component.playLive(sampleChannel, true);
        await settle();
        await jest.advanceTimersByTimeAsync(6_000);
        expect(snackOpen).toHaveBeenCalledTimes(1);

        component.playLive(twin, true);
        await settle();
        expect(dismiss).toHaveBeenCalledTimes(1);
        await jest.advanceTimersByTimeAsync(4_999);
        expect(snackOpen).toHaveBeenCalledTimes(1);
        await jest.advanceTimersByTimeAsync(1);
        expect(snackOpen).toHaveBeenCalledTimes(2);
        expect(snackOpen.mock.calls[1][0]).toBe(SLOW);
    });

    it('a second click before the 5 s: the first count is cut', async () => {
        accountFull.holds.mockReturnValue(false);
        const { component } = open();
        component.playLive(sampleChannel, true);
        await settle();
        await jest.advanceTimersByTimeAsync(3_000);
        component.playLive(twin, true);
        await settle();
        await jest.advanceTimersByTimeAsync(4_999);
        expect(snackOpen).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(1);
        expect(snackOpen).toHaveBeenCalledTimes(1);
    });

    it('the stop: the word goes, and none comes after', async () => {
        const { component } = open();
        component.playLive(sampleChannel, true);
        await settle();
        await jest.advanceTimersByTimeAsync(4_000);
        component['stopInlinePlayback']();
        await jest.advanceTimersByTimeAsync(60_000);
        expect(snackOpen).not.toHaveBeenCalled();

        component.playLive(sampleChannel, true);
        await settle();
        await jest.advanceTimersByTimeAsync(5_000);
        expect(snackOpen).toHaveBeenCalledTimes(1);
        component['stopInlinePlayback']();
        expect(dismiss).toHaveBeenCalledTimes(1);
        await jest.advanceTimersByTimeAsync(60_000);
        expect(snackOpen).toHaveBeenCalledTimes(1);
    });

    it('Direct left: the word goes, and none comes after', async () => {
        accountFull.holds.mockReturnValue(false);
        const { component, fixture: view } = open();
        component.playLive(sampleChannel, true);
        await settle();
        await jest.advanceTimersByTimeAsync(5_000);
        expect(snackOpen).toHaveBeenCalledTimes(1);
        view.destroy();
        expect(dismiss).toHaveBeenCalledTimes(1);
        await jest.advanceTimersByTimeAsync(60_000);
        expect(snackOpen).toHaveBeenCalledTimes(1);
    });

    it('Direct left during the count: no word ever comes', async () => {
        const { component, fixture: view } = open();
        component.playLive(sampleChannel, true);
        await settle();
        await jest.advanceTimersByTimeAsync(3_000);
        view.destroy();
        await jest.advanceTimersByTimeAsync(60_000);
        expect(snackOpen).not.toHaveBeenCalled();
    });

    it('the account changed: the word goes with the player, and none comes after', async () => {
        const { component, fixture: view } = open();
        component.playLive(sampleChannel, true);
        await settle();
        await jest.advanceTimersByTimeAsync(5_000);
        expect(snackOpen).toHaveBeenCalledTimes(1);
        const playlist = xtreamStore.currentPlaylist();
        xtreamStore.currentPlaylist.set({ ...playlist, id: 'other-account' });
        view.detectChanges();
        expect(component.activePlayback()).toBeNull();
        expect(dismiss).toHaveBeenCalledTimes(1);
        await jest.advanceTimersByTimeAsync(60_000);
        expect(snackOpen).toHaveBeenCalledTimes(1);
    });

    it('the account changed during the count: no word ever comes', async () => {
        const { component, fixture: view } = open();
        component.playLive(sampleChannel, true);
        await settle();
        await jest.advanceTimersByTimeAsync(2_000);
        const playlist = xtreamStore.currentPlaylist();
        xtreamStore.currentPlaylist.set({ ...playlist, id: 'other-account' });
        view.detectChanges();
        await jest.advanceTimersByTimeAsync(60_000);
        expect(snackOpen).not.toHaveBeenCalled();
    });

    it('the account changed past « go »: the spinner goes with the player (3R-DIRECT-ROND-COMPTE-CHANGE)', async () => {
        accountFull.holds.mockReturnValue(false);
        const { component, fixture: view } = open();
        component.playLive(sampleChannel, true);
        await settle();
        expect(accountFull.confirmStart).toHaveBeenCalledTimes(1);
        // « go » given, no picture yet: the tile still turns.
        expect(component['liveStartingIds']().size).toBe(1);
        const playlist = xtreamStore.currentPlaylist();
        xtreamStore.currentPlaylist.set({ ...playlist, id: 'other-account' });
        view.detectChanges();
        expect(component.activePlayback()).toBeNull();
        // No picture will ever come: nothing may keep turning.
        expect(component['liveStartingIds']().size).toBe(0);
        await jest.advanceTimersByTimeAsync(60_000);
        expect(component['liveStartingIds']().size).toBe(0);
        expect(snackOpen).not.toHaveBeenCalled();
    });

    it('while the start waits for its place, no second bar over « Ta place se libère »; 5 s again from « go »', async () => {
        accountFull.holds.mockReturnValue(false);
        let go: (value: boolean) => void = () => undefined;
        accountFull.confirmStart.mockImplementationOnce(
            () =>
                new Promise<boolean>((resolve) => {
                    go = resolve;
                })
        );
        const { component } = open();
        component.playLive(sampleChannel, true);
        await settle();
        await jest.advanceTimersByTimeAsync(60_000);
        expect(snackOpen).not.toHaveBeenCalled();

        go(true);
        await settle();
        expect(component.activePlayback()).not.toBeNull();
        await jest.advanceTimersByTimeAsync(4_999);
        expect(snackOpen).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(1);
        expect(snackOpen).toHaveBeenCalledTimes(1);
        expect(snackOpen.mock.calls[0][0]).toBe(SLOW);
    });

    it('a place refused (« Compte plein »): the word never comes', async () => {
        accountFull.holds.mockReturnValue(false);
        accountFull.confirmStart.mockResolvedValueOnce(false);
        const { component } = open();
        component.playLive(sampleChannel, true);
        await settle();
        await jest.advanceTimersByTimeAsync(60_000);
        expect(snackOpen).not.toHaveBeenCalled();
    });

    it('another version for a codec this player refuses: said at once, before the 5 s', async () => {
        const hevc = { ...sampleChannel, name: 'FR - M6 HEVC' };
        const fhd = {
            ...sampleChannel,
            xtream_id: 104,
            name: 'FR - M6 FHD',
        };
        accountFull.holds.mockReturnValue(false);
        const { component } = open([hevc, fhd]);
        component.playLive(hevc, true);
        await settle();
        await jest.advanceTimersByTimeAsync(1_000);
        component.onInlinePlaybackFailed('unsupported-codec');
        expect(xtreamStore.constructStreamUrl).toHaveBeenLastCalledWith(
            fhd,
            undefined,
            false
        );
        expect(snackOpen).toHaveBeenCalledTimes(1);
        expect(snackOpen.mock.calls[0][0]).toBe(OTHER_SOURCE);
        // The « slow » word never follows it.
        await jest.advanceTimersByTimeAsync(60_000);
        expect(snackOpen).toHaveBeenCalledTimes(1);
    });

    it('another address of the account: said at once', async () => {
        streamFailover.moveOn.mockResolvedValueOnce(true);
        accountFull.holds.mockReturnValue(false);
        const { component } = open([sampleChannel]);
        component.playLive(sampleChannel, true);
        await settle();
        // The failed player still reads the account (3R-ROND-JUMELLE).
        accountFull.holds.mockReturnValue(true);
        component.onInlinePlaybackFailed('network-error');
        await settle();
        expect(streamFailover.moveOn).toHaveBeenCalledTimes(1);
        expect(snackOpen).toHaveBeenCalledTimes(1);
        expect(snackOpen.mock.calls[0][0]).toBe(OTHER_SOURCE);
        expect(component['liveStartingIds']().size).toBe(1);
    });

    it('another address after a cut before the first picture: said at once', async () => {
        streamFailover.moveOn.mockResolvedValueOnce(true);
        const { component } = open([sampleChannel]);
        component.playLive(sampleChannel, true);
        await settle();
        component.onInlinePlaybackReconnecting();
        await settle();
        expect(streamFailover.moveOn).toHaveBeenCalledTimes(1);
        expect(snackOpen).toHaveBeenCalledTimes(1);
        expect(snackOpen.mock.calls[0][0]).toBe(OTHER_SOURCE);
    });

    it('another address after a cut once it played: no word at once, its new start counts 5 s', async () => {
        streamFailover.moveOn.mockResolvedValueOnce(true);
        const { component, picture } = open([sampleChannel]);
        component.playLive(sampleChannel, true);
        await settle();
        picture();
        component.onInlinePlaybackReconnecting();
        await settle();
        expect(streamFailover.moveOn).toHaveBeenCalledTimes(1);
        expect(snackOpen).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(5_000);
        expect(snackOpen).toHaveBeenCalledTimes(1);
        expect(snackOpen.mock.calls[0][0]).toBe(SLOW);
    });

    it.each(['drm-or-encryption', 'network-error'] as const)(
        'nothing more to try after a %s: the word goes with the spinner',
        async (code) => {
            accountFull.holds.mockReturnValue(false);
            const { component } = open([sampleChannel]);
            component.playLive(sampleChannel, true);
            await settle();
            await jest.advanceTimersByTimeAsync(5_000);
            expect(snackOpen).toHaveBeenCalledTimes(1);
            component.onInlinePlaybackFailed(code);
            await settle();
            expect(component['liveStartingIds']().size).toBe(0);
            expect(dismiss).toHaveBeenCalledTimes(1);
            await jest.advanceTimersByTimeAsync(60_000);
            expect(snackOpen).toHaveBeenCalledTimes(1);
        }
    );

    it('the twin fails too: the word goes once nothing follows', async () => {
        accountFull.holds.mockReturnValue(false);
        const { component } = open();
        component.playLive(sampleChannel, true);
        await settle();
        component.onInlinePlaybackFailed('network-error');
        await settle();
        expect(snackOpen).toHaveBeenCalledTimes(1);
        expect(snackOpen.mock.calls[0][0]).toBe(OTHER_SOURCE);
        component.onInlinePlaybackFailed('network-error');
        await settle();
        expect(component['liveStartingIds']().size).toBe(0);
        expect(dismiss).toHaveBeenCalledTimes(1);
        await jest.advanceTimersByTimeAsync(60_000);
        expect(snackOpen).toHaveBeenCalledTimes(1);
    });
});
