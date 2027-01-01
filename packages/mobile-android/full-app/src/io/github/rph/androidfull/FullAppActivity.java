package io.github.rph.androidfull;

import android.animation.ObjectAnimator;
import android.animation.ValueAnimator;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.Insets;
import android.graphics.Outline;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewOutlineProvider;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.CookieManager;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.window.OnBackInvokedCallback;
import android.window.OnBackInvokedDispatcher;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;

// 复用本仓 single-card/probe 的 DSH ProcessBuilder/nativeLibraryDir 接头。
// 上游 flizzywine 与 dsh-tavern contributors，GNU AGPL v3；原通知随 vendor 供应。
public final class FullAppActivity extends Activity {
    private static final String TAG = "RPHFullApp";
    // A replacement Activity must wait for the previous child and its payload writer to exit.
    private static final java.util.concurrent.ExecutorService NODE = java.util.concurrent.Executors.newSingleThreadExecutor();
    private static final int ASK_NOTIFICATIONS = 2;
    private static final String PREF_ASKED_NOTIFICATIONS = "asked_turn_notifications";
    private static final String SHELL_PREFS = "rph_shell_prefs";
    private static final String PREF_BG_HEX = "theme_bg_hex";
    private static final String PREF_BG_DARK = "theme_bg_dark";
    private static final int DEFAULT_SPLASH_BG = Color.rgb(243, 246, 250);
    private static final int TEXT_LIGHT = Color.rgb(241, 245, 249);
    private static final int TEXT_MUTED_DARK = Color.rgb(164, 178, 204);
    private static final int TEXT_DARK = Color.rgb(30, 41, 59);
    private static final int TEXT_MUTED_LIGHT = Color.rgb(100, 116, 139);
    private static final long EXIT_CONFIRM_WINDOW_MS = 2000L;
    private static final long BACK_BRIDGE_TIMEOUT_MS = 600L;
    private static final String FONT_PATH_PREFIX = "/rph-0.2/assets/fonts/";
    private static final String[] BUNDLED_FONTS = {
        "rph-sans-sc-subset.woff2", "NotoSansSC-Regular.woff2", "NotoSansSC-Medium.woff2", "NotoSansSC-Bold.woff2"
    };
    private static final long MAX_HOST_LOG_BYTES = 5L * 1024 * 1024;
    private static final long RENDER_CRASH_WINDOW_MS = 60_000L;
    private static final int MAX_AUTO_RENDER_RECOVERIES = 3;
    private final Object processLock = new Object();
    private FrameLayout rootFrame;
    private static boolean firstActivity = true;
    private OpeningFilm opening;
    private boolean openingConnectStarted;
    private boolean openingDocumentStarted;
    private WebView page;
    private LinearLayout status;
    private ImageView splashLogo;
    private ObjectAnimator logoPulse;
    private TextView errorTitle;
    private TextView message;
    private Button reloadButton;
    private Button recoveryButton;
    private ArchiveActions archive;
    private boolean archiveScreen;
    private int splashBgColor = DEFAULT_SPLASH_BG;
    private boolean splashDarkMode = false;
    private ValueCallback<Uri[]> picker;
    private WebView pickerOwner;
    private boolean pickerMultiple;
    private boolean turnBusy;
    private DocumentExport documentExport;
    private int documentRequest = 100;
    private int pickerRequest;
    private boolean selectionInterrupted;
    private boolean saveUnconfirmed;
    private volatile Process child;
    private Process stoppingChild;
    private volatile boolean destroyed;
    private volatile String lastOrigin;
    private boolean sessionConnected;
    private volatile String latestInsets = "{\"top\":0,\"right\":0,\"bottom\":0,\"left\":0,\"imeBottom\":0}";
    private boolean webLoadFailed;
    private boolean pageLoaded;
    private int currentPercent = 0;
    private int copiedFiles = 0;
    private int totalPayloadFiles = 1;
    private long renderCrashWindowStart = 0L;
    private int renderCrashCount = 0;
    private File logFile;
    private boolean backRequestPending;
    private int backRequestSequence;
    private long lastBackPressAt;
    private OnBackInvokedCallback backInvokedCallback;

