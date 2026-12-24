/** By its first bytes: a provider's web page answers 200 too. */
export function isPicture(bytes: Buffer): boolean {
    const text = (from: number, to: number) =>
        bytes.toString('latin1', from, to);
    return (
        text(0, 3) === '\xff\xd8\xff' ||
        text(0, 4) === '\x89PNG' ||
        text(0, 4) === 'GIF8' ||
        (text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP') ||
        (text(4, 8) === 'ftyp' && /^avi[fs]$/.test(text(8, 12)))
    );
}
