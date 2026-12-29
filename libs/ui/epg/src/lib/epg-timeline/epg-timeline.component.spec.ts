import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { By } from '@angular/platform-browser';
import { EpgProgram } from '@iptvnator/shared/interfaces';
import { TranslateService } from '@ngx-translate/core';
import { BehaviorSubject, NEVER, of } from 'rxjs';
import { EpgTimelineTrackComponent } from './epg-timeline-track.component';
import { EpgTimelineComponent } from './epg-timeline.component';
import { TimelineBlock } from './epg-timeline.utils';
import { TIMELINE_ZOOM_MAX, TIMELINE_ZOOM_MIN } from './epg-timeline.utils';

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

/** Local yyyy-MM-dd day-key for a programme start (matches the component). */
function localDateKey(iso: string): string {
    const d = new Date(iso);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// jsdom has no Element.scrollTo. The ribbon centres today's programme as it
// renders, and goes to another day one frame after the click
// (TimelineScrollController.scrollToOffset), which can land after a test has
// ended: a missing scrollTo would throw from that frame, outside any test.
// Kept for the whole file, never removed after a test (as in
// epg-timeline-window.controller.spec.ts).
beforeAll(() => {
    if (typeof HTMLElement.prototype.scrollTo !== 'function') {
        HTMLElement.prototype.scrollTo = (() =>
            undefined) as HTMLElement['scrollTo'];
    }
});

describe('EpgTimelineComponent', () => {
    let fixture: ComponentFixture<EpgTimelineComponent>;
    let component: EpgTimelineComponent;

    beforeEach(() => {
        TestBed.configureTestingModule({
            imports: [EpgTimelineComponent],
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

        fixture = TestBed.createComponent(EpgTimelineComponent);
        component = fixture.componentInstance;
    });

    function setInputs(inputs: Record<string, unknown>): void {
        for (const [key, value] of Object.entries(inputs)) {
            fixture.componentRef.setInput(key, value);
        }
    }

    it('renders the ribbon when programmes exist for the current day', () => {
        // start at "now" (offset 0) so the date-key is always today, even when
        // the suite runs just after local midnight.
        setInputs({ programs: [programAt(0, 120, 'Now')] });
        expect(component.renderState()).toBe('ribbon');
        expect(component.emptyStateReason()).toBe('none');
    });

    // 3R-BANDE-GUIDE-MOT-TIMELINE-EN-DUR-F4: an M3U channel without a guide
    // wrote an English word, hard-coded, under its name.
    it('names the guide in the app’s language when the host names no source', () => {
        setInputs({ channelName: 'Infos 1' });
        fixture.detectChanges();
        const label = () =>
            fixture.nativeElement
                .querySelector('.epg-timeline__heading span')
                .textContent.trim();
        expect(label()).toBe('EPG.GUIDE.TITLE');

        setInputs({ sourceLabel: 'Stalker' });
        fixture.detectChanges();
        expect(label()).toBe('Stalker');
    });

    it('shows the loading state regardless of programmes', () => {
        setInputs({ programs: [programAt(0, 60)], loading: true });
        expect(component.renderState()).toBe('loading');
    });

    it('falls back to channel-unmapped when there are no programmes', () => {
        setInputs({ programs: [] });
        expect(component.renderState()).toBe('channel-unmapped');
        expect(component.emptyStateReason()).toBe('channel-unmapped');
    });

    it('honours an explicit empty reason from the host', () => {
        setInputs({ programs: [], emptyReason: 'provider-no-epg' });
        expect(component.renderState()).toBe('provider-no-epg');
    });

    it('honours a controlled non-today selectedDate instead of resetting to today', () => {
        // Data three days out (today empty). Without honouring the controlled
        // input the panel would show empty-day for today; with it, the ribbon
        // renders on the host-selected day.
        const future = programAt(3 * 1440, 60);
        setInputs({
            programs: [future],
            selectedDate: localDateKey(future.start),
        });
        expect(component.renderState()).toBe('ribbon');
    });

    it('reports empty-day for a day without programmes, and follows a programmatic selectedDate change from the host', () => {
        const future = programAt(3 * 1440, 60);
        setInputs({ programs: [future] });
        expect(component.renderState()).toBe('empty-day'); // viewing today
        setInputs({ selectedDate: localDateKey(future.start) });
        expect(component.renderState()).toBe('ribbon'); // followed the host
    });

    it('shows the ribbon controls (Now + zoom) only while a ribbon renders', () => {
        setInputs({ programs: [programAt(0, 120, 'Now')] });
        expect(component.showRibbonControls()).toBe(true);

        setInputs({ programs: [programAt(3 * 1440, 60)] }); // empty-day
        expect(component.showRibbonControls()).toBe(false);

        setInputs({ programs: [] }); // channel-unmapped
        expect(component.showRibbonControls()).toBe(false);

        setInputs({ programs: [programAt(0, 120)], loading: true });
        expect(component.showRibbonControls()).toBe(false);
    });

    it('shows the date stepper for ribbon + empty-day, hides it with no EPG anywhere', () => {
        setInputs({ programs: [programAt(0, 120)] });
        expect(component.showDateStepper()).toBe(true); // ribbon

        setInputs({ programs: [programAt(3 * 1440, 60)] });
        expect(component.renderState()).toBe('empty-day');
        expect(component.showDateStepper()).toBe(true);

        setInputs({ programs: [] });
        expect(component.renderState()).toBe('channel-unmapped');
        expect(component.showDateStepper()).toBe(false);

        setInputs({ programs: [], emptyReason: 'provider-no-epg' });
        expect(component.showDateStepper()).toBe(false);
    });

    it('only offers catch-up on past blocks when archive is available', () => {
        setInputs({
            programs: [programAt(-180, 60, 'Earlier')],
            archivePlaybackAvailable: true,
            archiveDownloadAvailable: true,
            archiveDays: 7,
        });
        const past = component.blocks().find((b) => b.when === 'past');
        expect(past).toBeDefined();
        expect(component.canCatchUp(past as TimelineBlock)).toBe(true);

        setInputs({ archivePlaybackAvailable: false });
        expect(component.canCatchUp(past as TimelineBlock)).toBe(false);
    });

    it('emits a timeshift activation when a catch-up block is clicked, told before as the button goes down on it', () => {
        const earlier = programAt(-180, 60, 'Earlier');
        setInputs({
            programs: [earlier],
            // Drawn: just after midnight, it is on the day before.
            selectedDate: localDateKey(earlier.start),
            archivePlaybackAvailable: true,
            archiveDownloadAvailable: true,
            archiveDays: 7,
        });
        const past = component.blocks().find((b) => b.when === 'past');
        expect(past).toBeDefined();
        const events: string[] = [];
        component.programActivated.subscribe((e) => events.push(e.type));

        component.onBlockClick(past as TimelineBlock);
        expect(events).toEqual(['timeshift']);

        // 5-EMISSION-PASSEE-DEMARRE-F5: what the click plays, asked before.
        fixture.detectChanges();
        const track: EpgTimelineTrackComponent = fixture.debugElement.query(
            By.directive(EpgTimelineTrackComponent)
        ).componentInstance;
        const told: unknown[] = [];
        component.programPressed.subscribe((press) => told.push(press));
        const press = {
            event: new MouseEvent('pointerdown') as PointerEvent,
            block: past as TimelineBlock,
        };
        track.blockPress.emit(press);
        expect(told).toEqual([{ event: press.event, program: earlier }]);
        setInputs({ archivePlaybackAvailable: false });
        track.blockPress.emit(press);
        expect(told).toHaveLength(1);
    });

    it('emits returnToLive when the on-now block, or its button, is clicked', () => {
        setInputs({
            programs: [programAt(-30, 60, 'Live')],
            isLivePlayback: false,
        });
        const now = component.blocks().find((b) => b.when === 'now');
        expect(now).toBeDefined();
        let returned = 0;
        component.returnToLive.subscribe(() => returned++);

        component.onBlockClick(now as TimelineBlock);
        expect(returned).toBe(1);

        // Direct asks for the channel as the button goes down on it.
        fixture.detectChanges();
        fixture.nativeElement.querySelector('[data-return-to-live]').click();
        expect(returned).toBe(2);
    });

    it.each(['copy-catchup-url', 'download-catchup'])(
        'forwards %s separately from playback and keeps selection',
        (action) => {
            const past = programAt(-180, 60, 'Earlier');
            setInputs({
                programs: [past],
                selectedDate: localDateKey(past.start),
                archivePlaybackAvailable: true,
                archiveDownloadAvailable: true,
                archiveDays: 7,
            });
            jest.spyOn(TestBed.inject(MatDialog), 'open').mockReturnValue({
                afterClosed: () => of(action),
            } as never);
            const events: string[] = [];
            component.programActivated.subscribe((event) =>
                events.push(event.type)
            );
            const selection = component.selectedKey();
            component.openDetails(
                component
                    .blocks()
                    .find((block) => block.when === 'past') as TimelineBlock
            );
            expect(events).toEqual([action]);
            expect(component.selectedKey()).toBe(selection);
        }
    );

    it.each(['copy-catchup-url', 'download-catchup'])(
        'does not dispatch %s from the previous channel dialog',
        (action) => {
            const past = programAt(-180, 60, 'Earlier');
            setInputs({
                programs: [past],
                selectedDate: localDateKey(past.start),
                archivePlaybackAvailable: true,
                archiveDownloadAvailable: true,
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
            component.openDetails(
                component
                    .blocks()
                    .find((block) => block.when === 'past') as TimelineBlock
            );
            setInputs({ archiveContextKey: 'source:channel-b' });
            result.next(action);
            expect(events).toEqual([]);
        }
    );

    it('never dispatches a download for the current programme', () => {
        setInputs({
            programs: [programAt(-10, 60, 'Current')],
            archivePlaybackAvailable: true,
            archiveDownloadAvailable: true,
            archiveDays: 7,
        });
        jest.spyOn(TestBed.inject(MatDialog), 'open').mockReturnValue({
            afterClosed: () => of('download-catchup'),
        } as never);
        const events = jest.fn();
        component.programActivated.subscribe(events);
        component.openDetails(
            component
                .blocks()
                .find((block) => block.when === 'now') as TimelineBlock
        );
        expect(events).not.toHaveBeenCalled();
    });

    it('emits the centred day when stepping forward', () => {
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

    it('derives a live progress percentage from the summary', () => {
        const start = new Date(Date.now() - 30 * 60_000).toISOString();
        const stop = new Date(Date.now() + 30 * 60_000).toISOString();
        setInputs({ collapsed: true, summary: { title: 'Now', start, stop } });

        expect(component.hasSummary()).toBe(true);
        expect(component.progress()).toBeGreaterThan(40);
        expect(component.progress()).toBeLessThan(60);
        expect(component.minutesLeft()).toBeGreaterThan(0);
    });

    it('clamps the zoom and rescales render items', () => {
        setInputs({ programs: [programAt(-60, 120, 'Wide')] });
        const before = component.renderItems().length;

        component['zoom'].zoomTo(99);
        expect(component.scale()).toBe(TIMELINE_ZOOM_MAX);
        component['zoom'].zoomTo(0);
        expect(component.scale()).toBe(TIMELINE_ZOOM_MIN);
        // render items still produced after zooming
        expect(component.renderItems().length).toBe(before);
    });

    it('cycles the zoom button through day → hours → detail → day', () => {
        setInputs({ programs: [programAt(-60, 120, 'Wide')] });
        expect(component.zoomLevel()).toBe('hours'); // default scale

        component.cycleZoom();
        expect(component.zoomLevel()).toBe('detail');
        expect(component.zoomIcon()).toBe('zoom_in');

        component.cycleZoom();
        expect(component.zoomLevel()).toBe('day');
        expect(component.zoomIcon()).toBe('zoom_out');

        component.cycleZoom();
        expect(component.zoomLevel()).toBe('hours');
        expect(component.zoomLabelKey()).toBe('EPG.TIMELINE.ZOOM_HOURS');
    });

    it('snaps a wheel-tuned scale to the next preset band when cycling', () => {
        setInputs({ programs: [programAt(-60, 120, 'Wide')] });
        component['zoom'].zoomTo(2.6); // still "hours" band, but off-preset
        expect(component.zoomLevel()).toBe('hours');
        component.cycleZoom();
        expect(component.zoomLevel()).toBe('detail');
        expect(component.scale()).toBe(3.4);
    });

    /** Turned over the ribbon, as the mouse does. */
    function wheel(init: WheelEventInit): WheelEvent {
        const event = new WheelEvent('wheel', { cancelable: true, ...init });
        fixture.nativeElement
            .querySelector('.epg-timeline__ribbon')
            .dispatchEvent(event);
        return event;
    }

    it('zooms the ribbon with Ctrl/⌘ + wheel and blocks page zoom', () => {
        setInputs({ programs: [programAt(-60, 120, 'Wide')] });
        fixture.detectChanges();
        const before = component.scale();

        const zoomIn = wheel({ deltaY: -100, ctrlKey: true });
        expect(zoomIn.defaultPrevented).toBe(true);
        expect(component.scale()).toBeGreaterThan(before);

        wheel({ deltaY: 300, metaKey: true });
        expect(component.scale()).toBeLessThan(before);
        expect(component.scale()).toBeGreaterThanOrEqual(TIMELINE_ZOOM_MIN);
    });

    it('leaves a plain wheel to native scrolling', () => {
        setInputs({ programs: [programAt(-60, 120, 'Wide')] });
        fixture.detectChanges();
        const before = component.scale();
        const plain = wheel({ deltaY: -100 });
        expect(plain.defaultPrevented).toBe(false);
        expect(component.scale()).toBe(before);
    });

    it('expands a group chip by zooming in', () => {
        setInputs({ programs: [programAt(-60, 120, 'Wide')] });
        component.onGroupExpand({
            kind: 'group',
            key: 'g',
            leftPx: 0,
            widthPx: 40,
            count: 4,
            startMs: Date.now() - 60 * 60_000,
            stopMs: Date.now(),
        });
        expect(component.scale()).toBeGreaterThan(3);
    });

    it('shows a Guide button only when the host offers a guide and emits openGuide', () => {
        setInputs({ programs: [programAt(0, 120, 'Now')] });
        fixture.detectChanges();
        expect(
            fixture.nativeElement.querySelector('.epg-timeline__guide')
        ).toBeNull();

        const openGuide = jest.fn();
        component.openGuide.subscribe(openGuide);
        setInputs({ guideAvailable: true });
        fixture.detectChanges();
        const button = fixture.nativeElement.querySelector(
            '.epg-timeline__guide'
        ) as HTMLButtonElement;
        expect(button).not.toBeNull();
        button.click();
        expect(openGuide).toHaveBeenCalledTimes(1);
    });
});

describe('EpgTimelineComponent toolbar action slot', () => {
    @Component({
        imports: [EpgTimelineComponent],
        template: `
            <app-epg-timeline [programs]="[]" [collapsed]="collapsed()">
                <button
                    epgToolbarAction
                    type="button"
                    data-testid="host-action"
                >
                    Host action
                </button>
            </app-epg-timeline>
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
                '.epg-timeline__toolbar [data-testid="host-action"]'
            );
        expect(inToolbar()).not.toBeNull();

        fixture.componentInstance.collapsed.set(true);
        fixture.detectChanges();
        expect(inToolbar()).not.toBeNull();
    });
});
