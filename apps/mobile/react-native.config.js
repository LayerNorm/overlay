// iOS uses Expo UI's SwiftUI date picker. Keep the Android picker out of CocoaPods.
module.exports = {
  dependencies: { '@react-native-community/datetimepicker': { platforms: { ios: null } } },
}
