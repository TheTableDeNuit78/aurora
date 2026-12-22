import { TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';
import { LazyMatDialog } from '@iptvnator/ui/components/lazy-dialog';
import type { WorkspacePlaylistType } from '@iptvnator/workspace/shell/util';
import { AppWorkspaceShellActionsService } from './workspace-shell-actions.service';

// 3R-AJOUTER-COMPTE-NOTRE-ECRAN-F5 (Hugo, 19 Dec 2026 at 01:17 and 01:19):
// « Add an account » opens our own screen; IPTVnator's dialog stays for what
// ours does not do: a file, a pasted text, a Stalker portal, a provider's
// message, and the « Playlists M3U » card's address.
describe('AppWorkspaceShellActionsService — the add dialogs', () => {
    const open = jest.fn();
    let closed: Subject<WorkspacePlaylistType | undefined>;
    let actions: AppWorkspaceShellActionsService;

    // The library loads on demand, here as in the app.
    const dialogs = () => import('@iptvnator/playlist/import/feature');

    const opened = async (count: number) => {
        for (let turn = 0; turn < 200; turn++) {
            if (open.mock.calls.length >= count) return;
            await new Promise((resolve) => setTimeout(resolve, 5));
        }
    };

    beforeEach(() => {
        closed = new Subject();
        open.mockReset();
        open.mockImplementation(() => ({ afterClosed: () => closed }));
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: LazyMatDialog,
                    useValue: { resolve: () => Promise.resolve({ open }) },
                },
            ],
        });
        actions = TestBed.inject(AppWorkspaceShellActionsService);
    });

    it.each([[undefined], ['xtream' as const]])(
        'opens our own screen when an account is asked (%s)',
        async (type) => {
            actions.openAddPlaylistDialog(type);
            await opened(1);
            expect(open).toHaveBeenCalledTimes(1);
            expect(open.mock.calls[0][0]).toBe(
                (await dialogs()).AddAccountDialogComponent
            );
        }
    );

    it.each(['url', 'file', 'text', 'stalker', 'auto'] as const)(
        'keeps IPTVnator’s dialog for « %s »',
        async (type) => {
            actions.openAddPlaylistDialog(type);
            await opened(1);
            expect(open).toHaveBeenCalledTimes(1);
            expect(open.mock.calls[0][0]).toBe(
                (await dialogs()).AddPlaylistDialogComponent
            );
            expect(open.mock.calls[0][1].data).toEqual({ type });
            expect(open.mock.calls[0][1].backdropClass).toBeUndefined();
        }
    );

    it('goes on to IPTVnator’s dialog for the portal chosen in ours, as ours closes', async () => {
        const { AddAccountDialogComponent, AddPlaylistDialogComponent } =
            await dialogs();
        actions.openAddPlaylistDialog('xtream');
        await opened(1);
        // No load, no wait between the two: an image would fall there,
        // without a veil.
        closed.next('stalker');
        expect(open.mock.calls.map(([component]) => component)).toEqual([
            AddAccountDialogComponent,
            AddPlaylistDialogComponent,
        ]);
        // Nor a fade: its veil takes over from ours, held until then.
        expect(open.mock.calls[0][1].backdropClass).toEqual([
            'cdk-overlay-dark-backdrop',
            'app-dialog-veil-holds',
        ]);
        expect(open.mock.calls[1][1]).toMatchObject({
            data: { type: 'stalker' },
            backdropClass: [
                'cdk-overlay-dark-backdrop',
                'app-dialog-veil-follows',
            ],
        });
    });
});
