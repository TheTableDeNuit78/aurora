import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { historySettled } from '../portal-inline-player/history.spec-helpers';
import { MINI_DESKTOP_STORAGE_KEY } from '../portal-inline-player/mini-player-desktop-box';
import {
    DESKTOP_POINTER_MEDIA,
    MINI_PARKING_CLASS,
    MiniPlayerService,
} from '../portal-inline-player/mini-player.service';
import type { PlayerTimelineSegment } from '../player-controls/player-controls.model';
import { PLAYER_LIVE_PROGRAMME } from '../player-controls/player-live-programme';
import { LivePlayerProgramme, liveMiniView } from './live-player-desktop';
import { LivePlayerPhoneChromeComponent } from './live-player-phone-chrome.component';
import { LivePlayerPhoneDirective } from './live-player-phone.directive';

// 4b-1 — Direct's channel on a PC (notes/maquettes-validees/mini.html,
// frame 1, l. 127-135; C559 1 A): in its page as before, the mini once the
// page is left — the programme on air as its title, the channel under it,
// the programme's bar and time, the « Direct » pill; an archive played back
// as a film, without the pill; no programme: the channel alone.

const ROOT = process.cwd();
const LIB = resolve(ROOT, 'libs/ui/playback/src/lib');
const { compile } = createRequire(
    resolve(ROOT, 'node_modules/@angular/build/package.json')
)('sass') as {
    compile(
        path: string,
        options: { loadPaths: string[]; quietDeps: boolean }
    ): { css: string };
};
const squash = (text: string) => text.replace(/\s+/g, ' ').trim();

