package io.github.dnkreis.g8keeper.protocol

import io.github.dnkreis.g8keeper.instance
import io.github.dnkreis.g8keeper.repositoryRoot
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import org.junit.AfterClass
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.BeforeClass
import org.junit.Test
import java.net.InetAddress
import java.net.ServerSocket
import java.nio.file.Files
import java.time.Duration
import java.time.Instant
import java.util.concurrent.CompletableFuture
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

/**
 * The client against the real G8Keeper server (`src/index.ts`, run by
 * Node), with HiPe and Fortigate simulated. Skipped if the server's
 * dependencies are not installed (`npm ci` at the root), except in CI
 * where that is an error.
 */
class RealServerTest {
    companion object {
        private val segments = listOf("/e2e-aaa111", "/e2e-bbb222", "/e2e-ccc333")
        private val hipe = MockWebServer()
        private val fortigate = MockWebServer()
        private var server: Process? = null
        private var port = 0

        private fun freePort() = ServerSocket(0).use { it.localPort }

        @BeforeClass
        @JvmStatic
        fun startServer() {
            val installed = repositoryRoot.resolve("node_modules/express").isDirectory
            if (System.getenv("CI") == null) assumeTrue("server dependencies not installed", installed)
            check(installed) { "Run `npm ci` at the repository root" }

            val loopback = InetAddress.getByName("127.0.0.1")
            hipe.start(loopback, 0)
            fortigate.start(loopback, 0)
            repeat(10) {
                hipe.enqueue(MockResponse.Builder().code(201).body("{}").build())
                fortigate.enqueue(MockResponse.Builder().code(200).body("{}").build())
            }
            port = freePort()
            val process = ProcessBuilder("node", "src/index.ts").directory(repositoryRoot).redirectErrorStream(true).apply {
                environment() += mapOf(
                    "PORT" to "$port",
                    "HEALTHCHECK_PORT" to "${freePort()}",
                    "SEQUENCE_PATHS" to segments.joinToString(","),
                    "HIPE_API_URL" to "http://127.0.0.1:${hipe.port}/api/v1/ips",
                    "HIPE_API_KEY" to "e2e",
                    "FORTIGATE_URL" to "http://127.0.0.1:${fortigate.port}/fgt",
                    "FORTIGATE_API_KEY" to "e2e",
                    "FORTIGATE_OBJECT_NAME" to "E2E",
                    "FORTIGATE_PENDING_REMOVALS_PATH" to
                        Files.createTempDirectory("g8keeper-e2e").resolve("pending.json").toString(),
                    "LOG_LEVEL" to "info",
                )
            }.start()
            server = process
            val started = CompletableFuture<Boolean>()
            thread(isDaemon = true) {
                process.inputStream.bufferedReader().forEachLine { if ("server_started" in it) started.complete(true) }
                started.complete(false)
            }
            check(started.get(20, TimeUnit.SECONDS)) { "The server did not start" }
        }

        @AfterClass
        @JvmStatic
        fun stopServer() {
            server?.destroy()
            server?.waitFor(5, TimeUnit.SECONDS)
            hipe.close()
            fortigate.close()
        }
    }

    private fun gate(paths: List<String> = segments) =
        instance(baseUrl = "http://127.0.0.1:$port", paths = paths, delayMs = 20)

    /** One test: the server follows the client by IP, two sequences at once would reset each other. */
    @Test
    fun wrongThenRightSequenceUpToHipe() = runBlocking {
        val client = KnockClient(allowHttp = true)

        val wrong = client.knock(gate(listOf(segments[0], segments[2], segments[1])))
        assertTrue((wrong as KnockResult.Failure).message.startsWith("Sequence refused (response 404)"))

        val pending = checkNotNull((client.knock(gate()) as KnockResult.Success).pending)
        assertEquals(listOf("1h", "6h", "24h"), pending.decision.durations)
        assertEquals(false, pending.choose("48h"))
        assertTrue(pending.choose("6h"))
        assertEquals("a decision is only used once", false, pending.choose("24h"))

        val request = checkNotNull(hipe.takeRequest(5, TimeUnit.SECONDS))
        val entry = Json.parseToJsonElement(checkNotNull(request.body).utf8()).jsonObject
        assertEquals("127.0.0.1", entry.getValue("value").jsonPrimitive.content)
        val lifetime = Duration.between(Instant.now(), Instant.parse(entry.getValue("expiresAt").jsonPrimitive.content))
        assertTrue("$lifetime", lifetime > Duration.ofMinutes(359) && lifetime <= Duration.ofMinutes(361))
        assertTrue(checkNotNull(fortigate.takeRequest(5, TimeUnit.SECONDS)).body?.utf8().orEmpty().contains("\"add\""))
        assertEquals(1, hipe.requestCount)
    }
}
