package com.luna.localai

import org.json.JSONArray

class LlamaEngine {
    companion object {
        init {
            System.loadLibrary("luna_llama")
        }
    }

    interface TokenCallback {
        fun onToken(token: String)
    }

    private var handle: Long = 0L
    var loadedModelName: String = ""
        private set

    external fun nativeInitBackend()
    external fun nativeLoadModel(modelPath: String, nCtx: Int, nThreads: Int): Long
    external fun nativeGenerate(
        handle: Long,
        prompt: String,
        maxTokens: Int,
        temperature: Float,
        repeatPenalty: Float,
        callback: TokenCallback?
    ): String
    external fun nativeAbort()
    external fun nativeUnloadModel(handle: Long)

    fun init() {
        nativeInitBackend()
    }

    fun isLoaded(): Boolean = handle != 0L

    fun load(path: String, displayName: String, nCtx: Int = 1024): Boolean {
        unload()
        val threads = Runtime.getRuntime().availableProcessors().coerceIn(2, 4)
        handle = nativeLoadModel(path, nCtx, threads)
        if (handle != 0L) {
            loadedModelName = displayName
            return true
        }
        return false
    }

    fun formatChatPrompt(messagesJson: String): String {
        val arr = JSONArray(messagesJson)
        val lowerName = loadedModelName.lowercase()
        val sb = StringBuilder()

        if (lowerName.contains("llama")) {
            sb.append("<|begin_of_text|>")
            for (i in 0 until arr.length()) {
                val obj = arr.getJSONObject(i)
                val role = obj.optString("role", "user")
                val content = obj.optString("content", "")
                sb.append("<|start_header_id|>").append(role).append("<|end_header_id|>\n\n")
                sb.append(content).append("<|eot_id|>")
            }
            sb.append("<|start_header_id|>assistant<|end_header_id|>\n\n")
            return sb.toString()
        }

        if (lowerName.contains("gemma")) {
            var sysPrefix = ""
            for (i in 0 until arr.length()) {
                val obj = arr.getJSONObject(i)
                val role = obj.optString("role", "user")
                val content = obj.optString("content", "")
                if (role == "system") {
                    sysPrefix = content + "\n\n"
                    continue
                }
                val gemmaRole = if (role == "assistant") "model" else "user"
                sb.append("<start_of_turn>").append(gemmaRole).append("\n")
                if (gemmaRole == "user" && sysPrefix.isNotEmpty()) {
                    sb.append(sysPrefix)
                    sysPrefix = ""
                }
                sb.append(content).append("<end_of_turn>\n")
            }
            sb.append("<start_of_turn>model\n")
            return sb.toString()
        }

        // Default ChatML: Qwen 2.5, Qwen 3, SmolLM2
        for (i in 0 until arr.length()) {
            val obj = arr.getJSONObject(i)
            val role = obj.optString("role", "user")
            val content = obj.optString("content", "")
            sb.append("<|im_start|>").append(role).append("\n")
            sb.append(content).append("<|im_end|>\n")
        }
        sb.append("<|im_start|>assistant\n")
        if (lowerName.contains("qwen3")) {
            sb.append("<think>\n</think>\n")
        }
        return sb.toString()
    }

    fun generate(
        messagesJson: String,
        maxTokens: Int,
        temperature: Float,
        repeatPenalty: Float,
        callback: TokenCallback?
    ): String {
        if (handle == 0L) return ""
        val prompt = formatChatPrompt(messagesJson)
        return nativeGenerate(handle, prompt, maxTokens, temperature, repeatPenalty, callback)
    }

    fun abort() {
        nativeAbort()
    }

    fun unload() {
        if (handle != 0L) {
            nativeUnloadModel(handle)
            handle = 0L
            loadedModelName = ""
        }
    }
}
