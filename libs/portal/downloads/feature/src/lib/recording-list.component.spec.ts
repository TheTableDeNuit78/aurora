import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { formatDate } from '@angular/common';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { type RecordingItem, RecordingsService } from '@iptvnator/services';
import type { ScheduledRecording } from '@iptvnator/shared/interfaces';
import { textWithIconNames } from '@iptvnator/ui/icons/testing';
import type { RecordingItemAction } from './recording-actions';
import {
    RecordingListComponent,
    recordingStatsDuration,
} from './recording-list.component';
import {
    buildRecordingManagerViewModel,
    type RecordingManagerViewModel,
} from './recording-manager.viewmodel';

const TRANSLATIONS = {
    DOWNLOADS: {
        PLAY: 'Play',
        OPEN_FOLDER: 'Open folder',
        OPEN_DETAILS: 'Open details',
        MORE_ACTIONS: 'More actions',
        RECORDINGS_LIST: {
            RECORDING: 'Recording…',
            STOP: 'Stop',
            REMOVE: 'Remove',
            SCHEDULED: 'Scheduled {{when}}',
            CANCEL: 'Cancel',
            MISSED: 'Missed',
            MISSED_CLOSED: 'Aurora was closed for the whole broadcast.',
            MISSED_ASLEEP: 'The computer was asleep for the whole broadcast.',
            MISSED_ERROR: 'The recording could not start.',
        },
        STATUS: {
            COMPLETED: 'Completed',
            FAILED: 'Error',
            INTERRUPTED: 'Interrupted',
            FILE_NOT_FOUND: 'File not found',
        },
        THROUGHPUT: {
            UNIT: { B: 'B', KB: 'KB', MB: 'MB', GB: 'GB', TB: 'TB' },
        },
    },
};

// Now: 19 Nov 2026, 21:30:00 UTC. The running one started 12 min 34 s ago.
const NOW = Date.parse('2026-11-19T21:30:00Z');

function item(
    id: number,
    status: RecordingItem['status'],
    overrides: Partial<RecordingItem> = {}
): RecordingItem {
    return {
        id,
        status,
        filePath: `C:\\Videos\\Aurora\\Channel ${id}.ts`,
        channelName: `Channel ${id}`,
        startedAt: `2026-11-1${id}T20:00:00Z`,
        fileAvailability: 'available',
        ...overrides,
    };
}

function model(
    items: RecordingItem[],
    scheduled: ScheduledRecording[] = []
): RecordingManagerViewModel {
    return buildRecordingManagerViewModel({
        recordings: items,
        scheduled,
        filter: 'recording',
    });
}

function programme(
    id: string,
    programStart: string,
    overrides: Partial<ScheduledRecording> = {}
): ScheduledRecording {
    return {
        id,
        state: 'scheduled',
        channelName: `Guide ${id}`,
        programTitle: `Show ${id}`,
        programStart,
        programStop: programStart,
        captureStart: programStart,
        captureStop: programStart,
        ...overrides,
    };
}

const ITEMS: RecordingItem[] = [
    item(5, 'completed', {
        startedAt: '2026-11-15T23:00:00Z',
        endedAt: '2026-11-15T23:45:00Z',
        fileAvailability: 'missing',
    }),
    item(2, 'completed', {
        programTitle: 'Le grand voyage',
        startedAt: '2026-11-18T20:00:00Z',
        endedAt: '2026-11-18T20:52:30Z',
        fileSizeBytes: 1400 * 1024 * 1024,
    }),
    item(4, 'failed', {
        startedAt: '2026-11-16T18:00:00Z',
        fileAvailability: 'missing',
        errorMessage: 'The destination is no longer available.',
    }),
    item(1, 'recording', {
        programTitle: 'The changing night sky',
        startedAt: new Date(NOW - 754_000).toISOString(),
        fileSizeBytes: 64 * 1024 * 1024,
    }),
    item(3, 'interrupted', {
        startedAt: '2026-11-17T19:00:00Z',
        endedAt: '2026-11-17T19:14:05Z',
    }),
];

