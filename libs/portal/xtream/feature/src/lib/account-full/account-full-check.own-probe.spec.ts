import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { TranslateModule } from '@ngx-translate/core';
import { XtreamApiService } from '@iptvnator/portal/xtream/data-access';
import {
    LIVE_SWEEP_OWN_HOLD_MS,
    LiveChannelChecker,
} from '@iptvnator/portal/xtream/muted-titles';
import { DownloadsService } from '@iptvnator/services';
import { of } from 'rxjs';
import {
    ACCOUNT_START_HOLD_MS,
    AccountFullCheckService,
} from './account-full-check.service';
import { AccountFullSheetComponent } from './account-full-sheet.component';

// 3R-SONDE-COMPTE-PLEIN-FAUX (the 5th window, 4 Dec 2026): the channels'
// probe of this app may hold the account's one place up to 16 s after it
// ends (measured on 1 Dec 2026, live-muted-sweep.ts). Before a start, the
// check holds that probe off and reads the account again until that hold is
// over: never « Compte plein » for our own probe, never a start over someone
// else's place.

const ACCOUNT = {
    _id: 'mine',
    serverUrl: 'http://x.example',
    username: 'u',
    password: 'p',
};
const FULL = { active_cons: '1', max_connections: '1' };
const FREE = { active_cons: '0', max_connections: '1' };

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
            { provide: MatSnackBar, useValue: { open: jest.fn() } },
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
        holdOff,
        ownHoldUntil,
        release,
    };
}

describe('AccountFullCheckService — our own probe (3R-SONDE-COMPTE-PLEIN-FAUX)', () => {
    afterEach(() => {
        jest.useRealTimers();
        TestBed.resetTestingModule();
    });

    it('waits out the place our own probe still holds, then starts without a sheet', async () => {
        jest.useFakeTimers();
        const { service, getAccountInfo, open, holdOff } = setup(
            [FULL, FULL, FREE],
            LIVE_SWEEP_OWN_HOLD_MS
        );
        let answer: boolean | undefined;
        void service.confirmStart(ACCOUNT).then((go) => (answer = go));
        await settle();
        expect(holdOff).toHaveBeenCalledWith('mine');
        expect(holdOff.mock.invocationCallOrder[0]).toBeLessThan(
            getAccountInfo.mock.invocationCallOrder[0]
        );
        await jest.advanceTimersByTimeAsync(LIVE_SWEEP_OWN_HOLD_MS);
        await settle();
        expect(answer).toBe(true);
        expect(open).not.toHaveBeenCalled();
        expect(getAccountInfo).toHaveBeenCalledTimes(3);
    });

    it('opens the sheet when someone else still holds the place once our hold is over — never before', async () => {
        jest.useFakeTimers();
        const { service, getAccountInfo, open, release } = setup(
            [FULL],
            LIVE_SWEEP_OWN_HOLD_MS
        );
        let answer: boolean | undefined;
        void service.confirmStart(ACCOUNT).then((go) => (answer = go));
        await settle();
        await jest.advanceTimersByTimeAsync(LIVE_SWEEP_OWN_HOLD_MS - 1);
        await settle();
        expect(open).not.toHaveBeenCalled();
        expect(answer).toBeUndefined();
        await jest.advanceTimersByTimeAsync(1);
        await settle();
        expect(open).toHaveBeenCalledTimes(1);
        expect(open).toHaveBeenCalledWith(
            AccountFullSheetComponent,
            expect.objectContaining({ data: { kind: 'other-device' } })
        );
        expect(answer).toBe(false);
        // Read again every 2 s at most: 0, 2, 4 … 16 s.
        expect(getAccountInfo.mock.calls.length).toBeGreaterThanOrEqual(2);
        expect(getAccountInfo.mock.calls.length).toBeLessThanOrEqual(9);
        // Annuler: the probe is let go at once.
        expect(release).toHaveBeenCalledTimes(1);
    });

    it('opens the sheet at once, as before, when no probe of ours may hold the place', async () => {
        const never = setup([FULL], null);
        await expect(never.service.confirmStart(ACCOUNT)).resolves.toBe(false);
        expect(never.getAccountInfo).toHaveBeenCalledTimes(1);
        expect(never.open).toHaveBeenCalledTimes(1);
        TestBed.resetTestingModule();
        const longAgo = setup([FULL], -1);
        await expect(longAgo.service.confirmStart(ACCOUNT)).resolves.toBe(
            false
        );
        expect(longAgo.getAccountInfo).toHaveBeenCalledTimes(1);
        expect(longAgo.open).toHaveBeenCalledTimes(1);
    });

    it('keeps the probe held off a moment after a start goes ahead, then lets it go once', async () => {
        jest.useFakeTimers();
        const { service, release } = setup([FREE], null);
        let answer: boolean | undefined;
        void service.confirmStart(ACCOUNT).then((go) => (answer = go));
        await settle();
        expect(answer).toBe(true);
        expect(ACCOUNT_START_HOLD_MS).toBeGreaterThanOrEqual(5_000);
        expect(release).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(ACCOUNT_START_HOLD_MS);
        await settle();
        expect(release).toHaveBeenCalledTimes(1);
        await jest.advanceTimersByTimeAsync(60_000);
        expect(release).toHaveBeenCalledTimes(1);
    });

    // Added by the coder: Direct shows nothing while a start waits, so a
    // 2nd click comes; one sheet at most opens, for the newer start.
    it('lets a newer start on the account take over one still waiting: never two sheets stacked', async () => {
        jest.useFakeTimers();
        const { service, open, holdOff, release } = setup(
            [FULL],
            LIVE_SWEEP_OWN_HOLD_MS
        );
        let first: boolean | undefined;
        let second: boolean | undefined;
        void service.confirmStart(ACCOUNT).then((go) => (first = go));
        await settle();
        await jest.advanceTimersByTimeAsync(3_000);
        void service.confirmStart(ACCOUNT).then((go) => (second = go));
        await settle();
        expect(holdOff).toHaveBeenCalledTimes(2);
        await jest.advanceTimersByTimeAsync(2_000);
        await settle();
        // The older gave up at its next read: no start, no sheet, its
        // hold let go; the newer still holds the probe off.
        expect(first).toBe(false);
        expect(open).not.toHaveBeenCalled();
        expect(release).toHaveBeenCalledTimes(1);
        await jest.advanceTimersByTimeAsync(LIVE_SWEEP_OWN_HOLD_MS);
        await settle();
        expect(open).toHaveBeenCalledTimes(1);
        expect(second).toBe(false);
        expect(release).toHaveBeenCalledTimes(2);
    });

    // Added by the coder: an ask of ours that never ends (its cut lost)
    // never holds a click back for good — the sheet at twice the hold.
    it('never waits past twice the provider’s hold, even for an ask of ours still under way', async () => {
        jest.useFakeTimers();
        const { service, getAccountInfo, open, ownHoldUntil } = setup(
            [FULL],
            LIVE_SWEEP_OWN_HOLD_MS
        );
        ownHoldUntil.mockImplementation(
            () => Date.now() + LIVE_SWEEP_OWN_HOLD_MS
        );
        let answer: boolean | undefined;
        void service.confirmStart(ACCOUNT).then((go) => (answer = go));
        await settle();
        await jest.advanceTimersByTimeAsync(2 * LIVE_SWEEP_OWN_HOLD_MS - 1);
        await settle();
        expect(open).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(1);
        await settle();
        expect(open).toHaveBeenCalledTimes(1);
        expect(answer).toBe(false);
        // Every 2 s: 0, 2 … 32 s.
        expect(getAccountInfo).toHaveBeenCalledTimes(17);
    });
});
