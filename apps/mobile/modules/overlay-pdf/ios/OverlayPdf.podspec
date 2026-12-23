Pod::Spec.new do |s|
  s.name           = 'OverlayPdf'
  s.version        = '1.0.0'
  s.summary        = 'Shows a PDF with PDFKit on the app background.'
  s.description    = s.summary
  s.author         = 'Layernorm'
  s.homepage       = 'https://overlay.works'
  s.license        = { :type => 'MIT' }
  s.platforms      = { :ios => '15.1' }
  s.source         = { :git => '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks     = 'PDFKit'
  s.source_files   = '**/*.swift'
end
