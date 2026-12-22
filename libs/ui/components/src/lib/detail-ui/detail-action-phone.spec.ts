import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { TmdbRuntimeService } from '@iptvnator/services';
import { DetailActionButtonComponent } from './detail-action-button.component';
import { VodMoreMenuComponent } from './vod-more-menu.component';
import type { VodMoreMenuSection } from './vod-more-menu.model';
import { LazyMatDialog } from '../lazy-dialog/lazy-mat-dialog';

// The sheet's buttons on a phone held upright (Hugo, 7 Dec 2026 at 19:53,
// #2170: « fait les autres ecrans de telephone »): « Lire » pink across the
// width, the others 46 px rounds with their name under them, the « ⋯ » last
// with « Plus » under it. Only inside the shell's phone query
// (`TOUCH_PHONE_MEDIA`); the host says which button is the primary, so the
// sheet's row can give it the whole width.
const ROOT = process.cwd();
const DETAIL_UI = 'libs/ui/components/src/lib/detail-ui';
const { compile } = createRequire(
    resolve(ROOT, 'node_modules/@angular/build/package.json')
)('sass') as {
    compile(
        path: string,
        options: { loadPaths: string[]; quietDeps: boolean }
    ): { css: string };
};

/** The shell's `TOUCH_PHONE_MEDIA`, as Sass writes it. */
const PHONE_MEDIA =
    /@media\s*\(hover:\s*none\)\s*and\s*\(pointer:\s*coarse\)\s*and\s*\(max-width:\s*699px\)\s*\{/g;

/** The text of every phone block of a compiled sheet, by balanced braces. */
function phoneText(css: string): string {
    let text = '';
    for (const match of css.matchAll(PHONE_MEDIA)) {
        let depth = 1;
        let end = (match.index ?? 0) + match[0].length;
        for (; end < css.length && depth > 0; end++) {
            if (css[end] === '{') depth++;
            if (css[end] === '}') depth--;
        }
        text += css.slice((match.index ?? 0) + match[0].length, end - 1);
    }
    return text.replace(/\s+/g, ' ');
}

const sheet = (file: string) =>
    compile(resolve(ROOT, DETAIL_UI, file), {
        loadPaths: [resolve(ROOT, 'node_modules')],
        quietDeps: true,
    }).css.replace(/\/\*[\s\S]*?\*\//g, '');

const SECTIONS: VodMoreMenuSection[] = [
    { items: [{ id: 'copy', labelKey: 'COPY', testId: 'menu-copy' }] },
];

describe('the sheet’s buttons on a phone held upright', () => {
    const b = sheet('detail-action-button.component.scss');
    const m = sheet('vod-more-menu.component.scss');

    it('draws the others as 46 px rounds and « Lire » pink', () => {
        expect(phoneText(b)).toContain('width: 46px;');
        expect(phoneText(b)).toContain('height: 46px;');
        expect(phoneText(b)).toContain('border-radius: 50%;');
        expect(phoneText(b)).toContain(
            'linear-gradient(135deg, #f7b0dc 0%, #ec92d2 55%, #d39cf7 100%)'
        );
        expect(phoneText(m)).toContain('width: 46px;');
    });

    it('says on the host which button is the primary', async () => {
        await TestBed.configureTestingModule({
            imports: [DetailActionButtonComponent],
        }).compileComponents();
        const primary = TestBed.createComponent(DetailActionButtonComponent);
        primary.componentRef.setInput('label', 'Lire');
        primary.detectChanges();
        const secondary = TestBed.createComponent(DetailActionButtonComponent);
        secondary.componentRef.setInput('label', 'Favoris');
        secondary.componentRef.setInput('variant', 'secondary');
        secondary.detectChanges();
        const buttonHost = primary.nativeElement as HTMLElement;
        const secondaryHost = secondary.nativeElement as HTMLElement;

        expect(buttonHost.getAttribute('data-variant')).toBe('primary');
        expect(secondaryHost.getAttribute('data-variant')).toBe('secondary');
    });

    it('names the « ⋯ » « Plus » under its round', async () => {
        const runtime: Pick<TmdbRuntimeService, 'isEnabled'> = {
            isEnabled: () => false,
        };
        const dialogs: Pick<LazyMatDialog, 'resolve'> = {
            resolve: () => new Promise(() => undefined),
        };
        await TestBed.configureTestingModule({
            imports: [VodMoreMenuComponent, TranslateModule.forRoot()],
            providers: [
                { provide: TmdbRuntimeService, useValue: runtime },
                { provide: LazyMatDialog, useValue: dialogs },
            ],
        }).compileComponents();
        const menu = TestBed.createComponent(VodMoreMenuComponent);
        menu.componentRef.setInput('sections', SECTIONS);
        menu.componentRef.setInput('label', 'More');
        menu.detectChanges();
        const menuHost = menu.nativeElement as HTMLElement;

        expect(
            menuHost.querySelector('[data-test-id="more-phone-name"]')
        ).not.toBeNull();
    });
});
