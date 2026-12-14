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

    fun formatQwenChatPrompt(messagesJson: String): String {
        val arr = JSONArray(messagesJson)
        val sb = StringBuilder()
        for (i in 0 until arr.length()) {
            val obj = arr.getJSONObject(i)
            val role = obj.optString("role", "user")
            val content = obj.optString("content", "")
            sb.append("<|im_start|>").append(role).append("\n")
            sb.append(content).append("<|im_end|>\n")
        }
        sb.append("<|im_start|>assistant\n<think>\n</think>\n")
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
        val prompt = formatQwenChatPrompt(messagesJson)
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
