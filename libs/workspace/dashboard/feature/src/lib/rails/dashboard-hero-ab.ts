/** THROWAWAY (window 4, Dec 25): never on master. The way being measured, read at each visit. */
const read = (key: string): string => {
    try {
        return localStorage.getItem(`ab-vitrine-${key}`) ?? '';
    } catch {
        return '';
    }
};
/** V0, V1, V2 or V3; V3 when nothing is said. */
export const vitrineWay = (): string => read('facon') || 'V3';
/** The server of the made-up wide images; none: TMDB's, as ever. */
export const vitrineImages = (): string => read('images');
export const vitrinePixels = (): number => Number(read('pixels'));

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

/** V2: the first titles' images, held decoded by a reference; two at most. */
const held = new Map<string, HTMLImageElement>();
export const vitrineHeld = (): string[] => [...held.keys()];
export function holdVitrine(url: string): void {
    const image = held.get(url) ?? new Image();
    if (!image.src) {
        image.decoding = 'async';
        image.src = url;
        void image.decode().catch(() => undefined);
    }
    held.delete(url);
    held.set(url, image);
    for (const oldest of held.keys()) {
        if (held.size <= 2) break;
        held.delete(oldest);
    }
}
