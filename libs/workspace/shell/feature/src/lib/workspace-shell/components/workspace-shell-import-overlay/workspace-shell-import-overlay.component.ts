import {
    ChangeDetectionStrategy,
    Component,
    computed,
    effect,
    inject,
    untracked,
} from '@angular/core';
import {
    ImportProgressComponent,
    ImportProgressView,
} from '@iptvnator/ui/components';
import { WorkspaceModalCoverService } from '@iptvnator/workspace/shell/util';
import { WorkspaceShellXtreamImportService } from '../../services/workspace-shell-xtream-import.service';
import { AuroraLoadingScreenComponent } from '../aurora-loading-screen/aurora-loading-screen.component';

@Component({
    selector: 'app-workspace-shell-import-overlay',
    imports: [AuroraLoadingScreenComponent, ImportProgressComponent],
    templateUrl: './workspace-shell-import-overlay.component.html',
    styles: `
        .aurora-loading-placeholder {
            position: fixed;
            inset: 0;
            z-index: 1000;
            background: var(--app-shell-bg);
        }
    `,
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WorkspaceShellImportOverlayComponent {
    protected readonly xtreamImport = inject(WorkspaceShellXtreamImportService);
    protected readonly progressView = computed<ImportProgressView>(() => ({
        title: this.xtreamImport.xtreamImportTitleLabel(),
        source: this.xtreamImport.xtreamImportSourceLabel(),
        tone: this.xtreamImport.xtreamImportPhaseTone(),
        phase: this.xtreamImport.xtreamImportPhaseLabel(),
        detail: this.xtreamImport.xtreamImportDetailLabel(),
        current: this.xtreamImport.xtreamActiveImportCount(),
        total: this.xtreamImport.xtreamActiveItemsToImport(),
        progress: this.xtreamImport.xtreamImportProgressLabel(),
        canCancel: this.xtreamImport.canCancelXtreamImport(),
        cancelling: this.xtreamImport.isCancellingXtreamImport(),
    }));

    constructor() {
        // 3B-CHARGEMENT-C194C (S2-chargement-placeholder): the page is held
        // as soon as the loading screen is asked for — its @placeholder
        // already covers the window while the screen's chunk loads, and no
        // shortcut (Ctrl/Cmd+F, +R, F5…) may pass under it meanwhile. The
        // screen holds it too once made; each hold is released on its own.
        const modalCover = inject(WorkspaceModalCoverService);
        effect((onCleanup) => {
            if (!this.xtreamImport.showAuroraLoadingScreen()) return;
            onCleanup(untracked(() => modalCover.hold()));
        });
    }

    onCancel(): void {
        this.xtreamImport.cancelXtreamImport();
    }
}
