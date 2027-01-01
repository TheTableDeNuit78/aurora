import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { EMPTY } from 'rxjs';
import { signal, WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Store } from '@ngrx/store';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import {
    M3uPlaylistsShownService,
    PlaylistActions,
    StalkerPortalsShownService,
} from '@iptvnator/m3u-state';
import { StalkerPortalDiscoveryService } from '@iptvnator/portal/stalker/data-access';
import { DataService, RuntimeCapabilitiesService } from '@iptvnator/services';
import { ProviderImportCandidate } from '@iptvnator/shared/interfaces';
import { PlaylistType } from '@iptvnator/playlist/shared/ui';
import { AddPlaylistDialogComponent } from './add-playlist-dialog.component';

type ChildSignalKey =
    | 'urlUpload'
    | 'fileUpload'
    | 'textImport'
    | 'xtreamImport'
    | 'stalkerImport'
    | 'autoImport';

describe('AddPlaylistDialogComponent', () => {
    const fetchedPlaylist = {
        _id: 'fetched',
        title: 'Fetched title',
        importDate: '',
        lastUsage: '',
        count: 0,
        autoRefresh: false,
    };
    let component: AddPlaylistDialogComponent;
    let dataService: {
        sendIpcEvent: jest.Mock;
        fetchPlaylistDefinition: jest.Mock;
    };
    let dialogRef: { close: jest.Mock; beforeClosed: () => typeof EMPTY };
    let store: { dispatch: jest.Mock };
    // « Portails Stalker » (C546 D): shown here unless a test hides it.
    let stalkerShown: WritableSignal<boolean>;
    // « Playlists M3U » (#3309): shown here unless a test hides it.
    let m3uShown: WritableSignal<boolean>;

    beforeEach(() => {
        stalkerShown = signal(true);
        m3uShown = signal(true);
        dataService = {
            sendIpcEvent: jest.fn(),
            fetchPlaylistDefinition: jest
                .fn()
                .mockResolvedValue(fetchedPlaylist),
        };
        dialogRef = {
            close: jest.fn(),
            beforeClosed: () => EMPTY,
        };
        store = {
            dispatch: jest.fn(),
        };

        TestBed.configureTestingModule({
            providers: [
                {
                    provide: DataService,
                    useValue: dataService,
                },
                {
                    provide: MatDialogRef,
                    useValue: dialogRef,
                },
                {
                    provide: Store,
                    useValue: store,
                },
                {
                    provide: MatSnackBar,
                    useValue: {
                        open: jest.fn(),
                    },
                },
                {
                    provide: TranslateService,
                    useValue: {
                        instant: jest.fn((value: string) => value),
                    },
                },
                {
                    provide: MAT_DIALOG_DATA,
                    useValue: null,
                },
                {
                    provide: StalkerPortalsShownService,
                    useValue: { shown: stalkerShown },
                },
                {
                    provide: M3uPlaylistsShownService,
                    useValue: { shown: m3uShown },
                },
            ],
        });

        component = TestBed.runInInjectionContext(
            () => new AddPlaylistDialogComponent()
        );
    });

    /**
     * Replaces a read-only `viewChild` signal with a stub that resolves to a
     * minimal structural double of the child component, or to `undefined`
     * while the child is not rendered yet.
     */
    function stubChild(key: ChildSignalKey, child: object | undefined): void {
        Object.defineProperty(component, key, {
            value: jest.fn(() => child),
            configurable: true,
        });
    }

    it('adds a fetched playlist with a trimmed custom title', async () => {
        stubChild('urlUpload', {
            form: {
                valid: true,
                disable: jest.fn(),
                enable: jest.fn(),
                getRawValue: () => ({
                    playlistName: '  My Playlist  ',
                    userAgent: '  IPTVnator-Test/1.0  ',
                    playlistUrl: ' https://example.com/list.m3u ',
                }),
            },
        });

        await component.submitUrlPlaylist();

        expect(dataService.fetchPlaylistDefinition).toHaveBeenCalledWith(
            'https://example.com/list.m3u',
            'IPTVnator-Test/1.0'
        );
        expect(store.dispatch).toHaveBeenCalledWith(
            PlaylistActions.handleAddingPlaylistByUrl({
                isTemporary: false,
                playlist: {
                    ...fetchedPlaylist,
                    title: 'My Playlist',
                    filename: 'My Playlist',
                },
            })
        );
        expect(dialogRef.close).toHaveBeenCalled();
    });

    it('retains the fetched title when the optional name is blank', async () => {
        stubChild('urlUpload', {
            form: {
                valid: true,
                disable: jest.fn(),
                enable: jest.fn(),
                getRawValue: () => ({
                    playlistName: '   ',
                    userAgent: '   ',
                    playlistUrl: 'https://example.com/list.m3u',
                }),
            },
        });

        await component.submitUrlPlaylist();

        expect(dataService.fetchPlaylistDefinition).toHaveBeenCalledWith(
            'https://example.com/list.m3u',
            undefined
        );
        expect(store.dispatch).toHaveBeenCalledWith(
            PlaylistActions.handleAddingPlaylistByUrl({
                isTemporary: false,
                playlist: fetchedPlaylist,
            })
        );
        expect(dialogRef.close).toHaveBeenCalled();
    });

    it('dispatches imported text and closes the dialog', () => {
        component.uploadAsText('#EXTM3U');

        expect(store.dispatch).toHaveBeenCalledWith(
            PlaylistActions.parsePlaylist({
                uploadType: 'TEXT',
                playlist: '#EXTM3U',
                title: 'HOME.IMPORTED_AS_TEXT',
            })
        );
        expect(dialogRef.close).toHaveBeenCalled();
    });

    it('closes the dialog after a successful file import', () => {
        component.onFileImported();

        expect(dialogRef.close).toHaveBeenCalled();
    });

    it.each([
        {
            type: 'url',
            childAccessor: 'urlUpload',
            clearMethod: 'clearForm',
        },
        {
            type: 'file',
            childAccessor: 'fileUpload',
            clearMethod: 'clearSelection',
        },
        {
            type: 'text',
            childAccessor: 'textImport',
            clearMethod: 'clearForm',
        },
        {
            type: 'xtream',
            childAccessor: 'xtreamImport',
            clearMethod: 'clearForm',
        },
        {
            type: 'stalker',
            childAccessor: 'stalkerImport',
            clearMethod: 'clearForm',
        },
        {
            type: 'auto',
            childAccessor: 'autoImport',
            clearMethod: 'clearForm',
        },
    ] as const)(
        'clears the current $type import surface',
        ({ type, childAccessor, clearMethod }) => {
            const clear = jest.fn();
            stubChild(childAccessor, { [clearMethod]: clear });
            selectType(type);

            component.clearCurrentForm();

            expect(clear).toHaveBeenCalledTimes(1);
        }
    );

    it('disables clear when a file upload has no selection', () => {
        stubChild('fileUpload', {
            isImporting: () => false,
            selectedFile: () => null,
        });
        selectType('file');

        expect(component.isClearDisabled()).toBeTruthy();
    });

    it('defaults to the URL method when no deep-link type is provided', () => {
        // Constructor-injected MAT_DIALOG_DATA is null in this spec setup,
        // so the dialog should land on its default first-row method.
        expect(component.method()).toBe('url');
        expect(component.playlistType()).toBe('url');
    });

    it.each([
        ['url' as PlaylistType, 'url' as PlaylistType],
        ['file' as PlaylistType, 'file' as PlaylistType],
        ['text' as PlaylistType, 'text' as PlaylistType],
        ['xtream' as PlaylistType, 'xtream' as PlaylistType],
        ['stalker' as PlaylistType, 'stalker' as PlaylistType],
    ])(
        'opens directly on the %s method when MAT_DIALOG_DATA.type === %s (deep-link from rail / shell action)',
        (deepLinkType, expectedMethod) => {
            // Rebuild the component with a deep-link to confirm the
            // flat-method signal honours the legacy { type } payload shape.
            TestBed.resetTestingModule();
            TestBed.configureTestingModule({
                providers: [
                    { provide: DataService, useValue: dataService },
                    { provide: MatDialogRef, useValue: dialogRef },
                    { provide: Store, useValue: store },
                    { provide: MatSnackBar, useValue: { open: jest.fn() } },
                    {
                        provide: TranslateService,
                        useValue: {
                            instant: jest.fn((value: string) => value),
                        },
                    },
                    {
                        provide: MAT_DIALOG_DATA,
                        useValue: { type: deepLinkType },
                    },
                    {
                        provide: StalkerPortalsShownService,
                        useValue: { shown: stalkerShown },
                    },
                    {
                        provide: M3uPlaylistsShownService,
                        useValue: { shown: m3uShown },
                    },
                ],
            });
            const deepLinked = TestBed.runInInjectionContext(
                () => new AddPlaylistDialogComponent()
            );

            expect(deepLinked.method()).toBe(expectedMethod);
            expect(deepLinked.playlistType()).toBe(expectedMethod);
        }
    );

    describe('« Portails Stalker » (C546 D)', () => {
        const values = () =>
            component.visibleMethodOptions().map((option) => option.value);

        it('draws every method, Stalker included, while Stalker is shown', () => {
            expect(values()).toEqual([
                'url',
                'file',
                'xtream',
                'stalker',
                'text',
                'auto',
            ]);
        });

        it('draws no Stalker method while Stalker is hidden', () => {
            stalkerShown.set(false);

            expect(values()).toEqual(['url', 'file', 'xtream', 'text', 'auto']);
        });

        it('draws its pill, checked, when a pasted portal opens its form', () => {
            stalkerShown.set(false);

            component.onCandidateSelected({
                kind: 'stalker',
                confidence: 'high',
            } as ProviderImportCandidate);

            expect(component.method()).toBe('stalker');
            expect(values()).toContain('stalker');
            expect(component.selectedMethod().value).toBe('stalker');
        });

        it('keeps that pill to the end of the dialog once its form was open', () => {
            stalkerShown.set(false);
            component.onCandidateSelected({
                kind: 'stalker',
                confidence: 'high',
            } as ProviderImportCandidate);

            // A look back at the paste, then at another method: the pill
            // stays, so the Stalker draft is one click away.
            component.selectMethod('auto');
            expect(values()).toContain('stalker');
            component.selectMethod('url');

            expect(values()).toEqual([
                'url',
                'file',
                'xtream',
                'stalker',
                'text',
                'auto',
            ]);
        });

        it('never draws the pill for a method only looked at, not Stalker', () => {
            stalkerShown.set(false);

            component.selectMethod('xtream');
            component.selectMethod('auto');

            expect(values()).not.toContain('stalker');
        });

        it('opens on the URL method when a caller asks for a hidden Stalker', () => {
            stalkerShown.set(false);
            TestBed.resetTestingModule();
            TestBed.configureTestingModule({
                providers: [
                    { provide: DataService, useValue: dataService },
                    { provide: MatDialogRef, useValue: dialogRef },
                    { provide: Store, useValue: store },
                    { provide: MatSnackBar, useValue: { open: jest.fn() } },
                    {
                        provide: TranslateService,
                        useValue: { instant: jest.fn((key: string) => key) },
                    },
                    {
                        provide: MAT_DIALOG_DATA,
                        useValue: { type: 'stalker' },
                    },
                    {
                        provide: StalkerPortalsShownService,
                        useValue: { shown: stalkerShown },
                    },
                    {
                        provide: M3uPlaylistsShownService,
                        useValue: { shown: m3uShown },
                    },
                ],
            });
            const deepLinked = TestBed.runInInjectionContext(
                () => new AddPlaylistDialogComponent()
            );

            expect(deepLinked.method()).toBe('url');
            expect(
                deepLinked.visibleMethodOptions().map((option) => option.value)
            ).not.toContain('stalker');
        });
    });

    describe('« Playlists M3U » hidden (#3309)', () => {
        const values = () =>
            component.visibleMethodOptions().map((option) => option.value);

        beforeEach(() => {
            m3uShown.set(false);
            component = TestBed.runInInjectionContext(
                () => new AddPlaylistDialogComponent()
            );
        });

        it('opens on an Xtream account, with no M3U method', () => {
            expect(component.method()).toBe('xtream');
            expect(values()).toEqual(['xtream', 'stalker', 'auto']);
        });

        it('draws the M3U methods once a pasted list opens one of them, to the end', () => {
            component.onCandidateSelected({
                kind: 'm3u-url',
                confidence: 'high',
            } as ProviderImportCandidate);
            expect(component.method()).toBe('url');

            component.selectMethod('auto');
            expect(values()).toEqual([
                'url',
                'file',
                'xtream',
                'stalker',
                'text',
                'auto',
            ]);
        });
    });

    describe('auto-detect candidate handoff', () => {
        const applyPrefill = () =>
            (
                component as unknown as { applyPendingPrefill(): void }
            ).applyPendingPrefill();

        it.each([
            ['xtream', 'xtream'],
            ['stalker', 'stalker'],
            ['m3u-url', 'url'],
            ['m3u-text', 'text'],
        ] as const)(
            'switches to the %s import form for a %s candidate',
            (kind, expectedMethod) => {
                component.onCandidateSelected({
                    kind,
                    confidence: 'high',
                } as ProviderImportCandidate);

                expect(component.method()).toBe(expectedMethod);
            }
        );

        it('prefills the xtream form once the child exists and clears the pending candidate', () => {
            const patchValue = jest.fn();
            stubChild('xtreamImport', { form: { patchValue } });

            component.onCandidateSelected({
                kind: 'xtream',
                confidence: 'high',
                serverUrl: 'http://tv.example.com:8080',
                username: 'alice',
                password: 's3cret',
                suggestedTitle: 'tv.example.com',
            });
            applyPrefill();

            expect(patchValue).toHaveBeenCalledWith({
                title: 'tv.example.com',
                serverUrl: 'http://tv.example.com:8080',
                username: 'alice',
                password: 's3cret',
            });

            // A second run must be a no-op — the candidate was consumed.
            applyPrefill();
            expect(patchValue).toHaveBeenCalledTimes(1);
        });

        it('drops the candidate when the user switches to another method first', () => {
            const patchValue = jest.fn();
            stubChild('xtreamImport', { form: { patchValue } });

            component.onCandidateSelected({
                kind: 'xtream',
                confidence: 'high',
                username: 'alice',
            });
            // The user clicks another tile before the xtream form mounted.
            component.method.set('file');
            applyPrefill();

            // Coming back to the xtream form later must not prefill it.
            component.method.set('xtream');
            applyPrefill();

            expect(patchValue).not.toHaveBeenCalled();
        });

        it('keeps the candidate pending while the target form does not exist yet', () => {
            stubChild('xtreamImport', undefined);
            const patchValue = jest.fn();

            component.onCandidateSelected({
                kind: 'xtream',
                confidence: 'high',
                username: 'alice',
            });
            applyPrefill();

            // Child appears on a later change-detection pass.
            stubChild('xtreamImport', { form: { patchValue } });
            applyPrefill();

            expect(patchValue).toHaveBeenCalledWith(
                expect.objectContaining({ username: 'alice' })
            );
        });

        it('prefills the stalker form including identity fields', () => {
            const patchValue = jest.fn();
            stubChild('stalkerImport', { form: { patchValue } });

            component.onCandidateSelected({
                kind: 'stalker',
                confidence: 'high',
                portalUrl: 'http://stb.example.com/c/',
                macAddress: '00:1A:79:12:34:56',
                serialNumber: 'SN123',
                deviceId1: 'a'.repeat(64),
                deviceId2: 'b'.repeat(64),
                signature1: 'c'.repeat(64),
                signature2: 'd'.repeat(64),
                username: 'stbuser',
                password: 'stbpass',
                suggestedTitle: 'stb.example.com',
            });
            applyPrefill();

            expect(patchValue).toHaveBeenCalledWith({
                title: 'stb.example.com',
                portalUrl: 'http://stb.example.com/c/',
                macAddress: '00:1A:79:12:34:56',
                serialNumber: 'SN123',
                deviceId1: 'a'.repeat(64),
                deviceId2: 'b'.repeat(64),
                signature1: 'c'.repeat(64),
                signature2: 'd'.repeat(64),
                username: 'stbuser',
                password: 'stbpass',
            });
        });

        it('prefills the URL form for an m3u-url candidate', () => {
            const patchValue = jest.fn();
            stubChild('urlUpload', {
                form: { patchValue },
            });

            component.onCandidateSelected({
                kind: 'm3u-url',
                confidence: 'high',
                url: 'https://lists.example.com/main.m3u',
                suggestedTitle: 'lists.example.com',
            });
            applyPrefill();

            expect(patchValue).toHaveBeenCalledWith({
                playlistUrl: 'https://lists.example.com/main.m3u',
                playlistName: 'lists.example.com',
            });
        });

        it('prefills the raw-text form for an m3u-text candidate', () => {
            const patchValue = jest.fn();
            stubChild('textImport', { textForm: { patchValue } });

            component.onCandidateSelected({
                kind: 'm3u-text',
                confidence: 'high',
                text: '#EXTM3U\nhttp://streams.example.com/1.ts',
            });
            applyPrefill();

            expect(patchValue).toHaveBeenCalledWith({
                text: '#EXTM3U\nhttp://streams.example.com/1.ts',
            });
        });
    });

    function selectType(type: PlaylistType): void {
        // The dialog now uses a single `method` signal across all 6 source
        // methods — no more category × subtype matrix.
        component.method.set(type);
    }
});

