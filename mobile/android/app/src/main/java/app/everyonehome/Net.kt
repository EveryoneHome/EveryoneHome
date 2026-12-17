package app.everyonehome

import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URL

/** Small HTTP client for the few calls the background service makes. */
class Net(private val session: Session) {
    class HttpError(val status: Int) : Exception("HTTP $status")

    private fun open(method: String, path: String): HttpURLConnection {
        val c = URL(session.server + "/api/v1" + path).openConnection() as HttpURLConnection
        c.requestMethod = method
        c.connectTimeout = 15000
        c.readTimeout = 30000
        c.setRequestProperty("Authorization", "Bearer " + session.token)
        c.setRequestProperty("Accept", "application/json")
        return c
    }

    fun send(method: String, path: String, body: JSONObject?): Int {
        val c = open(method, path)
        try {
            if (body != null) {
                c.doOutput = true
                c.setRequestProperty("Content-Type", "application/json")
                c.outputStream.use { it.write(body.toString().toByteArray()) }
            }
            val code = c.responseCode
            if (code >= 400) throw HttpError(code)
            return code
        } finally {
            c.disconnect()
        }
    }

    fun getJson(path: String): JSONObject {
        val c = open("GET", path)
        try {
            val code = c.responseCode
            if (code >= 400) throw HttpError(code)
            return JSONObject(c.inputStream.bufferedReader().use { it.readText() })
        } finally {
            c.disconnect()
        }
    }

    fun putLocation(sealed: String) = send("PUT", "/me/location", JSONObject().put("data", sealed))

    fun addEvent(kind: String, sealed: String) = send("POST", "/events", JSONObject().put("kind", kind).put("data", sealed))

    /**
     * Reads the Server-Sent Events stream until it closes or [stop] says so.
     * Each "data:" line is a JSON message {type, data}.
     */
    fun stream(stop: () -> Boolean, onMessage: (JSONObject) -> Unit) {
        val c = open("GET", "/stream")
        c.readTimeout = 70000 // the server pings every 25 s
        c.setRequestProperty("Accept", "text/event-stream")
        try {
            if (c.responseCode >= 400) throw HttpError(c.responseCode)
            BufferedReader(InputStreamReader(c.inputStream)).use { r ->
                while (!stop()) {
                    val line = r.readLine() ?: break
                    if (line.startsWith("data:")) {
                        runCatching { JSONObject(line.removePrefix("data:").trim()) }.getOrNull()?.let(onMessage)
                    }
                }
            }
        } finally {
            c.disconnect()
        }
    }
}
