package com.caprichooms.capricore.next

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

/**
 * Fish Audio text-to-speech tuned for low delay:
 *  - the page sends one sentence at a time while the reply is still streaming;
 *  - every sentence is requested right away, in parallel, as raw PCM;
 *  - one player thread feeds an AudioTrack with the audio as it arrives, so
 *    playback starts on the first bytes and the next sentence is already
 *    downloaded when the current one ends.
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
    @Volatile private var current: AudioTrack? = null
    private var playerStarted = false

    @Synchronized
    fun speak(text: String, config: JSONObject) {
        val utterance = Utterance(generation)
        queue.put(utterance)
        pool.execute { fetch(utterance, text, config) }
        if (!playerStarted) {
            playerStarted = true
            Thread({ playerLoop() }, "capri-tts-player").apply { isDaemon = true }.start()
        }
    }

    fun stop() {
        generation++
        queue.clear()
        current?.let {
            try {
                it.pause()
                it.flush()
            } catch (e: Exception) {
                // the track may already be released
            }
        }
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
            conn = URL("https://api.fish.audio/v1/tts").openConnection() as HttpURLConnection
            conn.requestMethod = "POST"
            conn.connectTimeout = 15000
            conn.readTimeout = 30000
            conn.doOutput = true
            conn.setRequestProperty("Authorization", "Bearer $key")
            conn.setRequestProperty("Content-Type", "application/json")
            conn.setRequestProperty("model", config.optString("model", "s2.1-pro-free"))
            conn.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
            val code = conn.responseCode
            if (code !in 200..299) {
                val detail = conn.errorStream?.bufferedReader()?.readText().orEmpty()
                throw IOException("Fish Audio HTTP $code: ${detail.take(200)}")
            }
            val buffer = ByteArray(8192)
            var carry: Byte? = null
            conn.inputStream.use { input ->
                while (utterance.generation == generation) {
                    val n = input.read(buffer)
                    if (n < 0) break
                    var data = buffer.copyOf(n)
                    val pending = carry
                    if (pending != null) {
                        data = byteArrayOf(pending) + data
                        carry = null
                    }
                    if (data.size % 2 == 1) {
                        carry = data[data.size - 1]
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

    /** Next chunk of an utterance, or null if playback was stopped or it stalled. */
    private fun take(utterance: Utterance): ByteArray? {
        var waited = 0
        while (utterance.generation == generation && waited < 20000) {
            val chunk = utterance.chunks.poll(100, TimeUnit.MILLISECONDS)
            if (chunk != null) return chunk
            waited += 100
        }
        return null
    }

    private fun newTrack(): AudioTrack {
        val minimum = AudioTrack.getMinBufferSize(
            SAMPLE_RATE,
            AudioFormat.CHANNEL_OUT_MONO,
            AudioFormat.ENCODING_PCM_16BIT,
        )
        return AudioTrack.Builder()
            .setAudioAttributes(
                AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                    .build(),
            )
            .setAudioFormat(
                AudioFormat.Builder()
                    .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                    .setSampleRate(SAMPLE_RATE)
                    .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                    .build(),
            )
            .setBufferSizeInBytes(maxOf(minimum, SAMPLE_RATE / 4 * 2))
            .setTransferMode(AudioTrack.MODE_STREAM)
            .setPerformanceMode(AudioTrack.PERFORMANCE_MODE_LOW_LATENCY)
            .build()
    }

    /** Releases the track (if one is open) and tells the page speech has ended. */
    private fun closeTrack(track: AudioTrack?): AudioTrack? {
        if (track == null) return null
        try {
            track.release()
        } catch (e: Exception) {
            // already released
        }
        current = null
        emit(JSONObject().put("t", "tts").put("e", "end"))
        return null
    }

    private fun playerLoop() {
        var track: AudioTrack? = null
        var frames = 0L
        while (true) {
            val utterance = queue.take()
            if (utterance.generation != generation) {
                track = closeTrack(track)
                continue
            }

            // Wait for a short head start so the first words don't stutter.
            val head = ArrayList<ByteArray>()
            var headBytes = 0
            var finished = false
            while (!finished && headBytes < PREBUFFER_BYTES) {
                val chunk = take(utterance) ?: break
                if (chunk.isEmpty()) {
                    finished = true
                } else {
                    head.add(chunk)
                    headBytes += chunk.size
                }
            }
            if (utterance.generation != generation) {
                track = closeTrack(track)
                continue
            }
            val failure = utterance.error
            if (failure != null && headBytes == 0) {
                emit(JSONObject().put("t", "tts").put("e", "error").put("message", failure))
                if (queue.isEmpty()) track = closeTrack(track)
                continue
            }

            if (headBytes > 0) {
                val active = track ?: newTrack().also {
                    track = it
                    current = it
                    frames = 0
                    it.play()
                    emit(JSONObject().put("t", "tts").put("e", "start"))
                }
                for (chunk in head) frames += write(active, chunk)
                while (!finished && utterance.generation == generation) {
                    val chunk = take(utterance) ?: break
                    if (chunk.isEmpty()) finished = true else frames += write(active, chunk)
                }
            }
            if (utterance.generation != generation) {
                track = closeTrack(track)
                continue
            }

            val playing = track
            if (playing != null && queue.isEmpty()) {
                var waited = 0
                while (playing.playbackHeadPosition < frames && utterance.generation == generation &&
                    waited < 8000 && queue.isEmpty()
                ) {
                    Thread.sleep(20)
                    waited += 20
                }
                if (queue.isEmpty()) track = closeTrack(track)
            }
        }
    }

    private fun write(track: AudioTrack, chunk: ByteArray): Int {
        val written = track.write(chunk, 0, chunk.size)
        return if (written > 0) written / 2 else 0
    }

    private companion object {
        const val SAMPLE_RATE = 44100
        const val PREBUFFER_BYTES = SAMPLE_RATE * 2 * 15 / 100 // 150 ms
    }
}
