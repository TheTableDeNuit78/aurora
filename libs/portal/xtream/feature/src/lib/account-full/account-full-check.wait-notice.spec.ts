import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import {
    MatSnackBar,
    MatSnackBarRef,
    TextOnlySnackBar,
} from '@angular/material/snack-bar';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { XtreamApiService } from '@iptvnator/portal/xtream/data-access';
import {
    LIVE_SWEEP_OWN_HOLD_MS,
    LiveChannelChecker,
} from '@iptvnator/portal/xtream/muted-titles';
import { DownloadsService } from '@iptvnator/services';
import { of } from 'rxjs';
import {
    AccountFullCheckService,
    OWN_HOLD_NOTICE_AFTER_MS,
} from './account-full-check.service';
import { AccountFullSheetComponent } from './account-full-sheet.component';
import { PlaybackDownloadPauseService } from './playback-download-pause.service';

// 3R-ROND-ATTENTE-MOT (the 5th window, 5 Dec 2026): a click right after a
// probe of this app waits until the provider lets that place go (up to ~66 s
// after it closed, measured at 04:58). Only the tile's spinner showed: he
// took it for nothing happening and clicked again. Past 3 s of that wait, a
// word at the bottom of the screen says so, and goes as soon as it ends.

const ACCOUNT = {
    _id: 'mine',
    serverUrl: 'http://x.example',
    username: 'u',
    password: 'p',
};
const FULL = { active_cons: '1', max_connections: '1' };
const FREE = { active_cons: '0', max_connections: '1' };
const FR_WORD =
    "Ta place se libère chez le fournisseur… la lecture démarre dès qu'elle est libre.";

/** What the check uses of the bar's ref: its close. */
type WaitNotice = Pick<MatSnackBarRef<TextOnlySnackBar>, 'dismiss'>;

/** What the check uses of the bar: `open`, whose ref is a {@link WaitNotice}. */
interface NoticeBar {
    open(...args: Parameters<MatSnackBar['open']>): WaitNotice;
}

/** Lets the promises and the timers due now run (fake timers). */
async function settle(): Promise<void> {
    for (let i = 0; i < 10; i++) await jest.advanceTimersByTimeAsync(0);
}

function setup(
    answers: readonly unknown[],
    ownHoldMs: number | null,
    sheetAnswer: boolean | undefined = false
) {
    localStorage.removeItem('aurora-stopped-streams');
    let reads = 0;
    const getAccountInfo = jest.fn(async () => ({
        user_info: answers[Math.min(reads++, answers.length - 1)],
    }));
    const open = jest
        .fn()
        .mockReturnValue({ afterClosed: () => of(sheetAnswer) });
    const release = jest.fn();
    const holdOff = jest.fn((playlistId: string) => {
        void playlistId;
        return release;
    });
    const until =
        ownHoldMs === null ? Number.NEGATIVE_INFINITY : Date.now() + ownHoldMs;
    const ownHoldUntil = jest.fn((playlistId: string) => {
        void playlistId;
        return until;
    });
    // Each word its own ref; every close counted in one place.
    const dismiss = jest.fn<void, []>();
    const snackOpen = jest.fn<WaitNotice, Parameters<MatSnackBar['open']>>(
        () => ({ dismiss: () => dismiss() })
    );
    const snackBar: NoticeBar = { open: snackOpen };
    TestBed.configureTestingModule({
        imports: [TranslateModule.forRoot()],
        providers: [
            { provide: XtreamApiService, useValue: { getAccountInfo } },
            {
                provide: DownloadsService,
                useValue: {
                    downloads: signal([]),
                    pauseDownload: jest
                        .fn()
                        .mockResolvedValue({ success: true }),
                    resumeDownload: jest.fn(),
                },
            },
            { provide: MatDialog, useValue: { open } },
            { provide: MatSnackBar, useValue: snackBar },
            {
                provide: LiveChannelChecker,
                useValue: { holdOff, ownHoldUntil },
            },
        ],
    });
    return {
        service: TestBed.inject(AccountFullCheckService),
        getAccountInfo,
        open,
        ownHoldUntil,
        release,
        snackOpen,
        dismiss,
    };
}

