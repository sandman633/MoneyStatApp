require 'xcodeproj'
require 'fileutils'

Dir.chdir(__dir__)
path = 'MoneyStatProbe.xcodeproj'
FileUtils.rm_rf(path)
project = Xcodeproj::Project.new(path)
app = project.new_target(:application, 'MoneyStatProbe', :ios, '17.0')
widget = project.new_target(:app_extension, 'MoneyStatProbeWidget', :ios, '17.0')
sources = project.main_group
refs = %w[ProbeStore.swift ProbeIntents.swift ProbeApp.swift ProbeWidget.swift].to_h do |name|
  [name, sources.new_file(name)]
end
app.add_file_references([refs['ProbeStore.swift'], refs['ProbeIntents.swift'], refs['ProbeApp.swift']])
widget.add_file_references([refs['ProbeStore.swift'], refs['ProbeIntents.swift'], refs['ProbeWidget.swift']])

[app, widget].each do |target|
  target.build_configurations.each do |config|
    config.build_settings.merge!({
      'SWIFT_VERSION' => '5.0',
      'IPHONEOS_DEPLOYMENT_TARGET' => '17.0',
      'TARGETED_DEVICE_FAMILY' => '1',
      'CODE_SIGNING_ALLOWED' => 'NO',
      'CODE_SIGNING_REQUIRED' => 'NO',
      'CURRENT_PROJECT_VERSION' => '2',
      'MARKETING_VERSION' => '0.2',
      'PRODUCT_NAME' => '$(TARGET_NAME)',
      'ENABLE_USER_SCRIPT_SANDBOXING' => 'NO'
    })
  end
end
app.build_configurations.each do |config|
  config.build_settings.merge!({
    'PRODUCT_BUNDLE_IDENTIFIER' => 'app.moneystat.widgetprobe',
    'GENERATE_INFOPLIST_FILE' => 'YES',
    'INFOPLIST_KEY_CFBundleDisplayName' => 'MoneyStat Keychain',
    'INFOPLIST_KEY_UIApplicationSceneManifest_Generation' => 'YES',
    'INFOPLIST_KEY_UILaunchScreen_Generation' => 'YES',
    'LD_RUNPATH_SEARCH_PATHS' => '$(inherited) @executable_path/Frameworks',
    'SKIP_INSTALL' => 'NO'
  })
end
widget.build_configurations.each do |config|
  config.build_settings.merge!({
    'PRODUCT_BUNDLE_IDENTIFIER' => 'app.moneystat.widgetprobe.widget',
    'GENERATE_INFOPLIST_FILE' => 'NO',
    'INFOPLIST_FILE' => 'Widget-Info.plist',
    'APPLICATION_EXTENSION_API_ONLY' => 'YES',
    'SKIP_INSTALL' => 'YES',
    'LD_RUNPATH_SEARCH_PATHS' => '$(inherited) @executable_path/Frameworks @executable_path/../../Frameworks'
  })
end

app.add_dependency(widget)
embed = app.new_copy_files_build_phase('Embed Widget Extension')
embed.dst_subfolder_spec = '13'
build_file = embed.add_file_reference(widget.product_reference, true)
build_file.settings = { 'ATTRIBUTES' => ['RemoveHeadersOnCopy'] }
project.save
scheme = Xcodeproj::XCScheme.new
scheme.add_build_target(app)
scheme.set_launch_target(app)
scheme.save_as(path, 'MoneyStatProbe', true)
