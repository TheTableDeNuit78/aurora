import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { PlaylistsService, SettingsStore } from '@iptvnator/services';
import {
    type BarScreenKey,
    normalizeBarOrder,
    StartupBehavior,
} from '@iptvnator/shared/interfaces';
import { parseWorkspaceShellRoute } from './navigation/workspace-shell-route.utils';
import { LAST_RESTORABLE_ROUTE_STORAGE_KEY } from './startup-bar';

/** Home, the first view: always there (Hugo, 30 Dec 2026, #3332). */
const HOME_PATH = '/workspace/dashboard';

@Injectable({ providedIn: 'root' })
export class WorkspaceStartupPreferencesService {
    private readonly settingsStore = inject(SettingsStore);
    private readonly playlistsService = inject(PlaylistsService);

    async resolveInitialWorkspacePath(): Promise<string> {
        await this.settingsStore.loadSettings();

        if (this.startupBehavior() !== StartupBehavior.RestoreLastView) {
            return HOME_PATH;
        }

        return (await this.getValidatedLastRestorablePath()) ?? HOME_PATH;
    }

    /** The top bar's order (idea 4, 4-20), as saved; read by the bar. */
    barOrder(): BarScreenKey[] {
        return normalizeBarOrder(this.settingsStore.barOrder?.());
    }

    startupBehavior(): StartupBehavior {
        return (
            this.settingsStore.startupBehavior?.() ?? StartupBehavior.FirstView
        );
    }

    persistLastRestorablePath(url: string): void {
        const canonicalPath = this.getRestorablePath(url);
        if (!canonicalPath) {
            return;
        }

        try {
            localStorage.setItem(
                LAST_RESTORABLE_ROUTE_STORAGE_KEY,
                canonicalPath
            );
        } catch {
            // Ignore storage write failures.
        }
    }

    getRestorablePath(url: string): string | null {
        const [path] = url.split('?');
        if (path === '/workspace' || path === '/workspace/') {
            return null;
        }

        const route = parseWorkspaceShellRoute(url);

        switch (route.kind) {
            case 'dashboard':
                return '/workspace/dashboard';
            case 'downloads':
                return '/workspace/downloads';
            case 'global-favorites':
                return '/workspace/global-favorites';
            case 'global-recent':
                return '/workspace/global-recent';
            case 'sources':
                return '/workspace/sources';
            case 'portal':
                if (!route.context || !route.section) {
                    return null;
                }

                return [
                    '/workspace',
                    route.context.provider,
                    route.context.playlistId,
                    route.section,
                ].join('/');
            default:
                return null;
        }
    }

    private async getValidatedLastRestorablePath(): Promise<string | null> {
        const storedPath = this.readLastRestorablePath();
        if (!storedPath) {
            return null;
        }

        const canonicalPath = this.getRestorablePath(storedPath);
        if (!canonicalPath) {
            return null;
        }

        const route = parseWorkspaceShellRoute(canonicalPath);
        if (route.kind !== 'portal' || !route.context) {
            return canonicalPath;
        }

        try {
            const playlists = await firstValueFrom(
                this.playlistsService.getAllPlaylists()
            );

            return playlists.some(
                (playlist) => playlist._id === route.context?.playlistId
            )
                ? canonicalPath
                : HOME_PATH;
        } catch {
            return HOME_PATH;
        }
    }

    private readLastRestorablePath(): string | null {
        try {
            const value = localStorage.getItem(
                LAST_RESTORABLE_ROUTE_STORAGE_KEY
            );
            return value && value.trim().length > 0 ? value : null;
        } catch {
            return null;
        }
    }
}
