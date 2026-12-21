import UIKit

// SwiftUI owns the window, and a scene delegate that implements
// scene(_:openURLContexts:) would take URL delivery away from App.swift's .onOpenURL.
// This exists so per-scene UIKit APIs that SwiftUI does not surface have somewhere to go.
class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    func sceneDidEnterBackground(_ scene: UIScene) {
        FoliaDiagnostics.record("app:background")
    }

    func sceneWillEnterForeground(_ scene: UIScene) {
        FoliaDiagnostics.record("app:foreground")
    }
}
