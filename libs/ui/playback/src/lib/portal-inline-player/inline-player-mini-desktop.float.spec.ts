import { Component, ElementRef, inject, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { MINI_FLOAT_FRAME_NAME } from '@iptvnator/shared/interfaces';
import { TranslateModule } from '@ngx-translate/core';
import { filmInSight } from '../web-player-view/film-in-sight';
import { createEmptyControlsState } from '../player-controls/player-controls-defaults';
import { lendRemote } from '../player-controls/player-remote';
import { APP_AWAY_SETTLE_MS } from './app-away';
import { InlinePlayerMiniDesktopComponent } from './inline-player-mini-desktop.component';
import { InlinePlayerMiniLink } from './inline-player-mini-link';
import { MINI_DESKTOP_STORAGE_KEY } from './mini-player-desktop-box';
import {
    DESKTOP_POINTER_MEDIA,
    MiniPlayerService,
} from './mini-player.service';

/** A PC's inline player reduced to what its mini touches. */
@Component({
    selector: 'app-mini-float-host',
    imports: [InlinePlayerMiniDesktopComponent],
    template: `
        <video></video>
        @if (link.desktopMini()) {
            <app-inline-player-mini-desktop
                [progress]="0.47"
                [time]="{ current: 3492, duration: 7500 }"
                [title]="title()"
                [line]="'FR · Arène Sport 1'"
            />
        }
    `,
})
class MiniFloatHostComponent {
    readonly title = signal('Championnat — Nord / Ouest');
    readonly closed = jest.fn();
    readonly link = new InlinePlayerMiniLink(
        () => true,
        () => 'http://fournisseur/film-1',
        () => this.closed()
    );
    /** The big player's controls, as far as their remote goes (idea 2). */
    readonly controls = {
        state: signal({
            ...createEmptyControlsState(),
            canNextEpisode: true,
            subtitleTracks: [{ id: 1, label: 'Français', selected: true }],
            subtitlesEnabled: true,
        }),
        canSeek: signal(true),
        settings: {
            groups: signal({
                version: false,
                audio: false,
                subtitles: true,
                quality: false,
                speed: false,
                aspect: false,
            }),
            toggleSubtitles: jest.fn(),
        },
        channelZap: { canZap: signal(true), zapChannel: jest.fn(() => true) },
        seekBy: jest.fn(),
        requestNextEpisode: jest.fn(),
    };

    constructor() {
        lendRemote(this.controls, inject(ElementRef).nativeElement);
    }
}

/** The little window `window.open` hands back: its frames run by hand. */
function fakeChild() {
    const frames: FrameRequestCallback[] = [];
    const child = {
        document: document.implementation.createHTMLDocument(''),
        closed: false,
        innerWidth: 400,
        innerHeight: 316,
        devicePixelRatio: 1,
        requestAnimationFrame: (callback: FrameRequestCallback) =>
            frames.push(callback),
        close: jest.fn(() => {
            child.closed = true;
        }),
        addEventListener: jest.fn(),
        removeEventListener: jest.fn(),
        frame() {
            frames.shift()?.(0);
        },
        part(testId: string): HTMLElement | null {
            return child.document.querySelector(`[data-testid="${testId}"]`);
        },
    };
    return child;
}

describe('InlinePlayerMiniDesktopComponent out of the app (4b-1 b, mini.html frame 2)', () => {
    let fixture: ComponentFixture<MiniFloatHostComponent>;
    let service: MiniPlayerService;
    let child: ReturnType<typeof fakeChild>;
    let open: jest.SpyInstance;
    let focused: boolean;
    let visibility: DocumentVisibilityState;
    let electron: {
        focusAppWindow: jest.Mock;
        setMiniFloatOnTop: jest.Mock;
        onMiniFloatPointer: jest.Mock;
    } | null;
    const getContext = HTMLCanvasElement.prototype.getContext;

    const make = () => {
        if (electron) {
            (window as unknown as { electron?: unknown }).electron = electron;
        }
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [provideRouter([])],
        });
        service = TestBed.inject(MiniPlayerService);
        fixture = TestBed.createComponent(MiniFloatHostComponent);
        document.body.appendChild(fixture.nativeElement);
        fixture.detectChanges();
        Object.defineProperty(
            fixture.nativeElement.querySelector('video'),
            'readyState',
            { configurable: true, value: 2 }
        );
        expect(service.leavePage()).toBe(true);
        fixture.detectChanges();
        jest.advanceTimersByTime(APP_AWAY_SETTLE_MS);
    };

    const reduce = () => {
        visibility = 'hidden';
        focused = false;
        document.dispatchEvent(new Event('visibilitychange'));
    };

    const restore = () => {
        visibility = 'visible';
        focused = true;
        document.dispatchEvent(new Event('visibilitychange'));
        window.dispatchEvent(new Event('focus'));
    };

    beforeEach(() => {
        jest.useFakeTimers();
        localStorage.removeItem(MINI_DESKTOP_STORAGE_KEY);
        Object.defineProperty(window, 'matchMedia', {
            configurable: true,
            writable: true,
            value: (query: string) => ({
                matches: query === DESKTOP_POINTER_MEDIA,
                media: query,
            }),
        });
        focused = true;
        visibility = 'visible';
        jest.spyOn(document, 'hasFocus').mockImplementation(() => focused);
        jest.spyOn(document, 'visibilityState', 'get').mockImplementation(
            () => visibility
        );
        child = fakeChild();
        open = jest
            .spyOn(window, 'open')
            .mockImplementation(() => child as unknown as Window);
        HTMLCanvasElement.prototype.getContext = jest.fn(() => ({
            clearRect: jest.fn(),
            drawImage: jest.fn(),
        })) as unknown as typeof getContext;
        electron = {
            focusAppWindow: jest.fn(async () => undefined),
            setMiniFloatOnTop: jest.fn(async (onTop: boolean) => onTop),
            onMiniFloatPointer: jest.fn(() => () => undefined),
        };
    });

    afterEach(() => {
        fixture?.destroy();
        TestBed.resetTestingModule();
        document.querySelector('.mini-parking')?.remove();
        localStorage.removeItem(MINI_DESKTOP_STORAGE_KEY);
        delete (window as unknown as { matchMedia?: unknown }).matchMedia;
        delete (window as unknown as { electron?: unknown }).electron;
        HTMLCanvasElement.prototype.getContext = getContext;
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    it('goes out of the app when Aurora is reduced, and back in when it returns', () => {
        make();
        expect(open).not.toHaveBeenCalled();

        reduce();
        expect(open).toHaveBeenCalledTimes(1);
        // The page is hidden, not the film.
        expect(filmInSight()).toBe(true);
        expect(open).toHaveBeenCalledWith(
            'about:blank',
            MINI_FLOAT_FRAME_NAME,
            'popup,width=400,height=316'
        );
        expect(child.part('mini-float-title')?.textContent).toBe(
            'Championnat — Nord / Ouest'
        );
        expect(child.part('mini-float-line')?.textContent).toBe(
            'FR · Arène Sport 1'
        );
        expect(child.part('mini-float-time')?.textContent).toBe(
            '58:12 / 2:05:00'
        );
        expect(child.part('mini-float-pin')?.textContent).toBe(
            'PORTALS.MINI_FLOAT.ALWAYS_ON_TOP'
        );

        restore();
        expect(child.close).toHaveBeenCalledTimes(1);
        // The mini is still there, in the app.
        expect(service.state()).toBe('mini');
    });

    it('goes out once another window has held the focus a moment', () => {
        make();
        focused = false;
        window.dispatchEvent(new Event('blur'));
        jest.advanceTimersByTime(APP_AWAY_SETTLE_MS - 1);
        expect(open).not.toHaveBeenCalled();
        jest.advanceTimersByTime(1);
        expect(open).toHaveBeenCalledTimes(1);
    });

    it('follows the mini at each of its frames', () => {
        make();
        reduce();
        fixture.componentInstance.title.set('Un autre titre');
        fixture.detectChanges();
        child.frame();
        expect(child.part('mini-float-title')?.textContent).toBe(
            'Un autre titre'
        );
    });

    it('its buttons: ⏸ the mini, « Ouvrir Aurora », the pin, ✕ the player', () => {
        make();
        reduce();
        const toggle = jest.spyOn(service, 'togglePlay');
        child.part('mini-float-toggle')?.click();
        expect(toggle).toHaveBeenCalledTimes(1);

        child.part('mini-float-open-app')?.click();
        expect(electron?.focusAppWindow).toHaveBeenCalledTimes(1);

        child.part('mini-float-pin')?.click();
        expect(electron?.setMiniFloatOnTop).toHaveBeenCalledWith(false);

        child.part('mini-float-close')?.click();
        fixture.detectChanges();
        expect(fixture.componentInstance.closed).toHaveBeenCalledTimes(1);
        expect(service.state()).toBe('off');
        expect(child.close).toHaveBeenCalledTimes(1);
    });

    // Idea 2: whatever a button of the big player does, its own does.
    it('its buttons on the picture are the big player’s own commands', () => {
        make();
        reduce();
        const { controls } = fixture.componentInstance;
        child.part('mini-float-back')?.click();
        child.part('mini-float-forward')?.click();
        expect(controls.seekBy.mock.calls).toEqual([[-10], [10]]);
        const subtitles = child.part('mini-float-subtitles');
        expect(subtitles?.getAttribute('aria-pressed')).toBe('true');
        subtitles?.click();
        expect(controls.settings.toggleSubtitles).toHaveBeenCalledTimes(1);

        const next = child.part('mini-float-next');
        next?.click();
        expect(controls.requestNextEpisode).toHaveBeenCalledTimes(1);
        expect(controls.channelZap.zapChannel).not.toHaveBeenCalled();
        // A channel: the next one of its list, while there is one.
        controls.state.set(createEmptyControlsState());
        controls.canSeek.set(false);
        child.frame();
        expect(next?.getAttribute('aria-label')).toBe(
            'PORTALS.MINI_FLOAT.NEXT_CHANNEL'
        );
        next?.click();
        expect(controls.channelZap.zapChannel.mock.calls).toEqual([['next']]);
        expect(child.part('mini-float-back')?.hidden).toBe(true);
        expect(subtitles?.hidden).toBe(true);
        controls.channelZap.canZap.set(false);
        child.frame();
        expect(next?.hidden).toBe(true);

        // The mouse over it, as the main process tells.
        const tell = electron?.onMiniFloatPointer.mock.calls[0]?.[0];
        tell(true);
        expect(child.document.documentElement.classList).toContain('souris');
    });

    it('closes with the mini', () => {
        make();
        reduce();
        fixture.destroy();
        expect(child.close).toHaveBeenCalledTimes(1);
        expect(filmInSight()).toBe(false);
    });

    it('never out of Electron: no little window without its bridge', () => {
        electron = null;
        make();
        reduce();
        focused = false;
        window.dispatchEvent(new Event('blur'));
        jest.advanceTimersByTime(APP_AWAY_SETTLE_MS * 4);
        expect(open).not.toHaveBeenCalled();
    });
});
