import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { PlaylistStorageBackend } from '@iptvnator/services';
import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { TOUCH_PHONE_MEDIA } from '@iptvnator/workspace/shell/util';
import { AccountFactsService } from './account-facts.service';
import { AccountFacts, CHECKING_FACTS } from './account-poster';
import { AccountPosterComponent } from './account-poster.component';

// « Comptes » on a phone held upright (Hugo, 7 Dec 2026 at 19:53: « fait les
// autres ecrans de telephone »; 21:10: « termine aussi toute la maquette du
// téléphone »; 21:36, the rule of the useful: « les trucs utiles pour letel
// pour les reglages met le pareil pour les autres ecrans »), as its mock-up
// `notes/maquettes-appareils/maquettes/comptes.html`: the account in a card,
// the legend on two lines, the boxes two by two; and, through the PC, the
// note in place of the four buttons that would write there. The PC and a
// phone keeping its own library keep every button.
const ROOT = process.cwd();
const HERE = 'libs/workspace/shell/feature/src/lib/workspace-sources';
const sass = createRequire(
    resolve(ROOT, 'node_modules/@angular/build/package.json')
)('sass') as {
    compile(
        path: string,
        options: { loadPaths: string[]; quietDeps: boolean }
    ): { css: string };
    compileString(source: string): { css: string };
};

