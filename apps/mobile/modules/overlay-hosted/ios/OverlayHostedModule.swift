import ExpoModulesCore

/// Holds React Native content inside a SwiftUI view. SwiftUI leaves resize flags and a touch handler on the view it is
/// given, and React Native reuses its own views elsewhere (expo/expo#47706). An Expo view is never reused, so SwiftUI is
/// given this one. Remove it once the app is on an Expo SDK that does the same.
public class OverlayHostedModule: Module {
  public func definition() -> ModuleDefinition {
    Name("OverlayHosted")
    View(OverlayHostedView.self) {}
  }
}

class OverlayHostedView: ExpoView {}
