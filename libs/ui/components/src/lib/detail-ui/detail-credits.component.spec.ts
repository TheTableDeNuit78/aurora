import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { DetailCreditsComponent } from './detail-credits.component';

describe('DetailCreditsComponent', () => {
    let fixture: ComponentFixture<DetailCreditsComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [DetailCreditsComponent, TranslateModule.forRoot()],
        }).compileComponents();
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('en', {
            PORTALS: {
                DETAIL: {
                    CREDITS_DIRECTION: 'Directed by: {{names}}',
                    CREDITS_CAST: 'Starring: {{names}}',
                    AND_MORE: 'and more',
                },
            },
        });
        translate.setTranslation('fr', {
            PORTALS: {
                DETAIL: {
                    CREDITS_DIRECTION: 'Réalisation : {{names}}',
                    CREDITS_CAST: 'Avec : {{names}}',
                    AND_MORE: 'et plus',
                },
            },
        });
        translate.use('en');
        fixture = TestBed.createComponent(DetailCreditsComponent);
    });

    // The old sheet's two muted lines under the summary (fiche-film.md:372-373,
    // 407): « Réalisation : <nom> », then « Avec : <a>, <b>, … ».
    it('writes « Réalisation : » then « Avec : », one line each', () => {
        TestBed.inject(TranslateService).use('fr');
        fixture.componentRef.setInput('cast', ['A', 'B', 'C', 'D']);
        fixture.componentRef.setInput('directors', ['Nadia Rook']);
        fixture.detectChanges();
        const host = fixture.nativeElement as HTMLElement;
        const lines = Array.from(host.querySelectorAll('.credits__line')).map(
            (line) => line.textContent?.replace(/\s+/g, ' ').trim()
        );
        expect(lines).toEqual([
            'Réalisation : Nadia Rook',
            'Avec : A, B, C et plus',
        ]);
    });

    // 3R-TEL-FICHE-FILM-F5: the line's words are its label, apart from the
    // names, so a phone greys them as the mock does (`.texte-3`) — cut around
    // the names, wherever a language puts them.
    it('sets the line’s words apart from its names, wherever the language puts them', () => {
        const translate = TestBed.inject(TranslateService);
        translate.use('fr');
        fixture.componentRef.setInput('cast', ['A', 'B', 'C', 'D']);
        fixture.componentRef.setInput('directors', ['Nadia Rook']);
        fixture.detectChanges();
        const host = fixture.nativeElement as HTMLElement;
        const labels = (testId: string) =>
            Array.from(
                host.querySelectorAll(
                    `[data-test-id="${testId}"] .credits__label`
                )
            ).map((label) => label.textContent);
        expect(labels('detail-credits-director')).toEqual([
            'Réalisation : ',
            '',
        ]);
        expect(labels('detail-credits-cast')).toEqual(['Avec : ', '']);
        // The names stay outside the labels, « et plus » a word apart.
        const cast = host.querySelector(
            '[data-test-id="detail-credits-cast"]'
        )!.textContent!;
        expect(cast).toMatch(/^Avec : A, B, C\s+et plus\s*$/);

        translate.setTranslation('xx', {
            PORTALS: {
                DETAIL: {
                    CREDITS_DIRECTION: '{{names}} (Regie)',
                    CREDITS_CAST: 'Mit {{names}} u. a.',
                    AND_MORE: 'mehr',
                },
            },
        });
        translate.use('xx');
        fixture.detectChanges();
        expect(labels('detail-credits-director')).toEqual(['', ' (Regie)']);
        expect(labels('detail-credits-cast')).toEqual(['Mit ', ' u. a.']);
        expect(
            host
                .querySelector('[data-test-id="detail-credits-director"]')!
                .textContent!.trim()
        ).toBe('Nadia Rook (Regie)');
    });

    it('shows three lead names, an "and more" link and the director', () => {
        fixture.componentRef.setInput('cast', ['A', 'B', 'C', 'D']);
        fixture.componentRef.setInput('directors', ['Janus Metz']);
        fixture.detectChanges();
        const host = fixture.nativeElement as HTMLElement;
        const castLine = host.querySelector(
            '[data-test-id="detail-credits-cast"]'
        )?.textContent;
        expect(castLine).toContain('A, B, C');
        expect(castLine).not.toContain('A, B, C, D');
        const more = host.querySelector<HTMLButtonElement>('.credits__more')!;
        const spy = jest.fn();
        fixture.componentInstance.moreRequested.subscribe(spy);
        more.click();
        expect(spy).toHaveBeenCalled();
        expect(
            host.querySelector('[data-test-id="detail-credits-director"]')
                ?.textContent
        ).toContain('Janus Metz');
    });

    it('hides the link when three or fewer names exist and renders nothing when empty', () => {
        fixture.componentRef.setInput('cast', ['A', 'B']);
        fixture.detectChanges();
        const host = fixture.nativeElement as HTMLElement;
        expect(host.querySelector('.credits__more')).toBeNull();
        expect(
            host.querySelector('[data-test-id="detail-credits-director"]')
        ).toBeNull();
    });
});
