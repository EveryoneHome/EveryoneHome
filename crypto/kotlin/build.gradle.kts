// Pure JVM build of the Kotlin crypto, so CI checks the shared vectors without
// the Android SDK. The Android app compiles the same source directory.
plugins {
    kotlin("jvm") version "2.1.0"
}

repositories {
    maven("https://repo1.maven.org/maven2")
    mavenCentral()
}

kotlin { compilerOptions { jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17) } }
java { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }

dependencies {
    testImplementation(kotlin("test"))
    testImplementation("org.json:json:20240303")
}

tasks.test {
    useJUnitPlatform()
    systemProperty("vectors", rootDir.resolve("../../spec/vectors.json").absolutePath)
    testLogging { events("passed", "failed"); exceptionFormat = org.gradle.api.tasks.testing.logging.TestExceptionFormat.FULL }
}
