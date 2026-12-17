plugins {
    id("com.android.application") version "9.5.3" apply false
    // Not applied: AGP 9 builds Kotlin itself. Declared only to pin the Kotlin version.
    id("org.jetbrains.kotlin.android") version "2.5.0" apply false
}