describe('AccountFullCheckService — the word while our own probe’s place is freed (3R-ROND-ATTENTE-MOT)', () => {
    afterEach(() => {
        jest.useRealTimers();
        TestBed.resetTestingModule();
    });

    // A
    it('says his place is being freed once the wait passes 3 s, and closes it as the account frees up — no sheet', async () => {
        jest.useFakeTimers();
        // Read at 0 and 2 s: taken; at 4 s: free.
        const { service, open, snackOpen, dismiss } = setup(
            [FULL, FULL, FREE],
            LIVE_SWEEP_OWN_HOLD_MS
        );
        let answer: boolean | undefined;
        void service.confirmStart(ACCOUNT).then((go) => (answer = go));
        await settle();
        await jest.advanceTimersByTimeAsync(2_999);
        await settle();
        expect(snackOpen).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(1);
        await settle();
        expect(snackOpen).toHaveBeenCalledTimes(1);
        expect(snackOpen.mock.calls[0][0]).toBe(
            'XTREAM.ACCOUNT_FULL.FREEING_YOUR_PLACE'
        );
        // Nothing timed: it stays until the wait ends.
        expect(snackOpen.mock.calls[0][2]?.duration).toBeUndefined();
        expect(dismiss).not.toHaveBeenCalled();
        expect(answer).toBeUndefined();
        await jest.advanceTimersByTimeAsync(1_000);
        await settle();
        expect(answer).toBe(true);
        expect(dismiss).toHaveBeenCalledTimes(1);
        expect(open).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(10_000);
        await settle();
        expect(snackOpen).toHaveBeenCalledTimes(1);
        expect(OWN_HOLD_NOTICE_AFTER_MS).toBe(3_000);
    });

    // B
    it('says nothing when our place is free within 3 s', async () => {
        jest.useFakeTimers();
        // Read at 0: taken; at 2 s: free.
        const { service, snackOpen } = setup(
            [FULL, FREE],
            LIVE_SWEEP_OWN_HOLD_MS
        );
        let answer: boolean | undefined;
        void service.confirmStart(ACCOUNT).then((go) => (answer = go));
        await settle();
        await jest.advanceTimersByTimeAsync(2_000);
        await settle();
        expect(answer).toBe(true);
        await jest.advanceTimersByTimeAsync(10_000);
        await settle();
        expect(snackOpen).not.toHaveBeenCalled();
    });

    // C
    it('closes the word before the sheet opens when someone else still holds the place past our hold', async () => {
        jest.useFakeTimers();
        const { service, open, snackOpen, dismiss } = setup(
            [FULL],
            LIVE_SWEEP_OWN_HOLD_MS
        );
        let answer: boolean | undefined;
        void service.confirmStart(ACCOUNT).then((go) => (answer = go));
        await settle();
        await jest.advanceTimersByTimeAsync(LIVE_SWEEP_OWN_HOLD_MS);
        await settle();
        expect(snackOpen).toHaveBeenCalledTimes(1);
        expect(open).toHaveBeenCalledTimes(1);
        expect(open).toHaveBeenCalledWith(
            AccountFullSheetComponent,
            expect.objectContaining({ data: { kind: 'other-device' } })
        );
        expect(dismiss).toHaveBeenCalledTimes(1);
        expect(dismiss.mock.invocationCallOrder[0]).toBeLessThan(
            open.mock.invocationCallOrder[0]
        );
        expect(answer).toBe(false);
    });

    // D
    it('keeps one word through a 2nd click while the account waits, and closes every word it opened', async () => {
        jest.useFakeTimers();
        const { service, open, snackOpen, dismiss, release } = setup(
            [FULL],
            LIVE_SWEEP_OWN_HOLD_MS
        );
        let first: boolean | undefined;
        let second: boolean | undefined;
        void service.confirmStart(ACCOUNT).then((go) => (first = go));
        await settle();
        await jest.advanceTimersByTimeAsync(3_500);
        await settle();
        expect(snackOpen).toHaveBeenCalledTimes(1);
        void service.confirmStart(ACCOUNT).then((go) => (second = go));
        await settle();
        // 4 s: the first reads again, sees the newer click and gives up.
        await jest.advanceTimersByTimeAsync(500);
        await settle();
        expect(first).toBe(false);
        expect(open).not.toHaveBeenCalled();
        expect(release).toHaveBeenCalledTimes(1);
        // The word stays for the newer: neither closed nor shown again.
        expect(dismiss).not.toHaveBeenCalled();
        expect(snackOpen).toHaveBeenCalledTimes(1);
        await jest.advanceTimersByTimeAsync(LIVE_SWEEP_OWN_HOLD_MS);
        await settle();
        expect(open).toHaveBeenCalledTimes(1);
        expect(second).toBe(false);
        expect(snackOpen).toHaveBeenCalledTimes(1);
        expect(dismiss).toHaveBeenCalledTimes(snackOpen.mock.calls.length);
        expect(dismiss.mock.invocationCallOrder[0]).toBeLessThan(
            open.mock.invocationCallOrder[0]
        );
    });

    // D, before the word: he clicks again at 2.5 s.
    it('counts the 3 s from the start of the account’s wait, not from his last click', async () => {
        jest.useFakeTimers();
        // The first reads at 0 and 2 s; the second at 2.5, 4.5 and 6.5 s:
        // free at the last.
        const { service, snackOpen, dismiss, open } = setup(
            [FULL, FULL, FULL, FULL, FREE],
            LIVE_SWEEP_OWN_HOLD_MS
        );
        let first: boolean | undefined;
        let second: boolean | undefined;
        void service.confirmStart(ACCOUNT).then((go) => (first = go));
        await settle();
        await jest.advanceTimersByTimeAsync(2_500);
        void service.confirmStart(ACCOUNT).then((go) => (second = go));
        await settle();
        await jest.advanceTimersByTimeAsync(499);
        await settle();
        expect(snackOpen).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(1);
        await settle();
        expect(snackOpen).toHaveBeenCalledTimes(1);
        await jest.advanceTimersByTimeAsync(1_000);
        await settle();
        expect(first).toBe(false);
        expect(dismiss).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(2_499);
        await settle();
        expect(second).toBeUndefined();
        expect(dismiss).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(1);
        await settle();
        expect(second).toBe(true);
        expect(snackOpen).toHaveBeenCalledTimes(1);
        expect(dismiss).toHaveBeenCalledTimes(1);
        expect(open).not.toHaveBeenCalled();
    });

    it('leaves no word behind when an older click’s read comes back after a newer click already started', async () => {
        jest.useFakeTimers();
        // The newer click reads free at once.
        const { service, getAccountInfo, snackOpen, dismiss } = setup(
            [FREE],
            LIVE_SWEEP_OWN_HOLD_MS
        );
        // The older click's read comes back taken, 1.5 s late.
        getAccountInfo.mockImplementationOnce(
            () =>
                new Promise((resolve) =>
                    setTimeout(() => resolve({ user_info: FULL }), 1_500)
                )
        );
        let first: boolean | undefined;
        let second: boolean | undefined;
        void service.confirmStart(ACCOUNT).then((go) => (first = go));
        await settle();
        await jest.advanceTimersByTimeAsync(500);
        void service.confirmStart(ACCOUNT).then((go) => (second = go));
        await settle();
        expect(second).toBe(true);
        await jest.advanceTimersByTimeAsync(3_000);
        await settle();
        expect(first).toBe(false);
        await jest.advanceTimersByTimeAsync(10_000);
        await settle();
        expect(snackOpen).not.toHaveBeenCalled();
        expect(dismiss).toHaveBeenCalledTimes(snackOpen.mock.calls.length);
    });

    it('counts 3 s again for a new wait once the last one ended', async () => {
        jest.useFakeTimers();
        // The first click reads at 0, 2, 4 s (free); the second, at 4, 6,
        // 8 s (free).
        const { service, snackOpen, dismiss } = setup(
            [FULL, FULL, FREE, FULL, FULL, FREE],
            LIVE_SWEEP_OWN_HOLD_MS
        );
        let first: boolean | undefined;
        let second: boolean | undefined;
        void service.confirmStart(ACCOUNT).then((go) => (first = go));
        await settle();
        await jest.advanceTimersByTimeAsync(4_000);
        await settle();
        expect(first).toBe(true);
        expect(snackOpen).toHaveBeenCalledTimes(1);
        expect(dismiss).toHaveBeenCalledTimes(1);
        void service.confirmStart(ACCOUNT).then((go) => (second = go));
        await settle();
        await jest.advanceTimersByTimeAsync(2_999);
        await settle();
        expect(snackOpen).toHaveBeenCalledTimes(1);
        await jest.advanceTimersByTimeAsync(1);
        await settle();
        expect(snackOpen).toHaveBeenCalledTimes(2);
        await jest.advanceTimersByTimeAsync(1_000);
        await settle();
        expect(second).toBe(true);
        expect(dismiss).toHaveBeenCalledTimes(2);
    });

    // E
    it('says nothing when the account is free at once', async () => {
        jest.useFakeTimers();
        const { service, snackOpen } = setup([FREE], LIVE_SWEEP_OWN_HOLD_MS);
        let answer: boolean | undefined;
        void service.confirmStart(ACCOUNT).then((go) => (answer = go));
        await settle();
        expect(answer).toBe(true);
        await jest.advanceTimersByTimeAsync(10_000);
        await settle();
        expect(snackOpen).not.toHaveBeenCalled();
    });

    it('says nothing when no probe of ours may hold the place: the sheet at once, as before', async () => {
        jest.useFakeTimers();
        const { service, open, snackOpen } = setup([FULL], null);
        let answer: boolean | undefined;
        void service.confirmStart(ACCOUNT).then((go) => (answer = go));
        await settle();
        expect(open).toHaveBeenCalledTimes(1);
        expect(answer).toBe(false);
        await jest.advanceTimersByTimeAsync(10_000);
        await settle();
        expect(snackOpen).not.toHaveBeenCalled();
    });

    // F: `readAccountUserInfo` swallows a failed read (null, as a read that
    // does not answer): the start goes ahead, as before.
    it('closes the word when a read fails during the wait, and starts as for a read that does not answer', async () => {
        jest.useFakeTimers();
        const { service, getAccountInfo, open, snackOpen, dismiss } = setup(
            [FULL],
            LIVE_SWEEP_OWN_HOLD_MS
        );
        let answer: boolean | undefined;
        void service.confirmStart(ACCOUNT).then((go) => (answer = go));
        await settle();
        await jest.advanceTimersByTimeAsync(3_000);
        await settle();
        expect(snackOpen).toHaveBeenCalledTimes(1);
        getAccountInfo.mockRejectedValueOnce(new Error('network down'));
        await jest.advanceTimersByTimeAsync(1_000);
        await settle();
        expect(answer).toBe(true);
        expect(dismiss).toHaveBeenCalledTimes(1);
        expect(open).not.toHaveBeenCalled();
    });

    // F: what else may throw in the wait goes through, as before.
    it('closes the word when the wait fails, and lets the failure through as before', async () => {
        jest.useFakeTimers();
        const { service, ownHoldUntil, open, snackOpen, dismiss, release } =
            setup([FULL], LIVE_SWEEP_OWN_HOLD_MS);
        let failure: unknown;
        void service
            .confirmStart(ACCOUNT)
            .catch((error: unknown) => (failure = error));
        await settle();
        await jest.advanceTimersByTimeAsync(3_000);
        await settle();
        expect(snackOpen).toHaveBeenCalledTimes(1);
        const broken = new Error('probe gone');
        ownHoldUntil.mockImplementation(() => {
            throw broken;
        });
        await jest.advanceTimersByTimeAsync(1_000);
        await settle();
        expect(failure).toBe(broken);
        expect(dismiss).toHaveBeenCalledTimes(1);
        expect(open).not.toHaveBeenCalled();
        expect(release).toHaveBeenCalledTimes(1);
    });

    it('closes the word when a player of this app takes the account meanwhile', async () => {
        jest.useFakeTimers();
        const { service, open, snackOpen, dismiss } = setup(
            [FULL],
            LIVE_SWEEP_OWN_HOLD_MS
        );
        let answer: boolean | undefined;
        void service.confirmStart(ACCOUNT).then((go) => (answer = go));
        await settle();
        await jest.advanceTimersByTimeAsync(3_000);
        await settle();
        expect(snackOpen).toHaveBeenCalledTimes(1);
        jest.spyOn(service, 'holds').mockReturnValue(true);
        await jest.advanceTimersByTimeAsync(1_000);
        await settle();
        expect(answer).toBe(true);
        expect(dismiss).toHaveBeenCalledTimes(1);
        expect(open).not.toHaveBeenCalled();
    });

    // 3R-ROND-ATTENTE-MOT-QUITTE (the 5th window, 5 Dec 2026): he leaves
    // Direct, stops, or clicks elsewhere while the account waits — the start
    // will never come, so the wait and its word end at once.
    it('closes the word at once and opens nothing when the caller drops the start during the wait', async () => {
        jest.useFakeTimers();
        const { service, getAccountInfo, open, snackOpen, dismiss, release } =
            setup([FULL], LIVE_SWEEP_OWN_HOLD_MS);
        const dropped = new AbortController();
        let answer: boolean | undefined;
        void service
            .confirmStart(ACCOUNT, {
                still: () => true,
                dropped: dropped.signal,
            })
            .then((go) => (answer = go));
        await settle();
        await jest.advanceTimersByTimeAsync(3_500);
        await settle();
        expect(snackOpen).toHaveBeenCalledTimes(1);
        const reads = getAccountInfo.mock.calls.length;
        dropped.abort();
        await settle();
        expect(answer).toBe(false);
        expect(dismiss).toHaveBeenCalledTimes(1);
        expect(release).toHaveBeenCalledTimes(1);
        await jest.advanceTimersByTimeAsync(LIVE_SWEEP_OWN_HOLD_MS);
        await settle();
        expect(getAccountInfo).toHaveBeenCalledTimes(reads);
        expect(open).not.toHaveBeenCalled();
        expect(snackOpen).toHaveBeenCalledTimes(1);
    });

    it('ends the wait at its next read when the start is no longer wanted, without a signal', async () => {
        jest.useFakeTimers();
        const { service, open, snackOpen, dismiss } = setup(
            [FULL],
            LIVE_SWEEP_OWN_HOLD_MS
        );
        let wanted = true;
        let answer: boolean | undefined;
        void service
            .confirmStart(ACCOUNT, { still: () => wanted })
            .then((go) => (answer = go));
        await settle();
        await jest.advanceTimersByTimeAsync(3_000);
        await settle();
        expect(snackOpen).toHaveBeenCalledTimes(1);
        wanted = false;
        // The reads come every 2 s: the last one at 2 s, the next at 4 s.
        await jest.advanceTimersByTimeAsync(999);
        await settle();
        expect(answer).toBeUndefined();
        await jest.advanceTimersByTimeAsync(1);
        await settle();
        expect(answer).toBe(false);
        expect(dismiss).toHaveBeenCalledTimes(1);
        await jest.advanceTimersByTimeAsync(LIVE_SWEEP_OWN_HOLD_MS);
        await settle();
        expect(open).not.toHaveBeenCalled();
    });

    it('opens no sheet and pauses no download when the start was dropped during the first read', async () => {
        jest.useFakeTimers();
        for (const read of [FULL, FREE]) {
            const { service, open, snackOpen } = setup(
                [read],
                // No probe of ours: a taken place would open the sheet at once.
                null
            );
            const pauses = jest.spyOn(
                TestBed.inject(PlaybackDownloadPauseService),
                'beforeStart'
            );
            const dropped = new AbortController();
            const asking = service.confirmStart(ACCOUNT, {
                still: () => true,
                dropped: dropped.signal,
            });
            dropped.abort();
            await settle();
            await expect(asking).resolves.toBe(false);
            expect(open).not.toHaveBeenCalled();
            expect(pauses).not.toHaveBeenCalled();
            expect(snackOpen).not.toHaveBeenCalled();
            TestBed.resetTestingModule();
        }
    });

    it('leaves the word to a newer click when an older one is dropped', async () => {
        jest.useFakeTimers();
        // The older reads at 0 and 2 s; the newer at 3.5, 5.5 s: free.
        const { service, snackOpen, dismiss, open } = setup(
            [FULL, FULL, FULL, FREE],
            LIVE_SWEEP_OWN_HOLD_MS
        );
        const older = new AbortController();
        let first: boolean | undefined;
        let second: boolean | undefined;
        void service
            .confirmStart(ACCOUNT, { still: () => true, dropped: older.signal })
            .then((go) => (first = go));
        await settle();
        await jest.advanceTimersByTimeAsync(3_500);
        await settle();
        expect(snackOpen).toHaveBeenCalledTimes(1);
        // Direct drops the older as the newer click starts (the same tick).
        older.abort();
        void service
            .confirmStart(ACCOUNT, { still: () => true })
            .then((go) => (second = go));
        await settle();
        expect(first).toBe(false);
        expect(dismiss).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(2_000);
        await settle();
        expect(second).toBe(true);
        expect(snackOpen).toHaveBeenCalledTimes(1);
        expect(dismiss).toHaveBeenCalledTimes(1);
        expect(open).not.toHaveBeenCalled();
    });

    it('shows the word in his language, not its key', async () => {
        jest.useFakeTimers();
        const { service, snackOpen } = setup(
            [FULL, FULL, FREE],
            LIVE_SWEEP_OWN_HOLD_MS
        );
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', {
            XTREAM: { ACCOUNT_FULL: { FREEING_YOUR_PLACE: FR_WORD } },
        });
        translate.use('fr');
        void service.confirmStart(ACCOUNT);
        await settle();
        await jest.advanceTimersByTimeAsync(3_000);
        await settle();
        expect(snackOpen).toHaveBeenCalledTimes(1);
        expect(snackOpen.mock.calls[0][0]).toBe(FR_WORD);
    });
});
