import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Component, ErrorHandler, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router, RouterOutlet } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { WorkspacePageRescueComponent } from './workspace-page-rescue.component';

/*
 * 4-30 (Idée 68 ; Hugo, 9 Dec 2026 at 20:50 : « Si une page plante : un écran
 * avec l'explication, « Réessayer » et « Recharger », au lieu d'une page
 * blanche. »). The block is read from the shell's own template, so what runs
 * here is the shell's `@boundary`, around a real router outlet.
 */
const SHELL_TEMPLATE = readFileSync(
    resolve(__dirname, '../../workspace-shell.component.html'),
    'utf8'
);
const SHELL_BLOCK =
    /@boundary \{[\s\S]*?\} @error \([^)]*\) \{[\s\S]*?\n\s*\}/.exec(
        SHELL_TEMPLATE
    )?.[0] ?? '';

const broken = signal(false);

@Component({
    selector: 'app-calm-page',
    template: '<p data-test-id="calm-page">calm</p>',
})
class CalmPageComponent {}

@Component({
    selector: 'app-fragile-page',
    template: '<p data-test-id="fragile-page">{{ text() }}</p>',
})
class FragilePageComponent {
    text(): string {
        if (broken()) {
            throw new Error('the fragile page broke');
        }
        return 'fragile';
    }
}

@Component({
    selector: 'app-shell-block-host',
    imports: [RouterOutlet, WorkspacePageRescueComponent],
    template: `<input data-test-id="field" />
        <main>${SHELL_BLOCK}</main>`,
})
class ShellBlockHostComponent {}

// 3R-SECOURS-TITRE-ANNEAU-FOCUS-F4 (20 Dec 2026): the keyboard's ring stood
// around « Cette page a planté », which nothing can press.
it('draws no ring around the title, and leaves the buttons theirs', () => {
    const sheet = readFileSync(
        resolve(__dirname, 'workspace-page-rescue.component.scss'),
        'utf8'
    );

    expect(sheet).toMatch(
        /\.page-rescue__title:focus \{\s*outline: none;\s*\}/
    );
    expect(sheet.match(/outline: none/g)).toHaveLength(1);
});

