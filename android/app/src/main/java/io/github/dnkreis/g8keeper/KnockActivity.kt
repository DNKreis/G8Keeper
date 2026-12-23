package io.github.dnkreis.g8keeper

import android.app.Application
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.viewModels
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import io.github.dnkreis.g8keeper.knock.KnockUi
import io.github.dnkreis.g8keeper.knock.Phase
import io.github.dnkreis.g8keeper.transfer.DEFAULT_PROBE_TIMEOUT_MS
import io.github.dnkreis.g8keeper.ui.G8Theme
import io.github.dnkreis.g8keeper.ui.KnockContent
import io.github.dnkreis.g8keeper.vault.Authenticator
import io.github.dnkreis.g8keeper.vault.PhoneAuthenticator
import io.github.dnkreis.g8keeper.vault.VaultResult
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch

/**
 * The sequence window: unlocks if needed, knocks, offers the duration.
 * Closing it stops a sequence in progress.
 */
class KnockActivity : ComponentActivity() {
    private val model: KnockViewModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        window.setLayout(WindowManager.LayoutParams.MATCH_PARENT, WindowManager.LayoutParams.WRAP_CONTENT)
        val id = intent.getStringExtra(EXTRA_INSTANCE_ID)
        val authenticator = PhoneAuthenticator(this)
        setContent {
            // Runs again after a rotation: does nothing if the sequence has started.
            LaunchedEffect(Unit) { if (!model.start(id, authenticator)) finish() }
            val instance by model.instance.collectAsState()
            val ui by model.ui.collectAsState()
            G8Theme { KnockContent(instance, ui, model.clock, model::choose, model::retry, ::finish) }
        }
    }

    companion object {
        private const val EXTRA_INSTANCE_ID = "instance"

        fun intent(context: Context, instanceId: String): Intent =
            Intent(context, KnockActivity::class.java).putExtra(EXTRA_INSTANCE_ID, instanceId)
    }
}

/** Keeps the sequence going through a rotation; stopped when the window closes. */
class KnockViewModel(application: Application) : AndroidViewModel(application) {
    private val app = application as G8KeeperApp
    private val flow = MutableStateFlow(app.newKnockFlow(DEFAULT_PROBE_TIMEOUT_MS))
    private var job: Job? = null

    /** Kept for a retry once the vault has locked itself again. */
    private var timeoutMs = DEFAULT_PROBE_TIMEOUT_MS

    val clock: () -> Long get() = flow.value.clock
    val instance = MutableStateFlow<Instance?>(null)
    private val failure = MutableStateFlow<KnockUi?>(null)

    @OptIn(ExperimentalCoroutinesApi::class)
    val ui = failure.flatMapLatest { failed -> if (failed != null) MutableStateFlow(failed) else flow.flatMapLatest { it.state } }
        .stateIn(viewModelScope, SharingStarted.Eagerly, KnockUi())

    /** `false` if the user cancelled the unlocking: nothing to show. */
    suspend fun start(id: String?, authenticator: Authenticator): Boolean {
        if (instance.value != null || failure.value != null) return true
        if (app.vault.data() == null) {
            when (val result = app.vault.unlock(authenticator)) {
                VaultResult.Done -> Unit
                VaultResult.Cancelled -> return false
                is VaultResult.Refused -> return fail(result.message)
                VaultResult.Unreadable -> return fail(app.getString(R.string.unreadable))
            }
        }
        val found = app.vault.data()?.instances?.find { it.id == id } ?: return fail(app.getString(R.string.instance_gone))
        instance.value = found
        knock(found)
        return true
    }

    fun retry() {
        instance.value?.let(::knock)
    }

    fun choose(duration: String) {
        val current = instance.value ?: return
        viewModelScope.launch { flow.value.choose(current, duration) }
    }

    private fun knock(instance: Instance) {
        job?.cancel()
        app.vault.data()?.let { timeoutMs = it.probeTimeoutMs }
        val next = app.newKnockFlow(timeoutMs)
        flow.value = next
        job = viewModelScope.launch { next.run(instance) }
    }

    private fun fail(message: String): Boolean {
        failure.value = KnockUi(Phase.Failed(message))
        return true
    }
}
