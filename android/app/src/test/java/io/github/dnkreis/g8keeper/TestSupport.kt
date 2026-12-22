package io.github.dnkreis.g8keeper

import java.io.File

/** Gradle runs the unit tests from `android/app`. */
val repositoryRoot: File = File("../..").canonicalFile

fun contractFile(name: String): String = repositoryRoot.resolve("contract/$name").readText()

fun instance(
    id: String = "i1",
    name: String = "Home",
    baseUrl: String = "https://gate.example.com",
    paths: List<String> = listOf("/aaa11111", "/bbb22222", "/ccc33333"),
    delayMs: Int = 0,
    probeUrl: String = "",
) = Instance(id, name, "#2563eb", baseUrl, paths, delayMs, probeUrl)
