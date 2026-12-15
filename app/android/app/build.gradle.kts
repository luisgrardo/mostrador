import java.util.Properties
import java.io.FileInputStream

plugins {
    id("com.android.application")
    id("kotlin-android")
    // The Flutter Gradle Plugin must be applied after the Android and Kotlin Gradle plugins.
    id("dev.flutter.flutter-gradle-plugin")
}

// Llave de subida a Google Play: android/key.properties (no va en git). Sin ese archivo, release usa la llave debug.
val propiedadesLlave = Properties()
val archivoLlave = rootProject.file("key.properties")
if (archivoLlave.exists()) {
    propiedadesLlave.load(FileInputStream(archivoLlave))
}

android {
    namespace = "mx.mostrador.mostrador"
    compileSdk = 36
    ndkVersion = "28.2.13676358" // ya instalado; los plugins piden >= 27 (compatible hacia atrás)

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_11
        targetCompatibility = JavaVersion.VERSION_11
    }

    kotlinOptions {
        jvmTarget = JavaVersion.VERSION_11.toString()
    }

    defaultConfig {
        // TODO: Specify your own unique Application ID (https://developer.android.com/studio/build/application-id.html).
        applicationId = "mx.mostrador.mostrador"
        // You can update the following values to match your application needs.
        // For more information, see: https://flutter.dev/to/review-gradle-config.
        minSdk = 24 // Android 7.0; la protección automática de Google Play pide 24 o más
        targetSdk = 36 // Google Play exige apuntar al nivel 36 de la API
        versionCode = flutter.versionCode
        versionName = flutter.versionName
    }

    signingConfigs {
        create("release") {
            if (archivoLlave.exists()) {
                keyAlias = propiedadesLlave["keyAlias"] as String
                keyPassword = propiedadesLlave["keyPassword"] as String
                storeFile = file(propiedadesLlave["storeFile"] as String)
                storePassword = propiedadesLlave["storePassword"] as String
            }
        }
    }

    buildTypes {
        release {
            signingConfig = if (archivoLlave.exists()) signingConfigs.getByName("release") else signingConfigs.getByName("debug")
        }
    }
}

flutter {
    source = "../.."
}
