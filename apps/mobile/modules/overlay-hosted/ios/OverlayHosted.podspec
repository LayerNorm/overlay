Pod::Spec.new do |s|
  s.name           = 'OverlayHosted'
  s.version        = '1.0.0'
  s.summary        = 'Holds React Native content inside a SwiftUI view.'
  s.description    = s.summary
  s.author         = 'Layernorm'
  s.homepage       = 'https://overlay.works'
  s.license        = { :type => 'MIT' }
  s.platforms      = { :ios => '15.1' }
  s.source         = { :git => '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files   = '**/*.swift'
end
