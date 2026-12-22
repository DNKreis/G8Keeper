package io.github.dnkreis.g8keeper.validation

import io.github.dnkreis.g8keeper.Instance
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

/** Server's default step timeout (SEQUENCE_STEP_TIMEOUT_SECONDS). */
const val SERVER_STEP_TIMEOUT_MS = 20_000
const val MAX_DELAY_MS = 60_000

/** Minimum segment length, "/" excluded (the server's `MIN_SEGMENT_LENGTH`). */
const val MIN_SEGMENT_LENGTH = 8

/** Characters allowed after the "/" (the server's `SEGMENT_PATTERN`). */
private val SEGMENT_PATTERN = Regex("/[A-Za-z0-9_-]+")
private val COLOR_PATTERN = Regex("#[0-9a-fA-F]{6}")

/** G8Keeper paths refused as segments (see the server's `src/paths.ts`). */
private val RESERVED_PATHS = setOf(
    "/success",
    "/choose-duration",
    "/favicon.ico",
    "/robots.txt",
    "/apple-touch-icon.png",
    "/apple-touch-icon-precomposed.png",
)

enum class InstanceField { NAME, COLOR, BASE_URL, PATHS, DELAY_MS, PROBE_URL }

data class ValidationResult(val errors: Map<InstanceField, String>, val warnings: List<String>)

/** `https://gate.example.com/` → `https://gate.example.com`; `null` if it is not a bare origin. */
fun normalizeBaseUrl(value: String): String? {
    val url = value.trim().toHttpUrlOrNull() ?: return null
    val bare = url.encodedPath == "/" &&
        url.query.isNullOrEmpty() &&
        url.fragment.isNullOrEmpty() &&
        url.username.isEmpty() &&
        url.password.isEmpty()
    return if (bare) url.toString().substringBefore('?').substringBefore('#').removeSuffix("/") else null
}

/** Splits the input (one line or comma per segment), like SEQUENCE_PATHS on the server. */
fun parsePaths(raw: String): List<String> = raw.split('\n', ',').map(String::trim).filter(String::isNotEmpty)

/**
 * Same rules as the server's `parseSequencePaths` (`src/config.ts`).
 * Messages give the segment's position, never its value: it is a secret.
 */
fun validatePaths(paths: List<String>): String? {
    if (paths.size !in 3..5) return "3 to 5 segments (${paths.size} entered)."
    paths.forEachIndexed { index, path ->
        val segment = "Segment ${index + 1}"
        when {
            !path.startsWith("/") -> return "$segment must start with \"/\"."
            path in RESERVED_PATHS -> return "$segment is reserved by G8Keeper."
            !SEGMENT_PATTERN.matches(path) -> return "$segment: only letters, digits, \"-\" and \"_\" after \"/\"."
            path.length - 1 < MIN_SEGMENT_LENGTH -> return "$segment is too short: at least $MIN_SEGMENT_LENGTH characters after \"/\"."
        }
    }
    return if (paths.toSet().size != paths.size) "Two identical segments." else null
}

/**
 * Same rules as the extension's `validateInstance`, with one difference:
 * unless `allowHttp` is set (tests against a local server), G8Keeper must
 * be reached over HTTPS, since the sequence is a secret.
 */
fun validateInstance(
    instance: Instance,
    others: List<Instance> = emptyList(),
    allowHttp: Boolean = false,
): ValidationResult {
    val errors = mutableMapOf<InstanceField, String>()
    val warnings = mutableListOf<String>()

    val name = instance.name.trim()
    if (name.isEmpty()) {
        errors[InstanceField.NAME] = "Name required."
    } else if (others.any { it.id != instance.id && it.name.trim().equals(name, ignoreCase = true) }) {
        errors[InstanceField.NAME] = "Another instance already has this name."
    }

    if (!COLOR_PATTERN.matches(instance.color)) {
        errors[InstanceField.COLOR] = "Hexadecimal code expected, e.g. #1e90ff."
    }

    val gate = normalizeBaseUrl(instance.baseUrl)?.toHttpUrlOrNull()
    when {
        gate == null -> errors[InstanceField.BASE_URL] = "Origin without a path expected, e.g. https://gate.example.com"
        gate.isHttps -> Unit
        !allowHttp -> errors[InstanceField.BASE_URL] = "HTTPS required: over http, the sequence travels in clear."
        !isLocalHost(gate) -> warnings += "G8Keeper over http: the sequence travels in clear on the network."
    }

    validatePaths(instance.paths)?.let { errors[InstanceField.PATHS] = it }

    if (instance.delayMs !in 0..MAX_DELAY_MS) {
        errors[InstanceField.DELAY_MS] = "Integer between 0 and $MAX_DELAY_MS ms."
    } else if (instance.delayMs >= SERVER_STEP_TIMEOUT_MS * 3 / 4) {
        warnings += "A ${instance.delayMs} ms delay is close to or beyond the server's step timeout " +
            "(${SERVER_STEP_TIMEOUT_MS / 1000} s by default): the sequence may expire."
    }

    val probe = instance.probeUrl.trim()
    if (probe.isNotEmpty() && probe.toHttpUrlOrNull() == null) {
        errors[InstanceField.PROBE_URL] = "Invalid http(s) URL."
    }

    return ValidationResult(errors, warnings)
}

private fun isLocalHost(url: HttpUrl): Boolean =
    url.host == "localhost" || url.host == "127.0.0.1" || url.host == "::1" || url.host.endsWith(".localhost")
