// Aura Recorder - renderer entry point.

import { state, loadSettings } from './store.js';
import { $, $$, platformLabel, initGlassGlow, initConfirm } from './ui.js';
import {
  initRecordView, refreshSources, shortcutToggleRecord, shortcutTogglePause, syncRecordControls,
} from './record.js';
import { initLibraryView, refreshLibrary } from './library.js';
import { initSettingsView, renderSettings } from './settings.js';

async function boot() {
  window.addEventListener('error', (event) => {
    window.aura?.log?.(`renderer error: ${event.message} @ ${event.filename}:${event.lineno}`);
  });
  window.addEventListener('unhandledrejection', (event) => {
    window.aura?.log?.(`renderer rejection: ${event.reason?.stack || event.reason}`);
  });

  initGlassGlow();
  initConfirm();
  initRouter();
  initWindowControls();

  state.info = await window.aura.info();
  state.systemDark = state.info?.systemDark !== false;
  await loadSettings();
  applyTheme();

  initRecordView();
  initLibraryView();
  initSettingsView();
  renderChrome();

  await Promise.all([refreshSources(), refreshLibrary()]);

  window.aura.onShortcut((action) => {
    if (action === 'toggle-record') {
      setView('record');
      shortcutToggleRecord();
    } else if (action === 'toggle-pause') {
      shortcutTogglePause();
    }
  });

  window.aura.onThemeChanged(({ dark }) => {
    state.systemDark = dark;
    applyTheme();
  });

  window.aura.window.onState(({ maximized }) => setMaximized(maximized));
  const windowState = await window.aura.window.getState();
  setMaximized(windowState.maximized);

  document.addEventListener('visibilitychange', () => {
    document.querySelector('.aurora')?.classList.toggle('is-paused', document.hidden);
  });

  document.addEventListener('aura:navigate', (event) => setView(event.detail));
  document.addEventListener('aura:settings', () => {
    renderSettings();
    syncRecordControls();
    applyTheme();
  });
}

function applyTheme() {
  const setting = state.settings.theme || 'system';
  const followsSystem = setting === 'system' && state.info?.platform === 'linux';
  const theme = followsSystem
    ? (state.systemDark ? 'dark' : 'light')
    : (setting === 'light' ? 'light' : 'dark');
  document.documentElement.dataset.theme = theme;
}

function initRouter() {
  $$('.nav-item').forEach((button) => {
    button.addEventListener('click', () => setView(button.dataset.view));
  });
}

function setView(view) {
  if (!['record', 'library', 'settings'].includes(view)) return;
  state.view = view;
  $$('.nav-item').forEach((button) => button.classList.toggle('is-active', button.dataset.view === view));
  $$('.view').forEach((panel) => panel.classList.toggle('is-active', panel.dataset.viewPanel === view));
  if (view === 'library') refreshLibrary();
  if (view === 'settings') renderSettings();
}

function initWindowControls() {
  $('#winMin').addEventListener('click', () => window.aura.window.minimize());
  $('#winMax').addEventListener('click', () => window.aura.window.toggleMaximize());
  $('#winClose').addEventListener('click', () => window.aura.window.close());

  $('.titlebar').addEventListener('dblclick', (event) => {
    if (event.target.closest('.window-controls')) return;
    window.aura.window.toggleMaximize();
  });

  $('#titlebarRec').addEventListener('click', () => setView('record'));
}

function setMaximized(maximized) {
  $('#winMaxIcon use').setAttribute('href', maximized ? '#i-restore' : '#i-maximize');
}

function renderChrome() {
  const info = state.info;
  if (!info) return;
  $('#versionChip').textContent = `v${info.version}`;
  $('#platformPill').innerHTML = `<span class="pill-dot"></span> ${platformLabel(info)}`;
  $('#engineDot').className = `status-dot${info.ffmpeg.available ? '' : ' is-warn'}`;
  $('#engineLabel').textContent = info.ffmpeg.available ? 'Pronto' : 'WebM apenas';
}

boot().catch((error) => {
  console.error('[aura] boot failed', error);
  document.body.innerHTML = `<div style="padding:40px;color:#ff9db0;font-family:system-ui">
    <h2>Aura Recorder não conseguiu iniciar.</h2>
    <pre style="white-space:pre-wrap;color:#bbb">${String(error?.stack || error)}</pre>
  </div>`;
});
