package fr.aurora.telephone.ui;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.os.BatteryManager;
import android.os.PowerManager;

/**
 * The page made calmer while the phone is hot or short of battery (APK-MOBILE.md, 3.22). A page can know
 * neither: it is told `calm`, and only when that changes. Listened to only while the app can be seen.
 */
final class CalmMode extends PhonePart {
    private static final int LOW_BATTERY_PERCENT = 10;
    /** Android slows the phone down a little from here on; it does not show yet. */
    private static final int HOT = PowerManager.THERMAL_STATUS_MODERATE;

    private final BroadcastReceiver changes = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (Intent.ACTION_BATTERY_CHANGED.equals(intent.getAction())) lowBattery = isLow(intent);
            say();
        }
    };
    private final PowerManager.OnThermalStatusChangedListener heat = status -> {
        hot = status >= HOT;
        say();
    };
    private PowerManager power;
    private boolean lowBattery;
    private boolean hot;
    private boolean calm;

    CalmMode(MainActivity app) {
        super(app);
    }

    @Override
    void onStart() {
        power = app.getSystemService(PowerManager.class);
        IntentFilter wanted = new IntentFilter(Intent.ACTION_BATTERY_CHANGED);
        wanted.addAction(PowerManager.ACTION_POWER_SAVE_MODE_CHANGED);
        // Android keeps the last word on the battery, and gives it at once.
        Intent battery = app.registerReceiver(changes, wanted, Context.RECEIVER_NOT_EXPORTED);
        lowBattery = battery != null && isLow(battery);
        hot = power.getCurrentThermalStatus() >= HOT;
        power.addThermalStatusListener(heat);
        say();
    }

    @Override
    void onStop() {
        app.unregisterReceiver(changes);
        power.removeThermalStatusListener(heat);
    }

    /** A page just made knows nothing yet. */
    @Override
    void onPageReady() {
        if (calm) app.tell("calm", true);
    }

    /** Never while it charges. */
    private static boolean isLow(Intent battery) {
        int level = battery.getIntExtra(BatteryManager.EXTRA_LEVEL, -1);
        int scale = battery.getIntExtra(BatteryManager.EXTRA_SCALE, 100);
        boolean plugged = battery.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) != 0;
        return !plugged && level >= 0 && level * 100 <= LOW_BATTERY_PERCENT * scale;
    }

    private void say() {
        boolean now = lowBattery || hot || power.isPowerSaveMode();
        if (now == calm) return;
        calm = now;
        app.tell("calm", now);
        app.onCalm(now);
    }
}
