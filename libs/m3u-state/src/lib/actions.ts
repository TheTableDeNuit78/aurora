import { createActionGroup, emptyProps, props } from '@ngrx/store';
import {
    Channel,
    EpgProgram,
    Playlist,
    PlaylistMeta,
    PlaylistMetaUpdate,
} from '@iptvnator/shared/interfaces';

export const PlaylistActions = createActionGroup({
    source: 'Playlists',
    events: {
        'Load Playlists': emptyProps(),
        'Load Shared Playlists': emptyProps(),
        /** A local projection is already persisted; this only rehydrates the open view. */
        'Hydrate Shared Playlist': props<{
            playlist: Playlist;
            playlistId: string;
        }>(),
        'Load Playlists Success': props<{
            playlists: PlaylistMeta[];
            authoritative?: boolean;
        }>(),
        'Load Playlists Failure': emptyProps(),
        'Add Playlist': props<{
            playlist: Playlist;
            /**
             * Set by the welcome only (C353 a): once written, the add opens
             * the Accueil instead of the playlist.
             */
            landing?: 'dashboard';
        }>(),
        'Add Many Playlists': props<{ playlists: Playlist[] }>(),
        'Playlist Removal Committed': props<{ playlistId: string }>(),
        'Update Playlist Meta': props<{
            playlist: PlaylistMetaUpdate;
            /**
             * False when an awaited owner already persisted this exact
             * update and the action only synchronizes NgRx state.
             */
            persist?: boolean;
        }>(),
        'Update Playlist': props<{
            /**
             * Instrumentation-only; stripped before the DB invoke.
             * Never enters the DB worker payload or persisted playlist data.
             */
            operationId?: string;
            playlist: Playlist;
            playlistId: string;
            refreshEpg?: boolean;
        }>(),
        'Update Many Playlists': props<{ playlists: Playlist[] }>(),
        'Parse Playlist': props<{
            autoImportEpg?: boolean;
            uploadType: 'FILE' | 'URL' | 'TEXT';
            playlist: string;
            title: string;
            path?: string;
        }>(),
        'Set Active Playlist': props<{ playlistId: string }>(),
        'Update Playlist Positions': props<{
            positionUpdates: { id: string; changes: { position: number } }[];
        }>(),
        'Remove All Playlists': emptyProps(),
        'Handle Adding Playlist By Url': props<{
            isTemporary: boolean;
            playlist: Playlist;
            /** As on 'Add Playlist': the welcome's list opens the Accueil. */
            landing?: 'dashboard';
        }>(),
    },
});

export const ChannelActions = createActionGroup({
    source: 'Channels',
    events: {
        'Set Channels Loading': props<{ loading: boolean }>(),
        'Set Channels': props<{ channels: Channel[] }>(),
        /** Those of another playlist, dropped before this one's are read. */
        'Clear Channels': emptyProps(),
        'Set Active Channel': props<{
            channel: Channel;
            startPlayback?: boolean;
        }>(),
        'Set Active Channel Success': props<{ channel: Channel }>(),
        'Reset Active Channel': emptyProps(),
        'Set Adjacent Channel As Active': props<{
            direction: 'next' | 'previous';
        }>(),
    },
});

export const EpgActions = createActionGroup({
    source: 'EPG',
    events: {
        'Set Active Epg Program': props<{ program: EpgProgram }>(),
        'Set Active Playback Url': props<{
            playbackUrl: string;
            program?: EpgProgram;
        }>(),
        'Set Current Epg Program': props<{ program: EpgProgram }>(),
        'Reset Active Epg Program': emptyProps(),
        'Return To Live Playback': emptyProps(),
    },
});

export const FavoritesActions = createActionGroup({
    source: 'Favorites',
    events: {
        'Update Favorites': props<{ channel: Channel }>(),
        'Set Favorites': props<{ channelIds: string[] }>(),
        'Hydrate Favorites': props<{ channelIds: string[] }>(),
    },
});
