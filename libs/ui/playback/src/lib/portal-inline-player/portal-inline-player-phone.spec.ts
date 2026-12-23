import { Clipboard } from '@angular/cdk/clipboard';
import { Component, input, output } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import type { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import type { PortalInlinePlayerComponent as PortalInlinePlayerComponentInstance } from './portal-inline-player.component';
import { historySettled } from './history.spec-helpers';
import {
    INLINE_PLAYER_PHONE_MEDIA,
    InlinePlayerPhone,
    readPhoneChrome,
} from './inline-player-phone';

// The fiches' player on a phone (T-TEL-LECTEUR; Hugo, 7 Dec 2026 at 21:10,
// #2184: « termine aussi toute la maquette du téléphone »): the whole black
// screen above the shell's bars, ‹ / the title / the corner on top, the
// controls at 44 px. Only inside the phone's two queries; compiled from the
// real stylesheets, as `category-showcase-phone.spec.ts`.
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

/** The shell's `TOUCH_PHONE_MEDIA`, and its turned twin. */
const UPRIGHT = '(hover: none) and (pointer: coarse) and (max-width: 699px)';
const TURNED = '(hover: none) and (pointer: coarse) and (max-height: 499px)';
const squash = (text: string) => text.replace(/\s+/g, ' ').trim();

interface Rules {
    /** The insides of every block whose queries are all the phone's. */
    phone: string;
    /** Only the upright ones (`UPRIGHT` alone), and only the turned ones. */
    upright: string;
    turned: string;
    /** Every rule's selector outside them (an `@media` counts as one). */
    horsTelephone: string[];
    /** The rules outside them, as `selector { body }`. */
    outside: string;
}

/** The phone blocks' insides, and the rest of the sheet, by braces. */
function split(css: string): Rules {
    const rules: Rules = {
        phone: '',
        upright: '',
        turned: '',
        horsTelephone: [],
        outside: '',
    };
    let from = 0;
    for (const match of css.matchAll(/@media([^{]+)\{/g)) {
        const start = match.index ?? 0;
        const queries = match[1].split(',').map(squash);
        const phoneOnly = queries.every((q) => q === UPRIGHT || q === TURNED);
        if (start < from || !phoneOnly) continue;
        rules.outside += css.slice(from, start);
        let depth = 1;
        let end = start + match[0].length;
        for (; end < css.length && depth > 0; end++) {
            if (css[end] === '{') depth++;
            if (css[end] === '}') depth--;
        }
        const inside = css.slice(start + match[0].length, end - 1) + '\n';
        rules.phone += inside;
        if (queries.length === 1 && queries[0] === UPRIGHT) {
            rules.upright += inside;
        }
        if (queries.length === 1 && queries[0] === TURNED) {
            rules.turned += inside;
        }
        from = end;
    }
    rules.outside += css.slice(from);
    rules.horsTelephone = [...rules.outside.matchAll(/([^{}]+)\{/g)]
        .map(([, selectors]) => squash(selectors))
        .filter((selectors) => selectors !== '');
    return rules;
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

const read = (sheet: string) =>
    split(
        compile(resolve(ROOT, sheet), {
            loadPaths: [resolve(ROOT, 'node_modules')],
            quietDeps: true,
        }).css.replace(/\/\*[\s\S]*?\*\//g, '')
    );

describe('the fiches’ player on a phone: its sheets', () => {
    const player = read(
        resolve(LIB, 'portal-inline-player/portal-inline-player-phone.scss')
    );
    const controls = read(
        resolve(LIB, 'player-controls/player-controls-phone.scss')
    );
    const HOST = ':host-context(.player-shell--phone)';

    it('keeps every rule of both sheets inside the phone queries', () => {
        expect(player.horsTelephone).toEqual([]);
        expect(controls.horsTelephone).toEqual([]);
        expect(player.phone).not.toBe('');
        expect(controls.phone).not.toBe('');
    });

    // The phone app lets the page reach the camera's hole, on a side once the
    // phone lies down; a browser asks for nothing there: the mock-up's room.
    it('keeps ‹, the title, the corner and the dock out of the notch, turned', () => {
        const clear = (side: string, own: string) =>
            `max(${own}, env(safe-area-inset-${side}, 0px))`;
        expect(
            declarations(player.turned, '.player-shell__phone-top')
        ).toContain(
            `padding: ${clear('top', '16px')} ${clear('right', '20px')} 0 ${clear('left', '20px')};`
        );
        const corner = `${HOST} .player-controls__corner`;
        expect(declarations(controls.turned, corner)).toBe(
            `top: ${clear('top', '16px')}; right: ${clear('right', '20px')};`
        );
        // Wide, then compact: the room the PC's sheet gives each.
        const rooms = ['32px', '14px'];
        const bar = `${HOST} .player-controls__bar`;
        expect(declarations(controls.turned, bar)).toBe(
            rooms
                .map(
                    (own) =>
                        `right: ${clear('right', own)}; left: ${clear('left', own)};`
                )
                .join(' ')
        );
        const pc = read(
            resolve(LIB, 'player-controls/player-controls.component.scss')
        );
        const own = declarations(pc.outside, '.player-controls__bar');
        for (const room of rooms) {
            expect(own).toContain(`right: ${room}`);
            expect(own).toContain(`left: ${room}`);
        }
        const lock = read(
            resolve(
                LIB,
                'portal-inline-player/portal-inline-player-fullscreen-lock.scss'
            )
        );
        expect(lock.turned).toContain(
            `padding: ${clear('top', '16px')} ${clear('right', '20px')} 0 20px;`
        );
        // Upright, the app itself keeps the top: nothing is added twice.
        for (const sheet of [player, controls, lock]) {
            expect(sheet.upright).not.toContain('safe-area');
        }
    });

    // 3R-ENLEVER-INFOS-DU-FLUX-F4: the corner can be empty; the phone's top row
    // (‹, the title, the lock) keeps its scrim, the PC has none to keep.
    it('keeps the scrim of the top row on the phone alone (lecteur.html:88-89)', () => {
        const row = '.player-controls__top-scrim--phone-row';
        const pc = read(
            resolve(LIB, 'player-controls/player-controls.component.scss')
        );
        expect(declarations(pc.outside, row)).toBe('display: none;');
        expect(declarations(controls.phone, `${HOST} ${row}`)).toBe(
            'display: block;'
        );
    });

    it('keeps the mini-player’s sheets inside the phone queries (T-TEL-MINI-LECTEUR)', () => {
        for (const sheet of [
            'portal-inline-player/portal-inline-player-mini.scss',
            'portal-inline-player/inline-player-mini.component.scss',
        ]) {
            const mini = read(resolve(LIB, sheet));
            // Outside them, only the progress token its bar reads
            // (player-progress.palette.spec.ts wants it on a top-level
            // `:host`): a custom property, nothing drawn on the PC.
            const token = sheet.endsWith('inline-player-mini.component.scss');
            expect(mini.horsTelephone).toEqual(token ? [':host'] : []);
            if (token) {
                expect(declarations(mini.outside, ':host')).toMatch(
                    /^--pc-progress: ?linear-gradient\(90deg, ?#6a5cff, ?#ff6cab\);?$/i
                );
            }
            expect(mini.phone).not.toBe('');
        }
    });

    it('grows the mini’s middle buttons with it, from its opening size to the whole width (mini-lecteur.html:67-72, 91-95)', () => {
        const { phone } = read(
            resolve(
                LIB,
                'portal-inline-player/inline-player-mini.component.scss'
            )
        );
        // Without it, « cqw » would measure the screen, not the mini.
        expect(declarations(phone, ':host')).toContain(
            'container-type: inline-size'
        );
        /** `property` of `selector`, in px, in a mini `width` px wide. */
        const size = (selector: string, property: string, width: number) => {
            const value =
                new RegExp(`(?:^|; ?)${property}: ?([^;]+)`).exec(
                    declarations(phone, selector)
                )?.[1] ?? '';
            const [low, line, high] = /^clamp\(([^,]+), ?(.+), ?([^,]+)\)$/
                .exec(value)
                ?.slice(1) ?? [value, value, value];
            const px = (text: string) =>
                [...text.matchAll(/(- )?([\d.]+)(px|cqw)/g)].reduce(
                    (sum, [, minus, amount, unit]) =>
                        sum +
                        (minus ? -1 : 1) *
                            Number(amount) *
                            (unit === 'cqw' ? width / 100 : 1),
                    0
                );
            return Math.round(Math.min(Math.max(px(low), px(line)), px(high)));
        };
        const middle = (width: number) => ({
            gap: size('.mini__center', 'gap', width),
            jump: size('.mini__jump', 'width', width),
            jumpIcon: size('.mini__jump .mini__icon', 'width', width),
            toggle: size('.mini__toggle', 'width', width),
        });
        const opening = { gap: 10, jump: 40, jumpIcon: 24, toggle: 46 };
        // The least width, then the two it opens at: upright, turned.
        for (const width of [160, 212, 240]) {
            expect(middle(width)).toEqual(opening);
        }
        const big = { gap: 22, jump: 48, jumpIcon: 30, toggle: 56 };
        for (const width of [366, 650]) expect(middle(width)).toEqual(big);
        for (const selector of [
            '.mini__jump',
            '.mini__jump .mini__icon',
            '.mini__toggle',
        ]) {
            expect(size(selector, 'height', 303)).toBe(
                size(selector, 'width', 303)
            );
        }
    });

    it('keeps the PC mini’s sheet on its own class, never on a phone’s player (4b-1)', () => {
        const pc = read(
            resolve(
                LIB,
                'portal-inline-player/portal-inline-player-mini-desktop.scss'
            )
        );
        expect(pc.phone).toBe('');
        expect(pc.horsTelephone.length).toBeGreaterThan(5);
        const own = ':host(.portal-inline-player--mini-desktop)';
        expect(
            pc.horsTelephone.filter(
                (selectors) =>
                    selectors !== '@media (prefers-reduced-motion: reduce)' &&
                    selectors
                        .split(',')
                        .some((selector) => !selector.trim().startsWith(own))
            )
        ).toEqual([]);
    });

    it('keeps a subtitle over the title of the PC mini, a film’s and a channel’s (3R-MINI-PC-SOUS-TITRE-SUR-LE-TITRE-F4)', () => {
        for (const sheet of [
            'portal-inline-player/portal-inline-player-mini-desktop.scss',
            'live-player-phone/live-player-desktop.scss',
        ]) {
            expect(read(resolve(LIB, sheet)).outside).toContain(
                '--player-captions-floor: 74px'
            );
        }
        expect(
            squash(
                read(
                    resolve(
                        LIB,
                        'html-video-player/html-video-player.component.scss'
                    )
                ).outside
            )
        ).toContain('var(--player-captions-floor, 0px)');
    });

    it('keeps only the round of a cut in every mini, a film’s and a channel’s, on a phone and on a PC; big, its words stay (IDEE-46)', () => {
        const alone = '--player-reconnecting-words: none';
        const sheet = (path: string) => read(resolve(LIB, path));
        for (const mini of [
            declarations(
                sheet(
                    'portal-inline-player/portal-inline-player-mini-desktop.scss'
                ).outside,
                ':host(.portal-inline-player--mini-desktop) .player-shell__viewport'
            ),
            declarations(
                sheet('live-player-phone/live-player-desktop.scss').outside,
                '.video-player.live-player-desktop--mini:not(.live-player-phone) > app-web-player-view'
            ),
            declarations(
                sheet('portal-inline-player/portal-inline-player-mini.scss')
                    .phone,
                ':host(.portal-inline-player--mini) .player-shell__viewport'
            ),
            declarations(
                sheet('live-player-phone/live-player-phone.scss').phone,
                '.live-player-phone.player-shell--phone.live-player-phone--mini > app-web-player-view'
            ),
        ]) {
            expect(mini).toContain(alone);
        }
        const cut = sheet(
            'web-player-view/web-player-reconnecting.component.scss'
        ).outside;
        for (const part of ['text', 'stop']) {
            expect(
                declarations(cut, `.web-player-reconnecting__${part}`)
            ).toContain('display: var(--player-reconnecting-words, block)');
        }
        expect(
            declarations(cut, '.web-player-reconnecting__round')
        ).not.toContain('--player-reconnecting-words');
        expect(player.phone).not.toContain('--player-reconnecting-words');
    });

    it('takes « Revenir au direct » away while a channel is cut, its place kept (IDEE-46)', () => {
        const view = read(
            resolve(LIB, 'web-player-view/web-player-view.component.scss')
        );
        expect(
            declarations(
                view.outside,
                '.web-player-view--reconnecting .player-controls__live-badge--behind'
            )
        ).toBe('visibility: hidden;');
    });

    it('hides the error card in the mini, which says it in one line (3R-TEL-MINI-ERREUR-DEBORDE-F5)', () => {
        const mini = read(
            resolve(LIB, 'portal-inline-player/portal-inline-player-mini.scss')
        );
        expect(
            declarations(
                mini.phone,
                ':host(.portal-inline-player--mini) ::ng-deep app-playback-diagnostic-panel'
            )
        ).toContain('display: none');
        // Big, on the phone, the card stays: no other sheet of the player
        // hides it.
        expect(player.phone).not.toContain('app-playback-diagnostic-panel');
        // The mini's line: over the veil, never in the way of a touch.
        const line = read(
            resolve(
                LIB,
                'portal-inline-player/inline-player-mini.component.scss'
            )
        );
        const failure = declarations(line.phone, '.mini__failure');
        expect(failure).toContain('inset: 0');
        expect(failure).toContain('z-index: 1');
        expect(failure).toContain('pointer-events: none');
        // The error card's own yellow pill, smaller.
        const badge = declarations(line.phone, '.mini__failure-badge');
        expect(badge).toContain('color: #f2b34a');
        expect(badge).toContain('background: rgba(242, 179, 74, 0.14)');
        expect(badge).toContain('border-radius: 999px');
        expect(badge).not.toMatch(/border:/);
    });

    it('keeps the lock’s sheet inside the phone queries; its layer takes every touch over the player (3R-TEL-LECTEUR-VERROU)', () => {
        const lock = read(
            resolve(LIB, 'portal-inline-player/portal-inline-player-lock.scss')
        );
        expect(lock.horsTelephone).toEqual([]);
        const layer = declarations(lock.phone, '.player-shell__lock-layer');
        expect(layer).toContain('position: absolute');
        expect(layer).toContain('inset: 0');
        expect(layer).toContain('touch-action: none');
        // Above the player's stack (z 1) and the top row (z 2).
        expect(layer).toContain('z-index: 3');
        expect(
            declarations(
                player.phone,
                '.player-shell--phone .player-shell__viewport'
            )
        ).not.toContain('z-index');
        const hidden = declarations(
            lock.phone,
            '.player-shell--locked ::ng-deep app-player-controls'
        );
        expect(hidden).toContain('visibility: hidden');
        expect(
            declarations(
                lock.phone,
                '.player-shell--locked ::ng-deep app-series-playback-navigation-controls'
            )
        ).toContain('visibility: hidden');
        // The round, centred low (lecteur.html:105-106).
        const hint = declarations(lock.phone, '.player-shell__lock-hint');
        expect(hint).toContain('left: 50%');
        expect(hint).toContain('bottom: 12%');
        expect(hint).toContain('transform: translateX(-50%)');
        expect(hint).toContain('z-index: 4');
        const round = declarations(lock.phone, '.player-shell__lock-round');
        expect(round).toContain('width: 56px');
        expect(round).toContain('height: 56px');
        expect(round).toContain('border-radius: 50%');
        expect(round).toContain('pointer-events: auto');
    });

    it('covers the whole screen, black, without the PC header', () => {
        const shell = declarations(player.phone, '.player-shell--phone');
        expect(shell).toContain('position: fixed');
        expect(shell).toContain('inset: 0');
        expect(shell).toContain('background: #000');
        // Above Android's own bar; the mini has no such room to keep.
        expect(shell).toContain(
            'border-bottom: env(safe-area-inset-bottom, 0px) solid #000'
        );
        const mini = read(
            resolve(LIB, 'portal-inline-player/portal-inline-player-mini.scss')
        );
        expect(
            declarations(
                mini.phone,
                ':host(.portal-inline-player--mini) .player-shell--phone'
            )
        ).toContain('border-bottom: 0;');
        expect(
            declarations(
                player.phone,
                '.player-shell--phone .player-shell__header'
            )
        ).toContain('display: none');
        const stage = declarations(
            player.phone,
            '.player-shell--phone .player-shell__viewport'
        );
        expect(stage).toContain('height: 100%');
        expect(stage).toContain('max-height: none');
        expect(stage).toContain('aspect-ratio: auto');
    });

    it('draws ‹ as a 44 px round, the corner’s buttons at 44 px', () => {
        const back = declarations(player.phone, '.player-shell__phone-back');
        expect(back).toContain('width: 44px');
        expect(back).toContain('height: 44px');
        expect(back).toContain('border-radius: 50%');
        // No blur: over a film, it would be made again at each image.
        expect(back).toContain('background: rgba(20, 20, 28, 0.84)');
        expect(back).not.toContain('backdrop-filter');
        const copy = declarations(
            player.phone,
            '.player-shell__phone-corner > .mat-mdc-icon-button'
        );
        expect(copy).toContain('width: 44px');
        expect(copy).toContain('height: 44px');
        expect(
            declarations(
                player.phone,
                '.player-shell__phone-corner > app-vod-sources-chip'
            )
        ).toContain('height: 44px');
        expect(
            declarations(player.phone, '.player-shell__phone-corner')
        ).toContain('--mat-button-outlined-container-height: 44px');
    });

    it('puts the title under ‹ upright, beside it turned', () => {
        expect(
            declarations(player.upright, '.player-shell__phone-top')
        ).toContain('grid-template-areas: "back corner" "title title"');
        expect(
            declarations(player.turned, '.player-shell__phone-top')
        ).toContain('grid-template-areas: "back title corner"');
    });

    // 3R-TEL-ERREUR-LECTEUR-CHEVAUCHE-F5 (Hugo's capture, 10 Dec 2026 at
    // 02:00): ‹, the title and the corner lay over the error card's badge
    // and heading, and the badge was cut (« …PAS PRIS EN C… »).
    it('gives the top row its own place above the error card', () => {
        const shell = declarations(
            player.phone,
            '.player-shell--phone.player-shell--phone-diagnostic'
        );
        expect(shell).toContain('display: grid');
        expect(shell).toContain('grid-template-rows: auto minmax(0, 1fr)');
        // Not the PC's 16 px between its header and the stage.
        expect(shell).toContain('gap: 0');
        const row = declarations(
            player.phone,
            '.player-shell--phone-diagnostic > .player-shell__phone-top'
        );
        expect(row).toContain('position: relative');
        expect(row).toContain('grid-row: 1');
        expect(
            declarations(
                player.phone,
                '.player-shell--phone-diagnostic > .player-shell__viewport'
            )
        ).toContain('grid-row: 2');
        // Without the card, the row lies over the picture, as before.
        expect(
            declarations(player.phone, '.player-shell__phone-top')
        ).toContain('position: absolute');
    });

    it('lets the error card’s badge wrap on a phone; a narrow PC player keeps its one line', () => {
        const panel = read(
            resolve(
                LIB,
                'playback-diagnostic-panel/playback-diagnostic-panel.component.scss'
            )
        );
        expect(
            declarations(panel.phone, '.web-player-diagnostic__badge span')
        ).toBe('white-space: normal;');
        // A finger's height for every button of the card.
        for (const target of [
            '.web-player-diagnostic__player-pill',
            '.web-player-diagnostic__utility-button',
            '.web-player-diagnostic__details summary',
        ]) {
            const own = declarations(panel.phone, target);
            expect(own).toContain('min-height: 44px;');
        }
        // The two small ones, 4 px apart, answer over 48.
        const zone = '.web-player-diagnostic__details summary::after';
        expect(declarations(panel.phone, zone)).toContain('inset: -2px 0;');
        // The phone's rule comes after the 520 px one it outweighs.
        const css = compile(
            resolve(
                LIB,
                'playback-diagnostic-panel/playback-diagnostic-panel.component.scss'
            ),
            { loadPaths: [resolve(ROOT, 'node_modules')], quietDeps: true }
        ).css;
        const narrow = css.indexOf(
            '@container playback-diagnostic (max-width: 520px)'
        );
        const phone = css.indexOf(`@media ${UPRIGHT}`);
        expect(narrow).toBeGreaterThan(-1);
        expect(phone).toBeGreaterThan(narrow);
        // The PC: untouched, its 520 px one line still there.
        expect(panel.outside).toMatch(
            /@container playback-diagnostic \(max-width: 520px\)[\s\S]*?\.web-player-diagnostic__badge span \{\s*white-space: nowrap;\s*\}/
        );
    });

    it('sizes the controls’ buttons at 44 px, play larger', () => {
        for (const part of ['bar', 'corner']) {
            const button = declarations(
                controls.phone,
                `${HOST} .player-controls__${part} button[mat-icon-button]`
            );
            expect(button).toContain('width: 44px');
            expect(button).toContain('height: 44px');
            expect(button).toContain(
                '--mat-icon-button-state-layer-size: 44px'
            );
        }
        const play = declarations(
            controls.phone,
            `${HOST} .player-controls__play`
        );
        expect(play).toContain('width: 56px');
        expect(play).toContain('height: 56px');
        expect(
            declarations(controls.upright, `${HOST} .player-controls__play`)
        ).toContain('width: 64px');
    });

    it('moves the transport to the middle upright, keeps the PC row turned', () => {
        const upright = declarations(
            controls.upright,
            `${HOST} .player-controls__transport`
        );
        expect(upright).toContain('position: absolute');
        expect(upright).toContain('left: 50%');
        const turned = declarations(
            controls.turned,
            `${HOST} .player-controls__transport`
        );
        expect(turned).toContain('position: static');
        expect(turned).toContain('transform: none');
    });

    it('lifts the page over the shell’s bars only in the phone queries', () => {
        const styles = read('apps/web/src/styles.scss');
        expect(
            declarations(
                styles.phone,
                'app-workspace-shell:has(.player-shell--phone) .workspace-content'
            )
        ).toContain('z-index: 3');
        const elsewhere = [
            ...styles.outside.matchAll(/([^{}]+)\{([^{}]*)\}/g),
        ].filter(
            ([, selectors, body]) =>
                selectors.includes('workspace-content') &&
                body.includes('z-index')
        );
        expect(elsewhere).toEqual([]);
    });
});

/** A `window.matchMedia` that answers the phone's query only on a phone;
 * the listeners of that query land in `listeners`. */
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

@Component({
    selector: 'app-web-player-view',
    template: '',
})
class StubWebPlayerViewComponent {
    readonly playbackSessionKey = input<unknown>();
    readonly streamUrl = input<unknown>();
    readonly title = input<unknown>();
    readonly mediaTitle = input<unknown>();
    readonly upNext = input<unknown>();
    readonly playback = input<unknown>();
    readonly volume = input<unknown>();
    readonly startTime = input<unknown>();
    readonly seriesNavigation = input<unknown>();
    readonly alternativeSources = input<unknown>();
    readonly providerSilent = input(false);
    readonly alternativeSourceRequested = output<string>();
    readonly sourceCheckRequested = output<string>();
    readonly playbackFailed = output<unknown>();
    readonly timeUpdate = output<unknown>();
    readonly playbackEnded = output<void>();
    readonly previousEpisodeRequested = output<void>();
    readonly nextEpisodeRequested = output<void>();
}

const PLAYBACK: ResolvedPortalPlayback = {
    streamUrl: 'https://example.test/movie/7.mp4',
    title: 'Allen',
};

interface PlayerModules {
    PortalInlinePlayerComponent: typeof import('./portal-inline-player.component').PortalInlinePlayerComponent;
    WebPlayerViewComponent: typeof import('../web-player-view/web-player-view.component').WebPlayerViewComponent;
}

/**
 * The player's component tree, loaded once per block in a `beforeAll`, as
 * its sibling specs do (portal-inline-player-pause, -sources, -up-next…).
 * Loaded inside `mount`, the first test of a block paid for transforming the
 * whole tree against its own 15 s: with three jest runs side by side, the
 * first ‹ test ran out of time, and the test after it read its leftovers.
 * Loading is not what these tests check, so it gets a wider budget; a real
 * hang still fails.
 */
const LOAD_BUDGET_MS = 60_000;
async function loadPlayer(): Promise<PlayerModules> {
    const { PortalInlinePlayerComponent } =
        await import('./portal-inline-player.component');
    const { WebPlayerViewComponent } =
        await import('../web-player-view/web-player-view.component');
    return { PortalInlinePlayerComponent, WebPlayerViewComponent };
}

describe('the fiches’ player on a phone: ‹', () => {
    let fixture: ComponentFixture<PortalInlinePlayerComponentInstance>;
    let listeners: ((event: MediaQueryListEvent) => void)[];
    let player: PlayerModules;

    beforeAll(async () => {
        player = await loadPlayer();
    }, LOAD_BUDGET_MS);

    async function mount(
        matchMedia: typeof window.matchMedia | undefined
    ): Promise<HTMLElement> {
        setMatchMedia(matchMedia);
        const { PortalInlinePlayerComponent, WebPlayerViewComponent } = player;
        await TestBed.configureTestingModule({
            imports: [PortalInlinePlayerComponent, TranslateModule.forRoot()],
        })
            .overrideComponent(PortalInlinePlayerComponent, {
                remove: { imports: [WebPlayerViewComponent] },
                add: { imports: [StubWebPlayerViewComponent] },
            })
            .compileComponents();
        fixture = TestBed.createComponent(PortalInlinePlayerComponent);
        fixture.componentRef.setInput('playbackSessionKey', 'phone-session');
        fixture.componentRef.setInput('playback', PLAYBACK);
        fixture.detectChanges();
        return fixture.nativeElement as HTMLElement;
    }

    beforeEach(() => {
        listeners = [];
    });

    afterEach(async () => {
        // The player first, then its back lands while the mini player
        // still listens: its own count of backs (module-wide) ends at 0 —
        // else a phone player destroyed full leaves 1, and the back gesture
        // of a later test is taken for ours (3O-LOTS-OUTILS-JEST-C-9-SUITES-F2).
        fixture?.destroy();
        await historySettled();
        TestBed.resetTestingModule();
        delete (window as unknown as { matchMedia?: unknown }).matchMedia;
    });

    it('shrinks the player from ‹ on a phone into the mini, the PC header gone', async () => {
        const host = await mount(fakeMatchMedia(true, listeners));
        const closed = jest.fn();
        fixture.componentInstance.closed.subscribe(closed);

        const shell = host.querySelector('.player-shell');
        expect(shell?.classList.contains('player-shell--phone')).toBe(true);
        expect(host.querySelector('.player-shell__header')).toBeNull();
        expect(
            host.querySelector('.player-shell__phone-title-primary')
                ?.textContent
        ).toContain('Allen');
        const back = host.querySelector<HTMLButtonElement>(
            '[data-testid="inline-player-phone-back"]'
        );
        expect(back).not.toBeNull();
        expect(
            host.querySelector(
                '.player-shell__phone-corner [aria-label="PORTALS.COPY_STREAM_URL"]'
            )
        ).not.toBeNull();

        back?.click();
        fixture.detectChanges();
        expect(closed).not.toHaveBeenCalled();
        expect(host.classList).toContain('portal-inline-player--mini');
        expect(host.parentElement?.classList).toContain('mini-parking');
        expect(
            host.querySelector('[data-testid="mini-player"]')
        ).not.toBeNull();
        expect(host.querySelector('app-inline-player-mini')).not.toBeNull();
        // The mini shows the picture alone: no top row, no PC header.
        expect(
            host.querySelector('[data-testid="inline-player-phone-back"]')
        ).toBeNull();
        expect(host.querySelector('.player-shell__header')).toBeNull();
        await historySettled();
    });

    it('in the mini, a film that failed: one short line, no pause nor ±10 s (3R-TEL-MINI-ERREUR-DEBORDE-F5)', async () => {
        const host = await mount(fakeMatchMedia(true, listeners));
        const card = document.createElement('app-playback-diagnostic-panel');
        host.querySelector('app-web-player-view')?.appendChild(card);
        await Promise.resolve();
        fixture.detectChanges();
        host.querySelector<HTMLButtonElement>(
            '[data-testid="inline-player-phone-back"]'
        )?.click();
        fixture.detectChanges();

        expect(host.classList).toContain('portal-inline-player--mini');
        expect(
            host.querySelector('[data-testid="mini-failure"]')?.textContent
        ).toContain('PLAYBACK_DIAGNOSTICS.MINI_FAILURE');
        // The card stays in the player, for « en grand » (the sheet hides it).
        expect(host.querySelector('app-playback-diagnostic-panel')).toBe(card);
        const mini = host.querySelector<HTMLElement>('app-inline-player-mini');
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
        expect(
            host.querySelector('[data-testid="mini-expand"]')
        ).not.toBeNull();
        expect(host.querySelector('[data-testid="mini-toggle"]')).toBeNull();
        expect(host.querySelector('[data-testid="mini-back-10"]')).toBeNull();

        card.remove();
        await Promise.resolve();
        fixture.detectChanges();
        expect(host.querySelector('[data-testid="mini-failure"]')).toBeNull();
        expect(
            host.querySelector('[data-testid="mini-toggle"]')
        ).not.toBeNull();
        await historySettled();
    });

    it('closes the player from its PC « Fermer », never into a mini', async () => {
        const host = await mount(fakeMatchMedia(false, listeners));
        const closed = jest.fn();
        fixture.componentInstance.closed.subscribe(closed);
        host.querySelector<HTMLButtonElement>(
            '.player-shell__header button[mat-flat-button]'
        )?.click();
        fixture.detectChanges();
        expect(closed).toHaveBeenCalledTimes(1);
        expect(host.classList).not.toContain('portal-inline-player--mini');
        expect(document.querySelector('.mini-parking *')).toBeNull();
    });

    it("shrinks on the phone's back gesture while big, the same <video> ten times over", async () => {
        const host = await mount(fakeMatchMedia(true, listeners));
        const closed = jest.fn();
        fixture.componentInstance.closed.subscribe(closed);
        const video = host
            .querySelector('app-web-player-view')
            ?.appendChild(document.createElement('video'));
        // Paused (jsdom never plays): the mini keeps its buttons shown.
        video?.dispatchEvent(new Event('pause'));
        const home = host.parentElement;

        const popped = new Promise((resolve) =>
            window.addEventListener('popstate', resolve, { once: true })
        );
        history.back();
        await popped;
        fixture.detectChanges();
        expect(host.classList).toContain('portal-inline-player--mini');
        expect(document.querySelector('.mini-parking video')).toBe(video);

        for (let turn = 0; turn < 10; turn += 1) {
            host.querySelector<HTMLButtonElement>(
                '[data-testid="mini-expand"]'
            )?.click();
            fixture.detectChanges();
            expect(host.classList).not.toContain('portal-inline-player--mini');
            expect(host.parentElement).toBe(home);
            await historySettled();
            host.querySelector<HTMLButtonElement>(
                '[data-testid="inline-player-phone-back"]'
            )?.click();
            fixture.detectChanges();
            expect(document.querySelector('.mini-parking video')).toBe(video);
            expect(document.querySelectorAll('video')).toHaveLength(1);
            await historySettled();
        }
        expect(closed).not.toHaveBeenCalled();
    });

    it('has no ‹ on the PC: no phone query, or none that matches; its link is copied, and said so, within the click', async () => {
        let host = await mount(undefined);
        expect(
            host.querySelector('[data-testid="inline-player-phone-back"]')
        ).toBeNull();
        expect(host.querySelector('.player-shell--phone')).toBeNull();
        // 5-GESTES-F1: neither the base nor the provider is asked for it.
        const copy = jest
            .spyOn(TestBed.inject(Clipboard), 'copy')
            .mockReturnValue(true);
        const said = jest.fn();
        fixture.componentInstance.streamUrlCopied.subscribe(said);
        host.querySelector<HTMLButtonElement>(
            '.player-shell__actions [aria-label="PORTALS.COPY_STREAM_URL"]'
        )?.click();
        expect(copy.mock.calls).toEqual([[PLAYBACK.streamUrl]]);
        expect(said).toHaveBeenCalledTimes(1);
        fixture.destroy();
        TestBed.resetTestingModule();

        host = await mount(fakeMatchMedia(false));
        expect(
            host.querySelector('[data-testid="inline-player-phone-back"]')
        ).toBeNull();
        expect(host.querySelector('.player-shell__header')).not.toBeNull();
    });

    it('asks only the phone’s two queries, never the tablet’s', async () => {
        const asked: string[] = [];
        const phone = fakeMatchMedia(true, listeners);
        await mount((query: string) => {
            asked.push(query);
            return phone(query);
        });
        expect(asked).toContain(INLINE_PLAYER_PHONE_MEDIA);
        expect(asked).not.toContain('(hover: none) and (pointer: coarse)');
        expect(INLINE_PLAYER_PHONE_MEDIA).toBe(
            '(hover: none) and (pointer: coarse) and (max-width: 699px), ' +
                '(hover: none) and (pointer: coarse) and (max-height: 499px)'
        );
    });

    it('drops back to the PC layout when the query stops matching', async () => {
        const host = await mount(fakeMatchMedia(true, listeners));
        expect(listeners.length).toBe(1);
        listeners[0]({ matches: false } as MediaQueryListEvent);
        fixture.detectChanges();
        expect(
            host.querySelector('[data-testid="inline-player-phone-back"]')
        ).toBeNull();
        expect(host.querySelector('.player-shell__header')).not.toBeNull();
    });
});

describe('the fiches’ player on a phone: the lock (3R-TEL-LECTEUR-VERROU)', () => {
    let fixture: ComponentFixture<PortalInlinePlayerComponentInstance>;
    let listeners: ((event: MediaQueryListEvent) => void)[];
    /** What the controls would do on the surface: pause, show themselves. */
    let paused: jest.Mock;
    let shown: jest.Mock;
    let host: HTMLElement;
    let player: PlayerModules;

    beforeAll(async () => {
        player = await loadPlayer();
    }, LOAD_BUDGET_MS);

    async function mount(onPhone: boolean): Promise<void> {
        setMatchMedia(fakeMatchMedia(onPhone, listeners));
        const { PortalInlinePlayerComponent, WebPlayerViewComponent } = player;
        await TestBed.configureTestingModule({
            imports: [PortalInlinePlayerComponent, TranslateModule.forRoot()],
        })
            .overrideComponent(PortalInlinePlayerComponent, {
                remove: { imports: [WebPlayerViewComponent] },
                add: { imports: [StubWebPlayerViewComponent] },
            })
            .compileComponents();
        fixture = TestBed.createComponent(PortalInlinePlayerComponent);
        fixture.componentRef.setInput('playbackSessionKey', 'lock-session');
        fixture.componentRef.setInput('playback', PLAYBACK);
        fixture.detectChanges();
        host = fixture.nativeElement as HTMLElement;
        // The controls' surface (`ControlsSurface`): a click pauses, a
        // pointer that is not a touch shows the controls, as theirs do.
        const surface = document.createElement('div');
        surface.className = 'html-video-player-shell';
        surface.addEventListener('click', paused);
        surface.addEventListener('pointerdown', shown);
        surface.addEventListener('pointermove', (event) => {
            if ((event as PointerEvent).pointerType !== 'touch') {
                shown(event);
            }
        });
        host.querySelector('app-web-player-view')?.appendChild(surface);
    }

    const q = (selector: string) => host.querySelector<HTMLElement>(selector);
    const lockButton = () => q('[data-testid="inline-player-lock"]');
    const layer = () => q('[data-testid="inline-player-lock-layer"]');
    const round = () => q('[data-testid="inline-player-unlock"]');
    const locked = () =>
        q('.player-shell')?.classList.contains('player-shell--locked') === true;

    /** Where a finger lands on the picture: the topmost of the player's
     * layers — the lock's when it is there (z 3), else the surface. */
    const underFinger = () => layer() ?? q('.html-video-player-shell');

    /** A finger's tap: down, up, then the click it completes into. */
    function tap(target: HTMLElement | null): void {
        for (const type of ['pointerdown', 'touchstart', 'pointerup']) {
            target?.dispatchEvent(
                new Event(type, { bubbles: true, cancelable: true })
            );
        }
        target?.dispatchEvent(
            new MouseEvent('click', { bubbles: true, cancelable: true })
        );
        fixture.detectChanges();
    }

    function lockNow(): void {
        lockButton()?.click();
        fixture.detectChanges();
    }

    beforeEach(() => {
        listeners = [];
        paused = jest.fn();
        shown = jest.fn();
    });

    afterEach(async () => {
        jest.useRealTimers();
        // As above: the back lands before the mini player stops listening.
        fixture?.destroy();
        await historySettled();
        TestBed.resetTestingModule();
        delete (window as unknown as { matchMedia?: unknown }).matchMedia;
    });

    it('puts the lock in the corner, last — right before the controls’ own corner', async () => {
        await mount(true);
        const corner = q('.player-shell__phone-corner');
        expect(lockButton()).not.toBeNull();
        expect(corner?.lastElementChild).toBe(lockButton());
        expect(lockButton()?.getAttribute('aria-label')).toBe(
            'PORTALS.INLINE_PLAYER_LOCK.LOCK'
        );
        // The previous channel is the controls' (their corner): the row's
        // corner steps left of it, its last button beside it.
        const controlsCorner = document.createElement('div');
        controlsCorner.className = 'player-controls__corner';
        controlsCorner.appendChild(document.createElement('button'));
        q('app-web-player-view')?.appendChild(controlsCorner);
        await Promise.resolve();
        fixture.detectChanges();
        expect(
            q('.player-shell__phone-top')?.style.getPropertyValue(
                '--controls-corner-buttons'
            )
        ).toBe('1');
        expect(locked()).toBe(false);
        expect(layer()).toBeNull();
    });

    it('has no lock on the PC', async () => {
        await mount(false);
        expect(lockButton()).toBeNull();
        expect(q('[aria-label="PORTALS.INLINE_PLAYER_LOCK.LOCK"]')).toBeNull();
        expect(layer()).toBeNull();
        expect(locked()).toBe(false);
    });

    // 3R-TEL-ERREUR-LECTEUR-CHEVAUCHE-F5: the top row over the error card.
    const roomy = () =>
        q('.player-shell')?.classList.contains(
            'player-shell--phone-diagnostic'
        ) === true;

    async function cardComes(): Promise<HTMLElement> {
        const card = document.createElement('app-playback-diagnostic-panel');
        q('app-web-player-view')?.appendChild(card);
        await Promise.resolve();
        fixture.detectChanges();
        return card;
    }

    it('makes room for the top row while the error card is up, and only then', async () => {
        await mount(true);
        expect(roomy()).toBe(false);
        const card = await cardComes();
        expect(roomy()).toBe(true);
        // The row stays, with ‹ and the title, above the card.
        expect(q('[data-testid="inline-player-phone-back"]')).not.toBeNull();
        expect(q('.player-shell__phone-title-primary')).not.toBeNull();
        card.remove();
        await Promise.resolve();
        fixture.detectChanges();
        expect(roomy()).toBe(false);
    });

    it('makes no room in the mini: it has no top row', async () => {
        await mount(true);
        await cardComes();
        expect(roomy()).toBe(true);
        q('[data-testid="inline-player-phone-back"]')?.click();
        fixture.detectChanges();
        expect(q('[data-testid="mini-player"]')).not.toBeNull();
        expect(q('.player-shell__phone-top')).toBeNull();
        expect(roomy()).toBe(false);
    });

    it('makes no room on the PC', async () => {
        await mount(false);
        await cardComes();
        expect(q('.player-shell__header')).not.toBeNull();
        expect(roomy()).toBe(false);
    });

    it('locks: no top row, and a tap or a swipe on the picture neither pauses nor shows the controls', async () => {
        await mount(true);
        tap(underFinger());
        // Unlocked, the tap reaches the surface (the guard of this test).
        expect(paused).toHaveBeenCalledTimes(1);
        paused.mockClear();
        shown.mockClear();

        lockNow();
        expect(locked()).toBe(true);
        expect(q('.player-shell__phone-top')).toBeNull();
        expect(q('[data-testid="inline-player-phone-back"]')).toBeNull();

        const outside = jest.fn();
        document.addEventListener('pointerdown', outside);
        document.addEventListener('touchmove', outside);
        tap(underFinger());
        const swipe = new Event('touchmove', {
            bubbles: true,
            cancelable: true,
        });
        underFinger()?.dispatchEvent(swipe);
        underFinger()?.dispatchEvent(
            new MouseEvent('dblclick', { bubbles: true, cancelable: true })
        );
        document.removeEventListener('pointerdown', outside);
        document.removeEventListener('touchmove', outside);

        expect(paused).not.toHaveBeenCalled();
        expect(shown).not.toHaveBeenCalled();
        expect(outside).not.toHaveBeenCalled();
        expect(swipe.defaultPrevented).toBe(true);
        expect(locked()).toBe(true);
        expect(layer()).not.toBeNull();
    });

    it('a touch shows the round 3 s: still at 2 999 ms, gone at 3 000 ms; a 2nd at 2 000 ms keeps it to 5 000 ms', async () => {
        await mount(true);
        lockNow();
        jest.useFakeTimers();
        expect(round()).toBeNull();

        tap(underFinger());
        expect(round()?.getAttribute('aria-label')).toBe(
            'PORTALS.INLINE_PLAYER_LOCK.UNLOCK'
        );
        expect(q('.player-shell__lock-word')?.textContent).toContain(
            'PORTALS.INLINE_PLAYER_LOCK.LOCKED'
        );
        expect(q('.player-shell__lock-help')?.textContent).toContain(
            'PORTALS.INLINE_PLAYER_LOCK.HINT'
        );
        jest.advanceTimersByTime(2999);
        fixture.detectChanges();
        expect(round()).not.toBeNull();
        jest.advanceTimersByTime(1);
        fixture.detectChanges();
        expect(round()).toBeNull();

        tap(underFinger());
        jest.advanceTimersByTime(2000);
        tap(underFinger());
        jest.advanceTimersByTime(2999);
        fixture.detectChanges();
        expect(round()).not.toBeNull();
        jest.advanceTimersByTime(1);
        fixture.detectChanges();
        expect(round()).toBeNull();
        expect(locked()).toBe(true);
        expect(paused).not.toHaveBeenCalled();
    });

    it('the round unlocks: the top row back, the controls shown, a tap pauses again', async () => {
        await mount(true);
        for (let turn = 0; turn < 3; turn += 1) {
            lockNow();
            tap(underFinger());
            shown.mockClear();
            round()?.click();
            fixture.detectChanges();
            expect(locked()).toBe(false);
            expect(layer()).toBeNull();
            expect(round()).toBeNull();
            expect(
                q('[data-testid="inline-player-phone-back"]')
            ).not.toBeNull();
            expect(shown).toHaveBeenCalledTimes(1);
        }
        tap(underFinger());
        expect(paused).toHaveBeenCalledTimes(1);
    });

    it('falls in the mini (the back gesture); made big again, it is not locked', async () => {
        await mount(true);
        lockNow();
        // What the back gesture's `popstate` calls (mini-player.service.ts,
        // `onPopState`): jsdom's history, shared by every test of this
        // file, is not this test's to rely on.
        const { MiniPlayerService } = await import('./mini-player.service');
        const mini = TestBed.inject(MiniPlayerService);
        expect(mini.shrink(true)).toBe(true);
        fixture.detectChanges();
        expect(host.classList).toContain('portal-inline-player--mini');
        expect(locked()).toBe(false);
        expect(layer()).toBeNull();
        expect(lockButton()).toBeNull();

        // « En grand » (the mini's own button, `mini-expand`).
        mini.expand();
        fixture.detectChanges();
        expect(host.classList).not.toContain('portal-inline-player--mini');
        expect(locked()).toBe(false);
        expect(layer()).toBeNull();
        expect(lockButton()).not.toBeNull();
        await historySettled();
    });

    // 3R-TEL-CADENAS-BOUTONS-F5 (Hugo, 8 Dec 2026 at 14:35: « les boutons
    // en bas ils ne sont pas verrouillés alors que le but du cadenas c'est
    // de tout verrouiller »): the back gesture's `popstate` reaches the mini
    // player's own listener, the one that acts (mini-player.service.ts,
    // `onPopState`); a made-up one, as jsdom's history is shared here.
    it('locked, the back gesture shows the round and stays big and locked; unlocked, it goes small as before', async () => {
        await mount(true);
        const back = () => {
            window.dispatchEvent(
                new PopStateEvent('popstate', { state: null })
            );
            fixture.detectChanges();
        };
        lockNow();
        for (let turn = 0; turn < 2; turn += 1) {
            back();
            expect(host.classList).not.toContain('portal-inline-player--mini');
            expect(locked()).toBe(true);
            expect(round()).not.toBeNull();
        }

        round()?.click();
        fixture.detectChanges();
        expect(locked()).toBe(false);
        back();
        expect(host.classList).toContain('portal-inline-player--mini');
        await historySettled();
    });

    it('falls when the player closes; reopened, it is not locked', async () => {
        await mount(true);
        lockNow();
        fixture.componentRef.setInput('playback', null);
        fixture.detectChanges();
        expect(q('.player-shell')).toBeNull();
        fixture.componentRef.setInput('playback', PLAYBACK);
        fixture.detectChanges();
        expect(q('.player-shell')).not.toBeNull();
        expect(locked()).toBe(false);
        expect(layer()).toBeNull();
        // The closed player's back lands now, the reopened one full again
        // (its entry back): the next back, at the end, has one to take.
        await historySettled();
    });

    it('falls on the error card, which stays touchable, and offers no lock while it shows', async () => {
        await mount(true);
        lockNow();
        const card = document.createElement('app-playback-diagnostic-panel');
        q('app-web-player-view')?.appendChild(card);
        await Promise.resolve();
        fixture.detectChanges();
        expect(locked()).toBe(false);
        expect(layer()).toBeNull();
        expect(q('[data-testid="inline-player-phone-back"]')).not.toBeNull();
        expect(lockButton()).toBeNull();

        card.remove();
        await Promise.resolve();
        fixture.detectChanges();
        expect(lockButton()).not.toBeNull();
        expect(locked()).toBe(false);
    });

    it('stays locked when the phone turns and when the next episode starts', async () => {
        await mount(true);
        lockNow();
        listeners[0]({ matches: true } as MediaQueryListEvent);
        fixture.componentRef.setInput('playback', {
            streamUrl: 'https://example.test/series/8.mp4',
            title: 'Allen 2',
        });
        fixture.detectChanges();
        expect(locked()).toBe(true);
        expect(layer()).not.toBeNull();
    });

    it('falls when the phone layout goes (the query stops matching)', async () => {
        await mount(true);
        lockNow();
        listeners[0]({ matches: false } as MediaQueryListEvent);
        fixture.detectChanges();
        expect(locked()).toBe(false);
        expect(layer()).toBeNull();
        expect(q('.player-shell__header')).not.toBeNull();
    });

    it('stops the round’s timer with the player (its own clearTimeout)', async () => {
        await mount(true);
        lockNow();
        jest.useFakeTimers();
        const before = jest.getTimerCount();
        const started = jest.spyOn(globalThis, 'setTimeout');
        tap(underFinger());
        expect(jest.getTimerCount()).toBe(before + 1);
        const roundCall = started.mock.calls.findIndex(([, ms]) => ms === 3000);
        expect(roundCall).toBeGreaterThanOrEqual(0);
        const timer = started.mock.results[roundCall]?.value;
        const cleared = jest.spyOn(globalThis, 'clearTimeout');
        fixture.destroy();
        expect(cleared).toHaveBeenCalledWith(timer);
        started.mockRestore();
        cleared.mockRestore();
        // Its back (the full entry) went on the fake clock: jsdom's two 0 ms
        // turns, run while the mini player still listens.
        jest.runOnlyPendingTimers();
        jest.runOnlyPendingTimers();
    });
});

describe('the phone’s top row follows the controls', () => {
    function controls(barClass: string | null, cornerButtons = 1): HTMLElement {
        const root = document.createElement('div');
        if (barClass !== null) {
            const bar = document.createElement('div');
            bar.className = barClass;
            root.appendChild(bar);
        }
        if (cornerButtons > 0) {
            const corner = document.createElement('div');
            corner.className = 'player-controls__corner';
            for (let i = 0; i < cornerButtons; i++) {
                corner.appendChild(document.createElement('button'));
            }
            root.appendChild(corner);
        }
        return root;
    }

    it('shows with the dock, hides with it', () => {
        expect(
            readPhoneChrome(
                controls('player-controls__bar player-controls__bar--visible')
            )
        ).toEqual({
            visible: true,
            cornerButtons: 1,
            diagnostic: false,
        });
        expect(readPhoneChrome(controls('player-controls__bar')).visible).toBe(
            false
        );
    });

    it('stays shown with no dock (loading) and on the error card', () => {
        expect(readPhoneChrome(controls(null, 0))).toEqual({
            visible: true,
            cornerButtons: 0,
            diagnostic: false,
        });
        const root = controls('player-controls__bar');
        expect(readPhoneChrome(root).diagnostic).toBe(false);
        root.appendChild(
            document.createElement('app-playback-diagnostic-panel')
        );
        expect(readPhoneChrome(root).visible).toBe(true);
        // 3R-TEL-ERREUR-LECTEUR-CHEVAUCHE-F5: the card, said.
        expect(readPhoneChrome(root).diagnostic).toBe(true);
    });

    it('follows the error card coming and going (3R-TEL-ERREUR-LECTEUR-CHEVAUCHE-F5)', async () => {
        const phone = new InlinePlayerPhone();
        const root = controls('player-controls__bar');
        const stop = phone.watch(root);
        expect(phone.chrome().diagnostic).toBe(false);
        const card = document.createElement('app-playback-diagnostic-panel');
        root.appendChild(card);
        await Promise.resolve();
        expect(phone.chrome().diagnostic).toBe(true);
        card.remove();
        await Promise.resolve();
        expect(phone.chrome().diagnostic).toBe(false);
        root.appendChild(card);
        await Promise.resolve();
        stop();
        // Stopped: back to the shown row, no card.
        expect(phone.chrome().diagnostic).toBe(false);
        phone.dispose();
    });

    it('follows a class change, and stops when told', async () => {
        const phone = new InlinePlayerPhone();
        const root = controls('player-controls__bar');
        const stop = phone.watch(root);
        expect(phone.chrome().visible).toBe(false);

        root.querySelector('.player-controls__bar')?.classList.add(
            'player-controls__bar--visible'
        );
        await Promise.resolve();
        expect(phone.chrome().visible).toBe(true);

        stop();
        root.querySelector('.player-controls__bar')?.classList.remove(
            'player-controls__bar--visible'
        );
        await Promise.resolve();
        expect(phone.chrome().visible).toBe(true);
        phone.dispose();
    });
});
