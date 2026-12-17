import java.util.Properties
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.application")
}

val appVersion: String = (System.getenv("EH_VERSION") ?: "0.1.0-dev").removePrefix("v")
val versionParts = Regex("""^(\d+)\.(\d+)\.(\d+)""").find(appVersion)?.destructured?.toList()?.map { it.toInt() } ?: listOf(0, 1, 0)

// Release signing only when CI provides a keystore (secrets); never committed.
val keystoreProps = Properties().apply {
    val f = rootProject.file("keystore.properties")
    if (f.exists()) f.inputStream().use { load(it) }
}

android {
    namespace = "app.everyonehome"
    compileSdk = 36
    buildToolsVersion = "36.0.0"

    defaultConfig {
        applicationId = "app.everyonehome"
        minSdk = 26
        targetSdk = 36
        versionCode = (versionParts[0] * 10000 + versionParts[1] * 100 + versionParts[2]).coerceAtLeast(1)
        versionName = appVersion
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    // The same crypto code the JVM tests check against spec/vectors.json.
    sourceSets.getByName("main").kotlin.directories.add("../../../crypto/kotlin/src/main/kotlin")

    signingConfigs {
        if (keystoreProps.getProperty("storeFile") != null) {
            create("release") {
                storeFile = rootProject.file(keystoreProps.getProperty("storeFile"))
                storePassword = keystoreProps.getProperty("storePassword")
                keyAlias = keystoreProps.getProperty("keyAlias")
                keyPassword = keystoreProps.getProperty("keyPassword")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfigs.findByName("release")?.let { signingConfig = it }
            vcsInfo.include = false
        }
        debug {
            applicationIdSuffix = ".debug"
            versionNameSuffix = "-debug"
        }
    }

    buildFeatures { buildConfig = true }

    dependenciesInfo {
        includeInApk = false
        includeInBundle = false
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    lint {
        warningsAsErrors = false
        abortOnError = true
        disable += setOf("GradleDependency", "OldTargetApi")
        error += setOf("ContentDescription", "LabelFor")
    }
    testOptions { unitTests.isReturnDefaultValues = true }
}

kotlin { compilerOptions { jvmTarget.set(JvmTarget.JVM_17) } }

dependencies {
    // AndroidX only: no Google Play Services, no trackers, no third-party SDK.
    implementation("androidx.appcompat:appcompat:1.8.0")
    implementation("androidx.webkit:webkit:1.18.0")
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20260814")
}

/** Fails when the runtime classpath holds an artifact that is not AndroidX or Kotlin. */
tasks.register("checkDependencies") {
    group = "verification"
    description = "Fails on a runtime dependency that is not AndroidX (no third-party SDK)."
    doLast {
        val allowed = listOf("androidx.", "org.jetbrains.kotlin", "org.jetbrains.kotlinx", "org.jetbrains:annotations", "com.google.guava:listenablefuture", "org.jspecify")
        val bad = configurations.getByName("releaseRuntimeClasspath").resolvedConfiguration.resolvedArtifacts
            .map { "${it.moduleVersion.id.group}:${it.moduleVersion.id.name}" }
            .filter { coord -> allowed.none { coord.startsWith(it) } }
            .distinct()
        if (bad.isNotEmpty()) throw GradleException("Only AndroidX may ship in the app: $bad")
    }
}

/** Every language has every key of the default strings.xml. */
tasks.register("checkTranslations") {
    group = "verification"
    doLast {
        val res = file("src/main/res")
        val keys = { f: File -> Regex("""<string name="([^"]+)"""").findAll(f.readText()).map { it.groupValues[1] }.toSet() }
        val base = keys(File(res, "values/strings.xml")) - "app_name"
        val problems = listOf("it", "de").flatMap { lang ->
            val f = File(res, "values-$lang/strings.xml")
            if (!f.exists()) listOf("$lang: missing file") else (base - keys(f)).map { "$lang: missing $it" }
        }
        if (problems.isNotEmpty()) throw GradleException("Translations incomplete: $problems")
    }
}
