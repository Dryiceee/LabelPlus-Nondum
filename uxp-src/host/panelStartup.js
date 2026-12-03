// Runs in native UXP, outside the WebView: diagnostics still work when the
// renderer is missing, blocked, or never executes the panel's JavaScript.
const { PANEL_START_LIMIT_MS, PLUGIN_NAME, noticeLanguage } = require('./panelStart');
const APP_START_LIMIT_MS = 15000;

const loadingText = (lang) => (lang === 'zh' ? '正在加载 ' + PLUGIN_NAME + '…' : 'Loading ' + PLUGIN_NAME + '…');

function createPanelStartup({ show, environment, onFailure = () => {}, canRender = () => true, initiallyVisible = true, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let timer = null;
  let visible = initiallyVisible;
  let state = 'idle';
  let bridge = false;
  let loadStarted = false;
  let loadStopped = false;
  const language = () => noticeLanguage(environment().locale);
  const stop = () => { if (timer !== null) clearTimer(timer); timer = null; };
  const fail = (detail) => {
    stop();
    state = 'failed';
    const env = environment();
    const lang = noticeLanguage(env.locale);
    const zh = lang === 'zh';
    // The facts first; the guesses after them are replaced when the host page
    // finds the cause in Photoshop's log (onFailure)
    let head = zh ? PLUGIN_NAME + ' 无法显示界面。\n' : PLUGIN_NAME + ' could not display its interface.\n';
    head += String(detail) + '\nPhotoshop ' + env.photoshop + ' / UXP ' + env.uxp + ' / ' + env.platform;
    head += '\nWebView load: start=' + loadStarted + ', stop=' + loadStopped + ', bridge=' + bridge;
    let hints = '';
    if (!bridge && !loadStarted && !loadStopped) {
      // The view is still there: Photoshop 27.7 starts its WebView slowly
      hints += zh
        ? '\n面板仍在等待，可能过一会儿就会出现（从 Photoshop 27.7 起，WebView 有时启动得很慢）。'
        : '\nThe panel keeps waiting: it may still appear in a moment (since Photoshop 27.7, the WebView can take long to start).';
    }
    if (!bridge && !loadStopped && env.platform === 'win32') {
      hints += zh
        ? '\n请检查 Photoshop 的 UXP WebView / Microsoft Edge WebView2 组件。如果缺失或损坏，请修复 Adobe 安装后重启 Photoshop。'
        : '\nCheck Photoshop’s UXP WebView / Microsoft Edge WebView2 component. If missing or damaged, repair the Adobe installation, then restart Photoshop.';
    }
    show(head + hints, true);
    onFailure(head + hints, { bridge, head, lang });
  };
  const watch = () => {
    stop();
    if (!visible || state !== 'loading') return;
    // A cold WebView can take more than 15 s. Keep the same view alive:
    // assigning src again can restart the very load we are waiting for.
    timer = setTimer(() => {
      // A view without room never renders: wait until the panel has some
      if (!bridge && !canRender()) { watch(); return; }
      fail(bridge ? 'The panel did not finish initializing (15 s).' : 'No response from the WebView (30 s).');
    }, bridge ? APP_START_LIMIT_MS : PANEL_START_LIMIT_MS);
  };
  return {
    begin() {
      stop();
      bridge = false;
      loadStarted = false;
      loadStopped = false;
      state = 'loading';
      show(loadingText(language()), false);
      watch();
    },
    bridgeReady() {
      if (bridge) return;
      bridge = true;
      // A late bridge may still finish rendering after the native timeout.
      // Keep its page visible and give initialization its own bounded deadline.
      if (state === 'failed') { state = 'loading'; show(loadingText(language()), false); }
      watch();
    },
    loadStarted() { loadStarted = true; },
    loadStopped() { loadStopped = true; },
    appReady() { stop(); bridge = true; state = 'ready'; show('', false); },
    setVisible(value) {
      if (visible === value) return;
      visible = value;
      watch();
    },
    fail,
    loadError(event) {
      fail('WebView: ' + (event.message || 'load error') +
        (event.code !== undefined ? ' (code ' + event.code + ')' : '') +
        (event.url ? '\n' + event.url : ''));
    },
    dispose() { stop(); state = 'idle'; },
    getState() { return state; }
  };
}
module.exports = { createPanelStartup };
