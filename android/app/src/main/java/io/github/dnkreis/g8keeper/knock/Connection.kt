package io.github.dnkreis.g8keeper.knock

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import kotlinx.coroutines.suspendCancellableCoroutine
import okhttp3.Dns
import java.net.InetAddress
import javax.net.SocketFactory
import kotlin.coroutines.resume

/** The network a whole sequence goes through. */
interface Connection {
    val dns: Dns
    val socketFactory: SocketFactory

    /** The server then sees, and allows, the VPN's exit address. */
    val isVpn: Boolean

    /** Returns once the phone has moved to another network, or lost this one. */
    suspend fun awaitChange()
}

fun interface Connector {
    /** The current network, or `null` if there is none. */
    fun open(): Connection?
}

class PhoneConnector(context: Context) : Connector {
    private val manager = context.getSystemService(ConnectivityManager::class.java)

    override fun open(): Connection? {
        val network = manager.activeNetwork ?: return null
        val vpn = manager.getNetworkCapabilities(network)?.hasTransport(NetworkCapabilities.TRANSPORT_VPN) == true
        return PhoneConnection(manager, network, vpn)
    }
}

private class PhoneConnection(
    private val manager: ConnectivityManager,
    private val network: Network,
    override val isVpn: Boolean,
) : Connection {
    override val dns = object : Dns {
        override fun lookup(hostname: String): List<InetAddress> = network.getAllByName(hostname).toList()
    }

    override val socketFactory: SocketFactory = network.socketFactory

    override suspend fun awaitChange() {
        var callback: ConnectivityManager.NetworkCallback? = null
        try {
            suspendCancellableCoroutine { continuation ->
                fun changed() {
                    if (continuation.isActive) continuation.resume(Unit)
                }
                // Called right away with the current network, then on each change, always on the main thread.
                val registered = object : ConnectivityManager.NetworkCallback() {
                    override fun onAvailable(network: Network) {
                        if (network != this@PhoneConnection.network) changed()
                    }

                    override fun onLost(network: Network) = changed()
                }
                callback = registered
                manager.registerDefaultNetworkCallback(registered, android.os.Handler(android.os.Looper.getMainLooper()))
            }
        } finally {
            callback?.let(manager::unregisterNetworkCallback)
        }
    }
}
