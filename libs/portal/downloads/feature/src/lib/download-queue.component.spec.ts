import { OverlayContainer } from '@angular/cdk/overlay';
import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatIconRegistry } from '@angular/material/icon';
import { MatTooltipHarness } from '@angular/material/tooltip/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import type { DownloadItem } from '@iptvnator/services';
import { textWithIconNames } from '@iptvnator/ui/icons/testing';
import type { DownloadItemAction } from './download-actions';
import type { DownloadListItemViewModel } from './download-manager.viewmodel';
import { DownloadQueueComponent } from './download-queue.component';

// The old Aurora's downloads (`notes/ecrans-ancien/telechargements.md`): two
// lists, « En cours (N) » then « Historique », one row per download with its
// ring, its state line and its buttons in words; no poster.

const TEST_TRANSLATIONS = {
    DOWNLOADS: {
        LIST: {
            ACTIVE: 'In progress ({{count}})',
            HISTORY: 'History',
        },
        BYTES_OF: '{{done}} of {{total}}',
        THROUGHPUT: {
            UNIT: { B: 'B', KB: 'KB', MB: 'MB', GB: 'GB', TB: 'TB' },
            PER_SECOND: '/s',
            REMAINING: '{{time}} left',
            TIME: {
                HOURS: '{{hours}} h {{minutes}} min',
                MINUTES: '{{minutes}} min {{seconds}} s',
                SECONDS: '{{seconds}} s',
            },
        },
        PAUSE: 'Pause',
        RESUME: 'Resume',
        RETRY: 'Retry',
        CANCEL: 'Cancel',
        PLAY: 'Play',
        REVEAL: 'Show in Folder',
        OPEN_FOLDER: 'Open folder',
        REDOWNLOAD_FILE: 'Download this file again',
        FIND_FILE: {
            ACTION: 'Find the file…',
            ARIA: 'Find the file of {{title}}',
        },
        REMOVE_FROM_LIST: 'Remove from list',
        DELETE_FROM_LIST: 'Delete from list',
        COPY_URL: 'Copy download URL',
        REMOVE_FROM_MANAGER: 'Remove from manager',
        ARCHIVE_RESTART_NOTE: 'An archive restarts from its beginning',
        SPACE: { WAITS: 'Needs {{size}} free', MAKE_ROOM: 'Make room' },
        WAITS_FOR: { WIFI: 'Waits for the Wi-Fi', INTERNET: 'No connection' },
        RETRY_ALL: 'Retry all',
        AUTO_RETRY: {
            AT: '{{reason}}, again at {{time}}',
            SOON: '{{reason}}, again soon',
            CONNECTION_LOST: 'Cut',
            REFUSED: 'Refused',
            UNREACHABLE: 'No answer',
        },
        FAILURE: {
            UNKNOWN: 'The download failed',
            DISK_FULL: 'Your disk is full',
            DISK_WRITE: 'Your disk refused the file',
            TOO_LARGE: 'Your disk takes no file that large',
            CONNECTION_LOST: 'The connection was cut',
            APP_CLOSED: 'The app was closed',
            REFUSED: 'Your provider refuses it',
            NOT_FOUND: 'Your provider did not find it',
            NOT_A_FILM: 'Your provider sent a page',
            ANOTHER_FILE: 'Your provider sent another file',
            UNREACHABLE: 'Your provider does not answer',
            ACCOUNT_IN_USE: 'Your account is in use',
            GAME_RUNNING: 'You are playing',
            ARCHIVE: 'The archive came incomplete',
        },
        STATUS: {
            QUEUED: 'Queued',
            DOWNLOADING: 'Downloading',
            PAUSED: 'Paused',
            COMPLETED: 'Completed',
            FAILED: 'Failed',
            CANCELED: 'Canceled',
            FILE_MISSING: 'File missing',
            FILE_NOT_FOUND: 'File not found',
        },
        DOWNLOAD_AGAIN: 'Download again',
        ARIA: {
            OPEN: 'Open {{title}}',
            PROGRESS: 'Download progress for {{title}}',
            PAUSE: 'Pause {{title}}',
            CANCEL: 'Cancel {{title}}',
            RESUME: 'Resume {{title}}',
            REMOVE: 'Remove {{title}} from manager',
            RETRY: 'Retry {{title}}',
            MORE_ACTIONS: 'More actions for {{title}}',
            COPY_URL: 'Copy URL for {{title}}',
            DOWNLOAD_AGAIN: 'Download {{title}} again',
        },
    },
    PORTALS: {
        MULTI_SOURCE: {
            SOURCE: 'Source',
        },
    },
};

/** The rows that belong to « Historique ». */
const HISTORY_STATUSES: readonly DownloadItem['status'][] = [
    'completed',
    'failed',
    'canceled',
];

function createItem(
    id: number,
    status: DownloadItem['status'],
    overrides: Partial<DownloadItem> = {}
): DownloadItem {
    return {
        id,
        playlistId: 'playlist-a',
        xtreamId: id * 10,
        contentType: 'vod',
        title: `Download ${id}`,
        url: `https://example.test/${id}`,
        status,
        createdAt: '2026-07-30T10:00:00Z',
        ...overrides,
    };
}

function createRow(
    id: number,
    status: DownloadItem['status'],
    overrides: Partial<DownloadListItemViewModel> = {}
): DownloadListItemViewModel {
    return {
        attentionReason: 'transfer',
        item: createItem(id, status),
        episodeLabel: '',
        seriesTitle: '',
        sourceName: '',
        ...overrides,
    };
}

