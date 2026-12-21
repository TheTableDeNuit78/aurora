import { on } from '@ngrx/store';
import { Channel, withoutRadioStations } from '@iptvnator/shared/interfaces';
import { ChannelActions } from '../actions';
import { PlaylistState } from '../state';

export const channelReducers = [
    on(ChannelActions.setChannelsLoading, (state, action): PlaylistState => {
        return {
            ...state,
            channelsLoading: action.loading,
        };
    }),
    on(ChannelActions.clearChannels, (state): PlaylistState => {
        return {
            ...state,
            channels: [],
        };
    }),
    on(
        ChannelActions.setActiveChannelSuccess,
        (state, action): PlaylistState => {
            const { channel } = action;
            return {
                ...state,
                active: { ...channel, epgParams: '' } as Channel,
                activePlaybackUrl: null,
                activeEpgProgram: undefined,
            };
        }
    ),
    on(ChannelActions.resetActiveChannel, (state): PlaylistState => {
        return {
            ...state,
            active: undefined,
            activePlaybackUrl: null,
            activeEpgProgram: undefined,
        };
    }),
    on(ChannelActions.setChannels, (state, action): PlaylistState => {
        return {
            ...state,
            channelsLoading: false,
            // A list stored before Aurora dropped the radio (Hugo, 17 Nov
            // 2026 at 03:16) still holds its stations: they never get in.
            channels: withoutRadioStations(action.channels),
        };
    }),
];
