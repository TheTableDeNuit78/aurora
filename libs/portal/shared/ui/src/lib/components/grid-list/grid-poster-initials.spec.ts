import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslatePipe } from '@ngx-translate/core';
import { MockPipe } from 'ng-mocks';
import { gridCardLabels } from './grid-card-labels';
import { GridListComponent } from './grid-list.component';
import { gridPosterInitials, posterHue } from './grid-poster-initials';

// The old Films card's avatar (`notes/ecrans-ancien/films.md:663-669`): the
// title's initials on its own hue until the poster paints, or in its place.
describe('gridPosterInitials', () => {
    it('takes the first letter of the first two words of the shown name', () => {
        const letters = (title: string) => gridPosterInitials(title).letters;
        expect(letters('PL - Pustynny wojownik')).toBe('PW');
        expect(letters('FR - The Furious (2026) 4K')).toBe('TF');
        expect(letters('EN - Hope Floats (1998)')).toBe('HF');
        // The closing year is no word of the name: the old card wrote « D2 ».
        expect(letters('FR - Dune (2021)')).toBe('D');
        expect(letters('FR - élite VOSTFR')).toBe('É');
        expect(letters('FR - 1917')).toBe('1');
        // Nothing but tags: the title's first character, as the old card.
        expect(letters('4K')).toBe('4');
    });

    it('draws the hue from the whole title, as the old hueFor', () => {
        expect(posterHue('')).toBe(0);
        // (97 × 31 + 98) mod 360
        expect(posterHue('ab')).toBe(225);
        expect(gridPosterInitials('FR - Dune').hue).toBe(
            posterHue('FR - Dune')
        );
        expect(posterHue('FR - Dune')).not.toBe(posterHue('EN - Dune'));
    });

    it('comes with the card labels, read once per card', () => {
        expect(
            gridCardLabels({}, 'PL - Pustynny wojownik', 0).initials
        ).toEqual(gridPosterInitials('PL - Pustynny wojownik'));
    });
});

describe('GridListComponent — the initials of a Films card (auroraCards)', () => {
    let fixture: ComponentFixture<GridListComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [GridListComponent],
        })
            .overrideComponent(GridListComponent, {
                remove: { imports: [TranslatePipe] },
                add: {
                    imports: [
                        MockPipe(
                            TranslatePipe,
                            (value: string | null | undefined) => value ?? ''
                        ),
                    ],
                },
            })
            .compileComponents();
        fixture = TestBed.createComponent(GridListComponent);
    });

    const render = (aurora: boolean, items: readonly object[]) => {
        fixture.componentRef.setInput('items', items);
        fixture.componentRef.setInput('type', 'vod');
        if (aurora) fixture.componentRef.setInput('auroraCards', true);
        fixture.detectChanges();
        return Array.from(
            (
                fixture.nativeElement as HTMLElement
            ).querySelectorAll<HTMLElement>(
                'mat-card .card-thumbnail-container'
            )
        );
    };
    const initialsOf = (poster: HTMLElement) =>
        poster.querySelector<HTMLElement>('.grid-poster-initials');

    it('lays them under a poster still loading, the letters held back, after the <img> the CSS hides them by', () => {
        const [poster] = render(true, [
            {
                id: 1,
                title: 'PL - Pustynny wojownik',
                poster_url: 'https://posters.test/pustynny.jpg',
            },
        ]);
        const image = poster.querySelector<HTMLImageElement>('img.stream-icon');
        const initials = initialsOf(poster);
        expect(image).not.toBeNull();
        expect(initials?.getAttribute('data-initials')).toBe('PW');
        expect(initials?.textContent).toBe('');
        expect(initials?.classList).toContain('grid-poster-initials--waiting');
        expect(initials?.getAttribute('aria-hidden')).toBe('true');
        expect(initials?.style.getPropertyValue('--grid-poster-hue')).toBe(
            String(posterHue('PL - Pustynny wojownik'))
        );
        expect(initials?.parentElement).toBe(image?.parentElement);
        expect(image?.compareDocumentPosition(initials as Node) ?? 0).toBe(
            Node.DOCUMENT_POSITION_FOLLOWING
        );

        expect(image?.classList).not.toContain('is-loaded');
        image?.dispatchEvent(new Event('load'));
        expect(image?.classList).toContain('is-loaded');
    });

    it('writes them at once, instead of the default picture, with no poster or a broken one', () => {
        const [none, broken] = render(true, [
            { id: 1, title: 'FR - Dune (2021)' },
            {
                id: 2,
                title: 'EN - Hope Floats (1998)',
                poster_url: 'https://posters.test/broken.jpg',
            },
        ]);
        expect(none.querySelector('img')).toBeNull();
        expect(initialsOf(none)?.getAttribute('data-initials')).toBe('D');
        expect(initialsOf(none)?.classList).not.toContain(
            'grid-poster-initials--waiting'
        );

        broken
            .querySelector('img.stream-icon')
            ?.dispatchEvent(new Event('error'));
        fixture.detectChanges();
        expect(broken.querySelector('img')).toBeNull();
        expect(initialsOf(broken)?.getAttribute('data-initials')).toBe('HF');
        expect(initialsOf(broken)?.classList).not.toContain(
            'grid-poster-initials--waiting'
        );
    });

    it("leaves IPTVnator's default picture everywhere else", () => {
        const [poster] = render(false, [{ id: 1, title: 'FR - Dune (2021)' }]);
        expect(initialsOf(poster)).toBeNull();
        expect(
            poster.querySelector('img.stream-icon')?.getAttribute('src')
        ).toBe('./assets/images/default-poster.png');
    });
});
