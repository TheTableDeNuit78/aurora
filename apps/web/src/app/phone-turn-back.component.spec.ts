import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { ViewEncapsulation } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatIconTestingModule } from '@angular/material/icon/testing';
import { TranslateModule } from '@ngx-translate/core';
import { TOUCH_PHONE_LANDSCAPE_MEDIA } from '@iptvnator/workspace/shell/util';
import { PhoneTurnBackComponent } from './phone-turn-back.component';

// 3R-TEL-VERTICAL-F5 (Hugo, 8 Dec 2026 at 13:04: « pour le téléphone,
// faudrait verrouiller qu'il soit en vertical, pas d'horizontal, sauf pour le
// lecteur » ; C411 B, C472 1): a phone turned on its side is asked to stand
// up again — a veil over the whole app, under the turned phone's query alone;
// the phone's big player hides it. Fetched by a phone only: none of it in the
// start's bytes. Its sheet compiled from the real file, from the workspace
// root, as `styles.phone-scrollbar.spec.ts`.
const ROOT = process.cwd();
const { compile } = createRequire(
    resolve(ROOT, 'node_modules/@angular/build/package.json')
)('sass') as {
    compile(
        path: string,
        options: { loadPaths: string[]; quietDeps: boolean }
    ): { css: string };
};

const css = compile(
    resolve(ROOT, 'apps/web/src/app/phone-turn-back.component.scss'),
    { loadPaths: [resolve(ROOT, 'node_modules')], quietDeps: true }
)
    .css.replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\s+/g, ' ');

/** The bodies of the `@media` blocks written for `query`, and the rest. */
function split(query: string): { inside: string; outside: string } {
    const head = `@media ${query} {`;
    let inside = '';
    let outside = '';
    let at = 0;
    for (;;) {
        const start = css.indexOf(head, at);
        if (start < 0) break;
        let depth = 0;
        let end = start + head.length - 1;
        for (; end < css.length; end++) {
            if (css[end] === '{') depth++;
            if (css[end] === '}' && --depth === 0) break;
        }
        outside += css.slice(at, start);
        inside += css.slice(start + head.length, end);
        at = end + 1;
    }
    return { inside, outside: outside + css.slice(at) };
}

