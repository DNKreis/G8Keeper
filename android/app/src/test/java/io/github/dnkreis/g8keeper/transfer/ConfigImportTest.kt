package io.github.dnkreis.g8keeper.transfer

import io.github.dnkreis.g8keeper.contractFile
import io.github.dnkreis.g8keeper.instance
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.PBEKeySpec
import javax.crypto.spec.SecretKeySpec

class ConfigImportTest {
    private val export = contractFile("export.json")
    private val expected = Json.parseToJsonElement(contractFile("export-expected.json")).jsonObject
    private val password = expected.getValue("password").jsonPrimitive.content

    private fun import(text: String, password: String) = runBlocking { importConfig(text, password) }

    private fun failure(text: String, password: String): String =
        assertThrows(ImportException::class.java) { import(text, password) }.message.orEmpty()

    @Test
    fun readsAnExportWrittenByTheExtension() {
        val result = import(export, password)
        val instances = expected.getValue("instances").jsonArray.map { it.jsonObject }
        assertEquals(2, result.instances.size)
        result.instances.zip(instances).forEach { (actual, json) ->
            fun text(key: String) = json.getValue(key).jsonPrimitive.content
            assertEquals(text("id"), actual.id)
            assertEquals(text("name"), actual.name)
            assertEquals(text("color"), actual.color)
            assertEquals(text("baseUrl"), actual.baseUrl)
            assertEquals(json.getValue("paths").jsonArray.map { it.jsonPrimitive.content }, actual.paths)
            assertEquals(text("delayMs"), actual.delayMs.toString())
            assertEquals(text("probeUrl"), actual.probeUrl)
        }
        assertEquals(4500, result.probeTimeoutMs)
        assertEquals(emptyList<RejectedInstance>(), result.rejected)
    }

    @Test
    fun reportsAWrongPasswordAndATamperedFile() {
        assertTrue(failure(export, "other password").startsWith("Wrong password"))
        assertTrue(failure(export, "").startsWith("Wrong password"))
        val data = Json.parseToJsonElement(export).jsonObject.getValue("data").jsonPrimitive.content
        val altered = (if (data[0] == 'A') "B" else "A") + data.drop(1)
        assertTrue(failure(export.replace(data, altered), password).contains("tampered"))
    }

    @Test
    fun refusesAForeignOrDamagedFile() {
        for (text in listOf("", "not json", "[]", "{}", """{"format":"other"}""")) {
            assertEquals("This file is not a G8Keeper export.", failure(text, "x"))
        }
        for ((from, to) in listOf(
            "\"version\": 1" to "\"version\": 2",
            "\"iterations\": 1000" to "\"iterations\": 0",
            "\"iterations\": 1000" to "\"iterations\": 2000000000",
            "\"SHA-256\"" to "\"SHA-1\"",
            "\"iv\"" to "\"other\"",
            "\"data\": \"" to "\"data\": \"***",
        )) {
            assertTrue(from, export.contains(from))
            assertTrue(from, failure(export.replace(from, to), password).contains("damaged"))
        }
    }

    @Test
    fun leavesInvalidInstancesOutAndSaysWhy() {
        val valid = """"color":"#2563eb","paths":["/secret-1a","/secret-2b","/secret-3c"],"delayMs":0,"probeUrl":"""""
        val result = import(
            encrypted(
                """{"instances":[
                    {"id":"a","name":"Good","baseUrl":"https://gate.example.com/",$valid},
                    {"id":"b","name":"Clear","baseUrl":"http://gate.example.com",$valid},
                    {"id":"c","name":"Short","baseUrl":"https://gate.example.com","color":"#2563eb","paths":["/one"],"delayMs":0},
                    {"name":"No id","baseUrl":"https://gate.example.com",$valid},
                    12
                ],"settings":{"probeTimeoutMs":-5}}""",
            ),
            "secret password",
        )
        assertEquals(listOf("Good", "No id"), result.instances.map { it.name })
        assertEquals("https://gate.example.com", result.instances[0].baseUrl)
        assertTrue(result.instances[1].id.isNotEmpty())
        assertEquals(listOf("Clear", "Short", ""), result.rejected.map { it.name })
        assertTrue(result.rejected[0].reason.startsWith("HTTPS required"))
        assertFalse(result.rejected.any { it.reason.contains("secret") })
        assertEquals(DEFAULT_PROBE_TIMEOUT_MS, result.probeTimeoutMs)
    }

    @Test
    fun mergesLikeTheExtension() {
        val a = instance(id = "a", name = "Home")
        val b = instance(id = "b", name = "Office")
        assertEquals(listOf(b), mergeInstances(listOf(a), listOf(b), replace = true))
        val imported = listOf(a.copy(delayMs = 900), b, instance(id = "c", name = "home"), instance(id = "d", name = "Home"))
        assertEquals(
            listOf("a Home 900", "b Office 0", "c home (imported) 0", "d Home (imported 2) 0"),
            mergeInstances(listOf(a), imported, replace = false).map { "${it.id} ${it.name} ${it.delayMs}" },
        )
    }

    private fun encrypted(payload: String): String {
        val salt = ByteArray(16) { 1 }
        val iv = ByteArray(12) { 2 }
        val spec = PBEKeySpec("secret password".toCharArray(), salt, 1000, 256)
        val key = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).encoded
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, iv))
        fun base64(bytes: ByteArray) = Base64.getEncoder().encodeToString(bytes)
        return """{"format":"g8keeper-export","version":1,"kdf":{"name":"PBKDF2","hash":"SHA-256","iterations":1000,
            "salt":"${base64(salt)}"},"iv":"${base64(iv)}","data":"${base64(cipher.doFinal(payload.encodeToByteArray()))}"}"""
    }
}
