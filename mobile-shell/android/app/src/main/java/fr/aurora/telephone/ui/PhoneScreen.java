package fr.aurora.telephone.ui;

import android.content.pm.ActivityInfo;
import android.os.Bundle;
import android.view.WindowInsets;
import android.view.WindowInsetsController;

/** The screen: which way it stands, what Android shows around the page (APK-MOBILE.md, 3.7, 3.10, 3.32). */
final class PhoneScreen extends PhonePart {
    PhoneScreen(MainActivity app) {
        super(app);
    }

    @Override
    void onCreate(Bundle saved) {
        WindowInsetsController bars = app.getWindow().getInsetsController();
        if (bars == null) return;
        bars.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        bars.hide(WindowInsets.Type.systemBars());
    }

    /** Upright, as the manifest says; lying down for a video that takes the whole screen. */
    @Override
    void onFullscreen(boolean on) {
        app.setRequestedOrientation(on
            ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
            : ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
    }
}