describe('PhoneTurnBackComponent — a turned phone asked to stand up again', () => {
    const { inside, outside } = split(TOUCH_PHONE_LANDSCAPE_MEDIA);

    it('hides itself everywhere out of the turned phone’s query', () => {
        expect(outside).toMatch(
            /(^|\})\s*app-phone-turn-back\s*\{\s*display:\s*none;?\s*\}/
        );
        expect(outside).not.toMatch(/display:\s*grid/);
        expect(inside).not.toBe('');
    });

    it('covers the whole app, opaque, above the drawer (951) and the dialogs (1000)', () => {
        const veil =
            /(?:^|\})\s*app-phone-turn-back\s*\{([^}]*)\}/.exec(inside)?.[1] ??
            '';
        for (const rule of [
            'position: fixed',
            'inset: 0',
            'z-index: 1001',
            'display: grid',
            'background-color: var(--app-shell-bg, var(--mat-sys-surface))',
        ]) {
            expect(veil).toContain(rule);
        }
    });

    it('hides itself under the phone’s big player, not under its mini, out of any query', () => {
        // « sauf pour le lecteur »: a film lies down with the phone.
        const rule =
            /app-root:has\(\s*app-portal-inline-player:not\(\.portal-inline-player--mini\)\s+\.player-shell--phone\s*\)\s+app-phone-turn-back\s*\{\s*display:\s*none;?\s*\}/;
        expect(outside).toMatch(rule);
        expect(inside).not.toMatch(/app-root:has/);
    });

    it('hides itself under Direct’s big player too, not under its mini (3R-TEL-LECTEUR-DIRECT-F5)', () => {
        // A channel lies down with the phone as a film does.
        const rule =
            /app-root:has\(\s*\.live-player-phone:not\(\.live-player-phone--mini\)\s*\)\s+app-phone-turn-back\s*\{\s*display:\s*none;?\s*\}/;
        expect(outside).toMatch(rule);
    });

    it('is not encapsulated: its :has() kept as written, its sheet in its own chunk', () => {
        const def = (
            PhoneTurnBackComponent as unknown as {
                ɵcmp: { encapsulation: ViewEncapsulation };
            }
        ).ɵcmp;
        expect(def.encapsulation).toBe(ViewEncapsulation.None);
        expect(css).not.toMatch(/:host/);
    });

    it('sits at the app’s root, out of any @if, fetched by a phone alone: every screen, the start and the PC’s sign-in page too', () => {
        const html = readFileSync(
            resolve(ROOT, 'apps/web/src/app/app.component.html'),
            'utf8'
        ).trim();
        expect(html).toMatch(
            /\n@defer \(when isPhone\) \{\s*<app-phone-turn-back \/>\s*\}$/
        );
        expect(html.match(/<app-phone-turn-back/g)).toHaveLength(1);
        const ts = readFileSync(
            resolve(ROOT, 'apps/web/src/app/app.component.ts'),
            'utf8'
        );
        expect(ts).toMatch(/readonly isPhone = isTouchPhoneAnyWay\(\);/);
    });

    it('stays out of the start’s global sheet', () => {
        const global = readFileSync(
            resolve(ROOT, 'apps/web/src/styles.scss'),
            'utf8'
        );
        expect(global).not.toMatch(/app-phone-turn-back/);
    });

    it('turns its phone once, lying then standing', () => {
        expect(inside).toMatch(
            /\.phone-turn-back__icon\s*\{[^}]*animation:\s*phone-turn-back 600ms/
        );
        expect(css).toMatch(
            /@keyframes phone-turn-back\s*\{\s*from\s*\{\s*rotate:\s*-90deg;?\s*\}\s*to\s*\{\s*rotate:\s*0deg;?\s*\}/
        );
    });

    it('never shows in the phone app, which keeps the phone upright itself', async () => {
        const page = globalThis as { AuroraPhone?: unknown };
        await TestBed.configureTestingModule({
            imports: [
                PhoneTurnBackComponent,
                TranslateModule.forRoot(),
                MatIconTestingModule,
            ],
        }).compileComponents();
        const display = () => {
            const fixture = TestBed.createComponent(PhoneTurnBackComponent);
            fixture.detectChanges();
            return (fixture.nativeElement as HTMLElement).style.display;
        };
        // A browser: the sheet alone decides, above.
        expect(display()).toBe('');
        page.AuroraPhone = { tell: jest.fn() };
        try {
            expect(display()).toBe('none');
        } finally {
            delete page.AuroraPhone;
        }
    });

    it('says its two lines under the phone icon, hidden from screen readers', async () => {
        // The real `mat-icon` over Material's fake registry (no request for
        // the SVG): a stand-in `mat-icon` broke the app's selector prefix
        // rule (`nx lint web`, 10 Dec 2026 at 14:20).
        await TestBed.configureTestingModule({
            imports: [
                PhoneTurnBackComponent,
                TranslateModule.forRoot(),
                MatIconTestingModule,
            ],
        }).compileComponents();
        const fixture = TestBed.createComponent(PhoneTurnBackComponent);
        fixture.detectChanges();
        const host = fixture.nativeElement as HTMLElement;

        expect(host.getAttribute('aria-hidden')).toBe('true');
        expect(
            host.querySelector('mat-icon.phone-turn-back__icon')
        ).not.toBeNull();
        expect(fixture.debugElement.children[0].componentInstance.svgIcon).toBe(
            'smartphone'
        );
        // No translations loaded: the keys themselves.
        expect(
            [...host.querySelectorAll('p')].map((p) => [
                p.className,
                p.textContent?.trim(),
            ])
        ).toEqual([
            ['phone-turn-back__title', 'LAYOUT.TURN_PHONE_BACK_TITLE'],
            ['phone-turn-back__text', 'LAYOUT.TURN_PHONE_BACK_TEXT'],
        ]);
    });
});
