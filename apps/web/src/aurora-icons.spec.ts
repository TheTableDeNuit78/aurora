import { createHash } from 'crypto';
import { readdirSync, readFileSync } from 'fs';
import { resolve } from 'path';

/**
 * Aurora's logo everywhere the app shows one (Hugo, 16 Nov 2026: « pareil
 * pour le logo […] quand il sera sur le bureau et dans en mode réduit »):
 * the installer (icon.png), the size set, the window and
 * the notification area (favicon.ico), the web app and the About card.
 * github-light.png and twitter-light.png are social-network glyphs, not a logo.
 */
describe('Aurora icons', () => {
    // Anchor on the Nx workspace root (Jest runs from there).
    const icons = resolve(process.cwd(), 'apps/web/src/assets/icons');
    const read = (file: string) => readFileSync(resolve(icons, file));
    const sha256 = (data: Buffer) =>
        createHash('sha256').update(data).digest('hex');
    const pngSize = (data: Buffer) => {
        expect(data.subarray(1, 4).toString('latin1')).toBe('PNG');
        return [data.readUInt32BE(16), data.readUInt32BE(20)];
    };

    /** IPTVnator's artwork as of 80ede5eac, the last commit that shipped it. */
    const IPTVNATOR_SHA256 = new Set([
        '3e7d5695c396dc6c8b7a000c8b32a24cf6d7e81f311dd6592184dd7cf451df04',
        '18af316efaa7fb5f72da1b8bcc95a2afcbe5505dade1875318b75d94a5c6aad3',
        '21602b96ada661fdfa915e138aaa1000dafa381aa6976827c544b3a6433453e8',
        '428dc3379becfce3c627c2fa7bc4ec2f6d6532a125cabf525f97e36ae8de43fe',
        'ea2b4ca32220729f032f25e0e635097fcb0f551b76289526f0f855810d9fa994',
        '501ddf0394f5d6d9423c40e477aa6af72fa6ca651510fd7bf1335222f34cafbc',
        '9fa3d539fcb77397cccf392917016a07312bc175ba274785482a8ff03cc6b282',
        '6b0edb031b5f3abc0de653527655b7ba7706a9ef6e6d6c927cc5f9604c1a2736',
        '8cff0d1490a61039fbf9e50ecb58c847069f375223d2b2b3525107516f5128b4',
        '95515a43d7e82fa85a138f6b19ccfeb48c1fdb7aa00fe97998e76f7cefe9bb0c',
        'feb8a5633e63bbdb25ae9e3c6ee6d92b2fea373e0657327bc009009136f6fbd2',
        'c2274810d2c0b88ef03e3570c3997f46b48ae530ba2b5b375fa2d61f0ec87f65',
        'f1cceae1b01d004330d31eb50a4c4d692b0f5fc62686e1080e407bba362a1aaf',
        'c34a8a4df908f36109737e71692cbb9a39b6e9a823e763ad82ebc00afec920ad',
        'eca227d183a4eb6197497a5408f1a8c5e60fbea27e9d6dd58938bce138236cb6',
        'd25bd5e189f6d9a5b0433dccc8ab8706e71fc41a2e69f7ec6e5a6bd367e11c65',
    ]);
    const SOCIAL_GLYPHS = ['github-light.png', 'twitter-light.png'];

    it('ships no IPTVnator artwork', () => {
        const logos = readdirSync(icons).filter(
            (file) => !SOCIAL_GLYPHS.includes(file)
        );
        expect(logos.length).toBe(17);
        expect(
            logos.filter((file) => IPTVNATOR_SHA256.has(sha256(read(file))))
        ).toEqual([]);
    });

    it('keeps every PNG at the size its name and its users expect', () => {
        const expected: Record<string, number> = {
            'icon-16.png': 16,
            'icon-32.png': 32,
            'icon-48.png': 48,
            'icon-64.png': 64,
            'icon-128.png': 128,
            'icon-1024.png': 1024,
            // electron-builder: Windows converts icon.png, which must be 256+.
            'icon.png': 256,
            'favicon.png': 256,
            'favicon.256x256.png': 256,
            'icon-tv-256.png': 256,
            'favicon.512x512.png': 512,
            'apple-touch-icon.png': 180,
            'android-chrome-192x192.png': 192,
            'android-chrome-512x512.png': 512,
            'android-chrome-maskable-192x192.png': 192,
            'android-chrome-maskable-512x512.png': 512,
        };
        for (const [file, size] of Object.entries(expected)) {
            expect({ file, size: pngSize(read(file)) }).toEqual({
                file,
                size: [size, size],
            });
        }
    });

    it('gives Windows every size from 16 to 256 px in favicon.ico', () => {
        const ico = read('favicon.ico');
        expect(ico.readUInt16LE(2)).toBe(1); // an icon, not a cursor
        const count = ico.readUInt16LE(4);
        const sizes = Array.from(
            { length: count },
            (_, index) => ico[6 + index * 16] || 256
        );
        expect(sizes).toEqual([16, 24, 32, 48, 64, 128, 256]);
    });

    it('ships no macOS icon bundle: Aurora is built for Windows only (C571)', () => {
        expect(
            readdirSync(icons).filter((file) => file.endsWith('.icns'))
        ).toEqual([]);
    });
});
