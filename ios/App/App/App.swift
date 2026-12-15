import SwiftUI
import Capacitor

@main
struct CapacitorApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) var appDelegate

    var body: some Scene {
        WindowGroup {
            CapacitorView()
                // Fill the display in both orientations. Web controls inset via viewport-fit=cover.
                .ignoresSafeArea(.container, edges: .all)
                .ignoresSafeArea(.keyboard)
                .background(Color(red: 9 / 255, green: 9 / 255, blue: 11 / 255).ignoresSafeArea())
                .onOpenURL { url in
                    SceneDelegateProxy.shared.handle(openURL: url)
                }
                .onContinueUserActivity(NSUserActivityTypeBrowsingWeb) { activity in
                    SceneDelegateProxy.shared.handle(userActivity: activity)
                }
        }
    }
}
