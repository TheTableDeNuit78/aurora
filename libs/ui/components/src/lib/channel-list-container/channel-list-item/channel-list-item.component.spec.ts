import { DatePipe } from '@angular/common';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
import { SettingsStore } from '@iptvnator/services';
import { EpgProgram } from '@iptvnator/shared/interfaces';
import { EpgProgrammeDialogService } from '@iptvnator/ui/epg';
import { ChannelListItemComponent } from './channel-list-item.component';

describe('ChannelListItemComponent', () => {
    let fixture: ComponentFixture<ChannelListItemComponent>;
    let programmeDialog: { open: jest.Mock };

    beforeEach(async () => {
        programmeDialog = {
            open: jest.fn(),
        };

        await TestBed.configureTestingModule({
            imports: [
                ChannelListItemComponent,
                NoopAnimationsModule,
                TranslateModule.forRoot(),
            ],
            providers: [
                {
                    provide: EpgProgrammeDialogService,
                    useValue: programmeDialog,
                },
            ],
        }).compileComponents();

        fixture = TestBed.createComponent(ChannelListItemComponent);
    });

    it('exposes a separate keyboard activation button without nesting row actions', () => {
        fixture.componentRef.setInput('name', 'News');
        fixture.componentRef.setInput('showFavoriteButton', true);
        fixture.detectChanges();
        const primary = fixture.nativeElement.querySelector(
            'button.channel-content'
        );
        expect(primary).not.toBeNull();
        expect(primary?.querySelector('button')).toBeNull();
        const activated = jest.fn();
        const clicked = jest.fn();
        fixture.componentInstance.keyboardActivated.subscribe(activated);
        fixture.componentInstance.clicked.subscribe(clicked);
        primary?.click();
        expect(activated).toHaveBeenCalledTimes(1);
        expect(clicked).not.toHaveBeenCalled();
    });

    // 3R-CASE-ROND-SONDE (Hugo, 5 Dec 2026 at 02:48: « oui »): the channel
    // whose start waits (« Compte plein », its first picture) shows a spinner
    // on its logo, as its tile does, and says it is busy.
    it('shows a spinner on the logo of a channel that is starting, and says it is busy', () => {
        fixture.componentRef.setInput('name', 'TF1 HD');
        fixture.detectChanges();
        const host = fixture.nativeElement as HTMLElement;
        const spinner = () =>
            host.querySelector('[data-test-id="channel-list-starting"]');
        const row = () => host.querySelector('[aria-busy]');
        expect(spinner()).toBeNull();
        expect(row()).toBeNull();

        fixture.componentRef.setInput('starting', true);
        fixture.detectChanges();
        expect(spinner()).not.toBeNull();
        expect(spinner()?.tagName.toLowerCase()).toBe('mat-spinner');
        expect(spinner()?.closest('.channel-logo-shell')).not.toBeNull();
        expect(row()?.getAttribute('aria-busy')).toBe('true');

        fixture.componentRef.setInput('starting', false);
        fixture.detectChanges();
        expect(spinner()).toBeNull();
        expect(row()).toBeNull();
    });

    // Idea 7 (C104 A): the row writes the name without its frames, as the
    // old app's list did.
    it('writes the channel name without its frames', () => {
        fixture.componentRef.setInput('name', '##### LIVE EVENT #####');
        fixture.detectChanges();
        expect(fixture.componentInstance.displayName()).toBe('LIVE EVENT');
        fixture.componentRef.setInput('name', 'FR - TF1 FHD ◉');
        fixture.detectChanges();
        expect(fixture.componentInstance.displayName()).toContain('TF1 FHD');
        expect(fixture.nativeElement.textContent).not.toMatch(/[#◉]/u);
    });

    it('keeps visible programme metadata in the main button accessible name', () => {
        fixture.componentRef.setInput('name', 'News');
        fixture.componentRef.setInput('epgProgram', {
            start: '2026-11-02T19:00:00Z',
            stop: '2026-11-02T20:00:00Z',
            channel: '1',
            title: 'Evening bulletin',
            desc: null,
            category: null,
        });
        fixture.detectChanges();
        const button = fixture.nativeElement.querySelector(
            'button.channel-content'
        ) as HTMLButtonElement;
        expect(button.getAttribute('aria-label')).toBeNull();
        expect(button.textContent).toContain('Evening bulletin');
    });

    // Idea 50: on the row's last line, whichever it is.
    it.each([
        ['before its programme’s times', true, true, '.epg-timeline--seen'],
        ['before « no programme »', true, false, '.epg-placeholder'],
        ['after its name, the guide off', false, true, '.channel-name-row'],
    ])(
        'says what the channel really sent %s, once it was watched',
        (_where, showEpg, onAir, line) => {
            fixture.componentRef.setInput('name', 'News');
            fixture.componentRef.setInput('showEpg', showEpg);
            fixture.componentRef.setInput(
                'epgProgram',
                onAir
                    ? {
                          start: '2026-11-02T19:00:00Z',
                          stop: '2026-11-02T20:00:00Z',
                          channel: '1',
                          title: 'Evening bulletin',
                          desc: null,
                          category: null,
                      }
                    : null
            );
            fixture.detectChanges();
            const said = () =>
                Array.from(
                    (
                        fixture.nativeElement as HTMLElement
                    ).querySelectorAll<HTMLElement>(
                        '[data-test-id="channel-seen-quality"]'
                    )
                );
            expect(said()).toEqual([]);

            fixture.componentRef.setInput('seenQuality', '1080p · 50 i/s');
            fixture.detectChanges();
            expect(said().map((part) => part.textContent)).toEqual([
                '1080p · 50 i/s',
            ]);
            expect(said()[0].parentElement?.matches(line)).toBe(true);
        }
    );

    it('formats preview times from timestamp fields when raw strings are offset', () => {
        const startTimestamp = Math.floor(
            Date.parse('2026-04-05T05:30:00.000Z') / 1000
        );
        const stopTimestamp = Math.floor(
            Date.parse('2026-04-05T06:00:00.000Z') / 1000
        );
        const program: EpgProgram = {
            start: '2026-04-05 03:00:00',
            stop: '2026-04-05 03:30:00',
            channel: 'channel-1',
            title: 'Current Show',
            desc: 'Current description',
            category: null,
            startTimestamp,
            stopTimestamp,
        };

        fixture.componentRef.setInput('name', 'Cartoon Network');
        fixture.componentRef.setInput('epgProgram', program);
        fixture.componentRef.setInput('showProgramInfoButton', false);
        fixture.detectChanges();

        const times = Array.from(
            fixture.nativeElement.querySelectorAll('.epg-time'),
            (element: Element) => element.textContent?.trim() ?? ''
        );
        const datePipe = new DatePipe('en-US');

        expect(times).toEqual([
            datePipe.transform(startTimestamp * 1000, 'HH:mm') ?? '',
            datePipe.transform(stopTimestamp * 1000, 'HH:mm') ?? '',
        ]);
    });

    it('shows the no-program placeholder for every row without EPG data — Aurora has no radio', () => {
        // Aurora has no radio (Hugo, 17 Nov 2026 at 03:28): the row no
        // longer has a radio input that hides the placeholder.
        fixture.componentRef.setInput('name', 'Radio One');
        fixture.componentRef.setInput('showEpg', true);
        fixture.detectChanges();

        expect(
            fixture.nativeElement.querySelector('.epg-placeholder')
        ).not.toBeNull();
        expect('isRadio' in fixture.componentInstance).toBe(false);
    });

    it('uses compact density when the consumer disables EPG', () => {
        fixture.componentRef.setInput('name', 'Radio One');
        fixture.componentRef.setInput('showEpg', false);
        fixture.detectChanges();

        expect(
            fixture.nativeElement
                .querySelector('.channel-list-item')
                .classList.contains('compact')
        ).toBe(true);
    });

    it('stacks the favorite button above the reserved programme-info slot', () => {
        const program: EpgProgram = {
            start: '2026-04-05 05:30:00',
            stop: '2026-04-05 06:00:00',
            channel: 'channel-1',
            title: 'Current Show',
            desc: 'Current description',
            category: null,
        };
        fixture.componentRef.setInput('name', 'Ordered Channel');
        fixture.componentRef.setInput('showFavoriteButton', true);
        fixture.componentRef.setInput('epgProgram', program);
        fixture.detectChanges();

        const buttons = Array.from(
            fixture.nativeElement.querySelectorAll('.action-buttons button'),
            (element: Element) => element.className
        );
        expect(buttons).toHaveLength(2);
        expect(buttons[0]).toContain('favorite-button');
        expect(buttons[1]).toContain('program-info-button');
        expect(buttons[1]).not.toContain('slot-empty');
    });

    it('opens the programme through the shared dialog service', () => {
        const program: EpgProgram = {
            start: '2026-04-05 05:30:00',
            stop: '2026-04-05 06:00:00',
            channel: 'channel-1',
            title: 'Current Show',
            desc: 'Current description',
            category: null,
        };
        fixture.componentRef.setInput('name', 'Info Channel');
        fixture.componentRef.setInput('epgProgram', program);
        fixture.detectChanges();

        // The service owns the open config, so the row opens the dialog at
        // the same width as the timeline, list and guide.
        fixture.nativeElement.querySelector('.program-info-button').click();

        expect(programmeDialog.open).toHaveBeenCalledTimes(1);
        expect(programmeDialog.open).toHaveBeenCalledWith(program);
    });

    it('keeps an inert info slot while the row has no programme', () => {
        fixture.componentRef.setInput('name', 'No EPG Yet');
        fixture.componentRef.setInput('showFavoriteButton', true);
        fixture.detectChanges();

        // The slot must exist (reserving the geometry) but be inert, so the
        // star above it never shifts when EPG data arrives later.
        const slot = fixture.nativeElement.querySelector(
            '.program-info-button'
        );
        expect(slot).not.toBeNull();
        expect(slot.classList.contains('slot-empty')).toBe(true);
        expect(slot.disabled).toBe(true);

        slot.click();
        expect(programmeDialog.open).not.toHaveBeenCalled();
    });

    // Idea 44: one row per channel, its versions behind a button.
    it('leaves the quality of its name to the button of its versions', () => {
        fixture.componentRef.setInput('name', 'FR - TF1 FHD');
        fixture.detectChanges();
        const button = () =>
            fixture.nativeElement.querySelector(
                '[data-test-id="channel-version"]'
            ) as HTMLElement | null;
        expect(button()).toBeNull();
        expect(fixture.componentInstance.displayName()).toBe('FR - TF1 FHD');

        fixture.componentRef.setInput('version', 'FHD');
        fixture.detectChanges();
        expect(fixture.componentInstance.displayName()).toBe('FR - TF1');
        expect(button()?.textContent?.trim()).toBe('FHD');
        expect(button()?.getAttribute('aria-label')).toBe(
            'CHANNELS.CHOOSE_VERSION · FHD'
        );
        const asked = jest.fn();
        const clicked = jest.fn();
        fixture.componentInstance.versionClicked.subscribe(asked);
        fixture.componentInstance.clicked.subscribe(clicked);
        button()?.click();
        expect(asked).toHaveBeenCalledWith(button());
        expect(clicked).not.toHaveBeenCalled();
    });

    it('keeps one name on the favorite toggle and reports its state', () => {
        fixture.componentRef.setInput('name', 'Starred');
        fixture.componentRef.setInput('showFavoriteButton', true);
        fixture.detectChanges();
        const toggle = fixture.nativeElement.querySelector('.favorite-button');
        expect(toggle.getAttribute('aria-label')).toBe('CHANNELS.FAVORITE');
        expect(toggle.getAttribute('aria-pressed')).toBe('false');

        fixture.componentRef.setInput('isFavorite', true);
        fixture.detectChanges();
        expect(toggle.getAttribute('aria-label')).toBe('CHANNELS.FAVORITE');
        expect(toggle.getAttribute('aria-pressed')).toBe('true');
    });

    it('names the icon-only row actions after their tooltips', () => {
        fixture.componentRef.setInput('name', 'Recent');
        fixture.componentRef.setInput('showAuxActionButton', true);
        fixture.componentRef.setInput(
            'auxActionTooltip',
            'Remove from history'
        );
        fixture.detectChanges();

        const buttons: HTMLButtonElement[] = Array.from(
            fixture.nativeElement.querySelectorAll('.action-buttons button')
        );
        expect(
            buttons.map((button) => button.getAttribute('aria-label'))
        ).toEqual([
            'Remove from history',
            'EPG.PROGRAM_DIALOG.SHOW_PROGRAM_DETAILS',
        ]);
    });

    it('renders the catch-up badge only when catch-up is available', () => {
        fixture.componentRef.setInput('name', 'Archive Channel');
        fixture.detectChanges();

        expect(
            fixture.nativeElement.querySelector(
                '[data-test-id="catchup-badge"]'
            )
        ).toBeNull();

        fixture.componentRef.setInput('catchupAvailable', true);
        fixture.componentRef.setInput('catchupDays', 7);
        fixture.detectChanges();

        const badge = fixture.nativeElement.querySelector(
            '[data-test-id="catchup-badge"]'
        );
        expect(badge).not.toBeNull();
        // The badge is the registry's icon (C99 A: no icon font, so no
        // ligature text).
        expect(badge.getAttribute('data-mat-icon-name')).toBe('history');
        expect(badge.textContent.trim()).toBe('');

        // The icon is aria-hidden — the status must also exist as
        // visually-hidden text for assistive technology.
        const srText = fixture.nativeElement.querySelector(
            '.channel-name-row .visually-hidden'
        );
        expect(srText?.textContent).toContain('CATCHUP_AVAILABLE');
    });

    it("shows the channel's letters in the logo slot when no logo is available", () => {
        fixture.componentRef.setInput('name', 'FR: DAZN 1 FHD');
        fixture.componentRef.setInput('logo', '');
        fixture.detectChanges();

        const fallback = fixture.nativeElement.querySelector(
            '.channel-logo-fallback'
        ) as HTMLElement | null;
        expect(fallback?.textContent?.trim()).toBe('DA1');
        expect(fallback?.closest('[aria-hidden="true"]')).not.toBeNull();
        expect(fixture.nativeElement.querySelector('.channel-logo')).toBeNull();
    });

    // 5-CHAINES-LETTRES-AVANT-LOGO-F8: a site that no longer answers (6 462 of
    // Hugo's 21 850 logos) left the slot empty for 21 s.
    it("shows the channel's letters until its logo has painted, and once it failed", () => {
        const root = fixture.nativeElement as HTMLElement;
        const logo = () => root.querySelector<HTMLElement>('.channel-logo');
        const waiting = () => root.querySelector('.channel-logo-waiting');
        const letters = () =>
            root.querySelector('.channel-logo-fallback')?.textContent?.trim();
        fixture.componentRef.setInput('name', 'TF1 HEVC');
        fixture.componentRef.setInput('logo', 'http://example.invalid/tf1.png');
        fixture.detectChanges();
        expect(letters()).toBeUndefined();
        expect(waiting()?.getAttribute('data-initials')).toBe('TF1');
        // Just under the logo: the sheet hides them by its `is-loaded`.
        expect(waiting()?.previousElementSibling).toBe(logo());
        // Drawn, never written: the row does not say its letters.
        expect(waiting()?.textContent).toBe('');

        logo()?.dispatchEvent(new Event('load'));
        expect(logo()?.classList.contains('is-loaded')).toBe(true);

        logo()?.dispatchEvent(new Event('error'));
        fixture.detectChanges();
        expect(letters()).toBe('TF1');
        expect(waiting()).toBeNull();
        expect(logo()).toBeNull();

        // DEFAUT-IMAGES-PAS-REVENUES-AVEC-INTERNET-F7: another picture asks
        // for it once a missing network is back.
        const onLine = jest.spyOn(navigator, 'onLine', 'get');
        const network = (there: boolean) => {
            onLine.mockReturnValue(there);
            window.dispatchEvent(new Event(there ? 'online' : 'offline'));
            TestBed.tick();
            fixture.detectChanges();
        };
        network(false);
        expect(logo()).toBeNull();
        network(true);
        expect(logo()?.getAttribute('src')).toBe(
            'http://example.invalid/tf1.png'
        );
        expect(letters()).toBeUndefined();
        expect(waiting()).not.toBeNull();
        onLine.mockRestore();
    });

    // The M3U lists reuse their rows as they scroll: the last channel's logo
    // stayed under the new name, and a failed one hid all that followed.
    it('takes a new picture for another channel, whatever became of the last one', () => {
        const root = fixture.nativeElement as HTMLElement;
        const logo = () => root.querySelector<HTMLElement>('.channel-logo');
        fixture.componentRef.setInput('name', 'TF1');
        fixture.componentRef.setInput('logo', 'http://example.invalid/tf1.png');
        fixture.detectChanges();
        const first = logo();
        first?.dispatchEvent(new Event('error'));
        fixture.detectChanges();

        fixture.componentRef.setInput('name', 'M6');
        fixture.componentRef.setInput('logo', 'http://example.invalid/m6.png');
        fixture.detectChanges();

        expect(logo()).not.toBe(first);
        expect(logo()?.getAttribute('src')).toBe(
            'http://example.invalid/m6.png'
        );
        expect(logo()?.style.display).toBe('');
        expect(root.querySelector('.channel-logo-fallback')).toBeNull();
        expect(
            root
                .querySelector('.channel-logo-waiting')
                ?.getAttribute('data-initials')
        ).toBe('M6');
    });

    it('marks the programme line that is on now, not the status line', () => {
        fixture.componentRef.setInput('name', 'News');
        fixture.componentRef.setInput('epgProgram', {
            start: '2026-11-02T19:00:00Z',
            stop: '2026-11-02T20:00:00Z',
            channel: '1',
            title: 'Evening bulletin',
            desc: null,
            category: null,
        });
        fixture.detectChanges();
        expect(
            fixture.nativeElement.querySelector('.epg-title--now')?.textContent
        ).toContain('Evening bulletin');

        fixture.componentRef.setInput('statusLabel', 'Unavailable');
        fixture.detectChanges();
        expect(
            fixture.nativeElement.querySelector('.epg-title--now')
        ).toBeNull();
        expect(
            fixture.nativeElement.querySelector('.epg-title')?.textContent
        ).toContain('Unavailable');
    });

    it('emits clicked on a single click by default', () => {
        const clicked = jest.fn();
        fixture.componentInstance.clicked.subscribe(clicked);

        fixture.componentInstance.onClick({ detail: 1 } as MouseEvent);

        expect(clicked).toHaveBeenCalledTimes(1);
    });

    // C514 A (Hugo, 11 Dec 2026): no hidden double-click any more — a
    // double click is the one click it starts with, never a second start.
    it('answers a double click with its first click only', () => {
        const clicked = jest.fn();
        const keyboard = jest.fn();
        fixture.componentInstance.clicked.subscribe(clicked);
        fixture.componentInstance.keyboardActivated.subscribe(keyboard);
        fixture.componentRef.setInput('name', 'News One');
        fixture.detectChanges();
        const row = fixture.nativeElement.querySelector(
            '.channel-list-item'
        ) as HTMLElement;

        row.dispatchEvent(new MouseEvent('click', { detail: 1 }));
        row.dispatchEvent(new MouseEvent('click', { detail: 2 }));
        row.dispatchEvent(new MouseEvent('dblclick', { detail: 2 }));

        expect(clicked).toHaveBeenCalledTimes(1);
        expect(keyboard).not.toHaveBeenCalled();
        expect('activated' in fixture.componentInstance).toBe(false);
    });

    it('emits a context menu request on right click when details are enabled', () => {
        fixture.componentRef.setInput('name', 'News One');
        fixture.componentRef.setInput('showDetailsContextMenu', true);
        fixture.detectChanges();

        const preventDefault = jest.fn();
        const stopPropagation = jest.fn();
        const contextMenuRequested = jest.fn();

        fixture.componentInstance.contextMenuRequested.subscribe(
            contextMenuRequested
        );

        fixture.componentInstance.onContextMenu({
            clientX: 120,
            clientY: 56,
            preventDefault,
            stopPropagation,
        } as unknown as MouseEvent);

        expect(preventDefault).toHaveBeenCalled();
        expect(stopPropagation).toHaveBeenCalled();
        expect(contextMenuRequested).toHaveBeenCalledWith(
            expect.objectContaining({
                clientX: 120,
                clientY: 56,
            })
        );
    });

    it('renders the raw channel name while prefix stripping is disabled', () => {
        fixture.componentRef.setInput('name', 'US | CNN');
        fixture.detectChanges();

        expect(
            fixture.nativeElement
                .querySelector('.channel-name')
                .textContent.trim()
        ).toBe('US | CNN');
    });

    describe('with strip country prefix enabled', () => {
        beforeEach(async () => {
            TestBed.resetTestingModule();
            await TestBed.configureTestingModule({
                imports: [
                    ChannelListItemComponent,
                    NoopAnimationsModule,
                    TranslateModule.forRoot(),
                ],
                providers: [
                    {
                        provide: EpgProgrammeDialogService,
                        useValue: programmeDialog,
                    },
                    {
                        provide: SettingsStore,
                        useValue: {
                            stripCountryPrefix: signal(true),
                            resolvedEpgOffsetMinutes: signal(0),
                        },
                    },
                ],
            }).compileComponents();

            fixture = TestBed.createComponent(ChannelListItemComponent);
        });

        it('strips the country prefix from the rendered channel name', () => {
            fixture.componentRef.setInput('name', 'US | CNN');
            fixture.detectChanges();

            expect(
                fixture.nativeElement
                    .querySelector('.channel-name')
                    .textContent.trim()
            ).toBe('CNN');
        });
    });
});

describe('ChannelListItemComponent with an EPG display offset', () => {
    it('shifts the preview times by the offset without touching the programme', async () => {
        await TestBed.configureTestingModule({
            imports: [
                ChannelListItemComponent,
                NoopAnimationsModule,
                TranslateModule.forRoot(),
            ],
            providers: [
                {
                    provide: EpgProgrammeDialogService,
                    useValue: { open: jest.fn() },
                },
                {
                    provide: SettingsStore,
                    useValue: {
                        stripCountryPrefix: signal(false),
                        resolvedEpgOffsetMinutes: signal(90),
                    },
                },
            ],
        }).compileComponents();
        const fixture = TestBed.createComponent(ChannelListItemComponent);
        const startTimestamp = Math.floor(
            Date.parse('2026-04-05T05:30:00.000Z') / 1000
        );
        const stopTimestamp = Math.floor(
            Date.parse('2026-04-05T06:00:00.000Z') / 1000
        );
        const program: EpgProgram = {
            start: '2026-04-05T05:30:00.000Z',
            stop: '2026-04-05T06:00:00.000Z',
            channel: 'channel-1',
            title: 'Current Show',
            desc: null,
            category: null,
            startTimestamp,
            stopTimestamp,
        };

        fixture.componentRef.setInput('name', 'Cartoon Network');
        fixture.componentRef.setInput('epgProgram', program);
        fixture.componentRef.setInput('showProgramInfoButton', false);
        fixture.detectChanges();

        const times = Array.from(
            fixture.nativeElement.querySelectorAll('.epg-time'),
            (element: Element) => element.textContent?.trim() ?? ''
        );
        const datePipe = new DatePipe('en-US');
        const shiftMs = 90 * 60_000;

        expect(times).toEqual([
            datePipe.transform(startTimestamp * 1000 + shiftMs, 'HH:mm') ?? '',
            datePipe.transform(stopTimestamp * 1000 + shiftMs, 'HH:mm') ?? '',
        ]);
        // The row still hands the raw programme to consumers (dialog, catch-up).
        expect(program.startTimestamp).toBe(startTimestamp);
    });
});
