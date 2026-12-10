package com.caprichooms.capricore.next

import android.util.Base64
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

/**
 * Fish Audio text-to-speech tuned for low delay:
 *  - the page sends one phrase at a time while the reply is still streaming;
 *  - every phrase is requested right away, in parallel, as raw 16-bit PCM;
 *  - one sender thread hands the audio to the page, in order, as it arrives.
 * The page plays it through the source's voice effects chain (the glitch) and
 * measures its loudness to move Capri's mouth, so playback lives in JavaScript.
 */
class FishSpeaker(
    private val keys: SecureKeys,
    private val emit: (JSONObject) -> Unit,
) {
    private class Utterance(val generation: Int) {
        val chunks = LinkedBlockingQueue<ByteArray>() // an empty array marks the end
        @Volatile var error: String? = null
    }

    private val pool = Executors.newCachedThreadPool()
    private val queue = LinkedBlockingQueue<Utterance>()
    @Volatile private var generation = 0
    private var senderStarted = false

    @Synchronized
    fun speak(text: String, config: JSONObject) {
        val utterance = Utterance(generation)
        queue.put(utterance)
        pool.execute { fetch(utterance, text, config) }
        if (!senderStarted) {
            senderStarted = true
            Thread({ senderLoop() }, "capri-tts-sender").apply { isDaemon = true }.start()
        }
    }

    fun stop() {
        generation++
        queue.clear()
    }

    private fun fetch(utterance: Utterance, text: String, config: JSONObject) {
        var conn: HttpURLConnection? = null
        try {
            val key = keys.get("fish") ?: throw IOException("No Fish Audio key saved")
            val body = JSONObject()
                .put("text", text)
                .put("format", "pcm")
                .put("sample_rate", SAMPLE_RATE)
                .put("latency", config.optString("latency", "balanced"))
            config.optString("referenceId").takeIf { it.isNotBlank() }?.let { body.put("reference_id", it) }
            val opened = URL("https://api.fish.audio/v1/tts").openConnection() as HttpURLConnection
            conn = opened
            opened.requestMethod = "POST"
            opened.connectTimeout = 15000
            opened.readTimeout = 30000
            opened.doOutput = true
            opened.setRequestProperty("Authorization", "Bearer $key")
            opened.setRequestProperty("Content-Type", "application/json")
            opened.setRequestProperty("model", config.optString("model", "s2.1-pro-free"))
            opened.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
            val code = opened.responseCode
            if (code !in 200..299) {
                val detail = opened.errorStream?.bufferedReader()?.readText().orEmpty()
                throw IOException("Fish Audio HTTP $code: ${detail.take(200)}")
            }
            val buffer = ByteArray(8192)
            var carry = -1
            opened.inputStream.use { input ->
                while (utterance.generation == generation) {
                    val n = input.read(buffer)
                    if (n < 0) break
                    var data = buffer.copyOf(n)
                    if (carry >= 0) {
                        data = byteArrayOf(carry.toByte()) + data
                        carry = -1
                    }
                    if (data.size % 2 == 1) {
                        carry = data[data.size - 1].toInt() and 0xFF
                        data = data.copyOf(data.size - 1)
                    }
                    if (data.isNotEmpty()) utterance.chunks.put(data)
                }
            }
        } catch (e: Exception) {
            if (utterance.generation == generation) utterance.error = e.message ?: e.javaClass.simpleName
        } finally {
            utterance.chunks.put(ByteArray(0))
            conn?.disconnect()
        }
    }

    /** Next chunk of an utterance, or null if speech was stopped or the download stalled. */
    private fun take(utterance: Utterance): ByteArray? {
        var waited = 0
        while (utterance.generation == generation && waited < 20000) {
            val chunk = utterance.chunks.poll(100, TimeUnit.MILLISECONDS)
            if (chunk != null) return chunk
            waited += 100
        }
        return null
    }

    private fun senderLoop() {
        while (true) {
            val utterance = queue.take()
            if (utterance.generation != generation) continue
            var sent = 0
            while (true) {
                val chunk = take(utterance) ?: break
                if (chunk.isEmpty()) break
                sent += chunk.size
                emit(
                    JSONObject().put("t", "tts").put("e", "chunk")
                        .put("d", Base64.encodeToString(chunk, Base64.NO_WRAP)),
                )
            }
            if (utterance.generation != generation) continue
            val failure = utterance.error
            if (failure != null && sent == 0) {
                emit(JSONObject().put("t", "tts").put("e", "error").put("message", failure))
            }
            if (queue.isEmpty()) emit(JSONObject().put("t", "tts").put("e", "idle"))
        }
    }

    private companion object {
        const val SAMPLE_RATE = 44100
    }
}
