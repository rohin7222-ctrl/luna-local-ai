#include <jni.h>
#include <android/log.h>
#include <atomic>
#include <string>
#include <vector>
#include "llama.h"

#define LOG_TAG "LunaLlamaJNI"
#define LOGI(...) __android_log_print(ANDROID_LOG_INFO, LOG_TAG, __VA_ARGS__)
#define LOGE(...) __android_log_print(ANDROID_LOG_ERROR, LOG_TAG, __VA_ARGS__)

struct LunaModelHandle {
    llama_model * model = nullptr;
    llama_context * ctx = nullptr;
    int n_ctx = 1024;
    std::vector<llama_token> last_tokens;
};

static std::atomic<bool> g_abort_flag{false};

extern "C" JNIEXPORT void JNICALL
Java_com_luna_localai_LlamaEngine_nativeInitBackend(JNIEnv *, jobject) {
    llama_backend_init();
}

extern "C" JNIEXPORT jlong JNICALL
Java_com_luna_localai_LlamaEngine_nativeLoadModel(
        JNIEnv * env,
        jobject,
        jstring model_path,
        jint n_ctx,
        jint n_threads) {
    const char * path = env->GetStringUTFChars(model_path, nullptr);
    if (!path) return 0;

    llama_model_params mparams = llama_model_default_params();
    llama_model * model = llama_model_load_from_file(path, mparams);
    env->ReleaseStringUTFChars(model_path, path);

    if (!model) {
        LOGE("Failed to load GGUF model");
        return 0;
    }

    llama_context_params cparams = llama_context_default_params();
    cparams.n_ctx = n_ctx > 0 ? n_ctx : 1024;
    cparams.n_batch = 256;
    cparams.n_threads = n_threads > 0 ? n_threads : 4;
    cparams.n_threads_batch = cparams.n_threads;

    llama_context * ctx = llama_init_from_model(model, cparams);
    if (!ctx) {
        LOGE("Failed to create llama_context");
        llama_model_free(model);
        return 0;
    }

    auto * handle = new LunaModelHandle();
    handle->model = model;
    handle->ctx = ctx;
    handle->n_ctx = (int)cparams.n_ctx;
    LOGI("Loaded model with n_ctx=%d", handle->n_ctx);
    return reinterpret_cast<jlong>(handle);
}

extern "C" JNIEXPORT void JNICALL
Java_com_luna_localai_LlamaEngine_nativeAbort(JNIEnv *, jobject) {
    g_abort_flag.store(true);
}

extern "C" JNIEXPORT void JNICALL
Java_com_luna_localai_LlamaEngine_nativeUnloadModel(JNIEnv *, jobject, jlong handle_ptr) {
    auto * handle = reinterpret_cast<LunaModelHandle *>(handle_ptr);
    if (!handle) return;
    if (handle->ctx) llama_free(handle->ctx);
    if (handle->model) llama_model_free(handle->model);
    delete handle;
}

