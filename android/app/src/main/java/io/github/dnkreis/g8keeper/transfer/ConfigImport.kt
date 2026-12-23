package io.github.dnkreis.g8keeper.transfer

import io.github.dnkreis.g8keeper.Instance
import io.github.dnkreis.g8keeper.validation.normalizeBaseUrl
import io.github.dnkreis.g8keeper.validation.validateInstance
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.security.GeneralSecurityException
import java.util.Base64
import java.util.UUID
import javax.crypto.Cipher
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.PBEKeySpec
import javax.crypto.spec.SecretKeySpec

/**
 * Reads the configuration exported by the browser extension
 * (`extension/lib/transfer.ts`): a JSON file whose content is encrypted
 * with a password (PBKDF2-SHA-256, then AES-256-GCM).
 */

const val DEFAULT_PROBE_TIMEOUT_MS = 3000

/** The extension writes 600,000. Beyond this, a crafted file would only freeze the phone. */
private const val MAX_ITERATIONS = 10_000_000

private const val GCM_TAG_BITS = 128

/** `message` is meant to be shown to the user. */
class ImportException(message: String) : Exception(message)

/** An instance left out, and why. */
data class RejectedInstance(val name: String, val reason: String)

data class ImportResult(
    val instances: List<Instance>,
    val probeTimeoutMs: Int,
    val rejected: List<RejectedInstance>,
)

private class ExportFile(val iterations: Int, val salt: ByteArray, val iv: ByteArray, val data: ByteArray)

/** Throws an [ImportException]: file not recognised, or wrong password. */
suspend fun importConfig(text: String, password: String, allowHttp: Boolean = false): ImportResult =
    withContext(Dispatchers.Default) {
        val payload = decrypt(parseExportFile(text), password)
        val rejected = mutableListOf<RejectedInstance>()
        val instances = (payload["instances"] as? JsonArray).orEmpty().mapNotNull { element ->
            readInstance(element, allowHttp, rejected)
        }
        val timeout = (payload["settings"] as? JsonObject)?.int("probeTimeoutMs")?.takeIf { it in 500..30_000 }
        ImportResult(instances, timeout ?: DEFAULT_PROBE_TIMEOUT_MS, rejected)
    }

/**
 * `replace`: the imported instances replace everything. Otherwise they
 * are added; an instance already present (same id) is updated, a name
 * already used by another one gets the "(imported)" suffix.
 */
fun mergeInstances(existing: List<Instance>, imported: List<Instance>, replace: Boolean): List<Instance> {
    if (replace) return imported
    val result = existing.toMutableList()
    for (incoming in imported) {
        val index = result.indexOfFirst { it.id == incoming.id }
        if (index >= 0) {
            result[index] = incoming
            continue
        }
        var name = incoming.name
        var copy = 1
        while (result.any { it.name.trim().equals(name, ignoreCase = true) }) {
            name = "${incoming.name} (imported${if (copy > 1) " $copy" else ""})"
            copy++
        }
        result += incoming.copy(name = name)
    }
    return result
}

private fun parseExportFile(text: String): ExportFile {
    val file = try {
        Json.parseToJsonElement(text) as? JsonObject
    } catch (_: SerializationException) {
        null
    }
    if (file?.string("format") != "g8keeper-export") throw ImportException("This file is not a G8Keeper export.")

    val kdf = file["kdf"] as? JsonObject
    val iterations = kdf?.int("iterations")
    val salt = kdf?.base64("salt")
    val iv = file.base64("iv")
    val data = file.base64("data")
    if (
        file.int("version") != 1 ||
        kdf?.string("name") != "PBKDF2" ||
        kdf.string("hash") != "SHA-256" ||
        iterations == null || iterations !in 1..MAX_ITERATIONS ||
        salt == null || iv == null || data == null
    ) {
        throw ImportException("This G8Keeper export is damaged or from an unsupported version.")
    }
    return ExportFile(iterations, salt, iv, data)
}

private fun decrypt(file: ExportFile, password: String): JsonObject {
    try {
        // PBKDF2WithHmacSHA256 encodes the password in UTF-8, like the
        // extension's TextEncoder (checked by contract/export.json).
        val spec = PBEKeySpec(password.toCharArray(), file.salt, file.iterations, 256)
        val key = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).encoded
        spec.clearPassword()
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(GCM_TAG_BITS, file.iv))
        return Json.parseToJsonElement(cipher.doFinal(file.data).decodeToString()) as JsonObject
    } catch (e: Exception) {
        // The cause is not kept: a parsing error would quote the decrypted content.
        if (e is GeneralSecurityException || e is IllegalArgumentException || e is ClassCastException) {
            throw ImportException("Wrong password, or tampered file.")
        }
        throw e
    }
}

/** Unknown or badly typed fields become values the validation refuses. */
private fun readInstance(element: JsonElement, allowHttp: Boolean, rejected: MutableList<RejectedInstance>): Instance? {
    val value = element as? JsonObject
    val name = value?.string("name")?.trim().orEmpty()
    if (value == null) {
        rejected += RejectedInstance(name, "Unreadable instance.")
        return null
    }
    val baseUrl = value.string("baseUrl").orEmpty()
    val instance = Instance(
        id = value.string("id")?.takeIf(String::isNotEmpty) ?: UUID.randomUUID().toString(),
        name = name,
        color = value.string("color").orEmpty(),
        baseUrl = normalizeBaseUrl(baseUrl) ?: baseUrl,
        paths = (value["paths"] as? JsonArray).orEmpty().mapNotNull { it.stringOrNull() },
        delayMs = value.int("delayMs") ?: -1,
        probeUrl = value.string("probeUrl").orEmpty(),
    )
    val errors = validateInstance(instance, allowHttp = allowHttp).errors
    if (errors.isEmpty()) return instance
    rejected += RejectedInstance(name, errors.values.first())
    return null
}

private fun JsonElement.stringOrNull(): String? = (this as? JsonPrimitive)?.takeIf { it.isString }?.content

private fun JsonObject.string(key: String): String? = this[key]?.stringOrNull()

/** JSON integer, including when written `500.0`; `null` otherwise. */
private fun JsonObject.int(key: String): Int? {
    val number = (this[key] as? JsonPrimitive)?.takeUnless { it.isString }?.content?.toDoubleOrNull() ?: return null
    return number.toInt().takeIf { it.toDouble() == number }
}

private fun JsonObject.base64(key: String): ByteArray? = try {
    string(key)?.let(Base64.getDecoder()::decode)?.takeIf { it.isNotEmpty() }
} catch (_: IllegalArgumentException) {
    null
}
