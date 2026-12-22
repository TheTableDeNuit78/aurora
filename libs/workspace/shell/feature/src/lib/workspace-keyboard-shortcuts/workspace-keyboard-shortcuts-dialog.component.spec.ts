import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { getKeyboardShortcutGroups } from '@iptvnator/portal/shared/util';
import { of } from 'rxjs';
import { WorkspaceKeyboardShortcutsDialogComponent } from './workspace-keyboard-shortcuts-dialog.component';

/** The app's real texts (`apps/web/src/assets/i18n`). */
function appTexts(lang: 'fr' | 'en'): Record<string, unknown> {
    return JSON.parse(
        readFileSync(
            join(
                __dirname,
                `../../../../../../../apps/web/src/assets/i18n/${lang}.json`
            ),
            'utf8'
        )
    );
}

describe('WorkspaceKeyboardShortcutsDialogComponent', () => {
    let fixture: ComponentFixture<WorkspaceKeyboardShortcutsDialogComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [WorkspaceKeyboardShortcutsDialogComponent],
            providers: [
                {
                    provide: MAT_DIALOG_DATA,
                    useValue: {
                        groups: [
                            {
                                id: 'global',
                                labelKey: 'WORKSPACE.SHORTCUTS.GROUPS.GLOBAL',
                                icon: 'keyboard',
                                items: [
                                    {
                                        id: 'open-command-palette',
                                        labelKey:
                                            'WORKSPACE.SHORTCUTS.ITEMS.OPEN_COMMAND_PALETTE',
                                        icon: 'terminal',
                                        chords: [
                                            {
                                                id: 'Cmd+K',
                                                ariaLabel: 'Command + K',
                                                keys: [
                                                    {
                                                        id: 'cmd',
                                                        label: 'Cmd',
                                                        ariaLabel: 'Command',
                                                        isModifier: true,
                                                    },
                                                    {
                                                        id: 'k',
                                                        label: 'K',
                                                        ariaLabel: 'K',
                                                        isModifier: false,
                                                    },
                                                ],
                                            },
                                        ],
                                    },
                                    {
                                        id: 'play-pause',
                                        labelKey:
                                            'WORKSPACE.SHORTCUTS.ITEMS.PLAY_PAUSE',
                                        icon: 'play_arrow',
                                        chords: [
                                            {
                                                id: 'Space',
                                                ariaLabel: 'Space',
                                                keys: [
                                                    {
                                                        id: 'space',
                                                        label: 'Space',
                                                        ariaLabel: 'Space',
                                                        isModifier: false,
                                                    },
                                                ],
                                            },
                                            {
                                                id: 'K',
                                                ariaLabel: 'K',
                                                keys: [
                                                    {
                                                        id: 'k',
                                                        label: 'K',
                                                        ariaLabel: 'K',
                                                        isModifier: false,
                                                    },
                                                ],
                                            },
                                        ],
                                    },
                                ],
                            },
                        ],
                        platformIcon: 'laptop_mac',
                        platformLabelKey: 'WORKSPACE.SHORTCUTS.PLATFORM.MAC',
                    },
                },
                {
                    provide: MatDialogRef,
                    useValue: { close: jest.fn() },
                },
                {
                    provide: TranslateService,
                    useValue: {
                        instant: (key: string) => key,
                        get: (key: string) => of(key),
                        stream: (key: string) => of(key),
                        onLangChange: of(null),
                        onTranslationChange: of(null),
                        onDefaultLangChange: of(null),
                        currentLang: 'en',
                        defaultLang: 'en',
                    },
                },
            ],
        }).compileComponents();

        fixture = TestBed.createComponent(
            WorkspaceKeyboardShortcutsDialogComponent
        );
        fixture.detectChanges();
    });

    it('renders the dialog title and groups', () => {
        const text = fixture.nativeElement.textContent;

        expect(text).toContain('WORKSPACE.SHORTCUTS.TITLE');
        expect(text).toContain('WORKSPACE.SHORTCUTS.GROUPS.GLOBAL');
    });

    it('renders shortcut labels and multiple keys', () => {
        const text = fixture.nativeElement.textContent;

        expect(text).toContain(
            'WORKSPACE.SHORTCUTS.ITEMS.OPEN_COMMAND_PALETTE'
        );
        expect(text).toContain('WORKSPACE.SHORTCUTS.ITEMS.PLAY_PAUSE');
        expect(text).toContain('Cmd');
        expect(text).toContain('Space');
        expect(text).toContain('K');
    });

    it('renders the detected platform label', () => {
        expect(fixture.nativeElement.textContent).toContain(
            'WORKSPACE.SHORTCUTS.PLATFORM.MAC'
        );
    });

    it('offers no « Choisir mes touches » without a way to open it', () => {
        expect(
            fixture.nativeElement.querySelector(
                '[data-test-id="choose-player-keys"]'
            )
        ).toBeNull();
    });
});

