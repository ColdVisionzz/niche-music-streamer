import java.util.Properties

plugins {
    id("com.android.application")
}

// The release key, when there is one (README.md). Without it a release is signed with the debug key.
val key = Properties().apply { rootProject.file("keystore.properties").takeIf { it.exists() }?.inputStream()?.use { load(it) } }

android {
    namespace = "io.github.coldvisionzz.niche"
    compileSdk = 37
    defaultConfig {
        applicationId = "io.github.coldvisionzz.niche"
        minSdk = 26
        targetSdk = 36
        versionCode = 1
        versionName = "0.1.0"
    }
    signingConfigs {
        if (!key.isEmpty) create("release") {
            storeFile = rootProject.file(key.getProperty("storeFile"))
            storePassword = key.getProperty("storePassword")
            keyAlias = key.getProperty("keyAlias")
            keyPassword = key.getProperty("storePassword")
        }
    }
    buildTypes {
        val latest = "https://github.com/ColdVisionzz/niche-music-streamer/releases/latest/download/latest.json"
        release {
            signingConfig = signingConfigs.findByName("release") ?: signingConfigs.getByName("debug")
            buildConfigField("String", "LATEST", "\"$latest\"")
        }
        // To try an update: -Platest=http://10.0.2.2:8000/latest.json
        debug { buildConfigField("String", "LATEST", "\"${providers.gradleProperty("latest").getOrElse(latest)}\"") }
    }
    buildFeatures { buildConfig = true }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

// The built frontend, as assets/web. Not its .woff fonts: every WebView takes .woff2.
abstract class WebAssets : Sync() {
    @get:OutputDirectory abstract val out: DirectoryProperty
}
val webAssets = tasks.register<WebAssets>("webAssets") {
    val dist = rootProject.file("../frontend/dist")
    doFirst { check(dist.resolve("shell.json").exists()) { "Build the frontend first: cd frontend && npm ci && npm run build" } }
    from(dist) {
        exclude("**/*.woff", "sw.js")
        into("web")
    }
    out.set(layout.buildDirectory.dir("webAssets"))
    into(out)
}
androidComponents.onVariants { it.sources.assets?.addGeneratedSourceDirectory(webAssets, WebAssets::out) }

dependencies {
    implementation("androidx.activity:activity:1.13.1")
    implementation("androidx.core:core:1.20.0")
    implementation("androidx.media:media:1.8.0")
    implementation("androidx.webkit:webkit:1.18.0")
    implementation("androidx.work:work-runtime:2.12.0")
    testImplementation("junit:junit:4.13.2")
}
