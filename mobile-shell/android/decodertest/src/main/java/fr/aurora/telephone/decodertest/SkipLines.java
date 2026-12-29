package fr.aurora.telephone.decodertest;

import android.content.Context;

import fr.aurora.telephone.backend.Skips;

import java.util.Locale;

/** The skips of a film in words, a line each: « 2:05 — réseau : 3,2 s d’attente ». */
final class SkipLines {

    /** Under a tenth, « 0,0 s » would say nothing. */
    private static final long TOLD_MS = 100;

    private final Context context;
    private final Skips skips;
    private int writtenAt = -1;
    private String written;

    SkipLines(Context context, Skips skips) {
        this.context = context;
        this.skips = skips;
    }

    /** Asked every second: written again only when there is more to say. */
    String all() {
        int changes = skips.changes();
        if (changes == writtenAt) return written;
        writtenAt = changes;
        written = write();
        return written;
    }

    private String write() {
        StringBuilder out = new StringBuilder();
        boolean skipped = false;
        for (Skips.Line line : skips.lines()) {
            skipped |= line.kind != Skips.Kind.ASKED && line.kind != Skips.Kind.RETURN;
            out.append('\n').append(line(line));
        }
        if (skips.more() > 0) out.append('\n').append(context.getString(R.string.decodertest_more_skips, skips.more()));
        return context.getString(skipped ? R.string.decodertest_skips : R.string.decodertest_no_skip) + out;
    }

    private String line(Skips.Line line) {
        StringBuilder out = new StringBuilder(time(line.at)).append(" — ").append(what(line));
        if (line.times > 1) out.append(", ").append(context.getString(R.string.decodertest_times, line.times));
        if (line.times > 1 || line.kind == Skips.Kind.ASKED || line.kind == Skips.Kind.LEAP) {
            out.append(", ").append(context.getString(R.string.decodertest_until, time(line.until)));
        }
        if (line.settingOff) out.append(", ").append(context.getString(R.string.decodertest_setting_off));
        if (line.after != null) {
            String cause = context.getString(cause(line.after));
            out.append(", ").append(line.afterMs < TOLD_MS ? context.getString(R.string.decodertest_just_after, cause)
                : context.getString(R.string.decodertest_after, lasting(line.afterMs), cause));
        }
        return out.toString();
    }

    private String what(Skips.Line line) {
        switch (line.kind) {
            case PICTURE:
                String stayed = line.lasts < TOLD_MS ? "" : context.getString(R.string.decodertest_stayed, lasting(line.lasts));
                if (line.lost == 0) return stayed;
                return context.getString(R.string.decodertest_lost_pictures, line.lost) + (stayed.isEmpty() ? "" : ", " + stayed);
            case EMPTY:
                return context.getString(R.string.decodertest_empty, lasting(line.lasts));
            case LEAP:
                return context.getString(R.string.decodertest_leap);
            case SOUND_MOVED:
                return context.getString(R.string.decodertest_sound_moved, lasting(line.lasts));
            case SOUND_MISSING:
                return context.getString(R.string.decodertest_sound_missing, lasting(line.lasts));
            case NETWORK:
                return context.getString(R.string.decodertest_network, lasting(line.lasts));
            case PLAYER:
                return context.getString(R.string.decodertest_player_waited, lasting(line.lasts));
            case ASKED:
                return context.getString(R.string.decodertest_asked);
            case RETURN:
                return context.getString(R.string.decodertest_return, lasting(line.lasts));
            default:
                return context.getString(R.string.decodertest_stopped_there, line.why);
        }
    }

    private static int cause(Skips.Kind kind) {
        switch (kind) {
            case SOUND_MOVED:
                return R.string.decodertest_after_sound_moved;
            case SOUND_MISSING:
                return R.string.decodertest_after_sound_missing;
            case NETWORK:
                return R.string.decodertest_after_network;
            case PLAYER:
                return R.string.decodertest_after_player;
            case ASKED:
                return R.string.decodertest_after_asked;
            case RETURN:
                return R.string.decodertest_after_return;
            default:
                return R.string.decodertest_after_stop;
        }
    }

    /** 1:02, 1:02:03. */
    static String time(long ms) {
        long seconds = Math.max(0, ms) / 1000;
        long minutes = seconds / 60;
        return minutes < 60 ? String.format(Locale.FRENCH, "%d:%02d", minutes, seconds % 60)
            : String.format(Locale.FRENCH, "%d:%02d:%02d", minutes / 60, minutes % 60, seconds % 60);
    }

    /** 3,2 s, then 3 min 20 s. */
    private String lasting(long ms) {
        if (ms < 60_000) return context.getString(R.string.decodertest_seconds, String.format(Locale.FRENCH, "%.1f", ms / 1000.0));
        return context.getString(R.string.decodertest_minutes, ms / 60_000, ms / 1000 % 60);
    }
}
