import { signal } from '@angular/core';
import {
    DeferBlockBehavior,
    DeferBlockState,
    TestBed,
} from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import { WorkspaceModalCoverService } from '@iptvnator/workspace/shell/util';
import { WorkspaceShellXtreamImportService } from '../../services/workspace-shell-xtream-import.service';
import { WorkspaceShellImportOverlayComponent } from './workspace-shell-import-overlay.component';

class MockWorkspaceShellXtreamImportService {
    readonly xtreamImportSourceLabel = signal('');
    readonly xtreamImportPhaseTone = signal<'remote' | 'local' | null>(null);
    readonly xtreamImportTitleLabel = signal('Import title');
    readonly xtreamImportPhaseLabel = signal('');
    readonly xtreamImportDetailLabel = signal('');
    readonly xtreamImportProgressLabel = signal('');
    readonly xtreamActiveImportCount = signal(0);
    readonly xtreamActiveItemsToImport = signal(0);
    readonly canCancelXtreamImport = signal(false);
    readonly isCancellingXtreamImport = signal(false);
    // Aurora's loading screen (proposal N2).
    readonly showAuroraLoadingScreen = signal(false);
    readonly isAuroraLoadingReady = signal(false);
    readonly auroraLoadingSteps = signal([]);
    readonly auroraLoadingPercent = signal(0);
    readonly auroraLoadingShownAt = signal(0);

    cancelXtreamImport = jest.fn();
    continueWithoutWaiting = jest.fn();
}

/** What Aurora's loading screen reads from the store itself. */
const mockXtreamStore = {
    currentPlaylist: signal(null),
    liveCategories: signal([]),
    vodCategories: signal([]),
    serialCategories: signal([]),
};

