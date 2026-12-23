package io.github.dnkreis.g8keeper.vault

import io.github.dnkreis.g8keeper.Instance
import io.github.dnkreis.g8keeper.transfer.DEFAULT_PROBE_TIMEOUT_MS
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.addJsonObject

const val DEFAULT_RELOCK_MINUTES = 5

/** Everything the app stores. Always encrypted. */
data class VaultData(
    val instances: List<Instance>,
    val probeTimeoutMs: Int = DEFAULT_PROBE_TIMEOUT_MS,
    /** Time the app stays unlocked; 0 = until it leaves the screen. */
    val relockMinutes: Int = DEFAULT_RELOCK_MINUTES,
    /** Instance chosen for the quick settings tile. */
    val tileInstanceId: String? = null,
) {
    /** The chosen one, otherwise the first. */
    val tileInstance: Instance? get() = instances.find { it.id == tileInstanceId } ?: instances.firstOrNull()
}

internal fun VaultData.encode(): ByteArray = buildJsonObject {
    putJsonArray("instances") {
        instances.forEach { instance ->
            addJsonObject {
                put("id", instance.id)
                put("name", instance.name)
                put("color", instance.color)
                put("baseUrl", instance.baseUrl)
                putJsonArray("paths") { instance.paths.forEach { add(it) } }
                put("delayMs", instance.delayMs)
                put("probeUrl", instance.probeUrl)
            }
        }
    }
    put("probeTimeoutMs", probeTimeoutMs)
    put("relockMinutes", relockMinutes)
    tileInstanceId?.let { put("tileInstanceId", it) }
}.toString().encodeToByteArray()

/** The content was authenticated by its decryption: an unexpected shape is a bug, not an input. */
internal fun decodeVaultData(bytes: ByteArray): VaultData {
    val json = Json.parseToJsonElement(bytes.decodeToString()).jsonObject
    return VaultData(
        instances = json.getValue("instances").jsonArray.map { element ->
            val value = element.jsonObject
            Instance(
                id = value.text("id"),
                name = value.text("name"),
                color = value.text("color"),
                baseUrl = value.text("baseUrl"),
                paths = value.getValue("paths").jsonArray.map { it.jsonPrimitive.content },
                delayMs = value.getValue("delayMs").jsonPrimitive.int,
                probeUrl = value.text("probeUrl"),
            )
        },
        probeTimeoutMs = json.getValue("probeTimeoutMs").jsonPrimitive.int,
        relockMinutes = json.getValue("relockMinutes").jsonPrimitive.int,
        // Missing from the files written before the tile existed.
        tileInstanceId = json["tileInstanceId"]?.jsonPrimitive?.content,
    )
}

private fun JsonObject.text(key: String): String = getValue(key).jsonPrimitive.content