describe('WorkspaceKeyboardShortcutsDialogComponent — « Tes touches »', () => {
    const muteGroup = (key: string) => [
        {
            id: 'playback' as const,
            labelKey: 'WORKSPACE.SHORTCUTS.GROUPS.PLAYBACK',
            icon: 'play_arrow',
            items: [
                {
                    id: 'mute-audio',
                    labelKey: 'WORKSPACE.SHORTCUTS.ITEMS.MUTE_AUDIO',
                    icon: 'volume_off',
                    chords: [
                        {
                            id: key,
                            ariaLabel: key,
                            keys: [
                                {
                                    id: key.toLowerCase(),
                                    label: key,
                                    ariaLabel: key,
                                    isModifier: false,
                                },
                            ],
                        },
                    ],
                },
            ],
        },
    ];

    it('opens the sheet from the playback group, and shows the keys it reads live', async () => {
        const key = signal('N');
        const chooseKeys = jest.fn();
        await TestBed.configureTestingModule({
            imports: [WorkspaceKeyboardShortcutsDialogComponent],
            providers: [
                {
                    provide: MAT_DIALOG_DATA,
                    useValue: {
                        groups: muteGroup('M'),
                        liveGroups: () => muteGroup(key()),
                        chooseKeys,
                        platformIcon: 'desktop_windows',
                        platformLabelKey: 'WORKSPACE.SHORTCUTS.PLATFORM.OTHER',
                    },
                },
                { provide: MatDialogRef, useValue: { close: jest.fn() } },
                {
                    provide: TranslateService,
                    useValue: {
                        instant: (k: string) => k,
                        get: (k: string) => of(k),
                        stream: (k: string) => of(k),
                        onLangChange: of(null),
                        onTranslationChange: of(null),
                        onDefaultLangChange: of(null),
                        currentLang: 'en',
                        defaultLang: 'en',
                    },
                },
            ],
        }).compileComponents();
        const fixture = TestBed.createComponent(
            WorkspaceKeyboardShortcutsDialogComponent
        );
        fixture.detectChanges();
        const kbd = () =>
            fixture.nativeElement.querySelector('kbd')?.textContent?.trim();

        expect(kbd()).toBe('N');
        key.set('B');
        fixture.detectChanges();
        expect(kbd()).toBe('B');

        const button = fixture.nativeElement.querySelector(
            '[data-test-id="choose-player-keys"]'
        ) as HTMLButtonElement;
        expect(button.textContent?.trim()).toBe(
            'WORKSPACE.SHORTCUTS.CHOOSE_KEYS'
        );
        button.click();
        expect(chooseKeys).toHaveBeenCalledTimes(1);
    });
});

