import { afterEveryRender, Component, Injector, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { EpgProgram } from '@iptvnator/shared/interfaces';
import { TranslateService } from '@ngx-translate/core';
import { BehaviorSubject, NEVER, of } from 'rxjs';
import { EpgListViewComponent } from './epg-list-view.component';
import { EpgListRow } from './epg-list-view.utils';

function programAt(
    startOffsetMin: number,
    durationMin: number,
    title = 'P'
): EpgProgram {
    const start = new Date(Date.now() + startOffsetMin * 60_000);
    const stop = new Date(start.getTime() + durationMin * 60_000);
    return {
        start: start.toISOString(),
        stop: stop.toISOString(),
        channel: 'ch',
        title,
        desc: null,
        category: null,
    };
}

function localDateKey(iso: string): string {
    const d = new Date(iso);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// jsdom has no Element.scrollTo, and the list places itself as it renders.
beforeAll(() => {
    if (typeof HTMLElement.prototype.scrollTo !== 'function') {
        HTMLElement.prototype.scrollTo = (() =>
            undefined) as HTMLElement['scrollTo'];
    }
});

describe('EpgListViewComponent', () => {
    let fixture: ComponentFixture<EpgListViewComponent>;
    let component: EpgListViewComponent;
    let dialogResult: BehaviorSubject<
        'live' | 'timeshift' | 'copy-catchup-url' | undefined
    >;

    beforeEach(() => {
        dialogResult = new BehaviorSubject<
            'live' | 'timeshift' | 'copy-catchup-url' | undefined
        >(undefined);
        TestBed.configureTestingModule({
            imports: [EpgListViewComponent],
            providers: [
                {
                    provide: MatDialog,
                    useValue: {
                        open: () => ({ afterClosed: () => dialogResult }),
                    },
                },
                {
                    provide: TranslateService,
                    useValue: {
                        currentLang: 'en',
                        defaultLang: 'en',
                        onLangChange: NEVER,
                        onTranslationChange: NEVER,
                        onDefaultLangChange: NEVER,
                        get: (key: string) => of(key),
                    },
                },
            ],
        });

        fixture = TestBed.createComponent(EpgListViewComponent);
        component = fixture.componentInstance;
    });

    function setInputs(inputs: Record<string, unknown>): void {
        for (const [key, value] of Object.entries(inputs)) {
            fixture.componentRef.setInput(key, value);
        }
    }

    function rowWhen(when: EpgListRow['when']): EpgListRow {
        const row = component.rows().find((r) => r.when === when);
        expect(row).toBeDefined();
        return row as EpgListRow;
    }

    /** A list of 400 px that scrolls, each row of 60 px at `rowTop()` in it. */
    function layRowsAt(rowTop: () => number): void {
        jest.spyOn(
            Element.prototype,
            'getBoundingClientRect'
        ).mockImplementation(function (this: Element) {
            const top = this.matches('.g-row') ? rowTop() : 0;
            const height = this.matches('.g-row') ? 60 : 400;
            return { top, bottom: top + height, height } as DOMRect;
        });
        jest.spyOn(
            HTMLElement.prototype,
            'clientHeight',
            'get'
        ).mockReturnValue(400);
        jest.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(
            2000
        );
    }

    it('renders the list when programmes exist for the current day', () => {
        setInputs({ programs: [programAt(0, 120, 'Now')] });
        expect(component.renderState()).toBe('list');
        expect(component.emptyStateReason()).toBe('none');
    });

    // 3R-BANDE-GUIDE-MOT-TIMELINE-EN-DUR-F4: an M3U channel without a guide
    // wrote an English word, hard-coded, under its name.
    it('names the guide in the app’s language when the host names no source', () => {
        setInputs({ channelName: 'Infos 1' });
        fixture.detectChanges();
        const label = () =>
            fixture.nativeElement.querySelector('.src').textContent.trim();
        expect(label()).toBe('EPG.GUIDE.TITLE');

        setInputs({ sourceLabel: 'Stalker' });
        fixture.detectChanges();
        expect(label()).toBe('Stalker');
    });

    // C531 A (A2): as in the ribbon, the ring goes to what is on the screen.
    it('rings the live row, unless an archive plays', () => {
        const live = programAt(-1, 120, 'Now');
        const ringed = () =>
            fixture.nativeElement.querySelector(
                'app-epg-list-view-row.watched[data-when="now"]'
            ) !== null;
        setInputs({ programs: [live] });
        fixture.detectChanges();
        expect(ringed()).toBe(true);

        setInputs({ activeProgram: programAt(-240, 60, 'Earlier') });
        fixture.detectChanges();
        expect(ringed()).toBe(false);

        setInputs({ activeProgram: live });
        fixture.detectChanges();
        expect(ringed()).toBe(true);
    });

    // 5-GUIDE-DIRECT-PLACE-1RE-IMAGE-F7: two frames later, each channel opened
    // showed the top of its day, then jumped.
    it('opens each channel on the programme on air before any frame runs', () => {
        jest.spyOn(window, 'requestAnimationFrame').mockReturnValue(1);
        const scrollTo = jest
            .spyOn(HTMLElement.prototype, 'scrollTo')
            .mockImplementation(() => undefined);
        jest.spyOn(
            Element.prototype,
            'getBoundingClientRect'
        ).mockImplementation(function (this: Element) {
            const top = !this.matches('.g-row')
                ? 0
                : this.textContent?.includes('Second')
                  ? 900
                  : 600;
            return { top, bottom: top + 60, height: 60 } as DOMRect;
        });
        try {
            setInputs({ programs: [programAt(-1, 120, 'First')] });
            fixture.detectChanges();
            expect(scrollTo).toHaveBeenLastCalledWith({
                top: 592,
                behavior: 'auto',
            });

            // Left scrolled away from its programme, its strip shown.
            component.nowStripVisible.set(true);
            setInputs({
                programs: [programAt(-2, 120, 'Second')],
                channelName: 'Other',
            });
            fixture.detectChanges();
            expect(scrollTo).toHaveBeenLastCalledWith({
                top: 892,
                behavior: 'auto',
            });
            expect(component.nowStripVisible()).toBe(false);
        } finally {
            jest.restoreAllMocks();
        }
    });

    // 5-CHAINE-OUVERTE-PROGRAMME-DU-PC-F5: this PC's guide, then the provider's.
    it('keeps the day chosen when another guide comes for the same channel', () => {
        const guide = (title: string) => [
            programAt(-1, 120, title),
            programAt(1440, 60, `${title} tomorrow`),
        ];
        setInputs({ programs: guide('A'), archiveContextKey: 'one' });
        fixture.detectChanges();
        component.stepDay('next');
        fixture.detectChanges();

        setInputs({ programs: [...guide('B'), programAt(1500, 60)] });
        fixture.detectChanges();
        expect(component.isViewToday()).toBe(false);

        setInputs({ programs: guide('C'), archiveContextKey: 'two' });
        fixture.detectChanges();
        expect(component.isViewToday()).toBe(true);
    });

    // 5-GUIDE-DEFILE-SANS-REVERIFIER-F7: heard in the template, each step of
    // the scroll checked the guide and every component above it.
    it('checks nothing while its list scrolls, until the strip changes', async () => {
        let rowTop = 0;
        layRowsAt(() => rowTop);
        try {
            setInputs({ programs: [programAt(-1, 120, 'Now')] });
            fixture.detectChanges();
            await fixture.whenStable();
            let checks = 0;
            afterEveryRender(() => checks++, {
                injector: TestBed.inject(Injector),
            });
            const settle = () =>
                new Promise((resolve) => setTimeout(resolve, 30));
            const scrollTo = async (top: number) => {
                rowTop = top;
                fixture.nativeElement
                    .querySelector('.g-list')
                    .dispatchEvent(new Event('scroll'));
                await settle();
            };
            // The counter asks for a first check itself.
            await settle();
            checks = 0;

            await scrollTo(-10);
            await scrollTo(-20);
            expect(checks).toBe(0);

            await scrollTo(-200);
            expect(component.nowStripVisible()).toBe(true);
            expect(
                fixture.nativeElement.querySelector('.ns-jump')
            ).toBeTruthy();
            expect(checks).toBeGreaterThan(0);
        } finally {
            jest.restoreAllMocks();
        }
    });

    // DEFAUT-GUIDE-RESTE-SUR-LA-VEILLE-F8: left open past midnight, the list
    // kept the day before, and did not offer « Now » either.
    it('goes on to the new day at midnight when left on now, and stays where it was moved', () => {
        let rowTop = 0;
        layRowsAt(() => rowTop);
        jest.useFakeTimers();
        const pass = (minutes: number) => {
            jest.advanceTimersByTime(minutes * 60_000);
            fixture.detectChanges();
        };
        const moveTo = (top: number) => {
            rowTop = top;
            fixture.nativeElement
                .querySelector('.g-list')
                .dispatchEvent(new Event('scroll'));
        };
        /** From 23:00 to 1:30: the days said, what is on air, « Now » offered. */
        const throughTheNight = (move: () => void, tomorrowToo = true) => {
            jest.setSystemTime(new Date(2026, 8, 6, 23, 0));
            rowTop = 0;
            fixture.destroy();
            fixture = TestBed.createComponent(EpgListViewComponent);
            component = fixture.componentInstance;
            const days: string[] = [];
            component.selectedDateChange.subscribe((day) => days.push(day));
            const programs = [
                programAt(-120, 130, 'Evening'),
                programAt(10, 110, 'Film'),
                programAt(120, 60, 'Night'),
            ];
            setInputs({ programs: programs.slice(0, tomorrowToo ? 3 : 1) });
            fixture.detectChanges();
            move();
            pass(59);
            pass(1);
            pass(90);
            return [
                days,
                component.nowRow()?.program.title,
                component.showJump(),
            ];
        };
        try {
            // Left on now, whose row went off screen by itself.
            expect(throughTheNight(() => (rowTop = -200))).toEqual([
                ['2026-09-07'],
                'Night',
                false,
            ]);
            // Moved ahead of now, which came there by itself.
            expect(
                throughTheNight(() => {
                    moveTo(-200);
                    rowTop = 100;
                })
            ).toEqual([['2026-09-07'], 'Night', false]);
            // Moved elsewhere.
            expect(throughTheNight(() => moveTo(-200))).toEqual([
                [],
                undefined,
                true,
            ]);
            // Nothing to show on the new day.
            expect(throughTheNight(() => undefined, false)).toEqual([
                [],
                undefined,
                true,
            ]);
        } finally {
            fixture.destroy();
            jest.useRealTimers();
            jest.restoreAllMocks();
        }
    });

    it('shows the loading state regardless of programmes', () => {
        setInputs({ programs: [programAt(0, 60)], loading: true });
        expect(component.renderState()).toBe('loading');
    });

    it('falls back to channel-unmapped when there are no programmes', () => {
        setInputs({ programs: [] });
        expect(component.renderState()).toBe('channel-unmapped');
    });

    it('honours an explicit empty reason from the host', () => {
        setInputs({ programs: [], emptyReason: 'provider-no-epg' });
        expect(component.renderState()).toBe('provider-no-epg');
    });

    it('honours a controlled non-today selectedDate', () => {
        const future = programAt(3 * 1440, 60);
        setInputs({
            programs: [future],
            selectedDate: localDateKey(future.start),
        });
        expect(component.renderState()).toBe('list');
    });

    it('reports empty-day for a day without programmes, and follows a programmatic selectedDate change from the host', () => {
        const future = programAt(3 * 1440, 60);
        setInputs({ programs: [future] });
        expect(component.renderState()).toBe('empty-day');
        setInputs({ selectedDate: localDateKey(future.start) });
        expect(component.renderState()).toBe('list');
    });

    it('shows the date stepper for list + empty-day, hides it with no EPG anywhere', () => {
        setInputs({ programs: [programAt(0, 120)] });
        expect(component.showDateStepper()).toBe(true);

        setInputs({ programs: [programAt(3 * 1440, 60)] });
        expect(component.renderState()).toBe('empty-day');
        expect(component.showDateStepper()).toBe(true);

        setInputs({ programs: [] });
        expect(component.showDateStepper()).toBe(false);

        setInputs({ programs: [], emptyReason: 'provider-no-epg' });
        expect(component.showDateStepper()).toBe(false);
    });

    it('shows the Now jump only off-today or while watching archive', () => {
        setInputs({ programs: [programAt(0, 120)], isLivePlayback: true });
        expect(component.showJump()).toBe(false); // today + live

        setInputs({ isLivePlayback: false });
        expect(component.showJump()).toBe(true); // watching archive
    });

    it('emits returnToLive when the on-now row is activated', () => {
        setInputs({ programs: [programAt(-30, 60, 'Live')] });
        let returned = false;
        component.returnToLive.subscribe(() => (returned = true));

        component.onRowActivate(rowWhen('now'));
        expect(returned).toBe(true);
    });

    it('emits a timeshift activation when a catch-up row is activated', () => {
        // Anchor the viewed day to the fixture's own day: a "3 hours ago"
        // programme belongs to *yesterday* when the suite runs 00:00–02:00
        // local, and today's row filter would drop it (midnight flakiness).
        const past = programAt(-180, 60, 'Earlier');
        setInputs({
            programs: [past],
            selectedDate: localDateKey(past.start),
            archivePlaybackAvailable: true,
            archiveDays: 7,
        });
        const events: string[] = [];
        component.programActivated.subscribe((e) => events.push(e.type));

        component.onRowActivate(rowWhen('past'));
        expect(events).toEqual(['timeshift']);
    });

    it('does not activate a past row when catch-up is unavailable', () => {
        const past = programAt(-180, 60, 'Earlier');
        setInputs({
            programs: [past],
            selectedDate: localDateKey(past.start),
            archivePlaybackAvailable: false,
        });
        const events: string[] = [];
        component.programActivated.subscribe((e) => events.push(e.type));
        let returned = false;
        component.returnToLive.subscribe(() => (returned = true));

        component.onRowActivate(rowWhen('past'));
        expect(events).toEqual([]);
        expect(returned).toBe(false);
    });

    it('emits timeshift from the explicit Watch affordance', () => {
        const past = programAt(-180, 60, 'Earlier');
        setInputs({
            programs: [past],
            selectedDate: localDateKey(past.start),
            archivePlaybackAvailable: true,
            archiveDays: 7,
        });
        const events: string[] = [];
        component.programActivated.subscribe((e) => events.push(e.type));

        component.onWatch(rowWhen('past'));
        expect(events).toEqual(['timeshift']);
    });

    it('opens details and reacts to a timeshift dialog result', () => {
        const past = programAt(-180, 60, 'Earlier');
        setInputs({
            programs: [past],
            selectedDate: localDateKey(past.start),
            archivePlaybackAvailable: true,
            archiveDays: 7,
        });
        dialogResult.next('timeshift');
        const events: string[] = [];
        component.programActivated.subscribe((e) => events.push(e.type));

        component.openDetails(rowWhen('past'));
        expect(events).toEqual(['timeshift']);
    });

    it('copies an archive URL without selecting or activating playback', () => {
        const past = programAt(-180, 60, 'Earlier');
        setInputs({
            programs: [past],
            selectedDate: localDateKey(past.start),
            archivePlaybackAvailable: true,
            archiveDays: 7,
        });
        dialogResult.next('copy-catchup-url');
        const events: string[] = [];
        component.programActivated.subscribe((event) =>
            events.push(event.type)
        );
        const selection = component.selectedKey();
        component.openDetails(rowWhen('past'));
        expect(events).toEqual(['copy-catchup-url']);
        expect(component.selectedKey()).toBe(selection);
    });

    it('does not copy a programme from a dialog belonging to the previous channel', () => {
        const past = programAt(-180, 60, 'Earlier');
        setInputs({
            programs: [past],
            selectedDate: localDateKey(past.start),
            archivePlaybackAvailable: true,
            archiveDays: 7,
            archiveContextKey: 'source:channel-a',
        });
        const result = new BehaviorSubject<string | undefined>(undefined);
        jest.spyOn(TestBed.inject(MatDialog), 'open').mockReturnValue({
            afterClosed: () => result,
        } as never);
        const events: string[] = [];
        component.programActivated.subscribe((event) =>
            events.push(event.type)
        );
        component.openDetails(rowWhen('past'));
        setInputs({ archiveContextKey: 'source:channel-b' });
        result.next('copy-catchup-url');
        expect(events).toEqual([]);
    });

    it('emits the day when stepping forward', () => {
        setInputs({ programs: [programAt(-30, 60)] });
        const emitted: string[] = [];
        component.selectedDateChange.subscribe((d) => emitted.push(d));

        component.stepDay('next');
        expect(emitted).toHaveLength(1);
        expect(emitted[0]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });

    it('toggles the collapsed state through the output', () => {
        setInputs({ collapsed: false });
        const emitted: boolean[] = [];
        component.collapsedChange.subscribe((v) => emitted.push(v));

        component.toggleCollapsed();
        expect(emitted).toEqual([true]);
    });

    it('derives a live progress percentage from the summary when collapsed', () => {
        const start = new Date(Date.now() - 30 * 60_000).toISOString();
        const stop = new Date(Date.now() + 30 * 60_000).toISOString();
        setInputs({ collapsed: true, summary: { title: 'Now', start, stop } });

        expect(component.hasSummary()).toBe(true);
        expect(component.progress()).toBeGreaterThan(40);
        expect(component.progress()).toBeLessThan(60);
        expect(component.minutesLeft()).toBeGreaterThan(0);
    });

    it('offers the Guide action only when the host can open the guide, like the timeline', () => {
        fixture.detectChanges();
        expect(fixture.nativeElement.querySelector('.g-guide')).toBeNull();

        fixture.componentRef.setInput('guideAvailable', true);
        fixture.detectChanges();
        const openGuide = jest.fn();
        component.openGuide.subscribe(openGuide);
        const button = fixture.nativeElement.querySelector(
            '.g-guide'
        ) as HTMLButtonElement | null;
        expect(button).not.toBeNull();
        button?.click();
        expect(openGuide).toHaveBeenCalledTimes(1);

        // The collapsed toolbar row only carries the inline summary.
        fixture.componentRef.setInput('collapsed', true);
        fixture.detectChanges();
        expect(fixture.nativeElement.querySelector('.g-guide')).toBeNull();
    });
});

describe('EpgListViewComponent toolbar action slot', () => {
    @Component({
        imports: [EpgListViewComponent],
        template: `
            <app-epg-list-view [programs]="[]" [collapsed]="collapsed()">
                <button
                    epgToolbarAction
                    type="button"
                    data-testid="host-action"
                >
                    Host action
                </button>
            </app-epg-list-view>
        `,
    })
    class HostComponent {
        readonly collapsed = signal(false);
    }

    beforeEach(() => {
        TestBed.configureTestingModule({
            imports: [HostComponent],
            providers: [
                {
                    provide: MatDialog,
                    useValue: {
                        open: () => ({ afterClosed: () => of(undefined) }),
                    },
                },
                {
                    provide: TranslateService,
                    useValue: {
                        currentLang: 'en',
                        defaultLang: 'en',
                        onLangChange: NEVER,
                        onTranslationChange: NEVER,
                        onDefaultLangChange: NEVER,
                        get: (key: string) => of(key),
                    },
                },
            ],
        });
    });

    it('projects [epgToolbarAction] into the toolbar in both panel states', () => {
        const fixture = TestBed.createComponent(HostComponent);
        fixture.detectChanges();

        const inToolbar = () =>
            fixture.nativeElement.querySelector(
                '.g-head [data-testid="host-action"]'
            );
        expect(inToolbar()).not.toBeNull();

        fixture.componentInstance.collapsed.set(true);
        fixture.detectChanges();
        expect(inToolbar()).not.toBeNull();
    });
});
