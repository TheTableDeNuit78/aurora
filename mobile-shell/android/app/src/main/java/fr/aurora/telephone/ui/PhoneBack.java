package fr.aurora.telephone.ui;

import android.os.Bundle;

import androidx.activity.OnBackPressedCallback;

/** Back, by gesture or by button (APK-MOBILE.md, 3.8, 3.9). Android gives an app no key for it any more. */
final class PhoneBack extends PhonePart {
    PhoneBack(MainActivity app) {
        super(app);
    }

    @Override
    void onCreate(Bundle saved) {
        app.getOnBackPressedDispatcher().addCallback(app, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                back();
            }
        });
    }

    /** Out of the whole screen, else one page back; from the first one the app steps aside, still open. */
    private void back() {
        if (!app.pageReady()) app.moveTaskToBack(true);
        else if (app.fullscreen()) app.js("document.exitFullscreen()");
        else if (app.page().canGoBack()) app.page().goBack();
        else app.moveTaskToBack(true);
    }
}
