// The panel only exists inside the WebView, so a WebView that never starts
// leaves an empty panel with nothing to tell why (WebView2 on Windows, whose
// runtime Photoshop's installer provides). The host page does not depend on it:
// it says so there, with the cause when Photoshop's own log names it.
//
// Ported from TypeR 3.0.5 (docs/uxp-webview-refused.md there), without its
// second renderer and its repair of Photoshop's DLL.

const PLUGIN_NAME = "LabelPlus-Nondum";
const ISSUES_URL = "https://github.com/Dryiceee/LabelPlus-Nondum/issues";

// A cold WebView can take this long to answer: Photoshop 27.7 starts its
// WebView much more slowly than earlier versions
const PANEL_START_LIMIT_MS = 30000;

// The notice's language: Chinese, or English for any other Photoshop
const noticeLanguage = (locale) => (/^zh/i.test(String(locale || "")) ? "zh" : "en");

// Where Adobe's installer and Microsoft's put the WebView2 runtime (per machine)
const WINDOWS_WEBVIEW_FOLDERS = [
  "C:\\Program Files\\Common Files\\Adobe\\Microsoft\\EdgeWebView",
  "C:\\Program Files (x86)\\Microsoft\\EdgeWebView\\Application",
];

// Microsoft's installer also puts it in the profile when it runs without
// administrator rights
function windowsWebViewFolders(homedir) {
  const folders = WINDOWS_WEBVIEW_FOLDERS.slice();
  if (homedir) folders.push(String(homedir).replace(/[\\/]+$/, "") + "\\AppData\\Local\\Microsoft\\EdgeWebView\\Application");
  return folders;
}

// Microsoft's download page of the Evergreen WebView2 runtime
const WEBVIEW2_DOWNLOAD_URL = "https://developer.microsoft.com/microsoft-edge/webview2/";

// What each folder holds: Microsoft's keep one folder per version, Adobe's
// copy has the runtime's files directly inside (msedgewebview2.exe)
async function readWebViewFolders(readFolder, folders = WINDOWS_WEBVIEW_FOLDERS) {
  const lines = [];
  for (const folder of folders) {
    let content = "missing";
    try {
      const names = await readFolder(folder);
      const found = names.filter((name) => /^\d/.test(name) || /^msedgewebview2\.exe$/i.test(name));
      content = found.join(", ") || "no runtime inside";
    } catch (error) {}
    lines.push(folder + ": " + content);
  }
  return lines;
}

// Photoshop's UXP log, one file per session:
// <AppData>\Adobe\Adobe Photoshop <year>\Logs\UXPLogs_<date>_<time>_<n>.log
// No WebView2 runtime Photoshop can start (TypeR reproduced it by pointing
// Photoshop at a missing runtime folder):
const WEBVIEW_CREATION_FAILURE = "Failed to create WebView for plugin: ";
// UXP refuses every third-party WebView while it has no WebView storage, which
// it builds from the signed-in Adobe user: a Photoshop without one (enterprise
// or education licences, offline or modified installations), or one whose user
// arrives a few seconds after it starts. The line names no plugin.
const WEBVIEW_STORAGE_REFUSAL = "failed to create WebView because webViewDataStorage_ is not available";
// Which runtime UXP tried, and whether one started at all in the session (the
// version line only appears once a WebView runs)
const RUNTIME_FOLDER_LINE = "UXP will use the WebView2 runtime in the folder: ";
const BROWSER_VERSION_LINE = "WebView2BrowserVersion:";
const UXP_LOG_NAME = /^UXPLogs_.*\.log$/i;
const PHOTOSHOP_FOLDER = /^Adobe Photoshop/i;
// Photoshop's own WebView plugins, named for the user when they fail too
const ADOBE_WEBVIEW_PLUGINS = { "com.adobe.ccx.start": "Home screen" };
// "[2026-11-07_19-25-25][2984][Warn] ...": the local time of the line
const LOG_STAMP = /^\[(\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})-(\d{2})\]/;

function logLineTime(line) {
  const match = LOG_STAMP.exec(String(line));
  if (!match) return null;
  return new Date(+match[1], match[2] - 1, +match[3], +match[4], +match[5], +match[6]).getTime();
}

const afterMarker = (line, marker) => line.slice(line.indexOf(marker) + marker.length).trim();