describe('AddPlaylistDialogComponent actions', () => {
    function render(
        type: PlaylistType,
        stalkerShown = true,
        shared: { text?: string; file?: File } = {},
        m3uShown = true
    ) {
        TestBed.configureTestingModule({
            imports: [AddPlaylistDialogComponent, TranslateModule.forRoot()],
            providers: [
                { provide: DataService, useValue: { sendIpcEvent: jest.fn() } },
                {
                    provide: MatDialogRef,
                    useValue: { close: jest.fn(), beforeClosed: () => EMPTY },
                },
                { provide: Store, useValue: { dispatch: jest.fn() } },
                { provide: MatSnackBar, useValue: { open: jest.fn() } },
                { provide: MAT_DIALOG_DATA, useValue: { type, ...shared } },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { isElectron: true },
                },
                {
                    provide: StalkerPortalDiscoveryService,
                    useValue: { discover: jest.fn() },
                },
                {
                    provide: StalkerPortalsShownService,
                    useValue: { shown: signal(stalkerShown) },
                },
                {
                    provide: M3uPlaylistsShownService,
                    useValue: { shown: signal(m3uShown) },
                },
            ],
        });
        const fixture = TestBed.createComponent(AddPlaylistDialogComponent);
        fixture.detectChanges();
        return fixture;
    }

    function primaryLabel(root: HTMLElement): string | undefined {
        const buttons = root.querySelectorAll<HTMLButtonElement>(
            '[appDialogFooter] button'
        );
        return buttons[buttons.length - 1]?.textContent?.trim();
    }

    function heading(root: HTMLElement): string | undefined {
        return root.querySelector('h2')?.textContent?.trim();
    }

    it.each<PlaylistType>(['url', 'text'])(
        'adds an M3U %s source as a playlist',
        (type) => {
            const fixture = render(type);

            expect(heading(fixture.nativeElement)).toBe(
                'HOME.URL_UPLOAD.ADD_PLAYLIST'
            );
            expect(primaryLabel(fixture.nativeElement)).toBe(
                'HOME.URL_UPLOAD.ADD_PLAYLIST'
            );
        }
    );

    // #29 (21 Nov 2026): Xtream and Stalker sources are « comptes » in the
    // app (the Comptes screen, its « Ajouter un compte »), not playlists.
    it.each<PlaylistType>(['xtream', 'stalker'])(
        'adds an %s source as an account, in its heading and its button',
        (type) => {
            const fixture = render(type);

            expect(heading(fixture.nativeElement)).toBe(
                'HOME.ADD_PLAYLIST.ADD_ACCOUNT_TITLE'
            );
            expect(primaryLabel(fixture.nativeElement)).toBe(
                'HOME.ADD_PLAYLIST.ADD_ACCOUNT_SUBMIT'
            );
        }
    );

    it('renames the heading when another method is picked', () => {
        const fixture = render('url');
        fixture.componentInstance.selectMethod('xtream');
        fixture.detectChanges();

        expect(heading(fixture.nativeElement)).toBe(
            'HOME.ADD_PLAYLIST.ADD_ACCOUNT_TITLE'
        );
    });

    it('shows a single ellipsis while a Stalker portal validates', () => {
        const fixture = render('stalker');
        fixture.componentInstance.stalkerImport()?.isLoading.set(true);
        fixture.detectChanges();

        expect(primaryLabel(fixture.nativeElement)).toBe(
            'HOME.STALKER_PORTAL.VALIDATING'
        );
    });

    it('names the method picker with a translated label', () => {
        const fixture = render('url');
        const group = (fixture.nativeElement as HTMLElement).querySelector(
            '[role="radiogroup"]'
        );

        expect(group?.getAttribute('aria-label')).toBe(
            'HOME.ADD_PLAYLIST.METHOD_GROUP_LABEL'
        );
    });

    // C546 D: Stalker hidden, its pill is not drawn.
    const pills = (root: HTMLElement) =>
        Array.from(root.querySelectorAll('.apd-method'), (pill) =>
            pill.textContent?.trim()
        );

    it('draws six methods, Stalker among them, while Stalker is shown', () => {
        const drawn = pills(render('url').nativeElement);

        expect(drawn).toHaveLength(6);
        expect(drawn).toContain('HOME.ADD_PLAYLIST.METHOD_STALKER_LABEL');
    });

    it('draws five methods, no Stalker, while Stalker is hidden', () => {
        const drawn = pills(render('url', false).nativeElement);

        expect(drawn).toHaveLength(5);
        expect(drawn).not.toContain('HOME.ADD_PLAYLIST.METHOD_STALKER_LABEL');
    });

    // #3309: a file shared with the phone opens though M3U is hidden.
    it('opens the method a caller asks for, and draws it, while M3U is hidden', () => {
        const fixture = render('file', false, {}, false);

        expect(fixture.componentInstance.method()).toBe('file');
        expect(pills(fixture.nativeElement)).toContain(
            'HOME.ADD_PLAYLIST.METHOD_FILE_LABEL'
        );
    });

    // APK-MOBILE.md, 6.6: filled in with what the phone was given to share.
    it('recognises the account in a shared message, and adds nothing by itself', () => {
        const text =
            'Voici ton lien : http://tv.example:8080/get.php?username=moi&password=secret&type=m3u_plus';
        const fixture = render('auto', true, { text });
        const root = fixture.nativeElement as HTMLElement;

        expect(root.querySelector('textarea')?.value).toBe(text);
        expect(
            fixture.componentInstance
                .autoImport()
                ?.candidates()
                .map(({ kind }) => kind)
        ).toContain('xtream');
        expect(TestBed.inject(Store).dispatch).not.toHaveBeenCalled();
    });

    it.each([
        ['chaines.m3u', true],
        ['photo.jpg', false],
    ])('takes the shared file « %s »: %s', (name, taken) => {
        const file = new File(['#EXTM3U'], name);
        const fixture = render('file', true, { file });

        expect(fixture.componentInstance.fileUpload()?.selectedFile()).toBe(
            taken ? file : null
        );
        // Not a list: said, by its name.
        expect(TestBed.inject(MatSnackBar).open).toHaveBeenCalledTimes(
            taken ? 0 : 1
        );
        expect(TestBed.inject(Store).dispatch).not.toHaveBeenCalled();
    });
});

