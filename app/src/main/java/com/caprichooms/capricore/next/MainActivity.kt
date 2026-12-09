package com.caprichooms.capricore.next

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewAssetLoader.AssetsPathHandler
import androidx.webkit.WebViewAssetLoader.InternalStoragePathHandler
import org.json.JSONObject
import java.io.File

/**
 * Hosts the CapriCore interface (assets/web) in a WebView. The page is served
 * from https://appassets.androidplatform.net/ so the source's absolute paths
 * (/brand/..., /default/...) keep working:
 *   /pack/        -> assets/capri-pack/   (Capri art pack bundled in the APK)
 *   /files-pack/  -> <app files>/capri-pack/  (art pack copied onto the phone)
 *   /             -> assets/web/
 */
class MainActivity : Activity() {
    private lateinit var web: WebView

    private class Prefixed(
        private val inner: AssetsPathHandler,
        private val prefix: String,
    ) : WebViewAssetLoader.PathHandler {
        override fun handle(path: String): WebResourceResponse? = inner.handle(prefix + path)
    }

    private inner class Bridge {
        @JavascriptInterface
        fun info(): String {
            val version = packageManager.getPackageInfo(packageName, 0).versionName ?: "dev"
            return JSONObject().put("versionName", version).put("core", "1.4.3").toString()
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val packDir = File(filesDir, "capri-pack").apply { mkdirs() }
        val assets = AssetsPathHandler(this)
        val loader = WebViewAssetLoader.Builder()
            .addPathHandler("/pack/", Prefixed(assets, "capri-pack/"))
            .addPathHandler("/files-pack/", InternalStoragePathHandler(this, packDir))
            .addPathHandler("/", Prefixed(assets, "web/"))
            .build()

        if ((applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
            WebView.setWebContentsDebuggingEnabled(true)
        }
        web = WebView(this).apply {
            setBackgroundColor(Color.parseColor("#080d13"))
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.mediaPlaybackRequiresUserGesture = false
            addJavascriptInterface(Bridge(), "CapriNative")
            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(
                    view: WebView,
                    request: WebResourceRequest,
                ): WebResourceResponse? = loader.shouldInterceptRequest(request.url)

                override fun shouldOverrideUrlLoading(
                    view: WebView,
                    request: WebResourceRequest,
                ): Boolean {
                    if (request.url.host == WebViewAssetLoader.DEFAULT_DOMAIN) return false
                    startActivity(Intent(Intent.ACTION_VIEW, request.url))
                    return true
                }
            }
        }
        setContentView(web)
        if (savedInstanceState == null) {
            web.loadUrl("https://${WebViewAssetLoader.DEFAULT_DOMAIN}/index.html")
        } else {
            web.restoreState(savedInstanceState)
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        web.saveState(outState)
    }

    @Suppress("DEPRECATION", "OVERRIDE_DEPRECATION")
    override fun onBackPressed() {
        // Let the page close an open sheet first, then leave the app.
        web.evaluateJavascript("window.capriBack ? window.capriBack() : false") { closed ->
            if (closed != "true") super.onBackPressed()
        }
    }
}
