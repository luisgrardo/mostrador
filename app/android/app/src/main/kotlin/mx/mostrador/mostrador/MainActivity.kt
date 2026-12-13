package mx.mostrador.mostrador

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.hardware.usb.UsbConstants
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbEndpoint
import android.hardware.usb.UsbInterface
import android.hardware.usb.UsbManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

/** Imprime en una térmica ESC/POS conectada por USB (OTG): busca la impresora, pide permiso y manda los bytes. */
class MainActivity : FlutterActivity() {
    private val accionPermiso = "mx.mostrador.mostrador.PERMISO_USB"
    private val principal = Handler(Looper.getMainLooper())

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "mx.mostrador/impresora").setMethodCallHandler { llamada, resultado ->
            if (llamada.method != "imprimir") return@setMethodCallHandler resultado.notImplemented()
            val bytes = llamada.argument<ByteArray>("bytes") ?: return@setMethodCallHandler resultado.error("SIN_DATOS", "Sin datos", null)
            imprimir(bytes, resultado)
        }
    }

    private fun imprimir(bytes: ByteArray, resultado: MethodChannel.Result) {
        val usb = getSystemService(Context.USB_SERVICE) as UsbManager
        val (dispositivo, interfaz, salida) = buscarImpresora(usb) ?: return resultado.error("SIN_IMPRESORA", "No hay impresora USB", null)
        if (usb.hasPermission(dispositivo)) return enviar(usb, dispositivo, interfaz, salida, bytes, resultado)

        val receptor = object : BroadcastReceiver() {
            override fun onReceive(c: Context, i: Intent) {
                if (i.action != accionPermiso) return
                unregisterReceiver(this)
                if (i.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false)) {
                    enviar(usb, dispositivo, interfaz, salida, bytes, resultado)
                } else {
                    resultado.error("SIN_PERMISO", "Permiso USB negado", null)
                }
            }
        }
        val filtro = IntentFilter(accionPermiso)
        if (Build.VERSION.SDK_INT >= 33) registerReceiver(receptor, filtro, Context.RECEIVER_NOT_EXPORTED) else registerReceiver(receptor, filtro)
        val banderas = if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0
        val pendiente = PendingIntent.getBroadcast(this, 0, Intent(accionPermiso).setPackage(packageName), banderas)
        usb.requestPermission(dispositivo, pendiente)
    }

    /** Prefiere una interfaz de clase impresora; si no hay, cualquiera con salida bulk. */
    private fun buscarImpresora(usb: UsbManager): Triple<UsbDevice, UsbInterface, UsbEndpoint>? {
        var respaldo: Triple<UsbDevice, UsbInterface, UsbEndpoint>? = null
        for (d in usb.deviceList.values) {
            for (i in 0 until d.interfaceCount) {
                val inter = d.getInterface(i)
                val salida = (0 until inter.endpointCount).map { inter.getEndpoint(it) }
                    .firstOrNull { it.type == UsbConstants.USB_ENDPOINT_XFER_BULK && it.direction == UsbConstants.USB_DIR_OUT } ?: continue
                if (inter.interfaceClass == UsbConstants.USB_CLASS_PRINTER) return Triple(d, inter, salida)
                if (respaldo == null) respaldo = Triple(d, inter, salida)
            }
        }
        return respaldo
    }

    private fun enviar(usb: UsbManager, d: UsbDevice, inter: UsbInterface, salida: UsbEndpoint, bytes: ByteArray, resultado: MethodChannel.Result) {
        Thread {
            val conexion = usb.openDevice(d)
            if (conexion == null) {
                principal.post { resultado.error("SIN_CONEXION", "No se pudo abrir la impresora", null) }
                return@Thread
            }
            try {
                conexion.claimInterface(inter, true)
                var i = 0
                while (i < bytes.size) {
                    val n = minOf(4096, bytes.size - i)
                    val enviados = conexion.bulkTransfer(salida, bytes, i, n, 5000)
                    if (enviados <= 0) throw IllegalStateException("La impresora no recibió los datos")
                    i += enviados
                }
                principal.post { resultado.success(null) }
            } catch (e: Exception) {
                principal.post { resultado.error("ERROR_USB", e.message, null) }
            } finally {
                conexion.releaseInterface(inter)
                conexion.close()
            }
        }.start()
    }
}
