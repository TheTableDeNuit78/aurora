import { Component, viewChild } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { TranslateModule } from '@ngx-translate/core';
import { PlaylistFileImportService } from '@iptvnator/playlist/shared/util';
import {
    WORKSPACE_SHELL_ACTIONS,
    WorkspaceBackupRestoreResult,
    WorkspaceShellActions,
} from '@iptvnator/workspace/shell/util';
import { PlaylistDropZoneDirective } from './playlist-drop-zone.directive';

// 3B-SAUVEGARDE-FICHIER (Hugo, 1 Dec 2026 at 13:06: « quand je reset mon
// PC et que je remets l'application, j'ai plus qu'à déposer ce fichier, ça
// se connecte automatiquement »; 3 Dec 2026 at 19:10: « fini la sauvegarde
// dans un fichier »): the backup file dropped anywhere on the workspace —
// the first screen included — is taken back; a playlist stays a playlist.

@Component({
    template: `<div appPlaylistDropZone class="zone"></div>`,
    imports: [PlaylistDropZoneDirective],
})
class HostComponent {
    readonly zone = viewChild.required(PlaylistDropZoneDirective);
}

/** jsdom has no DragEvent nor DataTransfer: the fields the zone reads. */
function dragEvent(
    type: string,
    files: File[],
    itemTypes: string[] = files.map((file) => file.type)
): Event {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'dataTransfer', {
        value: {
            types: ['Files'],
            files,
            items: itemTypes.map((itemType) => ({
                kind: 'file',
                type: itemType,
            })),
            dropEffect: 'none',
        },
    });
    return event;
}

const backupFile = (name = 'aurora-sauvegarde-2026-12-03.json') =>
    new File(['{"kind":"iptvnator-playlist-backup"}'], name, {
        type: 'application/json',
    });

