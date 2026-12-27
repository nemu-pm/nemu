import UIKit

/// The brightness of the screen the app is on (the iPhone Duo has two), as
/// Control Center sets it.
@MainActor
enum NemuScreenBrightness {
  private static var screen: UIScreen? {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    return (scenes.first { $0.activationState == .foregroundActive } ?? scenes.first)?.screen
  }

  /// 0-1; -1 without a screen.
  static var level: Double {
    get { screen.map { Double($0.brightness) } ?? -1 }
    set { screen?.brightness = CGFloat(min(1, max(0, newValue))) }
  }
}
