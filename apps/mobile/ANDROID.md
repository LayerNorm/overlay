# Android verification and release

Use Bun 1.4.5 at the monorepo root (`bun install --frozen-lockfile --ignore-scripts`). Build agent packages as in `.github/workflows/mobile.yml`. Run the following from `apps/mobile` with Node 22, JDK 21, Android SDK 36 and ample free space. Android is generated; do not commit `android/`. The iOS project stays checked in.

```sh
bun run check
node scripts/lint-mobile.cjs
node --test scripts/android.test.cjs scripts/launch.test.cjs
bun run export:android:shared-markdown
bunx expo prebuild --platform android --no-install
(cd android && ./gradlew :app:assembleDebug -PreactNativeArchitectures=arm64-v8a)
```

Use the matching ABI for an emulator. The debug APK needs Metro (`bunx expo start --dev-client`); configure the public Convex and auth endpoints first. Mobile CI also supports a manual native compile. A green bundle export is not a native build.

## Device acceptance

With build authorization, `eas build -p android --profile android-qa` produces an internal APK using **production endpoints**. Use test accounts and disposable data. Record commit, build, device/API and results. Test on a small phone and a current Android device with gesture navigation.

- Cold launch signed out, complete browser auth, cancel and retry, restart signed in, then sign out and confirm protected data clears.
- Check tab labels, system Back, workspace/personal switching, dark mode, large fonts, TalkBack and keyboard insets. Check secondary menus, nested Back and destructive confirmations.
- Create/edit a task with dates, schedule an automation then disable it, change an agent, send and retry chat, react and reply, stream Markdown with math, attach a photo/file, deny permissions, edit a note and reopen it. Check an offline/reconnect cycle. iOS-only background voice is not provided. Android notes use Markdown editing.
- Verify signed-out, cold and warm links, including inaccessible workspaces. Check `adb shell pm get-app-links com.layernorm.overlay_mobile` and `adb shell am start -W -a android.intent.action.VIEW -d https://overlay.works/work` without forcing the package.
- On a physical device, deny then grant notification access, receive a real push in foreground/background/terminated states and verify the tap destination and logout cleanup. For preliminary testing use an emulator with Google Play services. The default CI image cannot validate delivery. QA without Firebase cannot validate push.

## Before Play testing

1. Confirm package `com.layernorm.overlay_mobile`, signing ownership and version code. Configure production EAS `GOOGLE_SERVICES_JSON` as a Firebase **file** for this package, and Expo FCM v1 credentials separately. Never commit credentials.
2. Set web `ANDROID_APP_LINK_SHA256_CERT_FINGERPRINTS` to the Play app-signing SHA-256 (not just upload key), deploy with approval and verify `https://overlay.works/.well-known/assetlinks.json`. Test the Play-signed install separately.
3. After approval build the production AAB (`eas build -p android --profile production`). Run `python3 scripts/android-elf.py app.aab arm64-v8a` (repeat for x86_64 if shipped), verify `bundletool dump config --bundle=app.aab` reports `PAGE_ALIGNMENT_16K` for uncompressed native libraries, and test on a device where `adb shell getconf PAGE_SIZE` returns `16384`. Check manifest permissions, privacy/data safety, deletion flow, reviewer access, store listing and Play pre-launch report. First upload may require Play Console. EAS submit targets an internal draft only. Do not promote until signed-device testing passes.
