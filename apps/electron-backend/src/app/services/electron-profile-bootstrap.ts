import { app } from 'electron';
import {
    getElectronUserDataPath,
    IPTVNATOR_DATA_DIR_ENV,
} from '@iptvnator/shared/database/path-utils';
import { resolveAuroraProfile } from './aurora-profile';
import { keepCompiledCode } from './keep-compiled-code';
import { keepSeenImages } from './seen-images-cache';

// Aurora's own folders, before anything creates the data root.
const profile = resolveAuroraProfile(app.getPath('appData'));
if (!process.env[IPTVNATOR_DATA_DIR_ENV]?.trim())
    process.env[IPTVNATOR_DATA_DIR_ENV] = profile.dataRoot;

getElectronUserDataPath(); // E2E: creates <dir>/user-data, as before
app.setPath('userData', profile.userData);
keepSeenImages(app.commandLine, profile.userData);
keepCompiledCode(app.commandLine);

// DEFAUT-LOCALSTORAGE-FERMETURE-F3: what the page keeps by itself
// (`localStorage`: the titles he hid, his lists, a sort…) reaches the disk a
// second after it changes. Left alone, Chromium waits 5 s at least, and averages
// no more than a write a minute since the launch: an Aurora killed lost all that
// waited.
app.commandLine.appendSwitch('enable-aggressive-domstorage-flushing');