describe('the shell’s page rescue (4-30)', () => {
    let fixture: ComponentFixture<ShellBlockHostComponent>;
    let router: Router;
    let handled: unknown[];

    const find = (testId: string): HTMLElement | null =>
        fixture.nativeElement.querySelector(`[data-test-id="${testId}"]`);

    async function settle(): Promise<void> {
        await fixture.whenStable();
        await fixture.whenStable();
    }

    async function open(url: string): Promise<void> {
        await router.navigateByUrl(url);
        await settle();
    }

    async function crash(): Promise<void> {
        broken.set(true);
        await settle();
    }

    beforeEach(async () => {
        broken.set(false);
        handled = [];
        await TestBed.configureTestingModule({
            imports: [ShellBlockHostComponent, TranslateModule.forRoot()],
            providers: [
                provideRouter([
                    { path: 'fragile', component: FragilePageComponent },
                    { path: 'calm', component: CalmPageComponent },
                ]),
                {
                    provide: ErrorHandler,
                    useValue: {
                        handleError: (error: unknown) => handled.push(error),
                    },
                },
            ],
        }).compileComponents();
        router = TestBed.inject(Router);
        fixture = TestBed.createComponent(ShellBlockHostComponent);
        await settle();
    });

    afterEach(() => broken.set(false));

    it('finds the block in the shell, around its outlet', () => {
        expect(SHELL_BLOCK).toContain('<router-outlet />');
        expect(SHELL_BLOCK).toContain('<app-workspace-page-rescue');
        expect(SHELL_BLOCK).toContain('$reset');
    });

    it('shows the page while it renders, and no rescue', async () => {
        await open('/fragile');
        expect(find('fragile-page')?.textContent).toBe('fragile');
        expect(find('page-rescue')).toBeNull();
    });

    it('puts the rescue in place of a page whose view throws, the error still told to the ErrorHandler', async () => {
        await open('/fragile');
        await crash();

        expect(find('fragile-page')).toBeNull();
        const rescue = find('page-rescue');
        expect(rescue?.textContent).toContain(
            'WORKSPACE.SHELL.PAGE_RESCUE.TITLE'
        );
        expect(rescue?.textContent).toContain(
            'WORKSPACE.SHELL.PAGE_RESCUE.MESSAGE'
        );
        expect(rescue?.textContent).toContain(
            'WORKSPACE.SHELL.PAGE_RESCUE.HINT'
        );
        expect(find('page-rescue-retry')?.textContent).toContain(
            'WORKSPACE.SHELL.PAGE_RESCUE.RETRY'
        );
        expect(find('page-rescue-reload')?.textContent).toContain(
            'WORKSPACE.SHELL.PAGE_RESCUE.RELOAD'
        );
        expect(find('page-rescue-detail')?.textContent).toContain(
            'the fragile page broke'
        );
        expect(handled).toHaveLength(1);
        expect((handled[0] as Error).message).toBe('the fragile page broke');
    });

    it('has the old app’s crash card: the warning triangle, no image, two plain buttons (C531)', async () => {
        await open('/fragile');
        await crash();
        const rescue = find('page-rescue') as HTMLElement;

        // IPTVnator's broken TV is gone; the triangle is drawn with the page.
        expect(rescue.querySelector('img')).toBeNull();
        const icon = find('page-rescue-icon') as HTMLElement;
        expect(icon.getAttribute('svgIcon')).toBe('warning');
        expect(icon.getAttribute('aria-hidden')).toBe('true');
        expect(icon.querySelector('svg path')).not.toBeNull();
        expect(rescue.firstElementChild).toBe(icon);

        // Two native buttons, « Réessayer » first, neither Material's nor
        // carrying an icon.
        const buttons = Array.from(rescue.querySelectorAll('button'));
        expect(buttons.map((button) => button.dataset['testId'])).toEqual([
            'page-rescue-retry',
            'page-rescue-reload',
        ]);
        for (const button of buttons) {
            expect(button.type).toBe('button');
            expect(button.hasAttribute('mat-flat-button')).toBe(false);
            expect(button.classList.contains('mat-mdc-button-base')).toBe(
                false
            );
            expect(button.querySelector('mat-icon')).toBeNull();
        }

        // The card's order: the triangle, the title, the words, the
        // buttons, the folded detail.
        expect(
            Array.from(rescue.children, (child) => child.tagName.toLowerCase())
        ).toEqual(['mat-icon', 'h2', 'p', 'p', 'div', 'details']);
    });

    it('gives the page back on « Réessayer » once it renders again', async () => {
        await open('/fragile');
        await crash();
        broken.set(false);

        find('page-rescue-retry')?.click();
        await settle();

        expect(find('page-rescue')).toBeNull();
        expect(find('fragile-page')?.textContent).toBe('fragile');
        expect(router.url).toBe('/fragile');
    });

    it('shows the rescue again when the page still throws on « Réessayer »', async () => {
        await open('/fragile');
        await crash();

        find('page-rescue-retry')?.click();
        await settle();

        expect(find('fragile-page')).toBeNull();
        expect(find('page-rescue')).not.toBeNull();
        expect(handled).toHaveLength(2);
    });

    it('brings the next page on a navigation elsewhere, without « Réessayer »', async () => {
        await open('/fragile');
        await crash();

        await open('/calm');

        expect(find('page-rescue')).toBeNull();
        expect(find('calm-page')?.textContent).toBe('calm');
    });

    it('brings a focus the crash dropped to its title', async () => {
        await open('/fragile');
        (document.activeElement as HTMLElement | null)?.blur();
        await crash();

        expect(document.activeElement?.id).toBe('page-rescue-title');
    });

    it('never takes the focus from a field outside the page', async () => {
        await open('/fragile');
        const field = find('field') as HTMLInputElement;
        field.focus();
        await crash();

        expect(find('page-rescue')).not.toBeNull();
        expect(document.activeElement).toBe(field);
    });
});