async function listUxpLogs({ listFolder, appData }) {
  const adobe = String(appData) + "\\Adobe";
  const folders = (await listFolder(adobe)).filter((entry) => entry.isFolder && PHOTOSHOP_FOLDER.test(entry.name));
  const logs = [];
  for (const folder of folders) {
    try {
      for (const entry of await listFolder(adobe + "\\" + folder.name + "\\Logs")) {
        if (!entry.isFolder && UXP_LOG_NAME.test(entry.name)) logs.push({ name: entry.name, path: adobe + "\\" + folder.name + "\\Logs\\" + entry.name });
      }
    } catch (error) {}
  }
  // Newest first: the names carry the date and time
  return logs.sort((a, b) => b.name.localeCompare(a.name));
}

// The log of this Photoshop session: the one holding the line the host wrote
// to the console when it asked for the WebView (several Photoshop versions can
// run at once). Without that line, the newest log, and only its lines written
// since the attempt began.
async function readAttemptLog({ listFolder, readText, appData, sessionMarker, since }) {
  const logs = await listUxpLogs({ listFolder, appData });
  if (sessionMarker) {
    for (const file of logs) {
      try {
        const lines = String(await readText(file.path)).split(/\r?\n/);
        const index = lines.findIndex((line) => line.includes("[console]") && line.trim().endsWith(sessionMarker));
        if (index !== -1) return { file, all: lines, attempt: lines.slice(index + 1) };
      } catch (error) {}
    }
  }
  if (!logs.length) return null;
  const all = String(await readText(logs[0].path)).split(/\r?\n/);
  const from = typeof since === "number" ? since - 1000 : -Infinity;
  return { file: logs[0], all, attempt: all.filter((line) => { const time = logLineTime(line); return time !== null && time >= from; }) };
}

// What the session's UXP log says about WebViews: this plugin's creation
// failure and a storage refusal since the attempt began (null when none), the
// runtime folder UXP chose, the version that started (null when none did in
// the whole session) and the other plugins whose WebView failed. Null when the
// log cannot be read.
async function readUxpLogFacts({ listFolder, readText, appData, pluginId, sessionMarker, since }) {
  try {
    const log = await readAttemptLog({ listFolder, readText, appData, sessionMarker, since });
    if (!log) return null;
    const facts = { file: log.file.path, name: log.file.name, failure: null, refusal: null, runtimeFolder: null, browserVersion: null, failedPlugins: [] };
    const own = WEBVIEW_CREATION_FAILURE + String(pluginId);
    for (const raw of log.all) {
      // Photoshop's own panels write anything to the same log
      const line = raw.trim();
      if (line.indexOf("[console]") !== -1) continue;
      if (line.indexOf(WEBVIEW_CREATION_FAILURE) !== -1 && line.indexOf(own) === -1) {
        const plugin = afterMarker(line, WEBVIEW_CREATION_FAILURE);
        if (plugin && facts.failedPlugins.indexOf(plugin) === -1) facts.failedPlugins.push(plugin);
      } else if (line.indexOf(RUNTIME_FOLDER_LINE) !== -1) facts.runtimeFolder = afterMarker(line, RUNTIME_FOLDER_LINE);
      else if (line.indexOf(BROWSER_VERSION_LINE) !== -1) facts.browserVersion = afterMarker(line, BROWSER_VERSION_LINE) || facts.browserVersion;
    }
    for (const raw of log.attempt) {
      const line = raw.trim();
      if (line.indexOf("[console]") !== -1) continue;
      if (line.indexOf(own) !== -1) facts.failure = line;
      else if (line.indexOf(WEBVIEW_STORAGE_REFUSAL) !== -1) facts.refusal = line;
    }
    return facts;
  } catch (error) {
    return null;
  }
}

// Photoshop refused the WebView: what it means, what to do, and which versions
// ask for a signed-in account
function webViewRefusalText(line, lang, photoshop) {
  if (lang === "zh") {
    return [
      "Photoshop 未检测到有效的 Adobe 账号登录状态，已阻止本插件加载界面。",
      "",
      "处理方法",
      "1. 登录 Creative Cloud，并重新启动 Photoshop。",
      "2. 若 Photoshop 刚刚启动，账号信息可能仍在同步，请稍候片刻，再点击“重新加载”。",
      "3. 若当前环境无法登录账号（如离线授权或非官方安装版本），请改用不受此限制的 Photoshop 版本。",
      "",
      "当前版本：Photoshop " + photoshop,
      "账号登录要求：",
      "  27.6 及更早版本　不要求登录",
      "  27.7 至 28.0　　必须登录",
      "  后续版本　　　　以 Adobe 官方说明为准",
      "",
      "该限制由 Photoshop 设定，与插件安装是否完整无关，无需重新安装插件。",
      "",
      "日志记录：" + line,
    ].join("\n");
  }
  return [
    "Photoshop did not detect a signed-in Adobe account and has blocked this plugin from loading its interface.",
    "",
    "What to do",
    "1. Sign in to Creative Cloud, then restart Photoshop.",
    "2. If Photoshop has just started, the account may still be synchronizing. Wait a moment, then click Reload.",
    "3. If signing in is not possible in this environment (an offline licence or an unofficial installation, for example), use a Photoshop version without this restriction.",
    "",
    "Current version: Photoshop " + photoshop,
    "Adobe account sign-in:",
    "  27.6 and earlier: not required",
    "  27.7 to 28.0: required",
    "  Later versions: refer to Adobe's documentation",
    "",
    "Photoshop sets this restriction. It is unrelated to the plugin's installation, and reinstalling the plugin is not necessary.",
    "",
    "Log entry: " + line,
  ].join("\n");
}