describe('AddPlaylistDialogComponent, the French an account form shows', () => {
    // From the workspace root (the shared config) or from this library.
    const french = JSON.parse(
        readFileSync(
            [
                resolve(process.cwd(), 'apps/web/src/assets/i18n/fr.json'),
                resolve(
                    process.cwd(),
                    '../../../../apps/web/src/assets/i18n/fr.json'
                ),
            ].find((path) => existsSync(path))!,
            'utf8'
        )
    );
    const text = (key: string): string =>
        key.split('.').reduce((node, part) => node?.[part], french);

    it('says « compte », never « liste de lecture » (#29, 21 Nov 2026)', () => {
        expect(text('HOME.ADD_PLAYLIST.ADD_ACCOUNT_TITLE')).toBe(
            'Ajouter un compte'
        );
        expect(text('HOME.ADD_PLAYLIST.ADD_ACCOUNT_SUBMIT')).toBe(
            'Ajouter le compte'
        );
        expect(text('HOME.ADD_PLAYLIST.ACCOUNT_NAME')).toBe('Nom du compte');
        // The User-Agent hint sits in the Xtream form's extra settings too.
        expect(
            text('HOME.PLAYLISTS.INFO_DIALOG.CUSTOM_USER_AGENT')
        ).not.toMatch(/liste/iu);
    });
});
