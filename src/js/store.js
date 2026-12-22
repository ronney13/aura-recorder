// Shared renderer state and settings persistence.

export const QUALITY = {
  '4k30': { label: '4K · 30 fps', width: 3840, height: 2160, fps: 30, bitrate: 16000000 },
  '1080p60': { label: 'Full HD · 60 fps', width: 1920, height: 1080, fps: 60, bitrate: 8000000 },
  '1080p30': { label: 'Full HD · 30 fps', width: 1920, height: 1080, fps: 30, bitrate: 5000000 },
  '720p30': { label: 'HD · 30 fps', width: 1280, height: 720, fps: 30, bitrate: 3000000 },
};

export const DEFAULTS = {
  saveDir: '',
  quality: '1080p60',
  format: 'webm',
  keepOriginal: false,
  countdown: 3,
  micEnabled: true,
  systemAudioEnabled: true,
  micDeviceId: '',
  micVolume: 1,
  systemVolume: 1,
  voiceBoost: false,
  webcamEnabled: false,
  webcamDeviceId: '',
  webcamPosition: 'br',
  webcamSize: 'md',
  webcamFrame: 'ring',
  webcamShadow: true,
  webcamMirror: true,
  webcamShape: 'rounded',
  webcamFilter: 'none',
  webcamX: 0.82,
  webcamY: 0.82,
  transition: 'fade',
  zoom: 1,
  zoomX: 0.5,
  zoomY: 0.5,
  overlayText: '',
  overlayTimer: false,
  savedScenes: [],
  minimizeOnRecord: false,
  screenFilter: 'none',
  vignette: false,
  autoStopMinutes: 0,
  theme: 'system',
  ffmpegPath: '',
  openFolderAfterSave: false,
};

export const state = {
  info: null,
  settings: { ...DEFAULTS },
  sources: [],
  sourceKind: 'screen',
  selectedSourceId: null,
  micDevices: [],
  webcamDevices: [],
  library: [],
  view: 'record',
  systemDark: true,
  recording: false,
  paused: false,
};

export async function loadSettings() {
  const saved = await window.aura.getSettings();
  state.settings = { ...DEFAULTS, ...saved };
  return state.settings;
}

export async function updateSettings(patch) {
  const saved = await window.aura.setSettings(patch);
  state.settings = { ...DEFAULTS, ...saved };
  document.dispatchEvent(new CustomEvent('aura:settings', { detail: state.settings }));
  return state.settings;
}
