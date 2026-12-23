package io.github.dnkreis.g8keeper.vault

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import java.io.File
import java.io.FileOutputStream
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

internal const val CIPHER = "AES/GCM/NoPadding"
internal const val GCM_TAG_BITS = 128

/** Ties the encrypted content to this use and this format version. */
private val CONTENT_LABEL = "g8keeper-vault-1".encodeToByteArray()

/** Bytes encrypted with AES-GCM and their IV. */
internal class Sealed(val iv: ByteArray, val data: ByteArray)

/**
 * What is on disk: a random data key, encrypted by the phone's key (see
 * [KeyGuard]), and the content encrypted by that data key. Saving a change
 * while unlocked then needs no new fingerprint.
 */
internal class VaultFile(val wrappedKey: Sealed, val content: Sealed)

internal fun sealContent(dataKey: ByteArray, content: ByteArray): Sealed {
    val cipher = Cipher.getInstance(CIPHER)
    // No IV given: the cipher draws a new random one each time.
    cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(dataKey, "AES"))
    cipher.updateAAD(CONTENT_LABEL)
    return Sealed(cipher.iv, cipher.doFinal(content))
}

/** Throws a `GeneralSecurityException` if the key is wrong or the content altered. */
internal fun openContent(dataKey: ByteArray, sealed: Sealed): ByteArray {
    val cipher = Cipher.getInstance(CIPHER)
    cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(dataKey, "AES"), GCMParameterSpec(GCM_TAG_BITS, sealed.iv))
    cipher.updateAAD(CONTENT_LABEL)
    return cipher.doFinal(sealed.data)
}

/** Vault file, replaced in one go: an interrupted write leaves the previous version. */
internal class VaultStore(private val file: File) {
    private val temporary = File(file.path + ".tmp")

    fun exists(): Boolean = file.exists()

    /** Throws an `IllegalArgumentException` or a `NoSuchElementException` if the file is damaged. */
    fun read(): VaultFile {
        val json = Json.parseToJsonElement(file.readText()).jsonObject
        require(json.getValue("version").jsonPrimitive.int == 1) { "Unknown vault version" }
        return VaultFile(json.sealed("key"), json.sealed("content"))
    }

    fun write(vault: VaultFile) {
        val json = buildJsonObject {
            put("version", 1)
            put("key", vault.wrappedKey.toJson())
            put("content", vault.content.toJson())
        }
        FileOutputStream(temporary).use {
            it.write(json.toString().encodeToByteArray())
            it.fd.sync()
        }
        Files.move(temporary.toPath(), file.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
    }

    fun delete() {
        temporary.delete()
        file.delete()
    }

    private fun Sealed.toJson() = buildJsonObject {
        put("iv", Base64.getEncoder().encodeToString(iv))
        put("data", Base64.getEncoder().encodeToString(data))
    }

    private fun JsonObject.sealed(key: String): Sealed {
        val value = getValue(key).jsonObject
        fun bytes(name: String) = Base64.getDecoder().decode(value.getValue(name).jsonPrimitive.content)
        return Sealed(bytes("iv"), bytes("data"))
    }
}
