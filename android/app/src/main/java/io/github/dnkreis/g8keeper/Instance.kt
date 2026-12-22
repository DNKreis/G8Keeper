package io.github.dnkreis.g8keeper

/** A G8Keeper instance: where to knock, in which order, and what to probe afterwards. */
data class Instance(
    val id: String,
    val name: String,
    /** Marker colour (`#rrggbb`). */
    val color: String,
    /** G8Keeper origin, e.g. `https://gate.example.com` (no path). */
    val baseUrl: String,
    /** Sequence segments, in order (3 to 5, each starts with `/`). */
    val paths: List<String>,
    /** Wait between two knocks, in milliseconds. */
    val delayMs: Int,
    /** Protected resource to probe; empty = no probe. */
    val probeUrl: String,
) {
    /** The segments are secret: they must not reach a log through a stray `toString()`. */
    override fun toString(): String = "Instance(id=$id, name=$name, ${paths.size} segments)"
}
