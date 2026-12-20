plugins {
    id("com.android.application")
    id("kotlin-android")
    // The Flutter Gradle Plugin must be applied after the Android and Kotlin Gradle plugins.
    id("dev.flutter.flutter-gradle-plugin")
}

android {
    namespace = "com.example.nova" // PLACEHOLDER id, see docs/development/MOBILE_DEVELOPMENT.md#app-identity
    compileSdk = flutter.compileSdkVersion
    ndkVersion = flutter.ndkVersion

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = JavaVersion.VERSION_17.toString()
    }

    defaultConfig {
        // PLACEHOLDER application id: replace with the real reverse-DNS id during store preparation
        // (must match ANDROID_APP_ID on the API and the iOS bundle id).
        minSdk = flutter.minSdkVersion
        targetSdk = flutter.targetSdkVersion
        versionCode = flutter.versionCode
        versionName = flutter.versionName
        // PLACEHOLDERS for deep links; override with -PdeepLinkScheme=… -PdeepLinkHost=…
        // (must match APP_DEEP_LINK_SCHEME and the host of the API's APP_PUBLIC_URL).
        manifestPlaceholders["deepLinkScheme"] =
            (project.findProperty("deepLinkScheme") as String?) ?: "nova"
        manifestPlaceholders["deepLinkHost"] =
            (project.findProperty("deepLinkHost") as String?) ?: "novaapp.example.com"
    }

    buildTypes {
        release {
            // Release signing is part of store preparation; until then release builds are
            // debug-signed so `flutter run --release` works. Never distribute such a build.
            signingConfig = signingConfigs.getByName("debug")
        }
    }
}

flutter {
    source = "../.."
}
