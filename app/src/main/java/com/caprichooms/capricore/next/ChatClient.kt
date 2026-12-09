package com.caprichooms.capricore.next

import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

/**
 * Streams chat replies for OpenAI-compatible providers (Gemini, OpenRouter,
 * DeepSeek, Hugging Face, ProxyAPI, custom) and Anthropic's Messages API.
 * Requests run here rather than in the page so there is no CORS to fight and
 * the key stays in native code.
 */
class ChatClient(
    private val keys: SecureKeys,
    private val emit: (JSONObject) -> Unit,
) {
    private val pool = Executors.newCachedThreadPool()
    private val connections = ConcurrentHashMap<String, HttpURLConnection>()
    private val cancelled = ConcurrentHashMap.newKeySet<String>()

    fun chat(requestId: String, request: JSONObject) {
        pool.execute {
            try {
                stream(requestId, request)
                if (!cancelled.contains(requestId)) event("chat", requestId, "done")
            } catch (e: Exception) {
                if (!cancelled.contains(requestId)) {
                    event("chat", requestId, "error", "message" to (e.message ?: e.javaClass.simpleName))
                }
            } finally {
                connections.remove(requestId)
                cancelled.remove(requestId)
            }
        }
    }

    fun cancel(requestId: String) {
        cancelled.add(requestId)
        connections[requestId]?.disconnect()
    }

    fun listModels(requestId: String, request: JSONObject) {
        pool.execute {
            try {
                val anthropic = request.optString("kind") == "anthropic"
                val key = requireKey(request)
                val conn = open(base(request) + "/models", "GET", key, anthropic)
                connections[requestId] = conn
                val body = readBody(conn)
                val parsed = JSONObject(if (body.trimStart().startsWith("[")) "{\"data\":$body}" else body)
                val data = parsed.optJSONArray("data") ?: JSONArray()
                val ids = ArrayList<String>()
                for (i in 0 until data.length()) {
                    data.optJSONObject(i)?.optString("id")?.takeIf { it.isNotBlank() }
                        ?.let { ids.add(it.removePrefix("models/")) }
                }
                ids.sort()
                event("models", requestId, "list", "ids" to JSONArray(ids))
            } catch (e: Exception) {
                event("models", requestId, "error", "message" to (e.message ?: e.javaClass.simpleName))
            } finally {
                connections.remove(requestId)
            }
        }
    }

    private fun stream(requestId: String, request: JSONObject) {
        val anthropic = request.optString("kind") == "anthropic"
        val key = requireKey(request)
        val messages = request.getJSONArray("messages")
        val system = request.optString("system")
        val body = JSONObject().put("model", request.getString("model")).put("stream", true)
        if (anthropic) {
            body.put("max_tokens", request.optInt("maxTokens", 1024))
            if (system.isNotBlank()) body.put("system", system)
            body.put("messages", messages)
        } else {
            val all = JSONArray()
            if (system.isNotBlank()) all.put(JSONObject().put("role", "system").put("content", system))
            for (i in 0 until messages.length()) all.put(messages.getJSONObject(i))
            body.put("messages", all)
            if (request.has("maxTokens")) body.put("max_tokens", request.getInt("maxTokens"))
        }
        val url = base(request) + if (anthropic) "/messages" else "/chat/completions"
        val conn = open(url, "POST", key, anthropic)
        connections[requestId] = conn
        conn.doOutput = true
        conn.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
        val code = conn.responseCode
        if (code !in 200..299) throw IOException(httpError(code, conn.errorStream?.bufferedReader()?.readText().orEmpty()))
        conn.inputStream.bufferedReader(Charsets.UTF_8).use { reader ->
            while (true) {
                val line = reader.readLine() ?: break
                if (!line.startsWith("data:")) continue
                val payload = line.substring(5).trim()
                if (payload.isEmpty()) continue
                if (payload == "[DONE]") break
                val json = try { JSONObject(payload) } catch (e: Exception) { continue }
                if (anthropic) {
                    when (json.optString("type")) {
                        "content_block_delta" -> {
                            val delta = json.optJSONObject("delta")
                            if (delta != null && delta.optString("type") == "text_delta") {
                                val text = delta.optString("text")
                                if (text.isNotEmpty()) event("chat", requestId, "delta", "text" to text)
                            }
                        }
                        "error" -> throw IOException(json.optJSONObject("error")?.optString("message") ?: "Provider error")
                        "message_stop" -> return
                    }
                } else {
                    json.optJSONObject("error")?.let { throw IOException(it.optString("message", "Provider error")) }
                    val delta = json.optJSONArray("choices")?.optJSONObject(0)?.optJSONObject("delta")
                    if (delta != null && !delta.isNull("content")) {
                        val text = delta.optString("content")
                        if (text.isNotEmpty()) event("chat", requestId, "delta", "text" to text)
                    }
                }
            }
        }
    }

    private fun requireKey(request: JSONObject): String =
        keys.get(request.getString("keyId")) ?: throw IOException("No API key saved for this provider")

    private fun base(request: JSONObject): String {
        val value = request.getString("baseUrl").trim().trimEnd('/')
        if (!value.startsWith("https://")) throw IOException("Base URL must start with https://")
        return value
    }

    private fun open(url: String, method: String, key: String, anthropic: Boolean): HttpURLConnection {
        val conn = URL(url).openConnection() as HttpURLConnection
        conn.requestMethod = method
        conn.connectTimeout = 15000
        conn.readTimeout = 90000
        conn.setRequestProperty("Content-Type", "application/json")
        if (anthropic) {
            conn.setRequestProperty("x-api-key", key)
            conn.setRequestProperty("anthropic-version", "2023-06-01")
        } else {
            conn.setRequestProperty("Authorization", "Bearer $key")
        }
        return conn
    }

    private fun readBody(conn: HttpURLConnection): String {
        val code = conn.responseCode
        if (code !in 200..299) throw IOException(httpError(code, conn.errorStream?.bufferedReader()?.readText().orEmpty()))
        return conn.inputStream.bufferedReader(Charsets.UTF_8).readText()
    }

    private fun httpError(code: Int, body: String): String {
        val detail = try {
            val trimmed = body.trim()
            val root = if (trimmed.startsWith("[")) JSONArray(trimmed).optJSONObject(0) else JSONObject(trimmed)
            root?.optJSONObject("error")?.optString("message")?.takeIf { it.isNotBlank() }
                ?: root?.optString("message")?.takeIf { it.isNotBlank() }
        } catch (e: Exception) {
            null
        }
        return "HTTP $code: ${(detail ?: body).take(300)}"
    }

    private fun event(type: String, id: String, name: String, vararg extra: Pair<String, Any>) {
        val json = JSONObject().put("t", type).put("id", id).put("e", name)
        for ((key, value) in extra) json.put(key, value)
        emit(json)
    }
}
