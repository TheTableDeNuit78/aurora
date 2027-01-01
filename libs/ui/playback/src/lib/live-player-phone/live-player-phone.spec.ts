import { Component, type Provider, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import {
    EpgProgrammeDialogService,
    type EpgItemDialogAction,
} from '@iptvnator/ui/epg';
import { TranslateModule } from '@ngx-translate/core';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { of, Subject } from 'rxjs';
import {
    PLAYER_START_OVER,
    type PlayerStartOverHost,
} from '../player-controls/player-start-over';
import { historySettled } from '../portal-inline-player/history.spec-helpers';
import { INLINE_PLAYER_PHONE_MEDIA } from '../portal-inline-player/inline-player-phone';
import { MINI_PLAYER_STORAGE_KEY } from '../portal-inline-player/mini-player-box';
import { MiniPlayerService } from '../portal-inline-player/mini-player.service';
import type { LivePlayerProgramme } from './live-player-desktop';
import { LivePlayerPhoneChromeComponent } from './live-player-phone-chrome.component';
import {
    LivePlayerPhoneDirective,
    playerPhoneMedia,
} from './live-player-phone.directive';

// 3R-TEL-LECTEUR-DIRECT-F5 and 3R-TEL-MINI-DIRECT-F5 — Direct's player on a
// phone: the whole black screen with ‹ and the channel's name
// (`lecteur.html`, « Direct », l. 699-738), then the mini with its « Direct »
// pill and neither −10 s nor +10 s (`mini-lecteur.html:151`). The PC, and the
// player the guide docks, keep their layout.

const ROOT = process.cwd();
const SHEET = resolve(
    ROOT,
    'libs/ui/playback/src/lib/live-player-phone/live-player-phone.scss'
);
const LAYOUT_SHEET = resolve(
    ROOT,
    'libs/portal/xtream/feature/src/lib/live-stream-layout/live-stream-layout.component.scss'
);
const { compile } = createRequire(
    resolve(ROOT, 'node_modules/@angular/build/package.json')
)('sass') as {
    compile(
        path: string,
        options: { loadPaths: string[]; quietDeps: boolean }
    ): { css: string };
};

const UPRIGHT = '(hover: none) and (pointer: coarse) and (max-width: 699px)';
const TURNED = '(hover: none) and (pointer: coarse) and (max-height: 499px)';
const squash = (text: string) => text.replace(/\s+/g, ' ').trim();

/** The sheet, split by its blocks: both phone queries, upright, turned, the rest. */
function readSheet(
    path: string
): Record<'both' | 'upright' | 'turned' | 'outside', string> {
    const css = compile(path, {
        loadPaths: [resolve(ROOT, 'node_modules')],
        quietDeps: true,
    }).css.replace(/\/\*[\s\S]*?\*\//g, '');
    const parts = { both: '', upright: '', turned: '', outside: '' };
    let from = 0;
    for (const match of css.matchAll(/@media([^{]+)\{/g)) {
        const start = match.index ?? 0;
        if (start < from) continue;
        const queries = match[1].split(',').map(squash);
        let depth = 1;
        let end = start + match[0].length;
        for (; end < css.length && depth > 0; end++) {
            if (css[end] === '{') depth++;
            if (css[end] === '}') depth--;
        }
        const inside = css.slice(start + match[0].length, end - 1) + '\n';
        parts.outside += css.slice(from, start);
        if (
            queries.length === 2 &&
            queries.includes(UPRIGHT) &&
            queries.includes(TURNED)
        ) {
            parts.both += inside;
        } else if (queries.length === 1 && queries[0] === UPRIGHT) {
            parts.upright += inside;
        } else if (queries.length === 1 && queries[0] === TURNED) {
            parts.turned += inside;
        } else {
            parts.outside += css.slice(start, end);
        }
        from = end;
    }
    parts.outside += css.slice(from);
    return parts;
}

/** Every declaration of the rules of `css` that name exactly `selector`. */
function declarations(css: string, selector: string): string {
    return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
        .filter(([, selectors]) =>
            selectors
                .split(',')
                .map((s) => squash(s))
                .includes(selector)
        )
        .map(([, , body]) => squash(body))
        .join(' ');
}

const BIG =
    '.live-player-phone.player-shell--phone:not(.live-player-phone--mini)';
const MINI = '.live-player-phone.player-shell--phone.live-player-phone--mini';

describe('Direct’s player on a phone: its sheet', () => {
    const sheet = readSheet(SHEET);

    it('draws nothing outside the phone’s two queries but the chrome’s own box, gone', () => {
        const selectors = [...sheet.outside.matchAll(/([^{}]+)\{/g)]
            .map(([, s]) => squash(s))
            .filter((s) => s !== '');
        expect(selectors).toEqual(['.live-player-phone__chrome']);
        expect(declarations(sheet.outside, '.live-player-phone__chrome')).toBe(
            'display: contents;'
        );
        expect(sheet.both).not.toBe('');
    });

    it('covers the whole screen, black, above the shell’s bars, fading in', () => {
        const big = declarations(sheet.both, BIG);
        for (const line of [
            'position: fixed',
            'inset: 0',
            'z-index: 100',
            'background: #000',
            'border-bottom: env(safe-area-inset-bottom, 0px) solid #000',
            'animation: live-player-phone-in 220ms cubic-bezier(0.2, 0.7, 0.3, 1) -16ms both',
        ]) {
            expect(big).toContain(line);
        }
    });

    it('makes the mini a rounded box that takes every touch, the picture under it inert', () => {
        const mini = declarations(sheet.both, MINI);
        expect(mini).not.toContain('border-bottom');
        for (const line of [
            'position: fixed',
            'border-radius: 12px',
            'pointer-events: auto',
            'touch-action: none',
        ]) {
            expect(mini).toContain(line);
        }
        expect(
            declarations(sheet.both, `${MINI} > app-web-player-view`)
        ).toContain('pointer-events: none');
        expect(
            declarations(sheet.both, `${MINI} app-player-controls`)
        ).toContain('display: none');
    });

    it('hides the error card in the mini, which says it in one line; big, the card stays (3R-TEL-MINI-ERREUR-DEBORDE-F5)', () => {
        expect(
            declarations(sheet.both, `${MINI} app-playback-diagnostic-panel`)
        ).toContain('display: none');
        expect(sheet.both).not.toMatch(
            /:not\(\.live-player-phone--mini\)[^{}]*app-playback-diagnostic-panel/
        );
        expect(sheet.outside).not.toContain('app-playback-diagnostic-panel');
    });

    it('puts ‹ and the corner, then the name, then the extra line upright; ‹ · the name · the corner turned', () => {
        const upright = declarations(sheet.upright, '.live-player-phone__top');
        expect(upright).toContain(
            'grid-template-areas: "back corner" "title title" "extra extra"'
        );
        expect(upright).toContain('grid-template-columns: auto minmax(0, 1fr)');
        const turned = declarations(sheet.turned, '.live-player-phone__top');
        expect(turned).toContain(
            'grid-template-areas: "back title corner" "extra extra extra"'
        );
        expect(turned).toContain(
            'grid-template-columns: auto minmax(0, 1fr) auto'
        );
        // Out of the camera's hole, as the fiches' (the phone app).
        expect(turned).toContain(
            'padding: max(16px, env(safe-area-inset-top, 0px)) max(20px, env(safe-area-inset-right, 0px)) 0 max(20px, env(safe-area-inset-left, 0px));'
        );
        expect(upright).not.toContain('safe-area');
        // Upright, the whole screen's own black border keeps the time's room
        // (the mobile app, 6.7), never the mini.
        expect(declarations(sheet.upright, BIG)).toBe(
            'border-top: env(safe-area-inset-top, 0px) solid #000;'
        );
        expect(sheet.upright.match(/safe-area/g)).toHaveLength(1);
        // The corner's own margin clears the controls' own, as the fiches'.
        expect(turned).not.toContain('padding-right');
        expect(
            declarations(
                sheet.both,
                '.live-player-phone .player-shell__phone-corner'
            )
        ).toContain(
            'margin-right: calc(var(--controls-corner-buttons, 0) * 48px)'
        );
        // The lines' room is a margin: an empty extra line adds none.
        expect(declarations(sheet.both, '.live-player-phone__top')).not.toMatch(
            /(^|[; ])(row-)?gap:/
        );
        expect(
            declarations(sheet.both, '.live-player-phone__extra:empty')
        ).toContain('display: none');
    });

    it('draws ‹ as a 44 px round; the row around it takes no tap', () => {
        const back = declarations(sheet.both, '.live-player-phone__back');
        expect(back).toContain('width: 44px');
        expect(back).toContain('height: 44px');
        expect(back).toContain('border-radius: 50%');
        expect(back).toContain('pointer-events: auto');
        // No blur: over a film, it would be made again at each image.
        expect(back).toContain('background: rgba(20, 20, 28, 0.84)');
        expect(back).not.toContain('backdrop-filter');
        expect(declarations(sheet.both, '.live-player-phone__top')).toContain(
            'pointer-events: none'
        );
    });

    it('puts what is on and what comes next on two lines upright, on the name’s own turned, each cut (3.35)', () => {
        const guide = '.live-player-phone__guide';
        expect(declarations(sheet.upright, guide)).toBe(
            'flex-direction: column; align-items: flex-start;'
        );
        const turned = declarations(sheet.turned, guide);
        expect(turned).toContain('flex-direction: row');
        expect(turned).toContain('margin-top: 0');
        // The name stays level with ‹: nothing under it.
        const line = declarations(sheet.turned, '.live-player-phone__name');
        expect(line).toContain('display: flex');
        expect(line).toContain('margin-top: 0');
        expect(line).not.toContain('flex-direction');
        for (const programme of [
            '.live-player-phone__now',
            '.live-player-phone__next',
        ]) {
            const drawn = declarations(sheet.both, programme);
            expect(drawn).toContain('min-width: 0');
            expect(drawn).toContain('text-overflow: ellipsis');
            expect(drawn).toContain('white-space: nowrap');
        }
        const name = declarations(sheet.both, '.live-player-phone__name');
        expect(name).toContain('grid-area: title');
        expect(name).toContain('min-width: 0');
        expect(name).toContain('pointer-events: none');
        // 4.58: each is touched, but while hidden with the controls; upright,
        // the first one's box goes up and the second one's down.
        const touched = '.live-player-phone__programme';
        expect(declarations(sheet.both, touched)).toContain(
            'pointer-events: auto'
        );
        expect(
            declarations(
                sheet.both,
                `.live-player-phone__top--hidden ${touched}`
            )
        ).toBe('pointer-events: none;');
        expect(declarations(sheet.both, `${touched}::after`)).toContain(
            'height: max(100%, 48px)'
        );
        expect(
            declarations(sheet.upright, `${touched}:not(:last-child)::after`)
        ).toContain('top: auto; bottom: 0;');
        expect(
            declarations(sheet.upright, `${touched}:not(:first-child)::after`)
        ).toContain('top: -1px;');
    });

    it('locks as the fiches do, only under Direct’s player: the layer over all, the controls hidden, the round fading in', () => {
        const layer = declarations(
            sheet.both,
            '.live-player-phone .player-shell__lock-layer'
        );
        for (const line of [
            'position: absolute',
            'inset: 0',
            'z-index: 3',
            'touch-action: none',
        ]) {
            expect(layer).toContain(line);
        }
        expect(
            declarations(
                sheet.both,
                '.live-player-phone .player-shell__lock-hint'
            )
        ).toContain(
            'animation: live-player-phone-lock-in 150ms ease-out -16ms both'
        );
        expect(sheet.both).toContain('@keyframes live-player-phone-lock-in');
        expect(
            declarations(
                sheet.both,
                `${BIG}.player-shell--locked app-player-controls`
            )
        ).toBe('visibility: hidden; pointer-events: none;');
        // The corner takes taps but while hidden with the controls.
        expect(
            declarations(
                sheet.both,
                '.live-player-phone__top .player-shell__phone-corner'
            )
        ).toBe('pointer-events: auto;');
        expect(
            declarations(
                sheet.both,
                '.live-player-phone__top--hidden .player-shell__phone-corner'
            )
        ).toBe('pointer-events: none;');
        // In fullscreen: over all the player draws there, the layer alone
        // taking touches while locked.
        expect(
            declarations(
                sheet.both,
                '.live-player-phone .player-shell__fullscreen-lock'
            )
        ).toContain('z-index: 9');
        expect(
            declarations(
                sheet.both,
                '.live-player-phone .player-shell__fullscreen-lock--locked'
            )
        ).toBe('pointer-events: auto;');
        // Its row goes to the left edge, for the names: out of the camera's
        // hole turned, their touches gone with the controls. The controls'
        // own title, the same name, gives way while the row is there.
        const row = '.live-player-phone .player-shell__fullscreen-top';
        expect(declarations(sheet.both, row)).toContain('left: 0; gap: 12px;');
        expect(declarations(sheet.turned, row)).toContain(
            'padding-left: max(20px, env(safe-area-inset-left, 0px))'
        );
        expect(
            declarations(
                sheet.both,
                `${row}--hidden .live-player-phone__programme`
            )
        ).toBe('pointer-events: none;');
        expect(
            declarations(
                sheet.both,
                '.live-player-phone:has(.player-shell__fullscreen-top) .player-controls__title'
            )
        ).toBe('display: none;');
        // No lock rule loose in the page: every one under Direct's player.
        for (const part of [sheet.both, sheet.upright, sheet.turned]) {
            for (const [, selectors] of part.matchAll(/([^{}]+)\{/g)) {
                for (const selector of selectors.split(',').map(squash)) {
                    if (selector.includes('player-shell__')) {
                        expect(selector).toMatch(
                            /^(\.live-player-phone[ .:_]|\.live-player-phone$)/
                        );
                    }
                }
            }
        }
    });

    it('leaves the starting round’s `relative` to the PC: the phone’s player is fixed', () => {
        const layout = compile(LAYOUT_SHEET, {
            loadPaths: [resolve(ROOT, 'node_modules')],
            quietDeps: true,
        }).css;
        expect(layout).toContain(
            '.video-player:not(.live-player-phone):has(> .live-player-starting)'
        );
        expect(layout).not.toMatch(
            /(^|[},\s])\.video-player:has\(> \.live-player-starting\)/
        );
    });
});

/** A `window.matchMedia` that answers the phone's query only on a phone. */
function fakeMatchMedia(
    onPhone: boolean,
    listeners: ((event: MediaQueryListEvent) => void)[] = []
): typeof window.matchMedia {
    return (query: string) =>
        ({
            matches: onPhone && query === INLINE_PLAYER_PHONE_MEDIA,
            media: query,
            onchange: null,
            addListener: () => undefined,
            removeListener: () => undefined,
            addEventListener: (
                _type: string,
                listener: (event: MediaQueryListEvent) => void
            ) => {
                if (query === INLINE_PLAYER_PHONE_MEDIA) {
                    listeners.push(listener);
                }
            },
            removeEventListener: () => undefined,
            dispatchEvent: () => false,
        }) as MediaQueryList;
}

function setMatchMedia(value: typeof window.matchMedia | undefined): void {
    Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        writable: true,
        value,
    });
}

/** Direct's `.video-player`, reduced to what the phone side touches. */
@Component({
    selector: 'app-live-player-host',
    imports: [LivePlayerPhoneDirective, LivePlayerPhoneChromeComponent],
    template: `
        @if (stream()) {
            <div
                class="video-player"
                [appLivePlayerPhone]="stream()"
                [livePlayerTitle]="title()"
                livePlayerLogo="tf1.png"
                [livePlayerProgramme]="programme()"
                [livePlayerSchedule]="schedule()"
                [livePlayerEpgOffset]="offset()"
                [livePlayerArchive]="archive()"
                [livePlayerArchiveDays]="archiveDays()"
                [livePlayerArchiveDownloads]="true"
                (livePlayerProgrammeAsked)="asked($event)"
                [livePlayerPhoneOff]="guideOpen()"
                (livePlayerClosed)="closed()"
            >
                <div class="picture"><video></video></div>
                <app-live-player-phone-chrome>
                    @if (versions()) {
                        <span class="versions-probe">HD · FHD</span>
                    }
                </app-live-player-phone-chrome>
            </div>
        }
    `,
})
class LivePlayerHostComponent {
    readonly stream = signal('http://fournisseur/live/1.ts');
    readonly title = signal('TF1 HD');
    readonly programme = signal<LivePlayerProgramme | null>(null);
    readonly schedule = signal<readonly LivePlayerProgramme[]>([]);
    readonly offset = signal(0);
    readonly archive = signal(false);
    readonly archiveDays = signal(0);
    readonly asked = jest.fn();
    readonly guideOpen = signal(false);
    readonly versions = signal(true);
    readonly closed = jest.fn();
}

describe('Direct’s player on a phone: big, then the mini', () => {
    let fixture: ComponentFixture<LivePlayerHostComponent>;
    let host: LivePlayerHostComponent;
    let service: MiniPlayerService;
    let listeners: ((event: MediaQueryListEvent) => void)[];

    function mount(
        onPhone: boolean | undefined,
        providers: Provider[] = []
    ): HTMLElement {
        setMatchMedia(
            onPhone === undefined
                ? undefined
                : fakeMatchMedia(onPhone, listeners)
        );
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [provideRouter([]), ...providers],
        });
        service = TestBed.inject(MiniPlayerService);
        fixture = TestBed.createComponent(LivePlayerHostComponent);
        host = fixture.componentInstance;
        fixture.detectChanges();
        return fixture.nativeElement as HTMLElement;
    }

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

    beforeEach(() => {
        listeners = [];
        localStorage.removeItem(MINI_PLAYER_STORAGE_KEY);
    });

    afterEach(async () => {
        await historySettled();
        const left = service?.client();
        if (left) {
            service.release(left);
            await historySettled();
        }
        fixture?.destroy();
        TestBed.resetTestingModule();
        if (history.state?.auroraMiniPlayerFull) {
            history.replaceState(null, '');
        }
        localStorage.removeItem(MINI_PLAYER_STORAGE_KEY);
        delete (window as unknown as { matchMedia?: unknown }).matchMedia;
    });

    it('plays on the whole screen with ‹ and the channel’s name, the versions under it', async () => {
        mount(true);
        const element = player();
        expect(element.classList).toContain('live-player-phone');
        expect(element.classList).toContain('player-shell--phone');
        expect(element.classList).not.toContain('live-player-phone--mini');
        expect(service.state()).toBe('full');
        expect(byTestId('live-player-phone-back')).not.toBeNull();
        expect(
            element.querySelector('.live-player-phone__title')?.textContent
        ).toContain('TF1 HD');
        expect(
            element.querySelector(
                '.live-player-phone__top .live-player-phone__extra .versions-probe'
            )
        ).not.toBeNull();
        expect(element.querySelector('app-inline-player-mini')).toBeNull();
        await historySettled();
    });

    it('says under the name what is on, then what comes next, by the guide’s clock (3.35); each opens its sheet (4.58)', async () => {
        const at = (hour: number, minute: number, second = 0) =>
            new Date(2026, 11, 23, hour, minute, second).toISOString();
        const news = { title: 'Journal', start: at(20, 0), stop: at(20, 55) };
        const guide = () => {
            fixture.detectChanges();
            return [
                ...(byTestId('live-player-phone-guide')?.children ?? []),
            ].map((line) => squash(line.textContent ?? ''));
        };
        const programTitle = signal<string | null>(null);
        const startOver = jest.fn();
        const replay: Partial<PlayerStartOverHost> = {
            programTitle,
            startOver,
        };
        mount(true, [{ provide: PLAYER_START_OVER, useValue: replay }]);
        expect(byTestId('live-player-phone-guide')).toBeNull();

        host.programme.set(news);
        expect(guide()).toEqual(['Journal']);

        // Out of order, the news itself, an old one, a feed 30 s early.
        const weather = {
            title: 'Météo',
            start: at(20, 54, 30),
            stop: at(21, 5),
            desc: 'Le temps de demain.',
        };
        const game = { title: 'Jeu', start: at(19, 0), stop: at(20, 0) };
        host.schedule.set([
            { title: 'Film', start: at(21, 5), stop: at(23, 0) },
            { ...news, desc: 'Les titres du soir.' },
            game,
            weather,
        ]);
        expect(guide()).toEqual(['Journal', 'EPG.GUIDE.NEXT_UP 20:54 · Météo']);

        host.offset.set(60);
        expect(guide()).toEqual(['Journal', 'EPG.GUIDE.NEXT_UP 21:54 · Météo']);

        // 4.58: touched, the PC's own sheet: the summary the schedule alone
        // has, the provider's times (the sheet shifts them itself). « Voir
        // depuis le début » for the one on air, when the channel can: never
        // for the next one, even of the same name.
        const open = jest
            .spyOn(TestBed.inject(EpgProgrammeDialogService), 'open')
            .mockReturnValue(of('timeshift'));
        const sheetOf = (id: 'now' | 'next') => {
            byTestId(`live-player-phone-${id}`)?.click();
            return open.mock.calls.pop()?.[0];
        };
        const channel = { channelName: 'TF1 HD', channelLogo: 'tf1.png' };
        const journal = { ...news, ...channel, desc: 'Les titres du soir.' };
        expect(sheetOf('now')).toMatchObject({
            ...journal,
            primaryAction: null,
        });
        expect(startOver).not.toHaveBeenCalled();
        programTitle.set('Journal');
        expect(sheetOf('now')).toMatchObject({
            ...journal,
            primaryAction: 'timeshift',
        });
        expect(startOver).toHaveBeenCalledTimes(1);
        programTitle.set('Météo');
        expect(sheetOf('next')).toMatchObject({
            ...weather,
            ...channel,
            primaryAction: null,
        });
        expect(startOver).toHaveBeenCalledTimes(1);

        // The mobile app, 6.5: on a channel whose provider keeps them, the
        // sheet leads to the programmes before, watched or downloaded as from
        // the PC's guide, and back up to « Ensuite », never further. It is
        // 21:30 on the guide's clock, an hour ahead of the provider's.
        const clock = jest
            .spyOn(Date, 'now')
            .mockReturnValue(Date.parse(at(21, 30)));
        let answer = new Subject<EpgItemDialogAction>();
        open.mockImplementation(() => (answer = new Subject()));
        programTitle.set('Journal');
        const alone = sheetOf('now');
        expect(alone?.before ?? alone?.after).toBeUndefined();

        host.archiveDays.set(3);
        fixture.detectChanges();
        const now = sheetOf('now');
        expect(now).toMatchObject({
            ...journal,
            primaryAction: 'timeshift',
            archiveDownloadAvailable: false,
            before: { title: 'Jeu', startMs: Date.parse(at(20, 0)) },
            after: { title: 'Météo' },
        });
        const past = now?.before?.open();
        expect(past).toMatchObject({
            ...game,
            ...channel,
            primaryAction: 'timeshift',
            archiveDownloadAvailable: true,
            before: null,
            after: { title: 'Journal' },
        });
        answer.next('download-catchup');
        answer.next('timeshift');
        expect(host.asked.mock.calls).toEqual([
            [{ type: 'download-catchup', program: game }],
            [{ type: 'timeshift', program: game }],
        ]);
        expect(host.asked.mock.calls[0][0].program).toBe(game);
        expect(startOver).toHaveBeenCalledTimes(1);

        // Back on the one on air: the sheet answers for it again.
        past?.after?.open();
        answer.next('timeshift');
        expect(startOver).toHaveBeenCalledTimes(2);
        expect(now?.after?.open()).toMatchObject({
            title: 'Météo',
            primaryAction: null,
            archiveDownloadAvailable: false,
            before: { title: 'Journal' },
            after: null,
        });
        answer.next('timeshift');
        expect(host.asked).toHaveBeenCalledTimes(2);
        expect(startOver).toHaveBeenCalledTimes(2);

        // Its provider keeps it no more.
        host.archiveDays.set(1);
        fixture.detectChanges();
        clock.mockReturnValue(Date.parse(at(20, 30)) + 86_400_000);
        expect(sheetOf('now')?.before).toBeNull();
        clock.mockRestore();

        // The error card needs the room: the name alone above it.
        const card = document.createElement('app-playback-diagnostic-panel');
        player().querySelector('.picture')?.appendChild(card);
        await Promise.resolve();
        expect(guide()).toEqual([]);
        card.remove();
        await Promise.resolve();
        expect(guide()).toHaveLength(2);

        // An archive played back: « next » would be in the past.
        host.archive.set(true);
        expect(guide()).toEqual([]);
        await historySettled();
    });

    it('goes small from ‹: the « Direct » pill, no −10 s nor +10 s, the same <video>', async () => {
        mount(true);
        const element = player();
        const video = element.querySelector('video');
        byTestId('live-player-phone-back')?.click();
        fixture.detectChanges();

        expect(host.closed).not.toHaveBeenCalled();
        expect(service.state()).toBe('mini');
        expect(element.classList).toContain('live-player-phone--mini');
        expect(element.getAttribute('data-testid')).toBe('mini-player');
        expect(element.parentElement?.classList).toContain('mini-parking');
        expect(document.querySelector('.mini-parking video')).toBe(video);
        expect(byTestId('live-player-phone-back')).toBeNull();
        expect(element.querySelector('.versions-probe')).toBeNull();
        expect(byTestId('mini-live')?.textContent).toContain(
            'WORKSPACE.DASHBOARD.TYPE_LIVE'
        );

        // Its buttons on a touch: ⤢, ✕, ⏯ — never the fiches' ±10 s.
        const mini = element.querySelector<HTMLElement>(
            'app-inline-player-mini'
        );
        for (const type of ['pointerdown', 'pointerup']) {
            const event = new MouseEvent(type, {
                bubbles: true,
                cancelable: true,
                clientX: 200,
                clientY: 760,
            });
            Object.defineProperty(event, 'pointerId', { value: 1 });
            mini?.dispatchEvent(event);
        }
        fixture.detectChanges();
        expect(byTestId('mini-toggle')).not.toBeNull();
        expect(byTestId('mini-expand')).not.toBeNull();
        expect(byTestId('mini-back-10')).toBeNull();
        expect(byTestId('mini-forward-10')).toBeNull();

        // ⤢: big again, in its place, ‹ back.
        byTestId('mini-expand')?.click();
        fixture.detectChanges();
        expect(service.state()).toBe('full');
        expect(element.classList).not.toContain('live-player-phone--mini');
        expect(element.parentElement?.classList).not.toContain('mini-parking');
        expect(byTestId('live-player-phone-back')).not.toBeNull();
        await historySettled();
    });

    // Idea 179; the gesture: `portal-inline-player-fullscreen-lock.spec.ts`.
    it('goes small too, pulled down by its picture; taken by the phone on the way, stays big', async () => {
        const { innerWidth, innerHeight } = window;
        Object.assign(window, { innerWidth: 390, innerHeight: 800 });
        mount(true);
        const element = player();
        const picture = element.querySelector('.picture');
        picture?.classList.add('html-video-player-picture');
        jest.spyOn(element, 'getBoundingClientRect').mockReturnValue({
            width: 390,
            height: 800,
        } as DOMRect);
        const pullThen = (last: string) => {
            for (const [type, clientY] of [
                ['pointerdown', 100],
                ['pointermove', 300],
                [last, 300],
            ] as const) {
                const event = new MouseEvent(type, { bubbles: true, clientY });
                Object.defineProperties(event, {
                    pointerType: { value: 'touch' },
                    pointerId: { value: 1 },
                    isPrimary: { value: true },
                });
                picture?.dispatchEvent(event);
            }
            fixture.detectChanges();
        };
        pullThen('pointercancel');
        expect(element.style.transform).toBe('none');
        expect(service.state()).toBe('full');
        pullThen('pointerup');
        expect(element.style.transform).toBe('');
        expect(service.state()).toBe('mini');
        expect(host.closed).not.toHaveBeenCalled();
        Object.assign(window, { innerWidth, innerHeight });
        await historySettled();
    });

    it('in the mini, a channel that failed: one short line, no pause; big again, the card (3R-TEL-MINI-ERREUR-DEBORDE-F5)', async () => {
        mount(true);
        const card = document.createElement('app-playback-diagnostic-panel');
        player().querySelector('.picture')?.appendChild(card);
        await Promise.resolve();
        fixture.detectChanges();
        byTestId('live-player-phone-back')?.click();
        fixture.detectChanges();

        expect(service.state()).toBe('mini');
        expect(byTestId('mini-failure')?.textContent).toContain(
            'PLAYBACK_DIAGNOSTICS.MINI_FAILURE'
        );
        expect(byTestId('mini-live')).not.toBeNull();
        // The card stays in the player, for « en grand » (the sheet hides it).
        expect(player().querySelector('app-playback-diagnostic-panel')).toBe(
            card
        );
        const mini = player().querySelector<HTMLElement>(
            'app-inline-player-mini'
        );
        for (const type of ['pointerdown', 'pointerup']) {
            const event = new MouseEvent(type, {
                bubbles: true,
                cancelable: true,
                clientX: 200,
                clientY: 760,
            });
            Object.defineProperty(event, 'pointerId', { value: 1 });
            mini?.dispatchEvent(event);
        }
        fixture.detectChanges();
        expect(byTestId('mini-expand')).not.toBeNull();
        expect(byTestId('mini-close')).not.toBeNull();
        expect(byTestId('mini-toggle')).toBeNull();

        // The channel plays again: the line goes, pause comes back.
        card.remove();
        await Promise.resolve();
        fixture.detectChanges();
        expect(byTestId('mini-failure')).toBeNull();
        expect(byTestId('mini-toggle')).not.toBeNull();
        await historySettled();
    });

    it('stops the channel from the mini’s ✕, as Direct’s own back does', async () => {
        mount(true);
        byTestId('live-player-phone-back')?.click();
        fixture.detectChanges();
        service.close();
        expect(host.closed).toHaveBeenCalledTimes(1);
        await historySettled();
    });

    it('goes small on the phone’s back gesture while big', async () => {
        mount(true);
        await historySettled();
        const popped = new Promise((resolve) =>
            window.addEventListener('popstate', resolve, { once: true })
        );
        history.back();
        await popped;
        fixture.detectChanges();
        expect(player().classList).toContain('live-player-phone--mini');
        expect(host.closed).not.toHaveBeenCalled();
    });

    it('plays the next channel big when one is tapped under the mini', async () => {
        mount(true);
        byTestId('live-player-phone-back')?.click();
        fixture.detectChanges();
        host.stream.set('http://fournisseur/live/2.ts');
        fixture.detectChanges();
        expect(service.state()).toBe('full');
        expect(player().classList).not.toContain('live-player-phone--mini');
        await historySettled();
    });

    it('keeps the PC’s player as it was: no class, no ‹, nothing lent', () => {
        for (const onPhone of [undefined, false]) {
            mount(onPhone);
            const element = player();
            expect(element.className).toBe('video-player');
            expect(element.getAttribute('data-testid')).toBeNull();
            expect(element.getAttribute('style')).toBeNull();
            expect(byTestId('live-player-phone-back')).toBeNull();
            expect(
                element.querySelector('app-live-player-phone-chrome')?.children
                    .length
            ).toBe(0);
            expect(service.client()).toBeNull();
            fixture.destroy();
            TestBed.resetTestingModule();
        }
    });

    it('stays in its place while Direct’s guide docks it', async () => {
        mount(true);
        host.guideOpen.set(true);
        fixture.detectChanges();
        expect(player().className).toBe('video-player');
        expect(byTestId('live-player-phone-back')).toBeNull();
        expect(service.client()).toBeNull();
        await historySettled();
    });

    it('drops back to the PC layout when the phone query stops matching', async () => {
        mount(true);
        expect(listeners.length).toBeGreaterThan(0);
        for (const listener of listeners) {
            listener({ matches: false } as MediaQueryListEvent);
        }
        fixture.detectChanges();
        expect(player().className).toBe('video-player');
        expect(service.client()).toBeNull();
        await historySettled();
    });

    it('lets go of the mini when the channel stops', async () => {
        mount(true);
        byTestId('live-player-phone-back')?.click();
        fixture.detectChanges();
        host.stream.set('');
        fixture.detectChanges();
        expect(document.querySelector('.video-player')).toBeNull();
        expect(service.client()).toBeNull();
        expect(document.querySelector('.mini-parking *')).toBeNull();
        await historySettled();
    });

    // 3R-TEL-LECTEUR-DIRECT-CADENAS-F5 — the fiches' lock (3R-TEL-LECTEUR-
    // VERROU, 3R-TEL-CADENAS-PLEIN-ECRAN-F5, 3R-TEL-CADENAS-BOUTONS-F5) in
    // the corner of Direct's big player (lecteur.html:711).
    describe('its lock', () => {
        let fullscreenElement: Element | null = null;

        beforeAll(() => {
            Object.defineProperty(document, 'fullscreenElement', {
                configurable: true,
                get: (): Element | null => fullscreenElement,
            });
        });

        afterAll(() => {
            delete (document as { fullscreenElement?: Element | null })
                .fullscreenElement;
        });

        afterEach(() => {
            fullscreenElement = null;
        });

        const lockButton = () => byTestId('live-player-lock');
        const layer = () => byTestId('live-player-lock-layer');
        const round = () => byTestId('live-player-unlock');
        const locked = () =>
            player().classList.contains('player-shell--locked');
        const count = (selector: string) =>
            document.querySelectorAll(selector).length;

        /** `fullscreenchange` on the document, as the Fullscreen API does. */
        function fullscreen(element: Element | null): void {
            fullscreenElement = element;
            document.dispatchEvent(new Event('fullscreenchange'));
            fixture.detectChanges();
        }

        /** A finger on the layer: down, touch, up, then the click. */
        function tap(target: HTMLElement | null): Event[] {
            const events = ['pointerdown', 'touchstart', 'pointerup'].map(
                (type) => new Event(type, { bubbles: true, cancelable: true })
            );
            events.push(
                new MouseEvent('click', { bubbles: true, cancelable: true })
            );
            for (const event of events) {
                target?.dispatchEvent(event);
            }
            fixture.detectChanges();
            return events;
        }

        function lock(): void {
            lockButton()?.click();
            fixture.detectChanges();
        }

        it('sits in the corner of the big player’s row, labelled', async () => {
            mount(true);
            const button = lockButton();
            expect(
                button?.closest(
                    '.live-player-phone__top > .player-shell__phone-corner'
                )
            ).not.toBeNull();
            expect(button?.getAttribute('aria-label')).toBe(
                'PORTALS.INLINE_PLAYER_LOCK.LOCK'
            );
            expect(count('[data-testid="live-player-lock"]')).toBe(1);
            expect(locked()).toBe(false);
            expect(layer()).toBeNull();
            await historySettled();
        });

        it('locked: the layer over the channel, no row; a touch shows the round and reaches nothing; the round unlocks', async () => {
            mount(true);
            const element = player();
            // The controls' surface: a pointer that is not a touch shows
            // them (`revealPlayerControls`).
            const shown = jest.fn();
            const surface = document.createElement('div');
            surface.className = 'html-video-player-shell';
            surface.addEventListener('pointermove', shown);
            element.querySelector('.picture')?.appendChild(surface);
            const behind = jest.fn();
            element.addEventListener('click', behind);

            lock();

            expect(locked()).toBe(true);
            expect(layer()?.closest('.live-player-phone')).toBe(element);
            expect(element.querySelector('.live-player-phone__top')).toBeNull();
            expect(byTestId('live-player-phone-back')).toBeNull();
            expect(lockButton()).toBeNull();
            expect(round()).toBeNull();
            expect(service.state()).toBe('full');
            behind.mockClear();

            const events = tap(layer());

            expect(events.every((event) => event.defaultPrevented)).toBe(true);
            expect(behind).not.toHaveBeenCalled();
            expect(round()).not.toBeNull();
            expect(locked()).toBe(true);

            round()?.click();
            fixture.detectChanges();

            expect(locked()).toBe(false);
            expect(layer()).toBeNull();
            expect(round()).toBeNull();
            expect(byTestId('live-player-phone-back')).not.toBeNull();
            expect(lockButton()).not.toBeNull();
            expect(shown).toHaveBeenCalled();
            await historySettled();
        });

        it('locked: Android’s back keeps it big and locked, the round shown; unlocked, back makes it small', async () => {
            mount(true);
            await historySettled();
            lock();

            history.back();
            await historySettled();
            fixture.detectChanges();

            expect(service.state()).toBe('full');
            expect(locked()).toBe(true);
            expect(round()).not.toBeNull();
            expect(host.closed).not.toHaveBeenCalled();

            round()?.click();
            fixture.detectChanges();
            history.back();
            await historySettled();
            fixture.detectChanges();

            expect(service.state()).toBe('mini');
            expect(player().classList).toContain('live-player-phone--mini');
            expect(lockButton()).toBeNull();
        });

        it('falls under the error card, and is offered again once it goes; the corner keeps its place', async () => {
            mount(true);
            lock();
            const card = document.createElement(
                'app-playback-diagnostic-panel'
            );
            player().querySelector('.picture')?.appendChild(card);
            await Promise.resolve();
            fixture.detectChanges();

            expect(locked()).toBe(false);
            expect(layer()).toBeNull();
            expect(lockButton()).toBeNull();
            expect(
                player().querySelector(
                    '.live-player-phone__top > .player-shell__phone-corner'
                )
            ).not.toBeNull();

            card.remove();
            await Promise.resolve();
            fixture.detectChanges();

            expect(lockButton()).not.toBeNull();
            expect(locked()).toBe(false);
            await historySettled();
        });

        it('falls when Direct’s guide docks the player, which comes back unlocked', async () => {
            mount(true);
            lock();

            host.guideOpen.set(true);
            fixture.detectChanges();
            expect(locked()).toBe(false);
            expect(layer()).toBeNull();
            expect(lockButton()).toBeNull();

            host.guideOpen.set(false);
            fixture.detectChanges();
            expect(locked()).toBe(false);
            expect(lockButton()).not.toBeNull();
            await historySettled();
        });

        it('in fullscreen: the names and the button, then the layer and its round, inside the fullscreen element, once', async () => {
            mount(true);
            const at = (hour: number) =>
                new Date(2026, 11, 23, hour).toISOString();
            host.programme.set({ title: 'Film', start: at(20), stop: at(22) });
            host.schedule.set([{ title: 'Jeu', start: at(22), stop: at(23) }]);
            fixture.detectChanges();
            const stage = player().querySelector('.picture');
            fullscreen(stage);

            const inFullscreen = (selector: string) =>
                document.fullscreenElement?.querySelector(selector) ?? null;
            expect(inFullscreen('[data-testid="live-player-lock"]')).toBe(
                lockButton()
            );
            expect(count('[data-testid="live-player-lock"]')).toBe(1);
            expect(
                inFullscreen(
                    '.player-shell__fullscreen-top > .player-shell__phone-corner'
                )
            ).not.toBeNull();
            // DEFAUT-TELEPHONE-DIRECT-EMISSION-ABSENTE-COUCHE-F1: the
            // channel's name, what is on and what comes next, beside it.
            const names = '.live-player-phone__name';
            const said = () =>
                [
                    '.live-player-phone__title',
                    '[data-testid="live-player-phone-now"]',
                    '[data-testid="live-player-phone-next"]',
                ].map((selector) =>
                    squash(inFullscreen(selector)?.textContent ?? '')
                );
            expect(
                inFullscreen(`.player-shell__fullscreen-top > ${names}`)
            ).not.toBeNull();
            expect(said()).toEqual([
                'TF1 HD',
                'Film',
                'EPG.GUIDE.NEXT_UP 22:00 · Jeu',
            ]);
            expect(count(names)).toBe(1);

            lock();
            expect(count(names)).toBe(0);
            expect(locked()).toBe(true);
            expect(inFullscreen('[data-testid="live-player-lock-layer"]')).toBe(
                layer()
            );
            expect(count('[data-testid="live-player-lock-layer"]')).toBe(1);
            tap(layer());
            expect(inFullscreen('[data-testid="live-player-unlock"]')).toBe(
                round()
            );

            // Fullscreen left while locked: the layer back over the player.
            fullscreen(null);
            expect(locked()).toBe(true);
            expect(count('[data-testid="live-player-lock-layer"]')).toBe(1);
            expect(
                stage?.querySelector('.player-shell__fullscreen-lock')
            ).toBeNull();
            // Unlocked there: the names back in the row, once.
            round()?.click();
            fixture.detectChanges();
            expect(count(`.live-player-phone__top > ${names}`)).toBe(1);
            expect(count(names)).toBe(1);
            await historySettled();
        });

        it('never on the PC, in fullscreen or not', async () => {
            mount(false);
            fullscreen(player().querySelector('.picture'));
            expect(lockButton()).toBeNull();
            expect(count('.player-shell__fullscreen-lock')).toBe(0);
            expect(player().classList).not.toContain('player-shell--locked');
            await historySettled();
        });
    });
});

describe('playerPhoneMedia', () => {
    afterEach(() => {
        TestBed.resetTestingModule();
        delete (window as unknown as { matchMedia?: unknown }).matchMedia;
    });

    it('follows the phone’s two queries, never the tablet’s, and nothing without matchMedia', () => {
        const listeners: ((event: MediaQueryListEvent) => void)[] = [];
        const asked: string[] = [];
        const phone = fakeMatchMedia(true, listeners);
        setMatchMedia((query: string) => {
            asked.push(query);
            return phone(query);
        });
        const onPhone = TestBed.runInInjectionContext(() => playerPhoneMedia());
        expect(onPhone()).toBe(true);
        expect(asked).toEqual([INLINE_PLAYER_PHONE_MEDIA]);
        listeners[0]({ matches: false } as MediaQueryListEvent);
        expect(onPhone()).toBe(false);

        setMatchMedia(undefined);
        expect(TestBed.runInInjectionContext(() => playerPhoneMedia())()).toBe(
            false
        );
    });
});