/** Every rule of a real stylesheet of this library, compiled. */
function rulesOf(sheet: string): { selectors: string[]; body: string }[] {
    const css = compile(resolve(LIB, sheet), {
        loadPaths: [resolve(ROOT, 'node_modules')],
        quietDeps: true,
    }).css.replace(/\/\*[\s\S]*?\*\//g, '');
    return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(
        ([, selectors, body]) => ({
            selectors: selectors
                .split(',')
                .map(squash)
                .filter((s) => !s.startsWith('@media')),
            body: squash(body),
        })
    );
}

/** What the rules that name exactly `selector` declare. */
const bodyOf = (rules: ReturnType<typeof rulesOf>, selector: string) =>
    rules
        .filter((rule) => rule.selectors.includes(selector))
        .map((rule) => rule.body)
        .join(' ');
const DESKTOP_MINI =
    '.video-player.live-player-desktop--mini:not(.live-player-phone)';

/** 20:00 to 21:00 (local), the programme of the mock-up. */
const START = new Date(2026, 11, 16, 20, 0, 0).getTime();
const STOP = START + 3_600_000;
const MATCH: LivePlayerProgramme = {
    title: 'Championnat — Nord / Ouest',
    start: new Date(START).toISOString(),
    stop: new Date(STOP).toISOString(),
};

describe('liveMiniView (4b-1, the PC mini of a channel)', () => {
    const at = (minutes: number) => START + minutes * 60_000;

    it('names the programme on air, the channel under it, its bar and time by the clock', () => {
        expect(
            liveMiniView({
                channel: ' FR · Arène Sport 1 ',
                programme: MATCH,
                archive: false,
                nowMs: at(28),
                offsetMinutes: 0,
                reading: null,
            })
        ).toEqual({
            title: 'Championnat — Nord / Ouest',
            line: 'FR · Arène Sport 1',
            live: true,
            showProgress: true,
            progress: 28 / 60,
            time: { current: 28 * 60, duration: 3600 },
        });
    });

    it('shifts the guide’s times by its offset, as the guide’s own views', () => {
        // Shown 60 min later: at 21:28, the programme is at 28 min.
        const view = liveMiniView({
            channel: 'Arène',
            programme: MATCH,
            archive: false,
            nowMs: at(88),
            offsetMinutes: 60,
            reading: null,
        });
        expect(view.progress).toBeCloseTo(28 / 60, 6);
        expect(view.time).toEqual({ current: 28 * 60, duration: 3600 });
        // The panel's summaries hand epoch numbers or dates as well.
        const numbers = liveMiniView({
            channel: 'Arène',
            programme: {
                title: MATCH.title,
                start: START,
                stop: new Date(STOP),
            },
            archive: false,
            nowMs: at(30),
            offsetMinutes: 0,
            reading: null,
        });
        expect(numbers.progress).toBeCloseTo(0.5, 6);
    });

    it('shows no bar for a programme whose times do not read', () => {
        const view = liveMiniView({
            channel: 'Arène',
            programme: { title: MATCH.title, start: 'pas une date', stop: '' },
            archive: false,
            nowMs: at(30),
            offsetMinutes: 0,
            reading: null,
        });
        expect(view).toEqual({
            title: MATCH.title,
            line: 'Arène',
            live: true,
            showProgress: false,
            progress: 0,
            time: null,
        });
    });

    it('never reads a live stream’s own length (hls.js gives a growing window)', () => {
        const view = liveMiniView({
            channel: 'Arène',
            programme: MATCH,
            archive: false,
            nowMs: at(30),
            offsetMinutes: 0,
            reading: { current: 40, duration: 42 },
        });
        expect(view.progress).toBe(0.5);
        expect(view.time).toEqual({ current: 1800, duration: 3600 });
    });

    it('stays full at the programme’s end until the guide names the next, empty before its start', () => {
        const base = {
            channel: 'Arène',
            programme: MATCH,
            archive: false,
            offsetMinutes: 0,
            reading: null,
        };
        expect(liveMiniView({ ...base, nowMs: at(75) }).progress).toBe(1);
        expect(liveMiniView({ ...base, nowMs: at(-5) }).progress).toBe(0);
    });

    it('shows the channel alone, neither bar nor time, without a programme', () => {
        for (const programme of [
            null,
            { title: '  ' },
            { title: 'Sans heures' },
            { ...MATCH, stop: MATCH.start },
        ]) {
            const view = liveMiniView({
                channel: 'FR · Arène Sport 1',
                programme,
                archive: false,
                nowMs: at(10),
                offsetMinutes: 0,
                reading: null,
            });
            expect(view.showProgress).toBe(false);
            expect(view.time).toBeNull();
            expect(view.live).toBe(true);
            expect(view.title).toBe(
                programme?.title?.trim() || 'FR · Arène Sport 1'
            );
        }
    });

    it('never says the channel twice', () => {
        const view = liveMiniView({
            channel: 'Arène',
            programme: { ...MATCH, title: 'Arène' },
            archive: false,
            nowMs: at(10),
            offsetMinutes: 0,
            reading: null,
        });
        expect(view.title).toBe('Arène');
        expect(view.line).toBeNull();
    });

    it('reads an archive played back as a film: its own bar and time, no pill; none if the stream tells no length', () => {
        const base = {
            channel: 'Arène',
            programme: MATCH,
            archive: true,
            nowMs: at(600),
            offsetMinutes: 0,
        };
        expect(
            liveMiniView({ ...base, reading: { current: 30, duration: 120 } })
        ).toEqual({
            title: 'Championnat — Nord / Ouest',
            line: 'Arène',
            live: false,
            showProgress: true,
            progress: 0.25,
            time: { current: 30, duration: 120 },
        });
        for (const reading of [
            null,
            { current: 30, duration: Infinity },
            { current: 30, duration: Number.NaN },
            { current: 30, duration: 0 },
        ]) {
            const view = liveMiniView({ ...base, reading });
            expect(view.live).toBe(false);
            expect(view.showProgress).toBe(false);
            expect(view.time).toBeNull();
        }
    });

    // 3R-MINI-PC-REPLAY-SANS-TEMPS-F4: a provider's catch-up tells no length,
    // and its title says the programme already named above.
    it('spans an archive that tells no length up to its programme’s end, as the big player', () => {
        const base = {
            channel: ` TF1 - ${MATCH.title} `,
            programme: MATCH,
            archive: true,
            nowMs: at(600),
            offsetMinutes: 0,
            archiveEndSeconds: 3600,
        };
        for (const [reading, length] of [
            [{ current: 900, duration: Infinity }, 3600],
            // What is loaded so far is not the programme.
            [{ current: 900, duration: 930 }, 3600],
            [{ current: 900, duration: 4200 }, 4200],
            // Cut short, it ends as an end.
            [{ current: 900, duration: 900, ended: true }, 900],
            [{ current: 900, duration: Infinity, ended: true }, 900],
        ] as const) {
            expect(liveMiniView({ ...base, reading })).toEqual({
                title: MATCH.title,
                line: 'TF1',
                live: false,
                showProgress: true,
                progress: 900 / length,
                time: { current: 900, duration: length },
            });
        }
        expect(liveMiniView({ ...base, reading: null }).showProgress).toBe(
            false
        );
    });

    it('keeps a live channel whose own name ends like its programme', () => {
        expect(
            liveMiniView({
                channel: 'Canal - Foot',
                programme: { ...MATCH, title: 'Foot' },
                archive: false,
                nowMs: at(10),
                offsetMinutes: 0,
                reading: null,
            }).line
        ).toBe('Canal - Foot');
    });
});

describe('Direct’s PC mini: its sheet (4b-1)', () => {
    const rules = rulesOf('live-player-phone/live-player-desktop.scss');
    const body = (selector: string) => bodyOf(rules, selector);

    it('touches the PC’s mini alone, never a phone’s player, over the layout’s 0,2,0', () => {
        expect(rules.length).toBeGreaterThan(0);
        for (const rule of rules) {
            for (const selector of rule.selectors) {
                expect(selector.startsWith(DESKTOP_MINI)).toBe(true);
            }
        }
    });

    it('is the fiches’ box: 16 px round, its border and shadow, the picture over a row of 56 px', () => {
        const box = body(DESKTOP_MINI);
        for (const line of [
            'position: absolute;',
            'border: 1px solid #3a3a47;',
            'border-radius: 16px;',
            'background: #131318;',
            'box-shadow: 0 26px 70px rgba(0, 0, 0, 0.66);',
        ]) {
            expect(box).toContain(line);
        }
        const picture = body(`${DESKTOP_MINI} > app-web-player-view`);
        expect(picture).toContain('inset: 0 0 56px 0;');
        expect(picture).toContain('height: auto;');
        expect(picture).toContain('pointer-events: none;');
        expect(body(`${DESKTOP_MINI} app-player-controls`)).toBe(
            'display: none;'
        );
        expect(body(`${DESKTOP_MINI}.live-player-desktop--lifted`)).toContain(
            'transform: scale(1.03);'
        );
    });
});

describe('a channel or a film cut while it plays: its sheets (IDEE-46)', () => {
    it('keeps only the round in every mini, a film’s and a channel’s, on a phone and on a PC; big, its words stay (IDEE-46)', () => {
        const MINIS = {
            'portal-inline-player/portal-inline-player-mini-desktop.scss':
                ':host(.portal-inline-player--mini-desktop) .player-shell__viewport',
            'live-player-phone/live-player-desktop.scss': `${DESKTOP_MINI} > app-web-player-view`,
            'portal-inline-player/portal-inline-player-mini.scss':
                ':host(.portal-inline-player--mini) .player-shell__viewport',
            'live-player-phone/live-player-phone.scss':
                '.live-player-phone.player-shell--phone.live-player-phone--mini > app-web-player-view',
        };
        for (const [sheet, picture] of Object.entries(MINIS)) {
            const mini = bodyOf(rulesOf(sheet), picture);
            expect(mini).toContain('--player-reconnecting-words: none;');
            // Raised as in a low player, its round would leave the picture.
            expect(mini).toContain('--player-reconnecting-raise: 0px;');
        }
        const cut = rulesOf(
            'web-player-view/web-player-reconnecting.component.scss'
        );
        for (const part of ['text', 'stop']) {
            expect(bodyOf(cut, `.web-player-reconnecting__${part}`)).toContain(
                'display: var(--player-reconnecting-words, block);'
            );
        }
        const round = bodyOf(cut, '.web-player-reconnecting__round');
        expect(round).toContain('position: absolute;');
        expect(round).not.toContain('--player-reconnecting-words');
        // The big player on a phone keeps the words.
        for (const { body } of rulesOf(
            'portal-inline-player/portal-inline-player-phone.scss'
        )) {
            expect(body).not.toContain('--player-reconnecting-words');
        }
    });

    it('takes « Revenir au direct » away while a channel is cut, its place kept (IDEE-46)', () => {
        expect(
            bodyOf(
                rulesOf('web-player-view/web-player-view.component.scss'),
                '.web-player-view--reconnecting .player-controls__live-badge--behind'
            )
        ).toBe('visibility: hidden;');
    });
});

/** A mouse as the main pointer: a PC (`isDesktopPointer`). */
function setDesktop(): void {
    Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        writable: true,
        value: (query: string) =>
            ({
                matches: query === DESKTOP_POINTER_MEDIA,
                media: query,
                onchange: null,
                addListener: () => undefined,
                removeListener: () => undefined,
                addEventListener: () => undefined,
                removeEventListener: () => undefined,
                dispatchEvent: () => false,
            }) as MediaQueryList,
    });
}

