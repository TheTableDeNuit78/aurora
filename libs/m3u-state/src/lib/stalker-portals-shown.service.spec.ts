import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Store } from '@ngrx/store';
import { SettingsStore } from '@iptvnator/services';
import { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { M3uPlaylistsShownService } from './m3u-playlists-shown.service';
import { selectAllPlaylistsMeta } from './selectors';
import { StalkerPortalsShownService } from './stalker-portals-shown.service';

/**
 * C546 D: one answer for every screen that shows Stalker where an account
 * is added — the setting, or a Stalker account already there. M3U's answer,
 * `M3uPlaylistsShownService` (#3309), is built the same and checked last.
 */
describe('StalkerPortalsShownService', () => {
    const portal = {
        _id: 'portal',
        macAddress: '00:1A:79:00:00:01',
    } as PlaylistMeta;
    const xtream = {
        _id: 'xtream',
        serverUrl: 'http://xtream.test',
    } as PlaylistMeta;

    function setup(setting: boolean | undefined, metas: PlaylistMeta[]) {
        const showStalkerPortals = signal(setting);
        const showM3uPlaylists = signal(setting);
        const playlists = signal(metas);
        const selectSignal = jest.fn(() => playlists);
        TestBed.configureTestingModule({
            providers: [
                { provide: Store, useValue: { selectSignal } },
                {
                    provide: SettingsStore,
                    useValue: { showStalkerPortals, showM3uPlaylists },
                },
            ],
        });
        const service = TestBed.inject(StalkerPortalsShownService);
        return {
            service,
            showStalkerPortals,
            showM3uPlaylists,
            playlists,
            selectSignal,
        };
    }

    afterEach(() => TestBed.resetTestingModule());

    it('reads the playlists through selectAllPlaylistsMeta', () => {
        const { selectSignal } = setup(false, []);

        expect(selectSignal).toHaveBeenCalledWith(selectAllPlaylistsMeta);
    });

    it('hides Stalker by default, with no portal', () => {
        const { service } = setup(false, [xtream]);

        expect(service.shown()).toBe(false);
    });

    it('hides Stalker when the setting was never saved', () => {
        const { service } = setup(undefined, []);

        expect(service.shown()).toBe(false);
    });

    it('shows Stalker as soon as the setting is switched on', () => {
        const { service, showStalkerPortals } = setup(false, [xtream]);
        expect(service.shown()).toBe(false);

        showStalkerPortals.set(true);

        expect(service.shown()).toBe(true);
    });

    it('keeps Stalker shown, setting off, while a portal is there', () => {
        const { service, playlists } = setup(false, [xtream]);

        playlists.set([xtream, portal]);
        expect(service.shown()).toBe(true);

        playlists.set([xtream]);
        expect(service.shown()).toBe(false);
    });

    it('answers for M3U by its own setting, or a playlist already there (#3309)', () => {
        const list = {
            _id: 'list',
            url: 'http://list.test/a.m3u',
        } as PlaylistMeta;
        const { showStalkerPortals, showM3uPlaylists, playlists } = setup(
            undefined,
            [xtream, portal]
        );
        const { shown } = TestBed.inject(M3uPlaylistsShownService);

        expect(shown()).toBe(false);
        showStalkerPortals.set(true);
        expect(shown()).toBe(false);
        showM3uPlaylists.set(true);
        expect(shown()).toBe(true);
        showM3uPlaylists.set(false);
        expect(shown()).toBe(false);
        // A playlist he has is never hidden, the setting off.
        playlists.set([xtream, list]);
        expect(shown()).toBe(true);
        playlists.set([xtream]);
        expect(shown()).toBe(false);
    });
});
