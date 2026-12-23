import type { TmdbDetails } from './tmdb.types';

/** Best YouTube trailer key: official trailer > any trailer > teaser */
export function pickTrailerKey(details: Pick<TmdbDetails, 'videos'>): string {
    const videos = (details.videos?.results ?? []).filter(
        (video) => video.site === 'YouTube' && Boolean(video.key)
    );
    const best =
        videos.find((video) => video.type === 'Trailer' && video.official) ??
        videos.find((video) => video.type === 'Trailer') ??
        videos.find((video) => video.type === 'Teaser');
    return best?.key ?? '';
}
