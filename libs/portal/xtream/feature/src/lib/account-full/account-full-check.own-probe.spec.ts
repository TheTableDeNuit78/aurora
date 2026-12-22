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
    OWN_HOLD_WAIT_MAX_MS,
} from './account-full-check.service';
import { AccountFullSheetComponent } from './account-full-sheet.component';

// 3R-SONDE-COMPTE-PLEIN-FAUX (the 5th window, 4 Dec 2026): the channels'
// probe of this app may hold the account's one place up to 90 s after it
// ends (measured on 1 and 5 Dec 2026, live-muted-sweep.ts). Before a start, the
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
        // Read again every 2 s at most: 0, 2, 4 … to the hold's end.
        expect(getAccountInfo.mock.calls.length).toBeGreaterThanOrEqual(2);
        expect(getAccountInfo.mock.calls.length).toBeLessThanOrEqual(
            LIVE_SWEEP_OWN_HOLD_MS / 2_000 + 1
        );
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
    // never holds a click back for good — the sheet once the longest ask of
    // ours (30 s) and the provider's hold after it are over.
    it('never waits past the longest ask of ours and the provider’s hold, even for an ask still under way', async () => {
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
        expect(OWN_HOLD_WAIT_MAX_MS).toBe(LIVE_SWEEP_OWN_HOLD_MS + 30_000);
        await jest.advanceTimersByTimeAsync(OWN_HOLD_WAIT_MAX_MS - 1);
        await settle();
        expect(open).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(1);
        await settle();
        expect(open).toHaveBeenCalledTimes(1);
        expect(answer).toBe(false);
        // Every 2 s: 0, 2 … 120 s.
        expect(getAccountInfo).toHaveBeenCalledTimes(
            Math.ceil(OWN_HOLD_WAIT_MAX_MS / 2_000) + 1
        );
    });

    // 3R-ROND-CONNEXION-OUVERTE (the 5th window, 5 Dec 2026 at 04:58): in the
    // exe, the main process's one probe connection closed 10.6 to 13.7 s into
    // the screen, and the provider counted the place until 73 to 76.2 s — up
    // to 65.6 s after it closed (53.6 s at 04:50). A click right after got
    // « Compte plein … un autre appareil » at 30 s, for our own probe.
    it('waits out a probe of ours the provider still counts 65.6 s after it closed, then starts without a sheet', async () => {
        jest.useFakeTimers();
        // The ask ended as the click came. Read at 0, 2 … 64 s: taken; at
        // 66 s: free.
        const { service, getAccountInfo, open } = setup(
            [...Array.from({ length: 33 }, () => FULL), FREE],
            LIVE_SWEEP_OWN_HOLD_MS
        );
        let answer: boolean | undefined;
        void service.confirmStart(ACCOUNT).then((go) => (answer = go));
        await settle();
        await jest.advanceTimersByTimeAsync(65_600);
        await settle();
        expect(open).not.toHaveBeenCalled();
        expect(answer).toBeUndefined();
        await jest.advanceTimersByTimeAsync(400);
        await settle();
        expect(answer).toBe(true);
        expect(open).not.toHaveBeenCalled();
        expect(getAccountInfo).toHaveBeenCalledTimes(34);
        // The hold covers the longest one measured (a failed player: 72 s).
        expect(LIVE_SWEEP_OWN_HOLD_MS).toBeGreaterThanOrEqual(80_000);
    });

    // 3R-ROND-COMPTE-PLEIN-SONDE (the 5th window, 5 Dec 2026): Hugo's
    // one-place account still counted a probe of ours, cut after 3 s with no
    // answer, 23.1 s and 18.2 s after the cut; a click on Direct then got
    // « Compte plein … un autre appareil » at 15.8 s, for our own probe.
    it('waits out a probe of ours the provider still counts 23.1 s after it was cut, then starts without a sheet', async () => {
        jest.useFakeTimers();
        // Read at 0, 2 … 22 s: taken; at 24 s: free.
        const { service, getAccountInfo, open } = setup(
            [...Array.from({ length: 12 }, () => FULL), FREE],
            LIVE_SWEEP_OWN_HOLD_MS
        );
        let answer: boolean | undefined;
        void service.confirmStart(ACCOUNT).then((go) => (answer = go));
        await settle();
        await jest.advanceTimersByTimeAsync(23_100);
        await settle();
        expect(open).not.toHaveBeenCalled();
        expect(answer).toBeUndefined();
        await jest.advanceTimersByTimeAsync(900);
        await settle();
        expect(answer).toBe(true);
        expect(open).not.toHaveBeenCalled();
        expect(getAccountInfo).toHaveBeenCalledTimes(13);
        // The hold covers the longest one measured, with room to spare.
        expect(LIVE_SWEEP_OWN_HOLD_MS).toBeGreaterThanOrEqual(25_000);
    });
});

