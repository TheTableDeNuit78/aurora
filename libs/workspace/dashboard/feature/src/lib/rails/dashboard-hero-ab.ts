/** THROWAWAY (window 5, Dec 25): never on master. The way being measured, read at each visit. */
const read = (key: string): string => {
    try {
        return localStorage.getItem(`ab-vitrine-${key}`) ?? '';
    } catch {
        return '';
    }
};
/** V0 or V1; V1 when nothing is said. */
export const vitrineWay = (): string => read('facon') || 'V1';
/** The server of the made-up wide images; none: TMDB's, as ever. */
export const vitrineImages = (): string => read('images');
export const vitrinePixels = (): number => Number(read('pixels'));
/** For a photograph only: how long each decoded image is held back. */
export const vitrineHeldBack = (): number => Number(read('retenir'));

export function noteVitrine(what: string, url: string, start: number): void {
    const page = window as unknown as {
        __vitrine?: [string, string, number, number][];
    };
    (page.__vitrine ??= []).push([
        what,
        url.slice(url.lastIndexOf('/') + 1),
        start,
        performance.now() - start,
    ]);
}
