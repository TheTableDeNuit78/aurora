import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { AccountFactsService } from './account-facts.service';
import { AccountFacts, CHECKING_FACTS } from './account-poster';
import type { BackupAnswer } from './server-health';
import {
    SERVER_HEALTH_OPEN_STORAGE_KEY,
    ServerHealthComponent,
} from './server-health.component';
import { ServerHealthService } from './server-health.service';
import { ServerSpeed, ServerSpeedService } from './server-speed.service';

// 4-19 « Santé des serveurs », the mock-up's A (`sante-serveurs.html`): its
// four accounts, in the real French texts.
const FR = JSON.parse(
    readFileSync(
        join(
            __dirname,
            '../../../../../../../apps/web/src/assets/i18n/fr.json'
        ),
        'utf8'
    )
);
const NOW = Date.UTC(2026, 11, 18, 12);
const DAY = 86_400;

function account(id: string, title: string, backups: string[] = []) {
    return {
        _id: id,
        title,
        serverUrl: `http://${id}.example.test`,
        username: 'u',
        password: 'p',
        backupServerUrls: backups,
    } as unknown as PlaylistMeta;
}

const OPEN = account('open', 'Mon abonnement', [
    'http://b1.example.test',
    'http://b2.example.test',
]);
const SALON = account('salon', 'Salon', ['http://b3.example.test']);
const CHALET = account('chalet', 'Chalet');
const BUREAU = account('bureau', 'Bureau');
const ALL = [OPEN, BUREAU, SALON, CHALET];

const ok = (days: number, active: number, max: number, latencyMs: number) =>
    ({
        reach: 'ok',
        expiresAtSeconds: NOW / 1000 + (days - 0.5) * DAY,
        reportedExpired: false,
        disabled: false,
        connections: { active, max },
        latencyMs,
    }) as AccountFacts;

const FACTS: Record<string, AccountFacts> = {
    open: ok(56, 1, 1, 762),
    salon: ok(9, 0, 2, 418),
    bureau: ok(225, 0, 3, 203),
    chalet: { ...ok(-46, 0, 1, 300), reportedExpired: true },
    garage: ok(-46, 0, 1, 250),
};

function read(element: Element | null | undefined): string {
    return (element?.textContent ?? '').replace(/\s+/gu, ' ').trim();
}