describe('WorkspaceShellImportOverlayComponent', () => {
    let importService: MockWorkspaceShellXtreamImportService;

    const configure = (deferBlockBehavior?: DeferBlockBehavior) =>
        TestBed.configureTestingModule({
            imports: [
                WorkspaceShellImportOverlayComponent,
                NoopAnimationsModule,
            ],
            providers: [
                {
                    provide: WorkspaceShellXtreamImportService,
                    useValue: importService,
                },
                { provide: XtreamStore, useValue: mockXtreamStore },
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
            ...(deferBlockBehavior ? { deferBlockBehavior } : {}),
        }).compileComponents();

    beforeEach(async () => {
        importService = new MockWorkspaceShellXtreamImportService();
        await configure();
    });

    it('renders the title label', () => {
        const fixture = TestBed.createComponent(
            WorkspaceShellImportOverlayComponent
        );
        fixture.detectChanges();

        expect(
            fixture.nativeElement.querySelector(
                '.workspace-loading-overlay__card h3'
            ).textContent
        ).toContain('Import title');
    });

    it('renders the progress copy when the service exposes one', () => {
        importService.xtreamImportProgressLabel.set(
            'Movies imported: 20 / 12,323'
        );

        const fixture = TestBed.createComponent(
            WorkspaceShellImportOverlayComponent
        );
        fixture.detectChanges();

        expect(
            fixture.nativeElement.querySelector(
                '.workspace-loading-overlay__progress-copy'
            )?.textContent
        ).toContain('Movies imported: 20 / 12,323');
    });

    it('renders a determinate progress bar when current and total are non-zero', () => {
        importService.xtreamActiveImportCount.set(20);
        importService.xtreamActiveItemsToImport.set(100);

        const fixture = TestBed.createComponent(
            WorkspaceShellImportOverlayComponent
        );
        fixture.detectChanges();

        const progress =
            fixture.nativeElement.querySelector('mat-progress-bar');
        expect(progress).not.toBeNull();
        expect(progress.getAttribute('mode')).toBe('determinate');
    });

    it('renders an indeterminate progress bar when totals are unknown', () => {
        const fixture = TestBed.createComponent(
            WorkspaceShellImportOverlayComponent
        );
        fixture.detectChanges();

        const progress =
            fixture.nativeElement.querySelector('mat-progress-bar');
        expect(progress.getAttribute('mode')).toBe('indeterminate');
    });

    it('toggles the remote badge modifier when phase tone is remote', () => {
        importService.xtreamImportSourceLabel.set('REMOTE');
        importService.xtreamImportPhaseTone.set('remote');

        const fixture = TestBed.createComponent(
            WorkspaceShellImportOverlayComponent
        );
        fixture.detectChanges();

        const badge = fixture.nativeElement.querySelector(
            '.workspace-loading-overlay__badge'
        );
        expect(badge).not.toBeNull();
        expect(
            badge.classList.contains('workspace-loading-overlay__badge--remote')
        ).toBe(true);
    });

    it("shows Aurora's loading screen instead of the card when the service asks", async () => {
        importService.showAuroraLoadingScreen.set(true);

        const fixture = TestBed.createComponent(
            WorkspaceShellImportOverlayComponent
        );
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();

        expect(
            fixture.nativeElement.querySelector(
                '[data-test-id="aurora-loading-screen"]'
            )
        ).not.toBeNull();
        expect(
            fixture.nativeElement.querySelector('.workspace-loading-overlay')
        ).toBeNull();

        importService.showAuroraLoadingScreen.set(false);
        fixture.detectChanges();
        expect(
            fixture.nativeElement.querySelector(
                '[data-test-id="aurora-loading-screen"]'
            )
        ).toBeNull();
        expect(
            fixture.nativeElement.querySelector('.workspace-loading-overlay')
        ).not.toBeNull();
    });

    it("covers the app with a plain backdrop while the loading screen's chunk loads", async () => {
        importService.showAuroraLoadingScreen.set(true);

        const fixture = TestBed.createComponent(
            WorkspaceShellImportOverlayComponent
        );
        fixture.detectChanges();
        const [block] = await fixture.getDeferBlocks();
        await block.render(DeferBlockState.Placeholder);

        const placeholder = fixture.nativeElement.querySelector(
            '.aurora-loading-placeholder'
        ) as HTMLElement | null;
        expect(placeholder).not.toBeNull();
        expect(placeholder?.getAttribute('aria-hidden')).toBe('true');
        expect(
            fixture.nativeElement.querySelector('.workspace-loading-overlay')
        ).toBeNull();

        await block.render(DeferBlockState.Complete);
        expect(
            fixture.nativeElement.querySelector('.aurora-loading-placeholder')
        ).toBeNull();
        expect(
            fixture.nativeElement.querySelector(
                '[data-test-id="aurora-loading-screen"]'
            )
        ).not.toBeNull();
    });

    // 3B-CHARGEMENT-C194C (S2-chargement-placeholder): no shortcut passes
    // under the placeholder while the screen's chunk loads.
    it('holds the page from the placeholder on, and lets it go with the screen', async () => {
        // The screen's chunk never arrives here: only the placeholder is up.
        TestBed.resetTestingModule();
        await configure(DeferBlockBehavior.Manual);
        const cover = TestBed.inject(WorkspaceModalCoverService);
        const fixture = TestBed.createComponent(
            WorkspaceShellImportOverlayComponent
        );
        fixture.detectChanges();
        expect(cover.held()).toBe(false);

        importService.showAuroraLoadingScreen.set(true);
        fixture.detectChanges();
        expect(
            fixture.nativeElement.querySelector('.aurora-loading-placeholder')
        ).not.toBeNull();
        expect(
            fixture.nativeElement.querySelector(
                '[data-test-id="aurora-loading-screen"]'
            )
        ).toBeNull();
        expect(cover.held()).toBe(true);

        importService.showAuroraLoadingScreen.set(false);
        fixture.detectChanges();
        expect(cover.held()).toBe(false);

        importService.showAuroraLoadingScreen.set(true);
        fixture.detectChanges();
        expect(cover.held()).toBe(true);

        fixture.destroy();
        expect(cover.held()).toBe(false);
    });

    it('forwards cancel clicks to the import service', () => {
        importService.canCancelXtreamImport.set(true);

        const fixture = TestBed.createComponent(
            WorkspaceShellImportOverlayComponent
        );
        fixture.detectChanges();

        const button = fixture.nativeElement.querySelector(
            '.workspace-loading-overlay__action'
        ) as HTMLButtonElement;
        button.click();

        expect(importService.cancelXtreamImport).toHaveBeenCalledTimes(1);
    });
});
