import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { AccountFactsService } from './account-facts.service';
import { AccountFacts, CHECKING_FACTS } from './account-poster';
import { AccountPosterComponent } from './account-poster.component';

// T19 « Comptes », the mock-up Hugo validated on 17 Nov 2026 at 13:22
// (`notes/maquettes-validees/comptes.html`): checked in the real French
// texts, on the mock-up's four accounts.
const FR = JSON.parse(
    readFileSync(
        join(
            __dirname,
            '../../../../../../../apps/web/src/assets/i18n/fr.json'
        ),
        'utf8'
    )
);

const NOW = Date.UTC(2026, 10, 20, 10);
const DAY = 86_400;

function account(id: string, title: string): PlaylistMeta {
    return {
        _id: id,
        title,
        count: 0,
        importDate: '2026-11-01T00:00:00.000Z',
        autoRefresh: false,
        serverUrl: 'http://provider.example.test',
        username: 'u',
        password: 'p',
    } as PlaylistMeta;
}

const OPEN = account('open', 'Mon abonnement');
const SALON = account('salon', 'Salon');
const CHALET = account('chalet', 'Chalet');
const BUREAU = account('bureau', 'Bureau');
const DOWN = account('down', 'Hors ligne');
const GARAGE = account('garage', 'Garage');

const ok = (
    expiresAtSeconds: number,
    active: number,
    max: number,
    latencyMs: number
): AccountFacts => ({
    reach: 'ok',
    expiresAtSeconds,
    reportedExpired: false,
    disabled: false,
    connections: { active, max },
    latencyMs,
});

const FACTS: Record<string, AccountFacts> = {
    // 1 Feb 2027, 74 days ahead: « 2 mois. ».
    open: ok(Date.UTC(2027, 1, 1, 12) / 1000, 1, 1, 762),
    salon: ok(NOW / 1000 + 8.5 * DAY, 0, 2, 140),
    chalet: {
        ...ok(Date.UTC(2026, 10, 2, 12) / 1000, 0, 1, 300),
        reportedExpired: true,
    },
    bureau: ok(NOW / 1000 + 224.5 * DAY, 0, 3, 90),
    down: { ...CHECKING_FACTS, reach: 'unreachable' },
    // Asked, not answered yet: the date is the one read last time.
    asked: {
        ...CHECKING_FACTS,
        expiresAtSeconds: Date.UTC(2027, 1, 1, 12) / 1000,
    },
    garage: { ...ok(NOW / 1000 + 30 * DAY, 0, 1, 80), disabled: true },
    // Past its date, and its provider still accepts it.
    late: ok(Date.UTC(2026, 10, 2, 12) / 1000, 1, 1, 300),
};

/** Text as read: spaces folded (`\s` takes French « 104 280 » spaces too). */
function read(element: Element | null | undefined): string {
    return (element?.textContent ?? '').replace(/\s+/gu, ' ').trim();
}

