import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import {
    type Event as RouterEvent,
    NavigationStart,
    Router,
} from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TmdbCardPostersService } from '@iptvnator/services';
import {
    PcLibraryService,
    PcLibraryTmdbService,
} from '@iptvnator/services/pc-library';
import type {
    PcLibraryBridge,
    PcLibraryContents,
    PcLibraryFile,
} from '@iptvnator/shared/interfaces';
import type { Subject } from 'rxjs';
import { PcLibraryTabComponent } from './pc-library-tab.component';

// The real French texts: the tab is checked as Hugo reads it.
const FR = JSON.parse(
    readFileSync(
        join(
            __dirname,
            '../../../../../../../apps/web/src/assets/i18n/fr.json'
        ),
        'utf8'
    )
);
const GIB = 1024 ** 3;

const film = (
    id: string,
    title: string,
    more: Partial<PcLibraryFile> = {}
): PcLibraryFile => ({
    id,
    kind: 'film',
    modifiedAt: 1,
    playsHere: true,
    sizeBytes: 2 * GIB,
    title,
    ...more,
});
const episode = (
    id: string,
    seriesTitle: string,
    number: number,
    more: Partial<PcLibraryFile> = {}
): PcLibraryFile =>
    film(id, `Épisode ${number}`, {
        episode: number,
        kind: 'episode',
        season: 1,
        seriesTitle,
        sizeBytes: GIB,
        ...more,
    });
const place = (positionSeconds: number, at: number) => ({
    at,
    durationSeconds: 6000,
    positionSeconds,
});

const DUNE = film('f-dune', 'Dune', {
    durationSeconds: 9_312,
    place: place(3000, 50),
    year: 2021,
});
const AMELIE = film('f-amelie', 'Amélie', { place: place(6000, 60) });
const ELEPHANT = film('f-elephant', 'Éléphant blanc', {
    posterUrl: 'http://127.0.0.1:1/elephant.jpg',
});
const FILES: readonly PcLibraryFile[] = [
    AMELIE,
    DUNE,
    ELEPHANT,
    // Its first episode watched, the second one waits.
    episode('e-bureau-1', 'Le Bureau', 1, { place: place(6000, 40) }),
    episode('e-bureau-2', 'Le Bureau', 2),
    // Watched to its end.
    episode('e-atypique-1', 'Atypique', 1, { place: place(6000, 30) }),
];
const FOLDER = { missing: false, path: 'D:\\Films' };
const DISK: PcLibraryContents = {
    files: FILES,
    folders: [FOLDER],
    reading: false,
};
const ON_THE_PC: readonly (keyof PcLibraryBridge)[] = [
    'pcLibraryGet',
    'pcLibraryRescan',
    'pcLibraryAddFolder',
    'pcLibraryRemoveFolder',
];

