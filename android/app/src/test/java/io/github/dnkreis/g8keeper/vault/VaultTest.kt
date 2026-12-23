package io.github.dnkreis.g8keeper.vault

import io.github.dnkreis.g8keeper.instance
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.currentTime
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import javax.crypto.KeyGenerator

@OptIn(ExperimentalCoroutinesApi::class)
class VaultTest {
    @get:Rule
    val folder = TemporaryFolder()

    private val guard = FakeGuard()
    private var prompts = 0
    private val accept = Authenticator { prompts++; AuthResult.Granted(it) }
    private val cancel = Authenticator { AuthResult.Cancelled }
    private val refuse = Authenticator { AuthResult.Refused("Too many attempts") }

    private val data = VaultData(listOf(instance(name = "Maison é", probeUrl = "https://nas.example.com")), probeTimeoutMs = 4500)
    private val file: File by lazy { folder.root.resolve("vault.json") }

    /** A new object over the same file: what Android does after stopping the app. */
    private fun TestScope.vault() =
        Vault(file, guard, backgroundScope, { currentTime }, StandardTestDispatcher(testScheduler))

    private val minute = 60_000L

    @Test
    fun nothingIsReadableOnDisk() = runTest {
        val vault = vault()
        assertEquals(VaultState.Missing, vault.state.value)
        assertEquals(VaultResult.Done, vault.create(data, accept))
        assertEquals(VaultState.Unlocked(data), vault.state.value)
        assertEquals(listOf("vault.json"), folder.root.list()?.toList())
        val content = file.readText()
        for (secret in listOf("aaa11111", "gate.example", "Maison", "instances")) assertFalse(secret, content.contains(secret))
    }

    @Test
    fun aRestartedAppIsLockedUntilAuthentication() = runTest {
        vault().create(data, accept)
        val vault = vault()
        assertEquals(VaultState.Locked, vault.state.value)
        assertNull(vault.data())
        assertFalse(vault.save(data))

        assertEquals(VaultResult.Cancelled, vault.unlock(cancel))
        assertEquals(VaultResult.Refused("Too many attempts"), vault.unlock(refuse))
        assertNull(vault.data())

        assertEquals(VaultResult.Done, vault.unlock(accept))
        assertEquals(data, vault.data())
    }

    @Test
    fun aCancelledCreationLeavesNothing() = runTest {
        val vault = vault()
        assertEquals(VaultResult.Cancelled, vault.create(data, cancel))
        assertEquals(VaultState.Missing, vault.state.value)
        assertFalse(file.exists())
    }

    @Test
    fun locksAfterFiveMinutesEvenIfUsed() = runTest {
        val vault = vault()
        vault.create(data, accept)
        advanceTimeBy(4 * minute)
        assertEquals(data, vault.data())
        assertTrue(vault.save(data))
        advanceTimeBy(minute - 1)
        assertEquals(data, vault.data())
        advanceTimeBy(1)
        runCurrent()
        assertEquals(VaultState.Locked, vault.state.value)
    }

    /** The timer may be late (phone asleep): the clock decides. */
    @Test
    fun neverGivesTheContentOnceTheTimeIsUp() = runTest {
        var now = 0L
        val vault = Vault(file, guard, backgroundScope, { now }, StandardTestDispatcher(testScheduler))
        vault.create(data, accept)
        now = 5 * minute
        assertNull(vault.data())
        assertFalse(vault.save(data))
        assertEquals(VaultState.Locked, vault.state.value)
    }

    @Test
    fun aNewDelayCountsFromTheUnlocking() = runTest {
        val vault = vault()
        vault.create(data, accept)
        advanceTimeBy(3 * minute)
        assertTrue(vault.save(data.copy(relockMinutes = 10)))
        advanceTimeBy(6 * minute)
        assertEquals(10, vault.data()?.relockMinutes)
        assertTrue(vault.save(data.copy(relockMinutes = 1)))
        runCurrent()
        assertNull(vault.data())
    }

    @Test
    fun leavingTheScreenOnlyLocksWithADelayOfZero() = runTest {
        val vault = vault()
        vault.create(data, accept)
        vault.onBackground()
        assertEquals(data, vault.data())
        vault.save(data.copy(relockMinutes = 0))
        advanceTimeBy(60 * minute)
        assertEquals(0, vault.data()?.relockMinutes)
        vault.onBackground()
        assertNull(vault.data())
    }

