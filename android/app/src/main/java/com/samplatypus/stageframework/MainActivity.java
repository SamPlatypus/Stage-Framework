package com.samplatypus.stageframework;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.text.TextUtils;
import android.view.LayoutInflater;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewConfiguration;
import android.webkit.DownloadListener;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.LinearLayout;
import android.widget.RadioButton;
import android.widget.RadioGroup;
import android.widget.TextView;
import android.widget.Toast;

import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.webkit.WebViewAssetLoader;

import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class MainActivity extends AppCompatActivity {

    private static final String PREFS_NAME = "stage_framework_prefs";
    private static final String KEY_MODE = "mode";
    private static final String KEY_SERVER_URL = "server_url";
    private static final String KEY_FAB_X = "fab_x";
    private static final String KEY_FAB_Y = "fab_y";

    private static final String MODE_BUNDLED = "bundled";
    private static final String MODE_SERVER = "server";

    private static final String ASSET_DOMAIN = "appassets.androidplatform.net";
    private static final String BUNDLED_URL = "https://" + ASSET_DOMAIN + "/index.html";

    private SharedPreferences prefs;
    private FrameLayout rootContainer;
    private WebView webView;
    private LinearLayout errorOverlay;
    private TextView errorMessage;
    private ImageButton btnSettings;
    private WebViewAssetLoader assetLoader;

    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private PermissionRequest pendingPermissionRequest;
    private ValueCallback<Uri[]> filePathCallback;

    private ActivityResultLauncher<String> audioPermissionLauncher;
    private ActivityResultLauncher<Intent> fileChooserLauncher;

    @SuppressLint({"SetJavaScriptEnabled", "ClickableViewAccessibility"})
    @Override
    protected void onCreate(@Nullable Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);

        prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        rootContainer = findViewById(R.id.rootContainer);
        webView = findViewById(R.id.webView);
        errorOverlay = findViewById(R.id.errorOverlay);
        errorMessage = findViewById(R.id.errorMessage);
        btnSettings = findViewById(R.id.btnSettings);

        ViewCompat.setOnApplyWindowInsetsListener(rootContainer, (view, windowInsets) -> {
            Insets insets = windowInsets.getInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.ime()
            );
            view.setPadding(insets.left, insets.top, insets.right, insets.bottom);
            return WindowInsetsCompat.CONSUMED;
        });

        registerLaunchers();
        setupAssetLoader();
        setupWebView();
        setupErrorButtons();
        setupDraggableSettingsButton();
        setupBackNavigation();

        loadActiveMode();
    }

    private void registerLaunchers() {
        audioPermissionLauncher = registerForActivityResult(
                new ActivityResultContracts.RequestPermission(),
                granted -> {
                    if (pendingPermissionRequest != null) {
                        if (granted) {
                            pendingPermissionRequest.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
                        } else {
                            pendingPermissionRequest.deny();
                            Toast.makeText(this, "Microphone permission denied", Toast.LENGTH_SHORT).show();
                        }
                        pendingPermissionRequest = null;
                    }
                }
        );

        fileChooserLauncher = registerForActivityResult(
                new ActivityResultContracts.StartActivityForResult(),
                result -> {
                    if (filePathCallback == null) {
                        return;
                    }
                    Uri[] uris = null;
                    if (result.getResultCode() == Activity.RESULT_OK && result.getData() != null) {
                        Intent data = result.getData();
                        if (data.getClipData() != null && data.getClipData().getItemCount() > 0) {
                            int count = data.getClipData().getItemCount();
                            uris = new Uri[count];
                            for (int i = 0; i < count; i++) {
                                uris[i] = data.getClipData().getItemAt(i).getUri();
                            }
                        } else if (data.getData() != null) {
                            uris = new Uri[]{data.getData()};
                        }
                    }
                    filePathCallback.onReceiveValue(uris);
                    filePathCallback = null;
                }
        );
    }

    private void setupAssetLoader() {
        assetLoader = new WebViewAssetLoader.Builder()
                .setDomain(ASSET_DOMAIN)
                .addPathHandler("/", new WebViewAssetLoader.AssetsPathHandler(this))
                .build();
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void setupWebView() {
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        settings.setLoadWithOverviewMode(true);
        settings.setUseWideViewPort(true);
        settings.setBuiltInZoomControls(true);
        settings.setDisplayZoomControls(false);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);

        webView.setBackgroundColor(Color.parseColor("#0D1117"));

        webView.setWebViewClient(new WebViewClient() {
            @Nullable
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (ASSET_DOMAIN.equalsIgnoreCase(uri.getHost())) {
                    String path = uri.getPath();
                    if (path == null || path.isEmpty() || "/".equals(path)) {
                        uri = uri.buildUpon().path("/www/index.html").build();
                    } else if (path.endsWith("/")) {
                        uri = uri.buildUpon().path("/www" + path + "index.html").build();
                    } else if (!path.startsWith("/www/")) {
                        uri = uri.buildUpon().path("/www" + path).build();
                    }
                    return assetLoader.shouldInterceptRequest(uri);
                }
                return super.shouldInterceptRequest(view, request);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase();
                if (!"http".equals(scheme) && !"https".equals(scheme)) {
                    return true;
                }
                if (isInternalUrl(uri)) {
                    return false;
                }
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, uri));
                } catch (Exception ignored) {
                    Toast.makeText(MainActivity.this, "No app found to open link", Toast.LENGTH_SHORT).show();
                }
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                if (!isFinishing() && errorOverlay.getVisibility() != View.VISIBLE) {
                    webView.setVisibility(View.VISIBLE);
                }
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                super.onReceivedError(view, request, error);
                if (request.isForMainFrame() && MODE_SERVER.equals(getMode())) {
                    String failingUrl = request.getUrl() != null ? request.getUrl().toString() : getServerUrl();
                    String desc = error != null && error.getDescription() != null
                            ? error.getDescription().toString()
                            : "Connection failed";
                    showErrorOverlay("URL: " + failingUrl + "\n" + desc);
                }
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(PermissionRequest request) {
                runOnUiThread(() -> {
                    for (String res : request.getResources()) {
                        if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(res)) {
                            if (ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.RECORD_AUDIO)
                                    == PackageManager.PERMISSION_GRANTED) {
                                request.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
                            } else {
                                if (pendingPermissionRequest != null) {
                                    pendingPermissionRequest.deny();
                                }
                                pendingPermissionRequest = request;
                                audioPermissionLauncher.launch(Manifest.permission.RECORD_AUDIO);
                            }
                            return;
                        }
                    }
                    request.deny();
                });
            }

            @Override
            public boolean onShowFileChooser(
                    WebView webView,
                    ValueCallback<Uri[]> callback,
                    FileChooserParams fileChooserParams
            ) {
                if (filePathCallback != null) {
                    filePathCallback.onReceiveValue(null);
                }
                filePathCallback = callback;
                Intent intent = fileChooserParams != null
                        ? fileChooserParams.createIntent()
                        : new Intent(Intent.ACTION_GET_CONTENT).setType("*/*");
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                try {
                    fileChooserLauncher.launch(intent);
                } catch (Exception e) {
                    filePathCallback = null;
                    Toast.makeText(MainActivity.this, "Cannot open file picker", Toast.LENGTH_SHORT).show();
                    return false;
                }
                return true;
            }
        });

        webView.setDownloadListener(new DownloadListener() {
            @Override
            public void onDownloadStart(String url, String userAgent, String contentDisposition, String mimetype, long contentLength) {
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
                } catch (Exception ignored) {
                    Toast.makeText(MainActivity.this, "Download not supported for this link", Toast.LENGTH_SHORT).show();
                }
            }
        });
    }

    private boolean isInternalUrl(Uri uri) {
        String host = uri.getHost();
        if (host == null) {
            return false;
        }
        if (ASSET_DOMAIN.equalsIgnoreCase(host)) {
            return true;
        }
        if ("localhost".equalsIgnoreCase(host) || "127.0.0.1".equals(host)) {
            return true;
        }
        String savedServer = getServerUrl();
        if (!TextUtils.isEmpty(savedServer)) {
            Uri serverUri = Uri.parse(savedServer);
            return host.equalsIgnoreCase(serverUri.getHost()) && uri.getPort() == serverUri.getPort();
        }
        return false;
    }

    private void setupErrorButtons() {
        Button btnRetry = findViewById(R.id.btnRetryServer);
        Button btnEdit = findViewById(R.id.btnEditServer);
        Button btnBundled = findViewById(R.id.btnUseBundled);

        btnRetry.setOnClickListener(v -> loadActiveMode());
        btnEdit.setOnClickListener(v -> showSettingsDialog());
        btnBundled.setOnClickListener(v -> {
            saveModeAndUrl(MODE_BUNDLED, getServerUrl());
            loadActiveMode();
        });
    }

    @SuppressLint("ClickableViewAccessibility")
    private void setupDraggableSettingsButton() {
        final int touchSlop = ViewConfiguration.get(this).getScaledTouchSlop();

        rootContainer.post(() -> {
            float savedX = prefs.getFloat(KEY_FAB_X, -1f);
            float savedY = prefs.getFloat(KEY_FAB_Y, -1f);
            if (savedX >= 0 && savedY >= 0) {
                btnSettings.setX(clamp(savedX, 0f, Math.max(0f, rootContainer.getWidth() - btnSettings.getWidth())));
                btnSettings.setY(clamp(savedY, 0f, Math.max(0f, rootContainer.getHeight() - btnSettings.getHeight())));
            }
        });

        btnSettings.setOnTouchListener(new View.OnTouchListener() {
            private float downRawX;
            private float downRawY;
            private float startX;
            private float startY;
            private boolean dragging;

            @Override
            public boolean onTouch(View v, MotionEvent event) {
                switch (event.getActionMasked()) {
                    case MotionEvent.ACTION_DOWN:
                        downRawX = event.getRawX();
                        downRawY = event.getRawY();
                        startX = v.getX();
                        startY = v.getY();
                        dragging = false;
                        v.setAlpha(1.0f);
                        return true;
                    case MotionEvent.ACTION_MOVE:
                        float dx = event.getRawX() - downRawX;
                        float dy = event.getRawY() - downRawY;
                        if (!dragging && (Math.abs(dx) > touchSlop || Math.abs(dy) > touchSlop)) {
                            dragging = true;
                        }
                        if (dragging) {
                            float maxX = Math.max(0f, rootContainer.getWidth() - v.getWidth());
                            float maxY = Math.max(0f, rootContainer.getHeight() - v.getHeight());
                            v.setX(clamp(startX + dx, 0f, maxX));
                            v.setY(clamp(startY + dy, 0f, maxY));
                        }
                        return true;
                    case MotionEvent.ACTION_UP:
                    case MotionEvent.ACTION_CANCEL:
                        v.setAlpha(0.78f);
                        if (dragging) {
                            prefs.edit()
                                    .putFloat(KEY_FAB_X, v.getX())
                                    .putFloat(KEY_FAB_Y, v.getY())
                                    .apply();
                        } else if (event.getActionMasked() == MotionEvent.ACTION_UP) {
                            showSettingsDialog();
                        }
                        return true;
                    default:
                        return false;
                }
            }
        });
    }

    private void setupBackNavigation() {
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (errorOverlay.getVisibility() == View.VISIBLE) {
                    saveModeAndUrl(MODE_BUNDLED, getServerUrl());
                    loadActiveMode();
                    return;
                }
                if (webView.canGoBack()) {
                    webView.goBack();
                } else {
                    setEnabled(false);
                    getOnBackPressedDispatcher().onBackPressed();
                }
            }
        });
    }

    private String getMode() {
        return prefs.getString(KEY_MODE, MODE_BUNDLED);
    }

    private String getServerUrl() {
        return prefs.getString(KEY_SERVER_URL, "");
    }

    private void saveModeAndUrl(String mode, String serverUrl) {
        prefs.edit()
                .putString(KEY_MODE, mode)
                .putString(KEY_SERVER_URL, serverUrl)
                .apply();
    }

    private void loadActiveMode() {
        errorOverlay.setVisibility(View.GONE);
        webView.setVisibility(View.VISIBLE);

        if (MODE_SERVER.equals(getMode())) {
            String serverUrl = normalizeServerUrl(getServerUrl());
            if (TextUtils.isEmpty(serverUrl)) {
                saveModeAndUrl(MODE_BUNDLED, "");
                webView.loadUrl(BUNDLED_URL);
                Toast.makeText(this, "No server URL saved — loaded Bundled Offline UI", Toast.LENGTH_SHORT).show();
            } else {
                webView.loadUrl(serverUrl + "/");
            }
        } else {
            webView.loadUrl(BUNDLED_URL);
        }
    }

    private void showErrorOverlay(String message) {
        runOnUiThread(() -> {
            errorMessage.setText(message);
            webView.setVisibility(View.GONE);
            errorOverlay.setVisibility(View.VISIBLE);
        });
    }

    private void showSettingsDialog() {
        View view = LayoutInflater.from(this).inflate(R.layout.dialog_server_settings, null, false);
        TextView txtCurrentStatus = view.findViewById(R.id.txtCurrentStatus);
        RadioGroup rgMode = view.findViewById(R.id.rgMode);
        RadioButton rbBundled = view.findViewById(R.id.rbBundled);
        RadioButton rbServer = view.findViewById(R.id.rbServer);
        EditText etServerUrl = view.findViewById(R.id.etServerUrl);
        TextView txtTestStatus = view.findViewById(R.id.txtTestStatus);
        Button btnTest = view.findViewById(R.id.btnTestConnection);
        Button btnReload = view.findViewById(R.id.btnReloadPage);

        String currentMode = getMode();
        String savedUrl = getServerUrl();
        etServerUrl.setText(savedUrl);

        if (MODE_SERVER.equals(currentMode) && !TextUtils.isEmpty(savedUrl)) {
            txtCurrentStatus.setText("Active: Local Server (" + savedUrl + ")");
            rbServer.setChecked(true);
            etServerUrl.setEnabled(true);
        } else {
            txtCurrentStatus.setText("Active: Bundled Offline UI");
            rbBundled.setChecked(true);
            etServerUrl.setEnabled(false);
        }

        rgMode.setOnCheckedChangeListener((group, checkedId) ->
                etServerUrl.setEnabled(checkedId == R.id.rbServer)
        );

        AlertDialog dialog = new AlertDialog.Builder(this)
                .setTitle("Stage Framework Connection")
                .setView(view)
                .setNegativeButton("Cancel", null)
                .setPositiveButton("Save & Load", null)
                .create();

        btnReload.setOnClickListener(v -> {
            dialog.dismiss();
            errorOverlay.setVisibility(View.GONE);
            webView.setVisibility(View.VISIBLE);
            webView.reload();
        });

        btnTest.setOnClickListener(v -> {
            String normalized = normalizeServerUrl(etServerUrl.getText().toString());
            if (TextUtils.isEmpty(normalized)) {
                txtTestStatus.setVisibility(View.VISIBLE);
                txtTestStatus.setTextColor(Color.parseColor("#F87171"));
                txtTestStatus.setText("Enter a server URL first (e.g. http://192.168.1.50:3000).");
                return;
            }
            etServerUrl.setText(normalized);
            txtTestStatus.setVisibility(View.VISIBLE);
            txtTestStatus.setTextColor(Color.parseColor("#9DA7B3"));
            txtTestStatus.setText("Testing " + normalized + " ...");
            btnTest.setEnabled(false);

            executor.execute(() -> {
                TestResult result = testServerReachable(normalized);
                runOnUiThread(() -> {
                    btnTest.setEnabled(true);
                    txtTestStatus.setTextColor(result.ok
                            ? Color.parseColor("#2DD4BF")
                            : Color.parseColor("#F87171"));
                    txtTestStatus.setText(result.message);
                });
            });
        });

        dialog.setOnShowListener(d -> {
            Button saveBtn = dialog.getButton(AlertDialog.BUTTON_POSITIVE);
            saveBtn.setOnClickListener(v -> {
                boolean useServer = rbServer.isChecked();
                String normalized = normalizeServerUrl(etServerUrl.getText().toString());
                if (useServer && TextUtils.isEmpty(normalized)) {
                    txtTestStatus.setVisibility(View.VISIBLE);
                    txtTestStatus.setTextColor(Color.parseColor("#F87171"));
                    txtTestStatus.setText("Please enter a valid local server URL.");
                    return;
                }
                saveModeAndUrl(useServer ? MODE_SERVER : MODE_BUNDLED, normalized);
                dialog.dismiss();
                loadActiveMode();
            });
        });

        dialog.show();
    }

    private TestResult testServerReachable(String baseUrl) {
        TestResult health = probeUrl(baseUrl + "/api/health");
        if (health.ok) {
            return new TestResult(true, "Reachable! /api/health responded (HTTP " + health.code + ").");
        }
        TestResult root = probeUrl(baseUrl + "/");
        if (root.ok) {
            return new TestResult(true, "Server reachable (HTTP " + root.code + "). Note: /api/health returned HTTP " + health.code + ".");
        }
        return new TestResult(false, "Unreachable: " + root.message);
    }

    private TestResult probeUrl(String targetUrl) {
        HttpURLConnection conn = null;
        try {
            URL url = new URL(targetUrl);
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(3000);
            conn.setReadTimeout(3000);
            conn.setInstanceFollowRedirects(true);
            int code = conn.getResponseCode();
            return new TestResult(code >= 200 && code < 400, code, "HTTP " + code);
        } catch (Exception e) {
            String msg = e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName();
            return new TestResult(false, 0, msg);
        } finally {
            if (conn != null) {
                conn.disconnect();
            }
        }
    }

    private static String normalizeServerUrl(@Nullable String raw) {
        if (raw == null) {
            return "";
        }
        String trimmed = raw.trim();
        if (trimmed.isEmpty()) {
            return "";
        }
        if (!trimmed.startsWith("http://") && !trimmed.startsWith("https://")) {
            trimmed = "http://" + trimmed;
        }
        while (trimmed.endsWith("/")) {
            trimmed = trimmed.substring(0, trimmed.length() - 1);
        }
        try {
            Uri uri = Uri.parse(trimmed);
            if (TextUtils.isEmpty(uri.getHost())) {
                return "";
            }
            return trimmed;
        } catch (Exception e) {
            return "";
        }
    }

    private static float clamp(float value, float min, float max) {
        return Math.max(min, Math.min(max, value));
    }

    @Override
    protected void onDestroy() {
        executor.shutdownNow();
        if (webView != null) {
            webView.destroy();
        }
        super.onDestroy();
    }

    private static final class TestResult {
        final boolean ok;
        final int code;
        final String message;

        TestResult(boolean ok, String message) {
            this(ok, 0, message);
        }

        TestResult(boolean ok, int code, String message) {
            this.ok = ok;
            this.code = code;
            this.message = message;
        }
    }
}
