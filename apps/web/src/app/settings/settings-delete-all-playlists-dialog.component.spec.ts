import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA } from '@angular/material/dialog';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { SettingsDeleteAllPlaylistsDialogComponent } from './settings-delete-all-playlists-dialog.component';

describe('SettingsDeleteAllPlaylistsDialogComponent', () => {
    let component: SettingsDeleteAllPlaylistsDialogComponent;
    let fixture: ComponentFixture<SettingsDeleteAllPlaylistsDialogComponent>;
    let translate: TranslateService;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [
                SettingsDeleteAllPlaylistsDialogComponent,
                NoopAnimationsModule,
                TranslateModule.forRoot(),
            ],
            providers: [
                {
                    provide: MAT_DIALOG_DATA,
                    useValue: {
                        summary: {
                            total: 6,
                            m3u: 3,
                            xtream: 2,
                            stalker: 1,
                        },
                    },
                },
            ],
        }).compileComponents();

        translate = TestBed.inject(TranslateService);
        translate.setTranslation(
            'en',
            {
                CANCEL: 'Cancel',
                HOME: {
                    PLAYLIST_TYPES: {
                        M3U: 'M3U',
                        XTREAM: 'Xtream',
                        STALKER: 'Stalker',
                    },
                },
                SETTINGS: {
                    REMOVE_DIALOG: {
                        TITLE: 'Delete all playlists?',
                        MESSAGE: 'Delete all {{count}} playlists from the app.',
                        SUMMARY_TITLE: 'Playlist sources',
                        CONSEQUENCES_TITLE: 'This also removes',
                        CONSEQUENCE_FAVORITES: 'Favorites',
                        CONSEQUENCE_RECENTLY_VIEWED: 'Recently viewed history',
                        CONSEQUENCE_PLAYBACK: 'Playback positions',
                        CONSEQUENCE_DOWNLOADS: 'Download history',
                        CONSEQUENCE_XTREAM_CACHE: 'Xtream cache',
                        BACKUP_HINT: 'Use Export first if you need a backup.',
                        CONFIRM: 'Delete everything',
                    },
                },
            },
            true
        );
        translate.use('en');

        fixture = TestBed.createComponent(
            SettingsDeleteAllPlaylistsDialogComponent
        );
        component = fixture.componentInstance;
        fixture.detectChanges();
    });

    it('renders the playlist type summary and destructive guidance', () => {
        const text = (fixture.nativeElement as HTMLElement).textContent ?? '';

        expect(component.summaryItems().map((item) => item.count)).toEqual([
            3, 2, 1,
        ]);
        expect(text).toContain('Delete all playlists?');
        expect(text).toContain('Delete all 6 playlists from the app.');
        expect(text).toContain('Playlist sources');
        expect(text).toContain('M3U');
        expect(text).toContain('Xtream');
        expect(text).toContain('Stalker');
        expect(text).toContain('Favorites');
        expect(text).toContain('Use Export first if you need a backup.');
    });

    it('renders cancel and the destructive confirm in the footer, dismiss first', () => {
        const buttons = Array.from(
            (fixture.nativeElement as HTMLElement).querySelectorAll(
                '[appDialogFooter] button'
            )
        );

        expect(buttons.map((button) => button.textContent?.trim())).toEqual([
            'Cancel',
            'Delete everything',
        ]);
        expect(
            buttons.map((button) =>
                button.classList.contains('app-destructive-button')
            )
        ).toEqual([false, true]);
    });
});

/*
 * 3R-ECRANS-IPTVNATOR-TOUS-SUPPRIMER-OU-REFAIRE-F5 (9/n): Hugo has a single
 * Xtream account, and the box listed « M3U 0 » and « Stalker 0 » beside it.
 */