describe('AccountPosterComponent (T19 Comptes)', () => {
    beforeEach(async () => {
        jest.spyOn(Date, 'now').mockReturnValue(NOW);
        await TestBed.configureTestingModule({
            imports: [AccountPosterComponent, TranslateModule.forRoot()],
            providers: [
                {
                    provide: AccountFactsService,
                    useValue: {
                        factsOf: (p: PlaylistMeta) =>
                            FACTS[p._id] ?? CHECKING_FACTS,
                    },
                },
            ],
        }).compileComponents();
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', FR);
        translate.use('fr');
    });

    afterEach(() => jest.restoreAllMocks());

    function render(inputs: Record<string, unknown>) {
        const fixture = TestBed.createComponent(AccountPosterComponent);
        for (const [name, value] of Object.entries(inputs)) {
            fixture.componentRef.setInput(name, value);
        }
        fixture.detectChanges();
        return {
            fixture,
            element: fixture.nativeElement as HTMLElement,
        };
    }

    it('draws one account as the mock-up: its state, the time left, the date, the timeline, the three boxes', () => {
        const { element } = render({ account: OPEN, canPrepare: true });
        const q = (selector: string) => element.querySelector(selector);

        expect(read(q('.poster__name'))).toBe('Mon abonnement');
        expect(read(q('.state'))).toBe('Actif');
        expect(q('.state')?.classList).toContain('state--ok');
        expect(q('.state__dot')?.classList).toContain('state__dot--alive');
        expect(read(q('.poster__prepare'))).toBe('Préparer');
        expect(q('.poster__prepare')?.getAttribute('title')).toBe(
            'Recharger le catalogue'
        );
        expect(read(q('.poster__edit'))).toBe('Modifier');
        expect(q('.poster__delete')?.getAttribute('aria-label')).toBe(
            'Supprimer ce compte'
        );

        expect(read(q('.poster__big'))).toBe('2 mois.');
        expect(read(q('.poster__sentence'))).toBe(
            'Ton abonnement est actif jusqu’au 1er février 2027.'
        );
        expect(read(q('.poster__sentence b'))).toBe('1er février 2027');

        // (74 − 7) / 74 of the way: Aurora's warning, 7 days before the end.
        expect((q('.timeline__mark') as HTMLElement | null)?.style.left).toBe(
            '90.5%'
        );
        expect(
            [...element.querySelectorAll('.timeline__labels span')].map(read)
        ).toEqual([
            'Aujourd’hui',
            'Aurora te prévient · 7 jours avant',
            '1er février 2027',
        ]);

        const boxes = [...element.querySelectorAll('.box')].map((box) =>
            [...box.children].map(read)
        );
        expect(boxes).toEqual([
            ['Connexions', '1 / 1', 'une seule à la fois — c’est la limite'],
            ['Serveur', '762 ms', 'le serveur répond'],
            ['Catalogue', '…', ''],
        ]);

        expect(q('.cards')).toBeNull();
        expect(read(q('.add-row__add'))).toBe('Ajouter un second compte');
        expect(q('.add-row__hint')).toBeNull();
    });

    it('shows the date read last time while the provider is asked: « Vérification… », no connections or server yet', () => {
        const asked = account('asked', 'Mon abonnement');
        const { element } = render({ account: asked, others: [SALON, asked] });
        const q = (selector: string) => element.querySelector(selector);

        expect(read(q('.poster__big'))).toBe('2 mois.');
        expect(read(q('.poster__sentence b'))).toBe('1er février 2027');
        expect(read(q('.state'))).toBe('Vérification…');
        expect(q('.state')?.classList).toContain('state--neutral');
        expect(read(element)).toContain('mesure en cours…');

        // Its card too: its days, and its place, are there from the start.
        const cards = [...element.querySelectorAll('.card')].map(read);
        expect(cards).toHaveLength(2);
        expect(cards[0]).toContain('Salon');
        expect(cards[1]).toContain('74 jours');
        expect(cards[1]).toContain('Vérification…');
    });

    it('says the date gone by of an account its provider still accepts, on the poster and on its card', () => {
        const late = account('late', 'Chambre');
        const { element } = render({ account: late, others: [SALON, late] });
        const q = (selector: string) => element.querySelector(selector);

        expect(read(q('.poster__big'))).toBe('Date passée.');
        expect(read(q('.state'))).toBe('Actif');
        expect(q('.state')?.classList).toContain('state--ok');
        expect(read(q('.poster__sentence'))).toBe(
            'Ton abonnement devait se terminer le 2 novembre 2026, mais ton fournisseur l’accepte encore.'
        );
        expect(read(q('.poster__sentence b'))).toBe('2 novembre 2026');
        expect(q('.timeline__mark')).toBeNull();
        expect(read(q('.box'))).toContain('1 / 1');

        const [card] = element.querySelectorAll('.card');
        expect(
            [...card.querySelectorAll('.card__bottom > span')]
                .map(read)
                .filter(Boolean)
        ).toEqual([
            'Date passée',
            'depuis le 2 novembre',
            '1 / 1',
            'connexions',
        ]);
        expect(card.querySelector('.card__big--urgent')).not.toBeNull();
        expect(card.querySelector('.card__name--ended')).toBeNull();
    });

    it('sets the other accounts as cards, the most urgent first, a click opening one', () => {
        const { fixture, element } = render({
            account: OPEN,
            others: [BUREAU, SALON, CHALET],
        });
        const chosen: PlaylistMeta[] = [];
        fixture.componentInstance.choose.subscribe((p) => chosen.push(p));

        const cards = [...element.querySelectorAll('.card')];
        expect(
            cards.map((card) => read(card.querySelector('.card__name')))
        ).toEqual(['Chalet', 'Salon', 'Bureau']);
        expect(
            cards.map((card) => [
                read(card.querySelector('.card__avatar')),
                card
                    .querySelector('.card__avatar')
                    ?.className.match(/card__avatar--(\w+)/u)?.[1],
            ])
        ).toEqual([
            ['CH', 'grey'],
            ['SA', 'blue'],
            ['BU', 'amber'],
        ]);
        expect(
            cards.map((card) =>
                [...card.querySelectorAll('.card__bottom > span')]
                    .map(read)
                    .filter(Boolean)
            )
        ).toEqual([
            ['Expiré', 'depuis le 2 novembre', '—', 'connexions'],
            ['9 jours', 'restants', '0 / 2', 'connexions'],
            ['225 jours', 'restants', '0 / 3', 'connexions'],
        ]);
        // Red: the expired account and the one under two weeks.
        expect(
            cards.map((card) =>
                card
                    .querySelector('.card__big')
                    ?.classList.contains('card__big--urgent')
            )
        ).toEqual([true, true, false]);
        expect(cards[0].querySelector('.state')?.classList).toContain(
            'state--ko'
        );
        expect(read(cards[0].querySelector('.state'))).toBe('Expiré');
        expect(cards[0].querySelector('.card__name')?.classList).toContain(
            'card__name--ended'
        );

        expect(read(element.querySelector('.add-row__add'))).toBe(
            'Ajouter un compte'
        );
        expect(read(element.querySelector('.add-row__hint'))).toBe(
            'Un clic sur une carte en fait le compte ouvert'
        );

        (cards[1] as HTMLButtonElement).click();
        expect(chosen).toEqual([SALON]);
    });

    // Seen in the exe on 20 Nov 2026 (TESTS.md, Comptes 2): an account paid
    // until 2099 read « 26704 jours ». The days are counted in the app's
    // language, with the no-break space of the catalogue's « 106 174 » (Intl's
    // narrow U+202F is too thin at the card's size), in French and in English.
    it('groups the thousands of a card’s days, as the catalogue does', () => {
        const LONG = account('long', 'Essai');
        // Rounded up to the day, as « 9 jours » for 8.5 days above.
        FACTS['long'] = ok(NOW / 1000 + 26_703.5 * DAY, 0, 2, 90);
        try {
            const { element } = render({ account: OPEN, others: [LONG] });
            const days = element.querySelector('.card__big');
            expect(days?.textContent?.trim()).toBe('26 704 jours');

            const translate = TestBed.inject(TranslateService);
            translate.setTranslation(
                'en',
                JSON.parse(
                    readFileSync(
                        join(
                            __dirname,
                            '../../../../../../../apps/web/src/assets/i18n/en.json'
                        ),
                        'utf8'
                    )
                )
            );
            translate.use('en');
            const english = render({ account: OPEN, others: [LONG] });
            expect(
                english.element.querySelector('.card__big')?.textContent?.trim()
            ).toBe('26,704 days');
        } finally {
            delete FACTS['long'];
        }
    });

    // The mock-up has no disabled card: it plays nothing, as an expired one,
    // so it is grey with its word in red, as « Expiré ».
    it('sets a disabled account as an expired one: grey, its word in red, no connections', () => {
        const { element } = render({ account: OPEN, others: [GARAGE] });
        const card = element.querySelector('.card');
        expect(
            [...(card?.querySelectorAll('.card__bottom > span') ?? [])]
                .map(read)
                .filter(Boolean)
        ).toEqual(['Désactivé', '—', 'connexions']);
        expect(card?.querySelector('.card__big')?.classList).toContain(
            'card__big--urgent'
        );
        expect(card?.querySelector('.card__avatar')?.classList).toContain(
            'card__avatar--grey'
        );
        expect(card?.querySelector('.card__name')?.classList).toContain(
            'card__name--ended'
        );
    });

    // C96-2 B: the mock-up's « le principal répond · 2 de secours »
    // (comptes.html:100), once the account lists backup addresses.
    it('counts the backup addresses under « Serveur », and says which one answers', () => {
        const withBackups = (id: string): PlaylistMeta => ({
            ...account(id, 'Avec secours'),
            backupServerUrls: [
                'http://backup-1.example.test',
                'http://backup-2.example.test',
            ],
        });
        FACTS['mirrors'] = ok(Date.UTC(2027, 1, 1, 12) / 1000, 0, 1, 120);
        FACTS['mirrored'] = { ...FACTS['mirrors'], servedByBackup: true };
        FACTS['mirrorsDown'] = { ...CHECKING_FACTS, reach: 'unreachable' };
        const serverBox = (id: string) =>
            [
                ...(render({
                    account: withBackups(id),
                }).element.querySelectorAll('.box')[1]?.children ?? []),
            ].map(read);
        try {
            expect(serverBox('mirrors')).toEqual([
                'Serveur',
                '120 ms',
                'le principal répond · 2 de secours',
            ]);
            expect(serverBox('mirrored')).toEqual([
                'Serveur',
                '120 ms',
                'le principal ne répond pas · un secours répond',
            ]);
            expect(serverBox('mirrorsDown')).toEqual([
                'Serveur',
                '—',
                'aucune de ses 3 adresses ne répond',
            ]);
        } finally {
            delete FACTS['mirrors'];
            delete FACTS['mirrored'];
            delete FACTS['mirrorsDown'];
        }
    });

    it('promises no warning for a Stalker portal: the home page never asks it', () => {
        const portal = {
            _id: 'open',
            title: 'Portail',
            portalUrl: 'http://portal.example.test',
            macAddress: '00:1A:79:00:00:01',
        } as PlaylistMeta;
        const { element } = render({ account: portal });
        expect(element.querySelector('.timeline__mark')).toBeNull();
        expect(
            [...element.querySelectorAll('.timeline__labels span')].map(read)
        ).toEqual(['Aujourd’hui', '1er février 2027']);
    });

    it('says a server that does not answer, and waits while the account is held', () => {
        const { element } = render({
            account: DOWN,
            canPrepare: true,
            busy: true,
        });
        const q = (selector: string) => element.querySelector(selector);
        expect(read(q('.state'))).toBe('Ne répond pas');
        expect(q('.state__dot')?.classList).not.toContain('state__dot--alive');
        expect(read(q('.poster__big'))).toBe('Injoignable.');
        expect(read(q('.poster__sentence'))).toBe(
            'Le serveur ne répond pas : l’abonnement ne peut pas être lu pour l’instant.'
        );
        expect(q('.timeline')).toBeNull();
        expect(
            [...element.querySelectorAll('.box')]
                .slice(0, 2)
                .map((box) => [...box.children].slice(1).map(read))
        ).toEqual([
            ['—', ''],
            ['—', 'le serveur ne répond pas'],
        ]);
        expect(
            (q('.poster__prepare') as HTMLButtonElement | null)?.disabled
        ).toBe(true);
        expect(
            (q('.poster__delete') as HTMLButtonElement | null)?.disabled
        ).toBe(true);
        expect((q('.poster__edit') as HTMLButtonElement | null)?.disabled).toBe(
            false
        );
    });

    it('shows a long delete under the head, its share and Stop, as the list row did (C184 a)', () => {
        // No delete: nothing between the head and the time left.
        const idle = render({ account: OPEN, canPrepare: true });
        expect(
            idle.element.querySelector('[data-test-id="account-busy"]')
        ).toBeNull();

        const { fixture, element } = render({
            account: OPEN,
            busy: true,
            deleteStep: 'Suppression du contenu en cache…',
            deleteProgress: 42,
            canStopDelete: true,
        });
        const busy = element.querySelector('[data-test-id="account-busy"]');
        expect(busy?.getAttribute('role')).toBe('status');
        expect(read(busy?.querySelector('.poster__busy-step') ?? null)).toBe(
            'Suppression du contenu en cache…'
        );
        expect(read(busy?.querySelector('.poster__busy-value') ?? null)).toBe(
            '42%'
        );
        expect(
            (busy?.querySelector('.poster__busy-fill') as HTMLElement).style
                .width
        ).toBe('42%');
        // Under the head, before the time left.
        expect(busy?.previousElementSibling?.classList).toContain(
            'poster__head'
        );
        expect(busy?.nextElementSibling?.classList).toContain('poster__big');

        const stop = element.querySelector(
            '[data-test-id="account-stop-delete"]'
        ) as HTMLButtonElement;
        expect(read(stop)).toBe('Arrêter la suppression');
        const heard: string[] = [];
        fixture.componentInstance.stopDelete.subscribe((p) =>
            heard.push(p._id)
        );
        stop.click();
        expect(heard).toEqual(['open']);

        // Before the database counts: no share, the whole bar dimmed; and no
        // Stop where the delete cannot be cancelled.
        fixture.componentRef.setInput('deleteProgress', null);
        fixture.componentRef.setInput('canStopDelete', false);
        fixture.detectChanges();
        expect(element.querySelector('.poster__busy-value')).toBeNull();
        expect(
            element.querySelector('.poster__busy-fill')?.classList
        ).toContain('poster__busy-fill--unknown');
        expect(
            element.querySelector('[data-test-id="account-stop-delete"]')
        ).toBeNull();
    });

    // C188 b (Hugo, 29 Nov 2026 at 02:04): with the poster alone, IPTVnator's
    // « Nettoyer les sources inactives » lost the list it sat on.
    it('offers « Nettoyer les sources inactives » by « Ajouter un compte » only when a source does not respond (C188 b)', () => {
        const idle = render({ account: OPEN });
        expect(
            idle.element.querySelector('[data-test-id="account-clean"]')
        ).toBeNull();

        const { fixture, element } = render({ account: OPEN, cleanCount: 2 });
        const clean = element.querySelector(
            '[data-test-id="account-clean"]'
        ) as HTMLButtonElement;
        expect(read(clean)).toBe('Nettoyer les sources inactives… 2');
        expect(read(clean.querySelector('.add-row__count'))).toBe('2');
        expect(clean.getAttribute('aria-haspopup')).toBe('dialog');
        // In the row of « Ajouter un compte », right after it.
        const add = element.querySelector('[data-test-id="account-add"]');
        expect(add).not.toBeNull();
        expect(clean.closest('.add-row')).toBe(add?.closest('.add-row'));
        expect(
            (add as Element).compareDocumentPosition(clean) &
                Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy();

        let heard = 0;
        fixture.componentInstance.clean.subscribe(() => heard++);
        clean.click();
        expect(heard).toBe(1);
    });

    it('offers to take over from the other Xtream accounts, the one ending first at the head, once its catalogue is there (idea 159)', () => {
        const stalker = { _id: 'mac', title: 'Mac', macAddress: '00' };
        const inputs = {
            account: OPEN,
            others: [SALON, CHALET, stalker],
            canTakeOver: true,
        };
        const takeover = (element: HTMLElement) =>
            element.querySelector<HTMLButtonElement>(
                '[data-test-id="account-takeover"]'
            );
        // No other Xtream account, an open one that is not, or a phone's app,
        // which prepares its catalogue too but has no base to write in: nothing.
        for (const none of [
            { ...inputs, others: [stalker] },
            { ...inputs, canTakeOver: false, canPrepare: true },
        ])
            expect(takeover(render(none).element)).toBeNull();

        const { fixture, element } = render(inputs);
        const button = takeover(element) as HTMLButtonElement;
        expect(read(button)).toBe('Reprendre depuis un autre compte');
        const ready = (catalogue: unknown, busy = false) => {
            fixture.componentRef.setInput('catalogue', catalogue);
            fixture.componentRef.setInput('busy', busy);
            fixture.detectChanges();
            return !button.disabled;
        };
        const full = { movies: 0, series: 0, live: 1 };
        expect(ready(null)).toBe(false);
        expect(ready('unknown')).toBe(false);
        expect(ready({ movies: 0, series: 0, live: 0 })).toBe(false);
        expect(ready(full, true)).toBe(false);
        expect(button.title).toBe(
            'Disponible dès que le catalogue de ce compte est prêt'
        );
        expect(ready(full)).toBe(true);
        expect(button.title).toBe('');

        const heard: string[][] = [];
        fixture.componentInstance.takeOver.subscribe((from) =>
            heard.push(from.map(({ _id }) => _id))
        );
        button.click();
        expect(heard).toEqual([['chalet', 'salon']]);
    });

    it('opens an expired account with its date, no timeline, and no connections, as its card', () => {
        const { element } = render({ account: CHALET });
        const q = (selector: string) => element.querySelector(selector);
        expect(read(q('.state'))).toBe('Expiré');
        expect(q('.state')?.classList).toContain('state--ko');
        expect(read(q('.poster__big'))).toBe('Expiré.');
        expect(read(q('.poster__sentence'))).toBe(
            'Ton abonnement a expiré le 2 novembre 2026.'
        );
        expect(q('.timeline')).toBeNull();
        // The provider still counts 0 / 1: an expired account plays nothing.
        expect(
            [...element.querySelectorAll('.box')[0].children].map(read)
        ).toEqual(['Connexions', '—', '']);
    });

    it('counts the catalogue in French and hands each action to the page', () => {
        const { fixture, element } = render({
            account: OPEN,
            catalogue: { movies: 104_280, series: 24_825, live: 21_546 },
        });
        const box = element.querySelectorAll('.box')[2];
        expect([...box.children].map(read)).toEqual([
            'Catalogue',
            '104 280 films',
            '24 825 séries · 21 546 chaînes',
        ]);
        // `read` folds every space: the gap itself is a no-break space of a
        // word's width, never Intl's narrow U+202F (1.9 px at 24 px: « 106174 »).
        expect(box.children[1].textContent).toContain('104\u00a0280');
        expect(box.textContent).not.toContain('\u202f');
        // No Préparer where IPTVnator cannot re-import (Stalker, the web).
        expect(element.querySelector('.poster__prepare')).toBeNull();

        const heard: string[] = [];
        const poster = fixture.componentInstance;
        poster.edit.subscribe((p) => heard.push(`edit ${p._id}`));
        poster.remove.subscribe((p) => heard.push(`remove ${p._id}`));
        poster.add.subscribe(() => heard.push('add'));
        for (const selector of [
            '.poster__edit',
            '.poster__delete',
            '.add-row__add',
        ]) {
            (element.querySelector(selector) as HTMLButtonElement).click();
        }
        expect(heard).toEqual(['edit open', 'remove open', 'add']);
    });

    it('says an empty catalogue with Préparer, and « — » where nothing can be counted (T19d)', () => {
        const box = (catalogue: unknown) =>
            [
                ...render({
                    account: OPEN,
                    canPrepare: true,
                    catalogue,
                }).element.querySelectorAll('.box')[2].children,
            ].map(read);
        expect(box({ movies: 0, series: 0, live: 0 })).toEqual([
            'Catalogue',
            '—',
            'rien encore — clique « Préparer »',
        ]);
        expect(box('unknown')).toEqual(['Catalogue', '—', '']);
        expect(box({ movies: 1, series: 1, live: 1 })).toEqual([
            'Catalogue',
            '1 film',
            '1 série · 1 chaîne',
        ]);
    });
});
