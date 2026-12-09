package com.caprichooms.capricore.next

import android.app.Activity
import android.webkit.JavascriptInterface
import android.webkit.WebView
import org.json.JSONObject

/** The only door between the page and native code (window.CapriNative). */
class NativeBridge(
    private val activity: Activity,
    private val web: WebView,
) {
    private val keys = SecureKeys(activity)
    private val chatClient = ChatClient(keys) { emit(it) }
    private val speaker = FishSpeaker(keys) { emit(it) }

    private fun emit(json: JSONObject) {
        val text = json.toString().replace("\u2028", "\\u2028").replace("\u2029", "\\u2029")
        activity.runOnUiThread {
            web.evaluateJavascript("window.__capriNative&&window.__capriNative($text)", null)
        }
    }

    private fun validId(id: String) = ID.matches(id)

    @JavascriptInterface
    fun info(): String {
        val version = activity.packageManager.getPackageInfo(activity.packageName, 0).versionName ?: "dev"
        return JSONObject().put("versionName", version).put("core", "1.4.3").toString()
    }

    @JavascriptInterface
    fun hasKey(id: String): Boolean = validId(id) && keys.has(id)

    @JavascriptInterface
    fun saveKey(id: String, value: String): Boolean {
        if (!validId(id) || value.isBlank()) return false
        keys.put(id, value.trim())
        return true
    }

    @JavascriptInterface
    fun clearKey(id: String) {
        if (validId(id)) keys.remove(id)
    }

    @JavascriptInterface
    fun chat(requestId: String, json: String) {
        if (validId(requestId)) chatClient.chat(requestId, JSONObject(json))
    }

    @JavascriptInterface
    fun cancelChat(requestId: String) {
        if (validId(requestId)) chatClient.cancel(requestId)
    }

    @JavascriptInterface
    fun listModels(requestId: String, json: String) {
        if (validId(requestId)) chatClient.listModels(requestId, JSONObject(json))
    }

    @JavascriptInterface
    fun speak(text: String, json: String) {
        if (text.isNotBlank()) speaker.speak(text, JSONObject(json))
    }

    @JavascriptInterface
    fun stopSpeaking() = speaker.stop()

    private companion object {
        val ID = Regex("^[a-zA-Z0-9_-]{1,64}$")
    }
}
