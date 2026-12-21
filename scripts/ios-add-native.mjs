// 把应用自带的原生 Swift 源文件接进 App 目标的编译列表。
//
// Capacitor 生成的工程用的是传统 PBXFileReference 分组（不是 Xcode 16 的文件系统同步组），
// 所以新增 .swift 必须写进 project.pbxproj，否则不参与编译。
// 可重复运行：cap add ios 重新生成模板后，再跑一次即可。
// 用法: node scripts/ios-add-native.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pbxPath = path.join(repo, 'ios', 'App', 'App.xcodeproj', 'project.pbxproj');

// App 目标与工程对象 id（与 scripts/ios-add-tests.mjs 用的是同一套模板 id）。
const APP_TARGET = '504EC3031FED79650016851F';
const APP_SOURCES_PHASE = '504EC3001FED79650016851F';
const APP_GROUP = '504EC3061FED79650016851F';

// 新文件：文件名 →（文件引用 id，编译文件 id）
const FILES = [
    { name: 'FoliaDiagnostics.swift', ref: 'FA120000000000000000000F', build: 'FA1200000000000000000010' },
    { name: 'FoliaWebPackage.swift', ref: 'FA120000000000000000000D', build: 'FA120000000000000000000E' },
    { name: 'FoliaLocal.swift', ref: 'FA1200000000000000000001', build: 'FA1200000000000000000002' },
    { name: 'FoliaBridgeViewController.swift', ref: 'FA1200000000000000000003', build: 'FA1200000000000000000004' },
    { name: 'FoliaAudio.swift', ref: 'FA1200000000000000000005', build: 'FA1200000000000000000006' },
    { name: 'FoliaDirectoryScan.swift', ref: 'FA1200000000000000000007', build: 'FA1200000000000000000008' },
    { name: 'FoliaNativePlayback.swift', ref: 'FA1200000000000000000009', build: 'FA120000000000000000000A' },
    { name: 'FoliaNowPlayingProgress.swift', ref: 'FA120000000000000000000B', build: 'FA120000000000000000000C' },
];

if (!fs.existsSync(pbxPath)) throw new Error(`找不到工程文件: ${pbxPath}`);
for (const file of FILES) {
    const source = path.join(repo, 'ios', 'App', 'App', file.name);
    if (!fs.existsSync(source)) throw new Error(`找不到源文件: ${source}`);
}

let text = fs.readFileSync(pbxPath, 'utf8').replaceAll('\r\n', '\n');
const changed = [];

// 1) PBXBuildFile 段
const buildAnchor = '/* Begin PBXBuildFile section */\n';
for (const file of FILES) {
    const line = `\t\t${file.build} /* ${file.name} in Sources */ = {isa = PBXBuildFile; fileRef = ${file.ref} /* ${file.name} */; };\n`;
    const before = text;
    text = after(text, buildAnchor, line);
    if (text !== before) changed.push(`PBXBuildFile: ${file.name}`);
}

// 2) PBXFileReference 段
const fileRefAnchor = '/* Begin PBXFileReference section */\n';
for (const file of FILES) {
    const line = `\t\t${file.ref} /* ${file.name} */ = {isa = PBXFileReference; lastKnownFileType = sourcecode.swift; path = ${file.name}; sourceTree = "<group>"; };\n`;
    const before = text;
    text = after(text, fileRefAnchor, line);
    if (text !== before) changed.push(`PBXFileReference: ${file.name}`);
}

// 3) App 分组 children
const groupAnchor = `\t\t${APP_GROUP} /* App */ = {\n\t\t\tisa = PBXGroup;\n\t\t\tchildren = (\n`;
for (const file of FILES) {
    const line = `\t\t\t\t${file.ref} /* ${file.name} */,\n`;
    const before = text;
    text = after(text, groupAnchor, line);
    if (text !== before) changed.push(`App 分组: ${file.name}`);
}

