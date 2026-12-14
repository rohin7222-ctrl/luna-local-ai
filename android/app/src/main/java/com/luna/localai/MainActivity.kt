package com.luna.localai

import android.os.Bundle
import android.speech.tts.TextToSpeech
import android.webkit.JavascriptInterface
import com.getcapacitor.BridgeActivity
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.Locale

class MainActivity : BridgeActivity(), TextToSpeech.OnInitListener {
    private var tts: TextToSpeech? = null
    private var ttsReady = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        tts = TextToSpeech(this, this)
        bridge?.webView?.addJavascriptInterface(LunaNativeBridge(), "LunaAndroid")
    }

    override fun onInit(status: Int) {
        ttsReady = (status == TextToSpeech.SUCCESS)
    }

    override fun onDestroy() {
        tts?.stop()
        tts?.shutdown()
        super.onDestroy()
    }

    inner class LunaNativeBridge {
        @JavascriptInterface
        fun speak(text: String, languageCode: String): Boolean {
            if (!ttsReady || text.isBlank()) return false
            val locale = if (languageCode == "ta") Locale("ta", "IN") else Locale.US
            tts?.language = locale
            tts?.speak(text, TextToSpeech.QUEUE_FLUSH, null, "luna-utterance")
            return true
        }

        @JavascriptInterface
        fun stopSpeaking() {
            tts?.stop()
        }

        @JavascriptInterface
        fun saveJson(name: String, jsonContent: String): Boolean {
            return try {
                val safeName = name.replace(Regex("[^a-zA-Z0-9._-]"), "_")
                val file = File(filesDir, safeName)
                file.writeText(jsonContent, Charsets.UTF_8)
                true
            } catch (_: Exception) {
                false
            }
        }

        @JavascriptInterface
        fun loadJson(name: String): String {
            return try {
                val safeName = name.replace(Regex("[^a-zA-Z0-9._-]"), "_")
                val file = File(filesDir, safeName)
                if (file.exists()) file.readText(Charsets.UTF_8) else ""
            } catch (_: Exception) {
                ""
            }
        }

        @JavascriptInterface
        fun fetchDuckDuckGo(query: String): String {
            return try {
                val encoded = java.net.URLEncoder.encode(query, "UTF-8")
                val conn = URL("https://api.duckduckgo.com/?q=$encoded&format=json&no_html=1&skip_disambig=1")
                    .openConnection() as HttpURLConnection
                conn.connectTimeout = 8000
                conn.readTimeout = 8000
                conn.setRequestProperty("User-Agent", "LunaAndroid/1.0")
                val body = conn.inputStream.bufferedReader().use { it.readText() }
                JSONObject(body).toString()
            } catch (_: Exception) {
                "{}"
            }
        }
    }
}
