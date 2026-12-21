import { signal } from '@angular/core';
import {
    DeferBlockBehavior,
    DeferBlockState,
    TestBed,
} from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateService } from '@ngx-translate/core';
import { NEVER, of } from 'rxjs';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import { WorkspaceModalCoverService } from '@iptvnator/workspace/shell/util';
import { WorkspaceShellXtreamImportService } from '../../services/workspace-shell-xtream-import.service';
import { WorkspaceShellImportOverlayComponent } from './workspace-shell-import-overlay.component';

class MockWorkspaceShellXtreamImportService {
    readonly xtreamImportPhaseLabel = signal('');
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
                        // Like the real service: these only fire when the
                        // language or its translations change. `of(null)`
                        // fired at once, the TranslatePipe read `null.lang`,
                        // and RxJS threw it later from a timer, into
                        // whichever case ran next (3O-MELANGE).
                        onLangChange: NEVER,
                        onTranslationChange: NEVER,
                        onDefaultLangChange: NEVER,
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

    it("shows Aurora's loading screen while the service asks, and nothing else", async () => {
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

        importService.showAuroraLoadingScreen.set(false);
        fixture.detectChanges();
        expect(fixture.nativeElement.children.length).toBe(0);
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
});
