<#
.SYNOPSIS
  Signs the release APK with G8Keeper's own key, created on the first run.

.DESCRIPTION
  Run it after `./gradlew assembleRelease`. The password is asked once, never
  written to disk, and only handed to the signing tools of this run.
  Output: app/build/outputs/g8keeper-android.apk

.PARAMETER KeyStore
  The key file. Keep a copy of it and of its password: without them, no
  update can be installed over the published app.

.PARAMETER MigrateFrom
  Android's debug keystore. Also makes g8keeper-android-migration.apk, which
  replaces an app signed with that debug key without losing its data. For
  one's own phone, not to be published.
#>
param(
    [string]$KeyStore = (Join-Path $HOME ".android/g8keeper-release.p12"),
    [string]$MigrateFrom
)
$ErrorActionPreference = "Stop"
$alias = "g8keeper"
$minSdk = 30

function Invoke-Tool([string]$Tool, [string[]]$Arguments) {
    & $Tool @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$(Split-Path $Tool -Leaf) failed (exit code $LASTEXITCODE)." }
}

if (-not $env:JAVA_HOME) { throw "JAVA_HOME must point to a JDK." }
if (-not $env:ANDROID_HOME) { throw "ANDROID_HOME must point to the Android SDK." }
$suffix = if ($env:OS -eq "Windows_NT") { ".exe", ".bat" } else { "", "" }
$keytool = Join-Path $env:JAVA_HOME "bin/keytool$($suffix[0])"
$apksigner = Join-Path $env:ANDROID_HOME "build-tools/37.0.0/apksigner$($suffix[1])"
$outputs = Join-Path $PSScriptRoot "../app/build/outputs"
$apk = Join-Path $outputs "apk/release/app-release.apk"
foreach ($file in $keytool, $apksigner, $apk) {
    if (-not (Test-Path $file)) { throw "Not found: $file" }
}

function Read-Password([string]$Prompt) {
    [System.Net.NetworkCredential]::new("", (Read-Host $Prompt -AsSecureString)).Password
}

$isNew = -not (Test-Path $KeyStore)
# Set beforehand for an unattended run.
$given = $env:G8KEEPER_KEY_PASSWORD
$lineage = $null
try {
    if (-not $given) {
        if ($isNew) {
            Write-Host "New key: $KeyStore"
            $first = Read-Password "Choose its password (12 characters or more)"
            if ($first.Length -lt 12) { throw "Too short: nothing was created." }
            if ($first -cne (Read-Password "Same password again")) { throw "The two passwords differ: nothing was created." }
            $env:G8KEEPER_KEY_PASSWORD = $first
        } else {
            $env:G8KEEPER_KEY_PASSWORD = Read-Password "Password of $KeyStore"
        }
    }

    if ($isNew) {
        New-Item -ItemType Directory -Force (Split-Path $KeyStore) | Out-Null
        Invoke-Tool $keytool @(
            "-genkeypair", "-keystore", $KeyStore, "-storetype", "PKCS12", "-alias", $alias,
            "-keyalg", "RSA", "-keysize", "4096", "-validity", "18250", "-dname", "CN=G8Keeper",
            "-storepass:env", "G8KEEPER_KEY_PASSWORD"
        )
    }

    $newKey = @("--ks", $KeyStore, "--ks-key-alias", $alias, "--ks-pass", "env:G8KEEPER_KEY_PASSWORD")
    $release = Join-Path $outputs "g8keeper-android.apk"
    Invoke-Tool $apksigner (@("sign") + $newKey + @("--min-sdk-version", "$minSdk", "--out", $release, $apk))

    if ($MigrateFrom) {
        # Android's debug keystore always has this alias and this password.
        $oldKey = @("--ks", $MigrateFrom, "--ks-key-alias", "androiddebugkey", "--ks-pass", "pass:android")
        $lineage = Join-Path ([System.IO.Path]::GetTempPath()) "g8keeper-$([guid]::NewGuid()).lineage"
        $migration = Join-Path $outputs "g8keeper-android-migration.apk"
        Invoke-Tool $apksigner (@("rotate", "--out", $lineage, "--old-signer") + $oldKey + @("--new-signer") + $newKey)
        Invoke-Tool $apksigner (@("sign") + $oldKey + @("--next-signer") + $newKey + @(
                "--lineage", $lineage, "--min-sdk-version", "$minSdk", "--rotation-min-sdk-version", "$minSdk",
                "--out", $migration, $apk))
        Invoke-Tool $apksigner @("verify", "--min-sdk-version", "$minSdk", $migration)
        Write-Host "Migration APK: $(Resolve-Path $migration)"
    }

    Invoke-Tool $apksigner @("verify", "--print-certs", "--min-sdk-version", "$minSdk", $release)
    Write-Host "Release APK: $(Resolve-Path $release)"
    if ($isNew) { Write-Host "Keep a copy of $KeyStore and of its password." -ForegroundColor Yellow }
} finally {
    if (-not $given) { Remove-Item Env:G8KEEPER_KEY_PASSWORD -ErrorAction SilentlyContinue }
    if ($lineage) { Remove-Item $lineage -ErrorAction SilentlyContinue }
}
