import type { ActivatedRouteSnapshot } from '@angular/router';

/** `/xtreams/1/vod/5`: a snapshot's path, segments decoded, no matrix. */
export function routePath(route: ActivatedRouteSnapshot): string {
    const segments: string[] = [];
    for (const step of route.pathFromRoot) {
        for (const segment of step.url) {
            if (segment.path) {
                segments.push(segment.path);
            }
        }
    }
    return '/' + segments.join('/');
}
