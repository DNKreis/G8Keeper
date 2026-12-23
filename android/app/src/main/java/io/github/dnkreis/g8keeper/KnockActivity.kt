package io.github.dnkreis.g8keeper

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import io.github.dnkreis.g8keeper.knock.KnockUi
import io.github.dnkreis.g8keeper.knock.Phase
import io.github.dnkreis.g8keeper.transfer.DEFAULT_PROBE_TIMEOUT_MS
import io.github.dnkreis.g8keeper.ui.G8Theme
import io.github.dnkreis.g8keeper.ui.KnockContent
import io.github.dnkreis.g8keeper.vault.Authenticator
import io.github.dnkreis.g8keeper.vault.PhoneAuthenticator
import io.github.dnkreis.g8keeper.vault.VaultResult
import io.github.dnkreis.g8keeper.vault.VaultState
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
    private val model: KnockViewModel by viewModels {
        viewModelFactory { initializer { KnockViewModel(application as G8KeeperApp) } }
    }

    /** Android remembers the answer, and stops asking after two refusals. */
    private val askToNotify = registerForActivityResult(ActivityResultContracts.RequestPermission()) {}

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        window.setLayout(WindowManager.LayoutParams.MATCH_PARENT, WindowManager.LayoutParams.WRAP_CONTENT)
        if (model.request.value == null) model.request.value = KnockRequest(intent)
        val authenticator = PhoneAuthenticator(this)
        setContent {
            val request by model.request.collectAsState()
            // Runs again after a rotation: does nothing if the request was served.
            LaunchedEffect(request) { request?.let { if (!model.serve(it, authenticator)) finish() } }
            val instance by model.instance.collectAsState()
            val ui by model.ui.collectAsState()
            // Only once there is an end to be reminded of, and never over the choice of the duration.
            val finished = ui.phase is Phase.Finished
            LaunchedEffect(finished) { if (finished) askToNotifyOnce() }
            G8Theme { KnockContent(instance, ui, model.clock, model::choose, model::retry, ::finish) }
        }
    }

    private fun askToNotifyOnce() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || model.askedToNotify) return
        if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) return
        model.askedToNotify = true
        askToNotify.launch(Manifest.permission.POST_NOTIFICATIONS)
    }

    /** A shortcut or the tile was used while the window was already open. */
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        model.request.value = KnockRequest(intent)
    }

    companion object {
        internal const val EXTRA_INSTANCE_ID = "instance"

        /** `instanceId`: `null` for the instance of the tile. */
        fun intent(context: Context, instanceId: String?): Intent =
            Intent(context, KnockActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                .putExtra(EXTRA_INSTANCE_ID, instanceId)
    }
}

/** One tap on a shortcut, the tile or `Knock`. Compared by identity: two taps are two requests. */
class KnockRequest(val instanceId: String?) {
    constructor(intent: Intent) : this(intent.getStringExtra(KnockActivity.EXTRA_INSTANCE_ID))
}

/** Keeps the sequence going through a rotation; stopped when the window closes. */
class KnockViewModel(private val app: G8KeeperApp) : ViewModel() {
    private val flow = MutableStateFlow(app.newKnockFlow(DEFAULT_PROBE_TIMEOUT_MS))
    private var job: Job? = null

    /** Kept for a retry once the vault has locked itself again. */
    private var timeoutMs = DEFAULT_PROBE_TIMEOUT_MS

    /** Not again after a rotation. */
    var askedToNotify = false

    val request = MutableStateFlow<KnockRequest?>(null)
    private var served: KnockRequest? = null

    val clock: () -> Long get() = flow.value.clock
    val instance = MutableStateFlow<Instance?>(null)
    private val failure = MutableStateFlow<KnockUi?>(null)

    @OptIn(ExperimentalCoroutinesApi::class)
    val ui = failure.flatMapLatest { failed -> if (failed != null) MutableStateFlow(failed) else flow.flatMapLatest { it.state } }
        .stateIn(viewModelScope, SharingStarted.Eagerly, KnockUi())

    /** `false` if the user cancelled the unlocking: nothing to show. */
    suspend fun serve(request: KnockRequest, authenticator: Authenticator): Boolean {
        if (request === served) return true
        if (app.vault.state.value == VaultState.Missing) return fail(request, app.getString(R.string.no_instance))
        if (app.vault.data() == null) {
            when (val result = app.vault.unlock(authenticator)) {
                VaultResult.Done -> Unit
                VaultResult.Cancelled -> return false
                is VaultResult.Refused -> return fail(request, result.message)
                VaultResult.Unreadable -> return fail(request, app.getString(R.string.unreadable))
            }
        }
        val data = app.vault.data()
        val found = if (request.instanceId == null) data?.tileInstance else data?.instances?.find { it.id == request.instanceId }
        if (found == null) return fail(request, app.getString(R.string.instance_gone))
        served = request
        // Tapped twice: starting over halfway would make the server refuse the sequence.
        if (failure.value == null && found.id == instance.value?.id && flow.value.state.value.phase.isActive) return true
        failure.value = null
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

    private fun fail(request: KnockRequest, message: String): Boolean {
        served = request
        job?.cancel()
        instance.value = null
        failure.value = KnockUi(Phase.Failed(message))
        return true
    }
}
