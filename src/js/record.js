// Record view: source picker, capture settings and the recorder dock.

import { state, QUALITY, updateSettings } from './store.js';
import {
  $, $$, toast, icon, escapeHtml, formatBytes, formatClock, shortClock, runCountdown,
} from './ui.js';
import { Recorder } from './recorder.js';
import { addSavedEntry, convertEntry } from './library.js';

let recorder = null;
let busy = false;
let countdownActive = false;
let els = {};
let region = null; // normalized { x, y, w, h } of the captured source
let regionMode = false;
let regionDragStart = null;
let draggingWebcam = false;
let minimizedForRecording = false;
let autoStopTimer = null;

function isWayland() {
  return state.info?.platform === 'linux' && state.info?.sessionType === 'wayland';
}

export function initRecordView() {
  els = {
    quality: $('#qualitySelect'),
    micToggle: $('#micToggle'),
    micDeviceWrap: $('#micDeviceWrap'),
    micDevice: $('#micDevice'),
    systemToggle: $('#systemToggle'),
    systemHint: $('#systemHint'),
    webcamToggle: $('#webcamToggle'),
    webcamDeviceWrap: $('#webcamDeviceWrap'),
    webcamDevice: $('#webcamDevice'),
    webcamPositionWrap: $('#webcamPositionWrap'),
    webcamPosition: $('#webcamPosition'),
    webcamSizeWrap: $('#webcamSizeWrap'),
    webcamSize: $('#webcamSize'),
    transitionWrap: $('#transitionWrap'),
    transitionSelect: $('#transitionSelect'),
    webcamPreview: $('#webcamPreview'),
    webcamFxWrap: $('#webcamFxWrap'),
    webcamFrame: $('#webcamFrame'),
    webcamShadow: $('#webcamShadow'),
    webcamStyleWrap: $('#webcamStyleWrap'),
    webcamShape: $('#webcamShape'),
    webcamMirror: $('#webcamMirror'),
    webcamFilterWrap: $('#webcamFilterWrap'),
    webcamFilter: $('#webcamFilter'),
    muteBtn: $('#muteBtn'),
    muteIconUse: $('#muteIcon use'),
    muteLabel: $('#muteLabel'),
    micVolume: $('#micVolume'),
    micVolumeValue: $('#micVolumeValue'),
    systemVolume: $('#systemVolume'),
    systemVolumeValue: $('#systemVolumeValue'),
    voiceBoost: $('#voiceBoost'),
    zoom: $('#zoom'),
    zoomValue: $('#zoomValue'),
    overlayText: $('#overlayText'),
    overlayTimer: $('#overlayTimer'),
    sceneName: $('#sceneName'),
    saveSceneBtn: $('#saveSceneBtn'),
    savedScenes: $('#savedScenes'),
    savedSceneWrap: $('#savedSceneWrap'),
    screenFilter: $('#screenFilter'),
    vignetteToggle: $('#vignetteToggle'),
    autoStop: $('#autoStop'),
    liveComposite: $('#liveComposite'),
    sceneSwitcher: $('#sceneSwitcher'),
    regionToggle: $('#regionToggle'),
    regionEditor: $('#regionEditor'),
    regionFrame: $('#regionFrame'),
    regionImage: $('#regionImage'),
    regionSelection: $('#regionSelection'),
    regionLabel: $('#regionLabel'),
    regionClear: $('#regionClear'),
    regionDone: $('#regionDone'),
    recordBtn: $('#recordBtn'),
    pauseBtn: $('#pauseBtn'),
    stopBtn: $('#stopBtn'),
    pauseIconUse: $('#pauseIcon use'),
    pauseLabel: $('#pauseLabel'),
    dock: $('#dock'),
    timer: $('#recTimer'),
    meta: $('#recMeta'),
    meter: $('#audioMeter'),
    hint: $('#dockHint'),
    liveStage: $('#liveStage'),
    livePreview: $('#livePreview'),
    liveSourceName: $('#liveSourceName'),
    sourceGrid: $('#sourceGrid'),
    sourceEmpty: $('#sourceEmpty'),
    sourceEmptyTitle: $('#sourceEmptyTitle'),
    sourceEmptyText: $('#sourceEmptyText'),
    sourceCount: $('#sourceCount'),
    stageHead: $('.stage-head'),
    titlebarRec: $('#titlebarRec'),
    titlebarTime: $('#titlebarRecTime'),
  };

  els.quality.innerHTML = Object.entries(QUALITY)
    .map(([id, quality]) => `<option value="${id}">${quality.label}</option>`)
    .join('');

  els.meter.innerHTML = '<span></span>'.repeat(22);

  recorder = new Recorder({
    onTick: ({ elapsed, bytes, paused }) => {
      els.timer.textContent = formatClock(elapsed);
      els.titlebarTime.textContent = shortClock(elapsed);
      if (paused) els.meta.textContent = 'Pausado';
      else els.meta.textContent = `${formatBytes(bytes)} gravados`;
    },
    onLevel: (levels) => updateMeter(levels),
    onStateChange: (snapshot) => applyRecordingState(snapshot),
    onSaved: (entry) => handleSaved(entry),
    onError: (error) => toast('Não foi possível concluir a gravação', error?.message || String(error), 'error'),
    onWarning: (title, message) => toast(title, message, 'warn'),
    onStopped: () => {
      busy = false;
      setBusy(false);
    },
  });

  $('#sourceTabs').addEventListener('click', (event) => {
    const button = event.target.closest('button[data-kind]');
    if (!button || button.dataset.kind === state.sourceKind) return;
    state.sourceKind = button.dataset.kind;
    $$('#sourceTabs button').forEach((item) => item.classList.toggle('is-active', item === button));
    renderSources();
  });

  $('#refreshSources').addEventListener('click', () => refreshSources({ force: true }));
  $('#retrySources').addEventListener('click', () => refreshSources({ force: true }));

  els.sourceGrid.addEventListener('click', (event) => {
    selectSourceCard(event.target.closest('.source-card'));
  });

  els.sourceGrid.addEventListener('dblclick', (event) => {
    const card = event.target.closest('.source-card');
    if (!card) return;
    selectSourceCard(card);
    handleRecord();
  });

  els.quality.addEventListener('change', () => updateSettings({ quality: els.quality.value }));

  els.micToggle.addEventListener('change', async () => {
    await updateSettings({ micEnabled: els.micToggle.checked });
    els.micDeviceWrap.classList.toggle('is-hidden', !els.micToggle.checked);
  });

  els.micDevice.addEventListener('change', () => updateSettings({ micDeviceId: els.micDevice.value }));
  els.systemToggle.addEventListener('change', () => updateSettings({ systemAudioEnabled: els.systemToggle.checked }));

  els.webcamToggle.addEventListener('change', async () => {
    await updateSettings({ webcamEnabled: els.webcamToggle.checked });
    syncWebcamFields();
  });
  els.webcamDevice.addEventListener('change', () => updateSettings({ webcamDeviceId: els.webcamDevice.value }));
  els.webcamPosition.addEventListener('change', () => {
    els.webcamPreview.dataset.position = els.webcamPosition.value;
    recorder?.setWebcamPosition(els.webcamPosition.value);
    updateSettings({ webcamPosition: els.webcamPosition.value });
  });
  els.webcamSize.addEventListener('change', () => {
    recorder?.setWebcamSize(els.webcamSize.value);
    updateSettings({ webcamSize: els.webcamSize.value });
  });
  els.webcamFrame.addEventListener('change', () => {
    recorder?.setWebcamFrame(els.webcamFrame.value);
    updateSettings({ webcamFrame: els.webcamFrame.value });
  });
  els.webcamShadow.addEventListener('change', () => {
    const enabled = els.webcamShadow.value === 'on';
    recorder?.setWebcamShadow(enabled);
    updateSettings({ webcamShadow: enabled });
  });
  els.webcamShape.addEventListener('change', () => {
    recorder?.setWebcamStyle({ shape: els.webcamShape.value });
    updateSettings({ webcamShape: els.webcamShape.value });
  });
  els.webcamMirror.addEventListener('change', () => {
    const mirror = els.webcamMirror.value === 'on';
    recorder?.setWebcamStyle({ mirror });
    updateSettings({ webcamMirror: mirror });
  });
  els.webcamFilter.addEventListener('change', () => {
    recorder?.setWebcamStyle({ filter: els.webcamFilter.value });
    updateSettings({ webcamFilter: els.webcamFilter.value });
  });
  els.muteBtn.addEventListener('click', () => {
    updateMuteButton(recorder.toggleMicMute());
  });

  const bindVolume = (input, label, setter, key) => {
    input.addEventListener('input', () => {
      const percent = Number(input.value);
      label.textContent = `${percent}%`;
      setter(percent / 100);
    });
    input.addEventListener('change', () => {
      updateSettings({ [key]: Number(input.value) / 100 });
    });
  };
  bindVolume(els.micVolume, els.micVolumeValue, (value) => recorder?.setMicVolume(value), 'micVolume');
  bindVolume(els.systemVolume, els.systemVolumeValue, (value) => recorder?.setSystemVolume(value), 'systemVolume');

  els.voiceBoost.addEventListener('change', () => {
    recorder?.setVoiceBoost(els.voiceBoost.checked);
    updateSettings({ voiceBoost: els.voiceBoost.checked });
  });

  els.zoom.addEventListener('input', () => {
    const percent = Number(els.zoom.value);
    els.zoomValue.textContent = `${percent}%`;
    recorder?.setZoom(percent / 100);
  });
  els.zoom.addEventListener('change', () => {
    updateSettings({ zoom: Number(els.zoom.value) / 100 });
  });

  els.overlayText.addEventListener('input', () => recorder?.setOverlayText(els.overlayText.value));
  els.overlayText.addEventListener('change', () => updateSettings({ overlayText: els.overlayText.value }));
  els.overlayTimer.addEventListener('change', () => {
    recorder?.setOverlayTimer(els.overlayTimer.checked);
    updateSettings({ overlayTimer: els.overlayTimer.checked });
  });

  els.saveSceneBtn.addEventListener('click', saveCurrentScene);
  els.savedScenes.addEventListener('click', onSavedSceneClick);

  els.screenFilter.addEventListener('change', () => {
    recorder?.setScreenFilter(els.screenFilter.value);
    updateSettings({ screenFilter: els.screenFilter.value });
  });
  els.vignetteToggle.addEventListener('change', () => {
    recorder?.setVignette(els.vignetteToggle.checked);
    updateSettings({ vignette: els.vignetteToggle.checked });
  });
  els.autoStop.addEventListener('change', () => {
    updateSettings({ autoStopMinutes: Number(els.autoStop.value) });
  });
  els.transitionSelect.addEventListener('change', () => {
    recorder?.setTransition(els.transitionSelect.value);
    updateSettings({ transition: els.transitionSelect.value });
  });

  els.sceneSwitcher.addEventListener('click', (event) => {
    const chip = event.target.closest('.scene-chip');
    if (!chip || chip.disabled) return;
    recorder?.setScene(chip.dataset.scene);
    setSceneChips(recorder?.scene || 'screen');
  });

  els.regionToggle.addEventListener('click', () => setRegionMode(!regionMode));
  els.regionDone.addEventListener('click', () => setRegionMode(false));
  els.regionClear.addEventListener('click', () => {
    region = null;
    drawRegion();
  });
  els.regionImage.addEventListener('load', () => {
    layoutRegionFrame();
    drawRegion();
  });
  window.addEventListener('resize', () => {
    if (regionMode) layoutRegionFrame();
  });
  bindRegionPicker();
  bindWebcamDrag();

  els.recordBtn.addEventListener('click', handleRecord);
  els.pauseBtn.addEventListener('click', () => recorder.togglePause());
  els.stopBtn.addEventListener('click', () => recorder.stop());

  navigator.mediaDevices?.addEventListener?.('devicechange', () => refreshDevices());

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && regionMode) {
      setRegionMode(false);
      return;
    }
    if (!state.recording) return;
    if (event.target instanceof Element && event.target.closest('input, select, textarea')) return;
    const index = Number(event.key);
    if (Number.isInteger(index) && index >= 1 && index <= 5) {
      const chip = $$('#sceneSwitcher .scene-chip')[index - 1];
      if (chip && !chip.disabled) chip.click();
      return;
    }
    if (event.key === 'm' || event.key === 'M') {
      if (!els.muteBtn.hidden) els.muteBtn.click();
      return;
    }
    if (['+', '=', '-'].includes(event.key)) {
      const input = els.zoom;
      const next = Math.min(300, Math.max(100, Number(input.value) + (event.key === '-' ? -10 : 10)));
      input.value = String(next);
      input.dispatchEvent(new Event('input'));
      input.dispatchEvent(new Event('change'));
    }
  });

  syncRecordControls();
  refreshDevices();
}

