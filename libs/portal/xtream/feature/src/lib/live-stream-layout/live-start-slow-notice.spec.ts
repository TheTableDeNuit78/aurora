import { Injector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    MatSnackBar,
    MatSnackBarRef,
    TextOnlySnackBar,
} from '@angular/material/snack-bar';
import { TranslateModule } from '@ngx-translate/core';
import { NetworkStatusService } from '@iptvnator/services';
import {
    LIVE_START_OFFLINE_KEY,
    LIVE_START_OTHER_SOURCE_KEY,
    LIVE_START_SLOW_KEY,
    LIVE_START_SLOW_NOTICE_AFTER_MS,
    LiveStartSlowNotice,
} from './live-start-slow-notice';

// 3R-DIRECT-ATTENTE-MOT (Hugo, 7 Dec 2026 at 16:17: « defois ile st long le
// rond et donc au debut je pensais quil ne voulait jamais partir »): while a
// channel of Direct turns without its picture, the app tried other sources
// in silence and no word said it was working. Past 5 s, a word at the bottom
// of the screen; at once as another source is tried; gone with the spinner.

/** What the notice uses of the bar's ref: its close. */
type SlowNoticeRef = Pick<MatSnackBarRef<TextOnlySnackBar>, 'dismiss'>;

/** What the notice uses of the bar: `open`, whose ref is a {@link SlowNoticeRef}. */
interface NoticeBar {
    open(...args: Parameters<MatSnackBar['open']>): SlowNoticeRef;
}

function setup(
    stillStarting: () => boolean = () => true,
    isOffline?: () => boolean
) {
    // Each word its own ref; every close counted in one place.
    const dismiss = jest.fn<void, []>();
    const snackOpen = jest.fn<SlowNoticeRef, Parameters<MatSnackBar['open']>>(
        () => ({ dismiss: () => dismiss() })
    );
    const snackBar: NoticeBar = { open: snackOpen };
    TestBed.configureTestingModule({
        imports: [TranslateModule.forRoot()],
        providers: [{ provide: MatSnackBar, useValue: snackBar }],
    });
    const notice = new LiveStartSlowNotice(
        stillStarting,
        TestBed.inject(Injector),
        isOffline
    );
    return { notice, snackOpen, dismiss };
}

