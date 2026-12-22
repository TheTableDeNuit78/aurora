import { OverlayContainer } from '@angular/cdk/overlay';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import type { DownloadItem } from '@iptvnator/services';
import type { DownloadItemAction } from './download-actions';
import type { DownloadListItemViewModel } from './download-manager.viewmodel';
import { DownloadQueueComponent } from './download-queue.component';

// 4-22, monter ou descendre un téléchargement (Hugo, 9 Dec 2026 at 20:29:
// « Ordonner la file des téléchargements, ouais. Et quand je mets un premier,
// il se télécharge avant le deuxième. »; C553 A, A, A): ↑ ↓ on each waiting
// line, ↑ on the first one and the ⋯ menu put it first, and a line put first
// behind a server that cannot resume says so.

const TRANSLATIONS = {
    DOWNLOADS: {
        LIST: { ACTIVE: 'In progress ({{count}})', HISTORY: 'History' },
        PAUSE: 'Pause',
        RESUME: 'Resume',
        CANCEL: 'Cancel',
        COPY_URL: 'Copy download URL',
        ORDER: {
            UP: 'Move up',
            DOWN: 'Move down',
            FIRST: 'Download first',
            ARIA_UP: 'Move {{title}} up the queue',
            ARIA_DOWN: 'Move {{title}} down the queue',
            ARIA_FIRST: 'Download {{title}} first',
            WAITS_BEHIND: 'Starts right after “{{title}}”',
        },
        ARIA: { MORE_ACTIONS: 'More actions for {{title}}' },
    },
};

function createRow(
    id: number,
    status: DownloadItem['status']
): DownloadListItemViewModel {
    return {
        attentionReason: 'transfer',
        item: {
            id,
            playlistId: 'playlist-a',
            xtreamId: id * 10,
            contentType: 'vod',
            title: `Download ${id}`,
            url: `https://example.test/${id}`,
            status,
            createdAt: '2026-12-15T10:00:00Z',
        },
        episodeLabel: '',
        seriesTitle: '',
        sourceName: '',
    };
}

