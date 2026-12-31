import { CdkTrapFocus } from '@angular/cdk/a11y';
import {
    Component,
    Directive,
    forwardRef,
    input,
    output,
    signal,
    ChangeDetectionStrategy,
    type Provider,
} from '@angular/core';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { of, Subject } from 'rxjs';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { RouterOutlet, provideRouter } from '@angular/router';
import { By } from '@angular/platform-browser';
import {
    WorkspacePortalContext,
    WorkspaceShellContextPanel,
} from '@iptvnator/workspace/shell/util';
import { NetworkStatusService } from '@iptvnator/services';
import { LayoutSlideDirective } from './layout-slide.directive';
import { WorkspaceShellContextSidebarComponent } from './components/workspace-shell-context-sidebar/workspace-shell-context-sidebar.component';
import { WorkspaceShellComponent } from './workspace-shell.component';
import { WorkspaceBarService } from './services/workspace-bar.service';
import { WorkspaceShellFacade } from './services/workspace-shell.facade';
import { WorkspaceKeyboardShortcutsService } from '../workspace-keyboard-shortcuts/workspace-keyboard-shortcuts.service';

@Component({
    selector: 'app-workspace-shell-offline-banner',
    template: '',
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: true,
})
export class MockWorkspaceShellOfflineBannerComponent {}

/** The single top bar: it carries the header, and nothing else projected. */
@Component({
    selector: 'app-workspace-shell-rail',
    template:
        '<ng-content select="app-workspace-shell-header" /><ng-content />',
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: true,
})
export class MockWorkspaceShellRailComponent {
    readonly overContent = input(false);
    readonly overShowcase = input(false);
    readonly tabs = input<unknown[]>([]);
    readonly activeTab = input<string | null>(null);
    readonly openingTab = input<string | null>(null);
    readonly moreLinks = input<unknown[]>([]);
    readonly downloadsCount = input(0);
    readonly isSettingsRoute = input(false);
    readonly hasPageBack = input(false);
    readonly pageTitled = input(false);
    readonly tabSelected = output<string>();

    closeMore = jest.fn();
}

@Component({
    selector: 'app-workspace-shell-header',
    template: '',
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: true,
})
export class MockWorkspaceShellHeaderComponent {
    readonly backTarget = input<unknown>(null);
    readonly searchQuery = input('');
    readonly canUseSearch = input(false);
    readonly searchPlaceholder = input('');
    readonly searchStatusLabel = input('');
    readonly headerShortcut = input<unknown>(null);
    readonly hasNoPlaylists = input(false);
    readonly isSettingsRoute = input(false);
    readonly searchOwnedByPage = input(false);
    readonly phoneTitle = input<string | null>(null);
    readonly phoneAction = input<unknown>(null);
    readonly searchOpensPage = input(false);
    readonly phoneSearchScreen = input(false);
    readonly showContextDrawerToggle = input(false);
    readonly isContextDrawerOpen = input(false);
    readonly headerSidebarToggle = input<unknown>(null);
    readonly workRing = input<unknown>(null);
    readonly workRingOpened = output<void>();
    readonly backRequested = output<void>();
    readonly searchChanged = output<string>();
    readonly searchSubmitted = output<string>();
    readonly searchPageRequested = output<void>();
    readonly headerShortcutRequested = output<void>();
    readonly headerSidebarToggleRequested = output<void>();
    readonly contextDrawerToggleRequested = output<void>();

    focusSearchInput = jest.fn();
    containsSearchInput = jest.fn(() => false);
    focusContextDrawerToggle = jest.fn(() => true);
}

@Component({
    selector: 'app-workspace-shell-context-sidebar',
    template: '',
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: true,
    // Found by the shell's own query, as the real column.
    providers: [
        {
            provide: WorkspaceShellContextSidebarComponent,
            useExisting: forwardRef(
                () => MockWorkspaceShellContextSidebarComponent
            ),
        },
    ],
})
export class MockWorkspaceShellContextSidebarComponent {
    readonly variant = input<WorkspaceShellContextPanel>('none');
    readonly context = input<WorkspacePortalContext | null>(null);
    readonly section = input<string | null>(null);
    readonly showcase = input(false);
}

// Tripwire: the real shell no longer renders the MPV/VLC dock. This stand-in
// stays in its imports, so a template that brings the footer back renders it
// and "never shows an MPV/VLC footer" falls.
@Component({
    selector: 'app-external-playback-dock',
    template: '',
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: true,
})
export class MockExternalPlaybackDockComponent {
    readonly session = input<unknown>(null);
}

@Component({
    selector: 'app-playlist-drop-overlay',
    template: '',
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: true,
})
export class MockPlaylistDropOverlayComponent {
    readonly state = input<unknown>({ kind: 'idle' });
}

@Directive({
    selector: '[appPlaylistDropZone]',
    exportAs: 'playlistDropZone',
    standalone: true,
})
export class MockPlaylistDropZoneDirective {
    readonly overlayState = signal({ kind: 'idle' });
}

@Component({
    selector: 'app-workspace-shell-import-overlay',
    template: '',
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: true,
})
export class MockWorkspaceShellImportOverlayComponent {}

