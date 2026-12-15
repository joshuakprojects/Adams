# Adams Bros Android app

A small Android app (a Trusted Web Activity) that opens https://dispatch.joshtemp.site full screen, with its own icon.
Everything inside it is the live website, so it never needs updating when the dispatch app changes.

- The built app is `public/download/adams-bros.apk`, offered on the login page (Android: "Download the Android app").
- `/.well-known/assetlinks.json` (src/server.js) vouches for the app so Android shows no address bar.
  It lists the signing key's SHA-256 fingerprint (or set `ANDROID_CERT_SHA256` in Replit's Secrets).

## Rebuilding (only if the address, name or icon changes)

The signing key is **not** in this repo. Keep `adams-bros.jks` and its password somewhere safe: a new version must be
signed with the same key, or phones refuse to update it (people would have to uninstall and reinstall).

Needs the Android SDK (platform 35, build-tools 35) and Java 17+:

    cd android
    echo "sdk.dir=/path/to/android/sdk" > local.properties
    gradle assembleRelease -Pkeystore=/path/to/adams-bros.jks -Pstorepass=THE_PASSWORD
    cp app/build/outputs/apk/release/app-release.apk ../public/download/adams-bros.apk

Bump `versionCode` in `app/build.gradle` each time. If the address changes (e.g. to dispatch.adamsbros.ca),
change `launchUrl` in `app/src/main/res/values/strings.xml`; both addresses are already trusted.
