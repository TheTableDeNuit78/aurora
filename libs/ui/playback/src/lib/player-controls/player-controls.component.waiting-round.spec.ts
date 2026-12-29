import { WritableSignal, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import type { ComingFilmRest } from '@iptvnator/shared/interfaces';
import { TranslateModule } from '@ngx-translate/core';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import {
    PLAYER_START_ROUND,
    type PlayerStartRoundHost,
} from './controls-waiting-round';
import { PLAYER_COMING_FILM } from './player-coming-film.component';
import {
    DEFAULT_PLAYER_CAPABILITIES,
    createEmptyControlsState,
} from './player-controls-defaults';
import { PlayerControlsComponent } from './player-controls.component';
import {
    PLAYER_DOWNLOAD,
    type PlayerDownload,
    type PlayerDownloadState,
} from './player-download';
import type {
    PlayerControlsCommands,
    PlayerControlsState,
    PlayerController,
    PlayerStatus,
} from './player-controls.model';

// 3R-ROND-LECTEUR-COMMUN-F4 (C515 C — Hugo, 11 Dec 2026 at 18:26: « 515C »):
// one round in the middle of the shared player while the video waits — as it
// starts and at each cut — shown after 300 ms, never over the host's own.
function createFakeController(seek = false) {
    const state: WritableSignal<PlayerControlsState> = signal({
        ...createEmptyControlsState(),
        status: 'loading',
    });
    const commands = {
        togglePlay: jest.fn(),
        seekTo: jest.fn(),
        seekBy: jest.fn(),
        setVolume: jest.fn(),
        setAudioTrack: jest.fn(),
        setSubtitleTrack: jest.fn(),
        addExternalSubtitleFile: jest.fn(),
        setSubtitleDelay: jest.fn(),
        setSubtitleStyle: jest.fn(),
        setQualityLevel: jest.fn(),
        setPlaybackSpeed: jest.fn(),
        setAspectRatio: jest.fn(),
        togglePictureInPicture: jest.fn(),
    } as jest.Mocked<PlayerControlsCommands>;
    const controller: PlayerController = {
        capabilities: signal({ ...DEFAULT_PLAYER_CAPABILITIES, seek }),
        state,
        commands,
    };
    return { controller, state };
}

describe('PlayerControlsComponent — the waiting round (3R-ROND-LECTEUR-COMMUN-F4)', () => {
    let fixture: ComponentFixture<PlayerControlsComponent>;
    let fake: ReturnType<typeof createFakeController>;
    let surface: HTMLElement;
    const showsStartRound = signal(false);
    const host: PlayerStartRoundHost = { showsStartRound };

    const round = (): HTMLElement | null =>
        fixture.nativeElement.querySelector(
            '[data-test-id="player-waiting-round"]'
        );

    function setStatus(status: PlayerStatus): void {
        fake.state.set({ ...fake.state(), status });
        fixture.detectChanges();
    }

    function setFullscreen(element: Element | null): void {
        Object.defineProperty(document, 'fullscreenElement', {
            configurable: true,
            value: element,
        });
        document.dispatchEvent(new Event('fullscreenchange'));
        fixture.detectChanges();
    }

    async function render(
        options: {
            download?: PlayerDownload;
            host?: boolean;
            rest?: WritableSignal<ComingFilmRest | null>;
            showControls?: boolean;
        } = {}
    ): Promise<void> {
        await TestBed.configureTestingModule({
            imports: [PlayerControlsComponent, TranslateModule.forRoot()],
            providers: [
                options.download
                    ? [{ provide: PLAYER_DOWNLOAD, useValue: options.download }]
                    : [],
                options.host
                    ? [{ provide: PLAYER_START_ROUND, useValue: host }]
                    : [],
                options.rest
                    ? [
                          {
                              provide: PLAYER_COMING_FILM,
                              useValue: { rest: options.rest },
                          },
                      ]
                    : [],
            ],
        }).compileComponents();
        surface = document.createElement('div');
        document.body.appendChild(surface);
        fake = createFakeController(!!options.rest);
        fixture = TestBed.createComponent(PlayerControlsComponent);
        fixture.componentRef.setInput('controller', fake.controller);
        fixture.componentRef.setInput('playerSurface', surface);
        if (options.showControls === false) {
            fixture.componentRef.setInput('showControls', false);
        }
        fixture.detectChanges();
    }

    beforeEach(() => {
        localStorage.removeItem('volume');
        showsStartRound.set(false);
    });

    afterEach(() => {
        setFullscreen(null);
        fixture?.destroy();
        surface?.remove();
    });

    it('turns while the video waits, as it starts and at each cut', async () => {
        await render();
        const first = round();
        expect(first).not.toBeNull();
        // The way the old app's round looked (`PlayerHost.tsx:2962-2964`),
        // Direct's size (`.live-player-starting`): no click, no reader.
        expect(first?.getAttribute('aria-hidden')).toBe('true');
        expect(first?.classList.contains('player-controls__waiting')).toBe(
            true
        );
        expect(first?.style.width).toBe('48px');

        setStatus('playing');
        expect(round()).toBeNull();
        // A cut: the video waits again.
        setStatus('loading');
        expect(round()).not.toBeNull();
    });

    it.each<PlayerStatus>(['playing', 'paused', 'ended', 'error', 'idle'])(
        'shows nothing while the video is %s',
        async (status) => {
            await render();
            setStatus(status);
            expect(round()).toBeNull();
        }
    );

    it('stays out of the controls that hide themselves', async () => {
        await render({ showControls: false });
        expect(round()).not.toBeNull();
    });

    it('keeps quiet while the host shows its own round, and turns once it is gone', async () => {
        showsStartRound.set(true);
        await render({ host: true });
        expect(round()).toBeNull();

        // Direct's first picture came, then a cut: the shared round turns.
        showsStartRound.set(false);
        fixture.detectChanges();
        expect(round()).not.toBeNull();
    });

    it('turns in fullscreen, where the host’s round beside the player is out of sight', async () => {
        showsStartRound.set(true);
        await render({ host: true });
        expect(round()).toBeNull();

        setFullscreen(surface);
        expect(round()).not.toBeNull();

        setFullscreen(null);
        expect(round()).toBeNull();
    });

    // Idea 131: a film played while the rest of it downloads.
    it('says what a film still downloading waits for, and shows on the bar how far it is there', async () => {
        const rest = signal<ComingFilmRest | null>({
            arrived: 0.5,
            stopped: false,
        });
        await render({ rest });
        fake.state.set({
            ...fake.state(),
            canSeek: true,
            durationSeconds: 100,
            positionSeconds: 49,
        });
        const shown = () => {
            fixture.detectChanges();
            const find = (id: string) =>
                (
                    fixture.nativeElement as HTMLElement
                ).querySelector<HTMLElement>(`[data-test-id="${id}"]`);
            return {
                arrived: find('player-controls-arrived')?.style.width,
                said: find('player-rest-coming')?.textContent?.trim(),
            };
        };

        expect(shown()).toEqual({
            arrived: '50%',
            said: 'EMBEDDED_MPV.PLAYER.REST_COMING',
        });
        rest.set({ arrived: 0.5, stopped: true });
        expect(shown().said).toBe('EMBEDDED_MPV.PLAYER.REST_STOPPED');

        // The share counts bytes, the film seconds: said wherever it waits.
        rest.set({ arrived: 0.8, stopped: false });
        expect(shown()).toEqual({
            arrived: '80%',
            said: 'EMBEDDED_MPV.PLAYER.REST_COMING',
        });
        // Not while it opens, its start being there.
        fake.state.set({ ...fake.state(), positionSeconds: 0 });
        expect(shown()).toEqual({ arrived: '80%', said: undefined });
        rest.set({ arrived: 0.01, stopped: false });
        expect(shown().said).toBe('EMBEDDED_MPV.PLAYER.REST_COMING');
        fake.state.set({ ...fake.state(), positionSeconds: 49 });
        // The whole film is there: a film like any other.
        rest.set(null);
        expect(shown()).toEqual({ arrived: undefined, said: undefined });
        // And nothing over the picture while it plays.
        rest.set({ arrived: 0.5, stopped: false });
        setStatus('playing');
        expect(shown()).toEqual({ arrived: '50%', said: undefined });
    });

    // Idea 146: « Télécharger » in the bar, without leaving the film.
    it('asks for what plays, or goes on with it, then says where it is: a press never cancels', async () => {
        const state = signal<PlayerDownloadState | null>(null);
        const percent = signal<number | null>(null);
        const press = jest.fn();
        await render({ download: { state, percent, press } });
        /** The bar once `next`, and what a click on its button asked. */
        const at = (next: PlayerDownloadState | null, share?: number) => {
            state.set(next);
            percent.set(share ?? null);
            fixture.detectChanges();
            const button = (
                fixture.nativeElement as HTMLElement
            ).querySelector<HTMLButtonElement>(
                '[data-test-id="player-controls-download"]'
            );
            if (!button) return null;
            press.mockClear();
            button.click();
            const ring = button.querySelector<SVGElement>(
                '.player-download__ring'
            );
            const left = button.querySelector<SVGElement>(
                '.player-download__value'
            )?.style.strokeDashoffset;
            return {
                asked: press.mock.calls.length,
                greyed: button.getAttribute('aria-disabled'),
                icon: button
                    .querySelector('mat-icon')
                    ?.getAttribute('data-mat-icon-name'),
                left: left && Math.round(parseFloat(left)),
                said: button.getAttribute('aria-label'),
                turns: ring?.classList.contains(
                    'player-download__ring--unknown'
                ),
            };
        };
        const PLAYER = 'EMBEDDED_MPV.PLAYER.';
        const still = { left: undefined, turns: undefined };

        // The live, a replay, the phone: nothing to keep.
        expect(at(null)).toBeNull();
        expect(at('none')).toEqual({
            ...still,
            asked: 1,
            greyed: null,
            icon: 'download',
            said: `${PLAYER}DOWNLOAD`,
        });
        expect(at('paused')).toEqual({
            ...still,
            asked: 1,
            greyed: null,
            icon: 'download',
            said: `${PLAYER}DOWNLOAD_RESUME`,
        });
        expect(at('waiting', 40)).toEqual({
            ...still,
            asked: 0,
            greyed: 'true',
            icon: 'schedule',
            said: `${PLAYER}DOWNLOAD_WAITS`,
        });
        // The ring is 97 round: 60 % of it left to draw, or a quarter that
        // turns while the size is not known.
        expect(at('coming', 40)).toEqual({
            asked: 0,
            greyed: 'true',
            icon: 'download',
            left: 58,
            said: `${PLAYER}DOWNLOAD_COMING_PERCENT`,
            turns: false,
        });
        expect(at('coming')).toEqual({
            asked: 0,
            greyed: 'true',
            icon: 'download',
            left: 73,
            said: `${PLAYER}DOWNLOAD_COMING`,
            turns: true,
        });
        expect(at('done')).toEqual({
            ...still,
            asked: 0,
            greyed: 'true',
            icon: 'download_done',
            said: `${PLAYER}DOWNLOAD_DONE`,
        });
    });
});

// The stylesheet: jsdom computes no style, so it is read compiled — the way
// `player-controls-phone-chips.spec.ts` reads the phone sheet.
describe('the waiting round’s style (3R-ROND-LECTEUR-COMMUN-F4)', () => {
    const ROOT = process.cwd();
    const DIR = resolve(ROOT, 'libs/ui/playback/src/lib/player-controls');
    const { compile } = createRequire(
        resolve(ROOT, 'node_modules/@angular/build/package.json')
    )('sass') as {
        compile(
            path: string,
            options: { loadPaths: string[]; quietDeps: boolean }
        ): { css: string };
    };
    const css = compile(resolve(DIR, 'player-controls.component.scss'), {
        loadPaths: [resolve(ROOT, 'node_modules')],
        quietDeps: true,
    }).css.replace(/\/\*[\s\S]*?\*\//g, '');

    function block(selector: string): string {
        const start = css.indexOf(`${selector} {`);
        expect(start).toBeGreaterThanOrEqual(0);
        return css.slice(css.indexOf('{', start) + 1, css.indexOf('}', start));
    }

    it('draws Direct’s round: in the middle, dark, no click, faded in after 300 ms (never a flash)', () => {
        // The whole block, in the source's order: no contrary declaration
        // (a later `opacity: 1;`, `pointer-events: auto;`) slips in. The same
        // look as `.live-player-starting` (live-stream-layout.player-starting
        // .spec.ts reads it the same way).
        expect(
            block('.player-controls__waiting').replace(/\s+/g, ' ').trim()
        ).toBe(
            [
                'position: absolute;',
                'inset: 0;',
                'z-index: 1;',
                'margin: auto;',
                'border-radius: 50%;',
                'background: rgba(0, 0, 0, 0.55);',
                'box-shadow: 0 0 0 4px rgba(0, 0, 0, 0.55);',
                'opacity: 0;',
                'pointer-events: none;',
                'animation: player-controls-waiting-in 150ms ease-out 300ms forwards;',
            ].join(' ')
        );
        // One rule only draws the round: a second one (a media query, a
        // later override) would escape the block read above.
        expect(css.split('.player-controls__waiting').length - 1).toBe(1);
        expect(css.replace(/\s+/g, ' ')).toContain(
            '@keyframes player-controls-waiting-in { to { opacity: 1; } }'
        );
    });

    it('stays under the dock, the title and the feedback', () => {
        const zOf = (selector: string): number => {
            const found = /z-index:\s*(\d+)/.exec(block(selector));
            expect(found).not.toBeNull();
            return Number(found?.[1]);
        };
        expect(zOf('.player-controls__waiting')).toBeLessThan(
            zOf('.player-controls__feedback')
        );
    });

    it('reads the template the shared controls ship', () => {
        const template = readFileSync(
            resolve(DIR, 'player-controls.component.html'),
            'utf8'
        );
        // Outside `@if (showControls())`: the round stays when the controls
        // hide themselves.
        const roundAt = template.indexOf('player-waiting-round');
        const controlsAt = template.indexOf('@if (showControls())');
        expect(roundAt).toBeGreaterThan(0);
        expect(roundAt).toBeLessThan(controlsAt);
    });
});
