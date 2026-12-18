package app.everyonehome

import android.Manifest
import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.VibrationEffect
import android.os.Vibrator
import android.text.InputType
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.webkit.PermissionRequest
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import app.everyonehome.crypto.EhCrypto
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import kotlin.concurrent.thread

/**
 * Hosts the web app served by the circle's own server. The web app holds the
 * keys and draws every screen; this shell adds what only an app can do:
 * sharing in the background, places on the phone, notifications, SOS haptics.
 */
class MainActivity : AppCompatActivity() {
    private lateinit var store: SessionStore
    private var web: WebView? = null
    private var pendingCamera: PermissionRequest? = null
    private var origin: String? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        store = SessionStore(this)
        LocationService.createChannels(this, store.lang)
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                val w = web
                if (w != null && w.canGoBack()) w.goBack() else finish()
            }
        })
        val link = inviteFrom(intent)
        val server = store.serverUrl
        when {
            link != null -> openServer(EhCrypto.parseInvite(link)!!.server, link)
            server != null -> openServer(server, server + "/")
            else -> showStart(null)
        }
        if (store.session != null) LocationService.start(this)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        val link = inviteFrom(intent) ?: return
        openServer(EhCrypto.parseInvite(link)!!.server, link)
    }

    /** An invite link from "Open in the app" on a join page (the full link,
     * key included, comes as the "invite" extra, since the intent's own
     * address has no fragment) or from a plain link. It must point at the
     * same server as the address that opened us. */
    private fun inviteFrom(i: Intent?): String? {
        val data = i?.data ?: return null
        val link = i.getStringExtra("invite") ?: data.toString()
        val inv = EhCrypto.parseInvite(link) ?: return null
        val s = Uri.parse(inv.server)
        return if (s.scheme == data.scheme && s.host == data.host && s.port == data.port) link else null
    }

    override fun onResume() {
        super.onResume()
        visible = true
        send(JSONObject().put("type", "resume"))
        // Back from the system settings: the web app shows what is allowed now.
        sendPermissions()
    }

    override fun onPause() {
        visible = false
        super.onPause()
    }

    // ---- start screen: where is your circle's server? ----

    private fun dp(v: Int) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), resources.displayMetrics).toInt()

    private fun showStart(error: String?) {
        web?.destroy()
        web = null
        WebBridgeEvents.sink = null
        val col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(28), dp(56), dp(28), dp(28))
            gravity = Gravity.CENTER_HORIZONTAL
        }
        col.addView(ImageView(this).apply {
            setImageResource(R.drawable.ic_logo)
            contentDescription = getString(R.string.app_name)
        }, LinearLayout.LayoutParams(dp(88), dp(88)))
        col.addView(TextView(this).apply {
            text = getString(R.string.start_title)
            textSize = 28f
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(ContextCompat.getColor(context, R.color.ink))
            gravity = Gravity.CENTER
            setPadding(0, dp(20), 0, dp(8))
        })
        col.addView(TextView(this).apply {
            text = getString(R.string.start_body)
            textSize = 16f
            setTextColor(ContextCompat.getColor(context, R.color.ink2))
            gravity = Gravity.CENTER
            setPadding(0, 0, 0, dp(24))
        })
        val label = TextView(this).apply {
            text = getString(R.string.start_label)
            textSize = 15f
            setTextColor(ContextCompat.getColor(context, R.color.ink))
        }
        col.addView(label, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        val input = EditText(this).apply {
            id = View.generateViewId()
            hint = "https://home.example.org"
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            isSingleLine = true
            background = rounded(R.color.paper, R.color.line)
            setPadding(dp(14), dp(12), dp(14), dp(12))
        }
        label.labelFor = input.id
        col.addView(input, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(8) })
        val err = TextView(this).apply {
            text = error ?: ""
            setTextColor(ContextCompat.getColor(context, R.color.sos))
            visibility = if (error == null) View.GONE else View.VISIBLE
            setPadding(0, dp(8), 0, 0)
        }
        col.addView(err)
        val go = Button(this).apply {
            text = getString(R.string.start_continue)
            isAllCaps = false
            textSize = 17f
            setTextColor(Color.WHITE)
            background = rounded(R.color.teal, R.color.teal)
            minHeight = dp(52)
        }
        col.addView(go, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(20) })
        val scan = Button(this).apply {
            text = getString(R.string.start_scan)
            isAllCaps = false
            textSize = 16f
            setTextColor(ContextCompat.getColor(context, R.color.ink))
            background = rounded(R.color.paper, R.color.line)
            minHeight = dp(52)
            visibility = if (scanIntent().resolveActivity(packageManager) != null) View.VISIBLE else View.GONE
        }
        col.addView(scan, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(12) })
        col.addView(TextView(this).apply {
            text = getString(R.string.start_privacy)
            textSize = 13f
            setTextColor(ContextCompat.getColor(context, R.color.ink3))
            gravity = Gravity.CENTER
            setPadding(0, dp(28), 0, 0)
        })
        go.setOnClickListener { connect(input.text.toString(), err, go) }
        scan.setOnClickListener { startScan(forStart = true) }
        setContentView(ScrollView(this).apply {
            setBackgroundColor(ContextCompat.getColor(context, R.color.cream))
            addView(col)
        })
    }

    private fun rounded(fill: Int, stroke: Int) = GradientDrawable().apply {
        cornerRadius = dp(14).toFloat()
        setColor(ContextCompat.getColor(this@MainActivity, fill))
        setStroke(dp(1), ContextCompat.getColor(this@MainActivity, stroke))
    }

    private fun connect(text: String, err: TextView, go: Button) {
        val raw = text.trim()
        EhCrypto.parseInvite(raw)?.let {
            openServer(it.server, raw)
            return
        }
        val base = Util.normalizeServer(raw)
        if (base == null) {
            err.text = getString(R.string.start_bad_address)
            err.visibility = View.VISIBLE
            return
        }
        go.isEnabled = false
        thread {
            val ok = runCatching {
                val c = URL("$base/api/v1/info").openConnection() as HttpURLConnection
                c.connectTimeout = 10000
                c.readTimeout = 10000
                try {
                    c.responseCode == 200 && JSONObject(c.inputStream.bufferedReader().readText()).optString("name") == "EveryoneHome"
                } finally {
                    c.disconnect()
                }
            }.getOrDefault(false)
            runOnUiThread {
                go.isEnabled = true
                if (ok) openServer(base, "$base/") else {
                    err.text = getString(R.string.start_unreachable)
                    err.visibility = View.VISIBLE
                }
            }
        }
    }

    // ---- the web app ----

    @SuppressLint("SetJavaScriptEnabled")
    private fun openServer(server: String, url: String) {
        val base = server.trimEnd('/')
        store.serverUrl = base
        val u = Uri.parse(base)
        origin = u.scheme + "://" + u.host + (if (u.port > 0) ":" + u.port else "")
        val w = web ?: WebView(this).also { web = it }
        w.setBackgroundColor(ContextCompat.getColor(this, R.color.cream))
        w.settings.javaScriptEnabled = true
        w.settings.domStorageEnabled = true
        w.settings.mediaPlaybackRequiresUserGesture = true
        w.settings.allowFileAccess = false
        w.settings.allowContentAccess = false
        w.settings.setGeolocationEnabled(false) // location comes from the native side
        w.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val target = request.url
                val o = target.scheme + "://" + target.host + (if (target.port > 0) ":" + target.port else "")
                if (o == origin) return false
                openExternal(target.toString())
                return true
            }

            override fun onPageFinished(view: WebView, url: String?) {
                send(JSONObject().put("type", "platform").put("platform", "android").put("version", BuildConfig.VERSION_NAME))
                sendPermissions()
            }
        }
        w.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(request: PermissionRequest) {
                // Only the camera, only for our server, for scanning invite codes.
                val o = request.origin.scheme + "://" + request.origin.host + (if (request.origin.port > 0) ":" + request.origin.port else "")
                if (o != origin || request.resources.toList() != listOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE)) {
                    request.deny()
                    return
                }
                if (ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                    request.grant(request.resources)
                } else {
                    pendingCamera = request
                    ActivityCompat.requestPermissions(this@MainActivity, arrayOf(Manifest.permission.CAMERA), REQ_CAMERA)
                }
            }
        }
        val bridge = Bridge(this)
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(w, "EHAndroid", setOf(origin!!)) { _, message, _, _, _ ->
                message.data?.let { bridge.handle(it) }
            }
        } else {
            w.addJavascriptInterface(bridge, "EHAndroid")
        }
        WebBridgeEvents.sink = { m -> runOnUiThread { send(m) } }
        setContentView(w)
        w.loadUrl(url)
    }

    fun send(m: JSONObject) {
        web?.evaluateJavascript("window.__ehNative && window.__ehNative.receive(" + JSONObject.quote(m.toString()) + ")", null)
    }

    fun signedOut() {
        LocationService.stop(this)
        store.clear()
        showStart(null)
    }

    fun openExternal(url: String) {
        val u = Uri.parse(url)
        if (u.scheme !in setOf("https", "http", "geo", "tel")) return
        try {
            startActivity(Intent(Intent.ACTION_VIEW, u))
        } catch (_: ActivityNotFoundException) {
        }
    }

    fun haptic(long: Boolean) {
        val v = ContextCompat.getSystemService(this, Vibrator::class.java) ?: return
        if (Build.VERSION.SDK_INT >= 26) {
            v.vibrate(if (long) VibrationEffect.createWaveform(longArrayOf(0, 120, 80, 120, 80, 300), -1) else VibrationEffect.createOneShot(30, VibrationEffect.DEFAULT_AMPLITUDE))
        }
    }

    // ---- QR scanning: an installed scanner app, else the web app's camera ----

    private var scanForStart = false

    private fun scanIntent() = Intent("com.google.zxing.client.android.SCAN").putExtra("SCAN_MODE", "QR_CODE_MODE")

    fun startScan(forStart: Boolean = false) {
        scanForStart = forStart
        try {
            @Suppress("DEPRECATION")
            startActivityForResult(scanIntent(), REQ_SCAN)
        } catch (_: ActivityNotFoundException) {
            send(JSONObject().put("type", "scanResult").put("text", JSONObject.NULL))
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        @Suppress("DEPRECATION")
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != REQ_SCAN) return
        val text = if (resultCode == RESULT_OK) data?.getStringExtra("SCAN_RESULT") else null
        if (scanForStart) {
            val inv = text?.let { EhCrypto.parseInvite(it) }
            if (inv != null) openServer(inv.server, text) else if (text != null) showStart(getString(R.string.start_bad_address))
        } else {
            send(JSONObject().put("type", "scanResult").put("text", text ?: JSONObject.NULL))
        }
    }

    // ---- permissions: asked one at a time, each with a reason in the web app ----

    fun requestLocation() {
        val fine = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
        val coarse = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
        when {
            !fine && !coarse -> ActivityCompat.requestPermissions(this, arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION), REQ_LOCATION)
            Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED ->
                ActivityCompat.requestPermissions(this, arrayOf(Manifest.permission.POST_NOTIFICATIONS), REQ_NOTIFICATIONS)
            Build.VERSION.SDK_INT >= 29 && ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_BACKGROUND_LOCATION) != PackageManager.PERMISSION_GRANTED ->
                // Android shows "Allow all the time" in Settings; the web app explained why first.
                ActivityCompat.requestPermissions(this, arrayOf(Manifest.permission.ACCESS_BACKGROUND_LOCATION), REQ_BACKGROUND)
            else -> {
                sendPermissions()
                LocationService.start(this)
            }
        }
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        val granted = grantResults.isNotEmpty() && grantResults.all { it == PackageManager.PERMISSION_GRANTED }
        when (requestCode) {
            REQ_CAMERA -> {
                pendingCamera?.let { if (granted) it.grant(it.resources) else it.deny() }
                pendingCamera = null
            }
            REQ_LOCATION -> if (granted) requestLocation() else sendPermissions()
            REQ_NOTIFICATIONS -> requestLocation()
            REQ_BACKGROUND -> {
                sendPermissions()
                if (store.session != null) LocationService.start(this)
            }
        }
    }

    fun sendPermissions() {
        val fine = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
            ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
        val always = fine && (Build.VERSION.SDK_INT < 29 || ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_BACKGROUND_LOCATION) == PackageManager.PERMISSION_GRANTED)
        val notif = Build.VERSION.SDK_INT < 33 || ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
        send(
            JSONObject().put("type", "permission")
                .put("location", if (always) "always" else if (fine) "foreground" else "denied")
                .put("notifications", notif)
                .put("battery", if (batteryUnrestricted()) "ok" else "limited"),
        )
    }

    private fun batteryUnrestricted(): Boolean {
        val pm = getSystemService(POWER_SERVICE) as android.os.PowerManager
        return pm.isIgnoringBatteryOptimizations(packageName)
    }

    /** Opens the system list where the person can let EveryoneHome run freely. No special permission needed. */
    fun openBatterySettings() {
        val list = Intent(android.provider.Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)
        val details = Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null))
        runCatching { startActivity(list) }.onFailure { runCatching { startActivity(details) } }
    }

    companion object {
        @Volatile var visible = false
        private const val REQ_CAMERA = 1
        private const val REQ_LOCATION = 2
        private const val REQ_BACKGROUND = 3
        private const val REQ_NOTIFICATIONS = 4
        private const val REQ_SCAN = 5
    }
}
