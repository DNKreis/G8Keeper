package io.github.dnkreis.g8keeper.protocol

import okhttp3.Dns
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.Request
import java.io.IOException
import java.security.cert.CertificateException
import javax.net.SocketFactory
import javax.net.ssl.SSLPeerUnverifiedException

sealed interface ProbeResult {
    data object Up : ProbeResult

    data class Down(val detail: String) : ProbeResult
}

/**
 * Probes the protected resource. Any HTTP response at all (including an
 * error or a redirect) proves the filtering lets traffic through, and so
 * does a certificate the phone does not trust: the server answered. A
 * timeout or a refused connection: down.
 */
suspend fun probe(
    url: String,
    timeoutMs: Long,
    dns: Dns = Dns.SYSTEM,
    socketFactory: SocketFactory = SocketFactory.getDefault(),
): ProbeResult {
    val target = url.trim().toHttpUrlOrNull() ?: return ProbeResult.Down("invalid URL")
    val client = strictClient(timeoutMs).newBuilder().dns(dns).socketFactory(socketFactory).build()
    return try {
        client.send(Request(target))
        ProbeResult.Up
    } catch (e: IOException) {
        if (isCertificateError(e)) ProbeResult.Up else ProbeResult.Down(describeError(e))
    }
}

private fun isCertificateError(error: Throwable): Boolean =
    generateSequence(error) { it.cause }.any { it is CertificateException || it is SSLPeerUnverifiedException }