describe('DownloadQueueComponent — the queue order (4-22)', () => {
    let fixture: ComponentFixture<DownloadQueueComponent>;
    let overlayContainer: OverlayContainer;
    let emitted: DownloadItemAction[];

    // 1 runs; 2, 3 (paused) and 4 wait, in this order.
    const ROWS = [
        createRow(1, 'downloading'),
        createRow(2, 'queued'),
        createRow(3, 'paused'),
        createRow(4, 'queued'),
    ];

    function render(
        options: {
            canMove?: boolean;
            pendingIds?: ReadonlySet<number>;
            waitsBehindActive?: ReadonlyMap<number, number>;
        } = {}
    ): void {
        fixture.componentRef.setInput('activeItems', ROWS);
        fixture.componentRef.setInput('historyItems', []);
        fixture.componentRef.setInput(
            'pendingIds',
            options.pendingIds ?? new Set()
        );
        fixture.componentRef.setInput('canMove', options.canMove ?? true);
        fixture.componentRef.setInput(
            'waitsBehindActive',
            options.waitsBehindActive ?? new Map()
        );
        fixture.detectChanges();
    }

    function row(id: number): HTMLElement {
        const element = fixture.nativeElement.querySelector(
            `[data-test-id="download-queue-item-${id}"]`
        );
        expect(element).not.toBeNull();
        return element;
    }

    function button(
        host: ParentNode,
        action: string
    ): HTMLButtonElement | null {
        return host.querySelector<HTMLButtonElement>(
            `[data-test-action="${action}"]`
        );
    }

    async function openMenu(id: number): Promise<HTMLElement> {
        button(row(id), 'more')?.click();
        fixture.detectChanges();
        await fixture.whenStable();
        return overlayContainer.getContainerElement();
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
        translate.setTranslation('en', TRANSLATIONS);
        translate.use('en');
        overlayContainer = TestBed.inject(OverlayContainer);
        fixture = TestBed.createComponent(DownloadQueueComponent);
        emitted = [];
        fixture.componentInstance.itemAction.subscribe((action) =>
            emitted.push(action)
        );
    });

    afterEach(() => {
        overlayContainer.getContainerElement().replaceChildren();
    });

    it('shows ↑ ↓ on each waiting line only — never on the running one', () => {
        render();

        expect(button(row(1), 'move-up')).toBeNull();
        expect(button(row(1), 'move-down')).toBeNull();
        for (const id of [2, 3, 4]) {
            expect(button(row(id), 'move-up')).not.toBeNull();
            expect(button(row(id), 'move-down')).not.toBeNull();
        }
    });

    it('shows nothing where the queue cannot be reordered (the web, an older Electron)', async () => {
        render({ canMove: false });

        for (const id of [1, 2, 3, 4]) {
            expect(button(row(id), 'move-up')).toBeNull();
            expect(button(row(id), 'move-down')).toBeNull();
        }
        expect(button(await openMenu(2), 'move-first')).toBeNull();
    });

    it('↑ moves a line before the one above; on the first waiting line it puts it first', () => {
        render();

        const firstUp = button(row(2), 'move-up') as HTMLButtonElement;
        expect(firstUp.getAttribute('aria-label')).toBe(
            'Download Download 2 first'
        );
        expect(button(row(3), 'move-up')?.getAttribute('aria-label')).toBe(
            'Move Download 3 up the queue'
        );

        firstUp.click();
        button(row(3), 'move-up')?.click();
        button(row(4), 'move-up')?.click();

        expect(
            emitted.map(({ item, placement, type }) => [
                type,
                item.id,
                placement,
            ])
        ).toEqual([
            ['move', 2, { position: 'first' }],
            ['move', 3, { position: 'before', targetId: 2 }],
            ['move', 4, { position: 'before', targetId: 3 }],
        ]);
    });

    it('↓ moves a line after the one below; the last waiting line cannot go lower', () => {
        render();

        button(row(2), 'move-down')?.click();
        button(row(3), 'move-down')?.click();
        const lastDown = button(row(4), 'move-down') as HTMLButtonElement;
        expect(lastDown.disabled).toBe(true);
        lastDown.click();

        expect(
            emitted.map(({ item, placement }) => [item.id, placement])
        ).toEqual([
            [2, { position: 'after', targetId: 3 }],
            [3, { position: 'after', targetId: 4 }],
        ]);
    });

    it('« Download first » in the ⋯ menu of a waiting line, paused included', async () => {
        render();

        const menu = await openMenu(3);
        const first = button(menu, 'move-first') as HTMLButtonElement;
        expect(first.textContent?.trim()).toContain('Download first');
        first.click();

        expect(emitted).toEqual([
            expect.objectContaining({
                item: expect.objectContaining({ id: 3 }),
                placement: { position: 'first' },
                type: 'move',
            }),
        ]);
    });

    it('no « Download first » for the running line', async () => {
        render();

        expect(button(await openMenu(1), 'move-first')).toBeNull();
    });

    it('a line busy with an action cannot move', () => {
        render({ pendingIds: new Set([3]) });

        const up = button(row(3), 'move-up') as HTMLButtonElement;
        const down = button(row(3), 'move-down') as HTMLButtonElement;
        expect(up.disabled).toBe(true);
        expect(down.disabled).toBe(true);
        fixture.componentInstance.moveUp(ROWS[2]);
        fixture.componentInstance.moveDown(ROWS[2]);
        fixture.componentInstance.moveFirst(ROWS[2]);
        expect(emitted).toEqual([]);
    });

    it('put first behind a server that cannot resume, the line says it starts right after', () => {
        render({ waitsBehindActive: new Map([[2, 1]]) });

        expect(
            row(2)
                .querySelector('[data-test-id="download-waits-behind"]')
                ?.textContent?.trim()
        ).toBe('Starts right after “Download 1”');
        expect(
            row(4).querySelector('[data-test-id="download-waits-behind"]')
        ).toBeNull();
    });

    it('the note goes once another one runs', () => {
        render({ waitsBehindActive: new Map([[2, 99]]) });

        expect(
            row(2).querySelector('[data-test-id="download-waits-behind"]')
        ).toBeNull();
    });
});
