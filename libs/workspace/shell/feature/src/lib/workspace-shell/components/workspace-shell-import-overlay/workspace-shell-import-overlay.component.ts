import {
    ChangeDetectionStrategy,
    Component,
    effect,
    inject,
    untracked,
} from '@angular/core';
import { WorkspaceModalCoverService } from '@iptvnator/workspace/shell/util';
import { WorkspaceShellXtreamImportService } from '../../services/workspace-shell-xtream-import.service';
import { AuroraLoadingScreenComponent } from '../aurora-loading-screen/aurora-loading-screen.component';

@Component({
    selector: 'app-workspace-shell-import-overlay',
    imports: [AuroraLoadingScreenComponent],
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
}
