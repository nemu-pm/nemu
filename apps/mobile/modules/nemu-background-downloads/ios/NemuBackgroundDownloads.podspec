Pod::Spec.new do |s|
  s.name = 'NemuBackgroundDownloads'
  s.version = '1.0.0'
  s.summary = 'Keeps nemu chapter downloads running in the background'
  s.description = 'A continued processing task (iOS 26+) or a background task assertion while the JS download queue runs.'
  s.author = 'Nemu'
  s.homepage = 'https://nemu.pm'
  s.platforms = { :ios => '16.4' }
  s.source = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks = 'BackgroundTasks'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  s.source_files = '**/*.swift'
end
