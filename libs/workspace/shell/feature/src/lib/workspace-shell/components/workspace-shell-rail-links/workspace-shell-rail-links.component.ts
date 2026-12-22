import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { MatTooltip } from '@angular/material/tooltip';
import {
    IsActiveMatchOptions,
    Router,
    RouterLink,
    RouterLinkActive,
} from '@angular/router';
import {
    PortalRailLink,
    PortalRailSection,
} from '@iptvnator/portal/shared/util';

/** One key per destination: the bar's overflow and its "More" panel share it. */
export function railLinkKey(link: PortalRailLink): string {
    return link.path.join('/');
}

export function resolveRailIcon(link: PortalRailLink): string {
    const normalizedPath = link.path.map((segment) => String(segment)).join('/');
    if (normalizedPath.includes('/workspace/sources')) {
        return 'playlist_play';
    }

    return link.icon;
}

/** A section link follows the selected section; any other, the URL. */
export function isRailLinkActive(
    router: Router,
    link: PortalRailLink,
    selectedSection: PortalRailSection | string | null | undefined
): boolean {
    if (selectedSection && link.section) {
        return selectedSection === link.section;
    }

    const commands = link.path.map((segment) => String(segment));
    const tree = router.createUrlTree(commands);
    const matchOptions: IsActiveMatchOptions = {
        paths: link.exact ? 'exact' : 'subset',
        queryParams: 'ignored',
        fragment: 'ignored',
        matrixParams: 'ignored',
    };
    return router.isActive(tree, matchOptions);
}

const NO_OVERFLOW: ReadonlySet<string> = new Set();

@Component({
    selector: 'app-workspace-shell-rail-links',
    imports: [MatIcon, MatTooltip, RouterLink, RouterLinkActive],
    templateUrl: './workspace-shell-rail-links.component.html',
    styleUrl: './workspace-shell-rail-links.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WorkspaceShellRailLinksComponent {
    private readonly router = inject(Router);

    readonly links = input<PortalRailLink[]>([]);
    readonly selectedSection = input<
        PortalRailSection | string | null | undefined
    >(null);
    readonly activeClass = input<'active' | 'is-active'>('is-active');
    /** Links the top bar cannot fit: hidden in place, listed under "More". */
    readonly overflowKeys = input<ReadonlySet<string>>(NO_OVERFLOW);
    /** Phone width: icons alone, so their name comes back as a tooltip. */
    readonly compact = input(false);

    readonly railLinkKey = railLinkKey;

    resolveIcon(link: PortalRailLink): string {
        return resolveRailIcon(link);
    }

    isActive(link: PortalRailLink): boolean {
        return isRailLinkActive(this.router, link, this.selectedSection());
    }
}