describe('PlaylistDropZoneDirective', () => {
    let importFile: jest.Mock;
    let snackOpen: jest.Mock;
    let restoreBackupFile: jest.Mock<
        Promise<WorkspaceBackupRestoreResult>,
        [File]
    >;

    function render(actions: Partial<WorkspaceShellActions> | null) {
        importFile = jest.fn().mockResolvedValue({ ok: true, title: 'list' });
        snackOpen = jest.fn();
        TestBed.configureTestingModule({
            imports: [HostComponent, TranslateModule.forRoot()],
            providers: [
                {
                    provide: PlaylistFileImportService,
                    useValue: { importFile },
                },
                { provide: MatSnackBar, useValue: { open: snackOpen } },
                ...(actions
                    ? [{ provide: WORKSPACE_SHELL_ACTIONS, useValue: actions }]
                    : []),
            ],
        });
        const fixture = TestBed.createComponent(HostComponent);
        fixture.detectChanges();
        const host = (fixture.nativeElement as HTMLElement).querySelector(
            '.zone'
        ) as HTMLElement;
        return { zone: fixture.componentInstance.zone(), host };
    }

    async function drop(host: HTMLElement, file: File): Promise<Event> {
        const event = dragEvent('drop', [file]);
        host.dispatchEvent(event);
        // The listener awaits the restore: let its promise chain settle.
        for (let i = 0; i < 10; i++) await Promise.resolve();
        return event;
    }

    beforeEach(() => {
        restoreBackupFile = jest.fn();
    });

    it('takes a dropped backup file back, never as a playlist', async () => {
        restoreBackupFile.mockResolvedValue({
            ok: true,
            restored: 2,
            failed: 0,
        });
        const { zone, host } = render({ restoreBackupFile });
        const file = backupFile();

        const event = await drop(host, file);

        expect(event.defaultPrevented).toBe(true);
        expect(restoreBackupFile).toHaveBeenCalledTimes(1);
        expect(restoreBackupFile).toHaveBeenCalledWith(file);
        expect(importFile).not.toHaveBeenCalled();
        expect(zone.overlayState()).toEqual({ kind: 'idle' });
        expect(snackOpen).toHaveBeenCalledWith(
            'WORKSPACE.SHELL.DROP_BACKUP_RESTORED',
            undefined,
            { duration: 4000 }
        );
    });

    it('knows the backup by its .json name, whatever its case or type', async () => {
        restoreBackupFile.mockResolvedValue({
            ok: true,
            restored: 1,
            failed: 0,
        });
        const { host } = render({ restoreBackupFile });
        const file = new File(['{}'], 'SAUVEGARDE.JSON');

        await drop(host, file);

        expect(restoreBackupFile).toHaveBeenCalledWith(file);
        expect(importFile).not.toHaveBeenCalled();
    });

    it('says « Reprise de ta sauvegarde » until the restore ends, even on Escape', async () => {
        let finish!: (result: WorkspaceBackupRestoreResult) => void;
        restoreBackupFile.mockReturnValue(
            new Promise((resolve) => {
                finish = resolve;
            })
        );
        const { zone, host } = render({ restoreBackupFile });

        host.dispatchEvent(dragEvent('drop', [backupFile()]));
        await Promise.resolve();
        expect(zone.overlayState()).toEqual({ kind: 'restoring' });

        // Escape, a lost focus or a second file cannot hide it mid-restore.
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        window.dispatchEvent(new Event('blur'));
        host.dispatchEvent(dragEvent('dragenter', [backupFile()]));
        const second = dragEvent('drop', [backupFile('other.json')]);
        host.dispatchEvent(second);
        expect(second.defaultPrevented).toBe(true);
        expect(zone.overlayState()).toEqual({ kind: 'restoring' });
        expect(restoreBackupFile).toHaveBeenCalledTimes(1);

        finish({ ok: true, restored: 1, failed: 0 });
        for (let i = 0; i < 10; i++) await Promise.resolve();
        expect(zone.overlayState()).toEqual({ kind: 'idle' });
    });

    it('says how many sources came back and how many failed', async () => {
        restoreBackupFile.mockResolvedValue({
            ok: true,
            restored: 2,
            failed: 1,
        });
        const { host } = render({ restoreBackupFile });

        await drop(host, backupFile());

        expect(snackOpen).toHaveBeenCalledWith(
            'WORKSPACE.SHELL.DROP_BACKUP_PARTIAL',
            undefined,
            { duration: 6000 }
        );
    });

    it.each([
        ['not-backup', 'not-backup'],
        ['read-error', 'read-error'],
        ['restore-failed', 'restore-failed'],
    ] as const)(
        'shows why a file that is no backup is refused (%s)',
        async (reason, shown) => {
            jest.useFakeTimers();
            try {
                restoreBackupFile.mockResolvedValue({ ok: false, reason });
                const { zone, host } = render({ restoreBackupFile });

                await drop(host, backupFile());

                expect(zone.overlayState()).toEqual({
                    kind: 'rejected',
                    reason: shown,
                });
                expect(snackOpen).not.toHaveBeenCalled();
                jest.advanceTimersByTime(1800);
                expect(zone.overlayState()).toEqual({ kind: 'idle' });
            } finally {
                jest.useRealTimers();
            }
        }
    );

    it('says the restore failed when it throws, and stays usable', async () => {
        restoreBackupFile.mockRejectedValueOnce(new Error('private-value'));
        const { zone, host } = render({ restoreBackupFile });

        await drop(host, backupFile());

        expect(zone.overlayState()).toEqual({
            kind: 'rejected',
            reason: 'restore-failed',
        });
        expect(JSON.stringify(snackOpen.mock.calls)).not.toContain(
            'private-value'
        );

        restoreBackupFile.mockResolvedValue({
            ok: true,
            restored: 1,
            failed: 0,
        });
        await drop(host, backupFile());
        expect(restoreBackupFile).toHaveBeenCalledTimes(2);
        expect(zone.overlayState()).toEqual({ kind: 'idle' });
    });

    it('still imports a dropped .m3u as a playlist', async () => {
        const { zone, host } = render({ restoreBackupFile });
        const file = new File(['#EXTM3U'], 'channels.m3u');

        await drop(host, file);

        expect(importFile).toHaveBeenCalledWith(file);
        expect(restoreBackupFile).not.toHaveBeenCalled();
        expect(zone.overlayState()).toEqual({ kind: 'idle' });
        expect(snackOpen).toHaveBeenCalledWith(
            'WORKSPACE.SHELL.DROP_IMPORT_SUCCESS',
            undefined,
            { duration: 3000 }
        );
    });

    it('treats a .json as before when the shell cannot restore a backup', async () => {
        const { host } = render(null);
        importFile.mockResolvedValue({ ok: false, reason: 'unsupported' });
        const file = backupFile();

        await drop(host, file);

        expect(importFile).toHaveBeenCalledWith(file);
    });

    it('names the backup while it is dragged, a playlist otherwise', () => {
        const { zone, host } = render({ restoreBackupFile });

        host.dispatchEvent(dragEvent('dragenter', [backupFile()]));
        expect(zone.overlayState()).toEqual({ kind: 'dragging', backup: true });

        host.dispatchEvent(dragEvent('dragleave', [backupFile()]));
        expect(zone.overlayState()).toEqual({ kind: 'idle' });

        host.dispatchEvent(
            dragEvent('dragenter', [new File(['#EXTM3U'], 'a.m3u')], [''])
        );
        expect(zone.overlayState()).toEqual({
            kind: 'dragging',
            backup: false,
        });
    });

    describe('a file held over a page that changes (3R-DEPOT-FICHIER-BOITE-RESTE-F4)', () => {
        const playlist = () => [new File(['#EXTM3U'], 'a.m3u')];

        /** A leave towards an element, or out of the window (null). */
        function leave(from: Element, towards: Element | null): void {
            const event = dragEvent('dragleave', playlist(), ['']);
            Object.defineProperty(event, 'relatedTarget', { value: towards });
            from.dispatchEvent(event);
        }

        function renderWithParts() {
            const { zone, host } = render(null);
            const parts = ['first', 'second'].map((name) => {
                const part = document.createElement('div');
                part.className = name;
                host.append(part);
                return part;
            });
            return { zone, first: parts[0], second: parts[1] };
        }

        it('goes as the file leaves, even when an element it was over is gone', () => {
            const { zone, first, second } = renderWithParts();
            first.dispatchEvent(dragEvent('dragenter', playlist(), ['']));
            // The page finishes loading under the file: its leave is lost.
            first.remove();
            second.dispatchEvent(dragEvent('dragenter', playlist(), ['']));
            leave(first, second);
            expect(zone.overlayState().kind).toBe('dragging');

            leave(second, null);
            expect(zone.overlayState()).toEqual({ kind: 'idle' });
        });

        it('stays while the file goes from one element of the app to another', () => {
            const { zone, first, second } = renderWithParts();
            first.dispatchEvent(dragEvent('dragenter', playlist(), ['']));
            second.dispatchEvent(dragEvent('dragenter', playlist(), ['']));
            leave(first, second);

            expect(zone.overlayState().kind).toBe('dragging');
        });

        it('goes at the first move of the mouse when the last leave was lost, and comes back if a file is still held', () => {
            const { zone, first, second } = renderWithParts();
            first.dispatchEvent(dragEvent('dragenter', playlist(), ['']));
            first.remove();
            leave(first, null);
            expect(zone.overlayState().kind).toBe('dragging');

            window.dispatchEvent(new Event('pointermove'));
            expect(zone.overlayState()).toEqual({ kind: 'idle' });

            second.dispatchEvent(dragEvent('dragover', playlist(), ['']));
            expect(zone.overlayState().kind).toBe('dragging');
        });
    });

    it('never names a backup while dragging when the shell cannot restore one', () => {
        const { zone, host } = render(null);

        host.dispatchEvent(dragEvent('dragenter', [backupFile()]));

        expect(zone.overlayState()).toEqual({
            kind: 'dragging',
            backup: false,
        });
    });
});
