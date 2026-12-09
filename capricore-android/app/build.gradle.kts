plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.caprichooms.capricore.next"
    compileSdk = 34

    defaultConfig {
        applicationId = "com.caprichooms.capricore.next"
        minSdk = 26
        targetSdk = 34
        versionCode = 1
        versionName = "0.1.0"
    }

    buildTypes {
        release { isMinifyEnabled = false }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
    // Keep the sprite frames and fonts uncompressed so they load straight from the APK.
    androidResources { noCompress += listOf("png", "webp", "json", "ttf") }
}

dependencies {
    implementation("androidx.webkit:webkit:1.11.0")
}
