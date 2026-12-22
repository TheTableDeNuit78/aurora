// Keep Zone's fakeAsync helpers while preserving the Angular 21 test scheduler.
import 'zone.js';
import 'zone.js/testing';
import { setupZonelessTestEnv } from 'jest-preset-angular/setup-env/zoneless';
import { installDuplicateVideoJsQualityLevelsWarnFilter } from '@iptvnator/shared/testing';
import { installAuroraIconsInTests } from '@iptvnator/ui/icons/testing';

installDuplicateVideoJsQualityLevelsWarnFilter();

// C82 C: the app's icon registry in every TestBed, as app.config gives it.
installAuroraIconsInTests();

setupZonelessTestEnv({
    errorOnUnknownElements: true,
    errorOnUnknownProperties: true,
});
