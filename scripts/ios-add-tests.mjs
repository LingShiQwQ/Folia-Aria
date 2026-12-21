// 给 Capacitor 生成的 Xcode 工程加入 AppTests（XCUITest）目标，并写出共享 scheme。
// 可重复运行：cap add ios 重新生成模板后，再跑一次即可。
// 用法: node scripts/ios-add-tests.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const projDir = path.join(repo, 'ios', 'App', 'App.xcodeproj');
const pbxPath = path.join(projDir, 'project.pbxproj');
const schemeDir = path.join(projDir, 'xcshareddata', 'xcschemes');
const testsDir = path.join(repo, 'ios', 'App', 'AppTests');

const APP_TARGET = '504EC3031FED79650016851F';
const APP_PROJECT = '504EC2FC1FED79650016851F';

const T = {
    testsTarget: 'FA1100000000000000000001',
    testsProduct: 'FA1100000000000000000002',
    testsGroup: 'FA1100000000000000000003',
    testsSources: 'FA1100000000000000000004',
    testsFramework: 'FA1100000000000000000005',
    testsResources: 'FA1100000000000000000006',
    testFileRef: 'FA1100000000000000000007',
    testBuildFile: 'FA1100000000000000000008',
    configList: 'FA1100000000000000000009',
    debugConfig: 'FA110000000000000000000A',
    releaseConfig: 'FA110000000000000000000B',
    dependency: 'FA110000000000000000000C',
    proxy: 'FA110000000000000000000D',
};

// 整目录扫描：测试文件 + 被测源码都要编进 AppTests。
// AppTests 是 UI 测试包，不能 `@testable import App`，所以 FoliaDirectoryScan.swift
// （不依赖 Capacitor）直接参与测试目标编译，模拟器 CI 才能单测扫描逻辑。
const S = {
    scanTestsFileRef: 'FA1300000000000000000001',
    scanTestsBuildFile: 'FA1300000000000000000002',
    scanSourceFileRef: 'FA1300000000000000000003',
    scanSourceBuildFile: 'FA1300000000000000000004',
};

if (!fs.existsSync(pbxPath)) {
    console.error(`[error] 找不到 ${pbxPath}，先执行 npx cap add ios`);
    process.exit(1);
}

fs.mkdirSync(testsDir, { recursive: true });
fs.writeFileSync(path.join(testsDir, 'PlaybackLyricTests.swift'), swiftTest(), 'utf8');

