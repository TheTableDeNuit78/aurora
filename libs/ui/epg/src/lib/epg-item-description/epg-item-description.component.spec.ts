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

    it("offers « Programmer l'enregistrement », or « Programmé » and its cancel, as the guide asks", () => {
        const view = fixture.debugElement.injector.get(ChangeDetectorRef);
        const show = (recording: 'schedule' | 'scheduled' | null) => {
            Object.assign(component.dialogData, { recording });
            view.markForCheck();
            fixture.detectChanges();
        };
        const element = (id: string): HTMLElement | null =>
            fixture.nativeElement.querySelector(`[data-testid="${id}"]`);
        const closesWith = (id: string) =>
            fixture.debugElement
                .query(By.css(`[data-testid="${id}"]`))
                .injector.get(MatDialogClose).dialogResult;

        expect(element('schedule-recording')).toBeNull();
        expect(element('recording-scheduled')).toBeNull();

        show('schedule');
        expect(element('schedule-recording')?.textContent).toContain(
            'EPG.GUIDE.SCHEDULE_RECORDING'
        );
        expect(
            element('schedule-recording')?.querySelector('.epg-dialog__rec-dot')
        ).toBeTruthy();
        expect(closesWith('schedule-recording')).toBe('schedule-recording');
        expect(element('cancel-recording')).toBeNull();

        show('scheduled');
        expect(element('schedule-recording')).toBeNull();
        expect(element('recording-scheduled')?.textContent).toContain(
            'EPG.GUIDE.SCHEDULED_TAG'
        );
        expect(element('cancel-recording')?.textContent).toContain(
            'EPG.GUIDE.CANCEL_RECORDING'
        );
        expect(closesWith('cancel-recording')).toBe('cancel-recording');

        show(null);
        expect(element('recording-scheduled')).toBeNull();
        expect(element('cancel-recording')).toBeNull();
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
