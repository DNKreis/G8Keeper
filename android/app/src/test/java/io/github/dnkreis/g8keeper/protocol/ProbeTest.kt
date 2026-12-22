package io.github.dnkreis.g8keeper.protocol

import kotlinx.coroutines.runBlocking
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import okhttp3.tls.HandshakeCertificates
import okhttp3.tls.HeldCertificate
import org.junit.Assert.assertEquals
import org.junit.Test
import java.net.InetAddress
import java.net.ServerSocket

class ProbeTest {
    private val loopback = InetAddress.getByName("127.0.0.1")

    @Test
    fun anyAnswerMeansReachable() = MockWebServer().use { server ->
        server.start(loopback, 0)
        for (code in listOf(200, 302, 403, 500)) {
            server.enqueue(MockResponse.Builder().code(code).addHeader("Location", "http://nowhere.invalid/").build())
            assertEquals(ProbeResult.Up, runBlocking { probe("http://127.0.0.1:${server.port}/", 2000) })
        }
    }

    @Test
    fun anUntrustedCertificateMeansReachable() = MockWebServer().use { server ->
        val certificate = HeldCertificate.Builder().addSubjectAlternativeName("127.0.0.1").build()
        server.useHttps(HandshakeCertificates.Builder().heldCertificate(certificate).build().sslSocketFactory())
        server.start(loopback, 0)
        assertEquals(ProbeResult.Up, runBlocking { probe("https://127.0.0.1:${server.port}/", 5000) })
    }

    @Test
    fun aRefusedConnectionMeansUnreachable() {
        val port = ServerSocket(0, 1, loopback).use { it.localPort }
        assertEquals(ProbeResult.Down("server unreachable"), runBlocking { probe("http://127.0.0.1:$port/", 5000) })
    }

    @Test
    fun silenceMeansUnreachable() = ServerSocket(0, 1, loopback).use { socket ->
        val url = "http://127.0.0.1:${socket.localPort}/"
        assertEquals(ProbeResult.Down("response timed out"), runBlocking { probe(url, 300) })
    }

    @Test
    fun anInvalidUrlIsNotRequested() {
        assertEquals(ProbeResult.Down("invalid URL"), runBlocking { probe("nas", 300) })
    }
}