extern "C" JNIEXPORT jstring JNICALL
Java_com_luna_localai_LlamaEngine_nativeGenerate(
        JNIEnv * env,
        jobject,
        jlong handle_ptr,
        jstring j_prompt,
        jint max_tokens,
        jfloat temperature,
        jfloat repeat_penalty,
        jobject callback) {
    auto * handle = reinterpret_cast<LunaModelHandle *>(handle_ptr);
    if (!handle || !handle->ctx || !handle->model) {
        return env->NewStringUTF("");
    }

    g_abort_flag.store(false);
    const char * prompt_c = env->GetStringUTFChars(j_prompt, nullptr);
    std::string prompt(prompt_c ? prompt_c : "");
    if (prompt_c) env->ReleaseStringUTFChars(j_prompt, prompt_c);

    const llama_vocab * vocab = llama_model_get_vocab(handle->model);
    int n_prompt = -llama_tokenize(vocab, prompt.c_str(), (int32_t)prompt.size(), nullptr, 0, true, true);
    if (n_prompt <= 0) {
        return env->NewStringUTF("");
    }
    std::vector<llama_token> tokens(n_prompt);
    if (llama_tokenize(vocab, prompt.c_str(), (int32_t)prompt.size(), tokens.data(), (int32_t)tokens.size(), true, true) < 0) {
        return env->NewStringUTF("");
    }

    if ((int)tokens.size() + 64 >= handle->n_ctx) {
        llama_memory_clear(llama_get_memory(handle->ctx), true);
        handle->last_tokens.clear();
        if ((int)tokens.size() > handle->n_ctx - 128) {
            tokens.erase(tokens.begin(), tokens.end() - (handle->n_ctx - 128));
        }
    }

    size_t common_prefix = 0;
    while (common_prefix < handle->last_tokens.size() &&
           common_prefix + 1 < tokens.size() &&
           handle->last_tokens[common_prefix] == tokens[common_prefix]) {
        common_prefix++;
    }

    if (common_prefix == 0) {
        llama_memory_clear(llama_get_memory(handle->ctx), true);
    } else {
        llama_memory_seq_rm(llama_get_memory(handle->ctx), 0, (llama_pos)common_prefix, -1);
    }

    const size_t batch_cap = 256;
    for (size_t offset = common_prefix; offset < tokens.size(); offset += batch_cap) {
        size_t chunk = std::min(batch_cap, tokens.size() - offset);
        llama_batch batch = llama_batch_get_one(tokens.data() + offset, (int32_t)chunk);
        if (llama_decode(handle->ctx, batch) != 0) {
            LOGE("llama_decode failed on prompt");
            handle->last_tokens.clear();
            return env->NewStringUTF("");
        }
    }
    handle->last_tokens = tokens;

    auto sparams = llama_sampler_chain_default_params();
    llama_sampler * smpl = llama_sampler_chain_init(sparams);
    llama_sampler_chain_add(smpl, llama_sampler_init_penalties(
        llama_vocab_n_tokens(vocab), 96, repeat_penalty, 0.0f, 0.0f));
    llama_sampler_chain_add(smpl, llama_sampler_init_top_k(36));
    llama_sampler_chain_add(smpl, llama_sampler_init_top_p(0.88f, 1));
    llama_sampler_chain_add(smpl, llama_sampler_init_temp(temperature));
    llama_sampler_chain_add(smpl, llama_sampler_init_dist(LLAMA_DEFAULT_SEED));

    jclass cb_cls = callback ? env->GetObjectClass(callback) : nullptr;
    jmethodID on_token_id = cb_cls ? env->GetMethodID(cb_cls, "onToken", "(Ljava/lang/String;)V") : nullptr;

    std::string output;
    std::string utf8_pending;
    auto is_valid_utf8 = [](const std::string & s) -> bool {
        size_t i = 0;
        while (i < s.size()) {
            unsigned char c = (unsigned char)s[i];
            size_t len = 0;
            if (c < 0x80) len = 1;
            else if ((c & 0xE0) == 0xC0) len = 2;
            else if ((c & 0xF0) == 0xE0) len = 3;
            else if ((c & 0xF8) == 0xF0) len = 4;
            else return false;
            if (i + len > s.size()) return false;
            for (size_t j = 1; j < len; ++j) {
                if (((unsigned char)s[i + j] & 0xC0) != 0x80) return false;
            }
            i += len;
        }
        return true;
    };

    int limit = max_tokens > 0 ? max_tokens : 96;
    for (int i = 0; i < limit; ++i) {
        if (g_abort_flag.load()) break;

        llama_token new_token = llama_sampler_sample(smpl, handle->ctx, -1);
        if (llama_vocab_is_eog(vocab, new_token)) break;
        handle->last_tokens.push_back(new_token);

        char buf[256];
        int n = llama_token_to_piece(vocab, new_token, buf, sizeof(buf), 0, true);
        if (n > 0) {
            std::string piece(buf, n);
            output += piece;
            utf8_pending += piece;
            if (is_valid_utf8(utf8_pending) && callback && on_token_id) {
                jstring j_piece = env->NewStringUTF(utf8_pending.c_str());
                if (j_piece) {
                    env->CallVoidMethod(callback, on_token_id, j_piece);
                    env->DeleteLocalRef(j_piece);
                }
                utf8_pending.clear();
            }
        }

        llama_batch next_batch = llama_batch_get_one(&new_token, 1);
        if (llama_decode(handle->ctx, next_batch) != 0) break;
    }

    llama_sampler_free(smpl);
    if (cb_cls) env->DeleteLocalRef(cb_cls);
    if (!is_valid_utf8(output)) output.clear();
    return env->NewStringUTF(output.c_str());
}