/** Direct's `.video-player`, reduced to what the PC's mini touches. */
@Component({
    selector: 'app-live-player-desktop-host',
    imports: [LivePlayerPhoneDirective, LivePlayerPhoneChromeComponent],
    template: `
        @if (stream()) {
            <div
                class="video-player"
                [appLivePlayerPhone]="stream()"
                [livePlayerTitle]="title()"
                [livePlayerProgramme]="programme()"
                [livePlayerEpgOffset]="offset()"
                [livePlayerArchive]="archive()"
                [livePlayerSegments]="segments()"
                (livePlayerClosed)="closed()"
            >
                <div class="picture"><video></video></div>
                <app-live-player-phone-chrome />
            </div>
        }
    `,
})
class LiveDesktopHostComponent {
    readonly stream = signal('http://fournisseur/live/1.ts');
    readonly title = signal('FR · Arène Sport 1');
    readonly programme = signal<LivePlayerProgramme | null>(MATCH);
    readonly offset = signal(0);
    readonly archive = signal(false);
    readonly segments = signal<readonly PlayerTimelineSegment[] | null>(null);
    readonly closed = jest.fn();
}

describe('Direct’s channel on a PC: in its page, then the mini (4b-1)', () => {
    let fixture: ComponentFixture<LiveDesktopHostComponent>;
    let host: LiveDesktopHostComponent;
    let service: MiniPlayerService;

    function player(): HTMLElement {
        const element = document.querySelector<HTMLElement>('.video-player');
        if (!element) {
            throw new Error('no player');
        }
        return element;
    }

    function byTestId(id: string): HTMLElement | null {
        return document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
    }

    function directive(): LivePlayerPhoneDirective {
        return fixture.debugElement
            .query((node) => node.nativeElement === player())
            .injector.get(LivePlayerPhoneDirective);
    }

    /** jsdom's media never loads: a picture, by hand. */
    function picture(): HTMLVideoElement {
        const video = player().querySelector('video');
        if (!video) {
            throw new Error('no video');
        }
        Object.defineProperty(video, 'readyState', {
            configurable: true,
            value: 4,
        });
        return video;
    }

    function mount(): void {
        setDesktop();
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [provideRouter([])],
        });
        service = TestBed.inject(MiniPlayerService);
        fixture = TestBed.createComponent(LiveDesktopHostComponent);
        host = fixture.componentInstance;
        fixture.detectChanges();
    }

    /** The router leaves Direct (the route strategy asks the service). */
    function leave(): void {
        picture();
        expect(service.leavePage()).toBe(true);
        fixture.detectChanges();
    }

    beforeEach(() => {
        localStorage.removeItem(MINI_DESKTOP_STORAGE_KEY);
        jest.spyOn(Date, 'now').mockReturnValue(START + 28 * 60_000);
    });

    afterEach(async () => {
        jest.restoreAllMocks();
        await historySettled();
        const left = service?.client();
        if (left) {
            service.release(left);
        }
        fixture?.destroy();
        TestBed.resetTestingModule();
        localStorage.removeItem(MINI_DESKTOP_STORAGE_KEY);
        delete (window as unknown as { matchMedia?: unknown }).matchMedia;
    });

    it('becomes the mini even while its stream has stopped: a channel starts again, it is never over', () => {
        mount();
        Object.defineProperty(picture(), 'ended', {
            configurable: true,
            value: true,
        });
        expect(service.leavePage()).toBe(true);
        expect(service.state()).toBe('mini');
    });

    it('plays in its page as before: no class, nothing drawn, but lent to the mini-player', () => {
        mount();
        const element = player();
        expect(element.className).toBe('video-player');
        expect(element.getAttribute('style')).toBeNull();
        expect(
            element.querySelector('app-live-player-phone-chrome')?.children
                .length
        ).toBe(0);
        expect(service.state()).toBe('full');
        expect(service.client()).toBe(directive().miniLink);
        expect(service.page).toBe('/');
    });

    // 5-BARRE-PROGRAMME-F5: read by the player's own bar, which sits inside.
    it('tells the player inside it the programme on air: the guide’s offset applied, none for an archive or without a guide', () => {
        mount();
        const picture = fixture.debugElement.query(
            (node) => node.nativeElement.className === 'picture'
        );
        const { onAir } = picture.injector.get(PLAYER_LIVE_PROGRAMME);
        expect(onAir()).toEqual({
            title: MATCH.title,
            startMs: START,
            stopMs: STOP,
        });
        host.offset.set(60);
        fixture.detectChanges();
        expect(onAir()).toEqual({
            title: MATCH.title,
            startMs: START + 3_600_000,
            stopMs: STOP + 3_600_000,
        });
        host.archive.set(true);
        fixture.detectChanges();
        expect(onAir()).toBeNull();
        host.archive.set(false);
        host.programme.set(null);
        fixture.detectChanges();
        expect(onAir()).toBeNull();
    });

    it('becomes the mini as Direct is left: the programme, the channel, its bar and time, the « Direct » pill', () => {
        mount();
        leave();
        const element = player();
        expect(element.parentElement?.classList).toContain(MINI_PARKING_CLASS);
        expect(element.classList).toContain('live-player-desktop--mini');
        expect(element.classList).not.toContain('live-player-phone--mini');
        expect(element.classList).not.toContain('live-player-phone');
        expect(element.getAttribute('data-testid')).toBe('mini-player');
        // A mini for its host: Xtream's own Back (S2-3a, `playerMini`)
        // stands aside, the history's acts; the phone's sheet does not.
        expect(directive().mini()).toBe(true);
        expect(directive().desktopMini()).toBe(true);
        expect(directive().phoneMini()).toBe(false);
        expect(byTestId('mini-desktop')).not.toBeNull();
        expect(byTestId('mini-live')).not.toBeNull();
        expect(byTestId('mini-title')?.textContent?.trim()).toBe(
            'Championnat — Nord / Ouest'
        );
        expect(byTestId('mini-line')?.textContent?.trim()).toBe(
            'FR · Arène Sport 1'
        );
        expect(byTestId('mini-time')?.textContent?.trim()).toBe(
            '28:00 / 1:00:00'
        );
        expect(
            element.querySelector<HTMLElement>('.mini-desk__progress-fill')
                ?.style.transform
        ).toBe(`scaleX(${28 / 60})`);
        // Its box: bottom right, 392 px (the fiches' service).
        expect(element.style.width).toBe('392px');
    });

    it('moves its bar with the clock while it shows', async () => {
        // The interval only; `Date.now` stays the spy of `beforeEach`.
        jest.useFakeTimers({
            doNotFake: ['Date', 'queueMicrotask', 'nextTick'],
        });
        try {
            mount();
            leave();
            jest.spyOn(Date, 'now').mockReturnValue(START + 30 * 60_000);
            jest.advanceTimersByTime(1000);
            fixture.detectChanges();
            expect(byTestId('mini-time')?.textContent?.trim()).toBe(
                '30:00 / 1:00:00'
            );
        } finally {
            jest.useRealTimers();
        }
    });

    it('shows the channel alone without a programme', () => {
        mount();
        host.programme.set(null);
        fixture.detectChanges();
        leave();
        expect(byTestId('mini-title')?.textContent?.trim()).toBe(
            'FR · Arène Sport 1'
        );
        expect(byTestId('mini-line')).toBeNull();
        expect(document.querySelector('.mini-desk__progress')).toBeNull();
        expect(byTestId('mini-time')?.textContent?.trim()).toBe('');
        expect(byTestId('mini-live')).not.toBeNull();
    });

    it('reads an archive played back as a film, without the pill', () => {
        mount();
        host.archive.set(true);
        fixture.detectChanges();
        leave();
        const video = player().querySelector('video') as HTMLVideoElement;
        Object.defineProperty(video, 'currentTime', {
            configurable: true,
            value: 30,
        });
        Object.defineProperty(video, 'duration', {
            configurable: true,
            value: 120,
        });
        video.dispatchEvent(new Event('timeupdate'));
        fixture.detectChanges();
        expect(byTestId('mini-live')).toBeNull();
        expect(byTestId('mini-time')?.textContent?.trim()).toBe('0:30 / 2:00');
    });

    it('times a catch-up that tells no length by its programme', () => {
        mount();
        host.archive.set(true);
        host.segments.set([{ startSeconds: 0, endSeconds: 3600, title: 'X' }]);
        fixture.detectChanges();
        leave();
        const video = player().querySelector('video') as HTMLVideoElement;
        Object.defineProperty(video, 'currentTime', {
            configurable: true,
            value: 90,
        });
        Object.defineProperty(video, 'duration', {
            configurable: true,
            value: Infinity,
        });
        video.dispatchEvent(new Event('timeupdate'));
        fixture.detectChanges();
        expect(byTestId('mini-time')?.textContent?.trim()).toBe(
            '1:30 / 1:00:00'
        );
        // Cut short: it ends where it stopped.
        Object.defineProperty(video, 'ended', {
            configurable: true,
            value: true,
        });
        video.dispatchEvent(new Event('ended'));
        fixture.detectChanges();
        expect(byTestId('mini-time')?.textContent?.trim()).toBe('1:30 / 1:30');
    });

    it('stops the channel from its ✕, as Direct’s own back does', () => {
        mount();
        leave();
        byTestId('mini-close')?.click();
        fixture.detectChanges();
        expect(host.closed).toHaveBeenCalledTimes(1);
        expect(service.client()).toBeNull();
    });

    it('lets go of the mini-player when the channel stops in its page', () => {
        mount();
        host.stream.set('');
        fixture.detectChanges();
        expect(service.client()).toBeNull();
        expect(service.state()).toBe('off');
    });
});