// Photoshop could not start any WebView2 runtime
function webViewFailureText(facts, lang) {
  const zh = lang === "zh";
  const lines = zh
    ? [
      "Photoshop 无法创建显示面板的 WebView（UXP 日志：" + facts.failure + "），等待没有用。",
      "Microsoft Edge WebView2 组件缺失、损坏，或对这个版本的 Photoshop 来说太旧。请点“安装 WebView2”用微软的安装程序安装（它会自动更新），然后重启 Photoshop。在 Creative Cloud 中修复或重装 Photoshop 也能装回它。",
    ]
    : [
      "Photoshop could not create the WebView that displays the panel (its UXP log says: " + facts.failure + "). There is nothing to wait for.",
      "The Microsoft Edge WebView2 component is missing, damaged or too old for this version of Photoshop. Install it with the Install WebView2 button (Microsoft's installer, which keeps it up to date), then restart Photoshop. Repairing or reinstalling Photoshop in Creative Cloud also puts it back.",
    ];
  // Where Photoshop looked, so that the user (and support) can check the folder
  if (facts.runtimeFolder) lines.push((zh ? "Photoshop 在这里找这个组件：" : "Photoshop looks for this component in: ") + facts.runtimeFolder);
  const others = (facts.failedPlugins || []).filter((plugin) => ADOBE_WEBVIEW_PLUGINS[plugin]);
  if (others.length) {
    const names = others.map((plugin) => ADOBE_WEBVIEW_PLUGINS[plugin]).join(", ");
    lines.push(zh ? "这不是插件本身的问题：Photoshop 自己的 " + names + " 也显示不了。" : "This is not specific to " + PLUGIN_NAME + ": Photoshop could not display its " + names + " either.");
  }
  return lines.join("\n");
}

// The cause the log names, for the notice; null when it names none
function webViewCauseText(facts, lang, photoshop) {
  if (!facts) return null;
  if (facts.failure) return webViewFailureText(facts, lang);
  if (facts.refusal) return webViewRefusalText(facts.refusal, lang, photoshop);
  return null;
}

// The facts read in the UXP log, as lines of the report
function uxpLogLines(facts) {
  if (!facts) return ["UXP log: not found"];
  const lines = ["UXP log: " + (facts.name || facts.file)];
  lines.push("Runtime folder UXP uses: " + (facts.runtimeFolder || "the system's (no folder line)"));
  lines.push("WebView2 started in this Photoshop session: " + (facts.browserVersion || "none"));
  lines.push("WebView refused for lack of storage: " + (facts.refusal ? "yes" : "no"));
  if (facts.failedPlugins && facts.failedPlugins.length) lines.push("WebView failed for other plugins: " + facts.failedPlugins.join(", "));
  return lines;
}

// The report under the notice, for an issue on GitHub
function panelStartFailureText({ versions, webViewFolders, loadEvents, viewSize, logFacts = null, lang = "en" }) {
  return [
    lang === "zh" ? "反馈问题时请附上以下信息：" + ISSUES_URL : "Please include this when you report the problem: " + ISSUES_URL,
    versions,
    "View: " + viewSize,
    "Loads: " + (loadEvents.length ? loadEvents.join(" | ") : "none"),
  ].concat(uxpLogLines(logFacts)).concat(webViewFolders).join("\n");
}

module.exports = {
  PLUGIN_NAME, ISSUES_URL, PANEL_START_LIMIT_MS, noticeLanguage,
  WINDOWS_WEBVIEW_FOLDERS, windowsWebViewFolders, WEBVIEW2_DOWNLOAD_URL, readWebViewFolders,
  WEBVIEW_CREATION_FAILURE, WEBVIEW_STORAGE_REFUSAL, logLineTime, readUxpLogFacts,
  webViewRefusalText, webViewFailureText, webViewCauseText, uxpLogLines, panelStartFailureText,
};
