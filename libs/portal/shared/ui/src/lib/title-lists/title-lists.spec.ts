import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import {
    LAST_TITLE_LIST_KEY,
    type ListedTitle,
    TitleListsService,
} from '@iptvnator/portal/shared/data-access/title-lists';
import {
    AURORA_TITLE_LISTS_EVENT,
    AURORA_TITLE_LISTS_STORAGE_KEY,
} from '@iptvnator/shared/interfaces';
import {
    AURORA_LISTED_TITLES_CAP,
    AURORA_TITLE_LISTS_CAP,
} from '@iptvnator/shared/interfaces/aurora-sync';
import { Subject } from 'rxjs';
import { TitleListGesturesService } from './title-list-gestures.service';

const FR = JSON.parse(
    readFileSync(
        join(
            __dirname,
            '../../../../../../../apps/web/src/assets/i18n/fr.json'
        ),
        'utf8'
    )
);

/**
 * Idea 122 (Hugo, 22 Dec 2026): « un bouton marque-page sur l'affiche et la
 * fiche. Tu crées tes listes (« À voir plus tard », « Avec les potes »…), un
 * titre peut être dans plusieurs ». The real service, windows and French.
 */
describe('his own lists of titles', () => {
    let lists: TitleListsService;
    let gestures: TitleListGesturesService;
    let action: Subject<void>;
    const snackBar = { open: jest.fn() };

    const film = (id: string, name = `Film ${id}`): ListedTitle => ({
        account: 'maison',
        type: 'movie',
        id,
        name,
    });
    const dune = film('11', 'Dune');

    /** The lists kept by this window, as another one wrote them. */
    function keep(kept: readonly object[]): void {
        localStorage.setItem(
            AURORA_TITLE_LISTS_STORAGE_KEY,
            JSON.stringify(kept)
        );
    }
    const list = (
        id: string,
        name: string,
        titles: readonly object[] = []
    ) => ({
        id,
        name,
        made: 1,
        named: 1,
        titles,
    });

    function start(): void {
        lists = TestBed.inject(TitleListsService);
        gestures = TestBed.inject(TitleListGesturesService);
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', FR);
        translate.use('fr');
    }
    /** A window that loads, opens or closes, drawn. */
    async function settle(): Promise<void> {
        for (let turn = 0; turn < 5; turn += 1) {
            await new Promise((resolve) => setTimeout(resolve, 0));
            TestBed.tick();
        }
    }
    const words = (element: Element | null | undefined) =>
        (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
    const find = <T extends HTMLElement>(testId: string) =>
        document.querySelector<T>(`[data-test-id="${testId}"]`);
    /** The choice's rows: « [x] name number ». */
    const boxes = () =>
        [
            ...document.querySelectorAll<HTMLElement>(
                '[data-test-id="title-list-choice"]'
            ),
        ].map((row) => {
            const box = row.querySelector<HTMLInputElement>('input');
            const name = words(row.querySelector('.title-list-choice__name'));
            const count = words(row.querySelector('.title-list-choice__count'));
            return `[${box?.checked ? 'x' : ' '}] ${name} ${count}`;
        });
    /** The title the choice is about, under its heading. */
    const about = () => words(document.querySelector('.app-dialog__subtitle'));
    async function press(element: HTMLElement | null | undefined) {
        element?.click();
        await settle();
    }
    async function type(testId: string, text: string): Promise<void> {
        const field = find<HTMLInputElement>(testId) as HTMLInputElement;
        field.value = text;
        field.dispatchEvent(new Event('input', { bubbles: true }));
        await settle();
    }
    /** Each list's name and titles, as he has them. */
    const seen = () =>
        lists
            .lists()
            .map((one) =>
                [
                    gestures.label(one),
                    ...one.titles.map(({ name }) => name),
                ].join(' · ')
            );
    const told = () =>
        snackBar.open.mock.calls.map(([message, button]) =>
            `${message} | ${button}`.replace(/\s+/g, ' ')
        );

    beforeEach(() => {
        localStorage.clear();
        action = new Subject<void>();
        snackBar.open.mockReset().mockImplementation(() => {
            action = new Subject<void>();
            return { onAction: () => action };
        });
        TestBed.configureTestingModule({
            imports: [NoopAnimationsModule, TranslateModule.forRoot()],
            providers: [{ provide: MatSnackBar, useValue: snackBar }],
        });
    });

    afterEach(async () => {
        jest.restoreAllMocks();
        TestBed.inject(MatDialog).closeAll();
        await settle();
        localStorage.clear();
    });

    // 5-LISTES-NOM-BRUT-DANS-LA-FENETRE-F8: kept by the provider's name, which
    // finds it again; the window says the one on its card.
    it('puts a title in « À voir plus tard » at one click, says so, and « Changer » opens the choice, named as its card', async () => {
        start();
        gestures.mark(film('11', 'FR - Dune (2021)'), 'Dune (2021)');
        expect(seen()).toEqual(['À voir plus tard · FR - Dune (2021)']);
        await settle();
        expect(told()).toEqual(['Ajouté à « À voir plus tard » | Changer']);
        expect(snackBar.open.mock.calls[0][2]).toEqual(
            expect.objectContaining({ duration: 6000 })
        );
        expect(boxes()).toEqual([]);

        action.next();
        await settle();
        expect(boxes()).toEqual(['[x] À voir plus tard 1']);
        expect(about()).toBe('Dune (2021)');
    });

    it('opens the choice at the second click: a title never leaves a list by it', async () => {
        start();
        gestures.mark(dune);
        gestures.mark(dune, 'Dune (2021)');
        await settle();
        expect(seen()).toEqual(['À voir plus tard · Dune']);
        expect(boxes()).toEqual(['[x] À voir plus tard 1']);
        expect(about()).toBe('Dune (2021)');

        // In one of his lists, another one used since: the choice still.
        TestBed.inject(MatDialog).closeAll();
        await settle();
        lists.set(lists.create('Avec les potes') ?? '', film('12'), true);
        gestures.mark(dune);
        await settle();
        expect(seen()).toEqual([
            'À voir plus tard · Dune',
            'Avec les potes · Film 12',
        ]);
        expect(boxes()).toEqual([
            '[x] À voir plus tard 1',
            '[ ] Avec les potes 1',
        ]);
        expect(told()).toHaveLength(1);
    });

    it('keeps each box at its click, makes a list with the title in it, and never the same list twice', async () => {
        start();
        gestures.choose(dune, 'Dune (2021)');
        await settle();
        expect(boxes()).toEqual(['[ ] À voir plus tard 0']);
        expect(about()).toBe('Dune (2021)');
        const create = () => find<HTMLButtonElement>('title-list-create');
        expect(create()?.disabled).toBe(true);

        await type('title-list-new-name', 'Avec les potes');
        await press(create());
        expect(boxes()).toEqual([
            '[ ] À voir plus tard 0',
            '[x] Avec les potes 1',
        ]);
        expect(find<HTMLInputElement>('title-list-new-name')?.value).toBe('');

        // The whole row is the box; pressed again, the title leaves the list.
        const rows = () =>
            document.querySelectorAll<HTMLElement>(
                '[data-test-id="title-list-choice"]'
            );
        await press(rows()[0]);
        await press(rows()[1].querySelector('input'));
        expect(seen()).toEqual(['À voir plus tard · Dune', 'Avec les potes']);

        // The same words, case and accents aside: his list, not a second one.
        await type('title-list-new-name', ' avec les PÔTES ');
        await press(create());
        expect(seen()).toEqual([
            'À voir plus tard · Dune',
            'Avec les potes · Dune',
        ]);

        await press(find('title-list-done'));
        expect(boxes()).toEqual([]);
    });

    it('puts the next title in the list he last used, this window reopened too', () => {
        keep([list('potes', 'Avec les potes'), list('noel', 'Noël')]);
        localStorage.setItem(LAST_TITLE_LIST_KEY, 'noel');
        start();
        gestures.mark(dune);
        expect(seen()).toEqual([
            'À voir plus tard',
            'Noël · Dune',
            'Avec les potes',
        ]);
        lists.set('potes', dune, true);
        gestures.mark(film('12'));
        expect(seen()).toContain('Avec les potes · Film 12 · Dune');
        expect(localStorage.getItem(LAST_TITLE_LIST_KEY)).toBe('potes');
    });

    it('asks the name of a new list, refuses one he has, and gives nothing when he leaves', async () => {
        keep([list('potes', 'Avec les potes')]);
        start();
        const save = () => find<HTMLButtonElement>('title-list-name-save');
        const refusal = () => words(document.querySelector('[role="alert"]'));

        const made = gestures.name();
        await settle();
        expect(words(save())).toBe('Créer');
        expect(save()?.disabled).toBe(true);
        await type('title-list-name', 'avec les potes');
        expect(refusal()).toBe('Tu as déjà une liste de ce nom.');
        expect(save()?.disabled).toBe(true);
        await type('title-list-name', 'Dimanche soir');
        expect(refusal()).toBe('');
        await press(save());
        const id = await made;
        expect(seen()).toContain('Dimanche soir');
        expect(lists.lists().find((one) => one.id === id)?.name).toBe(
            'Dimanche soir'
        );

        const left = gestures.name();
        await settle();
        TestBed.inject(MatDialog).closeAll();
        await settle();
        await expect(left).resolves.toBeNull();
        expect(seen()).toHaveLength(3);
    });

    it('renames « À voir plus tard » from the name it shows', async () => {
        start();
        lists.set('later', dune, true);
        const save = () => find<HTMLButtonElement>('title-list-name-save');
        // Left as they are, the app's words stay the app's.
        const kept = gestures.name(lists.lists()[0]);
        await settle();
        expect(find<HTMLInputElement>('title-list-name')?.value).toBe(
            'À voir plus tard'
        );
        expect(words(save())).toBe('Renommer');
        expect(save()?.disabled).toBe(false);
        await press(save());
        await expect(kept).resolves.toBe('later');
        expect(lists.lists()[0].name).toBe('');

        const named = gestures.name(lists.lists()[0]);
        await settle();
        await type('title-list-name', 'Un de ces soirs');
        await press(save());
        await expect(named).resolves.toBe('later');
        expect(seen()).toEqual(['Un de ces soirs · Dune']);
    });

    it('gives a deleted list back with its titles, by « Annuler »', async () => {
        keep([
            list('potes', 'Avec les potes', [
                { ...dune, at: 20 },
                { ...film('12'), at: 10 },
            ]),
        ]);
        start();
        gestures.remove(lists.lists()[1]);
        expect(seen()).toEqual(['À voir plus tard']);
        await settle();
        expect(told()).toEqual(['« Avec les potes » supprimée | Annuler']);

        action.next();
        expect(seen()).toEqual([
            'À voir plus tard',
            'Avec les potes · Dune · Film 12',
        ]);
    });

    it('says when there is no room left, and loses nothing', async () => {
        keep([
            list(
                'potes',
                'Avec les potes',
                Array.from({ length: AURORA_LISTED_TITLES_CAP }, (_, at) => ({
                    ...film(`${100 + at}`),
                    at,
                }))
            ),
        ]);
        start();
        gestures.mark(dune);
        await settle();
        expect(lists.has(dune)).toBe(false);
        expect(told()).toEqual([]);
        expect(words(document.querySelector('.title-list-choice__full'))).toBe(
            `Tes listes sont pleines : ${AURORA_LISTED_TITLES_CAP} titres au plus.`
        );
        expect(find<HTMLInputElement>('title-list-new-name')?.disabled).toBe(
            true
        );
        await press(find('title-list-choice'));
        expect(lists.has(dune)).toBe(false);

        // One already listed can still leave its list.
        const known = film('100');
        TestBed.inject(MatDialog).closeAll();
        await settle();
        gestures.mark(known);
        await settle();
        await press(
            document.querySelectorAll<HTMLElement>(
                '[data-test-id="title-list-choice"] input'
            )[1]
        );
        expect(lists.has(known)).toBe(false);
        expect(lists.titlesFull()).toBe(false);
    });

    it('stops at its number of lists, the boxes of those he has still working', async () => {
        keep(
            Array.from({ length: AURORA_TITLE_LISTS_CAP - 1 }, (_, n) =>
                list(`l${n}`, `Liste ${n}`)
            )
        );
        start();
        expect(lists.listsFull()).toBe(true);
        gestures.choose(dune);
        await settle();
        expect(words(document.querySelector('.title-list-choice__full'))).toBe(
            `${AURORA_TITLE_LISTS_CAP} listes au plus.`
        );
        await press(find('title-list-choice'));
        expect(lists.has(dune)).toBe(true);
        expect(gestures.create('Une de plus')).toBeNull();

        // Another name for one he has takes no room; a new list does.
        for (const [renamed, why] of [
            [lists.lists()[1], ''],
            [undefined, `${AURORA_TITLE_LISTS_CAP} listes au plus.`],
        ] as const) {
            TestBed.inject(MatDialog).closeAll();
            await settle();
            void gestures.name(renamed);
            await settle();
            expect(words(document.querySelector('[role="alert"]'))).toBe(why);
        }
    });

    it('takes in what his other PC changed, his own gesture kept', () => {
        start();
        lists.set('later', dune, true);
        keep([list('potes', 'Avec les potes', [{ ...film('12'), at: 10 }])]);
        window.dispatchEvent(new Event(AURORA_TITLE_LISTS_EVENT));
        expect(seen()).toEqual([
            'À voir plus tard · Dune',
            'Avec les potes · Film 12',
        ]);

        // Written just before his next gesture, and not told yet: read first.
        keep([list('noel', 'Noël')]);
        lists.set('potes', dune, true);
        expect(
            JSON.parse(
                localStorage.getItem(AURORA_TITLE_LISTS_STORAGE_KEY) ?? '[]'
            ).map((one: { id: string }) => one.id)
        ).toEqual(['later', 'noel', 'potes']);
    });

    it('tells the backup at each gesture, once, and nothing when nothing changed', () => {
        start();
        const heard = jest.fn();
        window.addEventListener(AURORA_TITLE_LISTS_EVENT, heard);
        try {
            lists.set('later', dune, true);
            expect(heard).toHaveBeenCalledTimes(1);
            expect(lists.set('later', dune, true)).toBe(false);
            expect(lists.create('   ')).toBeNull();
            expect(lists.remove('inconnue')).toBeNull();
            expect(heard).toHaveBeenCalledTimes(1);
        } finally {
            window.removeEventListener(AURORA_TITLE_LISTS_EVENT, heard);
        }
    });

    it('works for the session where the storage refuses to write', () => {
        start();
        jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
            throw new Error('full');
        });
        expect(lists.set('later', dune, true)).toBe(true);
        expect(seen()).toEqual(['À voir plus tard · Dune']);
        lists.set('later', dune, false);
        expect(seen()).toEqual(['À voir plus tard']);
    });
});
