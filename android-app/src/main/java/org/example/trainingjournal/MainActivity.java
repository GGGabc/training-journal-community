package org.example.trainingjournal;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Bitmap;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Bundle;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.webkit.CookieManager;
import android.webkit.ServiceWorkerController;
import android.webkit.SslErrorHandler;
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
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;
import org.json.JSONArray;
import org.json.JSONException;
import java.net.URI;
import java.util.Locale;

public final class MainActivity extends Activity {
    private static final String DEFAULT_HOME = "https://fitness.example.org/fitness/";
    private static final int OPEN_BACKUP = 312;
    private WebView web;
    private FrameLayout page;
    private LinearLayout notice;
    private TextView serverName, errorTitle, errorBody;
    private ProgressBar progress;
    private ValueCallback<Uri[]> upload;
    private BackupTransfer backups;
    private String home, observedWebPreference;
    private boolean mainPageFailed;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        backups = new BackupTransfer(this);
        home = serverHome(getPreferences(MODE_PRIVATE).getString("server", DEFAULT_HOME));
        if (home == null) home = DEFAULT_HOME;
        LinearLayout column = new LinearLayout(this);
        column.setOrientation(LinearLayout.VERTICAL);
        column.setFitsSystemWindows(true);
        column.setBackgroundColor(getColor(R.color.journal_paper));
        setContentView(column);

        LinearLayout toolbar = new LinearLayout(this);
        toolbar.setGravity(Gravity.CENTER_VERTICAL);
        toolbar.setPadding(dp(12), 0, dp(4), 0);
        toolbar.setBackgroundColor(getColor(R.color.journal_toolbar));
        column.addView(toolbar, -1, dp(48));
        serverName = new TextView(this);
        serverName.setSingleLine(true);
        serverName.setEllipsize(android.text.TextUtils.TruncateAt.END);
        serverName.setTextColor(getColor(R.color.journal_ink));
        serverName.setTextSize(13);
        toolbar.addView(serverName, new LinearLayout.LayoutParams(0, -2, 1));
        Button settings = new Button(this, null, android.R.attr.borderlessButtonStyle);
        settings.setText("服务器设置");
        settings.setTextColor(getColor(R.color.journal_ink));
        settings.setOnClickListener(v -> serverSettings());
        toolbar.addView(settings, -2, -1);

