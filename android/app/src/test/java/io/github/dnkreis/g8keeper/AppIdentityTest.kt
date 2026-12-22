package io.github.dnkreis.g8keeper

import org.junit.Assert.assertEquals
import org.junit.Test

class AppIdentityTest {
    /** Changing the id would install a second app instead of updating the first. */
    @Test
    fun applicationIdNeverChanges() {
        assertEquals("io.github.dnkreis.g8keeper", BuildConfig.APPLICATION_ID)
    }
}