/** The shell's `TOUCH_PHONE_MEDIA`, as Sass writes it. */
const PHONE_MEDIA =
    /@media\s*\(hover:\s*none\)\s*and\s*\(pointer:\s*coarse\)\s*and\s*\(max-width:\s*699px\)\s*\{/g;

/**
 * A compiled sheet cut by balanced braces: the text of its phone blocks, and
 * what is left once they are taken out (the rules outside the phone).
 */
function split(css: string): { phone: string; outside: string } {
    let phone = '';
    let outside = '';
    let from = 0;
    for (const match of css.matchAll(PHONE_MEDIA)) {
        const start = match.index ?? 0;
        let depth = 1;
        let end = start + match[0].length;
        for (; end < css.length && depth > 0; end++) {
            if (css[end] === '{') depth++;
            if (css[end] === '}') depth--;
        }
        outside += css.slice(from, start);
        phone += css.slice(start + match[0].length, end - 1);
        from = end;
    }
    outside += css.slice(from);
    return { phone: phone.replace(/\s+/g, ' '), outside: outside.trim() };
}

const compiled = (file: string) =>
    sass
        .compile(resolve(ROOT, HERE, file), {
            loadPaths: [resolve(ROOT, 'node_modules')],
            quietDeps: true,
        })
        .css.replace(/\/\*[\s\S]*?\*\//g, '');

/** `grid-column: 1 / -1`, however Sass spaces it: from the first line to the last. */
const SPAN_ALL = /grid-column:\s*1\s*\/\s*-1\s*;/;

/** The declarations of one rule of the phone's text, by its selector. */
function rule(text: string, selector: string): string {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const found = new RegExp(`(?:^|[}\\s])${escaped}\\s*\\{([^}]*)\\}`).exec(
        text
    );
    return (found?.[1] ?? '').trim();
}

describe('Comptes on a phone held upright: the sheet', () => {
    const css = compiled('account-poster-phone.scss');
    const { phone, outside } = split(css);
    const regles = {
        horsTelephone: outside
            .split('}')
            .map((part) => part.trim())
            .filter((part) => part.length > 0),
    };

    it('asks the shell’s question, as Sass writes it', () => {
        expect(`@media ${TOUCH_PHONE_MEDIA} {`).toMatch(
            new RegExp(PHONE_MEDIA.source)
        );
        expect(phone.length).toBeGreaterThan(0);
    });

    it('keeps every rule in the phone’s query: the PC gets none', () => {
        expect(regles.horsTelephone).toEqual([]);
        // Without its phone blocks, the sheet is an empty sheet.
        expect(outside).toBe(sass.compileString('').css);
    });

    it('loads after the PC’s sheet, so its rules win by coming later', () => {
        const source = readFileSync(
            resolve(ROOT, HERE, 'account-poster.component.ts'),
            'utf8'
        );
        const pc = source.indexOf("'./account-poster.component.scss'");
        const phoneSheet = source.indexOf("'./account-poster-phone.scss'");
        expect(pc).toBeGreaterThan(-1);
        expect(phoneSheet).toBeGreaterThan(pc);
    });

    it('stays well under the 15 kB budget of a component sheet', () => {
        expect(Buffer.byteLength(css, 'utf8')).toBeLessThan(15_000);
    });

    it('puts the account in a card (comptes.html:12)', () => {
        const card = rule(phone, '.poster__card');
        expect(card).toContain('padding: 16px');
        expect(card).toContain('border-radius: 22px');
        expect(card).toContain('border: 1px solid var(--app-separator)');
        expect(card).toContain('background: var(--app-widget-bg)');
        expect(card).toContain('flex-direction: column');
    });

    it('lays the legend in a grid: « Aurora te prévient » alone on its line', () => {
        const labels = rule(phone, '.timeline__labels');
        expect(labels).toContain('display: grid');
        expect(labels).toContain(
            'grid-template-columns: auto minmax(0, 1fr) auto'
        );
        const warns = rule(phone, '.timeline__warns');
        // Sass writes `1 / -1` as `1/-1`: the whole width, alone on its row.
        expect(warns).toMatch(SPAN_ALL);
        expect(warns).toContain('grid-row: 2');
        expect(warns).toContain('justify-self: end');
        expect(warns).toContain('font-weight: 650');
        // The PC's 40 px and `auto` margins would shift it off its line.
        expect(warns).toContain('margin: 0');
        expect(rule(phone, '.timeline__today')).toContain('grid-row: 1');
        const end = rule(phone, '.timeline__end');
        expect(end).toContain('grid-column: 3');
        expect(end).toContain('grid-row: 1');
    });

    it('sets the boxes two by two, Catalogue across both', () => {
        expect(rule(phone, '.boxes')).toContain(
            'grid-template-columns: minmax(0, 1fr) minmax(0, 1fr)'
        );
        expect(rule(phone, '.box--wide')).toMatch(SPAN_ALL);
    });

    it('gives every button 48 px under the finger, its drawing untouched', () => {
        for (const button of [
            'poster__prepare',
            'poster__edit',
            'poster__delete',
            'poster__stop',
            'add-row__add',
            'add-row__clean',
        ]) {
            const own = new RegExp(
                `\\.${button}(?:,[^{}]*)?\\s*\\{[^}]*position: relative;`
            );
            const zone = new RegExp(
                `\\.${button}::after[^{}]*\\{[^}]*width: max\\(100%, 48px\\);\\s*height: max\\(100%, 48px\\);`
            );
            expect(phone).toMatch(own);
            expect(phone).toMatch(zone);
        }
    });

    it('draws the note dashed, its lock at 18 px (comptes.html:43-44)', () => {
        const note = rule(phone, '.poster__pc-note');
        expect(note).toContain('display: flex');
        expect(note).toContain('border: 1px dashed var(--app-separator)');
        expect(rule(phone, '.poster__pc-note-icon')).toContain('width: 18px');
    });
});

type StorageKind = ReturnType<PlaylistStorageBackend['kind']>;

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

const DAY = 24 * 60 * 60;
const FACTS: Record<string, AccountFacts> = {
    salon: {
        ...CHECKING_FACTS,
        reach: 'ok',
        expiresAtSeconds: Math.floor(Date.now() / 1000) + 60 * DAY,
        connections: { active: 0, max: 1 },
        latencyMs: 150,
    },
    over: {
        ...CHECKING_FACTS,
        reach: 'ok',
        expiresAtSeconds: Math.floor(Date.now() / 1000) - 3 * DAY,
        reportedExpired: true,
    },
};

describe('Comptes on a phone held upright: the buttons', () => {
    let kept: PropertyDescriptor | undefined;
    let upright = false;
    let listeners: (() => void)[] = [];
    let kind: StorageKind = 'server';

    const facts: Pick<AccountFactsService, 'factsOf'> = {
        factsOf: (p: PlaylistMeta) => FACTS[p._id] ?? CHECKING_FACTS,
    };
    const storage: Pick<PlaylistStorageBackend, 'kind'> = {
        kind: () => kind,
    };

    /** A fake `matchMedia`: only the phone's query answers, while upright. */
    function holdPhone(value: boolean): void {
        upright = value;
        Object.defineProperty(globalThis, 'matchMedia', {
            configurable: true,
            value: (query: string) => ({
                get matches() {
                    return upright && query === TOUCH_PHONE_MEDIA;
                },
                addEventListener: (_type: string, listener: () => void) =>
                    listeners.push(listener),
                removeEventListener: jest.fn(),
            }),
        });
    }

    /** The phone turns: the query answers otherwise, and says so. */
    function turn(value: boolean): void {
        upright = value;
        listeners.forEach((listener) => listener());
    }

    beforeEach(async () => {
        kept = Object.getOwnPropertyDescriptor(globalThis, 'matchMedia');
        listeners = [];
        kind = 'server';
        await TestBed.configureTestingModule({
            imports: [AccountPosterComponent, TranslateModule.forRoot()],
            providers: [
                { provide: AccountFactsService, useValue: facts },
                { provide: PlaylistStorageBackend, useValue: storage },
            ],
        }).compileComponents();
    });

    afterEach(() => {
        if (kept) {
            Object.defineProperty(globalThis, 'matchMedia', kept);
        } else {
            delete (globalThis as { matchMedia?: unknown }).matchMedia;
        }
    });

    function render(
        inputs: Record<string, unknown> = {}
    ): ComponentFixture<AccountPosterComponent> {
        const fixture = TestBed.createComponent(AccountPosterComponent);
        const all: Record<string, unknown> = {
            account: account('salon', 'Salon'),
            // As on a phone: only the PC's app re-imports a catalogue.
            canPrepare: false,
            cleanCount: 2,
            ...inputs,
        };
        for (const [name, value] of Object.entries(all)) {
            fixture.componentRef.setInput(name, value);
        }
        fixture.detectChanges();
        return fixture;
    }

    function queryIn(fixture: ComponentFixture<AccountPosterComponent>) {
        const element = fixture.nativeElement as HTMLElement;
        return (selector: string) => element.querySelector(selector);
    }

    const WRITES = [
        'account-edit',
        'account-delete',
        'account-add',
        'account-clean',
    ];

    it('through the PC: the four buttons give way to the note, and no Préparer', () => {
        holdPhone(true);
        const query = queryIn(render());
        expect(query('[data-test-id="account-edit"]')).toBeNull();
        expect(query('[data-test-id="account-delete"]')).toBeNull();
        expect(query('[data-test-id="account-add"]')).toBeNull();
        expect(query('[data-test-id="account-clean"]')).toBeNull();
        expect(query('[data-test-id="account-pc-note"]')).not.toBeNull();
        expect(
            query('[data-test-id="account-pc-note"]')?.textContent
        ).toContain('WORKSPACE.SOURCES.ACCOUNT.PC_NOTE');
        expect(query('[data-test-id="account-prepare"]')).toBeNull();
        // « Les comptes de ton PC. » under the bar's title, first.
        const summary = query('[data-test-id="account-pc-summary"]');
        expect(summary?.textContent).toContain(
            'WORKSPACE.SOURCES.ACCOUNT.PC_SUMMARY'
        );
        expect(summary?.previousElementSibling).toBeNull();
        // Nothing left of the bottom row without other accounts.
        expect(query('.add-row')).toBeNull();
    });

    it('through the PC: the account in a card, the note right under it', () => {
        holdPhone(true);
        const query = queryIn(render());
        const card = query('[data-test-id="account-phone-card"]');
        expect(card?.classList).toContain('poster__card');
        expect(
            [...(card?.children ?? [])].map((child) => child.classList[0])
        ).toEqual([
            'poster__head',
            'poster__big',
            'poster__sentence',
            'timeline',
            'boxes',
        ]);
        expect(card?.nextElementSibling?.getAttribute('data-test-id')).toBe(
            'account-pc-note'
        );
        // « Aujourd'hui » can be placed, and Catalogue spans both columns.
        expect(query('.timeline__today')?.textContent).toContain(
            'WORKSPACE.SOURCES.ACCOUNT.TODAY'
        );
        expect(
            query('[data-test-id="account-catalogue"]')?.classList
        ).toContain('box--wide');
    });

    it('without a PC (IndexedDB): every button, neither the line nor the note', () => {
        holdPhone(true);
        kind = 'indexeddb';
        const query = queryIn(render());
        expect(query('[data-test-id="account-edit"]')).not.toBeNull();
        for (const id of WRITES) {
            expect(query(`[data-test-id="${id}"]`)).not.toBeNull();
        }
        expect(query('[data-test-id="account-pc-note"]')).toBeNull();
        expect(query('[data-test-id="account-pc-summary"]')).toBeNull();
        // Still the phone's card.
        expect(query('[data-test-id="account-phone-card"]')).not.toBeNull();
    });

    it('on the PC (no phone) with the server: every button, the nodes as before', () => {
        holdPhone(false);
        const fixture = render();
        const query = queryIn(fixture);
        expect(query('[data-test-id="account-edit"]')).not.toBeNull();
        for (const id of WRITES) {
            expect(query(`[data-test-id="${id}"]`)).not.toBeNull();
        }
        expect(query('[data-test-id="account-pc-note"]')).toBeNull();
        expect(query('[data-test-id="account-pc-summary"]')).toBeNull();
        expect(query('[data-test-id="account-phone-card"]')).toBeNull();
        // No wrapper: the poster's own children, in the PC's order.
        expect(
            [...(query('.poster')?.children ?? [])].map(
                (child) => child.classList[0]
            )
        ).toEqual([
            'poster__head',
            'poster__big',
            'poster__sentence',
            'timeline',
            'boxes',
            'add-row',
        ]);
    });

    it('a phone turned on its side gets the PC’s page back, and upright again the note', () => {
        holdPhone(true);
        const fixture = render();
        const query = queryIn(fixture);
        expect(query('[data-test-id="account-edit"]')).toBeNull();
        turn(false);
        fixture.detectChanges();
        expect(query('[data-test-id="account-edit"]')).not.toBeNull();
        expect(query('[data-test-id="account-pc-note"]')).toBeNull();
        expect(query('[data-test-id="account-phone-card"]')).toBeNull();
        turn(true);
        fixture.detectChanges();
        expect(query('[data-test-id="account-edit"]')).toBeNull();
        expect(query('[data-test-id="account-pc-note"]')).not.toBeNull();
    });

    it('a delete coming from the PC keeps its banner, in the card', () => {
        holdPhone(true);
        const query = queryIn(
            render({ deleteStep: 'Suppression', deleteProgress: 40 })
        );
        const busy = query('[data-test-id="account-busy"]');
        expect(busy).not.toBeNull();
        expect(busy?.parentElement?.classList).toContain('poster__card');
        expect(busy?.nextElementSibling?.classList).toContain('poster__big');
        expect(query('[data-test-id="account-delete"]')).toBeNull();
    });

    it('with other accounts, only the cards’ hint stays on the bottom row', () => {
        holdPhone(true);
        const query = queryIn(render({ others: [account('over', 'Chalet')] }));
        expect(query('[data-test-id="account-cards"]')).not.toBeNull();
        // The finger's words: a phone has no click.
        expect(query('.add-row__hint')?.textContent?.trim()).toBe(
            'WORKSPACE.SOURCES.ACCOUNT.CARDS_HINT_PHONE'
        );
        expect(query('[data-test-id="account-add"]')).toBeNull();
        expect(query('[data-test-id="account-clean"]')).toBeNull();
    });

    it('an empty catalogue names Préparer only where the button is, upright or turned', () => {
        holdPhone(true);
        const fixture = render({
            catalogue: { movies: 0, series: 0, live: 0 },
        });
        const query = queryIn(fixture);
        const box = () =>
            query('[data-test-id="account-catalogue"]')?.textContent?.trim();
        const button = () => query('[data-test-id="account-prepare"]');
        const onThePc = /WORKSPACE\.SOURCES\.ACCOUNT\.CATALOGUE_EMPTY_PC$/;
        expect(button()).toBeNull();
        expect(box()).toMatch(onThePc);
        turn(false);
        fixture.detectChanges();
        expect(button()).toBeNull();
        expect(box()).toMatch(onThePc);
        // The PC's app: the button, and the words that name it.
        fixture.componentRef.setInput('canPrepare', true);
        fixture.detectChanges();
        expect(button()).not.toBeNull();
        expect(box()).toMatch(/WORKSPACE\.SOURCES\.ACCOUNT\.CATALOGUE_EMPTY$/);
    });

    it('an account that is over keeps its card and its boxes, no bar', () => {
        holdPhone(true);
        const query = queryIn(render({ account: account('over', 'Chalet') }));
        const card = query('[data-test-id="account-phone-card"]');
        expect(
            card?.querySelector('[data-test-id="account-timeline"]')
        ).toBeNull();
        expect(card?.querySelectorAll('.box').length).toBe(3);
    });
});
