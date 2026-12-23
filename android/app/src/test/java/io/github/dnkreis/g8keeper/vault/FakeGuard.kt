package io.github.dnkreis.g8keeper.vault

import java.security.ProviderException
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** Stands for the Android Keystore, which only exists on a phone. */
class FakeGuard : KeyGuard {
    var key: SecretKey? = null
    var broken = false

    override fun newKeyCipher(): Cipher {
        key = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
        return Cipher.getInstance(CIPHER).apply { init(Cipher.ENCRYPT_MODE, key) }
    }

    override fun openCipher(iv: ByteArray): Cipher {
        if (broken) throw ProviderException()
        val current = key ?: throw KeyLostException()
        return Cipher.getInstance(CIPHER).apply { init(Cipher.DECRYPT_MODE, current, GCMParameterSpec(GCM_TAG_BITS, iv)) }
    }

    override fun deleteKey() {
        key = null
    }
}
