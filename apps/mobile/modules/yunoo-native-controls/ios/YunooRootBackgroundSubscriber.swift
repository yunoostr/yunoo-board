import ExpoModulesCore
import UIKit

/// React Native paints its root view in the system's white or black, which shows between the launch
/// screen and the first page. Keep the launch screen's color there.
public final class YunooRootBackgroundSubscriber: ExpoAppDelegateSubscriber {
  public func customizeRootView(_ rootView: UIView) {
    // The color set expo-splash-screen writes, with a light and a dark value.
    guard let color = UIColor(named: "SplashScreenBackground") else { return }
    rootView.backgroundColor = color
  }
}
