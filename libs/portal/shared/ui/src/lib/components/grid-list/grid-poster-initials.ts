/**
 * A Films card whose poster has not painted yet, or has none: the old
 * Aurora's avatar (`common.tsx:545-570`, `PosterFallback`; `films.md:665-669`)
 * — two letters of the title on a colour of its own, so a card is never an
 * empty frame (its D84) and two posterless films do not look alike.
 * IPTVnator drew the same grey `default-poster.png` on each of them.
 *
 * The letters and the colour live with the sheet's head
 * (`@iptvnator/ui/components`, `posterInitials`), which draws the same
 * avatar: one source, so a card's poster lands on the same one. This lib
 * depends on that one, never the other way round.
 */
export {
    posterHue,
    posterInitials as gridPosterInitials,
    type PosterInitials as GridPosterInitials,
} from '@iptvnator/ui/components';