describe('ServerHealthComponent (4-19)', () => {
    const testing = signal(false);
    const answers = signal<Record<string, BackupAnswer[]>>({});
    const speeds = signal<Record<string, ServerSpeed>>({});
    const available = signal(true);
    const busy = signal(false);
    const running = signal(false);
    const test = jest.fn();
    const measure = jest.fn();
    const stop = jest.fn();
    let readAt: number | null;
    let healthTaken: number;

    beforeEach(async () => {
        localStorage.clear();
        jest.clearAllMocks();
        jest.spyOn(Date, 'now').mockReturnValue(NOW);
        testing.set(false);
        answers.set({});
        speeds.set({});
        available.set(true);
        busy.set(false);
        running.set(false);
        readAt = NOW - 65_000;
        healthTaken = 0;
        await TestBed.configureTestingModule({
            imports: [ServerHealthComponent, TranslateModule.forRoot()],
            providers: [
                {
                    provide: AccountFactsService,
                    useValue: {
                        factsOf: (p: PlaylistMeta) =>
                            FACTS[p._id] ?? CHECKING_FACTS,
                        readAt: () => readAt,
                    },
                },
                {
                    provide: ServerHealthService,
                    useFactory: () => {
                        healthTaken++;
                        return {
                            testing,
                            test,
                            answersOf: (p: PlaylistMeta) =>
                                answers()[p._id] ?? null,
                        };
                    },
                },
                {
                    provide: ServerSpeedService,
                    useValue: {
                        available,
                        busy,
                        running,
                        measure,
                        stop,
                        speedOf: (p: PlaylistMeta) => speeds()[p._id] ?? null,
                    },
                },
            ],
        }).compileComponents();
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', FR);
        translate.use('fr');
    });

    afterEach(() => jest.restoreAllMocks());

    function render(accounts: PlaylistMeta[] = ALL) {
        const fixture = TestBed.createComponent(ServerHealthComponent);
        fixture.componentRef.setInput('accounts', accounts);
        fixture.componentRef.setInput('openId', 'open');
        fixture.detectChanges();
        const element = fixture.nativeElement as HTMLElement;
        const id = (name: string) =>
            element.querySelector<HTMLButtonElement>(
                `[data-test-id="server-health${name}"]`
            );
        return {
            fixture,
            element,
            id,
            toggle: () => {
                id('-toggle')?.click();
                fixture.detectChanges();
            },
            lines: () =>
                [
                    ...element.querySelectorAll(
                        '[data-test-id="server-health-row"]'
                    ),
                ].map((row) => [...row.children].map((cell) => read(cell))),
        };
    }

    it('shows nothing with a single account', () => {
        const { element } = render([OPEN]);
        expect(element.children).toHaveLength(0);
    });

    it('is folded at first and asks nothing; opening it tests, and the choice is kept', () => {
        const { id, toggle, lines, fixture } = render();

        expect(read(id('-toggle'))).toBe('Santé des serveurs');
        expect(id('-toggle')?.getAttribute('aria-expanded')).toBe('false');
        expect(id('-retest')).toBeNull();
        expect(lines()).toHaveLength(0);
        expect(healthTaken).toBe(0);

        toggle();
        expect(id('-toggle')?.getAttribute('aria-expanded')).toBe('true');
        expect(lines()).toHaveLength(4);
        expect(test).toHaveBeenCalledTimes(1);
        expect(test).toHaveBeenCalledWith(ALL);
        expect(localStorage.getItem(SERVER_HEALTH_OPEN_STORAGE_KEY)).toBe('1');

        // The next visit: open, and nothing asked by itself.
        fixture.destroy();
        test.mockClear();
        const again = render();
        expect(again.lines()).toHaveLength(4);
        expect(test).not.toHaveBeenCalled();

        again.toggle();
        expect(again.lines()).toHaveLength(0);
        expect(localStorage.getItem(SERVER_HEALTH_OPEN_STORAGE_KEY)).toBe('0');
    });

    it('draws the mock-up’s table, the account that goes wrong first', () => {
        answers.set({
            open: [
                { url: 'b1', latencyMs: 90 },
                { url: 'b2', latencyMs: 120 },
            ],
            salon: [{ url: 'b3', latencyMs: 4_000 }],
        });
        speeds.set({
            open: { kind: 'done', bytesPerSecond: 8.4 * 1024 * 1024 },
        });
        const { toggle, lines, element, fixture } = render();
        toggle();

        expect([...element.querySelectorAll('th')].map(read)).toEqual([
            'Compte',
            'Serveurs',
            'Réponse',
            'Connexions',
            'Jours restants',
            'Débit',
        ]);
        expect(lines()).toEqual([
            [
                'CHChalet',
                'abonnement fini : le serveur refuse le compte',
                '—',
                '—',
                'Expiré',
                '—',
            ],
            [
                'SASalon',
                'principalsecours lent',
                '418 ms',
                '0 / 2',
                '9 jours',
                'Mesurer',
            ],
            [
                'MAMon abonnementouvert',
                'principal2 de secours',
                '762 ms',
                '1 / 1',
                '56 jours',
                '8,4 Mo/s',
            ],
            [
                'BUBureau',
                'principal',
                '203 ms',
                '0 / 3',
                '225 jours',
                'Mesurer',
            ],
        ]);
        const dots = (row: number) =>
            [
                ...element
                    .querySelectorAll('[data-test-id="server-health-row"]')
                    [row].querySelectorAll('.dot'),
            ].map((dot) => dot.className);
        expect(dots(1)).toEqual(['dot dot--ok', 'dot dot--slow']);
        expect(dots(2)).toEqual(['dot dot--ok', 'dot dot--ok', 'dot dot--ok']);

        // Its date gone by, the provider still accepts it: it is measured.
        fixture.componentRef.setInput('accounts', [
            OPEN,
            account('garage', 'Garage'),
        ]);
        fixture.detectChanges();
        expect(lines()[0]).toEqual([
            'GAGarage',
            'principal',
            '250 ms',
            '0 / 1',
            'Date passée',
            'Mesurer',
        ]);
    });

    it('says when it was tested, and waits while it tests', () => {
        const { toggle, id, fixture } = render();
        toggle();
        expect(read(id('-tested'))).toBe('testés il y a 1 min');

        test.mockClear();
        id('-retest')?.click();
        expect(test).toHaveBeenCalledWith(ALL);

        testing.set(true);
        fixture.detectChanges();
        expect(read(id('-tested'))).toBe('test en cours…');
        expect(id('-retest')?.disabled).toBe(true);

        readAt = NOW;
        testing.set(false);
        fixture.detectChanges();
        expect(read(id('-tested'))).toBe('testés à l’instant');
    });

    it('measures the account of the line; a rate measures again', () => {
        speeds.set({ open: { kind: 'done', bytesPerSecond: 500 * 1024 } });
        const { toggle, element } = render();
        toggle();
        const button = (row: number) =>
            element
                .querySelectorAll('[data-test-id="server-health-speed"]')
                [row].querySelector('button');

        button(1)?.click();
        expect(measure).toHaveBeenLastCalledWith(SALON);
        expect(read(button(2))).toBe('500 Ko/s');
        expect(button(2)?.title).toBe('Mesurer à nouveau');
        button(2)?.click();
        expect(measure).toHaveBeenLastCalledWith(OPEN);
    });

    it('holds the measures while something plays or another runs, and says why', () => {
        speeds.set({
            salon: { kind: 'running' },
            bureau: { kind: 'none', reason: 'full' },
        });
        const { toggle, lines, element, fixture } = render();
        toggle();
        expect(lines()[1][5]).toBe('mesure en cours…');
        expect(lines()[3][5]).toBe('Mesurer compte occupé');
        const last = () =>
            element.querySelectorAll<HTMLButtonElement>(
                '[data-test-id="server-health-speed"] button'
            )[1];
        expect(last().title).toBe(
            'Toutes les places de ce compte sont prises\u00a0: réessaie dans quelques minutes'
        );
        expect(last().disabled).toBe(false);

        busy.set(true);
        fixture.detectChanges();
        expect(last().disabled).toBe(true);
        expect(last().title).toBe(
            'Pas pendant une lecture ou un téléchargement\u00a0: la mesure pourrait les couper'
        );
        busy.set(false);
        running.set(true);
        fixture.detectChanges();
        expect(last().disabled).toBe(true);
    });

    it('has no « Débit » where no file can be read (a browser page)', () => {
        available.set(false);
        const { toggle, lines, element } = render();
        toggle();
        expect(element.querySelectorAll('th')).toHaveLength(5);
        expect(lines()[1]).toHaveLength(5);
    });

    it('frees the place when he folds the table or leaves the page', () => {
        const { toggle, fixture } = render();
        toggle();
        expect(stop).not.toHaveBeenCalled();
        toggle();
        expect(stop).toHaveBeenCalledTimes(1);
        toggle();
        fixture.destroy();
        expect(stop).toHaveBeenCalledTimes(2);
    });
});
