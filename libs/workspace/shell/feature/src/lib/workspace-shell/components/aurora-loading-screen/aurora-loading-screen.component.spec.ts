import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import { WorkspaceModalCoverService } from '@iptvnator/workspace/shell/util';
import {
    AURORA_LOADING_SCREEN_SLOW_AFTER_MS,
    type AuroraLoadingCategory,
    type AuroraLoadingStep,
} from '../../services/helpers/aurora-loading-screen';
import { WorkspaceShellXtreamImportService } from '../../services/workspace-shell-xtream-import.service';
import { AuroraLoadingScreenComponent } from './aurora-loading-screen.component';

const french = new Intl.NumberFormat('fr-FR');

class MockXtreamImportService {
    readonly isAuroraLoadingReady = signal(false);
    readonly auroraLoadingSteps = signal<AuroraLoadingStep[]>([]);
    readonly auroraLoadingPercent = signal(0);
    readonly auroraLoadingShownAt = signal(Date.now());
    readonly xtreamImportPhaseLabel = signal('');
    readonly canCancelXtreamImport = signal(false);
    readonly isCancellingXtreamImport = signal(false);
    continueWithoutWaiting = jest.fn();
    cancelXtreamImport = jest.fn();
}

class MockXtreamStore {
    readonly currentPlaylist = signal<{
        title?: string;
        name?: string;
        serverUrl?: string;
    } | null>(null);
    readonly liveCategories = signal<AuroraLoadingCategory[]>([]);
    readonly vodCategories = signal<AuroraLoadingCategory[]>([]);
    readonly serialCategories = signal<AuroraLoadingCategory[]>([]);
}

// 3R-CHARGEMENT-MOT-LENT-COLLE-BOUTON-F4 (20 Dec 2026): in a window 681 px
// high, « Ton fournisseur prend son temps… » touched « Continuer sans attendre ».
it('keeps a gap between the sentence of a slow provider and the button', () => {
    const sheet = readFileSync(
        resolve(__dirname, 'aurora-loading-screen.component.scss'),
        'utf8'
    );
    const slow = /\.aurora-loading__slow \{([^}]*)\}/.exec(sheet)?.[1] ?? '';

    expect(slow).toMatch(/\n\s*margin: 16px 0;/);
});

