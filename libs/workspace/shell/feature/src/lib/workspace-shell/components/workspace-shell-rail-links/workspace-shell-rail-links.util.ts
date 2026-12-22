import { IsActiveMatchOptions, Router } from '@angular/router';
import {
    PortalRailLink,
    PortalRailSection,
} from '@iptvnator/portal/shared/util';

/** One key per destination: the bar's overflow and its "More" panel share it. */
export function railLinkKey(link: PortalRailLink): string {
    return link.path.join('/');
}

export function resolveRailIcon(link: PortalRailLink): string {
    const normalizedPath = link.path
        .map((segment) => String(segment))
        .join('/');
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
