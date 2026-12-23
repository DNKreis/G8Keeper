package io.github.dnkreis.g8keeper.protocol

import io.github.dnkreis.g8keeper.Instance
import io.github.dnkreis.g8keeper.validation.normalizeBaseUrl
import kotlinx.coroutines.delay
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.put
import okhttp3.Dns
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import javax.net.SocketFactory

/** Duration choice pending on the server, read from the success page. */
data class Decision(val decisionId: String, val durations: List<String>, val timeoutSeconds: Int) {
    /** Whoever holds the id can choose in the user's place: never in a log. */
    override fun toString(): String = "Decision(durations=$durations, timeoutSeconds=$timeoutSeconds)"
}

sealed interface KnockResult {
    /** `pending` is `null` if the page holds no readable decision (older server). */
    class Success(val pending: PendingChoice?) : KnockResult

    data class Failure(val message: String) : KnockResult
}

/**
 * The G8Keeper protocol from the client's side, as in the extension's
 * `lib/knock.ts`:
 *
 * - each segment is requested with `GET`, in order, from the same IP;
 * - the server answers the same 404 to a successful step and to an error:
 *   there is no telling where a sequence failed, only the end counts;
 * - the last step redirects (302) to `/success?token=…`, a page served
 *   only once, which carries the pending duration decision.
 *
 * `dns` and `socketFactory` let the caller bind the whole sequence to one
 * network. `allowHttp` is for tests against a local server only.
 */
class KnockClient(
    private val dns: Dns = Dns.SYSTEM,
    private val socketFactory: SocketFactory = SocketFactory.getDefault(),
    private val allowHttp: Boolean = false,
    requestTimeoutMs: Long = 10_000,
) {
    private val client = strictClient(requestTimeoutMs)

    /** `onStep` is called before each request, from 1 to the number of segments. */
    suspend fun knock(instance: Instance, onStep: (step: Int, total: Int) -> Unit = { _, _ -> }): KnockResult {
        val origin = normalizeBaseUrl(instance.baseUrl)?.toHttpUrlOrNull()
            ?: return KnockResult.Failure("Invalid G8Keeper URL.")
        if (!origin.isHttps && !allowHttp) return KnockResult.Failure("HTTPS required.")

        val pinned = PinnedDns(dns)
        val session = client.newBuilder().dns(pinned).socketFactory(socketFactory).addNetworkInterceptor(pinned).build()

        val total = instance.paths.size
        var last: Reply? = null
        instance.paths.forEachIndexed { index, path ->
            if (index > 0) delay(instance.delayMs.toLong())
            onStep(index + 1, total)
            val url = origin.resolve(path) ?: return KnockResult.Failure("Invalid segment ${index + 1}.")
            last = try {
                session.send(Request(url))
            } catch (e: IOException) {
                return KnockResult.Failure("Step ${index + 1}/$total: ${describeError(e)}.")
            }
        }

        val success = successUrl(origin, last) ?: return refused(last)
        val page = try {
            session.send(Request(success))
        } catch (e: IOException) {
            return KnockResult.Failure("Success page: ${describeError(e)}.")
        }
        if (page.code != 200) return refused(page)
        return KnockResult.Success(parseDecision(page.body)?.let { SessionChoice(session, origin, it) })
    }

    /** The redirect is only followed to the success page of the same origin. */
    private fun successUrl(origin: HttpUrl, reply: Reply?): HttpUrl? {
        if (reply?.code != 302) return null
        val target = reply.location?.let(origin::resolve) ?: return null
        val sameOrigin = target.scheme == origin.scheme && target.host == origin.host && target.port == origin.port
        return target.takeIf { sameOrigin && it.encodedPath == "/success" }
    }

    private fun refused(reply: Reply?) = KnockResult.Failure(
        "Sequence refused (response ${reply?.code ?: "?"}): wrong segments, order or delay, " +
            "IP changed along the way, or sequence already used.",
    )
}

/** Trust duration to choose after a successful sequence. */
interface PendingChoice {
    val decision: Decision

    /**
     * `false` if the server no longer knows the decision (expired, already
     * chosen). Throws an [IOException] if the server cannot be reached.
     */
    suspend fun choose(duration: String): Boolean
}

/** Sent from the same network and address as the sequence: the server checks the IP. */
private class SessionChoice(
    private val client: OkHttpClient,
    private val origin: HttpUrl,
    override val decision: Decision,
) : PendingChoice {
    override suspend fun choose(duration: String): Boolean {
        val body = buildJsonObject {
            put("decisionId", decision.decisionId)
            put("duration", duration)
        }.toString().encodeToByteArray().toRequestBody("application/json".toMediaType())
        val request = Request.Builder().url(origin.newBuilder().encodedPath("/choose-duration").build()).post(body).build()
        return client.send(request).code == 200
    }
}

private val DECISION_BLOCK = Regex("""<script type="application/json" id="g8keeper-decision">([^<]*)</script>""")

/** Reads the decision from the success page; `null` if missing or malformed. */
internal fun parseDecision(html: String): Decision? {
    val json = DECISION_BLOCK.find(html)?.groupValues?.get(1) ?: return null
    val value = try {
        Json.parseToJsonElement(json) as? JsonObject
    } catch (_: SerializationException) {
        null
    }
    val id = value?.get("decisionId") as? JsonPrimitive
    val durations = (value?.get("durations") as? JsonArray)?.map { it as? JsonPrimitive }
    val timeout = (value?.get("timeoutSeconds") as? JsonPrimitive)?.takeUnless { it.isString }?.intOrNull
    if (id?.isString != true || durations == null || timeout == null) return null
    if (durations.any { it?.isString != true }) return null
    return Decision(id.content, durations.mapNotNull { it?.content }, timeout)
}
