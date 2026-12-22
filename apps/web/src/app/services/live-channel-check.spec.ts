import { Injectable } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Store } from '@ngrx/store';
import { BehaviorSubject } from 'rxjs';

const setAccounts = jest.fn();
const usePlayback = jest.fn();

@Injectable({ providedIn: 'root' })
class FakeChecker {
    setAccounts = setAccounts;
    usePlayback = usePlayback;
}
@Injectable({ providedIn: 'root' })
class FakePlaying {}

jest.unstable_mockModule('@iptvnator/portal/xtream/muted-titles', () => ({
    LiveChannelChecker: FakeChecker,
}));
jest.unstable_mockModule('@iptvnator/ui/playback/playing-streams', () => ({
    PlayingAnywhereService: FakePlaying,
}));
const { liveCheckAccounts, startLiveChannelCheck } =
    await import('./live-channel-check');

type Bridge = Record<string, unknown> | undefined;
const host = window as unknown as { electron?: Bridge };
const pause = () => new Promise((resolve) => setTimeout(resolve, 5));
const xtream = (id: string, extra: Record<string, unknown> = {}) => ({
    _id: id,
    serverUrl: 'http://provider.test',
    username: 'u',
    password: 'p',
    ...extra,
});

describe('startLiveChannelCheck (3R-T1, C230 a′)', () => {
    const original = host.electron;
    let playlists: BehaviorSubject<unknown[]>;

    function start(electron: Bridge): void {
        host.electron = electron;
        playlists = new BehaviorSubject<unknown[]>([xtream('a')]);
        TestBed.configureTestingModule({
            providers: [
                { provide: Store, useValue: { select: () => playlists } },
            ],
        });
        TestBed.runInInjectionContext(() => startLiveChannelCheck());
    }

    afterEach(() => {
        host.electron = original;
        setAccounts.mockReset();
        usePlayback.mockReset();
        TestBed.resetTestingModule();
    });

    it('hands the checker his Xtream accounts, once per change — no delay: nothing is asked off a screen (C239 b)', async () => {
        start({ liveCheckEverywhereMs: 1500 });
        await pause();
        expect(usePlayback).toHaveBeenCalled();
        expect(setAccounts).toHaveBeenCalledTimes(1);
        expect(
            setAccounts.mock.calls[0][0].map((a: { id: string }) => a.id)
        ).toEqual(['a']);
        expect(setAccounts.mock.calls[0]).toHaveLength(1);
        // The same accounts again: nothing more.
        playlists.next([xtream('a')]);
        await pause();
        expect(setAccounts).toHaveBeenCalledTimes(1);
        // One removed, one added: told.
        playlists.next([xtream('b')]);
        await pause();
        expect(setAccounts).toHaveBeenCalledTimes(2);
        expect(
            setAccounts.mock.calls[1][0].map((a: { id: string }) => a.id)
        ).toEqual(['b']);
    });

    it('stays off in the e2e runs, in the browser and with an older preload', async () => {
        for (const electron of [
            { liveCheckEverywhereMs: -1 },
            undefined,
            {},
            { liveCheckEverywhereMs: NaN },
        ]) {
            start(electron);
            await pause();
            TestBed.resetTestingModule();
        }
        expect(setAccounts).not.toHaveBeenCalled();
        expect(usePlayback).not.toHaveBeenCalled();
    });
});

describe('liveCheckAccounts', () => {
    it('keeps the Xtream accounts only — no M3U, no Stalker portal', () => {
        expect(
            liveCheckAccounts([
                xtream('x', { userAgent: 'UA' }),
                { _id: 'm3u', url: 'http://list.m3u' },
                xtream('stalker', { macAddress: '00:1A:79:00:00:00' }),
            ] as never)
        ).toEqual([
            {
                id: 'x',
                serverUrl: 'http://provider.test',
                username: 'u',
                password: 'p',
                userAgent: 'UA',
                referrer: undefined,
                origin: undefined,
            },
        ]);
    });
});
