import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Store } from '@ngrx/store';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { MockPipe } from 'ng-mocks';
import { EMPTY, Subject } from 'rxjs';
import { SettingsStore } from '@iptvnator/services';
import { ContentCardComponent } from './content-card.component';

// C239 g (Hugo, 30 Nov 2026 at 19:32 and 19:43): a channel on the loupe's page
// wears Direct's marks — its « ⚠ », or the grey hourglass of one not checked
// yet — top right of its card; every other card wears none.
describe('ContentCardComponent — a channel’s mark (C239 g)', () => {
    const render = (mark: 'muted' | 'unchecked' | null | undefined) => {
        const fixture = TestBed.createComponent(ContentCardComponent);
        fixture.componentRef.setInput('title', 'FR - TF1 HD');
        fixture.componentRef.setInput('type', 'live');
        if (mark !== undefined)
            fixture.componentRef.setInput('channelMark', mark);
        fixture.detectChanges();
        const host = fixture.nativeElement as HTMLElement;
        return {
            muted: host.querySelectorAll('[data-test-id="content-card-muted"]'),
            unchecked: host.querySelectorAll(
                '[data-test-id="content-card-unchecked"]'
            ),
            mark: host.querySelector('.content-card__channel-mark'),
        };
    };

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [ContentCardComponent],
            providers: [
                {
                    provide: SettingsStore,
                    useValue: { showCoverTitles: signal(true) },
                },
                {
                    provide: TranslateService,
                    useValue: {
                        onLangChange: new Subject(),
                        onDefaultLangChange: EMPTY,
                        onTranslationChange: EMPTY,
                        currentLang: 'fr',
                        defaultLang: 'fr',
                        instant: (key: string) => key,
                    },
                },
                {
                    provide: Store,
                    useValue: { selectSignal: () => signal([]) },
                },
            ],
        })
            .overrideComponent(ContentCardComponent, {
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
    });

    it('wears the « ⚠ » of a channel known to answer without a byte, on its poster', () => {
        const shown = render('muted');
        expect([shown.muted.length, shown.unchecked.length]).toEqual([1, 0]);
        expect(shown.mark?.closest('.thumbnail-wrapper')).not.toBeNull();
        expect(shown.mark?.getAttribute('title')).toBe(
            'WORKSPACE.SHOWCASE_TOOLBAR.MUTED_TITLE'
        );
    });

    it('wears the hourglass of a channel not checked yet', () => {
        const shown = render('unchecked');
        expect([shown.muted.length, shown.unchecked.length]).toEqual([0, 1]);
        expect(
            shown.mark?.classList.contains(
                'content-card__channel-mark--unchecked'
            )
        ).toBe(true);
    });

    it('wears no mark otherwise — a channel that works, a film, by default', () => {
        for (const mark of [null, undefined] as const) {
            const shown = render(mark);
            expect(shown.mark).toBeNull();
        }
    });
});