/** The phone's bottom bar, laid only when the phone is held upright. */
@Component({
    selector: 'app-workspace-shell-bottom-bar',
    template: '',
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: true,
})
export class MockWorkspaceShellBottomBarComponent {
    readonly tabs = input<unknown[]>([]);
    readonly activeTab = input<string | null>(null);
    readonly openingTab = input<string | null>(null);
    readonly tabSelected = output<string>();
}

export class MockWorkspaceBarService {
    readonly tabs = signal([]);
    readonly activeTab = signal(null);
    readonly openingTab = signal<string | null>(null);
    readonly moreLinks = signal([]);
    readonly pageBack = signal<unknown>(null);
    readonly phoneTitle = signal<string | null>(null);
    readonly phoneAction = signal<unknown>(null);
    readonly phoneSearchScreen = signal(false);
    runPhoneParentBack = jest.fn((): boolean => false);
    open = jest.fn();
}

export class MockWorkspaceShellFacade {
    goBack = jest.fn();
    readonly currentSection = signal<string | null>(null);
    readonly isSettingsRoute = signal(false);
    readonly isDashboardRoute = signal(false);
    readonly searchQuery = signal('');
    readonly searchCapability = signal<{ advancedRouteTarget: unknown }>({
        advancedRouteTarget: null,
    });
    readonly canUseSearch = signal(true);
    readonly searchPlaceholder = signal(
        'WORKSPACE.SHELL.SEARCH_PLAYLIST_PLACEHOLDER'
    );
    readonly searchStatusLabel = signal('');
    readonly headerShortcut = signal(null);
    readonly hasNoPlaylists = signal(false);
    readonly activeDownloadsCount = signal(3);
    readonly headerSidebarToggle = signal(null);
    toggleLiveSidebar = jest.fn();
    readonly showContextPanel = signal(true);
    readonly hasContextPanelContent = signal(true);
    readonly contextPanel = signal<WorkspaceShellContextPanel>('category');
    readonly currentContext = signal<WorkspacePortalContext | null>(null);
    // Tripwires: what the old footer read, set as if MPV played with its
    // footer on. The shell reads neither any more.
    readonly showExternalPlaybackBar = signal(true);
    readonly externalPlaybackSession = signal({ id: 'session-1' });
    readonly showXtreamImportOverlay = signal(false);
    readonly isElectron = true;
    readonly canRefreshPlaylist = signal(true);
    readonly isRefreshingPlaylist = signal(false);
    refreshCurrentPlaylist = jest.fn();
    readonly workRing = signal(null);
    openLoadingScreen = jest.fn();

    onSearchInput = jest.fn();
    onSearchEnter = jest.fn();
    runHeaderShortcut = jest.fn();
}

/** 4-29: the device's network, as NetworkStatusService reads it. */
export const networkOnline = signal(true);

export async function renderShell(
    facade: MockWorkspaceShellFacade,
    bar = new MockWorkspaceBarService(),
    extraProviders: Provider[] = []
): Promise<ComponentFixture<WorkspaceShellComponent>> {
    networkOnline.set(true);
    await TestBed.configureTestingModule({
        imports: [WorkspaceShellComponent],
        providers: [
            ...extraProviders,
            provideRouter([]),
            {
                provide: NetworkStatusService,
                useValue: { online: networkOnline },
            },
            {
                provide: TranslateService,
                useValue: {
                    instant: (key: string) => key,
                    get: (key: string) => of(key),
                    stream: (key: string) => of(key),
                    onLangChange: new Subject(),
                    onTranslationChange: new Subject(),
                    onDefaultLangChange: new Subject(),
                    currentLang: 'en',
                    defaultLang: 'en',
                },
            },
        ],
    })
        .overrideComponent(WorkspaceShellComponent, {
            set: {
                imports: [
                    CdkTrapFocus,
                    RouterOutlet,
                    TranslatePipe,
                    MockExternalPlaybackDockComponent,
                    MockPlaylistDropOverlayComponent,
                    MockPlaylistDropZoneDirective,
                    MockWorkspaceShellContextSidebarComponent,
                    MockWorkspaceShellHeaderComponent,
                    MockWorkspaceShellImportOverlayComponent,
                    MockWorkspaceShellRailComponent,
                    MockWorkspaceShellOfflineBannerComponent,
                    MockWorkspaceShellBottomBarComponent,
                    LayoutSlideDirective,
                ],
                providers: [
                    { provide: WorkspaceShellFacade, useValue: facade },
                    { provide: WorkspaceBarService, useValue: bar },
                    {
                        provide: WorkspaceKeyboardShortcutsService,
                        useValue: {},
                    },
                    // The drawer is root-provided, as in the app: the shell
                    // and `WorkspaceModalCoverService` read the same one.
                ],
            },
        })
        .compileComponents();

    const fixture = TestBed.createComponent(WorkspaceShellComponent);
    fixture.detectChanges();
    return fixture;
}

export function child<T>(
    fixture: ComponentFixture<WorkspaceShellComponent>,
    type: new (...args: never[]) => T
): T {
    return fixture.debugElement.query(By.directive(type))
        .componentInstance as T;
}
