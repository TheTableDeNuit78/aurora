import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { Router } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import {
    PORTAL_PLAYBACK_POSITIONS,
    readPlayOnArrival,
} from '@iptvnator/portal/shared/util';
import {
    LazySnackBar,
    PcPlayingFilmService,
    PhoneFilmService,
} from '@iptvnator/services';
import type { AuroraPlayingFilm } from '@iptvnator/shared/interfaces/aurora-playing-film';
import { DashboardPcFilmComponent } from './dashboard-pc-film.component';

const TAKEN = {
    playlistId: 'a',
    position: {
        contentXtreamId: 42,
        contentType: 'vod',
        positionSeconds: 641,
        durationSeconds: 6000,
    },
    at: Date.parse('2026-12-23T08:00:00Z'),
    url: '/workspace/xtream/a/vod/1/42',
    state: { navigationId: 7, item: 'film' },
};

describe('DashboardPcFilmComponent (idea 174 — « Sur ton PC », the phone’s Home)', () => {
    let fixture: ComponentFixture<DashboardPcFilmComponent>;
    const film = signal<AuroraPlayingFilm | null>(null);
    const phoneFilm = signal<AuroraPlayingFilm | null>(null);
    let takePhone: jest.Mock;
    let refresh: jest.Mock;
    let take: jest.Mock;
    let toast: jest.Mock;
    let navigate: jest.Mock;
    let positions: {
        getPlaybackPosition: jest.Mock;
        savePlaybackPosition: jest.Mock;
    };
    let seen: DocumentVisibilityState;
    /** The page has checked its PC's server; null: nobody listens. */
    let checked: (() => void) | null;

    const card = () =>
        (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(
            '[data-test-id=dashboard-pc-film]'
        );
    const button = () => card()?.querySelector('button') as HTMLButtonElement;
    const wait = async (ms: number) => {
        await jest.advanceTimersByTimeAsync(ms);
        fixture.detectChanges();
    };
    const look = (state: DocumentVisibilityState) => {
        seen = state;
        document.dispatchEvent(new Event('visibilitychange'));
    };

    function render(available = true, told = false): void {
        TestBed.configureTestingModule({
            imports: [DashboardPcFilmComponent, TranslateModule.forRoot()],
            providers: [
                {
                    provide: PcPlayingFilmService,
                    useValue: {
                        available,
                        told,
                        film,
                        refresh,
                        take,
                        gone: () => film.set(null),
                        onChecked: (listener: () => void) => {
                            checked = listener;
                            return () => (checked = null);
                        },
                    },
                },
                {
                    provide: PhoneFilmService,
                    useValue: {
                        film: phoneFilm,
                        take: takePhone,
                        gone: () => phoneFilm.set(null),
                    },
                },
                { provide: LazySnackBar, useValue: { open: toast } },
                { provide: Router, useValue: { navigateByUrl: navigate } },
                { provide: PORTAL_PLAYBACK_POSITIONS, useValue: positions },
            ],
        });
        fixture = TestBed.createComponent(DashboardPcFilmComponent);
        fixture.detectChanges();
    }

    beforeEach(() => {
        jest.useFakeTimers();
        film.set(null);
        phoneFilm.set(null);
        refresh = jest.fn().mockResolvedValue(true);
        take = jest.fn().mockResolvedValue(TAKEN);
        takePhone = jest.fn().mockResolvedValue(TAKEN);
        toast = jest.fn();
        navigate = jest.fn().mockResolvedValue(true);
        positions = {
            getPlaybackPosition: jest.fn().mockResolvedValue(null),
            savePlaybackPosition: jest.fn().mockResolvedValue(undefined),
        };
        seen = 'visible';
        checked = null;
        jest.spyOn(document, 'visibilityState', 'get').mockImplementation(
            () => seen
        );
    });

    afterEach(() => {
        fixture.destroy();
        jest.restoreAllMocks();
        jest.useRealTimers();
    });

    it('asks nothing on the PC itself, or without one', async () => {
        render(false);
        await wait(60_000);
        expect(refresh).not.toHaveBeenCalled();
        expect(card()).toBeNull();
    });

    it('names what the PC plays; one touch writes its second, then its sheet plays it here', async () => {
        render();
        expect(card()).toBeNull();
        film.set({
            title: 'Insecure · S01E01',
            image: 'http://img.test/1.jpg',
        });
        fixture.detectChanges();
        expect(card()?.textContent).toContain('WORKSPACE.DASHBOARD.PC_FILM');
        expect(card()?.querySelector('strong')?.textContent).toBe(
            'Insecure · S01E01'
        );
        // A picture that does not come: the icon in its place.
        const image = card()?.querySelector('img');
        expect(image?.src).toBe('http://img.test/1.jpg');
        image?.dispatchEvent(new Event('error'));
        fixture.detectChanges();
        expect(card()?.querySelector('img')).toBeNull();
        expect(card()?.querySelector('mat-icon')).not.toBeNull();

        button().click();
        fixture.detectChanges();
        expect(button().disabled).toBe(true);
        expect(button().textContent).toContain('PC_FILM_BUSY');
        button().click();
        // The card holds its place until the sheet shows: the page never moves.
        let waiting: boolean | undefined;
        navigate.mockImplementationOnce(async () => {
            fixture.detectChanges();
            waiting = button()?.disabled;
            return true;
        });
        await wait(0);
        expect(waiting).toBe(true);
        expect(card()).toBeNull();
        expect(take).toHaveBeenCalledTimes(1);
        expect(positions.savePlaybackPosition.mock.calls).toEqual([
            ['a', TAKEN.position],
        ]);
        expect(navigate).toHaveBeenCalledTimes(1);
        const [url, { state }] = navigate.mock.calls[0];
        expect(url).toBe(TAKEN.url);
        expect(readPlayOnArrival(state)).toBe(true);
        expect(state).toMatchObject({ item: 'film' });
        expect(state).not.toHaveProperty('navigationId');
        expect(
            positions.savePlaybackPosition.mock.invocationCallOrder[0]
        ).toBeLessThan(navigate.mock.invocationCallOrder[0]);
        expect(toast).not.toHaveBeenCalled();
    });

    it('on the PC, the film its phone plays: the same touch, its card in place though the phone closed it at once', async () => {
        render(false);
        expect(card()).toBeNull();
        phoneFilm.set({ title: 'Le film' });
        fixture.detectChanges();
        expect(card()?.textContent).toContain('WORKSPACE.DASHBOARD.PHONE_FILM');
        expect(
            card()
                ?.querySelector('mat-icon')
                ?.getAttribute('data-mat-icon-name')
        ).toBe('smartphone');

        takePhone.mockImplementationOnce(async () => {
            phoneFilm.set(null);
            return TAKEN;
        });
        let waiting: string | null | undefined;
        navigate.mockImplementationOnce(async () => {
            fixture.detectChanges();
            waiting = card()?.querySelector('strong')?.textContent;
            return true;
        });
        button().click();
        await wait(0);
        expect(waiting).toBe('Le film');
        expect(card()).toBeNull();
        expect(positions.savePlaybackPosition).toHaveBeenCalledWith(
            'a',
            TAKEN.position
        );
        expect(navigate.mock.calls[0][0]).toBe(TAKEN.url);
        expect(take).not.toHaveBeenCalled();

        // It plays none any more, or it sleeps: its own words.
        phoneFilm.set({ title: 'Le film' });
        fixture.detectChanges();
        takePhone.mockResolvedValueOnce(null);
        button().click();
        await wait(0);
        takePhone.mockRejectedValueOnce(new Error('PHONE_AWAY'));
        button().click();
        await wait(0);
        expect(toast.mock.calls.map(([text]) => text)).toEqual([
            'WORKSPACE.DASHBOARD.PHONE_FILM_GONE',
            'WORKSPACE.DASHBOARD.PHONE_FILM_AWAY',
        ]);
    });

    it('says why when nothing starts: the PC plays none any more, or does not answer', async () => {
        render();
        film.set({ title: 'Le film' });
        fixture.detectChanges();
        take.mockResolvedValueOnce(null);
        button().click();
        await wait(0);
        take.mockRejectedValueOnce(new Error('TV_PC_AWAY'));
        button().click();
        await wait(0);
        expect(toast.mock.calls.map(([text]) => text)).toEqual([
            'WORKSPACE.DASHBOARD.PC_FILM_GONE',
            'CAST.PC_AWAY',
        ]);
        expect(navigate).not.toHaveBeenCalled();
        expect(button().disabled).toBe(false);
    });

    it('reads every 15 s in front, never hidden, at once on its return; no more once left', async () => {
        render();
        expect(refresh).toHaveBeenCalledTimes(1);
        await wait(14_999);
        expect(refresh).toHaveBeenCalledTimes(1);
        await wait(1);
        expect(refresh).toHaveBeenCalledTimes(2);
        look('hidden');
        await wait(60_000);
        expect(refresh).toHaveBeenCalledTimes(2);
        look('visible');
        expect(refresh).toHaveBeenCalledTimes(3);
        await wait(0);
        fixture.destroy();
        look('visible');
        await jest.advanceTimersByTimeAsync(60_000);
        expect(refresh).toHaveBeenCalledTimes(3);
    });

    it('the PC not checked yet as the page opens: read as soon as it is, never later; heard, a check asks nothing more', async () => {
        refresh.mockResolvedValue(false);
        render();
        await wait(300);
        expect(refresh).toHaveBeenCalledTimes(1);
        // Hidden meanwhile: its return reads.
        look('hidden');
        checked?.();
        expect(refresh).toHaveBeenCalledTimes(1);
        look('visible');
        expect(refresh).toHaveBeenCalledTimes(2);
        await wait(0);

        refresh.mockResolvedValue(true);
        checked?.();
        expect(refresh).toHaveBeenCalledTimes(3);
        await wait(0);
        checked?.();
        await wait(14_999);
        expect(refresh).toHaveBeenCalledTimes(3);
        await wait(1);
        expect(refresh).toHaveBeenCalledTimes(4);
        fixture.destroy();
        expect(checked).toBeNull();
    });

    it('told of each change by his backup: read then and on its return, never every 15 s but unheard (the phone’s app)', async () => {
        render(true, true);
        await wait(60_000);
        expect(refresh).toHaveBeenCalledTimes(1);
        refresh.mockResolvedValueOnce(false);
        checked?.();
        expect(refresh).toHaveBeenCalledTimes(2);
        // No internet: asked again until it is heard.
        await wait(15_000);
        expect(refresh).toHaveBeenCalledTimes(3);
        await wait(60_000);
        expect(refresh).toHaveBeenCalledTimes(3);
        look('hidden');
        checked?.();
        expect(refresh).toHaveBeenCalledTimes(3);
        look('visible');
        expect(refresh).toHaveBeenCalledTimes(4);
    });
});
