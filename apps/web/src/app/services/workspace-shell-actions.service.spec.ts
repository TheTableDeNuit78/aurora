import { Injector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';
import { LazyMatDialog } from '@iptvnator/ui/components/lazy-dialog';
import type { WorkspacePlaylistType } from '@iptvnator/workspace/shell/util';
import { hearPhoneApp } from './phone-app.lazy';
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

    // APK-MOBILE.md, 6.6: « Partager » to Aurora opens the same dialog.
    describe('what the phone was given to share', () => {
        const app = globalThis as { AuroraPhone?: { tell: jest.Mock } };
        const realFetch = globalThis.fetch;
        const tell = jest.fn();
        let heard: ((event: unknown) => void)[];
        const hear = (event: unknown) => heard.forEach((one) => one(event));

        beforeEach(() => {
            app.AuroraPhone = { tell };
            heard = [];
            const page = {
                addEventListener: (_type: string, one: typeof hear) =>
                    heard.push(one),
            };
            hearPhoneApp(page as unknown as Window, TestBed.inject(Injector));
        });

        afterEach(() => {
            delete app.AuroraPhone;
            globalThis.fetch = realFetch;
        });

        /** @param content the file's; undefined: it can no longer be read. */
        const share = async (
            text: string | null,
            name: string | null,
            content?: string
        ) => {
            const list = new Blob([content ?? '']);
            // This bench's files cannot be read by pieces.
            list.slice = () =>
                ({ text: () => Promise.resolve(content) }) as unknown as Blob;
            globalThis.fetch = jest.fn(() =>
                Promise.resolve({
                    ok: content !== undefined,
                    blob: () => Promise.resolve(list),
                })
            ) as unknown as typeof fetch;
            hear({ detail: { order: 'sharedList', args: [text, name] } });
            await opened(1);
            return open.mock.calls[0]?.[1].data;
        };

        it('says it listens, then opens on the text, to be recognised there', async () => {
            expect(tell).toHaveBeenCalledWith('hearsSharedList');
            // With it, where VLC left a film, and the night: one load of
            // main.ts for all.
            expect(tell).toHaveBeenCalledWith('hearsOtherPlayer');
            expect(tell).toHaveBeenCalledWith('nightReady');
            // Another order, of the very shape of a share: it opens nothing.
            hear({ detail: { order: 'calm', args: ['not shared', null] } });
            const text = 'http://tv.example/liste.m3u';
            expect(await share(text, null)).toEqual({ type: 'auto', text });
            expect(open).toHaveBeenCalledTimes(1);
            expect(globalThis.fetch).not.toHaveBeenCalled();
        });

        it.each([
            ['chaines.m3u8', '#EXTM3U\n', 'chaines.m3u8'],
            // Some apps lend a list under another name.
            ['Document', '#EXTM3U\n', 'Document.m3u'],
            ['notes.txt', 'Bonjour', 'notes.txt'],
            ['perdue.m3u', undefined, 'perdue.m3u'],
        ])('hands over the file « %s »', async (name, content, named) => {
            const { type, file } = await share(null, name, content);
            expect(globalThis.fetch).toHaveBeenCalledWith(
                '/aurora-shared-list'
            );
            expect(type).toBe('file');
            expect(file.name).toBe(named);
            expect(file.size).toBe(content?.length ?? 0);
        });
    });
});
