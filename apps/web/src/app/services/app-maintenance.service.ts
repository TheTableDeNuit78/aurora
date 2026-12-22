import { inject, Injectable } from '@angular/core';
import { Router } from '@angular/router';

/**
 * Maintenance stays reachable even when loading the source inventory fails.
 * IPTVnator's « Check for updates » went with its updater: Aurora ships none
 * (Hugo #434), and its dead code is gone (C531 A, 3R-CODE-MORT-MAJ-DEBRANCHEES).
 */
@Injectable({ providedIn: 'root' })
export class AppMaintenanceService {
    private readonly router = inject(Router);

    openSettings(): Promise<boolean> {
        return this.router.navigateByUrl('/workspace/settings');
    }
}
