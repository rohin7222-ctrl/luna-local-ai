package com.luna.localai

import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.os.Environment
import android.provider.OpenableColumns
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.webkit.JavascriptInterface
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import com.getcapacitor.BridgeActivity
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.Executors

class MainActivity : BridgeActivity(), TextToSpeech.OnInitListener {
    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private val llama = LlamaEngine()
    private val executor = Executors.newSingleThreadExecutor()

    @Volatile private var modelLoading = false
    @Volatile private var currentModelPath = ""

    private val pickModelLauncher = registerForActivityResult(
        ActivityResultContracts.OpenDocument()
    ) { uri: Uri? ->
        if (uri != null) {
            importAndLoadModelUri(uri)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WindowCompat.setDecorFitsSystemWindows(window, true)
        @Suppress("DEPRECATION")
        window.statusBarColor = Color.parseColor("#0D0D17")
        @Suppress("DEPRECATION")
        window.navigationBarColor = Color.parseColor("#0D0D17")
        val rootView = findViewById<android.view.View>(android.R.id.content)
        ViewCompat.setOnApplyWindowInsetsListener(rootView) { view, insets ->
            val sys = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            val imeVisible = insets.isVisible(WindowInsetsCompat.Type.ime())
            view.setPadding(sys.left, sys.top, sys.right, if (imeVisible) 0 else sys.bottom)
            insets
        }
        tts = TextToSpeech(this, this)
        executor.execute {
            try {
                llama.init()
                autoDiscoverAndLoadModel()
            } catch (_: Throwable) {
            }
        }
        bridge?.webView?.addJavascriptInterface(LunaNativeBridge(), "LunaAndroid")
    }

    override fun onInit(status: Int) {
        ttsReady = (status == TextToSpeech.SUCCESS)
        if (ttsReady) {
            tts?.setPitch(1.06f)
            tts?.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                override fun onStart(utteranceId: String?) {}
                override fun onDone(utteranceId: String?) {
                    runOnUiThread {
                        bridge?.webView?.evaluateJavascript("window.__lunaTtsDone && window.__lunaTtsDone();", null)
                    }
                }
                @Deprecated("Deprecated in Java")
                override fun onError(utteranceId: String?) {
                    runOnUiThread {
                        bridge?.webView?.evaluateJavascript("window.__lunaTtsDone && window.__lunaTtsDone();", null)
                    }
                }
            })
        }
    }

    override fun onDestroy() {
        llama.abort()
        llama.unload()
        executor.shutdownNow()
        tts?.stop()
        tts?.shutdown()
        super.onDestroy()
    }

    private fun modelsDir(): File {
        val dir = File(filesDir, "models")
        if (!dir.exists()) dir.mkdirs()
        return dir
    }

    private fun autoDiscoverAndLoadModel() {
        val localGguf = modelsDir().listFiles()?.firstOrNull {
            it.isFile && it.name.endsWith(".gguf", ignoreCase = true) && it.length() > 10_000_000
        }
        if (localGguf != null) {
            loadModelAtPath(localGguf.absolutePath, localGguf.name)
            return
        }
        val downloadDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
        val dlGguf = downloadDir?.listFiles()?.firstOrNull {
            it.isFile && it.name.endsWith(".gguf", ignoreCase = true) && it.length() > 10_000_000
        }
        if (dlGguf != null && dlGguf.canRead()) {
            loadModelAtPath(dlGguf.absolutePath, dlGguf.name)
        }
    }

    private fun loadModelAtPath(path: String, displayName: String) {
        modelLoading = true
        notifyWebModelStatus()
        val ok = llama.load(path, displayName, 1536)
        if (ok) currentModelPath = path
        modelLoading = false
        notifyWebModelStatus()
    }

    private fun importAndLoadModelUri(uri: Uri) {
        modelLoading = true
        notifyWebModelStatus()
        executor.execute {
            try {
                var fileName = "luna-model.gguf"
                contentResolver.query(uri, null, null, null, null)?.use { cursor ->
                    val nameIdx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    if (cursor.moveToFirst() && nameIdx >= 0) {
                        fileName = cursor.getString(nameIdx) ?: fileName
                    }
                }
                val dest = File(modelsDir(), fileName.replace(Regex("[^a-zA-Z0-9._-]"), "_"))
                contentResolver.openInputStream(uri)?.use { input ->
                    FileOutputStream(dest).use { output ->
                        val buf = ByteArray(1024 * 256)
                        while (true) {
                            val read = input.read(buf)
                            if (read <= 0) break
                            output.write(buf, 0, read)
                        }
                    }
                }
                loadModelAtPath(dest.absolutePath, fileName)
            } catch (_: Throwable) {
                modelLoading = false
                notifyWebModelStatus()
            }
        }
    }

    private fun notifyWebModelStatus() {
        val statusJson = JSONObject().apply {
            put("ready", llama.isLoaded())
            put("loading", modelLoading)
            put("modelName", llama.loadedModelName)
            put("path", currentModelPath)
        }.toString()
        runOnUiThread {
            bridge?.webView?.evaluateJavascript(
                "window.__lunaNativeModelStatus && window.__lunaNativeModelStatus($statusJson);",
                null
            )
        }
    }

    inner class LunaNativeBridge {
        @JavascriptInterface
        fun getModelStatus(): String {
            return JSONObject().apply {
                put("ready", llama.isLoaded())
                put("loading", modelLoading)
                put("modelName", llama.loadedModelName)
                put("path", currentModelPath)
            }.toString()
        }

        @JavascriptInterface
        fun pickModelFile() {
            runOnUiThread {
                pickModelLauncher.launch(arrayOf("*/*"))
            }
        }

        @JavascriptInterface
        fun generateChat(messagesJson: String, maxTokens: Int, temperature: Float, repeatPenalty: Float) {
            executor.execute {
                val result = try {
                    llama.generate(
                        messagesJson,
                        maxTokens,
                        temperature,
                        repeatPenalty,
                        object : LlamaEngine.TokenCallback {
                            override fun onToken(token: String) {
                                val quoted = JSONObject.quote(token)
                                runOnUiThread {
                                    bridge?.webView?.evaluateJavascript(
                                        "window.__lunaNativeToken && window.__lunaNativeToken($quoted);",
                                        null
                                    )
                                }
                            }
                        }
                    )
                } catch (_: Throwable) {
                    ""
                }
                val quotedFinal = JSONObject.quote(result)
                runOnUiThread {
                    bridge?.webView?.evaluateJavascript(
                        "window.__lunaNativeDone && window.__lunaNativeDone($quotedFinal);",
                        null
                    )
                }
            }
        }

        @JavascriptInterface
        fun abortGeneration() {
            llama.abort()
        }

        @JavascriptInterface
        fun speak(text: String, languageCode: String): Boolean {
            if (!ttsReady || text.isBlank()) return false
            val locale = if (languageCode == "ta") Locale("ta", "IN") else Locale.US
            val res = tts?.setLanguage(locale)
            if (res == TextToSpeech.LANG_MISSING_DATA || res == TextToSpeech.LANG_NOT_SUPPORTED) {
                tts?.language = Locale.US
            }
            tts?.speak(text, TextToSpeech.QUEUE_FLUSH, null, "luna-utterance-${System.currentTimeMillis()}")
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
                File(filesDir, safeName).writeText(jsonContent, Charsets.UTF_8)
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
        fun syncNewsNative(): String {
            val categories = mapOf(
                "world" to "world news today headlines",
                "tech" to "latest technology news today",
                "ai" to "artificial intelligence news today",
                "movies" to "latest movies cinema releases news",
                "games" to "latest video games news today",
                "anime" to "latest anime news releases",
                "sports" to "latest sports cricket football news"
            )
            val today = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date())
            val catObj = JSONObject()
            for ((cat, q) in categories) {
                val items = JSONArray()
                try {
                    val data = JSONObject(fetchDuckDuckGo(q))
                    val abs = data.optString("AbstractText", "").trim()
                    if (abs.isNotEmpty()) {
                        items.put(JSONObject().apply {
                            put("title", data.optString("Heading", cat))
                            put("summary", abs.take(220))
                            put("fetchedDate", today)
                        })
                    }
                    val rel = data.optJSONArray("RelatedTopics")
                    if (rel != null) {
                        for (i in 0 until minOf(4, rel.length())) {
                            val t = rel.optJSONObject(i) ?: continue
                            val txt = t.optString("Text", "").trim()
                            if (txt.isNotEmpty()) {
                                items.put(JSONObject().apply {
                                    put("title", txt.take(80))
                                    put("summary", txt.take(220))
                                    put("fetchedDate", today)
                                })
                            }
                        }
                    }
                } catch (_: Exception) {
                }
                catObj.put(cat, items)
            }
            val memory = JSONObject().apply {
                put("lastSyncDate", today)
                put("categories", catObj)
            }
            saveJson("news-memory.json", memory.toString())
            return memory.toString()
        }

        @JavascriptInterface
        fun fetchDuckDuckGo(query: String): String {
            return try {
                val encoded = URLEncoder.encode(query, "UTF-8")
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
