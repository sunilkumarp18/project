# Water Log — native iPadOS app + WidgetKit widget

A SwiftUI app and home-screen widget for the 350 ml glass tracker. Both talk to
the existing API at `https://water-log-280qow.freebuff.site`; nothing else in
this repository is used or changed.

> **Status: not built.** These sources were written on Linux, which has no
> Xcode or Swift toolchain. They have never been compiled, and the widget has
> never run. Treat the first build as a working session: expect small, ordinary
> Xcode fixes (usually signing, target membership, or a renamed API).

## What you need

- A Mac with **Xcode 15 or newer** (iOS 17 SDK).
- Your iPad Air M3 on **iPadOS 17 or newer**, connected or on the same Wi-Fi.
- An Apple ID added under Xcode → Settings → Accounts.
- **App Groups requires the paid Apple Developer Program.** A free personal team
  cannot use App Groups, so the app and widget cannot share the token that way.
  If you are on a free team, see “No App Groups (free team)” below.

## Files

| File | Goes into target(s) |
| --- | --- |
| `WaterLog/WaterLogApp.swift` | WaterLog (app) |
| `WaterLog/ContentView.swift` | WaterLog (app) |
| `WaterLog/SettingsView.swift` | WaterLog (app) |
| `WaterLog/API.swift` | **WaterLog and WaterLogWidget** |
| `WaterLog/Store.swift` | **WaterLog and WaterLogWidget** |
| `WaterLogWidget/WaterWidget.swift` | WaterLogWidget (extension) |

`API.swift` and `Store.swift` are shared: the widget needs the decoder, the
App Group helpers and `Volume.text`. Missing target membership is the most
common cause of a first-build failure here.

## 1. Create the app project

1. Xcode → **File → New → Project… → iOS → App**.
2. Product Name `WaterLog`, Team: your team, Organization Identifier whatever
   you like (for example `com.sunil`).
3. Interface **SwiftUI**, Language **Swift**, Testing System **None**,
   Storage **None**. Uncheck “Include Tests”.
4. Save it somewhere outside this repository (for example `~/Developer/WaterLog`).
5. Delete the generated `WaterLogApp.swift` and `ContentView.swift`, then drag
   `native/WaterLog/*.swift` into the project, choosing **Copy items if needed**
   and **Create groups**.
6. Set the deployment target: select the project → WaterLog target → General →
   **Minimum Deployments: iOS 17.0**. (The widget uses
   `containerBackground(for: .widget)`, which needs iOS 17.)

Keep the Swift language version at **Swift 5** (Build Settings → Swift Language
Version). The code does not use Swift 6 strict concurrency.

## 2. Add the widget extension

1. **File → New → Target… → Widget Extension**.
2. Product Name `WaterLogWidget`, Team: your team.
3. **Uncheck** “Include Configuration App Intent” (this widget is static) and
   uncheck “Include Live Activity”.
4. Activate the scheme when Xcode asks.
5. Delete the generated `WaterLogWidget.swift` (often
   `WaterLogWidgetBundle.swift` plus `WaterLogWidget.swift`) and drag in
   `native/WaterLogWidget/WaterWidget.swift`, with **Copy items if needed**.
6. Keep the extension’s Info.plist as generated — static widget configuration
   needs no extra keys.

## 3. Target membership (do this before building)

Select `API.swift` → Xcode’s right-hand **File inspector** → **Target
Membership**: tick **WaterLog** *and* **WaterLogWidget**. Repeat for
`Store.swift`. Leave `ContentView.swift`, `SettingsView.swift` and
`WaterLogApp.swift` on the app only, and `WaterWidget.swift` on the extension
only. The extension must not contain an app entry point and vice versa.

## 4. App Group (shared storage)

1. Select the **WaterLog** target → **Signing & Capabilities** →
   **+ Capability** → **App Groups** → **+** → create
   `group.com.sunil.waterlog`.
2. Select the **WaterLogWidget** target → add **App Groups** → tick the *same*
   `group.com.sunil.waterlog`.
3. If Xcode refuses that identifier (already taken, or your team requires your
   own prefix), create something unique such as
   `group.com.YOURNAME.waterlog`, then change `SharedDefaults.suiteName` in
   `Store.swift` to match exactly.

## 5. URL scheme so the widget can open the app

Select **WaterLog** target → **Info** tab → **URL Types** → **+**:

- Identifier: `com.sunil.waterlog`
- URL Schemes: `waterlog`
- Role: Editor

That matches `.widgetURL(URL(string: "waterlog://open"))` in the widget.

## 6. Run it on the iPad

1. Plug in the iPad (or enable **Connect via network** in Xcode’s Devices
   window), pick it as the run destination, press **Run**.
2. On the iPad: **Settings → Privacy & Security → Developer Mode → On**, then
   restart when asked (required for a development build).
3. Trust the developer certificate: **Settings → General → VPN & Device
   Management → your Apple ID → Trust**.

## 7. Get the token and log a glass

1. In the web app (`https://water-log-280qow.freebuff.site`), open **Settings
   (⚙)** and copy the **shortcut token**.
2. In the native app, tap **⚙ → Shortcut token**, paste it, **Save**. The ring
   should update immediately with today’s count.
3. Tap **Drank a glass** — the count goes up on the server, so the web app,
   the Shortcuts widget and this app all agree.
4. Run the app once *before* adding the widget, so the App Group has a token
   and cached numbers to show.

## 8. Add the widget

Long-press the home screen → **Edit** → **Add Widget** → **WaterLog** → pick
Small or Medium → **Add Widget**. Tapping the widget opens the app through
`waterlog://open`.

The widget refreshes about every 30 minutes and whenever the app logs a glass
(`WidgetCenter.shared.reloadAllTimelines()`). WidgetKit treats that schedule as
a suggestion — iOS decides the real cadence, so it can lag behind the app.

## No App Groups (free team)

Without App Groups the widget cannot read the token the app saved. As a
fallback:

1. Open `Store.swift` and set `fallbackToken` to your shortcut token.
2. That constant is compiled into both targets, so the widget works without
   shared storage — but the token then sits in the app binary. Use it only for a
   personal build you keep to yourself.

## API assumptions

- `GET /api/shortcut/today?token=…` and `POST /api/shortcut/log?token=…` are the
  only calls made. The JSON is decoded as
  `{ day, count, goal, glass_ml, volume_ml }`; names are mapped with
  `CodingKeys`, so snake_case stays on the wire.
- `day` is trusted as the server’s idea of today. A cached day that differs from
  the device’s local date is treated as “new day” and shows zero until refresh,
  so you never see yesterday’s total labelled as today.
- `volume_ml` is displayed as returned rather than recomputed, so the app and
  the web app cannot disagree.
- **There is no decrement endpoint**, so Undo cannot remove a glass from the
  server. The button explains that and points at the web app instead of faking
  a local removal that the next refresh would undo.
- A rejected token surfaces as “The server rejected the token…”; no retry loop
  is attempted.

## Known gaps

- Never compiled, never run — see the status note at the top.
- No app icon or launch screen beyond Xcode’s defaults.
- No account sign-in in the app: it authenticates with the shortcut token only.
- The widget reads numbers; it cannot log a glass (widgets get no custom
  network buttons in a static configuration).
