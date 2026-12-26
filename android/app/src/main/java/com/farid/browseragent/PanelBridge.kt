package com.farid.browseragent

import android.webkit.JavascriptInterface
import org.json.JSONArray
import org.json.JSONObject

/**
 * JavascriptInterface attached ONLY to panelWebView (loaded from appassets.androidplatform.net).
 * External web pages in browserWebView never receive this interface.
 */
class PanelBridge(
    private val store: SecureStore,
    private val host: MainActivity
) {
    @JavascriptInterface
    fun storageGet(keysSpec: String): String = store.getJson(keysSpec)

    @JavascriptInterface
    fun storageSet(objJson: String) {
        store.setJson(objJson)
    }

    @JavascriptInterface
    fun storageRemove(keysJson: String) {
        store.removeJson(keysJson)
    }

    @JavascriptInterface
    fun runtimeSendMessage(msgJson: String): String {
        val msg = try { JSONObject(msgJson) } catch (_: Throwable) {
            return JSONObject().put("ok", false).put("error", "bad-json").toString()
        }
        val type = msg.optString("type")
        return when (type) {
            "get-source-tab" -> host.getSourceTabJson()
            "voice-consent-check" -> JSONObject().put("ok", true).toString()
            "run-lease-acquire", "run-lease-heartbeat", "run-lease-release", "run-lease-status" -> {
                host.handleRunLease(type, msg.optString("owner"), msg.opt("tabId"))
            }
            "capture-visible-tab" -> host.captureBrowserSnapshotJson()
            "android-set-takeover" -> {
                host.setTakeoverPaused(msg.optBoolean("paused", false), msg.optString("reason"))
                JSONObject().put("ok", true).toString()
            }
            else -> JSONObject().put("ok", false).put("error", "unsupported-in-android-wrapper").toString()
        }
    }

    @JavascriptInterface
    fun tabsQuery(queryJson: String): String {
        val q = try { JSONObject(queryJson) } catch (_: Throwable) { JSONObject() }
        return host.tabsQueryJson(q)
    }

    @JavascriptInterface
    fun tabsGet(tabId: Int): String = host.tabGetJson(tabId)

    @JavascriptInterface
    fun tabsCreate(optsJson: String): String {
        val opts = try { JSONObject(optsJson) } catch (_: Throwable) { JSONObject() }
        return host.tabCreateJson(opts)
    }

    @JavascriptInterface
    fun tabsUpdate(tabId: Int, propsJson: String): String {
        val props = try { JSONObject(propsJson) } catch (_: Throwable) { JSONObject() }
        return host.tabUpdateJson(tabId, props)
    }

    @JavascriptInterface
    fun tabsRemove(tabId: Int) {
        host.tabRemove(tabId)
    }

    @JavascriptInterface
    fun tabsGoBack(tabId: Int) {
        host.tabGoBack(tabId)
    }

    @JavascriptInterface
    fun tabsSendMessage(reqId: String, tabId: Int, msgJson: String) {
        host.sendMessageToBrowserTab(reqId, tabId, msgJson)
    }

    @JavascriptInterface
    fun scriptingExecute(detailsJson: String): String {
        val details = try { JSONObject(detailsJson) } catch (_: Throwable) {
            return JSONObject().put("ok", false).put("error", "bad-json").toString()
        }
        val files = details.optJSONArray("files") ?: JSONArray()
        val allowed = setOf("logic.js", "content.js")
        val list = mutableListOf<String>()
        for (i in 0 until files.length()) {
            val f = files.optString(i)
            if (f !in allowed) {
                return JSONObject().put("ok", false).put("error", "blocked-script").toString()
            }
            list.add(f)
        }
        host.injectExtensionScripts(list)
        return JSONObject().put("ok", true).toString()
    }

    @JavascriptInterface
    fun showBrowserTab() {
        host.runOnUiThread { host.switchToTab(showBrowser = true) }
    }

    @JavascriptInterface
    fun showPanelTab() {
        host.runOnUiThread { host.switchToTab(showBrowser = false) }
    }
}
