package io.github.dnkreis.g8keeper.vault

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import java.security.KeyStore
import java.security.UnrecoverableKeyException
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

private const val KEYSTORE = "AndroidKeyStore"
private const val ALIAS = "vault"

/**
 * AES key of the Android Keystore: it never leaves the phone's secure
 * hardware, and each use needs its own fingerprint, face or device PIN.
 * Android destroys it when the screen lock is removed.
 */
class PhoneKeyGuard : KeyGuard {
    override fun newKeyCipher(): Cipher {
        deleteKey()
        val spec = KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setKeySize(256)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setUserAuthenticationRequired(true)
            // 0 = authentication for every use, never a time window opened by unlocking the phone.
            .setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG or KeyProperties.AUTH_DEVICE_CREDENTIAL)
            .build()
        val key = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE).run {
            init(spec)
            generateKey()
        }
        return Cipher.getInstance(CIPHER).apply { init(Cipher.ENCRYPT_MODE, key) }
    }

    override fun openCipher(iv: ByteArray): Cipher {
        try {
            val key = keyStore().getKey(ALIAS, null) as? SecretKey ?: throw KeyLostException()
            return Cipher.getInstance(CIPHER).apply { init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(GCM_TAG_BITS, iv)) }
        } catch (e: KeyPermanentlyInvalidatedException) {
            throw KeyLostException(e)
        } catch (e: UnrecoverableKeyException) {
            throw KeyLostException(e)
        }
    }

    override fun deleteKey() = keyStore().deleteEntry(ALIAS)

    private fun keyStore(): KeyStore = KeyStore.getInstance(KEYSTORE).apply { load(null) }
}