describe('LiveStartSlowNotice — a word while a channel of Direct turns without its picture (3R-DIRECT-ATTENTE-MOT)', () => {
    beforeEach(() => jest.useFakeTimers());

    afterEach(() => {
        jest.useRealTimers();
        TestBed.resetTestingModule();
    });

    it('says the channel is slow once 5 s pass without its picture — not before, and with no duration', async () => {
        const { notice, snackOpen, dismiss } = setup();
        notice.begin();
        await jest.advanceTimersByTimeAsync(4_999);
        expect(snackOpen).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(1);
        expect(snackOpen).toHaveBeenCalledTimes(1);
        expect(snackOpen.mock.calls[0][0]).toBe('XTREAM.LIVE_START.SLOW');
        expect(snackOpen.mock.calls[0][2]?.duration).toBeUndefined();
        expect(dismiss).not.toHaveBeenCalled();
        expect(LIVE_START_SLOW_KEY).toBe('XTREAM.LIVE_START.SLOW');
        expect(LIVE_START_SLOW_NOTICE_AFTER_MS).toBe(5_000);
    });

    it('says another source is tried at once, one word at a time, then goes with the first picture for good', async () => {
        const { notice, snackOpen, dismiss } = setup();
        notice.begin();
        await jest.advanceTimersByTimeAsync(5_000);
        expect(snackOpen).toHaveBeenCalledTimes(1);

        notice.tryingAnotherSource();
        expect(snackOpen).toHaveBeenCalledTimes(2);
        expect(snackOpen.mock.calls.at(-1)?.[0]).toBe(
            'XTREAM.LIVE_START.TRYING_ANOTHER_SOURCE'
        );
        expect(snackOpen.mock.calls.at(-1)?.[2]?.duration).toBeUndefined();
        // The slow word closed before the other one opened.
        expect(dismiss).toHaveBeenCalledTimes(1);
        // A second source tried: the same word stays, not opened again.
        notice.tryingAnotherSource();
        expect(snackOpen).toHaveBeenCalledTimes(2);
        expect(dismiss).toHaveBeenCalledTimes(1);

        const before = snackOpen.mock.calls.length;
        notice.end();
        expect(dismiss).toHaveBeenCalledTimes(2);
        await jest.advanceTimersByTimeAsync(60_000);
        expect(snackOpen).toHaveBeenCalledTimes(before);
        expect(LIVE_START_OTHER_SOURCE_KEY).toBe(
            'XTREAM.LIVE_START.TRYING_ANOTHER_SOURCE'
        );
    });

    it('says another source at once, before the 5 s, and the slow word never follows', async () => {
        const { notice, snackOpen } = setup();
        notice.begin();
        await jest.advanceTimersByTimeAsync(1_000);
        notice.tryingAnotherSource();
        expect(snackOpen).toHaveBeenCalledTimes(1);
        expect(snackOpen.mock.calls[0][0]).toBe(
            'XTREAM.LIVE_START.TRYING_ANOTHER_SOURCE'
        );
        await jest.advanceTimersByTimeAsync(60_000);
        expect(snackOpen).toHaveBeenCalledTimes(1);
    });

    it('says nothing for a picture within 2 s', async () => {
        const { notice, snackOpen, dismiss } = setup();
        notice.begin();
        await jest.advanceTimersByTimeAsync(2_000);
        notice.end();
        await jest.advanceTimersByTimeAsync(60_000);
        expect(snackOpen).not.toHaveBeenCalled();
        expect(dismiss).not.toHaveBeenCalled();
    });

    it('a second click: the older word goes, and the new click counts its own 5 s', async () => {
        const { notice, snackOpen, dismiss } = setup();
        notice.begin();
        await jest.advanceTimersByTimeAsync(6_000);
        expect(snackOpen).toHaveBeenCalledTimes(1);

        notice.begin();
        expect(dismiss).toHaveBeenCalledTimes(1);
        await jest.advanceTimersByTimeAsync(4_999);
        expect(snackOpen).toHaveBeenCalledTimes(1);
        await jest.advanceTimersByTimeAsync(1);
        expect(snackOpen).toHaveBeenCalledTimes(2);
        expect(snackOpen.mock.calls[1][0]).toBe('XTREAM.LIVE_START.SLOW');
    });

    it('a second click before the 5 s: the first count is cut', async () => {
        const { notice, snackOpen } = setup();
        notice.begin();
        await jest.advanceTimersByTimeAsync(3_000);
        notice.begin();
        await jest.advanceTimersByTimeAsync(4_999);
        expect(snackOpen).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(1);
        expect(snackOpen).toHaveBeenCalledTimes(1);
    });

    it('the stop or Direct left: no word comes after, and the one shown goes', async () => {
        const { notice, snackOpen, dismiss } = setup();
        notice.begin();
        await jest.advanceTimersByTimeAsync(4_000);
        notice.end();
        await jest.advanceTimersByTimeAsync(60_000);
        expect(snackOpen).not.toHaveBeenCalled();

        notice.begin();
        await jest.advanceTimersByTimeAsync(5_000);
        expect(snackOpen).toHaveBeenCalledTimes(1);
        notice.end();
        expect(dismiss).toHaveBeenCalledTimes(1);
        // Ended twice (the stop, then Direct left): closed once.
        notice.end();
        expect(dismiss).toHaveBeenCalledTimes(1);
        await jest.advanceTimersByTimeAsync(60_000);
        expect(snackOpen).toHaveBeenCalledTimes(1);
    });

    it('while the start waits for its place, no word over « Ta place se libère »; 5 s again from « go »', async () => {
        const { notice, snackOpen } = setup();
        notice.begin(true);
        await jest.advanceTimersByTimeAsync(60_000);
        expect(snackOpen).not.toHaveBeenCalled();

        notice.placeGiven();
        await jest.advanceTimersByTimeAsync(4_999);
        expect(snackOpen).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(1);
        expect(snackOpen).toHaveBeenCalledTimes(1);
        expect(snackOpen.mock.calls[0][0]).toBe('XTREAM.LIVE_START.SLOW');
    });

    it('« go » within the 5 s keeps the count from the click', async () => {
        const { notice, snackOpen } = setup();
        notice.begin(true);
        await jest.advanceTimersByTimeAsync(2_000);
        notice.placeGiven();
        await jest.advanceTimersByTimeAsync(2_999);
        expect(snackOpen).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(1);
        expect(snackOpen).toHaveBeenCalledTimes(1);
    });

    it('a start that waited for its place and ended meanwhile says nothing at « go »', async () => {
        const { notice, snackOpen } = setup();
        notice.begin(true);
        await jest.advanceTimersByTimeAsync(10_000);
        notice.end();
        notice.placeGiven();
        await jest.advanceTimersByTimeAsync(60_000);
        expect(snackOpen).not.toHaveBeenCalled();
    });

    it('says nothing when no start turns any more as the 5 s run out', async () => {
        let starting = true;
        const { notice, snackOpen } = setup(() => starting);
        notice.begin();
        await jest.advanceTimersByTimeAsync(3_000);
        starting = false;
        await jest.advanceTimersByTimeAsync(60_000);
        expect(snackOpen).not.toHaveBeenCalled();
    });
});

