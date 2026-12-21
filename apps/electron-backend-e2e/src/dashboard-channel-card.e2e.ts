import { toggleFavoriteForChannel } from './dashboard-e2e-flows';
import {
    closeElectronApp,
    expect,
    goToDashboard,
    importM3uPlaylistFromNativeDialog,
    launchElectronApp,
    test,
    waitForM3uCatalog,
    writeTemporaryM3uFile,
} from './electron-test-fixtures';

// The old Aurora's channel card (`.chaineCard`, `notes/ecrans-ancien/accueil.md`):
// `flex: 0 0 224px` with a 12px / 14px padding, under `* { box-sizing:
// border-box }` — 224px in all, padding included. Seen in the exe on 21 Nov
// 2026 at 18:35: 252px (224 + 2 × 14), the cards of « En direct » and
// « Chaînes favorites » 28px wider than the old ones.
const railId = 'dashboard-live-favorites-rail';

test.describe('Dashboard channel card', () => {
    test('@dashboard @electron draws a channel card 224px wide in all, as the old Aurora did', async ({
        dataDir,
    }) => {
        const app = await launchElectronApp(dataDir);

        try {
            const names = ['Card Width Channel 1', 'Card Width Channel 2'];
            const filePath = writeTemporaryM3uFile(
                dataDir,
                'channel-card-width.m3u',
                names.map((name, index) => ({
                    groupTitle: 'News',
                    name,
                    url: `https://streams.example.test/card-${index + 1}.m3u8`,
                }))
            );
            await importM3uPlaylistFromNativeDialog(app, filePath);
            await waitForM3uCatalog(app.mainWindow);
            for (const name of names) {
                await toggleFavoriteForChannel(app.mainWindow, name);
            }

            await goToDashboard(app.mainWindow);
            const cards = app.mainWindow
                .getByTestId(railId)
                .locator(`[data-test-id="${railId}-card"]`);
            await expect(cards).toHaveCount(names.length, { timeout: 20_000 });

            const box = await cards.first().evaluate((card) => {
                const edges = () => {
                    const r = card.getBoundingClientRect();
                    const text = (
                        card.querySelector('.rail__channel-meta') as HTMLElement
                    ).getBoundingClientRect();
                    return { r, text };
                };
                const plain = edges();
                const next = (
                    card.nextElementSibling as HTMLElement
                ).getBoundingClientRect();
                const logo = (
                    card.querySelector('.rail__channel-logo') as HTMLElement
                ).getBoundingClientRect();
                // A recently watched channel carries a ⋮ (30px, 4px from the
                // right edge): the same card, with its actions.
                card.classList.add('rail__card--has-actions');
                const withActions = edges();
                card.classList.remove('rail__card--has-actions');
                return {
                    width: plain.r.width,
                    gap: next.left - plain.r.right,
                    logo: logo.width,
                    textLeft: plain.text.left - plain.r.left,
                    textRight: plain.r.right - plain.text.right,
                    textRightWithActions:
                        withActions.r.right - withActions.text.right,
                };
            });

            expect(box).toEqual({
                width: 224,
                gap: 18,
                logo: 40,
                // 14px of padding, the 40px logo, then 12px.
                textLeft: 14 + 40 + 12,
                // The padding alone; with the ⋮, its 4px + 30px and no more.
                textRight: 14,
                textRightWithActions: 4 + 30,
            });
        } finally {
            await closeElectronApp(app);
        }
    });
});
