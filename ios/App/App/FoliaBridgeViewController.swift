import Capacitor
import UIKit

/// 在 Capacitor 建好 bridge、还没加载 web 之前注册应用自带的插件。
///
/// Capacitor 只自动注册它自带的插件和 `capacitor.config.json` 里 `packageClassList`
/// 列出的 npm 插件；本仓库的原生插件没有 npm 包，所以必须手动注册。
/// 选 `registerPluginInstance` 而不是 `registerPluginType`：后者在
/// `autoRegisterPlugins == true` 时直接返回，永远注册不上。
public class FoliaBridgeViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        super.capacitorDidLoad()
        bridge?.registerPluginInstance(FoliaLocalPlugin())
        bridge?.registerPluginInstance(FoliaAudioPlugin())
    }
}
