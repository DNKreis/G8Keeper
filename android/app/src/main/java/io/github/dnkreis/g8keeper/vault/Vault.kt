package io.github.dnkreis.g8keeper.vault

import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.io.IOException
import java.security.GeneralSecurityException
import java.security.ProviderException
import java.security.SecureRandom
import javax.crypto.AEADBadTagException
import javax.crypto.Cipher

/** The key kept by the phone, usable only after a fingerprint or the device PIN. */
interface KeyGuard {
    /** New key (any previous one is lost), ready to encrypt once authenticated. */
    fun newKeyCipher(): Cipher

    /** Existing key, ready to decrypt once authenticated. Throws a [KeyLostException]. */
    fun openCipher(iv: ByteArray): Cipher

    fun deleteKey()
}

/** The phone destroyed the key, typically because its screen lock was removed. */
class KeyLostException(cause: Throwable? = null) : Exception(cause)

/** Asks for a fingerprint, face or device PIN to make `cipher` usable. */
fun interface Authenticator {
    suspend fun authenticate(cipher: Cipher): AuthResult
}

sealed interface AuthResult {
    class Granted(val cipher: Cipher) : AuthResult

    data object Cancelled : AuthResult

    data class Refused(val message: String) : AuthResult
}

sealed interface VaultState {
    data object Missing : VaultState

    data object Locked : VaultState

    data class Unlocked(val data: VaultData) : VaultState
}

sealed interface VaultResult {
    data object Done : VaultResult

    data object Cancelled : VaultResult

    data class Refused(val message: String) : VaultResult

    /** Nothing can read the content any more: erase, then import again. */
    data object Unreadable : VaultResult
}

/**
 * Encrypted configuration.
 *
 * Once unlocked, the content and its data key stay in memory only, for
 * `relockMinutes` counted from the unlocking: using the app does not
 * extend it. `clock` must keep running while the phone sleeps. Call it
 * from the main thread; the slow parts move to `worker` by themselves.
 */
class Vault(
    file: File,
    private val guard: KeyGuard,
    private val scope: CoroutineScope,
    private val clock: () -> Long,
    private val worker: CoroutineDispatcher = Dispatchers.IO,
) {
    private class Session(val dataKey: ByteArray, val wrappedKey: Sealed, val unlockedAt: Long)

    private val store = VaultStore(file)
    private var session: Session? = null
    private var relock: Job? = null
    private val mutableState = MutableStateFlow(closedState())

    /** The state shown. To use the content, call [data], which checks the time. */
    val state: StateFlow<VaultState> = mutableState.asStateFlow()

    /** The content, or `null` if locked or if the time is up. */
    fun data(): VaultData? {
        lockIfExpired()
        return (mutableState.value as? VaultState.Unlocked)?.data
    }

    /** First configuration: creates the phone's key and leaves the vault unlocked. */
    suspend fun create(data: VaultData, authenticator: Authenticator): VaultResult {
        check(!store.exists()) { "A vault already exists" }
        return guarded {
            val cipher = withContext(worker) { guard.newKeyCipher() }
            authenticated(authenticator, cipher) { granted ->
                val dataKey = ByteArray(32).also(SecureRandom()::nextBytes)
                val wrappedKey = withContext(worker) {
                    Sealed(granted.iv, granted.doFinal(dataKey)).also {
                        store.write(VaultFile(it, sealContent(dataKey, data.encode())))
                    }
                }
                open(Session(dataKey, wrappedKey, clock()), data)
            }
        }
    }

    suspend fun unlock(authenticator: Authenticator): VaultResult = guarded {
        val file = withContext(worker) { store.read() }
        val cipher = withContext(worker) { guard.openCipher(file.wrappedKey.iv) }
        authenticated(authenticator, cipher) { granted ->
            val (dataKey, data) = withContext(worker) {
                val key = granted.doFinal(file.wrappedKey.data)
                key to decodeVaultData(openContent(key, file.content))
            }
            open(Session(dataKey, file.wrappedKey, clock()), data)
        }
    }

    /** Replaces the content, without a new authentication. `false` if locked. */
    fun save(data: VaultData): Boolean {
        lockIfExpired()
        val current = session ?: return false
        store.write(VaultFile(current.wrappedKey, sealContent(current.dataKey, data.encode())))
        open(current, data)
        return true
    }

    /**
     * Changes the content whatever the state: creates the vault the first
     * time, asks for the fingerprint if it is locked.
     */
    suspend fun update(authenticator: Authenticator, transform: (VaultData) -> VaultData): VaultResult {
        if (mutableState.value == VaultState.Missing) return create(transform(VaultData(emptyList())), authenticator)
        if (data() == null) {
            val result = unlock(authenticator)
            if (result != VaultResult.Done) return result
        }
        return guarded { if (data()?.let { save(transform(it)) } == true) VaultResult.Done else VaultResult.Cancelled }
    }

    private suspend fun authenticated(
        authenticator: Authenticator,
        cipher: Cipher,
        block: suspend (Cipher) -> Unit,
    ): VaultResult = when (val result = authenticator.authenticate(cipher)) {
        is AuthResult.Granted -> {
            block(result.cipher)
            VaultResult.Done
        }
        AuthResult.Cancelled -> VaultResult.Cancelled
        is AuthResult.Refused -> VaultResult.Refused(result.message)
    }

    /**
     * Only a lost key or an altered file is reported as unreadable: the user
     * is then told to erase everything. Any other failure may be temporary.
     * Nothing is logged: a parsing error could quote the content.
     */
    private suspend fun guarded(block: suspend () -> VaultResult): VaultResult = try {
        block()
    } catch (_: KeyLostException) {
        VaultResult.Unreadable
    } catch (_: AEADBadTagException) {
        VaultResult.Unreadable
    } catch (_: IllegalArgumentException) {
        VaultResult.Unreadable
    } catch (_: NoSuchElementException) {
        VaultResult.Unreadable
    } catch (_: GeneralSecurityException) {
        VaultResult.Refused("The phone's key did not answer, please try again.")
    } catch (_: ProviderException) {
        VaultResult.Refused("The phone's key did not answer, please try again.")
    } catch (_: IOException) {
        VaultResult.Refused("The configuration could not be read or written.")
    }

    fun lock() {
        relock?.cancel()
        relock = null
        session?.dataKey?.fill(0)
        session = null
        mutableState.value = closedState()
    }

    /** The app left the screen. */
    fun onBackground() {
        if ((mutableState.value as? VaultState.Unlocked)?.data?.relockMinutes == 0) lock()
    }

    /** Deletes the content and the phone's key. Cannot be undone. */
    fun erase() {
        store.delete()
        guard.deleteKey()
        lock()
    }

    private fun closedState(): VaultState = if (store.exists()) VaultState.Locked else VaultState.Missing

    private fun open(opened: Session, data: VaultData) {
        session = opened
        mutableState.value = VaultState.Unlocked(data)
        relock?.cancel()
        relock = null
        val left = remaining(opened, data) ?: return
        relock = scope.launch {
            delay(left)
            relock = null
            lockIfExpired()
        }
    }

    /** Time left in ms; `null` = no time limit (locked when leaving the screen). */
    private fun remaining(current: Session, data: VaultData): Long? =
        if (data.relockMinutes == 0) null else current.unlockedAt + data.relockMinutes * 60_000L - clock()

    private fun lockIfExpired() {
        val current = session ?: return
        val data = (mutableState.value as? VaultState.Unlocked)?.data ?: return
        val left = remaining(current, data)
        if (left != null && left <= 0) lock()
    }
}
