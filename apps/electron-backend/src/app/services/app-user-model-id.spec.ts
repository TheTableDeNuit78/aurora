import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
    applyAppUserModelId,
    AURORA_APP_USER_MODEL_ID,
} from './app-user-model-id';

describe('applyAppUserModelId (4-15-B)', () => {
    it('is the id the installer gives Aurora’s shortcuts (win.appId)', () => {
        const builder = JSON.parse(
            readFileSync(
                resolve(__dirname, '../../../../../electron-builder.json'),
                'utf8'
            )
        );
        expect(AURORA_APP_USER_MODEL_ID).toBe(builder.win.appId);
    });

    it('sets it on Windows only', () => {
        const target = { setAppUserModelId: jest.fn() };

        expect(applyAppUserModelId(target, 'linux')).toBe(false);
        expect(applyAppUserModelId(target, 'darwin')).toBe(false);
        expect(target.setAppUserModelId).not.toHaveBeenCalled();

        expect(applyAppUserModelId(target, 'win32')).toBe(true);
        expect(target.setAppUserModelId).toHaveBeenCalledWith(
            'com.hugo.aurora'
        );
    });
});