// 3R-AIDE-TOUCHES-FR (seen by the 5, 8 Dec 2026): the help wrote « Enter »
// and read the keys aloud in English in a French app, while « Tes touches »
// said « Entrée ». The whole help, in the app's real texts.
describe('WorkspaceKeyboardShortcutsDialogComponent — the keys in the app language', () => {
    async function openHelp(lang: 'fr' | 'en', isMac: boolean) {
        await TestBed.configureTestingModule({
            imports: [
                WorkspaceKeyboardShortcutsDialogComponent,
                TranslateModule.forRoot(),
            ],
            providers: [
                {
                    provide: MAT_DIALOG_DATA,
                    useValue: {
                        groups: getKeyboardShortcutGroups({
                            isMac,
                            isElectron: true,
                        }),
                        platformIcon: 'desktop_windows',
                        platformLabelKey: 'WORKSPACE.SHORTCUTS.PLATFORM.OTHER',
                    },
                },
                { provide: MatDialogRef, useValue: { close: jest.fn() } },
            ],
        }).compileComponents();
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation(lang, appTexts(lang));
        translate.use(lang);
        const fixture = TestBed.createComponent(
            WorkspaceKeyboardShortcutsDialogComponent
        );
        fixture.detectChanges();
        const root = fixture.nativeElement as HTMLElement;
        const kbds = Array.from(root.querySelectorAll('kbd'));
        return {
            written: kbds.map((kbd) => kbd.textContent?.trim()),
            spoken: kbds.map((kbd) => kbd.getAttribute('aria-label')),
            chords: Array.from(
                root.querySelectorAll('.shortcuts-dialog__chord')
            ).map((chord) => chord.getAttribute('aria-label')),
        };
    }

    it('writes and reads the keys in French', async () => {
        const help = await openHelp('fr', false);

        expect(help.written).toEqual(
            expect.arrayContaining(['Entrée', 'Espace', 'Échap', 'Ctrl', '←'])
        );
        expect(help.spoken).toEqual(
            expect.arrayContaining([
                'Entrée',
                'Espace',
                'Échap',
                'Retour arrière',
                'Flèche gauche',
                'Flèche droite',
                'Flèche haut',
                'Flèche bas',
                'Contrôle',
                'Moins',
            ])
        );
        expect(help.chords).toEqual(
            expect.arrayContaining([
                'Contrôle + K',
                'Contrôle + Moins',
                'Alt + Flèche gauche',
                'Entrée',
                'Échap',
            ])
        );
        for (const english of [
            'Enter',
            'Space',
            'Esc',
            'Escape',
            'Backspace',
            'Left arrow',
            'Control',
            'Minus',
        ]) {
            expect(help.written).not.toContain(english);
            expect(help.spoken).not.toContain(english);
        }
    });

    it('reads Cmd and [ in French on a Mac', async () => {
        const help = await openHelp('fr', true);

        expect(help.chords).toEqual(
            expect.arrayContaining([
                'Commande + K',
                'Commande + Crochet gauche',
            ])
        );
        expect(help.written).toEqual(expect.arrayContaining(['Cmd', '[']));
    });

    it('keeps the English help word for word', async () => {
        const help = await openHelp('en', false);

        expect(help.written).toEqual(
            expect.arrayContaining(['Enter', 'Space', 'Esc', 'Ctrl', '⌫'])
        );
        expect(help.chords).toEqual(
            expect.arrayContaining([
                'Control + K',
                'Control + Minus',
                'Alt + Left arrow',
                'Escape',
                'Backspace',
                'Down arrow',
            ])
        );
    });

    it('keeps the untranslated keycap when a translation is missing', async () => {
        await TestBed.configureTestingModule({
            imports: [
                WorkspaceKeyboardShortcutsDialogComponent,
                TranslateModule.forRoot(),
            ],
            providers: [
                {
                    provide: MAT_DIALOG_DATA,
                    useValue: {
                        groups: [
                            {
                                id: 'dialogs',
                                labelKey: 'WORKSPACE.SHORTCUTS.GROUPS.DIALOGS',
                                icon: 'close',
                                items: [
                                    {
                                        id: 'close-dialogs',
                                        labelKey:
                                            'WORKSPACE.SHORTCUTS.ITEMS.CLOSE_DIALOGS',
                                        icon: 'close',
                                        chords: [
                                            {
                                                id: 'Escape',
                                                ariaLabel: 'Escape',
                                                keys: [
                                                    {
                                                        id: 'escape',
                                                        label: 'Esc',
                                                        ariaLabel: 'Escape',
                                                        labelKey: 'NOWHERE.ESC',
                                                        ariaLabelKey:
                                                            'NOWHERE.ESCAPE',
                                                        isModifier: false,
                                                    },
                                                ],
                                            },
                                        ],
                                    },
                                ],
                            },
                        ],
                        platformIcon: 'desktop_windows',
                        platformLabelKey: 'WORKSPACE.SHORTCUTS.PLATFORM.OTHER',
                    },
                },
                { provide: MatDialogRef, useValue: { close: jest.fn() } },
            ],
        }).compileComponents();
        const fixture = TestBed.createComponent(
            WorkspaceKeyboardShortcutsDialogComponent
        );
        fixture.detectChanges();
        const root = fixture.nativeElement as HTMLElement;
        const kbd = root.querySelector('kbd');

        expect(kbd?.textContent?.trim()).toBe('Esc');
        expect(kbd?.getAttribute('aria-label')).toBe('Escape');
        expect(
            root
                .querySelector('.shortcuts-dialog__chord')
                ?.getAttribute('aria-label')
        ).toBe('Escape');
    });
});