// 3R-DELAI-INJOIGNABLE-11S-F4 (the 4th window, 10 Dec 2026): in the exe, a
// film whose provider let no connection in failed after 0.2 s, and « Ton
// fournisseur ne répond pas » came at 10.06 s (3 runs): the failed title's
// ask waited for the hold kept 10 s after its start. A start whose player
// failed lets that hold go at once — its own only.
describe('AccountFullCheckService — a start whose player fails lets its hold go (3R-DELAI-INJOIGNABLE-11S-F4)', () => {
    const FILM = 'http://x.example/movie/u/p/7.mkv';
    const OTHER_FILM = 'http://x.example/movie/u/p/9.mkv';

    afterEach(() => {
        jest.useRealTimers();
        TestBed.resetTestingModule();
    });

    /** A start that went ahead on a free account, for `streamUrl`. */
    async function started(
        service: AccountFullCheckService,
        streamUrl?: string
    ): Promise<void> {
        let answer: boolean | undefined;
        void service
            .confirmStart(ACCOUNT, undefined, streamUrl)
            .then((go) => (answer = go));
        await settle();
        expect(answer).toBe(true);
    }

    it('lets the hold go at once when the started stream’s player fails — once, the 10 s timer included', async () => {
        jest.useFakeTimers();
        const { service, release } = setup([FREE], null);
        await started(service, FILM);
        expect(release).not.toHaveBeenCalled();
        service.startFailed('mine', FILM);
        expect(release).toHaveBeenCalledTimes(1);
        service.startFailed('mine', FILM);
        await jest.advanceTimersByTimeAsync(ACCOUNT_START_HOLD_MS);
        await settle();
        expect(release).toHaveBeenCalledTimes(1);
    });

    it('keeps its 10 s when another stream, or the same one on another account, fails', async () => {
        jest.useFakeTimers();
        const { service, release } = setup([FREE], null);
        await started(service, FILM);
        service.startFailed('mine', OTHER_FILM);
        service.startFailed('other', FILM);
        await jest.advanceTimersByTimeAsync(ACCOUNT_START_HOLD_MS - 1);
        expect(release).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(1);
        expect(release).toHaveBeenCalledTimes(1);
    });

    it('keeps its 10 s for a start that named nothing', async () => {
        jest.useFakeTimers();
        const { service, release } = setup([FREE], null);
        await started(service);
        service.startFailed('mine', FILM);
        await jest.advanceTimersByTimeAsync(ACCOUNT_START_HOLD_MS - 1);
        expect(release).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(1);
        expect(release).toHaveBeenCalledTimes(1);
    });

    // 3R-DELAI-CHAINE-RATEE-10S-F4: Direct names its start by the channel,
    // its address not known before the answer.
    it('lets a Direct start go by its channel’s key — that channel only', async () => {
        jest.useFakeTimers();
        const { service, holdOff } = setup([FREE], null);
        const channel = jest.fn();
        const other = jest.fn();
        holdOff.mockReturnValueOnce(channel).mockReturnValueOnce(other);
        await started(service, 'live:7');
        await started(service, 'live:8');
        service.startFailed('mine', 'http://x.example/live/u/p/7.ts');
        expect(channel).not.toHaveBeenCalled();
        service.startFailed('mine', 'live:7');
        expect(channel).toHaveBeenCalledTimes(1);
        expect(other).not.toHaveBeenCalled();
    });

    it('lets go the failed start’s hold only: a newer start on the account keeps its own', async () => {
        jest.useFakeTimers();
        const { service, holdOff } = setup([FREE], null);
        const older = jest.fn();
        const newer = jest.fn();
        holdOff.mockReturnValueOnce(older).mockReturnValueOnce(newer);
        await started(service, FILM);
        await jest.advanceTimersByTimeAsync(3_000);
        await started(service, OTHER_FILM);
        service.startFailed('mine', FILM);
        expect(older).toHaveBeenCalledTimes(1);
        expect(newer).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(ACCOUNT_START_HOLD_MS - 1);
        expect(newer).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(1);
        expect(newer).toHaveBeenCalledTimes(1);
        expect(older).toHaveBeenCalledTimes(1);
    });

    it('lets two starts of the same stream go together (« Réessayer » right after)', async () => {
        jest.useFakeTimers();
        const { service, holdOff } = setup([FREE], null);
        const first = jest.fn();
        const again = jest.fn();
        holdOff.mockReturnValueOnce(first).mockReturnValueOnce(again);
        await started(service, FILM);
        await started(service, FILM);
        service.startFailed('mine', FILM);
        expect(first).toHaveBeenCalledTimes(1);
        expect(again).toHaveBeenCalledTimes(1);
    });

    it('lets nothing go while the start still reads the account: its hold lasts until it ends, then its 10 s', async () => {
        jest.useFakeTimers();
        // Read at 0: taken, by our own probe; at 2 s: free.
        const { service, release } = setup(
            [FULL, FREE],
            LIVE_SWEEP_OWN_HOLD_MS
        );
        let answer: boolean | undefined;
        void service
            .confirmStart(ACCOUNT, undefined, FILM)
            .then((go) => (answer = go));
        await settle();
        service.startFailed('mine', FILM);
        expect(release).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(2_000);
        await settle();
        expect(answer).toBe(true);
        expect(release).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(ACCOUNT_START_HOLD_MS);
        expect(release).toHaveBeenCalledTimes(1);
    });

    it('a fiche’s start names its stream: its failed player lets the hold go at once', async () => {
        jest.useFakeTimers();
        const { service, release } = setup([FREE], null);
        const playlist = { ...ACCOUNT, id: 'mine' };
        let answer: boolean | undefined;
        const place = service.beforeStart(playlist, FILM);
        expect(place).not.toBe(true);
        void (place as Promise<boolean>).then((go) => (answer = go));
        await settle();
        expect(answer).toBe(true);
        service.startFailed('mine', FILM);
        expect(release).toHaveBeenCalledTimes(1);
    });
});
