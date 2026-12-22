import { TestBed } from '@angular/core/testing';
import { WorkspaceContextErrorViewComponent } from './workspace-context-error-view.component';

/**
 * C531 (6/n, RELEVE.md § E n° 3): the categories column's empty or failed
 * state is the old app's `Empty` or `ErrorState` — an icon by kind in place
 * of IPTVnator's two drawings, never an image.
 */
describe('WorkspaceContextErrorViewComponent', () => {
    function render(
        viewType: 'ERROR' | 'EMPTY_CATEGORY' | 'NO_SEARCH_RESULTS',
        showIllustration = true
    ): HTMLElement {
        const fixture = TestBed.createComponent(
            WorkspaceContextErrorViewComponent
        );
        fixture.componentRef.setInput('title', 'Title');
        fixture.componentRef.setInput('description', 'Why');
        fixture.componentRef.setInput('viewType', viewType);
        fixture.componentRef.setInput('showIllustration', showIllustration);
        fixture.detectChanges();
        return fixture.nativeElement;
    }

    const iconOf = (host: HTMLElement): string | null | undefined =>
        host
            .querySelector('mat-icon.error-view__icon')
            ?.getAttribute('data-mat-icon-name');

    it('draws a failure with the warning icon, in the danger ink', () => {
        const host = render('ERROR');

        expect(host.querySelector('img')).toBeNull();
        expect(iconOf(host)).toBe('warning');
        expect(host.querySelector('.error-view--error')).not.toBeNull();
        expect(host.querySelector('.error-view__title')?.textContent).toBe(
            'Title'
        );
        expect(
            host.querySelector('.error-view__description')?.textContent
        ).toBe('Why');
    });

    it.each(['EMPTY_CATEGORY', 'NO_SEARCH_RESULTS'] as const)(
        'draws %s with the search icon, in the dim ink',
        (viewType) => {
            const host = render(viewType);

            expect(host.querySelector('img')).toBeNull();
            expect(iconOf(host)).toBe('search');
            expect(host.querySelector('.error-view--error')).toBeNull();
        }
    );

    it('draws only the words without its illustration', () => {
        const host = render('EMPTY_CATEGORY', false);

        expect(host.querySelector('mat-icon')).toBeNull();
        expect(host.querySelector('img')).toBeNull();
        expect(host.querySelector('.error-view__title')?.textContent).toBe(
            'Title'
        );
    });
});