describe('SettingsDeleteAllPlaylistsDialogComponent lists what he has', () => {
    async function box(m3u: number, xtream: number, stalker: number) {
        const summary = { total: m3u + xtream + stalker, m3u, xtream, stalker };
        await TestBed.configureTestingModule({
            imports: [
                SettingsDeleteAllPlaylistsDialogComponent,
                NoopAnimationsModule,
                TranslateModule.forRoot(),
            ],
            providers: [{ provide: MAT_DIALOG_DATA, useValue: { summary } }],
        }).compileComponents();
        const fixture = TestBed.createComponent(
            SettingsDeleteAllPlaylistsDialogComponent
        );
        fixture.detectChanges();
        const written = (selector: string) =>
            Array.from(
                (fixture.nativeElement as HTMLElement).querySelectorAll(
                    selector
                ),
                (element) => element.textContent?.replace(/\s+/g, ' ').trim()
            );
        return {
            kinds: written('.settings-delete-dialog__summary-item'),
            titles: written('.settings-delete-dialog__title'),
        };
    }

    it('leaves out a kind at zero', async () => {
        expect(await box(2, 1, 0)).toEqual({
            kinds: ['HOME.PLAYLIST_TYPES.M3U2', 'HOME.PLAYLIST_TYPES.XTREAM1'],
            titles: [
                'SETTINGS.REMOVE_DIALOG.SUMMARY_TITLE',
                'SETTINGS.REMOVE_DIALOG.CONSEQUENCES_TITLE',
            ],
        });
    });

    it('lists nothing for a single kind: its sentence has said how many', async () => {
        expect(await box(0, 2, 0)).toEqual({
            kinds: [],
            titles: ['SETTINGS.REMOVE_DIALOG.CONSEQUENCES_TITLE'],
        });
    });
});

/*
 * 3R-TOUT-SUPPRIMER-PLURIEL-UNE-SOURCE-F1 (the 1st window, 16 Dec. 2026): with
 * a single source the box said « Supprime les 1 sources de l’application ».
 * The real translation files, so a lost singular text shows up here too.
 */
describe('SettingsDeleteAllPlaylistsDialogComponent counts its sources', () => {
    const roots = [process.cwd(), resolve(process.cwd(), '../..')];
    const root =
        roots.find((candidate) =>
            existsSync(join(candidate, 'apps/web/src/assets/i18n/fr.json'))
        ) ?? roots[0];
    const texts = (locale: 'en' | 'fr') =>
        JSON.parse(
            readFileSync(
                join(root, `apps/web/src/assets/i18n/${locale}.json`),
                'utf8'
            )
        );

    /** The whole box, its title included, in the real texts of `locale`. */
    async function box(locale: 'en' | 'fr', total: number): Promise<string> {
        await TestBed.configureTestingModule({
            imports: [
                SettingsDeleteAllPlaylistsDialogComponent,
                NoopAnimationsModule,
                TranslateModule.forRoot(),
            ],
            providers: [
                {
                    provide: MAT_DIALOG_DATA,
                    useValue: {
                        summary: { total, m3u: 0, xtream: total, stalker: 0 },
                    },
                },
            ],
        }).compileComponents();
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation(locale, texts(locale), true);
        translate.use(locale);
        const fixture = TestBed.createComponent(
            SettingsDeleteAllPlaylistsDialogComponent
        );
        fixture.detectChanges();
        return (fixture.nativeElement as HTMLElement).textContent ?? '';
    }

    it('speaks of « la seule source » for one, never of several', async () => {
        const text = await box('fr', 1);
        expect(text).toMatch(/Supprimer la seule source\s\?/);
        expect(text).toContain('Supprime la seule source de l’application.');
        expect(text).toContain('Les favoris enregistrés pour cette source');
        expect(text).toContain('liées à cette source');
        expect(text).not.toMatch(
            /\b1 sources\b|toutes les sources|ces sources/
        );
    });

    it('keeps the count and the plural for several sources', async () => {
        const text = await box('fr', 3);
        expect(text).toMatch(/Supprimer toutes les sources\s\?/);
        expect(text).toContain('Supprime les 3 sources de l’application.');
        expect(text).toContain('Les favoris enregistrés pour ces sources');
        expect(text).toContain('liées à ces sources');
    });

    it('speaks of « the only playlist » in English for one', async () => {
        const text = await box('en', 1);
        expect(text).toContain('Delete the only playlist?');
        expect(text).toContain('Delete the only playlist from the app.');
        expect(text).toContain('Favorites saved for this playlist');
        expect(text).toContain('linked to this playlist');
        expect(text).not.toMatch(
            /\b1 playlists\b|all playlists|these playlists|those playlists/
        );
    });

    it('keeps the count and the plural in English for several', async () => {
        const text = await box('en', 3);
        expect(text).toContain('Delete all playlists?');
        expect(text).toContain('Delete all 3 playlists from the app.');
        expect(text).toContain('Favorites saved for these playlists');
        expect(text).toContain('linked to those playlists');
    });
});