        progress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progress.setMax(100);
        column.addView(progress, -1, dp(3));
        page = new FrameLayout(this);
        column.addView(page, new LinearLayout.LayoutParams(-1, 0, 1));
        notice = new LinearLayout(this);
        notice.setOrientation(LinearLayout.VERTICAL);
        notice.setGravity(Gravity.CENTER);
        notice.setPadding(dp(24), dp(16), dp(24), dp(16));
        notice.setBackgroundColor(getColor(R.color.journal_paper));
        errorTitle = label(notice, 22);
        errorBody = label(notice, 16);
        Button retry = new Button(this);
        retry.setText("重新打开");
        retry.setOnClickListener(v -> {
            if (web == null) startWebView(); else web.loadUrl(home);
        });
        notice.addView(retry);
        page.addView(notice, -1, -1);
        startWebView();
    }

    private TextView label(LinearLayout parent, int size) {
        TextView view = new TextView(this);
        view.setTextColor(getColor(R.color.journal_ink));
        view.setTextSize(size);
        view.setGravity(Gravity.CENTER);
        view.setPadding(0, 0, 0, dp(14));
        parent.addView(view, -1, -2);
        return view;
    }

    private void startWebView() {
        serverName.setText("服务器  " + Uri.parse(home).getEncodedAuthority());
        try {
            web = new WebView(this);
        } catch (RuntimeException e) {
            showError("请启用安卓系统 WebView", "请在系统设置中启用 Android 系统 WebView，或通过应用商店和系统更新安装可用版本。");
            return;
        }
        notice.setVisibility(View.GONE);
        page.addView(web, 0, new FrameLayout.LayoutParams(-1, -1));
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setAllowFileAccessFromFileURLs(false);
        s.setAllowUniversalAccessFromFileURLs(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setUserAgentString(s.getUserAgentString() + " TrainingJournalAndroid/1.1");
        ServiceWorkerController.getInstance().getServiceWorkerWebSettings().setAllowFileAccess(false);
        ServiceWorkerController.getInstance().getServiceWorkerWebSettings().setAllowContentAccess(false);
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);
        WebView.setWebContentsDebuggingEnabled(false);
        web.setWebViewClient(new JournalClient());
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onProgressChanged(WebView view, int percent) {
                if (view != web) return;
                progress.setProgress(percent);
                progress.setVisibility(percent < 100 && !mainPageFailed ? View.VISIBLE : View.INVISIBLE);
            }
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (view != web || !isJournalPage(view.getUrl())) {
                    callback.onReceiveValue(null);
                    return true;
                }
                closeUpload();
                upload = callback;
                Intent pick = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("*/*").putExtra(Intent.EXTRA_MIME_TYPES,
                        new String[]{"application/json","text/json","text/plain","application/octet-stream"});
                try { startActivityForResult(pick, OPEN_BACKUP); }
                catch (ActivityNotFoundException e) { closeUpload(); toast("手机上没有可选择备份的系统文件应用。"); }
                return true;
            }
        });
        web.setDownloadListener((url, agent, disposition, type, length) -> {
            if (web != null && isJournalPage(web.getUrl()) && url != null && url.startsWith("blob:")) {
                backups.start(web, origin(home), url);
            }
        });
        web.loadUrl(home);
    }

    private final class JournalClient extends WebViewClient {
        @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            if (view != web) return true;
            if (!request.isForMainFrame()) return !origin(home).equals(origin(request.getUrl().toString()));
            String href = request.getUrl().toString();
            if (isJournalPage(href)) return false;
            String other = serverHome(href);
            if (other != null && request.hasGesture() && !origin(other).equals(origin(home))) {
                new AlertDialog.Builder(MainActivity.this).setTitle("切换训练服务器？")
                    .setMessage("将在 " + origin(other) + " 单独登录。")
                    .setNegativeButton("取消", null).setPositiveButton("打开服务器", (dialog, which) -> openServer(other)).show();
            }
            return true;
        }

        @Override public void onPageStarted(WebView view, String url, Bitmap favicon) {
            if (view != web) return;
            if (!isJournalPage(url)) { view.stopLoading(); showError("无法打开这个地址", "请在服务器设置中选择训练手记的 HTTPS 入口。"); return; }
            closeUpload();
            backups.detach();
            observedWebPreference = null;
            mainPageFailed = false;
            notice.setVisibility(View.GONE);
            view.setVisibility(View.VISIBLE);
            progress.setVisibility(View.VISIBLE);
        }

        @Override public void onPageFinished(WebView view, String url) {
            if (view != web || mainPageFailed || !isJournalPage(url)) return;
            CookieManager.getInstance().flush();
            backups.attach(view, origin(home));
            view.evaluateJavascript("'noModule' in document.createElement('script') && typeof Object.hasOwn === 'function' "
                + "&& typeof Promise.allSettled === 'function' && typeof HTMLDialogElement !== 'undefined' "
                + "&& 'showModal' in HTMLDialogElement.prototype", supported -> {
                if (view == web && !mainPageFailed && "false".equals(supported))
                    showError("请更新安卓系统 WebView", "请在应用商店或系统更新中更新 Android 系统 WebView，然后重新打开训练手记。");
            });
            readWebServer(false);
        }

        @Override public void onReceivedError(WebView view, WebResourceRequest req, WebResourceError error) {
            if (view == web && req.isForMainFrame())
                showError("暂时连不上训练手记", "请检查手机网络和服务器地址，然后重试。");
        }
        @Override public void onReceivedHttpError(WebView view, WebResourceRequest req, WebResourceResponse response) {
            if (view == web && req.isForMainFrame() && response.getStatusCode() >= 400)
                showError("服务器暂时无法打开", "服务器返回 " + response.getStatusCode() + "。请稍后重试，或检查服务器地址。");
        }
        @Override public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
            handler.cancel();
            if (view == web && isJournalPage(error.getUrl()))
                showError("无法验证服务器证书", "请检查手机日期、时间和服务器的 HTTPS 证书，然后重试。");
        }
    }

    private static String origin(String url) {
        if (url == null) return "";
        try {
            URI uri = new URI(url);
            if (!"https".equalsIgnoreCase(uri.getScheme()) || uri.getRawUserInfo() != null
                || uri.getHost() == null || uri.getPort() == 0 || uri.getPort() > 65535) return "";
            String host = uri.getHost().toLowerCase(Locale.ROOT);
            return "https://" + host + (uri.getPort() > 0 && uri.getPort() != 443 ? ":" + uri.getPort() : "");
        } catch (Exception e) { return ""; }
    }

    private static String serverHome(String input) {
        if (input == null) return null;
        String value = input.trim();
        String base = origin(value);
        if (base.isEmpty()) return null;
        Uri uri = Uri.parse(value);
        String path = uri.getEncodedPath();
        if (uri.getEncodedQuery() != null || uri.getEncodedFragment() != null ||
            !(path == null || path.isEmpty() || "/".equals(path) || "/fitness".equals(path) || "/fitness/".equals(path))) return null;
        return base + "/fitness/";
    }

    private boolean isJournalPage(String href) {
        if (href == null || !origin(home).equals(origin(href))) return false;
        String path = Uri.parse(href).getEncodedPath();
        return "/fitness/".equals(path) || "/fitness".equals(path) || "/fitness/index.html".equals(path);
    }

    private void serverSettings() {
        LinearLayout box = new LinearLayout(this);
        box.setPadding(dp(20), 0, dp(20), 0);
        EditText entry = new EditText(this);
        entry.setSingleLine(true);
        entry.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        entry.setText(getPreferences(MODE_PRIVATE).getString("server", home));
        entry.setSelectAllOnFocus(true);
        box.addView(entry, -1, -2);
        AlertDialog dialog = new AlertDialog.Builder(this).setTitle("服务器地址")
            .setMessage("使用训练手记服务器的 HTTPS 地址。更换服务器后需重新登录。")
            .setView(box).setNegativeButton("取消", null).setPositiveButton("保存并打开", null)
            .setNeutralButton("恢复默认", null).create();
        dialog.setOnShowListener(ignored -> {
            dialog.getButton(AlertDialog.BUTTON_NEUTRAL).setOnClickListener(v -> entry.setText(DEFAULT_HOME));
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
                String next = serverHome(entry.getText().toString());
                if (next == null) { entry.setError("请输入 HTTPS 根地址或 /fitness/ 入口。"); return; }
                dialog.dismiss();
                openServer(next);
            });
        });
        dialog.show();
    }

    private void openServer(String next) {
        getPreferences(MODE_PRIVATE).edit().putString("server", next).apply();
        home = next;
        observedWebPreference = null;
        closeUpload();
        backups.detach();
        disposeWeb();
        startWebView();
    }

    // Preserve an explicit change made using the web app's own server setting as well.
    private void readWebServer(boolean saveChange) {
        WebView current = web;
        if (current == null || !isJournalPage(current.getUrl())) return;
        current.evaluateJavascript("localStorage.getItem('fitness-journal.server.v2') || ''", json -> {
            if (current != web || json == null) return;
            try {
                String selected = new JSONArray("[" + json + "]").optString(0, "");
                String valid = serverHome(selected);
                if (saveChange && observedWebPreference != null && !observedWebPreference.equals(selected) && valid != null)
                    getPreferences(MODE_PRIVATE).edit().putString("server", valid).apply();
                observedWebPreference = selected;
            } catch (JSONException ignored) { }
        });
    }

    private void showError(String title, String body) {
        mainPageFailed = true;
        errorTitle.setText(title);
        errorBody.setText(body);
        progress.setVisibility(View.INVISIBLE);
        if (web != null) web.setVisibility(View.INVISIBLE);
        notice.setVisibility(View.VISIBLE);
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        Uri picked = result == RESULT_OK && data != null ? data.getData() : null;
        if (picked != null && !"content".equals(picked.getScheme())) picked = null;
        if (request == OPEN_BACKUP && upload != null) {
            ValueCallback<Uri[]> callback = upload;
            upload = null;
            callback.onReceiveValue(picked != null && web != null && isJournalPage(web.getUrl()) ? new Uri[]{picked} : null);
        } else if (request == BackupTransfer.CREATE_DOCUMENT) {
            backups.finish(picked);
        }
    }

    private void closeUpload() {
        if (upload != null) { upload.onReceiveValue(null); upload = null; }
    }

    @Override public void onBackPressed() {
        if (web != null && web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }
    @Override protected void onPause() {
        if (web != null) {
            readWebServer(true);
            web.onPause();
            CookieManager.getInstance().flush();
        }
        super.onPause();
    }
    @Override protected void onResume() {
        super.onResume();
        if (web != null) web.onResume();
    }
    private void disposeWeb() {
        if (web == null) return;
        WebView old = web;
        web = null;
        page.removeView(old);
        old.stopLoading();
        old.destroy();
    }
    @Override protected void onDestroy() {
        closeUpload();
        backups.detach();
        disposeWeb();
        super.onDestroy();
    }
    private int dp(float value) { return Math.round(value * getResources().getDisplayMetrics().density); }
    private void toast(String value) { Toast.makeText(this, value, Toast.LENGTH_LONG).show(); }
}
