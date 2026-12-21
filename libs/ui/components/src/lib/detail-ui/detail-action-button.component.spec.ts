import { TestBed } from '@angular/core/testing';

import { DetailActionButtonComponent } from './detail-action-button.component';

/**
 * H26 4-5: « ☆ Favoris », « ✓ Vu », « ✓ Saison vue » are toggles with a word.
 * A toggle's name holds the word it shows (WCAG 2.5.3, axe
 * `label-content-name-mismatch`, which caught « Season watched » named « Mark
 * season as watched (6) » in the web captures on 27 Nov 2026 at 02:18).
 */
describe('DetailActionButtonComponent, a toggle with a word', () => {
    async function render(inputs: Record<string, unknown>) {
        await TestBed.configureTestingModule({
            imports: [DetailActionButtonComponent],
        }).compileComponents();
        const fixture = TestBed.createComponent(DetailActionButtonComponent);
        for (const [name, value] of Object.entries(inputs)) {
            fixture.componentRef.setInput(name, value);
        }
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
        const button = (fixture.nativeElement as HTMLElement).querySelector(
            'button'
        ) as HTMLButtonElement;
        return { fixture, button };
    }

    /** The text of the elements `aria-describedby` points to. */
    function description(button: HTMLElement): string {
        return (button.getAttribute('aria-describedby') ?? '')
            .split(/\s+/)
            .filter(Boolean)
            .map((id) => document.getElementById(id)?.textContent ?? '')
            .join(' ')
            .trim();
    }

    it('names « Saison vue » by its word, and gives its action as its description', async () => {
        const { fixture, button } = await render({
            variant: 'secondary',
            label: 'Saison vue',
            icon: 'check',
            tone: 'watched',
            active: false,
            pressedState: false,
            tooltip: 'Marquer la saison comme vue (6)',
        });

        // No aria-label: the name is the word on the button.
        expect(button.hasAttribute('aria-label')).toBe(false);
        expect(button.textContent?.replace(/\s+/g, ' ').trim()).toBe(
            'Saison vue'
        );
        expect(button.getAttribute('aria-pressed')).toBe('false');
        expect(description(button)).toBe('Marquer la saison comme vue (6)');

        // Once on, the state is aria-pressed; the name does not change.
        fixture.componentRef.setInput('active', true);
        fixture.componentRef.setInput('pressedState', true);
        fixture.componentRef.setInput(
            'tooltip',
            'Marquer la saison comme non vue'
        );
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();

        expect(button.hasAttribute('aria-label')).toBe(false);
        expect(button.getAttribute('aria-pressed')).toBe('true');
        expect(button.classList).toContain('is-active');
        expect(description(button)).toBe('Marquer la saison comme non vue');
    });

    it('keeps a full action as the name when it holds the shown word', async () => {
        const { button } = await render({
            variant: 'secondary',
            label: 'Favoris',
            icon: 'star_border',
            tone: 'favorite',
            pressedState: false,
            ariaLabel: 'Ajouter aux favoris',
        });

        const name = button.getAttribute('aria-label') ?? '';
        expect(name).toBe('Ajouter aux favoris');
        expect(name.toLowerCase()).toContain('favoris');
        // The tooltip says the name again: nothing to describe twice.
        expect(button.hasAttribute('aria-describedby')).toBe(false);
    });

    it('says its answer is on its way, and why it is greyed', async () => {
        const { fixture, button } = await render({
            variant: 'secondary',
            label: 'Afficher dans le portail',
            disabled: true,
            busy: true,
        });
        expect(button.getAttribute('aria-busy')).toBe('true');
        expect(button.hasAttribute('aria-describedby')).toBe(false);

        fixture.componentRef.setInput('busy', false);
        fixture.componentRef.setInput('describedBy', 'why');
        fixture.detectChanges();
        expect(button.hasAttribute('aria-busy')).toBe(false);
        expect(button.getAttribute('aria-describedby')).toBe('why');
    });
});