let pbx = fs.readFileSync(pbxPath, 'utf8').replaceAll('\r\n', '\n');
if (pbx.includes(T.testsTarget)) {
    console.log('[info] AppTests 目标已存在，跳过工程改写');
} else {
    pbx = after(pbx, '/* Begin PBXBuildFile section */', `\n\t\t${T.testBuildFile} /* PlaybackLyricTests.swift in Sources */ = {isa = PBXBuildFile; fileRef = ${T.testFileRef} /* PlaybackLyricTests.swift */; };`);
    pbx = after(pbx, '/* Begin PBXFileReference section */', `\n\t\t${T.testsProduct} /* AppTests.xctest */ = {isa = PBXFileReference; explicitFileType = wrapper.cfbundle; includeInIndex = 0; path = AppTests.xctest; sourceTree = BUILT_PRODUCTS_DIR; };\n\t\t${T.testFileRef} /* PlaybackLyricTests.swift */ = {isa = PBXFileReference; lastKnownFileType = sourcecode.swift; path = PlaybackLyricTests.swift; sourceTree = "<group>"; };`);
    pbx = after(pbx, '/* Begin PBXFrameworksBuildPhase section */', `\n\t\t${T.testsFramework} /* Frameworks */ = {\n\t\t\tisa = PBXFrameworksBuildPhase;\n\t\t\tbuildActionMask = 2147483647;\n\t\t\tfiles = (\n\t\t\t);\n\t\t\trunOnlyForDeploymentPostprocessing = 0;\n\t\t};`);
    pbx = after(pbx, '/* Begin PBXGroup section */', `\n\t\t${T.testsGroup} /* AppTests */ = {\n\t\t\tisa = PBXGroup;\n\t\t\tchildren = (\n\t\t\t\t${T.testFileRef} /* PlaybackLyricTests.swift */,\n\t\t\t);\n\t\t\tpath = AppTests;\n\t\t\tsourceTree = "<group>";\n\t\t};`);
    pbx = after(pbx, '\t\t\t\t504EC3061FED79650016851F /* App */,', `\n\t\t\t\t${T.testsGroup} /* AppTests */,`);
    pbx = after(pbx, '\t\t\t\t504EC3041FED79650016851F /* App.app */,', `\n\t\t\t\t${T.testsProduct} /* AppTests.xctest */,`);
    pbx = after(pbx, '/* Begin PBXNativeTarget section */', `\n\t\t${T.testsTarget} /* AppTests */ = {\n\t\t\tisa = PBXNativeTarget;\n\t\t\tbuildConfigurationList = ${T.configList} /* Build configuration list for PBXNativeTarget "AppTests" */;\n\t\t\tbuildPhases = (\n\t\t\t\t${T.testsSources} /* Sources */,\n\t\t\t\t${T.testsFramework} /* Frameworks */,\n\t\t\t\t${T.testsResources} /* Resources */,\n\t\t\t);\n\t\t\tbuildRules = (\n\t\t\t);\n\t\t\tdependencies = (\n\t\t\t\t${T.dependency} /* PBXTargetDependency */,\n\t\t\t);\n\t\t\tname = AppTests;\n\t\t\tproductName = AppTests;\n\t\t\tproductReference = ${T.testsProduct} /* AppTests.xctest */;\n\t\t\tproductType = "com.apple.product-type.bundle.ui-testing";\n\t\t};`);
    pbx = after(pbx, '\t\t\t\tTargetAttributes = {', `\n\t\t\t\t\t${T.testsTarget} = {\n\t\t\t\t\t\tCreatedOnToolsVersion = 15.4;\n\t\t\t\t\t\tTestTargetID = ${APP_TARGET};\n\t\t\t\t\t};`);
    pbx = after(pbx, '\t\t\t\t504EC3031FED79650016851F /* App */,', `\n\t\t\t\t${T.testsTarget} /* AppTests */,`);
    pbx = after(pbx, '/* End PBXResourcesBuildPhase section */', `\n\n/* Begin PBXContainerItemProxy section */\n\t\t${T.proxy} /* PBXContainerItemProxy */ = {\n\t\t\tisa = PBXContainerItemProxy;\n\t\t\tcontainerPortal = ${APP_PROJECT} /* Project object */;\n\t\t\tproxyType = 1;\n\t\t\tremoteGlobalIDString = ${APP_TARGET};\n\t\t\tremoteInfo = App;\n\t\t};\n/* End PBXContainerItemProxy section */\n\n/* Begin PBXTargetDependency section */\n\t\t${T.dependency} /* PBXTargetDependency */ = {\n\t\t\tisa = PBXTargetDependency;\n\t\t\ttarget = ${APP_TARGET} /* App */;\n\t\t\ttargetProxy = ${T.proxy} /* PBXContainerItemProxy */;\n\t\t};\n/* End PBXTargetDependency section */`);
    pbx = after(pbx, '/* Begin PBXSourcesBuildPhase section */', `\n\t\t${T.testsSources} /* Sources */ = {\n\t\t\tisa = PBXSourcesBuildPhase;\n\t\t\tbuildActionMask = 2147483647;\n\t\t\tfiles = (\n\t\t\t\t${T.testBuildFile} /* PlaybackLyricTests.swift in Sources */,\n\t\t\t);\n\t\t\trunOnlyForDeploymentPostprocessing = 0;\n\t\t};`);
    pbx = after(pbx, '/* Begin PBXResourcesBuildPhase section */', `\n\t\t${T.testsResources} /* Resources */ = {\n\t\t\tisa = PBXResourcesBuildPhase;\n\t\t\tbuildActionMask = 2147483647;\n\t\t\tfiles = (\n\t\t\t);\n\t\t\trunOnlyForDeploymentPostprocessing = 0;\n\t\t};`);
    pbx = after(pbx, '/* Begin XCBuildConfiguration section */', `\n\t\t${T.debugConfig} /* Debug */ = ${cfg('Debug')}\n\t\t${T.releaseConfig} /* Release */ = ${cfg('Release')}`);
    pbx = after(pbx, '/* Begin XCConfigurationList section */', `\n\t\t${T.configList} /* Build configuration list for PBXNativeTarget "AppTests" */ = {\n\t\t\tisa = XCConfigurationList;\n\t\t\tbuildConfigurations = (\n\t\t\t\t${T.debugConfig} /* Debug */,\n\t\t\t\t${T.releaseConfig} /* Release */,\n\t\t\t);\n\t\t\tdefaultConfigurationIsVisible = 0;\n\t\t\tdefaultConfigurationName = Release;\n\t\t};`);
    fs.writeFileSync(pbxPath, pbx, 'utf8');
    console.log(`[ok] 已写入 AppTests 目标: ${pbxPath}`);
}