describe('DownloadQueueComponent', () => {
    let fixture: ComponentFixture<DownloadQueueComponent>;
    let overlayContainer: OverlayContainer;

    function render(
        activeItems: readonly DownloadListItemViewModel[] = [],
        historyItems: readonly DownloadListItemViewModel[] = [],
        pendingIds: ReadonlySet<number> = new Set()
    ): void {
        fixture.componentRef.setInput('activeItems', activeItems);
        fixture.componentRef.setInput('historyItems', historyItems);
        fixture.componentRef.setInput('pendingIds', pendingIds);
        fixture.detectChanges();
    }

    /** One row, in the list its status belongs to. */
    function renderOne(row: DownloadListItemViewModel): void {
        const inHistory = HISTORY_STATUSES.includes(row.item.status);
        render(inHistory ? [] : [row], inHistory ? [row] : []);
    }

    function row(id: number): HTMLElement {
        const element = fixture.nativeElement.querySelector(
            `[data-test-id="download-queue-item-${id}"]`
        );
        expect(element).not.toBeNull();
        return element;
    }

    function actionButton(host: ParentNode, action: string): HTMLButtonElement {
        const button = host.querySelector<HTMLButtonElement>(
            `[data-test-action="${action}"]`
        );
        expect(button).not.toBeNull();
        return button as HTMLButtonElement;
    }

    function visibleActions(host: HTMLElement): (string | undefined)[] {
        return Array.from(
            host.querySelectorAll<HTMLButtonElement>(
                '[data-test-action]:not([data-test-action="more"])'
            )
        ).map((button) => button.dataset['testAction']);
    }

    // Each icon read as its registry name, in its place (C99 A: no icon
    // font, so no ligature text).
    function words(element: Element | null | undefined): string | undefined {
        return element ? textWithIconNames(element) : undefined;
    }

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [
                DownloadQueueComponent,
                NoopAnimationsModule,
                TranslateModule.forRoot(),
            ],
        }).compileComponents();

        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('en', TEST_TRANSLATIONS);
        translate.use('en');
        overlayContainer = TestBed.inject(OverlayContainer);
        fixture = TestBed.createComponent(DownloadQueueComponent);
    });

    afterEach(() => {
        overlayContainer.getContainerElement().replaceChildren();
    });

    it('renders « In progress (N) » then « History », omitting an empty list', () => {
        const queued = createRow(1, 'queued');
        const failed = createRow(2, 'failed');
        const running = createRow(3, 'downloading');
        const paused = createRow(4, 'paused');
        const done = createRow(5, 'completed');

        render([queued, running, paused], []);

        const activeSection: HTMLElement = fixture.nativeElement.querySelector(
            '[data-test-id="downloads-active-section"]'
        );
        expect(words(activeSection.querySelector('h2'))).toBe(
            'In progress (3)'
        );
        expect(activeSection.querySelector('.app-count-badge')).toBeNull();
        expect(activeSection.getAttribute('aria-labelledby')).toBe(
            activeSection.querySelector('h2')?.id
        );
        // Queued, running and paused share the list, in queue order.
        expect(
            Array.from(
                activeSection.querySelectorAll<HTMLElement>('[role="listitem"]')
            ).map((item) => item.dataset['testId'])
        ).toEqual([
            'download-queue-item-1',
            'download-queue-item-3',
            'download-queue-item-4',
        ]);
        expect(
            fixture.nativeElement.querySelector(
                '[data-test-id="downloads-history-section"]'
            )
        ).toBeNull();

        render([], [failed, done]);

        expect(
            fixture.nativeElement.querySelector(
                '[data-test-id="downloads-active-section"]'
            )
        ).toBeNull();
        const historySection: HTMLElement = fixture.nativeElement.querySelector(
            '[data-test-id="downloads-history-section"]'
        );
        expect(words(historySection.querySelector('h2'))).toBe('History');
        expect(
            historySection.querySelector(
                '[data-test-id="download-queue-item-2"]'
            )
        ).not.toBeNull();
        expect(
            historySection.querySelector(
                '[data-test-id="download-queue-item-5"]'
            )
        ).not.toBeNull();

        render([queued], [done]);
        expect(
            Array.from(
                (fixture.nativeElement as HTMLElement).querySelectorAll(
                    'section'
                )
            ).map((section) => section.getAttribute('data-test-id'))
        ).toEqual(['downloads-active-section', 'downloads-history-section']);

        render();

        expect(fixture.nativeElement.querySelector('section')).toBeNull();
    });

    it.each([
        ['queued', 'Queued', 'schedule'],
        ['downloading', 'Downloading', 'downloading'],
        ['paused', 'Paused', 'pause'],
        ['completed', 'Completed', 'check'],
        ['failed', 'Failed', 'error'],
        ['canceled', 'Canceled', 'close'],
    ] as const)(
        'renders translated %s status text with the old Aurora icon',
        (status, text, icon) => {
            renderOne(createRow(1, status));

            const statusPill = row(1).querySelector<HTMLElement>(
                '.download-queue__status'
            );
            expect(statusPill?.textContent).toContain(text);
            expect(statusPill?.getAttribute('role')).toBe('status');
            expect(statusPill?.getAttribute('aria-live')).toBe('polite');
            expect(statusPill?.getAttribute('aria-atomic')).toBe('true');
            expect(statusPill?.classList).toContain(
                `download-queue__status--${status}`
            );
            // The registry's icon name (C99 A: no ligature text).
            expect(
                statusPill
                    ?.querySelector('mat-icon')
                    ?.getAttribute('data-mat-icon-name')
            ).toBe(icon);
        }
    );

    it('renders a missing completed file with « Download again » and « Remove from list »', async () => {
        const viewModel = createRow(8, 'completed', {
            attentionReason: 'file-missing',
            item: createItem(8, 'completed', {
                bytesDownloaded: 2 * 1024 ** 2,
                fileAvailability: 'missing',
                filePath: '/downloads/missing.mp4',
            }),
            sourceName: 'Alpha Source',
        });
        const emitted: DownloadItemAction[] = [];
        fixture.componentInstance.itemAction.subscribe((action) =>
            emitted.push(action)
        );
        render([], [viewModel]);

        const host = row(8);
        const status = host.querySelector<HTMLElement>(
            '.download-queue__status'
        );
        // The old Aurora keeps « Terminé » on the state line and says
        // « Fichier introuvable » before the buttons, with its Wi-Fi off icon.
        expect(status?.textContent).toContain('Completed');
        // The registry's icon names (C99 A: no icon font, so no ligature text).
        expect(
            status
                ?.querySelector('mat-icon')
                ?.getAttribute('data-mat-icon-name')
        ).toBe('check');
        const notFound = host.querySelector<HTMLElement>(
            '.download-queue__actions [data-test-id="download-file-not-found"]'
        );
        expect(notFound?.textContent).toContain('File not found');
        expect(
            notFound
                ?.querySelector('mat-icon')
                ?.getAttribute('data-mat-icon-name')
        ).toBe('wifi_off');
        expect(host.classList).toContain('download-queue__item--missing');
        expect(host.classList).not.toContain('download-queue__item--completed');
        // The path stays readable on the state line.
        expect(
            host
                .querySelector('.download-queue__metadata')
                ?.getAttribute('title')
        ).toBe('/downloads/missing.mp4');
        expect(visibleActions(host)).toEqual(['redownload', 'remove']);
        expect(words(actionButton(host, 'redownload'))).toBe(
            'refresh Download again'
        );
        // Idea 145: where the PC can look for it, that comes first.
        const lost: DownloadItem[] = [];
        fixture.componentInstance.findRequested.subscribe((item) =>
            lost.push(item)
        );
        fixture.componentRef.setInput('canFindFile', true);
        render([], [viewModel]);
        expect(visibleActions(host)).toEqual([
            'find-file',
            'redownload',
            'remove',
        ]);
        const find = actionButton(host, 'find-file');
        expect(words(find)).toBe('search Find the file…');
        expect(find.getAttribute('aria-label')).toBe(
            'Find the file of Download 8'
        );
        find.click();
        expect(lost).toEqual([viewModel.item]);
        render([], [viewModel], new Set([8]));
        expect(find.disabled).toBe(true);
        render([], [viewModel]);
        expect(words(actionButton(host, 'remove'))).toBe('Remove from list');
        expect(host.querySelector('[data-test-action="play"]')).toBeNull();
        expect(host.querySelector('[data-test-action="reveal"]')).toBeNull();
        expect(host.querySelector('.download-queue__source')).toBeNull();

        actionButton(host, 'redownload').click();
        actionButton(host, 'remove').click();
        expect(emitted).toEqual([
            { type: 'redownload', item: viewModel.item },
            { type: 'remove', item: viewModel.item },
        ]);

        actionButton(host, 'more').click();
        fixture.detectChanges();
        await fixture.whenStable();

        const menu = overlayContainer.getContainerElement();
        const header = menu.querySelector<HTMLElement>(
            '.download-source-menu-header'
        );
        const copy = actionButton(menu, 'copy-url');
        expect(header?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
            'Source Alpha Source'
        );
        expect(header?.querySelector('strong')?.textContent).toContain(
            'Alpha Source'
        );
        expect(
            header &&
                header.compareDocumentPosition(copy) &
                    Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy();
        expect(menu.querySelector('[data-test-action="remove"]')).toBeNull();
    });

    it('disables Download again while pending and omits an empty source header', async () => {
        const viewModel = createRow(9, 'completed', {
            attentionReason: 'file-missing',
            item: createItem(9, 'completed', {
                fileAvailability: 'missing',
                filePath: '/downloads/missing.mp4',
            }),
            sourceName: '   ',
        });
        render([], [viewModel], new Set([9]));

        expect(actionButton(row(9), 'redownload').disabled).toBe(true);
        fixture.componentRef.setInput('pendingIds', new Set());
        fixture.detectChanges();
        actionButton(row(9), 'more').click();
        fixture.detectChanges();
        await fixture.whenStable();

        expect(
            overlayContainer
                .getContainerElement()
                .querySelector('.download-source-menu-header')
        ).toBeNull();
    });

    it.each([
        ['queued', ['pause', 'cancel'], ['copy-url']],
        ['downloading', ['pause', 'cancel'], ['copy-url']],
        ['paused', ['resume', 'cancel'], ['copy-url', 'remove']],
        ['failed', ['retry', 'remove'], ['copy-url']],
        ['canceled', ['retry', 'remove'], ['copy-url']],
        ['completed', ['play', 'redownload', 'reveal', 'remove'], ['copy-url']],
    ] as const)(
        'shows the old Aurora buttons of a %s row and keeps the source in the menu',
        async (status, rowActions, menuActions) => {
            const viewModel = createRow(7, status);
            const emitted: DownloadItemAction[] = [];
            const opened = jest.fn();
            fixture.componentInstance.itemAction.subscribe((action) =>
                emitted.push(action)
            );
            fixture.componentInstance.openRequested.subscribe(opened);
            renderOne(viewModel);

            const host = row(7);
            expect(visibleActions(host)).toEqual([...rowActions]);

            for (const action of rowActions) {
                actionButton(host, action).click();
            }
            expect(emitted.map(({ type }) => type)).toEqual([...rowActions]);

            actionButton(host, 'more').click();
            fixture.detectChanges();
            await fixture.whenStable();

            const menu = overlayContainer.getContainerElement();
            const renderedMenuActions = Array.from(
                menu.querySelectorAll<HTMLButtonElement>('[data-test-action]')
            ).map((button) => button.dataset['testAction']);
            expect(renderedMenuActions).toEqual([...menuActions]);

            const destructive = menuActions.find(
                (action) => action !== 'copy-url'
            );
            if (destructive) {
                actionButton(menu, destructive).click();
                expect(emitted.map(({ type }) => type)).toEqual([
                    ...rowActions,
                    destructive,
                ]);
            }

            for (const event of emitted) {
                expect(event.item).toBe(viewModel.item);
            }
            expect(opened).not.toHaveBeenCalled();
        }
    );

    it('shows no folder on the phone, which has none (6.3)', () => {
        const done = createRow(5, 'completed');
        render([], [done]);
        expect(visibleActions(row(5))).toContain('reveal');
        const app = globalThis as { AuroraPhone?: unknown };
        app.AuroraPhone = { tell: jest.fn(), downloads: {} };
        try {
            fixture = TestBed.createComponent(DownloadQueueComponent);
            render([], [done]);
            expect(visibleActions(row(5))).not.toContain('reveal');
        } finally {
            delete app.AuroraPhone;
        }
    });

    it('says on the phone what its network keeps waiting, and follows it (6.3)', () => {
        const app = globalThis as { AuroraPhone?: object };
        const said = () =>
            [1, 2, 3, 4].map((id) =>
                row(id)
                    .querySelector(
                        '[data-test-id="download-waits-for-network"]'
                    )
                    ?.textContent?.trim()
            );
        /** The page opens in the app, on a network he keeps for the rest. */
        const opened = (downloads?: object) => {
            app.AuroraPhone = {
                tell: jest.fn(),
                downloads,
                network: { state: 'internet', waits: true },
            };
            TestBed.resetTestingModule();
            TestBed.configureTestingModule({
                imports: [DownloadQueueComponent, TranslateModule.forRoot()],
            });
            // The one before is gone with its module, and `afterEach` opens it.
            overlayContainer = TestBed.inject(OverlayContainer);
            const translate = TestBed.inject(TranslateService);
            translate.setTranslation('en', TEST_TRANSLATIONS);
            translate.use('en');
            fixture = TestBed.createComponent(DownloadQueueComponent);
            render(rows);
            return said();
        };
        /** As `phone.js`: the state first, then the word. */
        const says = (state: string, waits: boolean) => {
            app.AuroraPhone = { ...app.AuroraPhone, network: { state, waits } };
            window.dispatchEvent(
                new CustomEvent('aurora:app', { detail: { order: 'network' } })
            );
            fixture.detectChanges();
            return said();
        };
        const rows = [
            createRow(1, 'queued'),
            createRow(2, 'downloading'),
            createRow(3, 'paused'),
            // It has a reason of its own.
            createRow(4, 'queued', {
                item: createItem(4, 'queued', {
                    errorMessage: 'DOWNLOAD_WAITS_FOR_PLACE: In use',
                }),
            }),
        ];
        const none = [undefined, undefined, undefined, undefined];
        try {
            // An app that downloads nothing: the queue is not the phone's.
            expect(opened()).toEqual(none);
            expect(opened({})).toEqual([
                'Waits for the Wi-Fi',
                ...none.slice(1),
            ]);
            expect(says('internet', false)).toEqual(none);
            expect(says('none', false)).toEqual([
                'No connection',
                ...none.slice(1),
            ]);
        } finally {
            delete app.AuroraPhone;
        }
    });

    it('writes the buttons in words, like the old Aurora', () => {
        render(
            [createRow(1, 'downloading'), createRow(2, 'paused')],
            [createRow(3, 'failed'), createRow(4, 'completed')]
        );

        expect(words(actionButton(row(1), 'pause'))).toBe('Pause');
        expect(words(actionButton(row(1), 'cancel'))).toBe('Cancel');
        expect(words(actionButton(row(2), 'resume'))).toBe('Resume');
        expect(words(actionButton(row(3), 'retry'))).toBe('Retry');
        expect(words(actionButton(row(4), 'play'))).toBe('play_arrow Play');
        // The danger buttons wear the danger colour.
        expect(actionButton(row(1), 'cancel').classList).toContain(
            'download-queue__btn--danger'
        );
        expect(actionButton(row(4), 'remove').classList).toContain(
            'download-queue__btn--danger'
        );
        expect(actionButton(row(4), 'redownload').classList).toContain(
            'download-queue__btn--ghost'
        );
    });

    it('emits copy-url with the original item only through the Material overflow menu', async () => {
        const viewModel = createRow(11, 'queued');
        const emitted = jest.fn<void, [DownloadItemAction]>();
        const opened = jest.fn();
        fixture.componentInstance.itemAction.subscribe(emitted);
        fixture.componentInstance.openRequested.subscribe(opened);
        // Built at the click: the list built one menu per line.
        const icons = jest.spyOn(
            TestBed.inject(MatIconRegistry),
            'getNamedSvgIcon'
        );
        render([viewModel]);

        expect(
            row(11).querySelector('[data-test-action="copy-url"]')
        ).toBeNull();
        expect(icons).toHaveBeenCalledWith('more_vert', '');
        expect(icons).not.toHaveBeenCalledWith('content_copy', '');
        actionButton(row(11), 'more').click();
        fixture.detectChanges();
        await fixture.whenStable();
        expect(icons).toHaveBeenCalledWith('content_copy', '');

        const copyButton = actionButton(
            overlayContainer.getContainerElement(),
            'copy-url'
        );
        expect(copyButton.closest('.mat-mdc-menu-panel')).not.toBeNull();
        expect(copyButton.textContent).toContain('Copy download URL');
        expect(copyButton.getAttribute('aria-label')).toBe(
            'Copy URL for Download 11'
        );
        copyButton.click();

        expect(emitted).toHaveBeenCalledTimes(1);
        expect(emitted.mock.calls[0][0]).toEqual({
            type: 'copy-url',
            item: viewModel.item,
        });
        expect(emitted.mock.calls[0][0].item).toBe(viewModel.item);
        expect(opened).not.toHaveBeenCalled();
    });

    it('opens the original item from its title button', () => {
        const viewModel = createRow(5, 'downloading');
        const opened: DownloadItem[] = [];
        fixture.componentInstance.openRequested.subscribe((item) =>
            opened.push(item)
        );
        render([viewModel]);

        const title = row(5).querySelector<HTMLButtonElement>(
            '[data-test-control="title"]'
        );
        expect(title?.tagName).toBe('BUTTON');
        expect(title?.type).toBe('button');
        expect(title?.getAttribute('aria-label')).toBe('Open Download 5');

        title?.click();

        expect(opened).toEqual([viewModel.item]);
        expect(opened[0]).toBe(viewModel.item);
    });

    it('asks for the offline page of a finished file still on the disk', () => {
        const done = createRow(6, 'completed', {
            item: createItem(6, 'completed', { fileAvailability: 'available' }),
        });
        const missing = createRow(7, 'completed', {
            attentionReason: 'file-missing',
            item: createItem(7, 'completed', { fileAvailability: 'missing' }),
        });
        const failed = createRow(8, 'failed');
        const opened: DownloadItem[] = [];
        const offline: DownloadItem[] = [];
        const ahead: { item: DownloadItem; urgent: boolean }[] = [];
        fixture.componentInstance.openAhead.subscribe((asked) =>
            ahead.push(asked)
        );
        fixture.componentInstance.openRequested.subscribe((item) =>
            opened.push(item)
        );
        fixture.componentInstance.offlineRequested.subscribe((item) =>
            offline.push(item)
        );
        render([], [done, missing, failed]);

        for (const id of [6, 7, 8]) {
            const title = row(id).querySelector<HTMLButtonElement>(
                '[data-test-control="title"]'
            );
            // The button goes down: the sheet is asked before the click.
            title?.dispatchEvent(
                Object.assign(new Event('pointerdown'), {
                    button: 0,
                    isPrimary: true,
                    pointerType: 'mouse',
                })
            );
            title?.click();
        }

        expect(offline).toEqual([done.item]);
        expect(opened).toEqual([missing.item, failed.item]);
        expect(ahead).toEqual([
            { item: missing.item, urgent: true },
            { item: failed.item, urgent: true },
        ]);
    });

    it('disables navigation, primary actions, overflow, and an open menu command while pending', async () => {
        const viewModel = createRow(17, 'paused');
        const emitted = jest.fn();
        const opened = jest.fn();
        fixture.componentInstance.itemAction.subscribe(emitted);
        fixture.componentInstance.openRequested.subscribe(opened);
        render([viewModel]);
        expect(row(17).getAttribute('aria-busy')).toBeNull();

        actionButton(row(17), 'more').click();
        fixture.detectChanges();
        await fixture.whenStable();
        expect(
            actionButton(overlayContainer.getContainerElement(), 'copy-url')
                .disabled
        ).toBe(false);

        fixture.componentRef.setInput('pendingIds', new Set([17]));
        fixture.detectChanges();

        const itemButtons = Array.from(
            row(17).querySelectorAll<HTMLButtonElement>('button')
        );
        expect(row(17).getAttribute('aria-busy')).toBe('true');
        expect(row(17).classList).toContain('download-queue__item--pending');
        expect(
            row(17).querySelector('.download-queue__metadata')
        ).not.toBeNull();
        // Title, Resume, Cancel and the « ⋮ ».
        expect(itemButtons).toHaveLength(4);
        expect(itemButtons.every(({ disabled }) => disabled)).toBe(true);
        expect(
            actionButton(overlayContainer.getContainerElement(), 'copy-url')
                .disabled
        ).toBe(true);

        fixture.componentInstance.emitAction('remove', viewModel.item);
        fixture.componentInstance.requestOpen(viewModel.item);
        expect(emitted).not.toHaveBeenCalled();
        expect(opened).not.toHaveBeenCalled();
    });

    it('draws a ring on every row, in the colour of its state, and clamps values', () => {
        const known = createRow(1, 'downloading', {
            item: createItem(1, 'downloading', {
                bytesDownloaded: 250,
                totalBytes: 200,
            }),
        });
        const unknown = createRow(2, 'queued', {
            item: createItem(2, 'queued', {
                bytesDownloaded: 10,
                totalBytes: undefined,
            }),
        });
        const pausedUnknown = createRow(3, 'paused', {
            item: createItem(3, 'paused', {
                bytesDownloaded: 20,
                totalBytes: 0,
            }),
        });
        const pausedKnown = createRow(4, 'paused', {
            item: createItem(4, 'paused', {
                bytesDownloaded: -50,
                totalBytes: 100,
            }),
        });
        const done = createRow(6, 'completed', {
            item: createItem(6, 'completed', { bytesDownloaded: 10 }),
        });
        const failed = createRow(7, 'failed');
        const canceled = createRow(8, 'canceled');
        render(
            [known, unknown, pausedUnknown, pausedKnown],
            [failed, canceled, done]
        );

        const rings = Array.from(
            (
                fixture.nativeElement as HTMLElement
            ).querySelectorAll<HTMLElement>('app-download-progress-ring')
        );
        expect(rings).toHaveLength(7);
        expect(
            rings.every((ring) => ring.getAttribute('role') === 'progressbar')
        ).toBe(true);
        // Determinate: a value; unknown: none, and nothing spins. Done: full.
        expect(rings.map((ring) => ring.getAttribute('aria-valuenow'))).toEqual(
            ['100', null, null, '0', null, null, '100']
        );
        expect(
            rings.map((ring) =>
                [
                    'running',
                    'queued',
                    'paused',
                    'done',
                    'failed',
                    'canceled',
                ].find((state) =>
                    ring.classList.contains(`download-ring--${state}`)
                )
            )
        ).toEqual([
            'running',
            'queued',
            'paused',
            'paused',
            'failed',
            'canceled',
            'done',
        ]);
        expect(
            fixture.nativeElement.querySelector('mat-progress-bar')
        ).toBeNull();
        expect(row(6).classList).toContain('download-queue__item--completed');
        expect(row(7).classList).toContain('download-queue__item--failed');
        expect(
            fixture.componentInstance.progressValue(
                createItem(5, 'queued', {
                    bytesDownloaded: Number.POSITIVE_INFINITY,
                    totalBytes: 100,
                })
            )
        ).toBe(0);
        expect(
            Array.from(
                (
                    fixture.nativeElement as HTMLElement
                ).querySelectorAll<HTMLElement>('.download-queue__progress')
            ).map((ring) => ring.getAttribute('aria-label'))
        ).toEqual(
            [1, 2, 3, 4, 7, 8, 6].map(
                (id) => `Download progress for Download ${id}`
            )
        );
        expect(
            fixture.nativeElement.querySelector(
                '.download-queue__progress[aria-live]'
            )
        ).toBeNull();
    });

    it('renders downloaded/total bytes and episode/error metadata without a permanent source', () => {
        const longError =
            'https://downloads.example.test/a/very/long/unbroken/path/that/must/remain/readable/error-code-connection-reset';
        const detailed = createRow(21, 'failed', {
            item: createItem(21, 'failed', {
                contentType: 'episode',
                bytesDownloaded: 1.5 * 1024 ** 2,
                totalBytes: 2 * 1024 ** 2,
                errorMessage: longError,
            }),
            episodeLabel: 'S02E04',
            seriesTitle: 'Example series',
            sourceName: 'Alpha Source',
        });
        const noSource = createRow(22, 'canceled', {
            item: createItem(22, 'canceled', {
                bytesDownloaded: undefined,
                totalBytes: undefined,
            }),
            sourceName: '   ',
        });
        // Not started: the database says `null`, whatever the type says.
        const notStarted = createRow(23, 'queued', {
            item: createItem(23, 'queued', {
                bytesDownloaded: 0,
                totalBytes: null as unknown as undefined,
            }),
        });
        render([notStarted], [detailed, noSource]);

        expect(
            row(23)
                .querySelector('.download-queue__bytes')
                ?.textContent?.replace(/\s+/g, ' ')
                .trim()
        ).toBe('0 B');

        expect(
            row(21)
                .querySelector('.download-queue__bytes')
                ?.textContent?.replace(/\s+/g, ' ')
                .trim()
        ).toBe('1.5 MB of 2 MB');
        expect(
            row(21)
                .querySelector('.download-queue__episode')
                ?.textContent?.trim()
        ).toBe('S02E04');
        expect(row(21).querySelector('.download-queue__source')).toBeNull();
        const error = row(21).querySelector<HTMLElement>(
            '.download-queue__alert .download-queue__error'
        );
        // Words the app does not know: said plainly, kept in the tooltip.
        expect(error?.textContent?.trim()).toBe('The download failed');
        expect(error?.title).toBe(longError);
        expect(row(22).querySelector('.download-queue__source')).toBeNull();
        expect(row(22).querySelector('.download-queue__alert')).toBeNull();
        expect(
            row(22)
                .querySelector('.download-queue__bytes')
                ?.textContent?.replace(/\s+/g, ' ')
                .trim()
        ).toBe('0 B');
    });

    // 3R-TELECHARGEMENT-DISQUE-PLEIN-EFFACE-F2: these came up as the main
    // process writes them, in English and behind a code.
    it.each([
        [
            'DOWNLOAD_DISK_FULL (ENOSPC): Free some space, then Retry',
            'Your disk is full',
        ],
        ['ENOSPC: no space left on device, copyfile', 'Your disk is full'],
        [
            'DOWNLOAD_DISK_WRITE_FAILED (EIO): Check the disk, then Retry',
            'Your disk refused the file',
        ],
        [
            'DOWNLOAD_NETWORK_INTERRUPTED (ECONNRESET): Retry to continue from the saved partial file',
            'The connection was cut',
        ],
        ['Transfer ended before the advertised size', 'The connection was cut'],
        ['Download interrupted by application restart', 'The app was closed'],
        [
            'DOWNLOAD_REFUSED (458): Retry to continue from the saved partial file',
            'Your provider refuses it',
        ],
        [
            'DOWNLOAD_NOT_A_FILM: The provider answered with a page',
            'Your provider sent a page',
        ],
        [
            'DOWNLOAD_ANOTHER_FILE: The provider answered with another file',
            'Your provider sent another file',
        ],
        // Refused before its first byte: axios's own message.
        ['Request failed with status code 503', 'Your provider refuses it'],
        [
            'DOWNLOAD_REFUSED (404): Retry to continue from the saved partial file',
            'Your provider did not find it',
        ],
        [
            'DOWNLOAD_TOO_LARGE_FOR_DISK: This disk takes no file over 4 GB, choose another folder',
            'Your disk takes no file that large',
        ],
        [
            'Request failed with status code 410',
            'Your provider did not find it',
        ],
        [
            'DOWNLOAD_UNREACHABLE (ENOTFOUND): Check the connection, then Retry',
            'Your provider does not answer',
        ],
        [
            'Archive download failed: the stream was interrupted, expired, exceeded the size or free-space limit, or is not a complete TS response. Retry starts from the beginning.',
            'The archive came incomplete',
        ],
    ])('says « %s » in the language', (errorMessage, shown) => {
        renderOne(
            createRow(24, 'failed', {
                item: createItem(24, 'failed', { errorMessage }),
            })
        );

        expect(
            row(24).querySelector('.download-queue__error')?.textContent?.trim()
        ).toBe(shown);
    });

    it('says when a failed film is tried again on its own, and offers to retry them all (idea 136)', () => {
        const retryAll = jest.fn();
        fixture.componentInstance.retryAllRequested.subscribe(retryAll);
        const failed = (id: number, errorMessage: string) =>
            createRow(id, 'failed', {
                item: createItem(id, 'failed', { errorMessage }),
            });
        const rows = [
            failed(1, 'DOWNLOAD_NETWORK_INTERRUPTED (ECONNRESET): Retry'),
            createRow(2, 'canceled'),
            failed(3, 'DOWNLOAD_REFUSED (503): Retry'),
            failed(4, 'DOWNLOAD_UNREACHABLE (ENOTFOUND): Retry'),
        ];
        const texts = () =>
            [1, 3, 4].map((id) =>
                row(id)
                    .querySelector('.download-queue__error')
                    ?.textContent?.trim()
            );
        const button = () =>
            fixture.nativeElement.querySelector(
                '[data-test-id="downloads-retry-all"]'
            ) as HTMLButtonElement | null;

        // One alone has its own button.
        render([createRow(9, 'queued')], rows.slice(0, 2));
        expect(button()).toBeNull();

        const at = new Date(2026, 11, 23, 14, 32).getTime();
        fixture.componentRef.setInput(
            'retryTimes',
            new Map([
                [1, at],
                [3, at],
                [4, 0],
            ])
        );
        render([createRow(9, 'queued')], rows, new Set([3]));
        expect(texts()).toEqual([
            expect.stringMatching(/^Cut, again at 0?2:32\sPM$/),
            expect.stringMatching(/^Refused, again at 0?2:32\sPM$/),
            'No answer, again soon',
        ]);
        expect(button()?.textContent?.trim()).toBe('Retry all');
        // One of them is on its way: not twice.
        expect(button()?.disabled).toBe(true);

        render([createRow(9, 'queued')], rows);
        button()?.click();
        expect(retryAll.mock.calls).toEqual([
            [[rows[0].item, rows[2].item, rows[3].item]],
        ]);
    });

    it('says a queued film waits for the account’s place, not that it failed', () => {
        const shown = (
            status: DownloadItem['status'],
            errorMessage: string
        ) => {
            renderOne(
                createRow(24, status, {
                    item: createItem(24, status, { errorMessage }),
                })
            );
            const said = row(24).querySelector('.download-queue__error');
            return {
                text: said?.textContent?.trim(),
                waiting: said?.classList.contains('is-waiting'),
            };
        };

        expect(
            shown('queued', 'DOWNLOAD_WAITS_FOR_PLACE: The account is in use')
        ).toEqual({ text: 'Your account is in use', waiting: true });
        // Idea 148.
        expect(
            shown('queued', 'DOWNLOAD_WAITS_FOR_GAME: A game is running')
        ).toEqual({ text: 'You are playing', waiting: true });
        expect(shown('failed', 'DOWNLOAD_REFUSED (458): Retry')).toEqual({
            text: 'Your provider refuses it',
            waiting: false,
        });
    });

    it('says how much room a paused film waits for, not that it failed (idea 132)', () => {
        const errorMessage = `DOWNLOAD_WAITS_FOR_SPACE (${1.5 * 1024 ** 3}): Free some space`;
        const waits = (status: DownloadItem['status']) => {
            renderOne(
                createRow(24, status, {
                    item: createItem(24, status, { errorMessage }),
                })
            );
            return row(24)
                .querySelector('[data-test-id="download-waits-for-space"]')
                ?.textContent?.trim();
        };

        expect(waits('paused')).toMatch(/^Needs 1\.5\u00a0\S+ free$/);
        expect(row(24).querySelector('.download-queue__error')).toBeNull();
        expect(visibleActions(row(24))).not.toContain('make-room');
        expect(waits('failed')).toBeUndefined();

        // The phone has a page of its own to make some (6.3).
        const app = globalThis as { AuroraPhone?: unknown };
        const tell = jest.fn();
        app.AuroraPhone = { tell, downloads: {} };
        try {
            fixture = TestBed.createComponent(DownloadQueueComponent);
            waits('paused');
            actionButton(row(24), 'make-room').click();
            expect(tell.mock.calls).toEqual([['makeRoom', 1.5 * 1024 ** 3]]);
            // Paused by him: it waits for nothing.
            renderOne(createRow(25, 'paused'));
            expect(visibleActions(row(25))).not.toContain('make-room');
        } finally {
            delete app.AuroraPhone;
        }
    });

    it('tells under an archive that it restarts, and never opens it', () => {
        const opened = jest.fn();
        fixture.componentInstance.openRequested.subscribe(opened);
        const archive = createRow(23, 'paused', {
            item: createItem(23, 'paused', { contentType: 'catchup' }),
        });
        render([archive]);

        expect(
            words(
                row(23).querySelector(
                    '.download-queue__alert .download-queue__note'
                )
            )
        ).toBe('An archive restarts from its beginning');
        const title = row(23).querySelector<HTMLButtonElement>(
            '[data-test-control="title"]'
        );
        expect(title?.disabled).toBe(true);
        fixture.componentInstance.requestOpen(archive.item);
        expect(opened).not.toHaveBeenCalled();

        // The phone goes on with what it has of it (6.5).
        const app = globalThis as { AuroraPhone?: unknown };
        app.AuroraPhone = { tell: jest.fn(), downloads: {} };
        fixture = TestBed.createComponent(DownloadQueueComponent);
        delete app.AuroraPhone;
        render([archive]);
        expect(actionButton(row(23), 'resume').ariaLabel ?? '').not.toMatch(
            /archive/i
        );
        expect(row(23).querySelector('.download-queue__alert')).toBeNull();
    });

    it('writes the sizes like the validated mock-up, in French', () => {
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', {
            DOWNLOADS: {
                ...TEST_TRANSLATIONS.DOWNLOADS,
                BYTES_OF: '{{done}} sur {{total}}',
                THROUGHPUT: {
                    ...TEST_TRANSLATIONS.DOWNLOADS.THROUGHPUT,
                    UNIT: { B: 'o', KB: 'Ko', MB: 'Mo', GB: 'Go', TB: 'To' },
                },
            },
        });
        translate.use('fr');
        render([
            createRow(31, 'paused', {
                item: createItem(31, 'paused', {
                    bytesDownloaded: 0.4 * 1024 ** 3,
                    totalBytes: 2.6 * 1024 ** 3,
                }),
            }),
        ]);

        expect(
            row(31)
                .querySelector('.download-queue__bytes')
                ?.textContent?.replace(/\s+/g, ' ')
                .trim()
        ).toBe('0,4 Go sur 2,6 Go');
    });

    it('adds the live rate and time left to a running card only', () => {
        const rateOf = jest.fn((item: DownloadItem) => ({
            rate: item.id === 41 ? 8.4 * 1024 ** 2 : 0,
            remainingSeconds: item.id === 41 ? 228 : null,
        }));
        fixture.componentRef.setInput('rateOf', rateOf);
        render([
            createRow(41, 'downloading', {
                item: createItem(41, 'downloading', {
                    bytesDownloaded: 1.2 * 1024 ** 3,
                    totalBytes: 3.1 * 1024 ** 3,
                }),
            }),
            createRow(42, 'paused', {
                item: createItem(42, 'paused', { totalBytes: 100 }),
            }),
            createRow(43, 'queued'),
        ]);

        expect(
            row(41)
                .querySelector('.download-queue__speed')
                ?.textContent?.replace(/\s+/g, ' ')
                .trim()
        ).toBe('8.4 MB/s · 1.2 GB of 3.1 GB · 3 min 48 s left');
        expect(row(42).querySelector('.download-queue__speed')).toBeNull();
        expect(row(43).querySelector('.download-queue__speed')).toBeNull();
        expect([
            ...new Set(rateOf.mock.calls.map(([item]) => item.id)),
        ]).toEqual([41]);
        // The status stays the only live region of the card.
        expect(row(41).querySelectorAll('[aria-live]')).toHaveLength(1);
    });

    it('keeps the sizes alone without a rate reader', () => {
        render([
            createRow(51, 'downloading', {
                item: createItem(51, 'downloading', {
                    bytesDownloaded: 1024,
                    totalBytes: 2048,
                }),
            }),
        ]);

        expect(row(51).querySelector('.download-queue__speed')).toBeNull();
        expect(
            row(51)
                .querySelector('.download-queue__bytes')
                ?.textContent?.replace(/\s+/g, ' ')
                .trim()
        ).toBe('1 KB of 2 KB');
    });

    it('draws no poster: the ring takes its place, like the old Aurora', () => {
        render([
            createRow(31, 'queued', {
                item: createItem(31, 'queued', {
                    title: 'Poster title',
                    posterUrl: 'https://example.test/poster.jpg',
                }),
            }),
        ]);

        expect(row(31).querySelector('img')).toBeNull();
        // No poster placeholder (the status icon is a mat-icon, role img).
        expect(row(31).querySelector('[role="img"]:not(mat-icon)')).toBeNull();
        expect(
            row(31).querySelector('[data-test-control="artwork"]')
        ).toBeNull();
        expect(row(31).firstElementChild?.tagName).toBe(
            'APP-DOWNLOAD-PROGRESS-RING'
        );
    });

    it('gives every command an item-specific accessible name, and the icon buttons a tooltip', async () => {
        const queued = createRow(41, 'queued', {
            item: createItem(41, 'queued', { title: 'Named movie' }),
        });
        const paused = createRow(42, 'paused', {
            item: createItem(42, 'paused', { title: 'Paused episode' }),
        });
        const failed = createRow(43, 'failed', {
            item: createItem(43, 'failed', { title: 'Failed movie' }),
        });
        const done = createRow(44, 'completed', {
            item: createItem(44, 'completed', { title: 'Done movie' }),
        });
        render([queued, paused], [failed, done]);

        const names = [
            [41, 'pause', 'Pause Named movie'],
            [41, 'cancel', 'Cancel Named movie'],
            [41, 'more', 'More actions for Named movie'],
            [42, 'resume', 'Resume Paused episode'],
            [43, 'retry', 'Retry Failed movie'],
            [43, 'remove', 'Remove Failed movie from manager'],
            [44, 'play', 'Play: Done movie'],
            [44, 'redownload', 'Download Done movie again'],
            [44, 'reveal', 'Show in Folder: Done movie'],
        ] as const;
        for (const [id, action, accessibleName] of names) {
            expect(
                actionButton(row(id), action).getAttribute('aria-label')
            ).toBe(accessibleName);
        }

        // The old Aurora's tooltips, on the buttons without words.
        const loader = TestbedHarnessEnvironment.loader(fixture);
        const tooltips = [
            [41, 'more', 'More actions for Named movie'],
            [44, 'redownload', 'Download this file again'],
            [44, 'reveal', 'Open folder'],
            [44, 'remove', 'Delete from list'],
        ] as const;
        for (const [id, action, text] of tooltips) {
            const tooltip = await loader.getHarness(
                MatTooltipHarness.with({
                    selector: `[data-test-id="download-queue-item-${id}"] [data-test-action="${action}"]`,
                })
            );
            await tooltip.show();
            expect(await tooltip.getTooltipText()).toBe(text);
            await tooltip.hide();
        }

        actionButton(row(41), 'more').click();
        fixture.detectChanges();
        await fixture.whenStable();
        const copyButton = actionButton(
            overlayContainer.getContainerElement(),
            'copy-url'
        );
        expect(copyButton.type).toBe('button');
        expect(copyButton.getAttribute('aria-label')).toBe(
            'Copy URL for Named movie'
        );
        copyButton.click();
        fixture.detectChanges();
        await fixture.whenStable();

        actionButton(row(42), 'more').click();
        fixture.detectChanges();
        await fixture.whenStable();
        expect(
            actionButton(
                overlayContainer.getContainerElement(),
                'remove'
            ).getAttribute('aria-label')
        ).toBe('Remove Paused episode from manager');
    });
});
