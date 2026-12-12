Pod::Spec.new do |s|
  s.name = 'YunooVoiceTranscription'
  s.version = '1.0.0'
  s.summary = 'Local recording conversion for yunoo dictation.'
  s.author = 'yunoo'
  s.homepage = 'https://github.com/yunoostr/yunoo-board'
  s.platform = :ios, '18.0'
  s.source = { :path => '.' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '*.swift'
  s.frameworks = 'AudioToolbox'
end