// 整目录扫描的两条编译条目：目标已存在时也要补，可重复运行。
for (const required of [path.join(testsDir, 'DirectoryScanTests.swift'), path.join(repo, 'ios', 'App', 'App', 'FoliaDirectoryScan.swift')]) {
    if (!fs.existsSync(required)) throw new Error(`扫描测试缺少文件: ${required}`);
}
pbx = after(pbx, '/* Begin PBXBuildFile section */\n', `\t\t${S.scanTestsBuildFile} /* DirectoryScanTests.swift in Sources */ = {isa = PBXBuildFile; fileRef = ${S.scanTestsFileRef} /* DirectoryScanTests.swift */; };\n\t\t${S.scanSourceBuildFile} /* FoliaDirectoryScan.swift in Sources */ = {isa = PBXBuildFile; fileRef = ${S.scanSourceFileRef} /* FoliaDirectoryScan.swift */; };\n`);
pbx = after(pbx, '/* Begin PBXFileReference section */\n', `\t\t${S.scanTestsFileRef} /* DirectoryScanTests.swift */ = {isa = PBXFileReference; lastKnownFileType = sourcecode.swift; path = DirectoryScanTests.swift; sourceTree = "<group>"; };\n\t\t${S.scanSourceFileRef} /* FoliaDirectoryScan.swift */ = {isa = PBXFileReference; lastKnownFileType = sourcecode.swift; path = "../App/FoliaDirectoryScan.swift"; sourceTree = "<group>"; };\n`);
pbx = after(pbx, `\t\t\t\t${T.testFileRef} /* PlaybackLyricTests.swift */,\n`, `\t\t\t\t${S.scanTestsFileRef} /* DirectoryScanTests.swift */,\n\t\t\t\t${S.scanSourceFileRef} /* FoliaDirectoryScan.swift */,\n`);
pbx = after(pbx, `\t\t\t\t${T.testBuildFile} /* PlaybackLyricTests.swift in Sources */,\n`, `\t\t\t\t${S.scanTestsBuildFile} /* DirectoryScanTests.swift in Sources */,\n\t\t\t\t${S.scanSourceBuildFile} /* FoliaDirectoryScan.swift in Sources */,\n`);

for (const { name, ref, build, source } of [
    { name: 'FoliaDiagnostics.swift', ref: 'FA130000000000000000000F', build: 'FA1300000000000000000010', source: '../App/' },
    { name: 'DiagnosticLogTests.swift', ref: 'FA1300000000000000000011', build: 'FA1300000000000000000012' },
    { name: 'NowPlayingProgressTests.swift', ref: 'FA1300000000000000000005', build: 'FA1300000000000000000006' },
    { name: 'FoliaNowPlayingProgress.swift', ref: 'FA1300000000000000000007', build: 'FA1300000000000000000008', source: '../App/' },
    { name: 'FoliaWebPackage.swift', ref: 'FA1300000000000000000009', build: 'FA130000000000000000000A', source: '../App/' },
    { name: 'WebPackageTests.swift', ref: 'FA130000000000000000000B', build: 'FA130000000000000000000C' },
    { name: 'FoliaNativePlayback.swift', ref: 'FA130000000000000000000D', build: 'FA130000000000000000000E', source: '../App/' },
]) {
    if (!fs.existsSync(path.join(testsDir, source ?? '', name))) throw new Error(`测试缺少文件: ${name}`);
    pbx = after(pbx, '/* Begin PBXBuildFile section */\n',
        `\t\t${build} /* ${name} in Sources */ = {isa = PBXBuildFile; fileRef = ${ref} /* ${name} */; };\n`);
    pbx = after(pbx, '/* Begin PBXFileReference section */\n',
        `\t\t${ref} /* ${name} */ = {isa = PBXFileReference; lastKnownFileType = sourcecode.swift; path = "${source ?? ''}${name}"; sourceTree = "<group>"; };\n`);
    pbx = after(pbx, `\t\t\t\t${T.testFileRef} /* PlaybackLyricTests.swift */,\n`, `\t\t\t\t${ref} /* ${name} */,\n`);
    pbx = after(pbx, `\t\t\t\t${T.testBuildFile} /* PlaybackLyricTests.swift in Sources */,\n`, `\t\t\t\t${build} /* ${name} in Sources */,\n`);
}
fs.writeFileSync(pbxPath, pbx, 'utf8');
console.log('[ok] AppTests 已接入目录扫描、锁屏进度和签名资源包测试');

fs.mkdirSync(schemeDir, { recursive: true });
fs.writeFileSync(path.join(schemeDir, 'App.xcscheme'), scheme(), 'utf8');
console.log(`[ok] 共享 scheme: ${path.join(schemeDir, 'App.xcscheme')}`);

validate(fs.readFileSync(pbxPath, 'utf8'));

function cfg(name) {
    return `{
			isa = XCBuildConfiguration;
			buildSettings = {
				CODE_SIGN_STYLE = Manual;
				CODE_SIGN_IDENTITY = "-";
				DEVELOPMENT_TEAM = "";
				GENERATE_INFOPLIST_FILE = YES;
				IPHONEOS_DEPLOYMENT_TARGET = 16.0;
				PRODUCT_BUNDLE_IDENTIFIER = top.izuna.folia.ios.tests;
				PRODUCT_NAME = "$(TARGET_NAME)";
				SWIFT_VERSION = 5.0;
				TARGETED_DEVICE_FAMILY = "1,2";
				TEST_TARGET_NAME = App;
			};
			name = ${name};
		};`;
}

