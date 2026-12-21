import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { TranslatePipe } from '@ngx-translate/core';
import { MockPipe } from 'ng-mocks';
import { gridCardLabels } from './grid-card-labels';
import { GridListComponent } from './grid-list.component';

const NOW = Date.UTC(2026, 10, 21, 22, 0);

// The old card framed the language of a title without a prefix from its
// category (`MediaCard.tsx:80`, `langueDuTitre(nom, catégorie)`,
// `src/shared/langue.ts:500-533`): « Dune » in « EU | GERMANY SPORT » is
// German. The title's own prefix still comes first; the label goes through
// the rule the home page writes (« QC » → « Québec »).
describe('gridCardLabels — the language its category says', () => {
    it("frames the category's language when the title says none", () => {
        expect(
            gridCardLabels({}, 'Dune', NOW, null, 'EU | GERMANY SPORT').language
        ).toBe('DE');
        expect(
            gridCardLabels({}, 'Dune', NOW, null, 'VOD | QC | Films').language
        ).toBe('Québec');
    });

    it("keeps the title's own prefix first, and the name as it was", () => {
        const labels = gridCardLabels(
            {},
            'FR - Dune (2021)',
            NOW,
            null,
            'EU | GERMANY SPORT'
        );
        expect(labels.language).toBe('FR');
        expect(labels.name).toBe('Dune (2021)');
        expect(
            gridCardLabels({}, 'Dune', NOW, null, 'EU | GERMANY SPORT').name
        ).toBe('Dune');
    });

    it('frames nothing for a category that names no language, or none', () => {
        expect(
            gridCardLabels({}, 'Dune', NOW, null, 'VOD | Action').language
        ).toBeNull();
        expect(gridCardLabels({}, 'Dune', NOW, null, null).language).toBeNull();
        expect(gridCardLabels({}, 'Dune', NOW).language).toBeNull();
    });
});

describe('GridListComponent — categoryNames', () => {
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
        fixture.componentRef.setInput('items', [
            { id: 1, title: 'Dune', category_id: 7 },
            { id: 2, title: 'FR - Heat', category_id: 7 },
            { id: 3, title: 'Alien', category_id: '9' },
        ]);
        fixture.componentRef.setInput('type', 'vod');
        fixture.componentRef.setInput('auroraCards', true);
    });

    const languages = () =>
        fixture.debugElement
            .queryAll(By.css('mat-card'))
            .map(
                (card) =>
                    (card.nativeElement as HTMLElement)
                        .querySelector('[data-test-id="grid-card-language"]')
                        ?.textContent?.trim() ?? null
            );

    it('frames each card with its category’s language, its prefix first', () => {
        fixture.componentRef.setInput(
            'categoryNames',
            new Map([
                ['7', 'EU | GERMANY SPORT'],
                ['9', 'VOD | Action'],
            ])
        );
        fixture.detectChanges();

        expect(languages()).toEqual(['DE', 'FR', null]);
        const [dune] = fixture.debugElement.queryAll(By.css('mat-card'));
        expect(dune.nativeElement.getAttribute('aria-label')).toMatch(
            /^DE Dune/u
        );
    });

    it('reads the names again when the page gives others', () => {
        fixture.componentRef.setInput(
            'categoryNames',
            new Map([['7', 'EU | GERMANY SPORT']])
        );
        fixture.detectChanges();
        expect(languages()).toEqual(['DE', 'FR', null]);

        fixture.componentRef.setInput(
            'categoryNames',
            new Map([['9', 'VOD | QC | Films']])
        );
        fixture.detectChanges();
        expect(languages()).toEqual([null, 'FR', 'Québec']);
    });

    it('frames only the title’s prefix while the page gives no names', () => {
        fixture.detectChanges();
        expect(languages()).toEqual([null, 'FR', null]);
    });
});
