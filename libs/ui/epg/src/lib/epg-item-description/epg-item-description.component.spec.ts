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
import {
    EpgItemDescriptionComponent,
    type EpgItemDialogData,
} from './epg-item-description.component';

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

        const tagsElement = fixture.debugElement.query(
            By.css('.epg-dialog__tags')
        );
        expect(tagsElement.nativeElement.textContent).toContain('Fun');

        const descElement = fixture.debugElement.query(
            By.css('.epg-dialog__desc')
        );
        expect(descElement.nativeElement.textContent.trim()).toContain(
            'Highly interesting show about pets'
        );
    });

    // C531 A (A3, 19 Dec 2026): the Guide TV's sheet, without IPTVnator's
    // 132px band (a grey TV when the channel had no logo).
    it('says « channel · day · hours · length » on one line, then the title, the pills and the words', () => {
        const view = fixture.debugElement.injector.get(ChangeDetectorRef);
        const root: HTMLElement = fixture.nativeElement;
        const words = (selector: string) =>
            Array.from(root.querySelectorAll(selector), (element) =>
                (element.textContent ?? '').replace(/\s+/g, ' ').trim()
            );
        component.channelName = 'Nova Info';
        component.channelLogo = 'https://example.test/nova.png';
        Object.assign(component.dialogData, {
            episodeNum: 'S01E02',
            rating: '12',
        });
        view.markForCheck();
        fixture.detectChanges();

        expect(
            Array.from(
                root.querySelector('.epg-dialog__body')?.children ?? [],
                (child) => child.classList[0]
            )
        ).toEqual([
            'epg-dialog__meta',
            'epg-dialog__title',
            'epg-dialog__tags',
            'epg-dialog__desc',
            'epg-dialog__actions',
        ]);
        const line = words('.epg-dialog__meta > span');
        expect(line).toHaveLength(4);
        expect(line[0]).toBe('Nova Info');
        expect(line[2]).toMatch(/^\d\d:\d\d – \d\d:\d\d$/);
        expect(line[3]).toBe('1h');
        expect(words('.epg-dialog__tag')).toEqual([
            'Fun',
            'EPG.PROGRAM_DIALOG.EPISODE S01E02',
            'EPG.PROGRAM_DIALOG.PARENTAL_RATING_SYSTEM 12',
        ]);
    });

    it('puts the logo before the channel it repeats, and nothing in its place when it fails', () => {
        const view = fixture.debugElement.injector.get(ChangeDetectorRef);
        const root: HTMLElement = fixture.nativeElement;
        component.channelName = 'Nova Info';
        component.channelLogo = 'https://example.test/nova.png';
        view.markForCheck();
        fixture.detectChanges();
        const logo = root.querySelector<HTMLImageElement>('.epg-dialog__logo');
        expect(logo?.getAttribute('alt')).toBe('');
        expect(logo?.nextElementSibling?.textContent).toBe('Nova Info');

        logo?.dispatchEvent(new Event('error'));
        fixture.detectChanges();
        expect(root.querySelector('.epg-dialog__logo')).toBeNull();
        expect(
            root.querySelector('.epg-dialog__meta')?.firstElementChild
                ?.textContent
        ).toBe('Nova Info');
        expect(root.querySelector('.epg-dialog__meta mat-icon')).toBeNull();
    });

    it('leaves no empty row of pills for a programme without category, episode nor rating', () => {
        Object.assign(component.dialogData, { category: null });
        fixture.debugElement.injector.get(ChangeDetectorRef).markForCheck();
        fixture.detectChanges();
        expect(
            fixture.nativeElement.querySelector('.epg-dialog__tags')
        ).toBeNull();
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

    // The mobile app, 6.5: a phone has no view of the guide. Its player's sheet
    // goes from one programme to the next, and stays the same sheet.
    it('goes to the programme before, then back, when its host gives them; the PC has none', () => {
        const root: HTMLElement = fixture.nativeElement;
        const words = (selector: string) =>
            Array.from(root.querySelectorAll(selector), (element) =>
                (element.textContent ?? '').replace(/\s+/g, ' ').trim()
            );
        const go = (side: 'before' | 'after') => {
            root.querySelector<HTMLElement>(
                `[data-testid="programme-${side}"]`
            )?.click();
            fixture.detectChanges();
        };
        expect(words('.epg-dialog__step')).toEqual([]);
        expect(root.querySelector('.epg-dialog--around')).toBeNull();

        // The provider's hours; the sheet's own are an hour later.
        const at = (hour: number) => new Date(2026, 11, 23, hour);
        const programme = (
            title: string,
            hour: number,
            rest: Partial<EpgItemDialogData>
        ): EpgItemDialogData => ({
            ...{ channel: '', category: null, title, desc: `${title}.` },
            start: at(hour).toISOString(),
            stop: at(hour + 1).toISOString(),
            ...rest,
        });
        const game: EpgItemDialogData = programme('Jeu', 18, {
            primaryAction: 'timeshift',
            archiveDownloadAvailable: true,
            after: {
                title: 'Journal',
                startMs: at(20).getTime(),
                open: () => programme('Journal', 19, {}),
            },
        });
        Object.assign(component.dialogData, {
            before: {
                title: 'Jeu',
                startMs: at(19).getTime(),
                open: () => game,
            },
        });
        fixture.debugElement.injector.get(ChangeDetectorRef).markForCheck();
        fixture.detectChanges();
        expect(words('.epg-dialog__step-words > span')).toEqual([
            '19:00',
            'Jeu',
        ]);
        expect(words('[data-testid="download-catchup"]')).toEqual([]);

        // Upright the summary scrolls, on its side the whole sheet.
        for (const scrolled of ['.epg-dialog__body', '.epg-dialog__desc']) {
            const part = root.querySelector<HTMLElement>(scrolled);
            if (part) part.scrollTop = 40;
        }
        const [body, desc] = ['.epg-dialog__body', '.epg-dialog__desc'].map(
            (selector) => root.querySelector(selector)
        );
        go('before');
        expect(root.querySelector('.epg-dialog__body')).toBe(body);
        expect(root.querySelector('.epg-dialog__desc')).toBe(desc);
        expect([body?.scrollTop, desc?.scrollTop]).toEqual([0, 0]);
        expect(words('.epg-dialog__title')).toEqual(['Jeu']);
        expect(words('.epg-dialog__desc')).toEqual(['Jeu.']);
        expect(words('.epg-dialog__meta > span')).toContain('19:00 – 20:00');
        expect(words('[data-testid="download-catchup"]')).toHaveLength(1);
        expect(words('.epg-dialog__btn--primary')).toEqual([
            'EPG.TIMELINE.WATCH_FROM_START',
        ]);
        expect(words('.epg-dialog__step-words > span')).toEqual([
            '20:00',
            'Journal',
        ]);

        go('after');
        expect(words('.epg-dialog__title')).toEqual(['Journal']);
        expect(words('.epg-dialog__btn--primary')).toEqual([]);
        expect(words('.epg-dialog__step')).toEqual([]);
    });

    it('applies the stored EPG display offset to the dialog timestamps', () => {
        const start = Date.parse('2026-04-05T11:30:00.000Z');
        const stop = Date.parse('2026-04-05T12:30:00.000Z');
        const offsetMinutes = 60;

        expect(component.startMs).toBe(start + offsetMinutes * 60_000);
        expect(component.stopMs).toBe(stop + offsetMinutes * 60_000);
    });
});
