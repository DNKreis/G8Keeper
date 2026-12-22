package io.github.dnkreis.g8keeper.protocol

import kotlinx.coroutines.suspendCancellableCoroutine
import okhttp3.Call
import okhttp3.Callback
import okhttp3.ConnectionPool
import okhttp3.Dns
import okhttp3.Interceptor
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import java.io.IOException
import java.io.InterruptedIOException
import java.net.InetAddress
import java.net.Proxy
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.coroutines.resumeWithException

/** The success page is about 5 KB. */
private const val MAX_BODY_BYTES = 256L * 1024

internal class Reply(val code: Int, val location: String?, val body: String)

/**
 * Client without cache, cookies, redirects nor replays.
 *
 * Each request gets its own connection (nothing is kept in the pool): the
 * server closes an idle one after a few seconds, and a request sent on a
 * dying connection fails without telling whether the server saw it.
 */
internal fun strictClient(timeoutMs: Long): OkHttpClient = OkHttpClient.Builder()
    .callTimeout(timeoutMs, TimeUnit.MILLISECONDS)
    .followRedirects(false)
    .followSslRedirects(false)
    .retryOnConnectionFailure(false)
    .connectionPool(ConnectionPool(0, 1, TimeUnit.SECONDS))
    .addNetworkInterceptor(SendOnceInterceptor)
    .build()

/**
 * A segment received twice resets the sequence on the server, so a
 * request must never leave twice. `retryOnConnectionFailure(false)` does
 * not cover everything (a 503 with `Retry-After: 0` is replayed): this
 * interceptor, reached once connected and right before sending, does.
 */
private object SendOnceInterceptor : Interceptor {
    class Sent : AtomicBoolean(false)

    override fun intercept(chain: Interceptor.Chain): Response {
        val sent = chain.request().tag(Sent::class.java)
        if (sent == null || !sent.compareAndSet(false, true)) throw IOException("Request already sent")
        return chain.proceed(chain.request())
    }
}

/**
 * Keeps the address of the first connection for the whole sequence. The
 * server follows the client by IP: switching between IPv4 and IPv6 midway
 * would make it fail.
 */
internal class PinnedDns(private val delegate: Dns) : Dns, Interceptor {
    @Volatile
    private var pinned: InetAddress? = null

    override fun lookup(hostname: String): List<InetAddress> = pinned?.let(::listOf) ?: delegate.lookup(hostname)

    override fun intercept(chain: Interceptor.Chain): Response {
        val route = chain.connection()?.route()
        // Behind a proxy, the connected address is the proxy's, not the host's.
        if (pinned == null && route?.proxy?.type() == Proxy.Type.DIRECT) pinned = route.socketAddress.address
        return chain.proceed(chain.request())
    }
}

/** Sends the request and reads the whole answer; cancelling the coroutine cancels the call. */
internal suspend fun OkHttpClient.send(request: Request): Reply = suspendCancellableCoroutine { continuation ->
    val once = request.newBuilder().tag(SendOnceInterceptor.Sent::class.java, SendOnceInterceptor.Sent()).build()
    val call = newCall(once)
    continuation.invokeOnCancellation { call.cancel() }
    call.enqueue(object : Callback {
        override fun onFailure(call: Call, e: IOException) = continuation.resumeWithException(e)

        override fun onResponse(call: Call, response: Response) {
            continuation.resumeWith(
                runCatching {
                    response.use { Reply(it.code, it.header("Location"), it.peekBody(MAX_BODY_BYTES).string()) }
                },
            )
        }
    })
}

internal fun describeError(error: IOException): String =
    if (error is InterruptedIOException) "response timed out" else "server unreachable"