describe('PcLibraryTabComponent, « Mes fichiers »', () => {
    let fixture: ComponentFixture<PcLibraryTabComponent>;
    let contents: ReturnType<typeof signal<PcLibraryContents | null>>;
    let can: Set<keyof PcLibraryBridge>;
    let library: {
        readonly addFolder: jest.Mock;
        readonly load: jest.Mock;
        readonly removeFolder: jest.Mock;
        readonly rescan: jest.Mock;
    };
    let poster: jest.Mock;
    let yearOf: jest.Mock;

    beforeEach(async () => {
        contents = signal<PcLibraryContents | null>(DISK);
        can = new Set(ON_THE_PC);
        library = {
            addFolder: jest.fn(async () => true),
            load: jest.fn(async () => true),
            removeFolder: jest.fn(async () => true),
            rescan: jest.fn(async () => true),
        };
        poster = jest.fn(() => null);
        yearOf = jest.fn(({ year }: { year?: number }) => year);
        await TestBed.configureTestingModule({
            imports: [
                PcLibraryTabComponent,
                NoopAnimationsModule,
                TranslateModule.forRoot(),
            ],
            providers: [
                {
                    provide: PcLibraryService,
                    useValue: {
                        ...library,
                        can: (what: keyof PcLibraryBridge) => can.has(what),
                        contents,
                    },
                },
                {
                    provide: PcLibraryTmdbService,
                    useValue: { poster, year: yearOf },
                },
            ],
        }).compileComponents();
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', FR);
        translate.use('fr');
    });

    afterEach(() => {
        fixture?.destroy();
        window.history.replaceState({}, document.title);
    });

    const open = async () => {
        fixture?.destroy();
        fixture = TestBed.createComponent(PcLibraryTabComponent);
        await fixture.whenStable();
    };
    const show = async (next: PcLibraryContents | null) => {
        contents.set(next);
        await fixture.whenStable();
    };
    const root = () => fixture.nativeElement as HTMLElement;
    const byTestId = (id: string) =>
        root().querySelector<HTMLElement>(`[data-test-id="downloads-${id}"]`);
    const text = (element: Element | null | undefined) =>
        (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
    const click = async (id: string) => {
        byTestId(id)?.click();
        await fixture.whenStable();
    };
    const type = async (value: string) => {
        const field = byTestId('files-filter') as HTMLInputElement;
        field.value = value;
        field.dispatchEvent(new Event('input'));
        await fixture.whenStable();
    };
    const cards = () => [...root().querySelectorAll<HTMLElement>('mat-card')];
    /** Each card's title, then what its badge says. */
    const titles = () =>
        cards().map((card) =>
            [
                text(card.querySelector('.title')),
                text(card.querySelector('.grid-card-seen')),
                text(card.querySelector('.grid-card-series')),
            ]
                .filter(Boolean)
                .join(' | ')
        );
    const pills = () =>
        [
            ...root().querySelectorAll(
                '[data-test-id^="downloads-files-kind-"]'
            ),
        ].map((pill) => text(pill));

    it('draws the disk’s films as in Films, the started one first, then its series', async () => {
        await open();
        const panel = byTestId('files');
        expect(panel?.getAttribute('role')).toBe('tabpanel');
        expect(panel?.id).toBe('downloads-panel-files');
        expect(panel?.getAttribute('aria-labelledby')).toBe(
            'downloads-tab-files'
        );
        expect(text(byTestId('files-total'))).toBe('9 Go · 6 fichiers');
        expect(pills()).toEqual(['Films 3', 'Séries 2']);

        expect(titles()).toEqual([
            'Dune (2021)',
            'Amélie | Vu',
            'Éléphant blanc',
        ]);
        const bars = cards().map(
            (card) => !!card.querySelector('app-progress-capsule')
        );
        expect(bars).toEqual([true, false, false]);
        // Of no account: nothing to put among his favourites.
        expect(root().querySelector('.grid-card-fav')).toBeNull();

        await click('files-kind-series');
        expect(titles()).toEqual(['Le Bureau | À SUIVRE', 'Atypique | Vu']);
    });

    it('asks TMDB for the drawn films without a picture of their own, by title, year and length, and tells their year', async () => {
        poster.mockImplementation(({ key }: { key: string }) =>
            key === 'f-dune' ? 'https://image.test/dune.jpg' : null
        );
        yearOf.mockImplementation(({ key }: { key: string }) =>
            key === 'f-dune' ? 2020 : 2001
        );
        const byNameAlone = jest.spyOn(
            TestBed.inject(TmdbCardPostersService),
            'posterOf'
        );
        await open();
        // « Amélie » keeps its letters: a name alone may be another film's.
        expect(byNameAlone).not.toHaveBeenCalled();
        const images = cards().map((card) =>
            card.querySelector('img')?.getAttribute('src')
        );
        expect(images).toEqual([
            'https://image.test/dune.jpg',
            undefined,
            'http://127.0.0.1:1/elephant.jpg',
        ]);
        expect(poster).toHaveBeenCalledWith({
            durationSeconds: 9_312,
            key: 'f-dune',
            kind: 'film',
            title: 'Dune',
            year: 2021,
        });
        expect(
            new Set(poster.mock.calls.map(([{ key }]) => key as string))
        ).toEqual(new Set(['f-dune', 'f-amelie']));
        expect(titles()).toEqual([
            'Dune (2020)',
            'Amélie (2001) | Vu',
            'Éléphant blanc',
        ]);
    });

    it('finds a title without its accents, in both kinds, and says when nothing has that name', async () => {
        await open();
        await type('elephant');
        expect(titles()).toEqual(['Éléphant blanc']);
        expect(pills()).toEqual(['Films 1', 'Séries 0']);

        await click('files-kind-series');
        expect(cards()).toEqual([]);
        expect(text(byTestId('files-no-match'))).toBe(
            'Rien ne s’appelle « elephant » ici.'
        );

        byTestId('files-filter')?.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Escape' })
        );
        await fixture.whenStable();
        expect(titles()).toHaveLength(2);

        await show({ ...DISK, files: [DUNE] });
        expect(text(byTestId('files-no-match'))).toBe(
            'Rien de cette sorte sur le disque.'
        );
    });

    it('opens on the series when the disk has no film', async () => {
        contents.set({ ...DISK, files: FILES.slice(3) });
        await open();
        expect(titles()).toHaveLength(2);
        expect(
            byTestId('files-kind-series')?.getAttribute('aria-pressed')
        ).toBe('true');
    });

    it('opens a card’s own sheet, with the way back', async () => {
        await open();
        const router = TestBed.inject(Router);
        const navigate = jest.spyOn(router, 'navigate').mockResolvedValue(true);
        cards()[0].click();
        expect(navigate).toHaveBeenCalledWith(
            ['/workspace', 'downloads', 'files', 'f-dune'],
            { state: { returnUrl: router.url } }
        );
    });

    it('is found again as it was left by a Back, and new at a new visit', async () => {
        window.history.replaceState({ navigationId: 7 }, document.title);
        await open();
        expect(
            root().querySelector(
                'app-grid-list[data-workspace-scroll-key="downloads-files"]'
            )
        ).not.toBeNull();
        await click('files-kind-series');
        await type('bureau');
        (TestBed.inject(Router).events as Subject<RouterEvent>).next(
            new NavigationStart(8, '/workspace/downloads/files/serie-le-bureau')
        );

        await open();
        expect(titles()).toEqual(['Le Bureau | À SUIVRE']);
        expect((byTestId('files-filter') as HTMLInputElement).value).toBe(
            'bureau'
        );

        window.history.replaceState({ navigationId: 9 }, document.title);
        await open();
        expect(titles()).toHaveLength(3);
    });

    it('reads the disk again when he comes back to the window, until it is left', async () => {
        await open();
        expect(library.load).toHaveBeenCalledTimes(1);
        window.dispatchEvent(new Event('focus'));
        expect(library.load).toHaveBeenCalledTimes(2);
        fixture.destroy();
        window.dispatchEvent(new Event('focus'));
        expect(library.load).toHaveBeenCalledTimes(2);
    });

    it('explains itself with no folder, and adds the one he chooses, once', async () => {
        contents.set({ files: [], folders: [], reading: false });
        await open();
        const empty = byTestId('files-no-folder');
        expect(text(empty?.querySelector('h2'))).toBe(
            'Les films et séries déjà sur ton PC'
        );
        expect(text(empty)).toContain('Elle ne change aucun fichier.');
        expect(byTestId('files-kinds')).toBeNull();

        // Windows' dialog stays open: one is enough.
        let answer: (added: boolean) => void = () => undefined;
        library.addFolder.mockReturnValue(
            new Promise<boolean>((resolve) => (answer = resolve))
        );
        await click('files-add');
        const add = byTestId('files-add') as HTMLButtonElement;
        expect(add.disabled).toBe(true);
        add.dispatchEvent(new Event('click'));
        expect(library.addFolder).toHaveBeenCalledTimes(1);

        await show({ files: [], folders: [FOLDER], reading: true });
        expect(text(byTestId('files-message'))).toBe(
            'Aurora lit tes dossiers…'
        );
        contents.set(DISK);
        answer(true);
        await fixture.whenStable();
        expect(titles()).toHaveLength(3);
        expect((byTestId('files-add') as HTMLButtonElement).disabled).toBe(
            false
        );
        expect(text(byTestId('files-status'))).toBe('');
    });

    it('lists his folders, says the unplugged one, and removes one from the list', async () => {
        contents.set({
            ...DISK,
            folders: [FOLDER, { missing: true, path: 'E:\\Séries' }],
        });
        await open();
        const folders = [
            ...(byTestId('files-folders')?.querySelectorAll('li') ?? []),
        ];
        expect(folders.map((folder) => text(folder))).toEqual([
            'D:\\Films',
            'E:\\Séries introuvable (disque débranché ?)',
        ]);
        const remove = folders[1].querySelector('button');
        expect(remove?.getAttribute('aria-label')).toBe(
            'Ôter E:\\Séries de la liste'
        );
        library.removeFolder.mockResolvedValue(false);
        remove?.click();
        await fixture.whenStable();
        expect(library.removeFolder).toHaveBeenCalledWith('E:\\Séries');
        // Refused: it says so, and what was read stays.
        expect(text(byTestId('files-status'))).toBe(
            'Aurora n’a pas pu lire tes dossiers.'
        );
        expect(titles()).toHaveLength(3);
    });

    it('rescans the disk, and says it was checked only when it was', async () => {
        await open();
        const rescanned = async () => {
            byTestId('files-rescan')?.click();
            await fixture.whenStable();
            expect(text(byTestId('files-rescan'))).toBe('Analyse…');
            // « Analyse… » stays long enough to be read (`library-rescan.ts`).
            await new Promise((resolve) => setTimeout(resolve, 650));
            await fixture.whenStable();
            expect(text(byTestId('files-rescan'))).toBe('Rescanner');
            return text(byTestId('files-status'));
        };
        expect(await rescanned()).toBe('Fichiers vérifiés');
        library.rescan.mockResolvedValue(false);
        expect(await rescanned()).toBe('Aurora n’a pas pu lire tes dossiers.');
    });

    it.each<[string, PcLibraryContents | null, boolean, string]>([
        [
            'the PC did not answer',
            null,
            false,
            'Aurora n’a pas pu lire tes dossiers.',
        ],
        [
            'every disk is unplugged',
            {
                files: [],
                folders: [{ missing: true, path: 'E:\\Films' }],
                reading: false,
            },
            true,
            'Tes dossiers sont introuvables. Rebranche ton disque, puis touche « Rescanner ».',
        ],
        [
            'the folders hold no film',
            { files: [], folders: [FOLDER], reading: false },
            true,
            'Aucun film ni aucune série dans tes dossiers.',
        ],
    ])('says it when %s', async (_, disk, answered, said) => {
        contents.set(disk);
        library.load.mockResolvedValue(answered);
        await open();
        expect(text(byTestId('files-message'))).toBe(said);
        expect(cards()).toEqual([]);
    });

    it('shows its phone the same titles, and nothing to choose there', async () => {
        can = new Set(['pcLibraryGet']);
        contents.set({ files: [], folders: [], reading: false });
        await open();
        expect(text(byTestId('files-message'))).toBe(
            'Rien à regarder ici pour l’instant. Sur ton PC, ouvre Téléchargements, « Mes fichiers », et ajoute un dossier.'
        );
        await show({ ...DISK, folders: [] });
        expect(titles()).toHaveLength(3);
        for (const id of ['files-add', 'files-rescan', 'files-folders']) {
            expect(byTestId(id)).toBeNull();
        }
    });
});
