package io.github.dnkreis.g8keeper.vault

import android.app.Activity
import android.hardware.biometrics.BiometricManager
import android.hardware.biometrics.BiometricPrompt
import android.os.CancellationSignal
import io.github.dnkreis.g8keeper.R
import kotlinx.coroutines.suspendCancellableCoroutine
import javax.crypto.Cipher
import kotlin.coroutines.resume

private const val ALLOWED =
    BiometricManager.Authenticators.BIOMETRIC_STRONG or BiometricManager.Authenticators.DEVICE_CREDENTIAL

/** `false` if the phone has neither a screen lock nor biometrics: nothing could protect the vault. */
fun canAuthenticate(activity: Activity): Boolean =
    activity.getSystemService(BiometricManager::class.java).canAuthenticate(ALLOWED) == BiometricManager.BIOMETRIC_SUCCESS

/** Android's own fingerprint, face or PIN dialog. Call it from the main thread. */
class PhoneAuthenticator(private val activity: Activity) : Authenticator {
    override suspend fun authenticate(cipher: Cipher): AuthResult = suspendCancellableCoroutine { continuation ->
        val signal = CancellationSignal()
        continuation.invokeOnCancellation { signal.cancel() }
        val callback = object : BiometricPrompt.AuthenticationCallback() {
            override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                val granted = result.cryptoObject?.cipher
                continuation.resume(if (granted != null) AuthResult.Granted(granted) else AuthResult.Cancelled)
            }

            // A finger not recognised is not an error: the dialog stays open for another try.
            override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                val cancelled = errorCode == BiometricPrompt.BIOMETRIC_ERROR_USER_CANCELED ||
                    errorCode == BiometricPrompt.BIOMETRIC_ERROR_CANCELED
                continuation.resume(if (cancelled) AuthResult.Cancelled else AuthResult.Refused(errString.toString()))
            }
        }
        BiometricPrompt.Builder(activity)
            .setTitle(activity.getString(R.string.unlock_title))
            .setAllowedAuthenticators(ALLOWED)
            .build()
            .authenticate(BiometricPrompt.CryptoObject(cipher), signal, activity.mainExecutor, callback)
    }
}