// 4-27 (idea 57, Hugo, 9 Dec 2026 at 20:50: « 57. »): offline, a channel of
// Direct waited behind « La chaîne met du temps à répondre… » then « j’essaie
// une autre source… » — words that blame the channel when the network is
// gone. The word now names the cause; its 5 s stay (`onLine` is a hint).
describe('LiveStartSlowNotice — offline, the word says there is no connection (4-27)', () => {
    beforeEach(() => jest.useFakeTimers());

    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
        TestBed.resetTestingModule();
    });

    it('past 5 s offline, « no Internet connection » in place of « slow to answer » — still not before', async () => {
        const { notice, snackOpen } = setup(undefined, () => true);
        notice.begin();
        await jest.advanceTimersByTimeAsync(4_999);
        expect(snackOpen).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(1);
        expect(snackOpen).toHaveBeenCalledTimes(1);
        expect(snackOpen.mock.calls[0][0]).toBe('XTREAM.LIVE_START.OFFLINE');
        expect(LIVE_START_OFFLINE_KEY).toBe('XTREAM.LIVE_START.OFFLINE');
    });

    it('offline, another source tried keeps the same word, never « trying another source »', async () => {
        const { notice, snackOpen, dismiss } = setup(undefined, () => true);
        notice.begin();
        await jest.advanceTimersByTimeAsync(5_000);
        notice.tryingAnotherSource();
        notice.tryingAnotherSource();
        expect(snackOpen).toHaveBeenCalledTimes(1);
        expect(snackOpen.mock.calls[0][0]).toBe('XTREAM.LIVE_START.OFFLINE');
        expect(dismiss).not.toHaveBeenCalled();
    });

    it('the network back: the next word names the channel again', async () => {
        let offline = true;
        const { notice, snackOpen } = setup(undefined, () => offline);
        notice.begin();
        await jest.advanceTimersByTimeAsync(5_000);
        offline = false;
        notice.tryingAnotherSource();
        expect(snackOpen).toHaveBeenCalledTimes(2);
        expect(snackOpen.mock.calls[1][0]).toBe(
            'XTREAM.LIVE_START.TRYING_ANOTHER_SOURCE'
        );
    });

    it('by default it reads the device: navigator.onLine false gives the offline word', async () => {
        jest.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
        const { notice, snackOpen } = setup();
        notice.begin();
        await jest.advanceTimersByTimeAsync(5_000);
        expect(snackOpen.mock.calls[0][0]).toBe('XTREAM.LIVE_START.OFFLINE');
    });

    // 4-27-RESEAU-UN-SEUL-SERVICE-F1: the app's one follower of the network,
    // asked for the device as it is (Chromium does not always send « online »).
    it('by default it asks the network service, which catches up an « online » never sent', async () => {
        const onLine = jest
            .spyOn(navigator, 'onLine', 'get')
            .mockReturnValue(false);
        const { notice, snackOpen } = setup();
        const network = TestBed.inject(NetworkStatusService);
        expect(network.online()).toBe(false);

        // The network is back; the window says nothing.
        onLine.mockReturnValue(true);
        notice.begin();
        await jest.advanceTimersByTimeAsync(5_000);
        expect(snackOpen.mock.calls[0][0]).toBe('XTREAM.LIVE_START.SLOW');
        expect(network.online()).toBe(true);
    });
});
