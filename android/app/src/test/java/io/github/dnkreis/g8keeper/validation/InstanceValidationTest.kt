package io.github.dnkreis.g8keeper.validation

import io.github.dnkreis.g8keeper.Instance
import io.github.dnkreis.g8keeper.contractFile
import io.github.dnkreis.g8keeper.instance
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.double
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class InstanceValidationTest {
    private val fields = mapOf(
        "name" to InstanceField.NAME,
        "color" to InstanceField.COLOR,
        "baseUrl" to InstanceField.BASE_URL,
        "paths" to InstanceField.PATHS,
        "delayMs" to InstanceField.DELAY_MS,
        "probeUrl" to InstanceField.PROBE_URL,
    )

    @Test
    fun sameRulesAsTheExtension() {
        val cases = Json.parseToJsonElement(contractFile("instances.json")).jsonArray.map { it.jsonObject }
        assertTrue(cases.size > 40)
        for (case in cases) {
            val label = case.getValue("case").jsonPrimitive.content
            val others = case.getValue("others").jsonArray.map { read(it.jsonObject) }
            val result = validateInstance(read(case.getValue("instance").jsonObject), others, allowHttp = true)
            val expected = case.getValue("errors").jsonArray.map { fields.getValue(it.jsonPrimitive.content) }.toSet()
            assertEquals(label, expected, result.errors.keys)
            assertEquals(label, case.getValue("warnings").jsonPrimitive.int, result.warnings.size)
        }
    }

    /** A fractional delay cannot exist here: like the import, it is read as invalid. */
    private fun read(json: JsonObject): Instance {
        fun text(key: String) = json.getValue(key).jsonPrimitive.content
        val delay = json.getValue("delayMs").jsonPrimitive.double
        return Instance(
            text("id"), text("name"), text("color"), text("baseUrl"),
            json.getValue("paths").jsonArray.map { it.jsonPrimitive.content },
            if (delay % 1 == 0.0) delay.toInt() else -1,
            text("probeUrl"),
        )
    }

    @Test
    fun httpsIsRequiredByDefault() {
        for (url in listOf("http://gate.example.com", "http://localhost:3000")) {
            assertEquals(setOf(InstanceField.BASE_URL), validateInstance(instance(baseUrl = url)).errors.keys)
        }
    }

    @Test
    fun normalizesTheOrigin() {
        assertEquals("https://gate.example.com", normalizeBaseUrl(" https://Gate.example.com:443/ "))
        assertEquals("https://gate.example.com:8443", normalizeBaseUrl("https://gate.example.com:8443"))
        assertEquals("https://[2001:db8::1]:8443", normalizeBaseUrl("https://[2001:db8::1]:8443"))
        assertEquals("https://gate.example.com", normalizeBaseUrl("https://gate.example.com/?"))
        assertNull(normalizeBaseUrl("https://gate.example.com/x"))
    }

    @Test
    fun messagesNeverQuoteASegment() {
        for (path in listOf("secret.one", "/secret.one", "/secret", "//secret-one")) {
            val message = validatePaths(listOf("/aaa11111", path, "/ccc33333")).orEmpty()
            assertTrue(message, message.startsWith("Segment 2"))
            assertFalse(message, message.contains("secret"))
        }
        assertFalse(instance().toString().contains("aaa11111"))
    }

    @Test
    fun splitsSegments() {
        assertEquals(listOf("/a", "/b", "/c"), parsePaths("/a\r\n /b ,\n\n/c"))
    }
}
