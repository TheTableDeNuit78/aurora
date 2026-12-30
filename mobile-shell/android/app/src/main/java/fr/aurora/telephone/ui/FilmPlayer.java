package fr.aurora.telephone.ui;

import android.graphics.Color;
import android.graphics.Rect;
import android.os.Build;
import android.view.SurfaceView;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebView;
import android.widget.FrameLayout;

import androidx.media3.common.util.UnstableApi;

import java.util.List;
import java.util.Map;

import fr.aurora.telephone.R;
import fr.aurora.telephone.decodertest.PhoneFilm;

/**
 * Films and channels played by Android under the page (APK-MOBILE.md, 4.19): {@link PhoneFilm} plays, its picture
 * is a window of its own BEHIND the page, exactly where the page has its {@code <video>}. The page is seen through
 * meanwhile, so its buttons, its menus and its subtitles stay above.
 */
@UnstableApi
final class FilmPlayer extends PhonePart {
    /** Made with the first film: the app starts without it. */
    private SurfaceView picture;
    private PhoneFilm film;
    /**
     * { x, y, w, h } of the picture in the page, in its own points; null: nowhere. With its edges cut to fill the
     * player, `whole` is where all of it goes: the screen cuts it, and around a small player the page hides it.
     */
    private Map<?, ?> place;
    private boolean small;
    private boolean hidden;
    private boolean calm;

    FilmPlayer(MainActivity app) {
        super(app);
    }

    /** `engine`: its name, then its details. `video` is {@link SmallWindow}'s: only read here. */
    @Override
    boolean onOrder(String order, List<?> args) {
        Object first = args.isEmpty() ? null : args.get(0);
        if (order.equals("video")) {
            place = first instanceof Map ? (Map<?, ?>) first : null;
            follow();
            return false;
        }
        if (order.equals("photo")) {
            photograph(first, args.size() > 1 && args.get(1) instanceof Map ? (Map<?, ?>) args.get(1) : null);
            return true;
        }
        if (!order.equals("engine")) return false;
        if (first instanceof String && args.size() > 1 && args.get(1) instanceof Map) {
            carryOut((String) first, (Map<?, ?>) args.get(1));
        } else if ("reset".equals(first)) {
            close(); // the page is read again: what it had asked for is void
        }
        return true;
    }

    private void carryOut(String name, Map<?, ?> said) {
        if (film == null) {
            if (!name.equals("open")) return;
            picture = new SurfaceView(app);
            spareLight();
            picture.setVisibility(View.GONE);
            // Under the page and a full-screen video alike.
            ((FrameLayout) app.findViewById(R.id.root)).addView(picture, 0, new FrameLayout.LayoutParams(0, 0));
            film = new PhoneFilm(app, picture, report -> app.tell("engine", report));
            if (hidden) film.hide();
        }
        film.order(name, said);
        seeThrough(film.isOpen());
        follow();
    }

    private void close() {
        if (film == null) return;
        film.close();
        seeThrough(false);
        follow();
    }

    private void seeThrough(boolean on) {
        WebView page = app.page();
        if (page != null) page.setBackgroundColor(on ? Color.TRANSPARENT : Color.BLACK);
    }

    /** The picture goes where the page has its video; alone in the small window, it fills it. */
    private void follow() {
        if (picture == null) return;
        boolean there = film.isOpen() && (small || place != null);
        picture.setVisibility(there ? View.VISIBLE : View.GONE);
        if (!there) return;
        FrameLayout.LayoutParams box = (FrameLayout.LayoutParams) picture.getLayoutParams();
        int left = 0;
        int top = 0;
        int width = ViewGroup.LayoutParams.MATCH_PARENT;
        int height = ViewGroup.LayoutParams.MATCH_PARENT;
        if (!small) {
            double scale = app.getResources().getDisplayMetrics().density;
            int[] page = pageCorner();
            left = page[0] + (int) Math.round(said("x") * scale);
            top = page[1] + (int) Math.round(said("y") * scale);
            width = (int) Math.round(said("w") * scale);
            height = (int) Math.round(said("h") * scale);
        }
        if (box.leftMargin == left && box.topMargin == top && box.width == width && box.height == height) return;
        box.leftMargin = left;
        box.topMargin = top;
        box.width = width;
        box.height = height;
        picture.setLayoutParams(box);
    }

    /** For the page to find the black bars of a film: the one played here, or what it shows itself at that place. */
    private void photograph(Object number, Map<?, ?> shares) {
        FilmPhoto.Taken taken = photo -> app.tell("photo", number, photo);
        if (shares != null) FilmPhoto.of(app.getWindow(), inWindow(shares), taken);
        else if (film != null && film.isOpen()) FilmPhoto.of(picture, taken);
        else taken.photo(null);
    }

    /** A place of the page, told in shares of it. */
    private Rect inWindow(Map<?, ?> shares) {
        View page = app.fullscreen() || app.page() == null ? app.findViewById(R.id.root) : app.page();
        int[] corner = new int[2];
        page.getLocationInWindow(corner);
        return new Rect(
            corner[0] + (int) Math.round(share(shares, "left") * page.getWidth()),
            corner[1] + (int) Math.round(share(shares, "top") * page.getHeight()),
            corner[0] + (int) Math.round(share(shares, "right") * page.getWidth()),
            corner[1] + (int) Math.round(share(shares, "bottom") * page.getHeight()));
    }

    private static double share(Map<?, ?> shares, String side) {
        Object value = shares.get(side);
        return value instanceof Number ? ((Number) value).doubleValue() : 0;
    }

    /** Clear of the camera, the page does not start at the corner of the screen; a full-screen video does. */
    private int[] pageCorner() {
        int[] page = new int[2];
        if (app.fullscreen() || app.page() == null) return page;
        int[] root = new int[2];
        app.page().getLocationInWindow(page);
        app.findViewById(R.id.root).getLocationInWindow(root);
        return new int[] {page[0] - root[0], page[1] - root[1]};
    }

    private double said(String name) {
        Object whole = place.get("whole");
        Object value = (whole instanceof Map ? (Map<?, ?>) whole : place).get(name);
        return value instanceof Number ? ((Number) value).doubleValue() : 0;
    }

    @Override
    void onCalm(boolean on) {
        calm = on;
        spareLight();
    }

    /** An HDR film lights the whole screen up: on a calm phone, no more than the page does. 0: as Android likes. */
    private void spareLight() {
        if (picture == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.VANILLA_ICE_CREAM) return;
        picture.setDesiredHdrHeadroom(calm ? 1 : 0);
    }

    @Override
    void onFullscreen(boolean on) {
        follow();
    }

    @Override
    void onSmallWindow(boolean on) {
        small = on;
        follow();
    }

    @Override
    void onStart() {
        hidden = false;
        if (film != null) film.show();
    }

    @Override
    void onStop() {
        hidden = true;
        if (film != null) film.hide();
    }

    /** Another page numbers its films from 1 again. */
    @Override
    void onPage(WebView page) {
        place = null;
        close();
    }

    @Override
    void onRendererGone(boolean crashed, boolean visible) {
        place = null;
        close();
    }

    @Override
    void onDestroy() {
        close();
    }
}
