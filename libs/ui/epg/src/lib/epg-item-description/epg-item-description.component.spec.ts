import { ChangeDetectorRef, signal } from '@angular/core';
import { ComponentFixture, TestBed, waitForAsync } from '@angular/core/testing';
import {
    MAT_DIALOG_DATA,
    MatDialogClose,
    MatDialogModule,
} from '@angular/material/dialog';
import { By } from '@angular/platform-browser';
import { TranslateModule } from '@ngx-translate/core';
import { MockModule } from 'ng-mocks';
import { SettingsStore } from '@iptvnator/services';
import { EpgProgram } from '@iptvnator/shared/interfaces';
import { EpgItemDescriptionComponent } from './epg-item-description.component';

describe('EpgItemDescriptionComponent', () => {
    let component: EpgItemDescriptionComponent;
    let fixture: ComponentFixture<EpgItemDescriptionComponent>;

    beforeEach(waitForAsync(() => {
        TestBed.configureTestingModule({
            imports: [
                EpgItemDescriptionComponent,
                MockModule(MatDialogModule),
                TranslateModule.forRoot(),
            ],
            providers: [
                {
                    provide: MAT_DIALOG_DATA,
                    useValue: {
                        start: '2026-04-05T11:30:00.000Z',
                        stop: '2026-04-05T12:30:00.000Z',
                        title: 'TV Show 1',
                        desc: 'Highly interesting show about pets',
                        category: 'Fun',
                    } as unknown as EpgProgram,
                },
                {
                    provide: SettingsStore,
                    useValue: { resolvedEpgOffsetMinutes: signal(60) },
                },
            ],
        }).compileComponents();
    }));

    beforeEach(() => {
        fixture = TestBed.createComponent(EpgItemDescriptionComponent);
        component = fixture.componentInstance;
        component.epgProgram = TestBed.inject(MAT_DIALOG_DATA);
        fixture.detectChanges();
    });

    it('should create', () => {
        expect(component).toBeTruthy();
    });

    it('starts keyboard reading in the named scroll region rather than jumping to footer actions', () => {
        const body = fixture.nativeElement.querySelector('.epg-dialog__body');
        expect(body.getAttribute('tabindex')).toBe('0');
        expect(body.getAttribute('aria-label')).toBe('TV Show 1');
        expect(body.hasAttribute('cdkFocusInitial')).toBe(true);
        expect(
            fixture.nativeElement
                .querySelector('.epg-dialog__close')
                .hasAttribute('cdkFocusInitial')
        ).toBe(false);
    });

    it('should render epg details in the dialog', () => {
        fixture.detectChanges();
        const titleElement = fixture.debugElement.query(
            By.css('.epg-dialog__title')
        );
        expect(titleElement.nativeElement.textContent.trim()).toContain(
            'TV Show 1'
        );

        const metaElement = fixture.debugElement.query(
            By.css('.epg-dialog__meta')
        );
        expect(metaElement.nativeElement.textContent).toContain('Fun');

        const descElement = fixture.debugElement.query(
            By.css('.epg-dialog__desc')
        );
        expect(descElement.nativeElement.textContent.trim()).toContain(
            'Highly interesting show about pets'
        );
    });

    it('offers archive URL copying only with explicit capability and explains credentials', () => {
        // The component is OnPush and dialog data is fixed once the dialog
        // opens, so the test marks the component's own view after mutating it.
        const componentView =
            fixture.debugElement.injector.get(ChangeDetectorRef);
        Object.assign(component.dialogData, { archiveUrlAvailable: true });
        componentView.markForCheck();
        fixture.detectChanges();
        expect(
            fixture.nativeElement.querySelector(
                '[data-testid="copy-catchup-url"]'
            )
        ).toBeTruthy();
        expect(fixture.nativeElement.textContent).toContain(
            'EPG.PROGRAM_DIALOG.ARCHIVE_URL_NOTICE'
        );
        Object.assign(component.dialogData, { archiveUrlAvailable: false });
        componentView.markForCheck();
        fixture.detectChanges();
        expect(
            fixture.nativeElement.querySelector(
                '[data-testid="copy-catchup-url"]'
            )
        ).toBeNull();
    });

    // C125 (Hugo, 24 Nov 2026 at 18:32: « si on peut totalement la
    // supprimer »): the recordings left Aurora, so the programme dialog offers
    // neither « Programmer l'enregistrement » nor « Programmé », whatever the
    // data still says, on air or to come.
    it('offers no recording action, even when old dialog data asks for one', () => {
        const view = fixture.debugElement.injector.get(ChangeDetectorRef);
        const recordingTexts = [
            'EPG.GUIDE.SCHEDULE_RECORDING',
            'EPG.GUIDE.SCHEDULED_TAG',
            'EPG.GUIDE.CANCEL_RECORDING',
        ];
        for (const recording of ['schedule', 'scheduled']) {
            for (const primaryAction of ['live', null] as const) {
                Object.assign(component.dialogData, {
                    recording,
                    primaryAction,
                });
                component.primaryAction = primaryAction;
                view.markForCheck();
                fixture.detectChanges();

                const root: HTMLElement = fixture.nativeElement;
                expect(
                    root.querySelector(
                        '[data-testid="schedule-recording"], [data-testid="recording-scheduled"], [data-testid="cancel-recording"], .epg-dialog__rec-dot, .epg-dialog__scheduled'
                    )
                ).toBeNull();
                for (const text of recordingTexts) {
                    expect(root.textContent).not.toContain(text);
                }
                const results = fixture.debugElement
                    .queryAll(By.directive(MatDialogClose))
                    .map((button) =>
                        String(button.injector.get(MatDialogClose).dialogResult)
                    );
                expect(results).not.toContain('schedule-recording');
                expect(results).not.toContain('cancel-recording');
            }
        }
    });

    // Idea 17 (CHOISIES.md:82; window 4's request, 22 Nov 2026 at 19:17).
    it('offers « Revoir depuis le début » beside « Regarder » on a programme on air the guide can replay', () => {
        const view = fixture.debugElement.injector.get(ChangeDetectorRef);
        const show = (
            primaryAction: 'live' | 'timeshift',
            startOver: boolean
        ) => {
            component.primaryAction = primaryAction;
            Object.assign(component.dialogData, { startOver });
            view.markForCheck();
            fixture.detectChanges();
        };
        const startOver = (): HTMLElement | null =>
            fixture.nativeElement.querySelector('[data-testid="start-over"]');

        show('live', false);
        expect(startOver()).toBeNull();

        show('live', true);
        expect(startOver()?.textContent).toContain('EPG.GUIDE.START_OVER');
        expect(
            fixture.debugElement
                .query(By.css('[data-testid="start-over"]'))
                .injector.get(MatDialogClose).dialogResult
        ).toBe('start-over');
        // Beside « Regarder », which stays the main one, last.
        const buttons = Array.from(
            fixture.nativeElement.querySelectorAll(
                '.epg-dialog__actions button'
            )
        ) as HTMLElement[];
        expect(buttons[buttons.length - 2]).toBe(startOver());
        expect(buttons[buttons.length - 1].classList).toContain(
            'epg-dialog__btn--primary'
        );
        expect(startOver()?.classList).not.toContain(
            'epg-dialog__btn--primary'
        );

        show('timeshift', true);
        expect(startOver()).toBeNull();
    });

    it('applies the stored EPG display offset to the dialog timestamps', () => {
        const start = Date.parse('2026-04-05T11:30:00.000Z');
        const stop = Date.parse('2026-04-05T12:30:00.000Z');
        const offsetMinutes = 60;

        expect(component.startMs).toBe(start + offsetMinutes * 60_000);
        expect(component.stopMs).toBe(stop + offsetMinutes * 60_000);
    });
});
