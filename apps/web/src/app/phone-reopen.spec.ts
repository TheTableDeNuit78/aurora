import { Location } from '@angular/common';
import {
    ApplicationInitStatus,
    Component,
    EnvironmentProviders,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { PORTAL_PLAYBACK_POSITIONS } from '@iptvnator/portal/shared/util';
import { reopenPhoneFilm } from './phone-reopen';
import { startInPhoneApp } from './phone-start';

@Component({ template: '' })
class PageComponent {}

const SHEET = '/workspace/xtream/a/vod/3/41';
const FILM = {
    playlistId: 'a',
    position: {
        contentXtreamId: 41,
        contentType: 'vod',
        positionSeconds: 1200,
        durationSeconds: 6000,
    },
    at: Date.parse('2026-12-22T21:00:00Z'),
    url: SHEET,
    state: { navigationId: 7, item: 'film', auroraMiniPlayerFull: true },
};

const app = window as unknown as {
    AuroraReopenFilm?: string;
    AuroraPhone?: { tell: jest.Mock };
};

describe('phone-reopen', () => {
    let positions: {
        getPlaybackPosition: jest.Mock;
        savePlaybackPosition: jest.Mock;
    };
    let video: HTMLVideoElement;
    let clock: { currentTime: number; duration: number; seeking: boolean };

    const reopen = (film: unknown = FILM): EnvironmentProviders[] => {
        app.AuroraReopenFilm =
            typeof film === 'string' ? film : JSON.stringify(film);
        return reopenPhoneFilm(window);
    };
    const start = async (providers: EnvironmentProviders[]) => {
        TestBed.configureTestingModule({
            providers: [
                provideRouter([{ path: '**', component: PageComponent }]),
                { provide: PORTAL_PLAYBACK_POSITIONS, useValue: positions },
                ...providers,
            ],
        });
        await TestBed.inject(ApplicationInitStatus).donePromise;
    };
    const says = (type: string) => video.dispatchEvent(new Event(type));

    beforeEach(() => {
        app.AuroraPhone = { tell: jest.fn() };
        positions = {
            getPlaybackPosition: jest.fn().mockResolvedValue(null),
            savePlaybackPosition: jest.fn().mockResolvedValue(undefined),
        };
        video = document.createElement('video');
        clock = { currentTime: 0, duration: 6000, seeking: false };
        for (const key of ['currentTime', 'duration', 'seeking'] as const) {
            Object.defineProperty(video, key, {
                get: () => clock[key],
                set: (value) => Object.assign(clock, { [key]: value }),
            });
        }
        video.pause = jest.fn();
        document.body.append(video);
        history.replaceState({ navigationId: 2 }, '', '/workspace/dashboard');
    });

    afterEach(() => {
        // Ends what a test left holding.
        document.dispatchEvent(new Event('pointerdown'));
        video.remove();
        delete app.AuroraReopenFilm;
        delete app.AuroraPhone;
    });

    it('plays it on the entry the app came back on, when it is its own', () => {
        const place = { auroraPlace: { shell: { top: 40 } } };
        history.replaceState({ ...FILM.state, ...place }, '', SHEET);
        const entries = history.length;

        expect(reopen()).toHaveLength(1);

        expect(history.length).toBe(entries);
        expect(history.state).toEqual({
            ...FILM.state,
            ...place,
            playOnArrival: true,
        });
    });

    it('opens its sheet over another page, one Back away', () => {
        const entries = history.length;

        reopen();

        expect(history.length).toBe(entries + 1);
        expect(location.pathname).toBe(SHEET);
        expect(history.state).toEqual({ item: 'film', playOnArrival: true });
    });

    it.each(['{', 'null', '{}', JSON.stringify({ ...FILM, url: 'http://x' })])(
        'opens the page as it was for what is no film: %s',
        (told) => {
            expect(reopen(told)).toEqual([]);
            expect(location.pathname).toBe('/workspace/dashboard');
            expect(history.state).toEqual({ navigationId: 2 });
        }
    );

    // The one load of main.ts for the phone app (`phone-start.ts`): its steps,
    // this film, and the copy of the page.
    it('comes back with the steps and the copy, whichever fails', async () => {
        const page = window as unknown as Record<string, unknown>;
        const tell = app.AuroraPhone?.tell as jest.Mock;
        const done: string[] = [];
        Object.defineProperty(page, 'navigation', {
            configurable: true,
            get: () => void done.push('steps'),
        });
        app.AuroraReopenFilm = JSON.stringify(FILM);
        // Neither the steps nor the databases can be read here.
        expect(await startInPhoneApp(window)).toHaveLength(1);
        expect(done).toContain('steps');
        expect(tell).not.toHaveBeenCalledWith('askCopy');

        // Emptied by Android: its copy is asked for before the page goes on.
        delete app.AuroraReopenFilm;
        done.length = 0;
        page['indexedDB'] = { databases: async () => [] };
        const detail = { order: 'copy', args: [null] };
        tell.mockImplementation((order: string) => {
            done.push(order);
            if (order !== 'askCopy') return;
            setTimeout(() => {
                done.push('answered');
                window.dispatchEvent(new CustomEvent('aurora:app', { detail }));
            });
        });
        expect(await startInPhoneApp(window)).toEqual([]);
        expect(done).toEqual(['steps', 'askCopy', 'answered']);
        Reflect.deleteProperty(page, 'indexedDB');
        Reflect.deleteProperty(page, 'navigation');
    });

    it('writes its second before the sheet reads it', async () => {
        positions.getPlaybackPosition.mockResolvedValue({
            positionSeconds: 1190,
            updatedAt: '2026-12-22T20:59:50Z',
        });
        await start(reopen());
        expect(positions.savePlaybackPosition).toHaveBeenCalledWith(
            'a',
            FILM.position
        );
    });

    it('keeps a newer second, and starts without one', async () => {
        positions.getPlaybackPosition.mockResolvedValue({
            positionSeconds: 3000,
            updatedAt: '2026-12-22T21:10:00Z',
        });
        await start(reopen());
        expect(positions.savePlaybackPosition).not.toHaveBeenCalled();

        TestBed.resetTestingModule();
        positions.getPlaybackPosition.mockRejectedValue(new Error('storage'));
        await expect(start(reopen())).resolves.toBeUndefined();
    });

    it('stops on its picture, unheard, and gives the sound back', () => {
        const heard = jest.fn();
        video.addEventListener('volumechange', heard);
        reopen();

        says('loadedmetadata');
        expect(video.muted).toBe(true);
        says('volumechange');
        expect(heard).not.toHaveBeenCalled();

        clock.seeking = true;
        says('timeupdate');
        expect(video.pause).not.toHaveBeenCalled();

        clock.seeking = false;
        clock.currentTime = 1200;
        says('timeupdate');
        expect(video.pause).toHaveBeenCalledTimes(1);
        expect(video.muted).toBe(false);
        // Said by the element itself: the controls read the sound as it is.
        expect(heard).toHaveBeenCalledTimes(1);

        // « Lire » then plays it.
        says('timeupdate');
        expect(video.pause).toHaveBeenCalledTimes(1);
    });

    it('goes to its second in the last tenth, where « Lire » starts over', () => {
        reopen({
            ...FILM,
            position: { ...FILM.position, positionSeconds: 5700 },
        });
        says('loadedmetadata');
        says('timeupdate');
        expect(clock.currentTime).toBe(5700);
        expect(video.pause).not.toHaveBeenCalled();
        says('timeupdate');
        expect(video.pause).toHaveBeenCalled();
    });

    it('leaves the next episode at its start', () => {
        reopen({
            ...FILM,
            position: {
                ...FILM.position,
                contentType: 'episode',
                positionSeconds: 5700,
            },
        });
        says('loadedmetadata');
        says('timeupdate');
        expect(clock.currentTime).toBe(0);
        expect(video.pause).toHaveBeenCalled();
    });

    it.each(['pointerdown', 'iptvnator:playback-issue'])(
        'holds nothing any more after « %s »',
        (type) => {
            const splash = document.createElement('div');
            splash.id = 'initial-splash';
            document.body.append(splash);
            reopen();
            says('loadedmetadata');
            document.dispatchEvent(new Event('pointerdown'));
            expect(video.muted).toBe(true);

            splash.remove();
            document.dispatchEvent(new Event(type));
            expect(video.muted).toBe(false);
            says('loadedmetadata');
            says('timeupdate');
            expect(video.muted).toBe(false);
            expect(video.pause).not.toHaveBeenCalled();
        }
    );

    it('is forgotten once its sheet is left before it played', async () => {
        await start(reopen());
        const router = TestBed.inject(Router);
        router.initialNavigation();
        await new Promise((resolve) => setTimeout(resolve));

        // The page's own move, as it opens.
        await router.navigateByUrl('/workspace/xtream/a/vod/all/41');
        expect(app.AuroraPhone?.tell).not.toHaveBeenCalled();
        says('loadedmetadata');
        expect(video.muted).toBe(true);

        TestBed.inject(Location).back();
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(app.AuroraPhone?.tell).toHaveBeenCalledWith('film', null);
        expect(video.muted).toBe(false);
    });
});
