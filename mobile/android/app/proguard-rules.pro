# The JavaScript bridge is called by name from the web app.
-keepclassmembers class app.everyonehome.Bridge {
    @android.webkit.JavascriptInterface <methods>;
}