// 4) App 目标 Sources 编译列表
const sourcesAnchor = `\t\t${APP_SOURCES_PHASE} /* Sources */ = {\n\t\t\tisa = PBXSourcesBuildPhase;\n\t\t\tbuildActionMask = 2147483647;\n\t\t\tfiles = (\n`;
for (const file of FILES) {
    const line = `\t\t\t\t${file.build} /* ${file.name} in Sources */,\n`;
    const before = text;
    text = after(text, sourcesAnchor, line);
    if (text !== before) changed.push(`Sources 编译列表: ${file.name}`);
}

// App 目标必须真的引用了那个 Sources 阶段，否则写进去也不编译。
const targetRe = new RegExp(`\\t\\t${APP_TARGET} /\\* App \\*/ = \\{[\\s\\S]*?buildPhases = \\(([\\s\\S]*?)\\);`);
const targetMatch = text.match(targetRe);
if (!targetMatch) throw new Error(`工程里找不到 App 目标 ${APP_TARGET}`);
if (!targetMatch[1].includes(APP_SOURCES_PHASE)) throw new Error(`App 目标的 buildPhases 里没有 Sources 阶段 ${APP_SOURCES_PHASE}`);

validate(text);
if (changed.length) {
    fs.writeFileSync(pbxPath, text, 'utf8');
    console.log(`[ok] 已接入 ${changed.length} 处工程条目`);
    for (const c of changed) console.log(`     + ${c}`);
} else {
    console.log('[info] 原生源文件已在工程里，跳过改写');
}
console.log(`[info] App 目标编译的原生文件: ${[...text.matchAll(/([0-9A-F]{24}) \/\* (.+\.swift) in Sources \*\//g)].filter((m) => m[1] !== 'FA1100000000000000000008').map((m) => m[2]).join(', ')}`);

function after(content, anchor, addition) {
    // 同一行已经在工程里就什么都不做（可重复运行）。
    if (content.includes(addition.trim())) return content;
    const at = content.indexOf(anchor);
    if (at === -1) throw new Error(`pbxproj 里找不到锚点: ${JSON.stringify(anchor.slice(0, 60))}`);
    const end = at + anchor.length;
    return content.slice(0, end) + addition + content.slice(end);
}

function validate(content) {
    // 粗粒度自检：括号配平、对象 id 唯一、被引用的 id 都存在。
    let depth = 0;
    for (const ch of content) {
        if (ch === '{') depth += 1;
        else if (ch === '}') depth -= 1;
        if (depth < 0) throw new Error('pbxproj 括号不配平');
    }
    if (depth !== 0) throw new Error('pbxproj 括号不配平');
    const objRe = /^\t\t([0-9A-F]{24})(?: \/\*[^*]*\*\/)? = \{/gm;
    const defined = new Set();
    const listed = [];
    for (const m of content.matchAll(objRe)) {
        defined.add(m[1]);
        listed.push(m[1]);
    }
    if (new Set(listed).size !== listed.length) throw new Error('pbxproj 存在重复对象 id');
    const refs = new Set();
    for (const m of content.matchAll(/(?:fileRef|target|targetProxy|package|productRef|remoteGlobalIDString|containerPortal|buildConfigurationList|mainGroup|productRefGroup) = ([0-9A-F]{24})/g)) refs.add(m[1]);
    for (const m of content.matchAll(/isa = PBXNativeTarget;[\s\S]*?buildPhases = \(([\s\S]*?)\);/g)) {
        for (const r of m[1].matchAll(/([0-9A-F]{24})/g)) refs.add(r[1]);
    }
    for (const m of content.matchAll(/isa = XCConfigurationList;[\s\S]*?buildConfigurations = \(([\s\S]*?)\);/g)) {
        for (const r of m[1].matchAll(/([0-9A-F]{24})/g)) refs.add(r[1]);
    }
    const missing = [...refs].filter((id) => !defined.has(id));
    if (missing.length) throw new Error(`pbxproj 引用了未定义的对象: ${missing.join(', ')}`);
    console.log(`[ok] pbxproj 自检通过（定义 ${defined.size} 个对象，引用 ${refs.size} 个）`);
}
