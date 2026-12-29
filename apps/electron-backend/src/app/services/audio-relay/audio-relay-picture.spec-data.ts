import { crc32, inflateSync } from 'node:zlib';

/**
 * Two tiny picture subtitle tracks (idea 17), as the bundled ffmpeg copies them
 * on the relay's pipes (`-c:s copy … -f nut`).
 */

/**
 * A Blu-ray's, on 1920 × 1080. At 0 s: a 4 × 2 object at 100,50, and at 106,51
 * the 3 × 2 middle of a 6 × 3 one, sent in two pieces. At 2 s: the same, its
 * white half clear — only the palette is sent again. At 3 s: nothing.
 */
export const BLURAY_NUT = Buffer.from(
    'bnV0L211bHRpbWVkaWEgY29udGFpbmVyAE5NelYfXwStSAMBgf9/AQGD9ADAAAYAAAAAAAGgAAIBASgBACkAIQEBIAIBgXnAAAYAAAAAAAEGAwAAAQQAAAG2Av/6Av/7Av/8Av/9xikglE5TEUBb8vnbEwACBFBHU1MADoP0AAAAAEo/CQpOSatotZa6eAkAAAAAAAAAAABOSatotZa6eCYBAAAAAQhEVVJBVElPTgISMDA6MDA6MDUuMDAwMDAwMDAwTtR4N05L5K3uykVpBgAAAAAAAAMAgQYWACMHgAQ4EAAAgAAAAgAAAAAAZAAyAAEAgABqADMAAQAAAAMAAhcACgEAAGQAMgDIADwUAAwAAAHrgID/AtKSEP8VABcAAADAAAAQAAQAAgEBAQEAAAEAAgEAABUAEgABAIAAABYABgADAQIBAgECABUADwABAEAAAIYCAAAAhgEAAIAAAAFpiOgAMz+zF8QWACMHgAQ4EAABAIAAAgAAAAAAZAAyAAEAgABqADMAAQAAAAMAAhQABwABAeuAgICAAAADjNwAHhYACweABDgQAAIAAAAAFwAKAQAAZAAyAMgAPIAAAE5Y3WcvI+ZOEovcAAEMAwAAAAAAAAAbMZ5Ybw==',
    'base64'
);

/** A DVD's, on 720 × 576: from 0 s, for 1.5 s, a 10 × 5 block at 60,480. */
export const DVD_NUT = Buffer.from(
    'bnV0L211bHRpbWVkaWEgY29udGFpbmVyAE5NelYfXwStSAMBgf9/AQGD9ADAAAYAAAAAAAGgAAIBASgBACkAIQEBIAIBgXnAAAYAAAAAAAEGAwAAAQQAAAG2Av/6Av/7Av/8Av/9xikglE5TEUBb8vnbgSoAAgREVkRTAA6D9AAAAIEWc2l6ZTogNzIweDU3NgpwYWxldHRlOiAwMDAwMDAsIGZmZmZmZiwgZmZkODAwLCAxMDEwMTAsIDgwODA4MCwgODA4MDgwLCA4MDgwODAsIDgwODA4MCwgODA4MDgwLCA4MDgwODAsIDgwODA4MCwgODA4MDgwLCA4MDgwODAsIDgwODA4MCwgODA4MDgwLCA4MDgwODAK9SZmwU5Jq2i1lrp4CQAAAAAAAAAAAE5Jq2i1lrp4SgEAAAADClgtTGFuZ3VhZ2UCAmVuCERVUkFUSU9OAhIwMDowMDowMi4wMDAwMDAwMDALRGlzcG9zaXRpb24CB2RlZmF1bHTjTnH6Tkvkre7KRWkGAAAAAAAAAwAqACoACysTkTArKysAAAAjAQMyEAT/8AUDwEUeAeQGAAQACf8AhAAjAv//TljdZy8j5k4QAAEYAwAAAAAAAAAZvTfRoA==',
    'base64'
);

/**
 * What a PNG shows, a string per line: each point as red, green, blue and
 * alpha, `.` where nothing shows. Throws when a checksum is wrong.
 */
export function pngLines(png: Buffer | null): string[] {
    const chunks = new Map<string, Buffer>();
    for (let at = 8; png && at < png.length;) {
        const end = at + 8 + png.readUInt32BE(at);
        if (png.readUInt32BE(end) !== crc32(png.subarray(at + 4, end)))
            throw new Error('png: checksum');
        chunks.set(
            png.toString('latin1', at + 4, at + 8),
            png.subarray(at + 8, end)
        );
        at = end + 4;
    }
    const chunk = (type: string) => chunks.get(type) ?? Buffer.alloc(0);
    const head = chunk('IHDR');
    if (head.length !== 13) throw new Error('png: no picture');
    const width = head.readUInt32BE(0);
    const colours = chunk('PLTE');
    const alphas = chunk('tRNS');
    const lines = inflateSync(chunk('IDAT'));
    return Array.from({ length: head.readUInt32BE(4) }, (_line, y) =>
        Array.from({ length: width }, (_point, x) => {
            // Each line starts with its filter: 0, none.
            const value = lines[y * (width + 1) + 1 + x];
            if (alphas[value] === 0) return '.';
            return (
                colours.toString('hex', value * 3, value * 3 + 3) +
                alphas.toString('hex', value, value + 1)
            );
        }).join(' ')
    );
}
