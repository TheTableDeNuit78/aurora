import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import {
    SourceCleanupEntry,
    SourceCleanupService,
} from '@iptvnator/portal/shared/data-access';
import { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { TranslateModule } from '@ngx-translate/core';
import { SourceCleanupDialogComponent } from './source-cleanup-dialog.component';

const xtream = (id: string) =>
    ({
        _id: id,
        title: `Account ${id}`,
        serverUrl: 'http://provider.example.test',
        username: 'me',
        password: 'secret',
    }) as PlaylistMeta;
const list = (id: string) =>
    ({
        _id: id,
        title: `Account ${id}`,
        url: 'http://provider.example.test/list.m3u',
    }) as PlaylistMeta;

const dead = {
    state: 'inactive',
    reason: 'expired',
    confirmedInactive: true,
    checkedAt: 1,
} as unknown as SourceCleanupEntry['health'];

const ENTRIES: SourceCleanupEntry[] = [
    { playlist: xtream('dead'), health: dead, selected: true, status: 'ready' },
    {
        playlist: xtream('gone'),
        health: dead,
        selected: true,
        status: 'deleted',
    },
    {
        playlist: xtream('stuck'),
        health: dead,
        selected: true,
        status: 'failed',
    },
    { playlist: list('busy'), selected: false, status: 'skipped' },
];

/*
 * 3R-ECRANS-IPTVNATOR-TOUS-SUPPRIMER-OU-REFAIRE-F5 (9/n): the box wrote the
 * code's own « xtream » and « m3u » beside each account.
 */
describe('SourceCleanupDialogComponent', () => {
    const phase = signal<'checking' | 'ready' | 'deleting' | 'done'>('ready');
    const model = {
        entries: signal(ENTRIES),
        phase,
        stopRequested: signal(false),
        totalSelected: signal(2),
        processed: signal(1),
        candidate: (entry: SourceCleanupEntry) =>
            ['ready', 'failed'].includes(entry.status),
        start: jest.fn().mockResolvedValue(undefined),
        dispose: jest.fn(),
        recheck: jest.fn(),
    };

    function open(): HTMLElement {
        TestBed.configureTestingModule({
            imports: [
                SourceCleanupDialogComponent,
                NoopAnimationsModule,
                TranslateModule.forRoot(),
            ],
            providers: [
                {
                    provide: MAT_DIALOG_DATA,
                    useValue: { playlists: [], protected: () => false },
                },
                { provide: MatDialogRef, useValue: { disableClose: false } },
            ],
        }).overrideComponent(SourceCleanupDialogComponent, {
            set: {
                providers: [{ provide: SourceCleanupService, useValue: model }],
            },
        });
        const fixture = TestBed.createComponent(SourceCleanupDialogComponent);
        fixture.detectChanges();
        return fixture.nativeElement as HTMLElement;
    }

    const row = (box: HTMLElement, id: string) =>
        box.querySelector(`[data-source-id="${id}"]`) as HTMLElement;
    const meta = (box: HTMLElement, id: string) =>
        row(box, id).querySelector('.source-meta')?.firstElementChild
            ?.textContent;
    const rechecks = (box: HTMLElement, id: string) =>
        row(box, id).querySelectorAll(':scope > button').length;

    beforeEach(() => phase.set('ready'));

    it('writes the kind of each account as the rest of the app does', () => {
        const box = open();
        expect(meta(box, 'dead')).toBe('Xtream');
        expect(meta(box, 'busy')).toBe('M3U');
    });

    it('titles each group, the empty ones left out', () => {
        const titles = Array.from(open().querySelectorAll('h3'), (title) =>
            title.textContent?.trim()
        );
        expect(titles).toEqual([
            'SOURCE_CLEANUP.GROUP.confirmed',
            'SOURCE_CLEANUP.GROUP.skipped',
            'SOURCE_CLEANUP.GROUP.results',
        ]);
    });

    it('checks again what is still there, never a deleted account', () => {
        const box = open();
        expect(
            ['dead', 'stuck', 'gone', 'busy'].map((id) => rechecks(box, id))
        ).toEqual([1, 1, 0, 0]);
        (
            row(box, 'stuck').querySelector(':scope > button') as HTMLElement
        ).click();
        expect(model.recheck).toHaveBeenCalledWith(ENTRIES[2]);
    });

    it('leaves only « Stop » while it deletes', () => {
        phase.set('deleting');
        const box = open();
        expect(rechecks(box, 'dead')).toBe(0);
        expect(box.querySelector('.cleanup__selection')).toBeNull();
        expect(
            Array.from(box.querySelectorAll('[appDialogFooter] button'), (b) =>
                b.textContent?.trim()
            )
        ).toEqual(['SOURCE_CLEANUP.STOP']);
    });
});