    @Test
    fun savesWithoutANewPromptAndNeverWithTheSameIv() = runTest {
        val vault = vault()
        vault.create(data, accept)
        val before = VaultStore(file).read()
        val changed = data.copy(instances = data.instances + instance(id = "i2", name = "Office"))
        assertTrue(vault.save(changed))
        val after = VaultStore(file).read()
        assertEquals(1, prompts)
        assertNotEquals(before.content.iv.toList(), after.content.iv.toList())

        vault.lock()
        vault.unlock(accept)
        assertEquals(changed, vault.data())
    }

    /** An old timer must not lock a session opened since. */
    @Test
    fun lockingByHandStopsTheTimer() = runTest {
        val vault = vault()
        vault.create(data, accept)
        advanceTimeBy(3 * minute)
        vault.lock()
        assertNull(vault.data())
        vault.unlock(accept)
        advanceTimeBy(4 * minute)
        runCurrent()
        assertEquals(data, vault.data())
    }

    @Test
    fun reportsALostKeyOrAnAlteredFile() = runTest {
        val vault = vault()
        vault.create(data, accept)
        vault.lock()
        val intact = file.readText()
        val key = guard.key

        guard.key = null
        assertEquals(VaultResult.Unreadable, vault.unlock(accept))
        guard.key = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
        assertEquals(VaultResult.Unreadable, vault.unlock(accept))
        guard.key = key

        val sealed = VaultStore(file).read()
        for (part in listOf(sealed.wrappedKey, sealed.content)) {
            part.data[0] = (part.data[0].toInt() xor 1).toByte()
            VaultStore(file).write(sealed)
            assertEquals(VaultResult.Unreadable, vault.unlock(accept))
            part.data[0] = (part.data[0].toInt() xor 1).toByte()
        }
        for (damaged in listOf("", "{}", "[]", intact.replace("\"version\":1", "\"version\":2"), intact.take(80))) {
            file.writeText(damaged)
            assertEquals(damaged, VaultResult.Unreadable, vault.unlock(accept))
        }

        file.writeText(intact)
        assertEquals(VaultResult.Done, vault.unlock(accept))
    }

    /** The user must not be told to erase everything for a passing failure. */
    @Test
    fun aPassingFailureIsNotReportedAsALoss() = runTest {
        val vault = vault()
        vault.create(data, accept)
        vault.lock()
        guard.broken = true
        assertTrue(vault.unlock(accept) is VaultResult.Refused)
        guard.broken = false
        assertEquals(VaultResult.Done, vault.unlock(accept))
    }

    @Test
    fun anInterruptedWriteKeepsThePreviousVersion() = runTest {
        vault().create(data, accept)
        folder.root.resolve("vault.json.tmp").writeText("{\"version\":")
        val vault = vault()
        assertEquals(VaultResult.Done, vault.unlock(accept))
        assertTrue(vault.save(data.copy(probeTimeoutMs = 1000)))
        assertEquals(1000, vault.data()?.probeTimeoutMs)
    }

    @Test
    fun erasesTheFileAndTheKey() = runTest {
        val vault = vault()
        vault.create(data, accept)
        vault.erase()
        assertEquals(VaultState.Missing, vault.state.value)
        assertNull(guard.key)
        assertEquals(0, folder.root.list()?.size)
        assertEquals(VaultResult.Done, vault.create(data, accept))
    }

    @Test
    fun updateCreatesThenUnlocksWhenNeeded() = runTest {
        val vault = vault()
        assertEquals(VaultResult.Done, vault.update(accept) { it.copy(instances = data.instances) })
        assertEquals(data.instances, vault.data()?.instances)
        assertEquals(VaultResult.Done, vault.update(accept) { it.copy(relockMinutes = 10) })
        assertEquals(1, prompts)

        vault.lock()
        assertEquals(VaultResult.Cancelled, vault.update(cancel) { it.copy(relockMinutes = 30) })
        assertEquals(VaultState.Locked, vault.state.value)
        assertEquals(VaultResult.Done, vault.update(accept) { it.copy(probeTimeoutMs = 1000) })
        assertEquals(VaultData(data.instances, 1000, 10), vault.data())
        assertEquals(2, prompts)
    }

    /** Written by a version from before the tile. */
    @Test
    fun readsAnOlderContent() {
        val old = data.encode().decodeToString()
        assertFalse(old.contains("tileInstanceId"))
        assertEquals(data, decodeVaultData(old.encodeToByteArray()))
        val chosen = data.copy(tileInstanceId = "i1")
        assertEquals(chosen, decodeVaultData(chosen.encode()))
    }
}