function syncWebcamFields() {
  const enabled = Boolean(state.settings.webcamEnabled);
  els.webcamDeviceWrap?.classList.toggle('is-hidden', !enabled);
  els.webcamPositionWrap?.classList.toggle('is-hidden', !enabled);
  els.webcamSizeWrap?.classList.toggle('is-hidden', !enabled);
  els.webcamFxWrap?.classList.toggle('is-hidden', !enabled);
  els.webcamStyleWrap?.classList.toggle('is-hidden', !enabled);
  els.webcamFilterWrap?.classList.toggle('is-hidden', !enabled);
  els.transitionWrap?.classList.toggle('is-hidden', !enabled);
  els.savedSceneWrap?.classList.toggle('is-hidden', !enabled);
}

function updateMuteButton(muted) {
  if (!els.muteBtn) return;
  els.muteIconUse?.setAttribute('href', muted ? '#i-mic-off' : '#i-mic');
  els.muteLabel.textContent = muted ? 'Ativar som' : 'Silenciar';
  els.muteBtn.classList.toggle('is-muted', Boolean(muted));
  els.muteBtn.setAttribute('aria-pressed', String(Boolean(muted)));
}

function makeId() {
  return (window.crypto?.randomUUID?.())
    || `scene-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function renderSavedScenes() {
  if (!els.savedScenes) return;
  const scenes = state.settings.savedScenes || [];
  if (!scenes.length) {
    els.savedScenes.innerHTML = '<span class="saved-scenes-empty">Nenhuma cena salva ainda.</span>';
    return;
  }
  els.savedScenes.innerHTML = scenes.map((scene) => `
    <span class="saved-scene" data-id="${escapeHtml(scene.id)}" role="button" tabindex="0" title="Aplicar ${escapeHtml(scene.name)}">
      ${escapeHtml(scene.name)}
      <button type="button" data-remove="${escapeHtml(scene.id)}" aria-label="Remover cena ${escapeHtml(scene.name)}">${icon('close')}</button>
    </span>`).join('');
}

async function saveCurrentScene() {
  const center = recorder?.getWebcamCenter?.() || { x: state.settings.webcamX, y: state.settings.webcamY };
  const name = els.sceneName.value.trim() || `Cena ${(state.settings.savedScenes?.length || 0) + 1}`;
  const scene = {
    id: makeId(),
    name: name.slice(0, 40),
    x: center.x,
    y: center.y,
    size: state.settings.webcamSize,
    shape: state.settings.webcamShape,
    frame: state.settings.webcamFrame,
    filter: state.settings.webcamFilter,
    mirror: state.settings.webcamMirror !== false,
  };
  const savedScenes = [...(state.settings.savedScenes || []), scene].slice(-12);
  await updateSettings({ savedScenes });
  els.sceneName.value = '';
  toast('Cena salva', scene.name, 'success');
}

async function onSavedSceneClick(event) {
  const removeButton = event.target.closest('[data-remove]');
  if (removeButton) {
    const id = removeButton.dataset.remove;
    await updateSettings({
      savedScenes: (state.settings.savedScenes || []).filter((scene) => scene.id !== id),
    });
    return;
  }
  const chip = event.target.closest('.saved-scene');
  if (!chip) return;
  const scene = (state.settings.savedScenes || []).find((item) => item.id === chip.dataset.id);
  if (!scene) return;
  await updateSettings({
    webcamX: scene.x,
    webcamY: scene.y,
    webcamSize: scene.size,
    webcamShape: scene.shape,
    webcamFrame: scene.frame,
    webcamFilter: scene.filter,
    webcamMirror: scene.mirror,
  });
  if (recorder?.active) {
    recorder.setWebcamCenter(scene.x, scene.y);
    recorder.setWebcamSize(scene.size);
    recorder.setWebcamFrame(scene.frame);
    recorder.setWebcamStyle({ shape: scene.shape, filter: scene.filter, mirror: scene.mirror });
    recorder.setScene('custom');
    setSceneChips(recorder?.scene || 'screen');
  }
  toast('Cena aplicada', scene.name, 'info');
}

function setSceneChips(scene) {
  $$('#sceneSwitcher .scene-chip').forEach((chip) => {
    const active = chip.dataset.scene === scene;
    chip.classList.toggle('is-active', active);
    chip.setAttribute('aria-pressed', String(active));
    if (chip.dataset.scene !== 'screen') chip.disabled = !state.settings.webcamEnabled;
  });
}

export function syncRecordControls() {
  if (!els.quality) return;
  els.quality.value = state.settings.quality;
  els.micToggle.checked = Boolean(state.settings.micEnabled);
  els.systemToggle.checked = Boolean(state.settings.systemAudioEnabled);
  els.micDeviceWrap.classList.toggle('is-hidden', !state.settings.micEnabled);
  els.micDevice.value = state.settings.micDeviceId || '';
  els.webcamToggle.checked = Boolean(state.settings.webcamEnabled);
  if (els.webcamPosition) els.webcamPosition.value = state.settings.webcamPosition || 'br';
  if (els.webcamSize) els.webcamSize.value = state.settings.webcamSize || 'md';
  if (els.webcamFrame) els.webcamFrame.value = state.settings.webcamFrame || 'ring';
  if (els.webcamShadow) els.webcamShadow.value = state.settings.webcamShadow === false ? 'off' : 'on';
  if (els.webcamShape) els.webcamShape.value = state.settings.webcamShape || 'rounded';
  if (els.webcamMirror) els.webcamMirror.value = state.settings.webcamMirror === false ? 'off' : 'on';
  if (els.webcamFilter) els.webcamFilter.value = state.settings.webcamFilter || 'none';
  if (els.micVolume) {
    els.micVolume.value = String(Math.round((state.settings.micVolume ?? 1) * 100));
    els.micVolumeValue.textContent = `${els.micVolume.value}%`;
  }
  if (els.systemVolume) {
    els.systemVolume.value = String(Math.round((state.settings.systemVolume ?? 1) * 100));
    els.systemVolumeValue.textContent = `${els.systemVolume.value}%`;
  }
  if (els.voiceBoost) els.voiceBoost.checked = Boolean(state.settings.voiceBoost);
  if (els.zoom) {
    els.zoom.value = String(Math.round((state.settings.zoom ?? 1) * 100));
    els.zoomValue.textContent = `${els.zoom.value}%`;
  }
  if (els.overlayText) els.overlayText.value = state.settings.overlayText || '';
  if (els.overlayTimer) els.overlayTimer.checked = Boolean(state.settings.overlayTimer);
  if (els.screenFilter) els.screenFilter.value = state.settings.screenFilter || 'none';
  if (els.vignetteToggle) els.vignetteToggle.checked = Boolean(state.settings.vignette);
  if (els.autoStop) els.autoStop.value = String(state.settings.autoStopMinutes || 0);
  renderSavedScenes();
  if (els.transitionSelect) els.transitionSelect.value = state.settings.transition || 'fade';
  els.webcamPreview.dataset.position = state.settings.webcamPosition || 'br';
  syncWebcamFields();
  els.systemHint.textContent = state.info?.platform === 'linux'
    ? 'Saída do sistema via monitor PipeWire/PulseAudio'
    : 'Música, jogos e chamadas';
}

export async function refreshSources({ force = false } = {}) {
  const grid = $('#sourceGrid');
  if (isWayland() && !force) {
    // Do not trigger the Wayland portal just to list sources.
    state.sources = [];
    renderSources();
    return;
  }
  grid.classList.add('is-loading');
  try {
    state.sources = await window.aura.listSources();
  } catch (error) {
    console.error('[aura] sources', error);
    state.sources = [];
  }
  grid.classList.remove('is-loading');
  renderSources();
}

function selectSourceCard(card) {
  if (!card) return;
  state.selectedSourceId = card.dataset.id;
  $$('.source-card', els.sourceGrid).forEach((item) => {
    item.classList.toggle('is-selected', item === card);
  });
}

function renderSources() {
  if (!els.sourceGrid) return;
  if (regionMode) {
    els.sourceGrid.hidden = true;
    els.sourceEmpty.hidden = true;
    return;
  }
  const filtered = state.sources.filter((source) => source.kind === state.sourceKind);
  els.sourceCount.textContent = `${filtered.length} ${filtered.length === 1 ? 'fonte' : 'fontes'}`;

  if (!filtered.length) {
    els.sourceGrid.innerHTML = '';
    els.sourceGrid.hidden = true;
    els.sourceEmpty.hidden = false;
    if (state.info?.platform === 'linux' && state.info?.sessionType === 'wayland') {
      els.sourceEmptyTitle.textContent = 'Wayland: seletor do sistema';
      els.sourceEmptyText.textContent = 'No Wayland quem escolhe a fonte é o sistema (portal PipeWire). Toque em gravar para abrir o seletor, ou em "Tentar novamente".';
    } else {
      els.sourceEmptyTitle.textContent = 'Nenhuma fonte visível';
      els.sourceEmptyText.textContent = 'Não encontramos telas ou janelas para capturar.';
    }
    return;
  }

  els.sourceGrid.hidden = false;
  els.sourceEmpty.hidden = true;

  if (!filtered.some((source) => source.id === state.selectedSourceId)) {
    state.selectedSourceId = filtered[0].id;
  }

  els.sourceGrid.innerHTML = filtered.map((source) => `
    <button class="source-card ${source.id === state.selectedSourceId ? 'is-selected' : ''}"
            data-id="${escapeHtml(source.id)}" title="${escapeHtml(source.name)}">
      <span class="source-thumb-wrap">
        ${source.thumbnail
          ? `<img class="source-thumb" src="${source.thumbnail}" alt="" loading="lazy" decoding="async">`
          : `<span class="source-thumb-fallback">${icon(source.kind === 'screen' ? 'screen' : 'window')}</span>`}
        <span class="source-check">${icon('check')}</span>
      </span>
      <span class="source-meta">
        ${source.appIcon ? `<img class="source-appicon" src="${source.appIcon}" alt="">` : ''}
        <span class="source-name">${escapeHtml(source.name)}</span>
      </span>
    </button>`).join('');
}

function updateMeter(levels) {
  const bars = els.meter.children;
  for (let index = 0; index < bars.length; index += 1) {
    const value = levels ? Math.max(0.12, Math.min(1, levels[index] || 0)) : 0.12;
    bars[index].style.transform = `scaleY(${value.toFixed(3)})`;
  }
}

function setBusy(value) {
  els.recordBtn.classList.toggle('is-busy', value);
  els.recordBtn.disabled = value;
  els.recordBtn.setAttribute('aria-busy', String(value));
}

function applyRecordingState({ recording, paused }) {
  state.recording = Boolean(recording);
  state.paused = Boolean(paused) && Boolean(recording);

  els.dock.classList.toggle('is-recording', state.recording);
  els.dock.classList.toggle('is-paused', state.paused);
  els.pauseBtn.hidden = !state.recording;
  els.stopBtn.hidden = !state.recording;
  els.muteBtn.hidden = !state.recording || !recorder?.hasMic;
  if (state.recording) updateMuteButton(recorder?.micMuted);
  els.titlebarRec.hidden = !state.recording;
  els.recordBtn.setAttribute('aria-label', state.recording ? 'Parar gravação' : 'Iniciar gravação');
  els.pauseIconUse.setAttribute('href', state.paused ? '#i-play' : '#i-pause');
  els.pauseLabel.textContent = state.paused ? 'Retomar' : 'Pausar';
  els.hint.textContent = state.recording
    ? (state.paused ? 'Gravação pausada. Retome quando quiser.' : 'Gravando. Pode minimizar: a captura continua.')
    : 'Escolha uma tela ou janela e toque para gravar.';

  if (state.recording) {
    els.meta.textContent = state.paused ? 'Pausado' : 'Gravando…';
  } else {
    if (autoStopTimer) {
      clearTimeout(autoStopTimer);
      autoStopTimer = null;
    }
    els.timer.textContent = '00:00:00';
    els.meta.textContent = 'Pronto para gravar';
    els.titlebarTime.textContent = '00:00';
    updateMeter(null);
    hideLiveStage();
    if (minimizedForRecording) {
      minimizedForRecording = false;
      window.aura.window.restore();
    }
  }
}

function showLiveStage(source) {
  els.liveStage.hidden = false;
  els.sourceGrid.hidden = true;
  els.sourceEmpty.hidden = true;
  els.regionEditor.hidden = true;
  els.stageHead.hidden = true;
  els.liveSourceName.textContent = 'Preparando captura…';
  els.webcamPreview.dataset.position = state.settings.webcamPosition || 'br';
  els.sceneSwitcher.hidden = false;
}

function hideLiveStage() {
  if (!els.liveStage) return;
  els.liveStage.hidden = true;
  els.stageHead.hidden = false;
  els.sceneSwitcher.hidden = true;
  if (els.webcamPreview) {
    els.webcamPreview.hidden = true;
    els.webcamPreview.srcObject = null;
  }
  renderRegionEditor();
}

async function handleRecord() {
  if (busy || countdownActive || recorder.stopping) return;
  if (recorder.active) {
    recorder.stop();
    return;
  }

  const source = state.sources.find((item) => item.id === state.selectedSourceId);
  if (!source && !isWayland()) {
    if (!state.sources.length) {
      toast('Carregando fontes…', 'Aguarde um instante e toque em gravar novamente.', 'info');
      refreshSources();
    } else {
      toast('Escolha uma fonte', 'Selecione uma tela ou janela para gravar.', 'warn');
    }
    return;
  }
  const captureSource = source || { id: null, name: 'Seletor do sistema', kind: 'screen' };

  busy = true;
  setBusy(true);
  showLiveStage(captureSource);
  try {
    await recorder.prepare({
      sourceId: captureSource.id,
      sourceName: captureSource.name,
      sourceKind: captureSource.kind,
      quality: state.settings.quality,
      micEnabled: Boolean(state.settings.micEnabled),
      micDeviceId: state.settings.micDeviceId,
      systemAudioEnabled: Boolean(state.settings.systemAudioEnabled),
      webcamEnabled: Boolean(state.settings.webcamEnabled),
      webcamDeviceId: state.settings.webcamDeviceId,
      webcamPosition: state.settings.webcamPosition,
      webcamSize: state.settings.webcamSize,
      webcamFrame: state.settings.webcamFrame,
      webcamShadow: state.settings.webcamShadow,
      webcamShape: state.settings.webcamShape,
      webcamMirror: state.settings.webcamMirror,
      webcamFilter: state.settings.webcamFilter,
      webcamX: state.settings.webcamX,
      webcamY: state.settings.webcamY,
      transition: state.settings.transition,
      region: region ? { ...region } : null,
      micVolume: state.settings.micVolume,
      systemVolume: state.settings.systemVolume,
      voiceBoost: Boolean(state.settings.voiceBoost),
      zoom: state.settings.zoom,
      zoomX: state.settings.zoomX,
      zoomY: state.settings.zoomY,
      overlayText: state.settings.overlayText,
      overlayTimer: Boolean(state.settings.overlayTimer),
      screenFilter: state.settings.screenFilter,
      vignette: Boolean(state.settings.vignette),
      webcamPreviewVideo: els.webcamPreview,
      compositeCanvas: els.liveComposite,
      previewVideo: els.livePreview,
    });
    refreshDevices();
    setSceneChips(recorder.scene);
    els.liveSourceName.textContent = captureSource.name;
    countdownActive = true;
    await runCountdown(state.settings.countdown);
    countdownActive = false;
    await recorder.begin();
    if (state.settings.minimizeOnRecord) {
      minimizedForRecording = true;
      window.aura.window.minimize();
    }
    const autoStopMinutes = Number(state.settings.autoStopMinutes) || 0;
    if (autoStopMinutes > 0) {
      autoStopTimer = setTimeout(() => {
        autoStopTimer = null;
        toast('Tempo limite', 'A gravação foi encerrada automaticamente.', 'info');
        recorder.stop();
      }, autoStopMinutes * 60000);
    }
  } catch (error) {
    countdownActive = false;
    recorder.dispose();
    hideLiveStage();
    toast('Não foi possível iniciar', error?.message || String(error), 'error');
  } finally {
    busy = false;
    setBusy(false);
  }
}

function handleSaved(entry) {
  toast('Gravação salva', entry.name, 'success');
  addSavedEntry(entry);
  if (state.settings.format === 'mp4') {
    convertEntry(entry, { auto: true });
  }
}

async function refreshDevices() {
  let devices = [];
  try {
    devices = await navigator.mediaDevices.enumerateDevices();
  } catch {
    devices = [];
  }
  state.micDevices = devices.filter((device) => device.kind === 'audioinput');
  state.webcamDevices = devices.filter((device) => device.kind === 'videoinput');
  fillDeviceSelect(els.micDevice, state.micDevices, 'Padrão do sistema', 'Dispositivo', state.settings.micDeviceId);
  fillDeviceSelect(els.webcamDevice, state.webcamDevices, 'Câmera padrão', 'Câmera', state.settings.webcamDeviceId);
}

function fillDeviceSelect(select, devices, defaultLabel, namePrefix, selectedId) {
  if (!select) return;
  select.innerHTML = [
    `<option value="">${defaultLabel}</option>`,
    ...devices.map((device, index) => (
      `<option value="${escapeHtml(device.deviceId)}">${escapeHtml(device.label || `${namePrefix} ${index + 1}`)}</option>`
    )),
  ].join('');
  select.value = devices.some((device) => device.deviceId === selectedId) ? selectedId : '';
}

/* Region picker ---------------------------------------------------------- */

function setRegionMode(enabled) {
  if (enabled) {
    const source = state.sources.find((item) => item.id === state.selectedSourceId);
    if (!source) {
      toast('Escolha uma fonte', 'Selecione uma tela ou janela antes de recortar.', 'warn');
      return;
    }
    if (!source.thumbnail) {
      toast('Sem prévia', 'Esta fonte não expôs uma imagem para recorte.', 'warn');
      return;
    }
  }
  regionMode = Boolean(enabled);
  els.regionToggle.classList.toggle('is-active', regionMode);
  renderRegionEditor();
}

function renderRegionEditor() {
  if (!els.regionEditor) return;
  if (!regionMode) {
    els.regionEditor.hidden = true;
    renderSources();
    return;
  }
  const source = state.sources.find((item) => item.id === state.selectedSourceId);
  if (!source) {
    regionMode = false;
    els.regionToggle.classList.remove('is-active');
    els.regionEditor.hidden = true;
    renderSources();
    return;
  }
  els.regionEditor.hidden = false;
  els.sourceGrid.hidden = true;
  els.sourceEmpty.hidden = true;
  if (els.regionImage.dataset.source !== source.id) {
    els.regionImage.dataset.source = source.id;
    els.regionImage.src = source.thumbnail || '';
  }
  if (els.regionImage.complete && els.regionImage.naturalWidth) {
    layoutRegionFrame();
    drawRegion();
  }
}

function layoutRegionFrame() {
  const image = els.regionImage;
  const editor = els.regionEditor;
  if (!image || !editor || editor.hidden) return;
  const aspect = (image.naturalWidth || 16) / (image.naturalHeight || 9);
  const toolbar = editor.querySelector('.region-toolbar');
  const availableWidth = editor.clientWidth - 4;
  const availableHeight = editor.clientHeight - (toolbar?.offsetHeight || 0) - 12;
  if (availableWidth <= 0 || availableHeight <= 0) return;
  let width = availableWidth;
  let height = width / aspect;
  if (height > availableHeight) {
    height = availableHeight;
    width = height * aspect;
  }
  els.regionFrame.style.width = `${Math.max(160, Math.floor(width))}px`;
  els.regionFrame.style.height = `${Math.max(90, Math.floor(height))}px`;
}

function drawRegion() {
  if (!els.regionSelection) return;
  if (!region) {
    els.regionSelection.hidden = true;
    return;
  }
  els.regionSelection.hidden = false;
  els.regionSelection.style.left = `${region.x * 100}%`;
  els.regionSelection.style.top = `${region.y * 100}%`;
  els.regionSelection.style.width = `${region.w * 100}%`;
  els.regionSelection.style.height = `${region.h * 100}%`;
  els.regionLabel.textContent = `${Math.round(region.w * 100)}% × ${Math.round(region.h * 100)}%`;
}

function regionPoint(event) {
  const rect = els.regionFrame.getBoundingClientRect();
  return {
    x: Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)),
    y: Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height)),
  };
}

function bindRegionPicker() {
  const frame = els.regionFrame;
  frame.addEventListener('pointerdown', (event) => {
    if (!regionMode) return;
    event.preventDefault();
    try { frame.setPointerCapture(event.pointerId); } catch { /* ignore */ }
    regionDragStart = regionPoint(event);
    region = { x: regionDragStart.x, y: regionDragStart.y, w: 0, h: 0 };
    drawRegion();
  });
  frame.addEventListener('pointermove', (event) => {
    if (!regionDragStart) return;
    const point = regionPoint(event);
    region = {
      x: Math.min(regionDragStart.x, point.x),
      y: Math.min(regionDragStart.y, point.y),
      w: Math.abs(point.x - regionDragStart.x),
      h: Math.abs(point.y - regionDragStart.y),
    };
    drawRegion();
  });
  const endDrag = () => {
    if (!regionDragStart) return;
    regionDragStart = null;
    if (!region || region.w < 0.03 || region.h < 0.03) region = null;
    drawRegion();
  };
  frame.addEventListener('pointerup', endDrag);
  frame.addEventListener('pointercancel', endDrag);
}

/* Free webcam placement -------------------------------------------------- */

function canvasPoint(event) {
  const canvas = els.liveComposite;
  const rect = canvas.getBoundingClientRect();
  const scale = Math.min(rect.width / canvas.width, rect.height / canvas.height);
  const drawWidth = canvas.width * scale;
  const drawHeight = canvas.height * scale;
  const offsetX = rect.left + (rect.width - drawWidth) / 2;
  const offsetY = rect.top + (rect.height - drawHeight) / 2;
  return {
    x: (event.clientX - offsetX) / drawWidth,
    y: (event.clientY - offsetY) / drawHeight,
  };
}

function bindWebcamDrag() {
  const canvas = els.liveComposite;
  let zoomClick = false;

  canvas.addEventListener('pointerdown', (event) => {
    if (!recorder || canvas.hidden || !canvas.width) return;
    const point = canvasPoint(event);
    if (recorder.scene === 'custom' && recorder.hitTestWebcam(point.x, point.y)) {
      event.preventDefault();
      draggingWebcam = true;
      try { canvas.setPointerCapture(event.pointerId); } catch { /* ignore */ }
      canvas.classList.add('is-dragging-webcam');
      return;
    }
    if ((recorder.getZoom?.() || 1) > 1) {
      zoomClick = true;
      recorder.setZoomCenter(point.x, point.y);
    }
  });

  canvas.addEventListener('pointermove', (event) => {
    if (!recorder || canvas.hidden || !canvas.width) return;
    const point = canvasPoint(event);
    if (draggingWebcam) {
      recorder.setWebcamCenter(point.x, point.y);
    } else if (recorder.scene === 'custom') {
      canvas.classList.toggle('is-over-webcam', recorder.hitTestWebcam(point.x, point.y));
    }
  });

  canvas.addEventListener('pointerup', async (event) => {
    canvas.classList.remove('is-dragging-webcam');
    canvas.classList.remove('is-over-webcam');
    if (draggingWebcam) {
      draggingWebcam = false;
      try { canvas.releasePointerCapture(event.pointerId); } catch { /* ignore */ }
      const center = recorder?.getWebcamCenter?.();
      if (center) await updateSettings({ webcamX: center.x, webcamY: center.y });
    }
    if (zoomClick) {
      zoomClick = false;
      const center = recorder?.getZoomCenter?.();
      if (center) await updateSettings({ zoomX: center.x, zoomY: center.y });
    }
  });

  canvas.addEventListener('pointerleave', () => {
    if (!draggingWebcam) canvas.classList.remove('is-over-webcam');
  });
}

export function shortcutToggleRecord() {
  handleRecord();
}

export function shortcutTogglePause() {
  if (recorder?.active) recorder.togglePause();
}