    private int dp(int value) {
        return Math.round(TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP, value, getResources().getDisplayMetrics()));
    }

    private void loadSavedSplashTheme() {
        try {
            SharedPreferences prefs = getSharedPreferences(SHELL_PREFS, MODE_PRIVATE);
            Integer parsed = parseHexColor(prefs.getString(PREF_BG_HEX, null));
            if (parsed != null) {
                splashBgColor = parsed;
                splashDarkMode = prefs.getBoolean(PREF_BG_DARK, false);
            }
        } catch (RuntimeException ignored) {}
    }

    private void saveSplashTheme(String hex, boolean darkBackground) {
        try {
            getSharedPreferences(SHELL_PREFS, MODE_PRIVATE).edit()
                .putString(PREF_BG_HEX, hex)
                .putBoolean(PREF_BG_DARK, darkBackground)
                .apply();
        } catch (RuntimeException ignored) {}
    }

    @Override
    public void onCreate(Bundle state) {
        super.onCreate(state);
        if (state != null) {
            documentRequest = state.getInt("nextDocument", documentRequest);
            selectionInterrupted = state.getBoolean("selectionInterrupted");
            saveUnconfirmed = state.getBoolean("saveUnconfirmed");
        }
        archive = new ArchiveActions(this);
        if (state != null && state.getBoolean("pickingArchive")) {
            android.widget.Toast.makeText(this, "维护文件选择已取消。请重新选择文件，不要使用未完成的导出。",
                android.widget.Toast.LENGTH_LONG).show();
        }
        loadSavedSplashTheme();
        getWindow().setStatusBarColor(splashBgColor);
        getWindow().setNavigationBarColor(splashBgColor);
        logFile = new File(getFilesDir(), "logs/android-host.log");
        FrameLayout frame = new FrameLayout(this);
        frame.setBackgroundColor(splashBgColor);
        rootFrame = frame;

        page = createConfiguredWebView();
        frame.addView(page, new FrameLayout.LayoutParams(-1, -1));

        // 极简同色徽章启动层：无假百分比、无进度条、无楷体字标，按用户上次主题自动配色
        status = new LinearLayout(this);
        status.setOrientation(LinearLayout.VERTICAL);
        status.setClickable(true); // Block taps on an unbound document behind the splash.
        status.setGravity(Gravity.CENTER);
        status.setPadding(dp(32), dp(32), dp(32), dp(32));
        status.setBackgroundColor(splashBgColor);

        final int radiusPx = dp(24);
        FrameLayout logoFrame = new FrameLayout(this);
        logoFrame.setClipToOutline(true);
        logoFrame.setOutlineProvider(new ViewOutlineProvider() {
            @Override
            public void getOutline(View view, Outline outline) {
                outline.setRoundRect(0, 0, view.getWidth(), view.getHeight(), radiusPx);
            }
        });
        logoFrame.setElevation(dp(6));

        splashLogo = new ImageView(this);
        splashLogo.setImageResource(R.mipmap.ic_launcher);
        splashLogo.setScaleType(ImageView.ScaleType.CENTER_CROP);
        splashLogo.setScaleX(1.28f);
        splashLogo.setScaleY(1.28f);
        logoFrame.addView(splashLogo, new FrameLayout.LayoutParams(-1, -1));
        LinearLayout.LayoutParams logoParams = new LinearLayout.LayoutParams(dp(92), dp(92));
        logoParams.bottomMargin = dp(20);
        status.addView(logoFrame, logoParams);

        logoPulse = ObjectAnimator.ofFloat(logoFrame, View.ALPHA, 1f, 0.78f);
        logoPulse.setDuration(1350);
        logoPulse.setRepeatMode(ValueAnimator.REVERSE);
        logoPulse.setRepeatCount(ValueAnimator.INFINITE);
        logoPulse.start();

        errorTitle = new TextView(this);
        errorTitle.setText("启动中断");
        errorTitle.setTextColor(splashDarkMode ? TEXT_LIGHT : TEXT_DARK);
        errorTitle.setTextSize(TypedValue.COMPLEX_UNIT_SP, 18);
        errorTitle.setTypeface(Typeface.SANS_SERIF, Typeface.BOLD);
        errorTitle.setGravity(Gravity.CENTER);
        errorTitle.setVisibility(View.GONE);
        LinearLayout.LayoutParams errParams = new LinearLayout.LayoutParams(-2, -2);
        errParams.bottomMargin = dp(10);
        status.addView(errorTitle, errParams);

        message = new TextView(this);
        message.setTextColor(splashDarkMode ? TEXT_MUTED_DARK : TEXT_MUTED_LIGHT);
        message.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        message.setTypeface(Typeface.SANS_SERIF);
        message.setGravity(Gravity.CENTER);
        message.setTextIsSelectable(true);
        message.setVisibility(View.GONE);
        status.addView(message, new LinearLayout.LayoutParams(-1, -2));

        reloadButton = new Button(this);
        reloadButton.setText("手动重新加载");
        reloadButton.setTypeface(Typeface.SANS_SERIF);
        reloadButton.setVisibility(View.GONE);
        LinearLayout.LayoutParams reloadParams = new LinearLayout.LayoutParams(-2, -2);
        reloadParams.topMargin = dp(18);
        reloadButton.setOnClickListener(v -> triggerManualReload());
        status.addView(reloadButton, reloadParams);
        recoveryButton = new Button(this);
        recoveryButton.setText("备份与修复");
        recoveryButton.setVisibility(View.GONE);
        recoveryButton.setOnClickListener(v -> archive.recover());
        status.addView(recoveryButton, new LinearLayout.LayoutParams(-2, -2));

        frame.addView(status, new FrameLayout.LayoutParams(-1, -1));
        setContentView(frame);
        applyEdgeToEdge();
        applySystemBars(splashBgColor, splashDarkMode);
        frame.setOnApplyWindowInsetsListener((view, insets) -> {
            view.post(this::notifySafeAreaInsets);
            return insets;
        });
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            backInvokedCallback = new OnBackInvokedCallback() {
                @Override public void onBackInvoked() { handleBackRequest(); }
            };
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                OnBackInvokedDispatcher.PRIORITY_DEFAULT, backInvokedCallback);
        }
        NODE.execute(this::startNode);
        boolean coldLaunch = firstActivity && state == null;
        firstActivity = false;
        if (coldLaunch) {
            opening = new OpeningFilm(this, frame, splashBgColor, () -> opening = null);
            opening.attach();
            if (opening != null) opening.insets(currentSafeInsets());
        }
    }

    private void dismissOpening() {
        if (opening != null) opening.close();
    }

    private void openingNavigation(String url) {
        if (opening == null) return;
        // The initial ticket page replaces itself with the library. Neither a
        // repeat of that page nor a reload of the library is a new cold start.
        String target = url == null ? "" : url.split("[?#]", 2)[0];
        if (!openingConnectStarted && !openingDocumentStarted && (lastOrigin + "/desktop02-connect").equals(target)) {
            openingConnectStarted = true;
        } else if (!openingDocumentStarted && (lastOrigin + "/rph-0.2").equals(target)) {
            openingDocumentStarted = true;
        } else dismissOpening();
    }

    private boolean startupResource(WebResourceRequest request) {
        if (opening == null || pageLoaded || webLoadFailed || request.getUrl() == null) return false;
        String target = request.getUrl().toString();
        if (!openingDocumentStarted) return (lastOrigin + "/desktop02-session").equals(target);
        String assets = lastOrigin + "/rph-0.2/assets/";
        return (assets + "client.js").equals(target) || (assets + "boot.mjs").equals(target)
            || (assets + "creator.mjs").equals(target);
    }

    private WebMessagePort shellPort;
    private String pickerType;

    // postWebMessage delivers the transferable endpoint to the main frame only.
    private void connectDocument(WebView view) throws IOException {
        WebMessagePort[] pair = view.createWebMessageChannel();
        shellPort = pair[0];
        pickerType = "application/x-rph-" + java.util.UUID.randomUUID();
        shellPort.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
            @Override public void onMessage(WebMessagePort receiver, WebMessage message) {
                if (receiver != shellPort || !isPickerPage(view)) return;
                String data = message.getData();
                if (data == null || data.length() > 8192) return;
                try {
                    JSONObject call = new JSONObject(data);
                    switch (call.getString("method")) {
                        case "openMaintenance":
                            if (pageLoaded && !webLoadFailed) archive.open(receiver, call.getString("action"));
                            break;
                        case "documentReady":
                            if (!webLoadFailed && !pageLoaded && documentExport != null) revealDocument(view);
                            break;
                        case "startupState":
                            // The file bridge can be ready well before the library has rendered.
                            if (opening == null || !pageLoaded || webLoadFailed || documentExport == null) break;
                            String startup = call.getString("state");
                            if ("failed".equals(startup)) dismissOpening();
                            else if ("ready".equals(startup)) opening.libraryReady();
                            break;
                        case "setSystemBars":
                            String hex = call.getString("color");
                            Integer color = parseHexColor(hex);
                            if (color == null) return;
                            splashBgColor = color;
                            splashDarkMode = call.getBoolean("dark");
                            saveSplashTheme(hex, splashDarkMode);
                            applySystemBars(color, splashDarkMode);
                            break;
                        case "openExternalUrl":
                            Uri target = Uri.parse(call.getString("url"));
                            if ("https".equals(target.getScheme()) && target.getHost() != null)
                                startActivity(new Intent(Intent.ACTION_VIEW, target).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                            break;
                        case "onBackResult":
                            if (!backRequestPending) return;
                            boolean handled = call.getBoolean("handled");
                            backRequestPending = false;
                            if (handled) lastBackPressAt = 0L;
                            else fallbackBack();
                            break;
                        case "setTurnBusy":
                            boolean busy = call.getBoolean("busy");
                            updateTurnKeepAlive(busy);
                            if (busy) askForTurnNotifications();
                            break;
                    }
                } catch (org.json.JSONException invalid) { writeDiagnostic("SHELL_BRIDGE_INPUT"); }
                catch (ActivityNotFoundException missing) {
                    android.widget.Toast.makeText(FullAppActivity.this, "未能打开外部链接，可点击复制链接", android.widget.Toast.LENGTH_SHORT).show();
                }
            }
        });
        documentExport = new DocumentExport(this, view, lastOrigin, nextDocumentRequest(), pair[1]);
        shellPort.postMessage(new WebMessage(pickerType + "\n" + latestInsets + (opening != null ? "\nopening" : "")));
    }

    private void askForTurnNotifications() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || !hasWindowFocus() || isFinishing()) return;
        String permission = android.Manifest.permission.POST_NOTIFICATIONS;
        if (checkSelfPermission(permission) == android.content.pm.PackageManager.PERMISSION_GRANTED) return;
        SharedPreferences prefs = getSharedPreferences(SHELL_PREFS, MODE_PRIVATE);
        if (prefs.getBoolean(PREF_ASKED_NOTIFICATIONS, false)) return;
        // Permission only affects notification visibility; generation and FGS do not wait for it.
        try {
            requestPermissions(new String[] { permission }, ASK_NOTIFICATIONS);
            prefs.edit().putBoolean(PREF_ASKED_NOTIFICATIONS, true).apply();
        } catch (RuntimeException error) {
            writeDiagnostic("TURN_NOTIFICATION_PROMPT_UNAVAILABLE");
        }
    }

    private void updateTurnKeepAlive(boolean busy) {
        // A repeated busy event is not a new turn, even after the short service expired.
        if (busy && turnBusy) return;
        turnBusy = busy;
        try {
            Intent intent = new Intent(this, TurnKeepAliveService.class);
            if (busy) {
                intent.setAction(TurnKeepAliveService.ACTION_START);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    startForegroundService(intent);
                } else {
                    startService(intent);
                }
            } else {
                intent.setAction(TurnKeepAliveService.ACTION_STOP);
                stopService(intent);
            }
        } catch (RuntimeException error) {
            writeDiagnostic("TURN_KEEPALIVE_ERROR " + error.getClass().getSimpleName() + ": " + error.getMessage());
        }
    }

    private void closeDocumentExport() {
        pickerType = null;
        if (shellPort != null) { shellPort.close(); shellPort = null; }
        if (documentExport != null) {
            saveUnconfirmed |= documentExport.awaitingReply();
            documentExport.close();
            documentExport = null;
            showDocumentNotice();
        }
    }

    @Override public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        if (!focused) dismissOpening();
        else if (opening != null) opening.startWhenFocused();
        if (focused) showDocumentNotice();
    }

    @Override protected void onPause() {
        dismissOpening();
        super.onPause();
    }

    private void showDocumentNotice() {
        // The system picker can still be in front when only the renderer is replaced.
        if (destroyed || isFinishing() || !hasWindowFocus()) return;
        if (selectionInterrupted) {
            selectionInterrupted = false;
            android.widget.Toast.makeText(this, "文件选择已中断，请重新选择。", android.widget.Toast.LENGTH_LONG).show();
        }
        if (saveUnconfirmed) {
            saveUnconfirmed = false;
            android.widget.Toast.makeText(this, "上次保存结果未确认，请先检查目标文件是否完整。", android.widget.Toast.LENGTH_LONG).show();
        }
    }

    private void revealDocument(WebView view) {
        pageLoaded = true;
        try { CookieManager.getInstance().flush(); } catch (RuntimeException ignored) {}
        notifySafeAreaInsets();
        view.postDelayed(() -> { if (page == view && pageLoaded) notifySafeAreaInsets(); }, 250);
        if (logoPulse != null) logoPulse.cancel();
        if (opening != null) {
            status.setVisibility(View.GONE);
            return;
        }
        status.animate().alpha(0f).setDuration(180).withEndAction(() -> {
            if (!destroyed && page == view && pageLoaded && !webLoadFailed) {
                status.setVisibility(View.GONE);
                status.setAlpha(1f);
            }
        }).start();
    }

    private void documentFailure() {
        webLoadFailed = true;
        closeDocumentExport();
        writeDiagnostic("EXPORT_BRIDGE_UNAVAILABLE");
        updateSplash(currentPercent, "页面未连接到手机文件服务，请重新加载。", true);
    }

    private WebView createConfiguredWebView() {
        WebView view = new WebView(this);
        view.setBackgroundColor(splashBgColor);
        view.setVisibility(View.INVISIBLE);
        view.getSettings().setUserAgentString(view.getSettings().getUserAgentString() + " RPHFullApp/1");
        view.getSettings().setJavaScriptEnabled(true);
        view.getSettings().setDomStorageEnabled(true);
        view.getSettings().setMediaPlaybackRequiresUserGesture(false);
        view.getSettings().setTextZoom(100);
        view.getSettings().setBuiltInZoomControls(false);
        view.getSettings().setDisplayZoomControls(false);
        view.getSettings().setAllowFileAccess(false);
        view.getSettings().setAllowContentAccess(false);
        view.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageStarted(WebView webView, String url, android.graphics.Bitmap icon) {
                if (webView == pickerOwner) cancelPicker();
                if (webView == page) {
                    closeDocumentExport();
                    openingNavigation(url);
                    pageLoaded = false;
                    status.animate().cancel();
                    status.setAlpha(1f);
                    status.setVisibility(View.VISIBLE);
                }
            }
            @Override
            public boolean shouldOverrideUrlLoading(WebView webView, WebResourceRequest request) {
                if (request == null || webView != page || destroyed) return true;
                Uri uri = request.getUrl();
                if (!request.isForMainFrame()) return "https".equalsIgnoreCase(uri.getScheme());
                String origin = lastOrigin;
                if (uri != null && request.hasGesture() && "https".equalsIgnoreCase(uri.getScheme()) && uri.getHost() != null) {
                    try {
                        Intent intent = new Intent(Intent.ACTION_VIEW, uri);
                        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        startActivity(intent);
                    } catch (ActivityNotFoundException | SecurityException ignored) {}
                    return true;
                }
                return uri == null || origin == null || !uri.toString().startsWith(origin + "/");
            }
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView webView, WebResourceRequest request) {
                return interceptBundledFont(request);
            }
            @Override
            public void onPageFinished(WebView webView, String url) {
                if (!webLoadFailed && isPickerPage(webView) && url != null && url.equals(webView.getUrl())) {
                    sessionConnected = true;
                    if (documentExport != null) return;
                    try { connectDocument(webView); }
                    catch (IOException | RuntimeException error) { documentFailure(); return; }
                    DocumentExport expected = documentExport;
                    webView.postDelayed(() -> {
                        if (!destroyed && page == webView && expected == documentExport && !pageLoaded && !webLoadFailed)
                            documentFailure();
                    }, 30000);
                }
            }
            @Override
            public void onReceivedError(WebView webView, WebResourceRequest request, WebResourceError error) {
                if (webView == page && (request.isForMainFrame() || startupResource(request))) {
                    webLoadFailed = true;
                    writeDiagnostic("WEB_MAIN_ERROR code=" + error.getErrorCode());
                    updateSplash(currentPercent, "页面加载失败：" + error.getDescription() + "。", true);
                }
            }
            @Override
            public void onReceivedHttpError(WebView webView, WebResourceRequest request, WebResourceResponse response) {
                if (webView == page && (request.isForMainFrame() || startupResource(request))) {
                    webLoadFailed = true;
                    if (response.getStatusCode() == 401) sessionConnected = false;
                    writeDiagnostic("WEB_MAIN_HTTP status=" + response.getStatusCode());
                    updateSplash(currentPercent, "本地页面返回 HTTP " + response.getStatusCode() + "。", true);
                }
            }
            @Override
            public boolean onRenderProcessGone(WebView webView, RenderProcessGoneDetail detail) {
                writeDiagnostic("WEB_RENDER_GONE crashed=" + detail.didCrash());
                handleRenderProcessGone(webView);
                return true;
            }
        });
        view.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView webView, int newProgress) {
                if (!destroyed && !webLoadFailed && !pageLoaded && newProgress > 0) {
                    currentPercent = Math.max(currentPercent, 78 + Math.min(20, (newProgress * 20) / 100));
                }
            }
            @Override
            public boolean onShowFileChooser(WebView webView, ValueCallback<Uri[]> callback,
                    FileChooserParams params) {
                // WebChromeClient does not identify the requesting frame. Only the
                // main document receives this document-specific accept type.
                String[] types = params.getAcceptTypes();
                if (picker != null || !isPickerPage(webView) || pickerType == null || types == null ||
                        !java.util.Arrays.asList(types).contains(pickerType)) {
                    callback.onReceiveValue(null);
                    return true;
                }
                picker = callback;
                pickerOwner = webView;
                pickerMultiple = params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE;
                try {
                    java.util.List<String> filters = new java.util.ArrayList<>();
                    for (String type : types) if (!pickerType.equals(type) && type.contains("/")) filters.add(type);
                    Intent choose = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                        .setType(filters.size() == 1 ? filters.get(0) : "*/*")
                        .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, pickerMultiple);
                    if (filters.size() > 1) choose.putExtra(Intent.EXTRA_MIME_TYPES, filters.toArray(new String[0]));
                    pickerRequest = nextDocumentRequest();
                    startActivityForResult(choose, pickerRequest);
                } catch (ActivityNotFoundException | SecurityException error) {
                    pickerOwner = null; picker = null;
                    callback.onReceiveValue(null);
                    android.widget.Toast.makeText(FullAppActivity.this,
                        "系统文件选择器不可用，请安装或启用文件管理器。", android.widget.Toast.LENGTH_LONG).show();
                }
                return true;
            }
        });
        return view;
    }

    /** APK 内字体资产直供 WebView；HTTP 宿主保留同 URL 回退，卡片 iframe 不受影响。 */
    private WebResourceResponse interceptBundledFont(WebResourceRequest request) {
        if (request == null || !"GET".equalsIgnoreCase(request.getMethod())) return null;
        String origin = lastOrigin;
        Uri target = request.getUrl();
        if (origin == null || target == null || !(target.toString().startsWith(origin + FONT_PATH_PREFIX) || target.toString().startsWith(origin + "/assets/fonts/"))) return null;
        String name = target.getLastPathSegment();
        if (name == null) return null;
        boolean bundled = false;
        for (String candidate : BUNDLED_FONTS) if (candidate.equals(name)) { bundled = true; break; }
        if (!bundled) return null;
        try {
            InputStream input = getAssets().open("fonts/" + name);
            Map<String, String> headers = new HashMap<>();
            headers.put("Cache-Control", "public, max-age=31536000, immutable");
            headers.put("Access-Control-Allow-Origin", origin);
            headers.put("X-Content-Type-Options", "nosniff");
            return new WebResourceResponse("font/woff2", "UTF-8", 200, "OK", headers, input);
        } catch (IOException error) {
            writeDiagnostic("FONT_ASSET_MISSING " + name);
            return null;
        }
    }

    private static Integer parseHexColor(String value) {
        if (value == null) return null;
        String hex = value.startsWith("#") ? value.substring(1) : value;
        if (!hex.matches("[0-9a-fA-F]{6}")) return null;
        try { return 0xFF000000 | Integer.parseInt(hex, 16); } catch (NumberFormatException error) { return null; }
    }

    private void applyEdgeToEdge() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            getWindow().setDecorFitsSystemWindows(false);
        } else {
            View decor = getWindow().getDecorView();
            decor.setSystemUiVisibility(decor.getSystemUiVisibility()
                | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
        }
    }

    /** 前端经桥把主题底色与明暗传给系统栏；darkBackground 为真时使用浅色图标。 */
    private void applySystemBars(int color, boolean darkBackground) {
        android.view.Window window = getWindow();
        window.setStatusBarColor(color);
        window.setNavigationBarColor(color);
        View decor = window.getDecorView();
        int lightMask = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) lightMask |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
        int flags = decor.getSystemUiVisibility();
        flags = darkBackground ? (flags & ~lightMask) : (flags | lightMask);
        decor.setSystemUiVisibility(flags);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.setStatusBarContrastEnforced(false);
            window.setNavigationBarContrastEnforced(false);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            WindowInsetsController controller = window.getInsetsController();
            if (controller != null) {
                int mask = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                    | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                controller.setSystemBarsAppearance(darkBackground ? 0 : mask, mask);
            }
        }
    }

    private int[] currentSafeInsets() {
        WindowInsets insets = rootFrame == null ? null : rootFrame.getRootWindowInsets();
        if (insets == null) return new int[5];
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
            int ime = insets.getInsets(WindowInsets.Type.ime()).bottom;
            return new int[] { bars.top, bars.right, bars.bottom, bars.left, ime };
        }
        return new int[] { insets.getSystemWindowInsetTop(), insets.getSystemWindowInsetRight(),
            Math.min(insets.getStableInsetBottom(), insets.getSystemWindowInsetBottom()),
            insets.getSystemWindowInsetLeft(), 0 };
    }

    private int cssInset(int pixels) {
        float density = getResources().getDisplayMetrics().density;
        return Math.max(0, Math.round(pixels / (density > 0f ? density : 1f)));
    }

    private String safeAreaJson() {
        int[] value = currentSafeInsets();
        return "{\"top\":" + cssInset(value[0]) + ",\"right\":" + cssInset(value[1])
            + ",\"bottom\":" + cssInset(value[2]) + ",\"left\":" + cssInset(value[3])
            + ",\"imeBottom\":" + cssInset(value[4]) + "}";
    }

    /** 只向顶层文档发 insets 事件/CSS 变量；不进入角色卡 iframe。 */
    private void notifySafeAreaInsets() {
        if (destroyed || page == null) return;
        if (opening != null) opening.insets(currentSafeInsets());
        String json = safeAreaJson();
        latestInsets = json;
        String script = "(function(){var d=" + json + ";var r=document.documentElement;"
            + "if(r){r.style.setProperty('--rph-safe-top',d.top+'px');"
            + "r.style.setProperty('--rph-safe-right',d.right+'px');"
            + "r.style.setProperty('--rph-safe-bottom',d.bottom+'px');"
            + "r.style.setProperty('--rph-ime-bottom',d.imeBottom+'px');"
            + "r.style.setProperty('--rph-safe-left',d.left+'px');}"
            + "window.dispatchEvent(new CustomEvent('rph:android-insets',{detail:d}));})();";
        try { page.evaluateJavascript(script, null); } catch (RuntimeException error) { writeDiagnostic("INSETS_JS_FAILED"); }
    }

    /** 返回键先询问前端出栈；超时或 handled=false 才退 WebView 历史/根页双按退出。 */
    private void handleBackRequest() {
        if (destroyed || backRequestPending || archive.busy()) return;
        if (opening != null) { fallbackBack(); return; }
        if (page == null || !pageLoaded || webLoadFailed) { fallbackBack(); return; }
        backRequestPending = true;
        final int sequence = ++backRequestSequence;
        String script = "(function(){try{window.dispatchEvent(new CustomEvent('rph:android-back',{detail:{canGoBack:"
            + (page.canGoBack() ? "true" : "false") + "}}));}catch(e){}})();";
        try { page.evaluateJavascript(script, null); }
        catch (RuntimeException error) { backRequestPending = false; fallbackBack(); return; }
        new Handler(Looper.getMainLooper()).postDelayed(() -> {
            if (!destroyed && backRequestPending && sequence == backRequestSequence) {
                backRequestPending = false;
                fallbackBack();
            }
        }, BACK_BRIDGE_TIMEOUT_MS);
    }

    private void fallbackBack() {
        if (page != null && page.canGoBack()) {
            page.goBack();
            lastBackPressAt = 0L;
            return;
        }
        long now = SystemClock.elapsedRealtime();
        if (lastBackPressAt > 0L && now - lastBackPressAt <= EXIT_CONFIRM_WINDOW_MS) {
            lastBackPressAt = 0L;
            finish();
            return;
        }
        lastBackPressAt = now;
        android.widget.Toast.makeText(this, "再按一次返回退出", android.widget.Toast.LENGTH_SHORT).show();
    }

    private void handleRenderProcessGone(WebView deadView) {
        if (destroyed || deadView != page) return;
        dismissOpening();
        updateTurnKeepAlive(false);
        closeDocumentExport();
        cancelPicker();
        if (rootFrame != null && deadView != null) {
            rootFrame.removeView(deadView);
        }
        if (deadView != null) {
            try { deadView.destroy(); } catch (RuntimeException ignored) {}
        }
        if (page == deadView) page = null;

        long now = SystemClock.elapsedRealtime();
        if (renderCrashWindowStart == 0L || now - renderCrashWindowStart > RENDER_CRASH_WINDOW_MS) {
            renderCrashWindowStart = now;
            renderCrashCount = 1;
        } else {
            renderCrashCount++;
        }

        if (renderCrashCount > MAX_AUTO_RENDER_RECOVERIES) {
            webLoadFailed = true;
            pageLoaded = false;
            writeDiagnostic("WEB_RENDER_CIRCUIT_OPEN count=" + renderCrashCount);
            updateSplash(currentPercent, "页面渲染进程短时间内多次中断，已暂停自动恢复。可点击下方按钮手动重新加载。", true);
            return;
        }

        Process activeChild = child;
        String origin = lastOrigin;
        if (activeChild != null && activeChild.isAlive() && origin != null && sessionConnected) {
            hotReconnectWebView(origin + "/rph-0.2", "页面渲染进程已自动恢复，正在重连当前会话…");
        } else {
            restartHostAndWebView("本地引擎已中断，正在重新拉起并恢复…");
        }
    }

    private void hotReconnectWebView(String targetUrl, String notice) {
        dismissOpening();
        closeDocumentExport();
        cancelPicker();
        if (page != null) {
            if (rootFrame != null) rootFrame.removeView(page);
            page.destroy();
            page = null;
        }
        webLoadFailed = false;
        pageLoaded = false;
        updateSplash(82, notice, false);
        WebView fresh = createConfiguredWebView();
        page = fresh;
        if (rootFrame != null) {
            rootFrame.addView(fresh, 0, new FrameLayout.LayoutParams(-1, -1));
        }
        fresh.setVisibility(View.VISIBLE);
        fresh.loadUrl(targetUrl);
    }

    private void restartHostAndWebView(String notice) {
        dismissOpening();
        closeDocumentExport();
        cancelPicker();
        sessionConnected = false;
        final Process retiring = child;
        if (retiring != null && retiring.isAlive()) {
            new Thread(() -> stopNode(retiring), "rph-full-app-retire").start();
        }
        webLoadFailed = false;
        pageLoaded = false;
        lastOrigin = null;
        if (page != null) {
            if (rootFrame != null) rootFrame.removeView(page);
            try { page.destroy(); } catch (RuntimeException ignored) {}
            page = null;
        }
        WebView fresh = createConfiguredWebView();
        page = fresh;
        if (rootFrame != null) {
            rootFrame.addView(fresh, 0, new FrameLayout.LayoutParams(-1, -1));
        }
        updateSplash(45, notice, false);
        NODE.execute(this::startNode);
    }

    private void triggerManualReload() {
        if (destroyed || archive.busy()) return;
        renderCrashWindowStart = 0L;
        renderCrashCount = 0;
        Process activeChild = child;
        String origin = lastOrigin;
        if (activeChild != null && activeChild.isAlive() && origin != null && sessionConnected) {
            hotReconnectWebView(origin + "/rph-0.2", "正在手动重新加载页面…");
        } else {
            restartHostAndWebView("正在重启本地引擎并重新加载…");
        }
    }

    private void cancelPicker() {
        ValueCallback<Uri[]> target = picker;
        pickerOwner = null;
        picker = null;
        if (target != null) {
            selectionInterrupted = true;
            showDocumentNotice();
            target.onReceiveValue(null);
        }
    }

    private boolean isPickerPage(WebView owner) {
        return !destroyed && owner != null && owner == page && lastOrigin != null
            && owner.getUrl() != null && (lastOrigin + "/rph-0.2").equals(owner.getUrl().split("[?#]", 2)[0]);
    }

    private Uri[] selectedFiles(Intent data) {
        if (data == null) return null;
        Uri[] files = WebChromeClient.FileChooserParams.parseResult(RESULT_OK, data);
        if (files == null || files.length == 0 || (!pickerMultiple && files.length != 1)) return null;
        // Keep provider bytes in WebView's File path; never resolve _data or pre-read the document.
        for (Uri uri : files) {
            if (uri == null || !"content".equals(uri.getScheme()) || uri.getAuthority() == null
                || checkUriPermission(uri, android.os.Process.myPid(), android.os.Process.myUid(),
                    Intent.FLAG_GRANT_READ_URI_PERMISSION) != android.content.pm.PackageManager.PERMISSION_GRANTED)
                return null;
        }
        return files;
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (archive.onResult(request, result, data)) return;
        if (documentExport != null) documentExport.onResult(request, result, data);
        if (request == pickerRequest && picker != null) {
            ValueCallback<Uri[]> callback = picker;
            Uri[] files = null;
            if (result == RESULT_OK && isPickerPage(pickerOwner)) {
                try { files = selectedFiles(data); }
                catch (RuntimeException error) { writeDiagnostic("FILE_SELECTION_REJECTED"); }
                if (files == null) android.widget.Toast.makeText(this, "无法读取所选文件，请检查访问权限并重新选择。",
                    android.widget.Toast.LENGTH_LONG).show();
            }
            picker = null;
            pickerOwner = null;
            callback.onReceiveValue(files);
        }
    }

    private void updateSplash(int percent, String text, boolean failed) {
        final int clamped = Math.max(0, Math.min(100, percent));
        runOnUiThread(() -> {
            if (destroyed || (!failed && webLoadFailed)) return;
            if (failed) dismissOpening();
            currentPercent = failed ? currentPercent : Math.max(currentPercent, clamped);
            if (errorTitle != null) errorTitle.setVisibility(failed ? View.VISIBLE : View.GONE);
            if (reloadButton != null) reloadButton.setVisibility(failed ? View.VISIBLE : View.GONE);
            if (recoveryButton != null) recoveryButton.setVisibility(failed ? View.VISIBLE : View.GONE);
            if (failed && logoPulse != null) logoPulse.cancel();
            String body = text != null ? text : "";
            if (failed) {
                body += "\n\n日志路径：" + logFile.getAbsolutePath();
            }
            message.setText(body);
            message.setVisibility(body.isEmpty() ? View.GONE : View.VISIBLE);
            message.setTextSize(TypedValue.COMPLEX_UNIT_SP, failed ? 12 : 13);
            message.setTextColor(failed
                ? (splashDarkMode ? TEXT_LIGHT : TEXT_DARK)
                : (splashDarkMode ? TEXT_MUTED_DARK : TEXT_MUTED_LIGHT));
            status.setAlpha(1f);
            status.setVisibility(View.VISIBLE);
        });
    }

    private void rotateHostLogIfNeeded(File file) {
        if (file == null || !file.exists() || file.length() <= MAX_HOST_LOG_BYTES) return;
        File backup = new File(file.getParentFile(), file.getName() + ".1");
        if (backup.exists()) backup.delete();
        file.renameTo(backup);
    }

    private void writeDiagnostic(String text) {
        Log.e(TAG, text);
        try {
            if (!logFile.getParentFile().isDirectory() && !logFile.getParentFile().mkdirs())
                throw new Exception("无法建立日志目录");
            rotateHostLogIfNeeded(logFile);
            try (FileOutputStream output = new FileOutputStream(logFile, true)) {
                output.write(("\n" + text + "\n").getBytes(StandardCharsets.UTF_8));
            }
        } catch (Exception error) { Log.e(TAG, "ANDROID_HOST_LOG", error); }
    }

    private String readAssetText(String assetPath) {
        try (InputStream input = getAssets().open(assetPath);
             ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[8192];
            int count;
            while ((count = input.read(buffer)) != -1) out.write(buffer, 0, count);
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        } catch (Exception ignored) {
            return null;
        }
    }

    private File prepareRuntime() throws Exception {
        String stamp = readAssetText("payload/payload-manifest.json");
        String release = readAssetText("payload/release-02.json");
        if (stamp == null || release == null) throw new IOException("安装包缺少资源清单");
        JSONObject manifest = new JSONObject(stamp);
        org.json.JSONArray files = new JSONObject(release).getJSONArray("files");
        Map<String, Long> inventory = new java.util.LinkedHashMap<>();
        for (int i = 0; i < files.length(); i++) {
            JSONObject row = files.getJSONObject(i);
            if (inventory.put(row.getString("path"), row.getLong("size")) != null) throw new IOException("程序清单文件重复");
        }
        // The marker is inventoried with the APK, but must only appear after a
        // complete extraction. RuntimePayload writes and syncs it separately.
        byte[] marker = stamp.getBytes(StandardCharsets.UTF_8);
        Long markerSize = inventory.remove("payload-manifest.json");
        if (markerSize == null || markerSize != marker.length || inventory.containsKey("release-02.json")
                || inventory.size() != manifest.getInt("totalFiles") || !inventory.containsKey(manifest.getString("entryScript"))
                || !inventory.containsKey(manifest.getString("clientBundle")) || manifest.getString("fingerprint").isEmpty())
            throw new IOException("安装包缺少启动文件");
        inventory.put("release-02.json", (long) release.getBytes(StandardCharsets.UTF_8).length);
        RuntimePayload payload = new RuntimePayload(inventory, marker);
        copiedFiles = 0;
        totalPayloadFiles = inventory.size();
        return payload.prepare(getFilesDir(), path -> {
            if (destroyed) throw new IOException("已退出");
            if (copiedFiles++ % 24 == 0) updateSplash(8 + 36 * copiedFiles / totalPayloadFiles, "正在准备本地资源…", false);
            return getAssets().open("payload/" + path);
        });
    }

    @Override
    protected void onSaveInstanceState(Bundle state) {
        state.putInt("nextDocument", documentRequest);
        state.putBoolean("selectionInterrupted", selectionInterrupted || picker != null);
        state.putBoolean("saveUnconfirmed", saveUnconfirmed || (documentExport != null && documentExport.awaitingReply()));
        state.putBoolean("pickingArchive", archive.picking());
        super.onSaveInstanceState(state);
    }

    int nextDocumentRequest() { return ++documentRequest; }

    boolean canStartArchive(WebMessagePort owner) {
        return !destroyed && !turnBusy && picker == null &&
            (owner == null || (owner == shellPort && isPickerPage(page) && child != null && child.isAlive()));
    }

    Process detachForArchive() {
        dismissOpening();
        archiveScreen = true;
        closeDocumentExport();
        if (page != null) {
            rootFrame.removeView(page);
            page.destroy();
            page = null;
        }
        sessionConnected = false;
        pageLoaded = webLoadFailed = false;
        status.animate().cancel();
        updateSplash(0, "正在维护本机资料库，请勿强制关闭应用。", false);
        Process active = child;
        return active != null && active.isAlive() ? active : null;
    }

    void afterPlay(Runnable task) { NODE.execute(task); }

    void reopenAfterArchive() {
        if (destroyed || !archiveScreen) return;
        archiveScreen = false;
        restartHostAndWebView("正在重新打开故事…");
    }

    private ProcessBuilder nodeCommand(File runtime, String... args) throws IOException {
        File compileCacheDir = new File(getCacheDir(), "node-compile-cache");
        if (!compileCacheDir.isDirectory()) compileCacheDir.mkdirs();
        File node = new File(getApplicationInfo().nativeLibraryDir, "libnode.so");
        File program = new File(runtime, "packages/mobile-android/full-app/android-host.mjs");
        ProcessBuilder builder = new ProcessBuilder(node.getCanonicalPath(), "--use-bundled-ca", program.getCanonicalPath());
        builder.command().addAll(java.util.Arrays.asList(args));
        builder.directory(runtime);
        builder.environment().put("NODE_OPTIONS", "--use-bundled-ca");
        builder.environment().put("NODE_COMPILE_CACHE", compileCacheDir.getCanonicalPath());
        builder.environment().put("LD_LIBRARY_PATH", getApplicationInfo().nativeLibraryDir);
        builder.environment().put("HOME", getFilesDir().getCanonicalPath());
        builder.environment().put("TMPDIR", getCacheDir().getCanonicalPath());
        return builder;
    }

    Process launchArchive(String id, String method, boolean linked, String snapshot) throws Exception {
        File runtime = prepareRuntime();
        ProcessBuilder command = nodeCommand(runtime, "--archive", getFilesDir().getCanonicalPath(),
            id, method, linked ? "closed" : "recovery");
        if (snapshot != null) command.command().add(snapshot);
        command.redirectError(ProcessBuilder.Redirect.appendTo(logFile));
        if (destroyed) throw new IOException();
        return command.start();
    }

    private void startNode() {
        if (destroyed) return;
        Process started = null;
        try {
            File runtime = prepareRuntime();
            File ready = new File(getCacheDir(), "rph-ready-" + java.util.UUID.randomUUID() + ".json");
            if (destroyed) return;
            if (!logFile.getParentFile().isDirectory() && !logFile.getParentFile().mkdirs())
                throw new Exception("无法建立日志目录");
            rotateHostLogIfNeeded(logFile);
            File client = new File(runtime, "assets/rph-0.2/client.js");
            ProcessBuilder builder = nodeCommand(runtime, "--data-root", getFilesDir().getCanonicalPath(),
                "--client-bundle", client.getCanonicalPath(), "--ready-file", ready.getCanonicalPath(), "--shutdown-stdin");
            builder.redirectErrorStream(true);
            builder.redirectOutput(ProcessBuilder.Redirect.appendTo(logFile));
            synchronized (processLock) {
                if (destroyed) return;
                started = builder.start(); child = started;
            }
            long startedAt = android.os.SystemClock.elapsedRealtime();
            long deadline = startedAt + 120000;
            boolean loaded = false;
            boolean slowHintShown = false;
            while (!destroyed && started.isAlive() && android.os.SystemClock.elapsedRealtime() < deadline) {
                if (ready.isFile()) {
                    JSONObject value = new JSONObject(new String(Files.readAllBytes(ready.toPath()), StandardCharsets.UTF_8));
                    Files.deleteIfExists(ready.toPath());
                    String url = value.getString("url"), origin = value.getString("origin");
                    Uri uri = Uri.parse(url);
                    File lock = new File(getFilesDir(), "RoleplayHarness02/.desktop02-lock");
                    JSONObject owner = new JSONObject(new String(Files.readAllBytes(lock.toPath()), StandardCharsets.UTF_8));
                    if (!value.getBoolean("ok") || value.getLong("pid") <= 0
                        || value.getLong("pid") != owner.getLong("pid")
                        || !origin.equals("http://127.0.0.1:" + value.getInt("port"))
                        || !url.startsWith(origin + "/desktop02-connect#") || uri.getFragment() == null)
                        throw new Exception("本地引擎就绪信息无效");
                    lastOrigin = origin;
                    runOnUiThread(() -> {
                        if (destroyed || page == null || webLoadFailed) return;
                        // startNode is serialized after the prior process, and this new document
                        // has not been loaded yet. Never inherit a retired page's busy state.
                        if (turnBusy) updateTurnKeepAlive(false);
                        WebView initial = page;
                        initial.setVisibility(View.VISIBLE);
                        initial.loadUrl(url);
                        new Handler(Looper.getMainLooper()).postDelayed(() -> {
                            if (!destroyed && initial == page && !pageLoaded && !webLoadFailed) {
                                webLoadFailed = true;
                                writeDiagnostic("WEB_MAIN_TIMEOUT");
                                updateSplash(currentPercent, "手机页面加载超过 30 秒，请退出后查看日志。", true);
                            }
                        }, 30000);
                    });
                    loaded = true; break;
                }
                long elapsedMs = android.os.SystemClock.elapsedRealtime() - startedAt;
                if (!slowHintShown && elapsedMs >= 2400) {
                    slowHintShown = true;
                    updateSplash(60, "正在唤醒本地故事引擎…", false);
                }
                Thread.sleep(30);
            }
            if (destroyed) return;
            if (!loaded) {
                if (!started.isAlive()) throw new Exception("本地引擎启动失败，退出码 " + started.exitValue());
                throw new Exception("本地引擎启动超过 120 秒，请退出后查看日志。");
            }
            int exit = started.waitFor();
            if (!destroyed && lastOrigin != null && !archive.releasing(started))
                updateSplash(currentPercent, "本地引擎已停止，退出码 " + exit + "。请重新打开应用。", true);
        } catch (Exception error) {
            writeDiagnostic("ANDROID_HOST_START " + error.getClass().getSimpleName());
            updateSplash(currentPercent, "本地引擎启动失败。请确认存储空间充足，再重新加载。", true);
        } finally {
            if (started != null && started.isAlive()) stopNode(started);
            final Process ended = started;
            if (ended != null) runOnUiThread(() -> {
                if (!destroyed && child == ended && !ended.isAlive()) {
                    closeDocumentExport();
                    cancelPicker();
                    if (turnBusy) updateTurnKeepAlive(false);
                }
            });
        }
    }

    void stopNode(Process process) {
        synchronized (processLock) {
            if (stoppingChild == process) return;
            stoppingChild = process;
        }
        try {
            process.getOutputStream().write("shutdown\n".getBytes(StandardCharsets.UTF_8));
            process.getOutputStream().flush();
            process.getOutputStream().close();
        } catch (Exception ignored) {}
        process.destroy(); // Android SIGTERM，由 android-host 等待所有后端关闭。
        try {
            if (!process.waitFor(10, TimeUnit.SECONDS)) {
                Log.e(TAG, "Node 在 SIGTERM 后 10 秒仍未退出，强制回收本应用子进程");
                process.destroyForcibly();
                process.waitFor();
            }
        } catch (InterruptedException error) { Thread.currentThread().interrupt(); }
    }

    @Override
    public void onBackPressed() {
        handleBackRequest();
    }

    @Override
    public void onDestroy() {
        destroyed = true;
        dismissOpening();
        archive.close();
        closeDocumentExport();
        updateTurnKeepAlive(false);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && backInvokedCallback != null) {
            try { getOnBackInvokedDispatcher().unregisterOnBackInvokedCallback(backInvokedCallback); }
            catch (RuntimeException ignored) {}
            backInvokedCallback = null;
        }
        cancelPicker();
        synchronized (processLock) {
            final Process process = child;
            if (process != null && process.isAlive() && !archive.releasing(process)) new Thread(() -> stopNode(process), "rph-full-app-close").start();
        }
        if (page != null) page.destroy();
        super.onDestroy();
    }
}
