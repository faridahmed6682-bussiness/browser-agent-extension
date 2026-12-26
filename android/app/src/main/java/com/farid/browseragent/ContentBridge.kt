package com.farid.browseragent

import android.webkit.JavascriptInterface
import org.json.JSONObject

/**
 * Restricted JavascriptInterface attached to browserWebView.
 * Only permits allowlisted content-script status relays and trusted-input takeover notices.
 */
class ContentBridge(private val host: MainActivity) {
    private val allowedRelayTypes = setOf(
        "handover-changed",
        "mini-action",
        "voice-consent-check"
    )

    @JavascriptInterface
    fun replyToPanel(reqId: String, respJson: String) {
        if (reqId.isBlank() || reqId.length > 64) return
        host.deliverTabResponse(reqId, respJson)
    }

    @JavascriptInterface
    fun relayMessage(msgJson: String) {
        val msg = try { JSONObject(msgJson) } catch (_: Throwable) { return }
        val type = msg.optString("type")
        if (type !in allowedRelayTypes) return
        host.relayContentMessageToPanel(msg.toString())
    }

    @JavascriptInterface
    fun onUserInteraction(eventType: String) {
        host.onBrowserUserInteraction(eventType.take(32))
    }
}
