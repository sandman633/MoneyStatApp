require 'xcodeproj'
require 'fileutils'
require 'rexml/document'
require 'rexml/xpath'

# Native customizations live outside the generated Capacitor project.
root = File.expand_path('..', __dir__)
source = File.join(root, 'native/ios-widget')
Dir.chdir(File.join(root, 'ios/App'))
project = Xcodeproj::Project.open('App.xcodeproj')
app = project.targets.find { |t| t.name == 'App' }
abort 'Capacitor App target missing' unless app
app_group = project.main_group.find_subpath('App', false)
abort 'Capacitor App group missing' unless app_group

FileUtils.cp(File.join(source, 'WidgetRoute.swift'), 'App/WidgetRoute.swift')
bridge = app_group.files.find { |f| f.path == 'WidgetRoute.swift' } || app_group.new_file('WidgetRoute.swift')
app.add_file_references([bridge]) unless app.source_build_phase.files_references.include?(bridge)

# Keep the normal Capacitor URL handling for anything other than our two routes.
delegate = 'App/AppDelegate.swift'
body = File.read(delegate)
unless body.include?('WidgetRouteInbox.receive(url)')
  proxy = 'return ApplicationDelegateProxy.shared.application(app, open: url, options: options)'
  abort 'Unexpected Capacitor AppDelegate template' unless body.include?(proxy)
  body = body.sub(proxy, "if WidgetRouteInbox.receive(url) { return true }\n        #{proxy}")
  File.write(delegate, body)
end

# Route callbacks on both cold and warm starts; the inbox survives until JS is ready.
storyboard = 'App/Base.lproj/Main.storyboard'
doc = REXML::Document.new(File.read(storyboard))
controller = REXML::XPath.first(doc, "//*[@customClass='CAPBridgeViewController']") ||
             REXML::XPath.first(doc, "//*[@customClass='MoneyStatViewController']")
abort 'Capacitor root view controller missing' unless controller
controller.attributes['customClass'] = 'MoneyStatViewController'
controller.attributes['customModule'] = 'App'
controller.attributes['customModuleProvider'] = 'target'
File.open(storyboard, 'w') { |f| doc.write(f, 2) }

plist_path = 'App/Info.plist'
plist = Xcodeproj::Plist.read_from_path(plist_path)
abort 'App Info.plist missing' unless plist.is_a?(Hash)
urls = plist['CFBundleURLTypes'] ||= []
unless urls.any? { |u| Array(u['CFBundleURLSchemes']).include?('moneystat-widget') }
  urls << { 'CFBundleTypeRole' => 'Editor', 'CFBundleURLName' => 'app.moneystat.mobile.widgetroute',
            'CFBundleURLSchemes' => ['moneystat-widget'] }
  Xcodeproj::Plist.write_to_path(plist, plist_path)
end

FileUtils.mkdir_p('QuickWidget')
%w[QuickWidget.swift Widget-Info.plist].each { |name| FileUtils.cp(File.join(source, name), "QuickWidget/#{name}") }
group = project.main_group.find_subpath('QuickWidget', false) || project.main_group.new_group('QuickWidget', 'QuickWidget')
ref = group.files.find { |f| f.path == 'QuickWidget.swift' } || group.new_file('QuickWidget.swift')
group.new_file('Widget-Info.plist') unless group.files.any? { |f| f.path == 'Widget-Info.plist' }

widget = project.targets.find { |t| t.name == 'MoneyStatQuickWidget' } ||
         project.new_target(:app_extension, 'MoneyStatQuickWidget', :ios, '14.0')
widget.add_file_references([ref]) unless widget.source_build_phase.files_references.include?(ref)
FileUtils.cp(File.join(source, 'WidgetStore.swift'), 'QuickWidget/WidgetStore.swift')
store = group.files.find { |f| f.path == 'WidgetStore.swift' } || group.new_file('WidgetStore.swift')
[app, widget].each do |target|
  target.add_file_references([store]) unless target.source_build_phase.files_references.include?(store)
end
widget.build_configurations.each do |config|
  host = app.build_configurations.find { |c| c.name == config.name }.build_settings
  config.build_settings.merge!({
    'SWIFT_VERSION' => '5.0',
    'IPHONEOS_DEPLOYMENT_TARGET' => host['IPHONEOS_DEPLOYMENT_TARGET'] || '14.0',
    'TARGETED_DEVICE_FAMILY' => host['TARGETED_DEVICE_FAMILY'] || '1,2',
    'CURRENT_PROJECT_VERSION' => host['CURRENT_PROJECT_VERSION'] || '1',
    'MARKETING_VERSION' => host['MARKETING_VERSION'] || '1.0',
    'PRODUCT_BUNDLE_IDENTIFIER' => 'app.moneystat.mobile.quickwidget',
    'PRODUCT_NAME' => '$(TARGET_NAME)',
    'GENERATE_INFOPLIST_FILE' => 'NO',
    'INFOPLIST_FILE' => 'QuickWidget/Widget-Info.plist',
    'APPLICATION_EXTENSION_API_ONLY' => 'YES',
    'SKIP_INSTALL' => 'YES',
    'LD_RUNPATH_SEARCH_PATHS' => '$(inherited) @executable_path/Frameworks @executable_path/../../Frameworks'
  })
end
app.add_dependency(widget) unless app.dependencies.any? { |dependency| dependency.target == widget }
embed = app.copy_files_build_phases.find { |p| p.name == 'Embed MoneyStat Widget' } ||
        app.new_copy_files_build_phase('Embed MoneyStat Widget')
embed.dst_subfolder_spec = '13'
unless embed.files_references.include?(widget.product_reference)
  file = embed.add_file_reference(widget.product_reference, true)
  file.settings = { 'ATTRIBUTES' => ['RemoveHeadersOnCopy'] }
end
project.save