describe('RecordingListComponent', () => {
    let fixture: ComponentFixture<RecordingListComponent>;
    let actions: RecordingItemAction[];
    let opened: RecordingItem[];
    let cancelScheduled: jest.Mock;

    function render(
        items: RecordingItem[] = ITEMS,
        pendingIds: ReadonlySet<number> = new Set(),
        scheduled: ScheduledRecording[] = []
    ): void {
        fixture.componentRef.setInput('model', model(items, scheduled));
        fixture.componentRef.setInput('pendingIds', pendingIds);
        fixture.detectChanges();
    }

    function row(id: number): HTMLElement {
        const element = fixture.nativeElement.querySelector(
            `[data-test-id="recording-row-${id}"]`
        );
        expect(element).not.toBeNull();
        return element;
    }

    // Each icon read as its registry name, in its place (C99 A: no icon
    // font, so no ligature text).
    function read(host: ParentNode, selector: string): string {
        return textWithIconNames(host.querySelector(selector));
    }

    function stats(id: number): string[] {
        return Array.from(
            row(id).querySelectorAll('.recording-list__stats > span')
        ).map((part) => part.textContent?.trim() ?? '');
    }

    function action(id: number, name: string): HTMLButtonElement | null {
        return row(id).querySelector(`[data-test-action="${name}"]`);
    }

    beforeEach(async () => {
        jest.useFakeTimers();
        jest.setSystemTime(NOW);
        cancelScheduled = jest.fn(async () => true);
        await TestBed.configureTestingModule({
            imports: [
                RecordingListComponent,
                NoopAnimationsModule,
                TranslateModule.forRoot(),
            ],
            providers: [
                {
                    provide: RecordingsService,
                    useValue: { cancelScheduled },
                },
            ],
        }).compileComponents();
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('en', TRANSLATIONS);
        translate.use('en');
        fixture = TestBed.createComponent(RecordingListComponent);
        actions = [];
        opened = [];
        fixture.componentInstance.itemAction.subscribe((value) =>
            actions.push(value)
        );
        fixture.componentInstance.openRequested.subscribe((value) =>
            opened.push(value)
        );
    });

    afterEach(() => {
        fixture.destroy();
        jest.useRealTimers();
    });

    it('lists every recording in one column, newest first, without section titles', () => {
        render();

        const list = fixture.nativeElement.querySelector(
            'ul.recording-list'
        ) as HTMLElement;
        expect(
            Array.from(list.children).map((child) =>
                child.getAttribute('data-test-id')
            )
        ).toEqual([1, 2, 3, 4, 5].map((id) => `recording-row-${id}`));
        expect(fixture.nativeElement.querySelector('h2')).toBeNull();
        expect(fixture.nativeElement.querySelector('img')).toBeNull();
    });

    it('writes the old row: the dot while it records, « channel — programme », the file', () => {
        render();

        expect(row(1).querySelector('.recording-list__dot')).not.toBeNull();
        expect(row(2).querySelector('.recording-list__dot')).toBeNull();
        expect(read(row(1), '.recording-list__title')).toBe(
            'Channel 1 — The changing night sky'
        );
        expect(read(row(3), '.recording-list__title')).toBe('Channel 3');
        expect(read(row(2), '.recording-list__path')).toBe(
            'C:\\Videos\\Aurora\\Channel 2.ts'
        );
    });

    it('says the state, « N min Ns », the size and the error on one line', () => {
        render();

        // The number never parts from its unit (a no-break space).
        expect(stats(1)).toEqual(['Recording…', '12 min 34s', '64\u00a0MB']);
        expect(stats(2)).toEqual(['Completed', '52 min 30s', '1.4\u00a0GB']);
        expect(stats(3)).toEqual(['Interrupted', '14 min 5s']);
        expect(stats(4)).toEqual([
            'Error',
            'The destination is no longer available.',
        ]);
        expect(
            row(4).querySelector('.recording-list__error')?.textContent?.trim()
        ).toBe('The destination is no longer available.');
        // A file gone from the disk keeps « Completed », the old warning
        // sits before the buttons.
        expect(stats(5)).toEqual(['Completed', '45 min 0s']);
        expect(read(row(5), '[data-test-id="recording-file-not-found"]')).toBe(
            'wifi_off File not found'
        );
    });

    it('writes the size the French way on a French screen (défaut croisé #19)', () => {
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', {
            ...TRANSLATIONS,
            DOWNLOADS: {
                ...TRANSLATIONS.DOWNLOADS,
                THROUGHPUT: {
                    UNIT: { B: 'o', KB: 'Ko', MB: 'Mo', GB: 'Go', TB: 'To' },
                },
            },
        });
        translate.use('fr');
        render();

        expect(stats(1)[2]).toBe('64\u00a0Mo');
        expect(stats(2)[2]).toBe('1,4\u00a0Go');
    });

    it('counts the running time every second', () => {
        render();
        expect(stats(1)[1]).toBe('12 min 34s');

        jest.advanceTimersByTime(2000);
        fixture.detectChanges();
        expect(stats(1)[1]).toBe('12 min 36s');
    });

    it('gives each state the old buttons, in words', () => {
        render();

        expect(action(1, 'stop-recording')?.textContent?.trim()).toBe('Stop');
        expect(action(1, 'play-recording')).toBeNull();
        expect(action(1, 'remove-recording')).toBeNull();

        expect(read(row(2), '[data-test-action="play-recording"]')).toBe(
            'play_arrow Play'
        );
        expect(action(2, 'reveal-recording')?.getAttribute('aria-label')).toBe(
            'Open folder'
        );
        expect(action(2, 'remove-recording')?.getAttribute('aria-label')).toBe(
            'Remove'
        );
        expect(action(3, 'play-recording')).not.toBeNull();

        for (const id of [4, 5]) {
            expect(action(id, 'play-recording')).toBeNull();
            expect(action(id, 'reveal-recording')).toBeNull();
            expect(action(id, 'remove-recording')).not.toBeNull();
        }
        expect(action(4, 'stop-recording')).toBeNull();
    });

    it('marks the rows: red while recording or failed, faded once finished', () => {
        render();
        const has = (id: number, modifier: string) =>
            row(id).classList.contains(`recording-list__row--${modifier}`);

        expect(has(1, 'recording')).toBe(true);
        expect(has(4, 'failed')).toBe(true);
        expect([2, 3, 5].map((id) => has(id, 'done'))).toEqual([
            true,
            true,
            true,
        ]);
        expect(has(1, 'done') || has(4, 'done')).toBe(false);
    });

    it('sends the actions, opens the detail from the title, never while pending', () => {
        render();

        action(1, 'stop-recording')?.click();
        action(2, 'play-recording')?.click();
        action(2, 'reveal-recording')?.click();
        action(4, 'remove-recording')?.click();
        (
            row(2).querySelector('.recording-list__title') as HTMLButtonElement
        ).click();
        expect(actions.map(({ type, item }) => [type, item.id])).toEqual([
            ['stop', 1],
            ['play', 2],
            ['reveal', 2],
            ['remove', 4],
        ]);
        expect(opened.map(({ id }) => id)).toEqual([2]);

        render(ITEMS, new Set([2]));
        expect(action(2, 'play-recording')?.disabled).toBe(true);
        expect(row(2).getAttribute('aria-busy')).toBe('true');
        fixture.componentInstance.emitAction('play', ITEMS[1]);
        fixture.componentInstance.requestOpen(ITEMS[1]);
        expect(actions).toHaveLength(4);
        expect(opened).toHaveLength(1);
    });

    describe('programmes scheduled from the guide', () => {
        const AHEAD_LATE = programme('b', '2026-11-22T20:00:00Z');
        const AHEAD_SOON = programme('a', '2026-11-21T20:00:00Z');
        // Aired between recording 3 (17 Nov 19:00) and recording 2 (18 Nov).
        const MISSED = programme('m', '2026-11-17T20:00:00Z', {
            state: 'missed',
            missedReason: 'asleep',
        });
        // Being captured: its file is a recording row, not this one.
        const CAPTURING = programme('c', '2026-11-19T21:00:00Z', {
            state: 'recording',
            recordingId: 1,
        });
        const SCHEDULED = [AHEAD_LATE, MISSED, CAPTURING, AHEAD_SOON];

        const order = () =>
            Array.from(
                (
                    fixture.nativeElement.querySelector(
                        'ul.recording-list'
                    ) as HTMLElement
                ).children
            ).map((child) => child.getAttribute('data-test-id'));
        const scheduledRow = (id: string): HTMLElement =>
            fixture.nativeElement.querySelector(
                `[data-test-id="scheduled-row-${id}"]`
            );

        it('puts what is ahead on top, soonest first, and a missed one among the recordings by its time', () => {
            render(ITEMS, new Set(), SCHEDULED);

            expect(order()).toEqual([
                'scheduled-row-a',
                'scheduled-row-b',
                'recording-row-1',
                'recording-row-2',
                'scheduled-row-m',
                'recording-row-3',
                'recording-row-4',
                'recording-row-5',
            ]);
        });

        it('writes « Scheduled <date> » with Cancel, and a missed one red with why and ✕', () => {
            render(ITEMS, new Set(), SCHEDULED);

            const ahead = scheduledRow('a');
            expect(read(ahead, '.recording-list__title')).toBe(
                'Guide a — Show a'
            );
            expect(read(ahead, '.recording-list__stats')).toBe(
                `Scheduled ${formatDate(
                    Date.parse('2026-11-21T20:00:00Z'),
                    'dd/MM/yyyy HH:mm:ss',
                    'en-US'
                )}`
            );
            expect(read(ahead, '[data-test-action="cancel-scheduled"]')).toBe(
                'Cancel'
            );
            expect(
                ahead.classList.contains('recording-list__row--failed')
            ).toBe(false);

            const missed = scheduledRow('m');
            expect(
                missed.classList.contains('recording-list__row--failed')
            ).toBe(true);
            expect(
                Array.from(
                    missed.querySelectorAll('.recording-list__stats > span')
                ).map((part) => part.textContent?.trim())
            ).toEqual([
                'Missed',
                'The computer was asleep for the whole broadcast.',
            ]);
            expect(
                missed
                    .querySelector('[data-test-action="forget-scheduled"]')
                    ?.getAttribute('aria-label')
            ).toBe('Remove');
            expect(
                missed.querySelector('[data-test-action="cancel-scheduled"]')
            ).toBeNull();
        });

        it('cancels or forgets through the service, the button waiting for its answer', async () => {
            let answer!: (value: boolean) => void;
            cancelScheduled.mockImplementationOnce(
                () => new Promise<boolean>((done) => (answer = done))
            );
            render(ITEMS, new Set(), SCHEDULED);
            const cancel = () =>
                scheduledRow('a').querySelector(
                    '[data-test-action="cancel-scheduled"]'
                ) as HTMLButtonElement;

            cancel().click();
            cancel().click();
            fixture.detectChanges();
            expect(cancelScheduled).toHaveBeenCalledTimes(1);
            expect(cancelScheduled).toHaveBeenCalledWith('a');
            expect(cancel().disabled).toBe(true);
            expect(scheduledRow('a').getAttribute('aria-busy')).toBe('true');

            // Refused (already gone): the button comes back.
            answer(false);
            await Promise.resolve();
            await Promise.resolve();
            fixture.detectChanges();
            expect(cancel().disabled).toBe(false);

            (
                scheduledRow('m').querySelector(
                    '[data-test-action="forget-scheduled"]'
                ) as HTMLButtonElement
            ).click();
            expect(cancelScheduled).toHaveBeenLastCalledWith('m');
            // No recording action ever left for a programme.
            expect(actions).toEqual([]);
        });
    });

    it('pulses its dot like the old `recPulse`, still when motion is reduced', () => {
        const styles = readFileSync(
            join(__dirname, 'recording-list.component.scss'),
            'utf8'
        );

        expect(styles).toMatch(/animation:\s*recording-list-pulse 1\.4s/);
        expect(styles).toMatch(
            /prefers-reduced-motion: reduce\)\s*\{[^}]*\.recording-list__dot\s*\{\s*animation: none/
        );
    });
});

describe('recordingStatsDuration', () => {
    it('writes the old « N min Ns », nothing when unknown', () => {
        expect(recordingStatsDuration(null)).toBe('');
        expect(recordingStatsDuration(0)).toBe('');
        expect(recordingStatsDuration(754)).toBe('12 min 34s');
        expect(recordingStatsDuration(7505)).toBe('125 min 5s');
    });
});
