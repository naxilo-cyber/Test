package app.sololevelling.runner;

import android.app.Activity;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Insets;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup.LayoutParams;
import android.view.ViewTreeObserver;
import android.view.WindowInsets;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.window.OnBackInvokedCallback;
import android.window.OnBackInvokedDispatcher;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.Collections;
import java.util.Locale;

/** The app's only screen: a page from the app's own files that fills the phone from edge to edge. */
public final class MainActivity extends Activity {
    private static final int GROUND = 0xFF040916;
    private static final long LONGEST_SPLASH_MS = 1500;
    // Larger text than this no longer fits beside the numbers.
    private static final float MOST_TEXT = 1.3f, LEAST_TEXT = 0.85f;

    private Bridge bridge;
    private WebView web;
    private Back back;
    private boolean pageWantsBack, ready;

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        bridge = new Bridge(this);
        bridge.text = textSize(getResources().getConfiguration());
        // A screen brought back from the list of recent apps still carries the link that once opened it.
        boolean old = saved != null || (getIntent().getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0;
        if (!old) keepLink(getIntent());
        if (Build.VERSION.SDK_INT >= 33) back = new Back(this);

        web = new WebView(this);
        web.setBackgroundColor(GROUND);
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        settle(web.getSettings());
        web.setWebViewClient(new Client());
        web.addJavascriptInterface(bridge, "App");

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(GROUND);
        root.addView(web, new FrameLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT));
        root.setOnApplyWindowInsetsListener(this::fit);
        setContentView(root);
        fillScreen();
        holdSplash(root);
        web.loadUrl(Pages.START);
    }

    private static void settle(WebSettings s) {
        s.setJavaScriptEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setGeolocationEnabled(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setSupportZoom(false);
        // The page follows the phone's text size by itself, layout included.
        s.setTextZoom(100);
        s.setSaveFormData(false);
    }

    @SuppressWarnings("deprecation")
    private void fillScreen() {
        if (Build.VERSION.SDK_INT >= 30) getWindow().setDecorFitsSystemWindows(false);
        else getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
    }

    /** Tells the page how much room the bars and the camera take, and ends the page above the keyboard. */
    @SuppressWarnings("deprecation")
    private WindowInsets fit(View root, WindowInsets all) {
        int top, right, bottom, left, keyboard;
        if (Build.VERSION.SDK_INT >= 30) {
            Insets bars = all.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
            top = bars.top;
            right = bars.right;
            bottom = bars.bottom;
            left = bars.left;
            keyboard = all.getInsets(WindowInsets.Type.ime()).bottom;
        } else {
            top = all.getSystemWindowInsetTop();
            right = all.getSystemWindowInsetRight();
            bottom = all.getStableInsetBottom();
            left = all.getSystemWindowInsetLeft();
            keyboard = all.getSystemWindowInsetBottom() > bottom ? all.getSystemWindowInsetBottom() : 0;
        }
        if (keyboard > 0) bottom = 0;
        root.setPadding(0, 0, 0, keyboard);
        float d = getResources().getDisplayMetrics().density;
        bridge.insets = String.format(Locale.ROOT, "[%.2f,%.2f,%.2f,%.2f]", top / d, right / d, bottom / d, left / d);
        tell("insets(..." + bridge.insets + ")");
        return Build.VERSION.SDK_INT >= 30 ? WindowInsets.CONSUMED : all.consumeSystemWindowInsets();
    }

    /** The start screen stays until the page has something to show, but never long. */
    private void holdSplash(View root) {
        root.postDelayed(this::pageIsReady, LONGEST_SPLASH_MS);
        root.getViewTreeObserver().addOnPreDrawListener(new ViewTreeObserver.OnPreDrawListener() {
            @Override
            public boolean onPreDraw() {
                if (ready) root.getViewTreeObserver().removeOnPreDrawListener(this);
                return ready;
            }
        });
    }

    void pageIsReady() {
        if (ready || web == null) return;
        ready = true;
        web.invalidate();
    }

    /** Calls one of the functions that phone.js offers under `native`. Before the page is there, nothing happens. */
    void tell(String call) {
        runOnUiThread(() -> {
            if (web != null) web.evaluateJavascript("window.native&&native." + call, null);
        });
    }

    /* ---------- Coming and going ---------- */

    private void keepLink(Intent intent) {
        if (intent != null && Intent.ACTION_VIEW.equals(intent.getAction()) && intent.getData() != null) bridge.arrived(intent.getDataString());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        keepLink(intent);
        tell("link()");
    }

    @Override
    protected void onResume() {
        super.onResume();
        web.onResume();
        tell("resume()");
    }

    @Override
    protected void onPause() {
        web.onPause();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        bridge.close();
        WebView gone = web;
        web = null;
        if (gone != null) {
            ((FrameLayout) gone.getParent()).removeView(gone);
            gone.destroy();
        }
        super.onDestroy();
    }

    private static float textSize(Configuration c) {
        return Math.max(LEAST_TEXT, Math.min(MOST_TEXT, c.fontScale));
    }

    @Override
    public void onConfigurationChanged(Configuration now) {
        super.onConfigurationChanged(now);
        float size = textSize(now);
        if (size == bridge.text) return;
        bridge.text = size;
        tell("text(" + size + ")");
    }

    /* ---------- The back gesture ---------- */

    void wantsBack(boolean yes) {
        if (pageWantsBack == yes) return;
        pageWantsBack = yes;
        if (back != null) back.listen(yes);
    }

    // Android 12 and older ask here. Newer ones use Back, so that the gesture can show where it leads.
    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (pageWantsBack) tell("back()");
        else super.onBackPressed();
    }

    /** Kept apart, because these classes only exist from Android 13 on. */
    private static final class Back {
        private final OnBackInvokedDispatcher dispatcher;
        private final OnBackInvokedCallback callback;

        Back(MainActivity screen) {
            dispatcher = screen.getOnBackInvokedDispatcher();
            callback = () -> screen.tell("back()");
        }

        void listen(boolean yes) {
            if (yes) dispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, callback);
            else dispatcher.unregisterOnBackInvokedCallback(callback);
        }
    }

    /* ---------- The page's files ---------- */

    private final class Client extends WebViewClient {
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            String file = Pages.file(request.getUrl().getScheme(), request.getUrl().getHost(), request.getUrl().getPath());
            if (file != null) {
                try {
                    String type = Pages.type(file);
                    boolean words = type.startsWith("text/") || type.endsWith("xml");
                    return new WebResourceResponse(type, words ? "utf-8" : null, getAssets().open(file));
                } catch (IOException e) { /* not one of the files */ }
            }
            // Everything the app shows is inside it, so nothing else is ever loaded.
            return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", Collections.<String, String>emptyMap(), new ByteArrayInputStream(new byte[0]));
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            return true;
        }

        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            // Android may end the page's process to free memory. Start the screen again from the saved data.
            if (view == web) recreate();
            return true;
        }
    }
}
