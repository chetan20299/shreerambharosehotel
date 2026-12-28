import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// Web app copy (pos-android/web) built with `npm run build` → bundled inside the APK.
val webDist = rootProject.file("../web/dist")
val wwwOut = layout.buildDirectory.dir("www-assets")
val copyWeb by tasks.registering(Sync::class) {
    doFirst { require(webDist.resolve("index.html").exists()) { "Build the web copy first: cd pos-android/web && npm run build" } }
    from(webDist)
    into(wwwOut.map { it.dir("www") })
}

// One version for the website and the app: web/package.json = pos-android/web/package.json (2.17.0 → code 21700, as in apkUpdate.ts).
fun versionIn(path: String) = Regex("\"version\": *\"(\\d+\\.\\d+\\.\\d+)\"").find(rootProject.file(path).readText())!!.groupValues[1]
val appVersion = versionIn("../web/package.json").also { require(it == versionIn("../../web/package.json")) { "Website and app must have the same version in package.json" } }

// Release signing key: pos-android/android/keystore/ (never committed). Without it only the debug APK builds.
val keyProps = Properties().apply { rootProject.file("keystore/keystore.properties").takeIf { it.exists() }?.inputStream()?.use { load(it) } }

android {
    namespace = "com.srbh.pos"
    compileSdk = 34
    defaultConfig {
        applicationId = "com.srbh.pos"
        minSdk = 24
        targetSdk = 34
        versionCode = appVersion.split(".").fold(0) { n, x -> n * 100 + x.toInt() }
        versionName = appVersion
    }
    signingConfigs {
        if (keyProps.isNotEmpty()) create("release") {
            storeFile = rootProject.file("keystore/" + keyProps.getProperty("storeFile"))
            storePassword = keyProps.getProperty("storePassword")
            keyAlias = keyProps.getProperty("keyAlias")
            keyPassword = keyProps.getProperty("keyPassword")
        }
    }
    buildTypes {
        release {
            isMinifyEnabled = false
            if (keyProps.isNotEmpty()) signingConfig = signingConfigs.getByName("release")
        }
    }
    buildFeatures { buildConfig = true; aidl = true }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    kotlinOptions { jvmTarget = "17" }
    sourceSets["main"].assets.srcDir(wwwOut)
}
tasks.named("preBuild") { dependsOn(copyWeb) }

dependencies {
    implementation("androidx.webkit:webkit:1.11.0")
    implementation("androidx.core:core-ktx:1.13.1")
}
