plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
}

android {
    namespace = "io.github.dnkreis.g8keeper"
    compileSdk {
        version = release(37) { minorApiLevel = 2 }
    }
    buildToolsVersion = "37.0.0"

    defaultConfig {
        // Permanent once installed: changing it makes another app.
        applicationId = "io.github.dnkreis.g8keeper"
        // Android 11: first version where a key can ask for biometrics or the device PIN.
        minSdk = 30
        // 36 on purpose: from 37, reaching a device of the local network (probe
        // URL) needs a permission, which cannot be asked only when useful since
        // a host name may point to a local address.
        targetSdk = 36
        versionCode = 8
        versionName = "1.0.0"
    }

    buildTypes {
        release {
            // Drops the unused code and resources. The names are kept: nothing to
            // hide in an open source app, and crash reports stay readable.
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            // Installable as is on one's own phone, with the key Android tools
            // create on the build machine (~/.android/debug.keystore). The published
            // APK is signed again with G8Keeper's key: scripts/sign-release.ps1.
            signingConfig = signingConfigs.getByName("debug")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    testOptions {
        unitTests.isIncludeAndroidResources = true
    }

    lint {
        warningsAsErrors = false
        abortOnError = true
    }
}

dependencies {
    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.compose.material3)
    implementation(libs.kotlinx.coroutines.core)
    implementation(libs.kotlinx.serialization.json)
    implementation(libs.okhttp)
    testImplementation(platform(libs.androidx.compose.bom))
    testImplementation(libs.androidx.compose.ui.test)
    debugImplementation(libs.androidx.compose.ui.test.manifest)
    testImplementation(libs.junit)
    testImplementation(libs.kotlinx.coroutines.test)
    testImplementation(libs.okhttp.mockwebserver)
    testImplementation(libs.okhttp.tls)
    testImplementation(libs.robolectric)
}

// Read by the tests from outside this project: a change there runs them again.
tasks.withType<Test>().configureEach {
    inputs.dir(rootDir.resolve("../contract")).withPathSensitivity(PathSensitivity.RELATIVE)
    inputs.dir(rootDir.resolve("../src")).withPathSensitivity(PathSensitivity.RELATIVE)
}