describe('AuroraLoadingScreenComponent', () => {
    let service: MockXtreamImportService;
    let store: MockXtreamStore;
    let fixture: ComponentFixture<AuroraLoadingScreenComponent>;
    const el = (selector: string): HTMLElement | null =>
        fixture.nativeElement.querySelector(selector);
    const text = (selector: string): string =>
        (el(selector)?.textContent ?? '').replace(/\s+/g, ' ').trim();

    beforeEach(async () => {
        service = new MockXtreamImportService();
        store = new MockXtreamStore();
        await TestBed.configureTestingModule({
            imports: [AuroraLoadingScreenComponent, TranslateModule.forRoot()],
            providers: [
                {
                    provide: WorkspaceShellXtreamImportService,
                    useValue: service,
                },
                { provide: XtreamStore, useValue: store },
            ],
        }).compileComponents();
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', {
            WORKSPACE: {
                SHELL: {
                    RAIL_LIVE: 'TV en direct',
                    RAIL_MOVIES: 'Films',
                    RAIL_SERIES: 'Séries',
                    XTREAM_IMPORT_CANCEL: 'Arrêter la synchronisation',
                    XTREAM_IMPORT_CANCELLING: 'Arrêt de la synchronisation…',
                    AURORA_LOADING: {
                        LABEL: 'Préparation de votre compte',
                        STEPS_DONE_ONE: '{{done}} étape sur {{total}}',
                        STEPS_DONE_MANY: '{{done}} étapes sur {{total}}',
                        COUNT_MOVIES_MANY: '{{n}} films',
                        COUNT_CHANNELS_MANY: '{{n}} chaînes',
                        CATEGORIES_MANY: '{{n}} catégories',
                        SLOW: 'Votre fournisseur prend son temps.',
                        CONTINUE: 'Continuer sans attendre',
                        OPEN: 'Ouvrir Aurora',
                        NOTICE_STRONG: 'peut ramer',
                        FROM_SERVER: 'Ce qui arrive de votre serveur',
                        ALL_ARRIVED: 'Tout est arrivé',
                    },
                },
            },
        });
        translate.use('fr');
    });

    function render(): void {
        fixture = TestBed.createComponent(AuroraLoadingScreenComponent);
        fixture.detectChanges();
    }

    // The screen comes up by itself (an account just added, or 450 ms of
    // waiting), often while he types in the bar's search: with the focus on
    // « Continuer », his Enter pressed « Continuer sans attendre » (16 Dec
    // 2026, icon-button-names.e2e.ts under load). The focus now lands on its
    // first sentence, which presses nothing; Tab reaches the button.
    it('is a modal dialog that keeps the focus, starting on its first sentence, never on a button', () => {
        render();
        const dialog = el('[data-test-id="aurora-loading-screen"]');
        expect(dialog?.getAttribute('role')).toBe('dialog');
        expect(dialog?.getAttribute('aria-modal')).toBe('true');
        expect(dialog?.getAttribute('aria-label')).toBe(
            'Préparation de votre compte'
        );
        expect(
            fixture.nativeElement.querySelectorAll('.cdk-focus-trap-anchor')
                .length
        ).toBe(2);
        const first = el('.aurora-loading__phrase');
        expect(first?.hasAttribute('cdkFocusInitial')).toBe(true);
        expect(first?.getAttribute('tabindex')).toBe('-1');
        expect(
            fixture.nativeElement.querySelectorAll('[cdkFocusInitial]').length
        ).toBe(1);
    });

    it('takes the focus from the field he types in onto its sentence, and gives it back when it goes', async () => {
        // JSDOM lays nothing out, so the CDK interactivity checker sees every
        // element as invisible and never focuses one; give them geometry.
        const geometry = jest
            .spyOn(HTMLElement.prototype, 'offsetWidth', 'get')
            .mockReturnValue(10);
        const field = document.createElement('input');
        document.body.appendChild(field);
        try {
            field.focus();
            render();
            // CdkTrapFocus captures the focus after the next render.
            await fixture.whenStable();
            await new Promise((resolve) => setTimeout(resolve));

            expect(document.activeElement).toBe(el('.aurora-loading__phrase'));
            expect(document.activeElement?.closest('button')).toBeNull();

            fixture.destroy();

            expect(document.activeElement).toBe(field);
        } finally {
            geometry.mockRestore();
            field.remove();
        }
    });

    // Ctrl/Cmd+F under the screen opened the search and paused the loading
    // (29 Nov 2026): the shortcuts that act on the page read this hold.
    it('holds the page while it is up, and gives it back when it goes', () => {
        const cover = TestBed.inject(WorkspaceModalCoverService);
        expect(cover.held()).toBe(false);

        render();
        expect(cover.held()).toBe(true);
        expect(cover.covered()).toBe(true);

        fixture.destroy();
        expect(cover.held()).toBe(false);
        expect(cover.covered()).toBe(false);
    });

    it('shows the percentage as a progress bar, the account and its host', () => {
        service.auroraLoadingPercent.set(42);
        store.currentPlaylist.set({
            title: 'Mon abonnement',
            name: 'playlist-1',
            serverUrl: 'http://fournisseur.example:8080/',
        });
        render();

        const percent = el('[data-test-id="aurora-loading-percent"]');
        expect(percent?.getAttribute('role')).toBe('progressbar');
        expect(percent?.getAttribute('aria-valuenow')).toBe('42');
        expect(text('[data-test-id="aurora-loading-percent"]')).toBe('42%');
        expect(text('.aurora-loading__account')).toBe(
            'Mon abonnement · fournisseur.example:8080'
        );
        expect(text('.aurora-loading__head code')).toBe(
            'fournisseur.example:8080'
        );
    });

    // 3R-CHARGEMENT-SERVEUR-DEUX-FOIS: an account the welcome named after its
    // address said « <host> · <host> » at the top; the right column keeps it.
    it('says the server once at the top when the name already is it', () => {
        store.currentPlaylist.set({
            title: 'fournisseur.example',
            name: 'playlist-1',
            serverUrl: 'http://fournisseur.example:8080/',
        });
        render();

        expect(text('.aurora-loading__account')).toBe('fournisseur.example');
        expect(text('.aurora-loading__head code')).toBe(
            'fournisseur.example:8080'
        );
    });

    it('lists each step with what arrived, the current one with its share', () => {
        service.auroraLoadingSteps.set([
            { key: 'live', state: 'done', count: 21576, fraction: 1 },
            { key: 'vod', state: 'current', count: 1000, fraction: 0.25 },
            { key: 'series', state: 'waiting', count: null, fraction: 0 },
        ]);
        render();

        const steps = Array.from(
            fixture.nativeElement.querySelectorAll('.aurora-loading__step')
        ) as HTMLElement[];
        expect(steps.map((step) => step.dataset['step'])).toEqual([
            'live:done',
            'vod:current',
            'series:waiting',
        ]);
        expect(
            steps.map((step) =>
                step
                    .querySelector('.aurora-loading__count')
                    ?.textContent?.trim()
            )
        ).toEqual([french.format(21576), '250…', '']);
        expect(steps[0].textContent).toContain('TV en direct');
        expect(text('.aurora-loading__where span')).toBe('1 étape sur 3');
    });

    it('offers "Continuer sans attendre", then "Ouvrir Aurora", through the service', () => {
        render();
        const button = el(
            '[data-test-id="aurora-loading-continue"]'
        ) as HTMLButtonElement;
        expect(button.textContent?.trim()).toBe('Continuer sans attendre');
        expect(text('.aurora-loading__notice strong')).toBe('peut ramer');
        button.click();
        expect(service.continueWithoutWaiting).toHaveBeenCalledTimes(1);

        service.isAuroraLoadingReady.set(true);
        fixture.detectChanges();
        expect(button.textContent?.trim()).toBe('Ouvrir Aurora');
        expect(el('.aurora-loading__notice')).toBeNull();
        expect(text('.aurora-loading__head span')).toBe('Tout est arrivé');
        button.click();
        expect(service.continueWithoutWaiting).toHaveBeenCalledTimes(2);
    });

    it('says the provider is slow past 12 s, never before', () => {
        jest.useFakeTimers();
        try {
            service.auroraLoadingShownAt.set(Date.now());
            render();
            jest.advanceTimersByTime(
                AURORA_LOADING_SCREEN_SLOW_AFTER_MS - 1000
            );
            fixture.detectChanges();
            expect(el('[data-test-id="aurora-loading-slow"]')).toBeNull();
            expect(text('.aurora-loading__where span:last-child')).toBe('11 s');

            jest.advanceTimersByTime(1000);
            fixture.detectChanges();
            expect(text('[data-test-id="aurora-loading-slow"]')).toBe(
                'Votre fournisseur prend son temps.'
            );
        } finally {
            jest.useRealTimers();
        }
    });

    it('puts the latest step on top of the journal, with its gauge and phase', () => {
        service.xtreamImportPhaseLabel.set(
            'Enregistrement des données de la liste localement…'
        );
        service.auroraLoadingSteps.set([
            { key: 'live', state: 'done', count: 21576, fraction: 1 },
            { key: 'vod', state: 'current', count: 7960, fraction: 0.4 },
            { key: 'series', state: 'waiting', count: null, fraction: 0 },
        ]);
        store.liveCategories.set([
            { name: 'FR | Sport' },
            { name: 'FR | Info' },
            ...Array.from({ length: 10 }, (_, i) => ({ name: `FR | ${i}` })),
        ]);
        store.vodCategories.set(
            Array.from({ length: 48 }, (_, i) => ({
                category_name: `FR | Films ${i}`,
            }))
        );
        render();

        const lines = Array.from(
            fixture.nativeElement.querySelectorAll('.aurora-loading__line')
        ) as HTMLElement[];
        expect(lines).toHaveLength(2);
        expect(
            lines[0].classList.contains('aurora-loading__line--current')
        ).toBe(true);
        expect(lines[0].textContent).toContain('Films');
        expect(lines[0].textContent).toContain(
            'Enregistrement des données de la liste localement…'
        );
        expect(lines[0].textContent).toContain(`${french.format(3184)} films`);
        expect(
            (lines[0].querySelector('.aurora-loading__gauge i') as HTMLElement)
                .style.transform
        ).toBe('scaleX(0.4)');
        expect(lines[0].textContent).toContain('48 catégories');
        expect(lines[1].querySelector('.aurora-loading__gauge')).toBeNull();
        expect(lines[1].textContent).toContain(
            'FR | Sport · FR | Info · FR | 0'
        );
        expect(lines[1].textContent).toContain('12 catégories');
        expect(lines[1].textContent).toContain(
            `${french.format(21576)} chaînes`
        );
    });

    it('offers to stop the sync only while it can be stopped, then says it is stopping', () => {
        render();
        expect(el('.aurora-loading__cancel')).toBeNull();

        service.canCancelXtreamImport.set(true);
        fixture.detectChanges();
        const cancel = el('.aurora-loading__cancel') as HTMLButtonElement;
        expect(cancel.textContent?.trim()).toBe('Arrêter la synchronisation');
        cancel.click();
        expect(service.cancelXtreamImport).toHaveBeenCalledTimes(1);

        // The service's two answers to that click: no session to stop any
        // more, and one stopping (5-LANCEMENT-ARRET-DIT-AU-CLIC-F4: the row
        // went away without a word).
        service.canCancelXtreamImport.set(false);
        service.isCancellingXtreamImport.set(true);
        fixture.detectChanges();
        const stopping = el('.aurora-loading__cancel') as HTMLButtonElement;
        expect(stopping?.textContent?.trim()).toBe(
            'Arrêt de la synchronisation…'
        );
        expect(stopping?.disabled).toBe(true);

        service.isAuroraLoadingReady.set(true);
        fixture.detectChanges();
        expect(el('.aurora-loading__cancel')).toBeNull();
    });
});
