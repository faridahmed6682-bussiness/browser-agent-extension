package com.farid.browseragent

import android.content.Context
import android.content.SharedPreferences
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import org.json.JSONArray
import org.json.JSONObject

/**
 * Encrypted local key-value store backing chrome.storage.local.
 * Uses Android Keystore (AES256-GCM) when available, falling back to private
 * MODE_PRIVATE SharedPreferences only if a device's Keystore throws.
 * Never logs stored keys or secret values.
 */
class SecureStore(context: Context) {
    private val prefs: SharedPreferences = try {
        val masterKey = MasterKey.Builder(context)
            .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
            .build()
        EncryptedSharedPreferences.create(
            context,
            "browser_agent_secure_store",
            masterKey,
            EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
            EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
        )
    } catch (_: Throwable) {
        context.getSharedPreferences("browser_agent_fallback_store", Context.MODE_PRIVATE)
    }

    fun getJson(keysSpec: String): String {
        val out = JSONObject()
        val requestedKeys: List<String>? = if (keysSpec.isBlank()) {
            null
        } else {
            try {
                val arr = JSONArray(keysSpec)
                (0 until arr.length()).map { arr.optString(it) }.filter { it.isNotEmpty() }
            } catch (_: Throwable) {
                null
            }
        }
        val sourceMap = prefs.all
        val keys = requestedKeys ?: sourceMap.keys.toList()
        for (k in keys) {
            val raw = sourceMap[k] as? String ?: continue
            try {
                val wrapped = JSONObject(raw)
                out.put(k, wrapped.get("v"))
            } catch (_: Throwable) {
                out.put(k, raw)
            }
        }
        return out.toString()
    }

    fun setJson(objJson: String) {
        val obj = try { JSONObject(objJson) } catch (_: Throwable) { return }
        val editor = prefs.edit()
        val it = obj.keys()
        while (it.hasNext()) {
            val k = it.next()
            val wrapped = JSONObject().put("v", obj.get(k))
            editor.putString(k, wrapped.toString())
        }
        editor.apply()
    }

    fun removeJson(keysJson: String) {
        val arr = try { JSONArray(keysJson) } catch (_: Throwable) { return }
        val editor = prefs.edit()
        for (i in 0 until arr.length()) {
            val k = arr.optString(i)
            if (k.isNotEmpty()) editor.remove(k)
        }
        editor.apply()
    }
}
