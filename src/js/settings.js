// Settings view: persisted preferences and app information.

import { state, QUALITY, updateSettings } from './store.js';
import { $, toast, platformLabel } from './ui.js';

export function initSettingsView() {
  const qualitySelect = $('#defaultQuality');
  qualitySelect.innerHTML = Object.entries(QUALITY)
    .map(([id, quality]) => `<option value="${id}">${quality.label}</option>`)
    .join('');

  $('#pickFolderBtn').addEventListener('click', async () => {
    const folder = await window.aura.pickFolder();
    if (!folder) return;
    await updateSettings({ saveDir: folder });
    renderSettings();
  });

  $('#openSaveFolderBtn').addEventListener('click', async () => {
    const result = await window.aura.openPath($('#saveDirInput').value);
    if (!result?.ok) toast('Não foi possível abrir a pasta', result?.error || '', 'error');
  });

  $('#openFolderAfterSave').addEventListener('change', (event) => {
    updateSettings({ openFolderAfterSave: event.target.checked });
  });
  $('#defaultQuality').addEventListener('change', (event) => {
    updateSettings({ quality: event.target.value });
  });
  $('#formatSelect').addEventListener('change', (event) => {
    updateSettings({ format: event.target.value });
  });
  $('#keepOriginal').addEventListener('change', (event) => {
    updateSettings({ keepOriginal: event.target.checked });
  });
  $('#ffmpegPath').addEventListener('change', async (event) => {
    await updateSettings({ ffmpegPath: event.target.value.trim() });
    state.info = await window.aura.info();
    renderSettings();
  });
  $('#countdownSelect').addEventListener('change', (event) => {
    updateSettings({ countdown: Number(event.target.value) });
  });
  $('#themeSelect').addEventListener('change', (event) => {
    updateSettings({ theme: event.target.value });
  });
  $('#minimizeOnRecord').addEventListener('change', (event) => {
    updateSettings({ minimizeOnRecord: event.target.checked });
  });

  $('#openLogBtn').addEventListener('click', async () => {
    const result = await window.aura.openLog();
    if (!result?.ok) toast('Não foi possível abrir o registro', result?.error || '', 'error');
  });

  renderSettings();
}

export function renderSettings() {
  if (!state.info) return;
  const settings = state.settings;

  $('#saveDirInput').value = settings.saveDir || state.info.saveDir;
  $('#openFolderAfterSave').checked = Boolean(settings.openFolderAfterSave);
  $('#defaultQuality').value = settings.quality;
  $('#formatSelect').value = settings.format;
  $('#keepOriginal').checked = Boolean(settings.keepOriginal);
  $('#ffmpegPath').value = settings.ffmpegPath || '';
  $('#countdownSelect').value = String(settings.countdown);
  $('#minimizeOnRecord').checked = Boolean(settings.minimizeOnRecord);

  const isLinux = state.info.platform === 'linux';
  $('#themeWrap').classList.remove('is-hidden');
  $('#themeSelect').value = settings.theme || 'system';
  $('#themeSystemOption').textContent = isLinux ? 'Seguir o sistema (GTK)' : 'Seguir o sistema';
  $('#gtkThemeHint').textContent = isLinux
    ? (state.info.gtkTheme ? `Tema GTK detectado: ${state.info.gtkTheme}` : 'Segue o tema claro/escuro do sistema.')
    : 'Segue o tema claro/escuro do sistema operacional.';

  $('#aboutVersion').textContent = state.info.version;
  $('#aboutPlatform').textContent = platformLabel(state.info);
  $('#aboutElectron').textContent = state.info.electron;
  $('#aboutSaveDir').textContent = `Gravações em ${settings.saveDir || state.info.saveDir}`;

  const ffmpeg = state.info.ffmpeg;
  const chip = $('#aboutFfmpeg');
  chip.classList.remove('is-warn', 'is-error');
  if (ffmpeg.available) {
    chip.textContent = ffmpeg.source === 'bundled' ? 'embutido' : ffmpeg.source === 'system' ? 'sistema' : 'pronto';
  } else {
    chip.textContent = 'indisponível';
    chip.classList.add('is-warn');
  }
  $('#ffmpegHint').textContent = ffmpeg.available
    ? 'FFmpeg pronto para converter suas gravações em MP4.'
    : 'FFmpeg não encontrado. O WebM continua funcionando; instale o FFmpeg para exportar MP4.';
}