function after(text, anchor, addition) {
    const at = text.indexOf(anchor);
    if (at === -1) throw new Error(`pbxproj 里找不到锚点: ${JSON.stringify(anchor.slice(0, 60))}`);
    const end = at + anchor.length;
    if (text.includes(addition)) return text;
    return text.slice(0, end) + addition + text.slice(end);
}

function validate(text) {
    // 粗粒度自检：括号配平、对象 id 唯一、被引用的 id 都存在。
    let depth = 0;
    for (const ch of text) {
        if (ch === '{') depth += 1;
        else if (ch === '}') depth -= 1;
        if (depth < 0) throw new Error('pbxproj 括号不配平');
    }
    if (depth !== 0) throw new Error('pbxproj 括号不配平');
    const objRe = /^\t\t([0-9A-F]{24})(?: \/\*[^*]*\*\/)? = \{/gm;
    const defined = new Set();
    const listed = [];
    for (const m of text.matchAll(objRe)) {
        defined.add(m[1]);
        listed.push(m[1]);
    }
    if (new Set(listed).size !== listed.length) throw new Error('pbxproj 存在重复对象 id');
    const refs = new Set();
    for (const m of text.matchAll(/(?:fileRef|target|targetProxy|package|productRef|remoteGlobalIDString|containerPortal|buildConfigurationList|mainGroup|productRefGroup) = ([0-9A-F]{24})/g)) refs.add(m[1]);
    for (const m of text.matchAll(/isa = PBXNativeTarget;[\s\S]*?buildPhases = \(([\s\S]*?)\);/g)) {
        for (const r of m[1].matchAll(/([0-9A-F]{24})/g)) refs.add(r[1]);
    }
    for (const m of text.matchAll(/isa = XCConfigurationList;[\s\S]*?buildConfigurations = \(([\s\S]*?)\);/g)) {
        for (const r of m[1].matchAll(/([0-9A-F]{24})/g)) refs.add(r[1]);
    }
    const missing = [...refs].filter((id) => !defined.has(id));
    if (missing.length) throw new Error(`pbxproj 引用了未定义的对象: ${missing.join(', ')}`);
    console.log(`[ok] pbxproj 自检通过（定义 ${defined.size} 个对象，引用 ${refs.size} 个）`);
}

function swiftTest() {
    return `import XCTest

/// 第三步验收：在模拟器里跑 HANDOFF 第二步的四项操作（1 倍速、偏移 0 ms）。
/// WKWebView 未必把 HTML id 透成 accessibilityIdentifier，所以每个控件都同时
/// 按 identifier 和调试台上的可见中文标签查找。
final class PlaybackLyricTests: XCTestCase {

    private let app = XCUIApplication()
    private var currentTest = "播放四项"

    private let buttonLabels = [
        "debug-play": "播放测试曲",
        "debug-pause": "暂停",
        "debug-resume": "恢复",
        "debug-seek-2": "拖到2秒",
        "debug-seek-10": "拖到10秒",
        "debug-seek-18": "拖到18秒",
        "debug-import": "导入测试曲到曲库",
        "debug-library": "读曲库",
        "debug-import-play": "播放导入曲",
        "debug-audio": "启动系统音频",
        "debug-remote-pause": "模拟锁屏暂停",
        "debug-remote-seek": "模拟锁屏拖到10秒",
        "debug-lockinfo": "读锁屏信息",
    ]

    override func setUp() {
        super.setUp()
        continueAfterFailure = false
        app.launch()
    }

    override func tearDown() {
        writeEvidence()
        app.terminate()
        super.tearDown()
    }

    func testFourPlaybackOperationsSyncLyrics() throws {
        currentTest = "播放四项"
        let orientation = applyOrientation()

        // 调试台出现即说明包内 Web 资产已加载、启动弹窗已被跳过。
        let play = button("debug-play")
        XCTAssertTrue(play.waitForExistence(timeout: 90),
                      "90 秒内没有出现「播放测试曲」，说明 Web 包未加载或被弹窗挡住")

        // 计时判定全部在页面里做（200ms 采样）并写成持久读数：模拟器里每次控件查询要
        // 0.5 秒以上，Swift 追 0.6 秒的时间窗必然漏窗（iPad 横屏上一版就是这么超时的）。
        XCTAssertTrue(tapUntilState("debug-play", "paused=0", timeout: 25),
                      "点了「播放测试曲」但 debug-state 始终没有 paused=0，测试曲没播起来")

        // 操作 1：顺播，调试台自动记录 2 / 10 / 18 秒三个检查点的歌词行。
        let checkpoints = try waitForReadout("debug-checkpoints", "检查点 结果:", ["起点", "中段", "终段"], timeout: 90)
        record("顺播2/10/18秒", checkpoints)

        // 操作 2：拖到 10 秒，应命中中段。
        tapOp("debug-seek-10", readoutId: "debug-op-forward", readoutLabel: "拖到10秒")
        let forward = try waitForReadout("debug-op-forward", "拖到10秒 结果:", ["中段"], timeout: 45)
        record("拖到10秒", forward)

        // 操作 3：暂停 5 秒，位置和歌词行都不变。
        tapOp("debug-pause", readoutId: "debug-op-pause", readoutLabel: "暂停5秒")
        let held = try waitForReadout("debug-op-pause", "暂停5秒 结果:", ["保持", "中段"], timeout: 45)
        record("暂停5秒保持", held)
        screenshot(named: "stage-pause-\\(orientation)")

        // 操作 4：恢复并拖到 18 秒，应命中终段。
        XCTAssertTrue(tapUntilState("debug-resume", "paused=0", timeout: 15),
                      "点了「恢复」但 debug-state 没有 paused=0，没续播")
        tapOp("debug-seek-18", readoutId: "debug-op-back18", readoutLabel: "拖到18秒")
        let back18 = try waitForReadout("debug-op-back18", "拖到18秒 结果:", ["终段"], timeout: 45)
        record("恢复后拖到18秒", back18)

        // 操作 5：拖回 2 秒，应回到起点。
        tapOp("debug-seek-2", readoutId: "debug-op-back2", readoutLabel: "拖回2秒")
        let back2 = try waitForReadout("debug-op-back2", "拖回2秒 结果:", ["起点"], timeout: 45)
        record("拖回2秒", back2)

        screenshot(named: "stage-\\(orientation)")

        let verdict = verdictText()
        log("最终结论 \\(verdict) | 设备 \\(UIDevice.current.name) | 方向 \\(orientation)")
        XCTAssertTrue(verdict.contains("PASS"), "调试台结论不含 PASS: \\(verdict)")
    }

    /// 导入链路 + 重启续播（HANDOFF 第一步：导入、播放、关闭并重开后仍可播）。
    func testImportedTrackSurvivesRelaunch() throws {
        currentTest = "导入续播"
        let orientation = applyOrientation()
        XCTAssertTrue(button("debug-import").waitForExistence(timeout: 90),
                      "90 秒内没有出现「导入测试曲到曲库」，说明调试台或原生插件没就绪")

        // 导入内置测试曲：CI 里没法操作 UIDocumentPicker，所以走原生 importFixture，
        // 它把包内音频与配套歌词拷进 Documents/FoliaLibrary，再由打过的 importFolder
        // 分支写成曲库记录（稳定 ID + 相对路径）。
        tapOp("debug-import", readoutId: "debug-op-import", readoutLabel: "导入")
        let imported = try waitForReadout("debug-op-import", "导入 结果:", ["m2-sync.wav", "ref="], ["未达成", "未完成"], timeout: 90)
        record("导入测试曲", imported)

        // 曲库：原生沙盒与 IndexedDB 都要看得到这首歌，配套歌词也必须在。
        tapOp("debug-library", readoutId: "debug-op-library", readoutLabel: "曲库")
        let library = try waitForReadout("debug-op-library", "曲库 结果:", ["首", "歌词=有"], ["未达成", "未完成"], timeout: 60)
        record("读曲库", library)

        // 播放导入曲：音频是原生字节 → Blob URL，歌词是配套 .lrc。
        tapOp("debug-import-play", readoutId: "debug-op-importplay", readoutLabel: "导入曲播放")
        let play = try waitForReadout("debug-op-importplay", "导入曲播放 结果:", ["起点", "backend=AVPlayer"], ["未达成", "未完成"], timeout: 90)
        record("播放导入曲", play)
        screenshot(named: "stage-import-\\(orientation)")

        // 关闭再打开：曲库记录与播放必须还在，这是第一步的验收口径。
        app.terminate()
        Thread.sleep(forTimeInterval: 1.5)
        app.launch()
        XCTAssertTrue(button("debug-library").waitForExistence(timeout: 90), "重启后 90 秒内调试台没回来")
        tapOp("debug-library", readoutId: "debug-op-library", readoutLabel: "曲库")
        let libraryAgain = try waitForReadout("debug-op-library", "曲库 结果:", ["首", "歌词=有"], ["未达成", "未完成"], timeout: 60)
        record("重启后读曲库", libraryAgain)
        tapOp("debug-import-play", readoutId: "debug-op-importplay", readoutLabel: "导入曲播放")
        let playAgain = try waitForReadout("debug-op-importplay", "导入曲播放 结果:", ["起点", "backend=AVPlayer"], ["未达成", "未完成"], timeout: 90)
        record("重启后播放导入曲", playAgain)
        screenshot(named: "stage-relaunch-\\(orientation)")
        log("导入验收 PASS | 设备 \\(UIDevice.current.name) | 方向 \\(orientation) | \\(libraryAgain) | \\(playAgain)")
    }

    /// 系统音频（HANDOFF「系统音频」）：后台音频会话、锁屏信息、遥控命令。
    /// 模拟器点不到控制中心和锁屏，所以命令由原生 FoliaAudio.simulateCommand 发出——
    /// 它与真实 MPRemoteCommandCenter 共用 AVPlayer，页面从原生时钟取样。
    func testLockScreenMediaControls() throws {
        currentTest = "系统音频"
        let orientation = applyOrientation()
        tapOp("debug-import", readoutId: "debug-op-import", readoutLabel: "导入")
        _ = try waitForReadout("debug-op-import", "导入 结果:", ["歌词=有"], ["未达成", "未完成"], timeout: 75)
        tapOp("debug-import-play", readoutId: "debug-op-importplay", readoutLabel: "导入曲播放")
        _ = try waitForReadout("debug-op-importplay", "导入曲播放 结果:", ["起点", "backend=AVPlayer"], ["未达成", "未完成"], timeout: 90)

        // 后台音频会话 + 遥控命令注册 + Info.plist 的 UIBackgroundModes。
        tapOp("debug-audio", readoutId: "debug-op-audio", readoutLabel: "系统音频")
        let session = try waitForReadout(
            "debug-op-audio",
            "系统音频 结果:",
            ["category=playback", "active=true", "commands=true", "background=[\\"audio\\"]", "bridge=已装"],
            ["等待中", "未完成"],
            timeout: 40
        )
        record("启动系统音频", session)

        // 遥控暂停必须停住 AVPlayer 的时钟。
        tapOp("debug-remote-pause", readoutId: "debug-op-remote", readoutLabel: "遥控")
        let remotePause = try waitForReadout("debug-op-remote", "遥控 结果:", ["已生效暂停", "paused=1"], ["等待中", "未达成", "未完成"], timeout: 25)
        record("遥控暂停", remotePause)

        XCTAssertTrue(tapUntilState("debug-resume", "paused=0", timeout: 15), "点了「恢复」但 debug-state 没有 paused=0，没续播")

        // 遥控拖动：命令带 positionTime，落到中段。
        tapOp("debug-remote-seek", readoutId: "debug-op-remote", readoutLabel: "遥控")
        let remoteSeek = try waitForReadout("debug-op-remote", "遥控 结果:", ["已生效拖到10秒"], ["等待中", "未达成", "未完成"], timeout: 25)
        record("遥控拖动", remoteSeek)

        // 锁屏信息来自 AVPlayer，核对标题、位置和速率。
        tapOp("debug-lockinfo", readoutId: "debug-op-lockinfo", readoutLabel: "锁屏信息")
        let nowPlaying = try waitForReadout("debug-op-lockinfo", "锁屏信息 结果:", ["title=", "elapsed=", "rate="], ["等待中", "未完成"], timeout: 25)
        record("锁屏信息", nowPlaying)
        screenshot(named: "stage-audio-\\(orientation)")

        log("系统音频验收 | 方向 \\(orientation) | \\(session) | \\(remotePause) | \\(remoteSeek) | \\(nowPlaying)")
        XCTAssert(session.contains("commands=true"), "遥控命令没装进 MPRemoteCommandCenter: \\(session)")
        XCTAssert(remotePause.contains("paused=1"), "遥控暂停没落到音轨: \\(remotePause)")
        XCTAssert(remoteSeek.contains("中段"), "遥控拖动没落到中段歌词: \\(remoteSeek)")
    }

    /// xcodebuild 步骤的环境变量不会透传进模拟器里的测试进程（实测两台都读到空），
    /// 所以方向按设备 idiom 判定：iPhone 竖屏、iPad 横屏；FOLIA_ORIENT 仅在能读到时覆盖。
    private func applyOrientation() -> String {
        let fromEnv = ProcessInfo.processInfo.environment["FOLIA_ORIENT"] ?? ""
        let orientation = !fromEnv.isEmpty
            ? fromEnv
            : (UIDevice.current.userInterfaceIdiom == .pad ? "landscape" : "portrait")
        log("生效方向 \\(orientation)（FOLIA_ORIENT=\\(fromEnv.isEmpty ? "空" : fromEnv)）")
        XCUIDevice.shared.orientation = orientation == "landscape" ? .landscapeLeft : .portrait
        Self.lastOrientation = orientation
        return orientation
    }

    // MARK: - 调试台读取

    private func button(_ name: String) -> XCUIElement {
        return element(name, label: buttonLabels[name] ?? name)
    }

    /// 点一次按钮并确认页面收到：该操作的读数必须离开挂载时的占位文本。
    /// 上一版 iPhone 把「拖到18秒」点成了上一行的「拖到10秒」（面板每 200ms 改写文本，
    /// 查到的按钮矩形过期；syslog 里只有 seek 10，从未出现 seek 18），
    /// 所以每次点击都要先验真伪，没收到就重试。
    private func tapOp(_ name: String, readoutId: String, readoutLabel: String) {
        let placeholder = "\\(readoutLabel) 结果: 等待中"
        for attempt in 1...3 {
            button(name).tap()
            let deadline = Date().addingTimeInterval(4)
            while Date() < deadline {
                let text = readout(readoutId, NSPredicate(format: "label BEGINSWITH %@", "\\(readoutLabel) 结果:"))
                if !text.isEmpty && text != placeholder { return }
                Thread.sleep(forTimeInterval: 0.2)
            }
            log("\\(name) 第 \\(attempt) 次点击没被页面接收，重试")
        }
    }

    /// 点一次按钮并确认 debug-state 出现期望片段（恢复播放看 paused=0）。
    @discardableResult
    private func tapUntilState(_ name: String, _ want: String, timeout: TimeInterval) -> Bool {
        for attempt in 1...3 {
            button(name).tap()
            let deadline = Date().addingTimeInterval(timeout)
            while Date() < deadline {
                if stateText().contains(want) { return true }
                Thread.sleep(forTimeInterval: 0.2)
            }
            log("\\(name) 第 \\(attempt) 次点击后读数里没有 \\(want)")
        }
        return false
    }

    private func element(_ identifier: String, label: String) -> XCUIElement {
        let any = app.descendants(matching: .any)
        let byId = any.matching(identifier: identifier)
        if byId.count > 0 { return byId.firstMatch }
        return any.matching(NSPredicate(format: "label == %@", label)).firstMatch
    }

    /// 调试台读数：优先 identifier，其次按内容特征找（WKWebView 常常只暴露 label）。
    private func readout(_ identifier: String, _ predicate: NSPredicate) -> String {
        let any = app.descendants(matching: .any)
        let byId = any.matching(identifier: identifier)
        if byId.count > 0 {
            let text = value(of: byId.firstMatch)
            if !text.isEmpty { return text }
        }
        let byLabel = any.matching(predicate)
        return byLabel.count > 0 ? value(of: byLabel.firstMatch) : ""
    }

    private func stateText() -> String {
        return readout("debug-state", NSPredicate(format: "label BEGINSWITH %@", "t="))
    }

    private func verdictText() -> String {
        return readout("debug-result", NSPredicate(format: "label == %@ OR label BEGINSWITH %@", "PASS", "FAIL"))
    }

    private func lineText() -> String {
        return readout("debug-line", NSPredicate(format: "label CONTAINS %@", " / "))
    }

    private func value(of el: XCUIElement) -> String {
        let label = el.label
        if !label.isEmpty { return label }
        return (el.value as? String) ?? ""
    }

    // MARK: - 证据

    private func log(_ line: String) {
        // NSLog 会进 xcodebuild 的标准输出，也就是 test-<label>.log，
        // 因此每条读数天然成为 CI 证据。
        NSLog("FOLIA-EVIDENCE %@", line)
    }

    private static var allRecords: [[String: String]] = []
    private static var lastOrientation = "portrait"

    private func record(_ op: String, _ detail: String) {
        let state = stateText()
        let line = lineText()
        // 每个测试方法是新的实例，静态累加才能让两个用例的证据都留在同一份 ops.json 里。
        Self.allRecords.append(["op": op, "detail": detail, "state": state, "line": line, "test": currentTest])
        log("\\(op) | \\(detail) | \\(state) | \\(line)")
    }

    private func evidenceDir() -> String? {
        // CI 里工作区路径在模拟器沙箱之外，测试进程写不进去；退回到应用自己的
        // Documents，CI 再用 simctl get_app_container 把文件拷回工作区。
        let env = ProcessInfo.processInfo.environment["FOLIA_EVIDENCE_DIR"] ?? ""
        if !env.isEmpty, FileManager.default.isWritableFile(atPath: env) { return env }
        return FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first?.path
    }

    private func writeEvidence() {
        guard let dir = evidenceDir() else { return }
        try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
        let payload: [String: Any] = [
            "device": UIDevice.current.name,
            "orientation": Self.lastOrientation,
            "records": Self.allRecords,
            "final": verdictText(),
        ]
        if let data = try? JSONSerialization.data(withJSONObject: payload, options: [.prettyPrinted]) {
            try? data.write(to: URL(fileURLWithPath: dir).appendingPathComponent("ops.json"))
        }
    }

    /// 等一条持久读数出现并包含全部关键词、且不含排除词。判定在页面里完成，这里只等结果，
    /// 所以每次查询耗时 0.5 秒也无所谓——不存在“漏过 0.6 秒时间窗”的问题。
    private func waitForReadout(_ identifier: String, _ prefix: String, _ mustContain: [String],
                                _ forbidden: [String] = [], timeout: TimeInterval) throws -> String {
        let deadline = Date().addingTimeInterval(timeout)
        var last = ""
        while Date() < deadline {
            last = readout(identifier, NSPredicate(format: "label CONTAINS %@", prefix))
            let hit = !last.isEmpty && mustContain.allSatisfy { last.contains($0) } && !forbidden.contains { last.contains($0) }
            if hit { return last }
            Thread.sleep(forTimeInterval: 0.3)
        }
        throw NSError(domain: "folia", code: 2, userInfo: [
            NSLocalizedDescriptionKey: "\\(prefix) 在 \\(Int(timeout)) 秒内没达成 \\(mustContain.joined(separator: "/"))，最后读数: \\(last.isEmpty ? "(空)" : last)"
        ])
    }

    private func screenshot(named name: String) {
        let shot = XCUIScreen.main.screenshot()
        // 截图同时挂进 .xcresult，工作区写不进去时证据也不会丢。
        let attachment = XCTAttachment(screenshot: shot)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
        guard let dir = evidenceDir() else { return }
        try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
        let url = URL(fileURLWithPath: dir).appendingPathComponent("\\(name).png")
        try? shot.pngRepresentation.write(to: url)
    }
}
`;
}

function scheme() {
    return `<?xml version="1.0" encoding="UTF-8"?>
<Scheme
   LastUpgradeVersion = "1540"
   version = "1.3">
   <BuildAction
      parallelizeBuildables = "YES"
      buildImplicitDependencies = "YES">
      <BuildActionEntries>
         <BuildActionEntry
            buildForTesting = "YES"
            buildForRunning = "YES"
            buildForProfiling = "YES"
            buildForArchiving = "YES"
            buildForAnalyzing = "YES">
            <BuildableReference
               BuildableIdentifier = "primary"
               BlueprintIdentifier = "${APP_TARGET}"
               BuildableName = "App.app"
               BlueprintName = "App"
               ReferencedContainer = "container:App.xcodeproj">
            </BuildableReference>
         </BuildActionEntry>
      </BuildActionEntries>
   </BuildAction>
   <TestAction
      buildConfiguration = "Debug"
      selectedDebuggerIdentifier = "Xcode.DebuggerFoundation.Debugger.LLDB"
      selectedLauncherIdentifier = "Xcode.DebuggerFoundation.Launcher.LLDB"
      shouldUseLaunchSchemeArgsEnv = "YES">
      <Testables>
         <TestableReference
            skipped = "NO">
            <BuildableReference
               BuildableIdentifier = "primary"
               BlueprintIdentifier = "${T.testsTarget}"
               BuildableName = "AppTests.xctest"
               BlueprintName = "AppTests"
               ReferencedContainer = "container:App.xcodeproj">
            </BuildableReference>
         </TestableReference>
      </Testables>
      <MacroExpansion>
         <BuildableReference
            BuildableIdentifier = "primary"
            BlueprintIdentifier = "${APP_TARGET}"
            BuildableName = "App.app"
            BlueprintName = "App"
            ReferencedContainer = "container:App.xcodeproj">
         </BuildableReference>
      </MacroExpansion>
   </TestAction>
   <LaunchAction
      buildConfiguration = "Debug"
      selectedDebuggerIdentifier = "Xcode.DebuggerFoundation.Debugger.LLDB"
      selectedLauncherIdentifier = "Xcode.DebuggerFoundation.Launcher.LLDB"
      launchStyle = "0"
      useCustomWorkingDirectory = "NO"
      ignoresPersistentStateOnLaunch = "NO"
      debugDocumentVersioning = "YES"
      debugServiceExtension = "internal"
      allowLocationSimulation = "YES">
      <BuildableProductRunnable
         runnableDebuggingMode = "0">
         <BuildableReference
            BuildableIdentifier = "primary"
            BlueprintIdentifier = "${APP_TARGET}"
            BuildableName = "App.app"
            BlueprintName = "App"
            ReferencedContainer = "container:App.xcodeproj">
         </BuildableReference>
      </BuildableProductRunnable>
   </LaunchAction>
   <ProfileAction
      buildConfiguration = "Release"
      shouldUseLaunchSchemeArgsEnv = "YES"
      savedToolIdentifier = ""
      useCustomWorkingDirectory = "NO"
      debugDocumentVersioning = "YES">
      <BuildableProductRunnable
         runnableDebuggingMode = "0">
         <BuildableReference
            BuildableIdentifier = "primary"
            BlueprintIdentifier = "${APP_TARGET}"
            BuildableName = "App.app"
            BlueprintName = "App"
            ReferencedContainer = "container:App.xcodeproj">
         </BuildableReference>
      </BuildableProductRunnable>
   </ProfileAction>
   <AnalyzeAction
      buildConfiguration = "Debug">
   </AnalyzeAction>
   <ArchiveAction
      buildConfiguration = "Release"
      revealArchiveInOrganizer = "YES">
   </ArchiveAction>
</Scheme>
`;
}
