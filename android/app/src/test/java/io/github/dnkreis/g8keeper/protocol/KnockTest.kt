package io.github.dnkreis.g8keeper.protocol

import io.github.dnkreis.g8keeper.contractFile
import io.github.dnkreis.g8keeper.instance
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import mockwebserver3.Dispatcher
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import mockwebserver3.RecordedRequest
import okhttp3.Dns
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.InetAddress
import java.net.ServerSocket
import java.util.Collections
import java.util.concurrent.atomic.AtomicInteger
import kotlin.concurrent.thread

class KnockTest {
    private val seen: MutableList<RecordedRequest> = Collections.synchronizedList(mutableListOf())
    private val server = MockWebServer()
    private val paths = listOf("/aaa11111", "/bbb22222", "/ccc33333")

    @After
    fun close() = server.close()

    private fun response(code: Int, body: String = "", vararg headers: Pair<String, String>): MockResponse =
        MockResponse.Builder().code(code).body(body).apply { headers.forEach { (k, v) -> addHeader(k, v) } }.build()

    /** Behaves like G8Keeper; `override` replaces the answer for some paths. */
    private fun start(override: (String) -> MockResponse? = { null }) {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                seen += request
                val path = request.url.encodedPath
                return override(path) ?: when (path) {
                    paths.last() -> response(302, "", "Location" to "/success?token=t0k3n")
                    "/success" -> response(200, contractFile("success-page.html"))
                    "/choose-duration" -> response(200, """{"ok":true}""")
                    else -> response(404)
                }
            }
        }
        server.start(InetAddress.getByName("127.0.0.1"), 0)
    }

    private fun gate() = instance(baseUrl = "http://127.0.0.1:${server.port}", paths = paths)

    private fun knock(client: KnockClient = KnockClient(allowHttp = true)) = runBlocking { client.knock(gate()) }

    private fun seenPaths() = seen.map { it.url.encodedPath }

    @Test
    fun playsTheSequenceThenChoosesTheDuration() = runBlocking {
        start()
        val steps = mutableListOf<String>()
        val result = KnockClient(allowHttp = true).knock(gate()) { step, total -> steps += "$step/$total" }
        val pending = checkNotNull((result as KnockResult.Success).pending)
        assertEquals(Decision("abc123", listOf("1h", "6h", "24h"), 120), pending.decision)
        assertTrue(pending.choose("6h"))

        assertEquals(listOf("1/3", "2/3", "3/3"), steps)
        assertEquals(paths + "/success" + "/choose-duration", seenPaths())
        assertEquals(listOf("GET", "GET", "GET", "GET", "POST"), seen.map { it.method })
        assertEquals("t0k3n", seen[3].url.queryParameter("token"))
        assertEquals("""{"decisionId":"abc123","duration":"6h"}""", seen[4].body?.utf8())
        assertEquals("application/json", seen[4].headers["Content-Type"])
        assertTrue(seen.all { it.headers["Cookie"] == null })
    }

    @Test
    fun aRefusedChoiceIsNotAnError() = runBlocking {
        start { if (it == "/choose-duration") response(404) else null }
        assertFalse(checkNotNull((knockSuspending() as KnockResult.Success).pending).choose("6h"))
    }

    private suspend fun knockSuspending() = KnockClient(allowHttp = true).knock(gate())

    @Test
    fun aRefusedSequenceIsAFailure() {
        start { if (it == paths.last()) response(404) else null }
        assertTrue((knock() as KnockResult.Failure).message.startsWith("Sequence refused (response 404)"))
        assertEquals(paths, seenPaths())
    }

    @Test
    fun followsNoOtherRedirect() {
        val elsewhere = listOf("/login", "https://127.0.0.1:${1}/success?token=x", "http://other.test/success?token=x", "//other.test/success")
        var location = ""
        start { if (it == paths.last()) response(302, "", "Location" to location) else null }
        for (target in elsewhere) {
            location = target
            seen.clear()
            assertTrue(target, knock() is KnockResult.Failure)
            assertEquals(target, paths, seenPaths())
        }
    }

    @Test
    fun ignoresCookies() {
        start { if (it == paths[0]) response(404, "", "Set-Cookie" to "a=b") else null }
        assertTrue(knock() is KnockResult.Success)
        assertTrue(seen.all { it.headers["Cookie"] == null })
    }

    /** OkHttp replays such an answer by itself: the segment would arrive twice. */
    @Test
    fun neverReplaysAStepAfterA503() {
        start { if (it == paths[1]) response(503, "", "Retry-After" to "0") else null }
        assertTrue(knock() is KnockResult.Failure)
        assertEquals(paths.take(2), seenPaths())
    }

    /** The server reads the request, then the connection drops without an answer. */
    @Test
    fun neverReplaysAStepAfterADroppedConnection() {
        val requests = Collections.synchronizedList(mutableListOf<String>())
        ServerSocket(0, 50, InetAddress.getByName("127.0.0.1")).use { socket ->
            thread(isDaemon = true) {
                runCatching {
                    while (true) socket.accept().use { client ->
                        val reader = client.getInputStream().bufferedReader()
                        val line = reader.readLine()
                        while (reader.readLine().orEmpty().isNotEmpty()) Unit
                        requests += line
                        if (!line.contains(paths[1])) {
                            client.getOutputStream().write("HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n".toByteArray())
                        }
                    }
                }
            }
            // Two addresses: the other one must not be tried after the request was sent.
            val twice = object : Dns {
                override fun lookup(hostname: String) = List(2) { InetAddress.getByName("127.0.0.1") }
            }
            val gate = instance(baseUrl = "http://gate.test:${socket.localPort}", paths = paths)
            val result = runBlocking { KnockClient(dns = twice, allowHttp = true).knock(gate) }
            assertEquals(KnockResult.Failure("Step 2/3: server unreachable."), result)
        }
        assertEquals(paths.take(2).map { "GET $it HTTP/1.1" }, requests)
    }

    /** First address dead: the second one is used, then kept until the end. */
    @Test
    fun keepsTheFirstAddressThatAnswers() {
        start()
        val lookups = AtomicInteger()
        val dns = object : Dns {
            override fun lookup(hostname: String): List<InetAddress> {
                lookups.incrementAndGet()
                return listOf(InetAddress.getByName("127.0.0.2"), InetAddress.getByName("127.0.0.1"))
            }
        }
        val gate = instance(baseUrl = "http://gate.test:${server.port}", paths = paths)
        assertTrue(runBlocking { KnockClient(dns = dns, allowHttp = true).knock(gate) } is KnockResult.Success)
        assertEquals(1, lookups.get())
        assertTrue(seen.all { it.headers["Host"] == "gate.test:${server.port}" })
    }

    @Test
    fun reportsTheStepThatFailed() {
        start { if (it == paths[1]) MockResponse.Builder().code(404).headersDelay(5, java.util.concurrent.TimeUnit.SECONDS).build() else null }
        assertEquals(
            KnockResult.Failure("Step 2/3: response timed out."),
            knock(KnockClient(allowHttp = true, requestTimeoutMs = 500)),
        )
    }

    @Test
    fun stopsWhenCancelled() = runBlocking {
        start()
        val job = launch(Dispatchers.IO) { KnockClient(allowHttp = true).knock(gate().copy(delayMs = 300)) }
        while (seen.isEmpty()) delay(10)
        job.cancelAndJoin()
        delay(500)
        assertEquals(paths.take(1), seenPaths())
    }

    @Test
    fun refusesHttpByDefault() {
        start()
        assertEquals(KnockResult.Failure("HTTPS required."), knock(KnockClient()))
        assertEquals(emptyList<String>(), seenPaths())
    }

    @Test
    fun readsTheDecisionOrNothing() {
        assertEquals("abc123", parseDecision(contractFile("success-page.html"))?.decisionId)
        fun block(json: String) = """<script type="application/json" id="g8keeper-decision">$json</script>"""
        assertNull(parseDecision("<html></html>"))
        assertNull(parseDecision(block("{oops")))
        assertNull(parseDecision(block("""{"decisionId":1,"durations":["1h"],"timeoutSeconds":120}""")))
        assertNull(parseDecision(block("""{"decisionId":"a","durations":[1],"timeoutSeconds":120}""")))
        assertFalse(Decision("s3cret", emptyList(), 1).toString().contains("s3cret"))
    }
}
