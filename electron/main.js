'use strict';

/**
 * Aura Recorder - main process
 * Owns the window, capture session, on-disk library and FFmpeg conversion.
 */

const {
  app, BrowserWindow, Menu, dialog, desktopCapturer, globalShortcut,
  ipcMain, nativeTheme, powerSaveBlocker, session, shell,
} = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const crypto = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');

app.setName('Aura Recorder');

const isWindows = process.platform === 'win32';
const isLinux = process.platform === 'linux';
const isMac = process.platform === 'darwin';
const isWayland = isLinux && process.env.XDG_SESSION_TYPE === 'wayland';

if (isLinux) {
  // PipeWire screen capture (Wayland) + portal friendly defaults.
  app.commandLine.appendSwitch('enable-features', 'WebRTCPipeWireCapturer');
  app.commandLine.appendSwitch('ozone-platform-hint', 'auto');
}

const APP_ROOT = path.join(__dirname, '..');
const SMOKE_TEST = process.env.AURA_SMOKE === '1';

if (SMOKE_TEST) {
  // Isolated profile + files while the smoke test runs.
  app.setPath('userData', path.join(app.getPath('temp'), 'aura-recorder-smoke-profile'));
}

const SETTINGS_DEFAULTS = {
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
  theme: isLinux ? 'system' : 'dark',
  ffmpegPath: '',
  openFolderAfterSave: false,
};

const QUALITY_PRESETS = new Set(['4k30', '1080p60', '1080p30', '720p30']);

let mainWindow = null;
let selectedSourceId = null;
let wantsSystemAudio = false;
let recordingActive = false;
let powerBlockerId = null;
let quitting = false;
let ffmpegCache = undefined;
let sourceCache = { at: 0, items: [] };
const activeRecordings = new Map();
const converting = new Set();
const conversionJobs = new Map();
const ffmpegChildren = new Set();

// A conversion that stops reporting progress is killed instead of blocking
// the library (and file deletion) forever.
setInterval(() => {
  for (const job of conversionJobs.values()) {
    if (job.child && Date.now() - job.lastProgress > 120000) {
      job.stalled = true;
      try {
        job.child.kill();
      } catch {
        /* ignore */
      }
    }
  }
}, 15000).unref?.();

/* ------------------------------------------------------------------ */
/* Persistence                                                         */
/* ------------------------------------------------------------------ */

function userFile(name) {
  return path.join(app.getPath('userData'), name);
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(file, value) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(value, null, 2), 'utf8');
  } catch (err) {
    console.error('[aura] failed to write', file, err);
  }
}

function appendLog(message) {
  try {
    const file = userFile('aura.log');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, `[${new Date().toISOString()}] ${String(message).slice(0, 8000)}\n`, 'utf8');
  } catch {
    /* logging must never break the app */
  }
}

function getSettings() {
  return { ...SETTINGS_DEFAULTS, ...readJson(userFile('settings.json'), {}) };
}

function setSettings(patch) {
  const next = getSettings();
  if (patch && typeof patch === 'object') {
    for (const key of Object.keys(SETTINGS_DEFAULTS)) {
      if (Object.prototype.hasOwnProperty.call(patch, key)) next[key] = patch[key];
    }
  }
  if (!QUALITY_PRESETS.has(next.quality)) next.quality = SETTINGS_DEFAULTS.quality;
  if (!['webm', 'mp4'].includes(next.format)) next.format = 'webm';
  next.countdown = Math.max(0, Math.min(10, Number(next.countdown) || 0));
  next.micEnabled = Boolean(next.micEnabled);
  next.systemAudioEnabled = Boolean(next.systemAudioEnabled);
  next.keepOriginal = Boolean(next.keepOriginal);
  next.openFolderAfterSave = Boolean(next.openFolderAfterSave);
  next.saveDir = typeof next.saveDir === 'string' ? next.saveDir : '';
  next.micDeviceId = typeof next.micDeviceId === 'string' ? next.micDeviceId : '';
  next.webcamEnabled = Boolean(next.webcamEnabled);
  next.webcamDeviceId = typeof next.webcamDeviceId === 'string' ? next.webcamDeviceId : '';
  next.webcamPosition = ['br', 'bl', 'tr', 'tl'].includes(next.webcamPosition) ? next.webcamPosition : 'br';
  next.webcamSize = ['sm', 'md', 'lg'].includes(next.webcamSize) ? next.webcamSize : 'md';
  next.webcamFrame = ['ring', 'glass', 'none'].includes(next.webcamFrame) ? next.webcamFrame : 'ring';
  next.webcamShadow = Boolean(next.webcamShadow);
  next.webcamMirror = Boolean(next.webcamMirror);
  next.webcamShape = ['rounded', 'circle'].includes(next.webcamShape) ? next.webcamShape : 'rounded';
  next.webcamFilter = ['none', 'mono', 'warm', 'cool', 'soft'].includes(next.webcamFilter) ? next.webcamFilter : 'none';
  const clamp01 = (value, fallback) => {
    const number = Number(value);
    return Number.isFinite(number) ? Math.min(1, Math.max(0, number)) : fallback;
  };
  next.webcamX = clamp01(next.webcamX, 0.82);
  next.webcamY = clamp01(next.webcamY, 0.82);
  const volume = (value) => {
    const number = Number(value);
    return Number.isFinite(number) ? Math.min(2, Math.max(0, number)) : 1;
  };
  next.micVolume = volume(next.micVolume);
  next.systemVolume = volume(next.systemVolume);
  next.voiceBoost = Boolean(next.voiceBoost);
  next.zoom = Math.min(3, Math.max(1, Number(next.zoom) || 1));
  next.zoomX = clamp01(next.zoomX, 0.5);
  next.zoomY = clamp01(next.zoomY, 0.5);
  next.overlayText = typeof next.overlayText === 'string' ? next.overlayText.slice(0, 80) : '';
  next.overlayTimer = Boolean(next.overlayTimer);
  next.savedScenes = sanitizeSavedScenes(next.savedScenes);
  next.minimizeOnRecord = Boolean(next.minimizeOnRecord);
  next.screenFilter = ['none', 'vivid', 'soft', 'contrast', 'mono'].includes(next.screenFilter) ? next.screenFilter : 'none';
  next.vignette = Boolean(next.vignette);
  next.autoStopMinutes = Math.min(240, Math.max(0, Number(next.autoStopMinutes) || 0));
  next.transition = ['fade', 'black', 'slide', 'wipe', 'zoom'].includes(next.transition) ? next.transition : 'fade';
  next.theme = ['system', 'light', 'dark'].includes(next.theme) ? next.theme : 'system';
  next.ffmpegPath = typeof next.ffmpegPath === 'string' ? next.ffmpegPath : '';
  writeJson(userFile('settings.json'), next);
  ffmpegCache = undefined;
  return next;
}

function resolveSaveDir(settings = getSettings()) {
  if (settings.saveDir) return settings.saveDir;
  let videos;
  try {
    videos = app.getPath('videos');
  } catch {
    videos = app.getPath('documents');
  }
  return path.join(videos, 'Aura Recorder');
}

function readLibrary() {
  const data = readJson(userFile('library.json'), { entries: [] });
  if (!data || !Array.isArray(data.entries)) return { entries: [] };
  return data;
}

function writeLibrary(library) {
  writeJson(userFile('library.json'), library);
}

function decorateEntry(entry) {
  return {
    ...entry,
    url: pathToFileURL(entry.path).href,
    exists: fs.existsSync(entry.path),
  };
}

function listLibrary() {
  const library = readLibrary();
  const valid = library.entries.filter((entry) => entry && entry.path && fs.existsSync(entry.path));
  if (valid.length !== library.entries.length) {
    library.entries = valid;
    writeLibrary(library);
  }
  return valid
    .slice()
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    .map(decorateEntry);
}

/* ------------------------------------------------------------------ */
/* FFmpeg                                                              */
/* ------------------------------------------------------------------ */

function ffmpegCandidates() {
  const settings = getSettings();
  const candidates = [];
  if (settings.ffmpegPath && typeof settings.ffmpegPath === 'string') {
    candidates.push({ command: settings.ffmpegPath, source: 'custom' });
  }
  try {
    const bundled = require('ffmpeg-static');
    if (bundled) {
      candidates.push({
        command: bundled.replace('app.asar', 'app.asar.unpacked'),
        source: 'bundled',
      });
    }
  } catch {
    /* ffmpeg-static is optional at runtime */
  }
  candidates.push({ command: isWindows ? 'ffmpeg.exe' : 'ffmpeg', source: 'system' });
  return candidates;
}

function systemFfmpegExists() {
  try {
    const probe = isWindows ? 'where.exe' : 'which';
    const result = spawnSync(probe, ['ffmpeg'], { stdio: 'ignore', windowsHide: true });
    return result.status === 0;
  } catch {
    return false;
  }
}

function findFfmpeg() {
  if (ffmpegCache !== undefined) return ffmpegCache;
  let found = null;
  for (const candidate of ffmpegCandidates()) {
    if (candidate.source === 'system') {
      if (systemFfmpegExists()) found = candidate;
      break;
    }
    if (fs.existsSync(candidate.command)) {
      found = candidate;
      break;
    }
  }
  ffmpegCache = found;
  return found;
}

function convertRecording(entryId) {
  if (converting.has(entryId)) {
    return Promise.reject(new Error('Esta gravação já está sendo convertida.'));
  }
  const library = readLibrary();
  const entry = library.entries.find((item) => item.id === entryId);
  if (!entry) return Promise.reject(new Error('Gravação não encontrada.'));
  if (entry.path.toLowerCase().endsWith('.mp4')) {
    return Promise.reject(new Error('Esta gravação já está em MP4.'));
  }
  if (!fs.existsSync(entry.path)) {
    return Promise.reject(new Error('O arquivo da gravação não existe mais.'));
  }

  converting.add(entryId);
  const job = { entryId, child: null, cancelled: false, stalled: false, lastProgress: Date.now() };
  conversionJobs.set(entryId, job);
  const outPath = entry.path.replace(/\.[^.\\/]+$/, '') + '.mp4';
  const duration = Number(entry.duration) || 0;

  return new Promise((resolve, reject) => {
    const candidates = ffmpegCandidates();
    let index = 0;
    let settled = false;

    const finish = async (err) => {
      if (settled) return;
      settled = true;
      converting.delete(entryId);
      conversionJobs.delete(entryId);

      if (err) {
        await fsp.rm(outPath, { force: true }).catch(() => {});
        if (job.cancelled) {
          resolve(null);
          return;
        }
        reject(err);
        return;
      }

      try {
        const stat = await fsp.stat(outPath);
        const fresh = readLibrary();
        const target = fresh.entries.find((item) => item.id === entryId);
        if (target) {
          if (getSettings().keepOriginal) {
            target.originalPath = target.originalPath || target.path;
          } else {
            await fsp.rm(target.path, { force: true }).catch(() => {});
          }
          target.path = outPath;
          target.name = path.basename(outPath);
          target.mime = 'video/mp4';
          target.size = stat.size;
          target.convertedAt = Date.now();
          writeLibrary(fresh);
          resolve(decorateEntry(target));
        } else {
          resolve(null);
        }
        sendToRenderer('convert:progress', { id: entryId, percent: 100, done: true });
      } catch (error) {
        reject(error);
      }
    };

    const tryNext = () => {
      if (index >= candidates.length) {
        finish(new Error('FFmpeg não foi encontrado. Instale o FFmpeg ou configure o caminho nas preferências.'));
        return;
      }
      const candidate = candidates[index++];
      runFfmpeg(candidate.command, entry.path, outPath, duration, entryId, job, (err, recoverable) => {
        if (!err) return finish();
        if (!recoverable) return finish(err);
        tryNext();
      });
    };

    tryNext();
  });
}

function runFfmpeg(command, input, output, duration, entryId, job, done) {
  let child;
  try {
    child = spawn(command, [
      '-hide_banner', '-y',
      '-i', input,
      '-map', '0:v:0', '-map', '0:a?',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '192k',
      '-movflags', '+faststart',
      '-progress', 'pipe:1', '-nostats',
      output,
    ], { windowsHide: true });
  } catch (err) {
    done(err, true);
    return;
  }

  job.child = child;
  ffmpegChildren.add(child);
  let stderr = '';
  let stdout = '';
  let settled = false;
  const settle = (err, recoverable) => {
    if (settled) return;
    settled = true;
    done(err, recoverable);
  };

  child.stdout.on('data', (data) => {
    stdout += data.toString();
    const lines = stdout.split('\n');
    stdout = lines.pop() || '';
    for (const line of lines) {
      const [key, value] = line.trim().split('=');
      if (!key) continue;
      job.lastProgress = Date.now();
      if (key === 'out_time_ms' && duration > 0) {
        const seconds = Number(value) / 1_000_000;
        const percent = Math.max(0, Math.min(99, (seconds / duration) * 100));
        sendToRenderer('convert:progress', { id: entryId, percent, done: false });
      }
    }
  });

  child.stderr.on('data', (data) => {
    stderr += data.toString();
    if (stderr.length > 20000) stderr = stderr.slice(-20000);
  });

  child.on('error', (err) => {
    ffmpegChildren.delete(child);
    job.child = null;
    settle(err, true);
  });

  child.on('close', (code) => {
    ffmpegChildren.delete(child);
    job.child = null;
    if (code === 0) {
      settle();
    } else if (job.cancelled) {
      settle(new Error('Conversão cancelada.'), false);
    } else if (job.stalled) {
      settle(new Error('A conversão ficou sem resposta e foi encerrada.'), false);
    } else {
      const tail = stderr.trim().split('\n').slice(-4).join('\n');
      settle(new Error(`A conversão falhou (código ${code}).\n${tail}`), false);
    }
  });
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function sendToRenderer(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function pad(value) {
  return String(value).padStart(2, '0');
}

function gtkThemeName() {
  if (!isLinux) return '';
  for (const schema of ['org.gnome.desktop.interface', 'org.cinnamon.desktop.interface']) {
    const result = spawnSync('gsettings', ['get', schema, 'gtk-theme'], { encoding: 'utf8', windowsHide: true });
    if (result.status === 0 && result.stdout.trim()) {
      return result.stdout.trim().replace(/^'|'$/g, '');
    }
  }
  return process.env.GTK_THEME || '';
}

function sanitizeSavedScenes(value) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 12).map((scene) => {
    if (!scene || typeof scene !== 'object') return null;
    const x = Number(scene.x);
    const y = Number(scene.y);
    return {
      id: typeof scene.id === 'string' && scene.id ? scene.id.slice(0, 40) : crypto.randomUUID(),
      name: (typeof scene.name === 'string' && scene.name.trim() ? scene.name.trim() : 'Cena').slice(0, 40),
      x: Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0.82,
      y: Number.isFinite(y) ? Math.min(1, Math.max(0, y)) : 0.82,
      size: ['sm', 'md', 'lg'].includes(scene.size) ? scene.size : 'md',
      shape: ['rounded', 'circle'].includes(scene.shape) ? scene.shape : 'rounded',
      frame: ['ring', 'glass', 'none'].includes(scene.frame) ? scene.frame : 'ring',
      filter: ['none', 'mono', 'warm', 'cool', 'soft'].includes(scene.filter) ? scene.filter : 'none',
      mirror: scene.mirror !== false,
    };
  }).filter(Boolean);
}

function formatStamp(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;
}

function uniquePath(dir, base, extension) {
  let candidate = path.join(dir, `${base}.${extension}`);
  let counter = 2;
  while (fs.existsSync(candidate)) {
    candidate = path.join(dir, `${base} (${counter}).${extension}`);
    counter += 1;
  }
  return candidate;
}

function setRecordingActive(active) {
  recordingActive = Boolean(active);
  if (recordingActive && powerBlockerId === null) {
    powerBlockerId = powerSaveBlocker.start('prevent-display-sleep');
  } else if (!recordingActive && powerBlockerId !== null) {
    powerSaveBlocker.stop(powerBlockerId);
    powerBlockerId = null;
  }
}

async function discardActiveRecordings() {
  for (const [token, recording] of activeRecordings) {
    try {
      recording.stream.destroy();
      await fsp.rm(recording.tempPath, { force: true });
    } catch {
      /* best effort */
    }
    activeRecordings.delete(token);
  }
  setRecordingActive(false);
}

async function cancelConversion(entryId) {
  const job = conversionJobs.get(entryId);
  if (!job) return;
  job.cancelled = true;
  converting.delete(entryId);
  conversionJobs.delete(entryId);
  await new Promise((resolve) => {
    if (!job.child || job.child.exitCode !== null) {
      resolve();
      return;
    }
    const timer = setTimeout(resolve, 3000);
    job.child.once('close', () => {
      clearTimeout(timer);
      resolve();
    });
    try {
      job.child.kill();
    } catch {
      clearTimeout(timer);
      resolve();
    }
  });
}

async function deleteRecording(entryId) {
  await cancelConversion(entryId);
  const library = readLibrary();
  const entry = library.entries.find((item) => item.id === entryId);
  if (!entry) return false;
  for (const target of [entry.path, entry.originalPath].filter(Boolean)) {
    await fsp.rm(target, { force: true }).catch(() => {});
  }
  library.entries = library.entries.filter((item) => item.id !== entryId);
  writeLibrary(library);
  return true;
}

async function extractAudio(entryId) {
  const library = readLibrary();
  const entry = library.entries.find((item) => item.id === entryId);
  if (!entry) throw new Error('Gravação não encontrada.');
  if (!fs.existsSync(entry.path)) throw new Error('O arquivo da gravação não existe mais.');
  const ffmpeg = findFfmpeg();
  if (!ffmpeg) throw new Error('FFmpeg não encontrado. Instale o FFmpeg para extrair áudio.');
  const outPath = entry.path.replace(/\.[^.\\/]+$/, '') + '.mp3';

  await new Promise((resolve, reject) => {
    const child = spawn(ffmpeg.command, [
      '-hide_banner', '-y', '-i', entry.path,
      '-vn', '-c:a', 'libmp3lame', '-q:a', '2',
      outPath,
    ], { windowsHide: true });
    let stderr = '';
    child.stderr.on('data', (data) => {
      stderr += data.toString();
      if (stderr.length > 8000) stderr = stderr.slice(-8000);
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`Não foi possível extrair o áudio (código ${code}).\n${stderr.trim().split('\n').slice(-3).join('\n')}`));
    });
  });

  if (!SMOKE_TEST) shell.showItemInFolder(outPath);
  return outPath;
}
async function cleanupStaleParts(directory) {
  try {
    const entries = await fsp.readdir(directory);
    const cutoff = Date.now() - 12 * 60 * 60 * 1000;
    for (const name of entries) {
      if (!name.endsWith('.part')) continue;
      const full = path.join(directory, name);
      try {
        const stat = await fsp.stat(full);
        if (stat.mtimeMs < cutoff) await fsp.rm(full, { force: true });
      } catch {
        /* ignore */
      }
    }
  } catch {
    /* directory may not exist yet */
  }
}

/* ------------------------------------------------------------------ */
/* Window                                                              */
/* ------------------------------------------------------------------ */

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1240,
    height: 800,
    minWidth: 1020,
    minHeight: 660,
    show: false,
    frame: false,
    backgroundColor: '#0b0b14',
    title: 'Aura Recorder',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      backgroundThrottling: false,
    },
  });

  mainWindow.loadFile(path.join(APP_ROOT, 'src', 'index.html'));

  if (SMOKE_TEST) {
    mainWindow.webContents.on('console-message', (...args) => {
      const details = args[1] && typeof args[1] === 'object' ? args[1] : { message: args[2], level: args[1] };
      console.log(`[renderer:${details.level ?? 'log'}] ${details.message}`);
    });
    mainWindow.webContents.on('did-fail-load', (_event, code, description) => {
      console.error('[smoke] failed to load:', code, description);
    });
    mainWindow.webContents.on('did-finish-load', () => {
      console.log('[smoke] renderer loaded');

      const smokeSaveDir = path.join(app.getPath('temp'), 'aura-recorder-smoke-files');
      setTimeout(async () => {
        try {
          const snapshot = await mainWindow.webContents.executeJavaScript(`(async () => {
            const ui = {
              navItems: document.querySelectorAll('.nav-item').length,
              sourceCards: document.querySelectorAll('.source-card').length,
              version: document.querySelector('#versionChip')?.textContent,
              platform: document.querySelector('#platformPill')?.textContent?.trim(),
              engine: document.querySelector('#engineLabel')?.textContent,
              fatal: document.body.innerText.includes('não conseguiu iniciar'),
            };
            const themeSelect = document.querySelector('#themeSelect');
            themeSelect.value = 'light';
            themeSelect.dispatchEvent(new Event('change'));
            await new Promise((resolve) => setTimeout(resolve, 300));
            const forcedLight = document.documentElement.dataset.theme;
            themeSelect.value = 'dark';
            themeSelect.dispatchEvent(new Event('change'));
            await new Promise((resolve) => setTimeout(resolve, 300));
            const forcedDark = document.documentElement.dataset.theme;
            await window.aura.setSettings({ saveDir: ${JSON.stringify(smokeSaveDir)} });
            const session = await window.aura.recording.begin({ extension: 'webm' });
            const bytes = new Uint8Array([26, 69, 223, 163, 1, 2, 3, 4, 5, 6, 7, 8]);
            window.aura.recording.chunk(session.token, bytes);
            const entry = await window.aura.recording.finish(session.token, {
              duration: 2.5, thumb: null, width: 640, height: 360,
              mime: 'video/webm', sourceName: 'smoke', sourceKind: 'window',
            });
            const listed = await window.aura.library.list();
            await window.aura.library.remove(entry.id);
            const afterDelete = await window.aura.library.list();
            await window.aura.setSettings({ saveDir: '' });
            return { ...ui, forcedLight, forcedDark, entry: entry.name, entrySize: entry.size, expectedSize: bytes.length, listed: listed.length, afterDelete: afterDelete.length };
          })()`);
          console.log('[smoke] dom', JSON.stringify(snapshot));
        } catch (error) {
          console.error('[smoke] check failed', error);
        }

        try {
          const ffmpeg = findFfmpeg();
          if (ffmpeg) {
            await fsp.mkdir(smokeSaveDir, { recursive: true });
            const testWebm = path.join(smokeSaveDir, 'smoke-source.webm');
            const generated = spawnSync(ffmpeg.command, [
              '-hide_banner', '-y',
              '-f', 'lavfi', '-i', 'testsrc=duration=2:size=320x180:rate=30',
              '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
              '-c:v', 'libvpx', '-c:a', 'libopus', '-shortest', testWebm,
            ], { windowsHide: true });
            if (generated.status === 0) {
              const stat = await fsp.stat(testWebm);
              const library = readLibrary();
              const id = crypto.randomUUID();
              library.entries.push({
                id, name: path.basename(testWebm), path: testWebm, thumb: null,
                duration: 2, size: stat.size, width: 320, height: 180,
                mime: 'video/webm', sourceName: 'smoke', sourceKind: 'screen', createdAt: Date.now(),
              });
              writeLibrary(library);
              const converted = await convertRecording(id);
              const mp4Stat = await fsp.stat(converted.path);
              console.log('[smoke] converted', JSON.stringify({ name: converted.name, size: mp4Stat.size }));
              await fsp.rm(converted.path, { force: true });
            } else {
              console.error('[smoke] could not generate test video');
            }
            const library = readLibrary();
            library.entries = [];
            writeLibrary(library);
          } else {
            console.log('[smoke] ffmpeg unavailable, skipping conversion test');
          }
        } catch (error) {
          console.error('[smoke] conversion check failed', error);
        }

        try {
          const ffmpeg = findFfmpeg();
          if (ffmpeg) {
            // Regression: deleting while a conversion runs must cancel it and
            // remove both files instead of throwing.
            const slowWebm = path.join(smokeSaveDir, 'smoke-slow.webm');
            const generated = spawnSync(ffmpeg.command, [
              '-hide_banner', '-y',
              '-f', 'lavfi', '-i', 'testsrc=duration=12:size=1280x720:rate=30',
              '-c:v', 'libvpx', '-b:v', '6M', slowWebm,
            ], { windowsHide: true });
            if (generated.status === 0) {
              const stat = await fsp.stat(slowWebm);
              const library = readLibrary();
              const id = crypto.randomUUID();
              library.entries.push({
                id, name: path.basename(slowWebm), path: slowWebm, thumb: null,
                duration: 12, size: stat.size, width: 1280, height: 720,
                mime: 'video/webm', sourceName: 'smoke', sourceKind: 'screen', createdAt: Date.now(),
              });
              writeLibrary(library);
              const conversion = convertRecording(id).then((value) => value).catch((error) => ({ error }));
              await new Promise((resolve) => setTimeout(resolve, 600));
              const deleted = await deleteRecording(id);
              const outcome = await conversion;
              console.log('[smoke] delete-while-converting', JSON.stringify({
                deleted,
                outcome: outcome === null ? 'cancelled' : outcome?.error ? 'error' : 'converted',
                stillInLibrary: readLibrary().entries.some((entry) => entry.id === id),
                sourceExists: fs.existsSync(slowWebm),
              }));
              const leftover = readLibrary();
              leftover.entries = [];
              writeLibrary(leftover);
            }
          }
        } catch (error) {
          console.error('[smoke] delete-while-converting check failed', error);
        }

        try {
          const ffmpeg = findFfmpeg();
          if (ffmpeg) {
            const audioSource = path.join(smokeSaveDir, 'smoke-audio.webm');
            const generated = spawnSync(ffmpeg.command, [
              '-hide_banner', '-y',
              '-f', 'lavfi', '-i', 'testsrc=duration=2:size=320x180:rate=30',
              '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
              '-c:v', 'libvpx', '-c:a', 'libopus', '-shortest', audioSource,
            ], { windowsHide: true });
            if (generated.status === 0) {
              const stat = await fsp.stat(audioSource);
              const library = readLibrary();
              const id = crypto.randomUUID();
              library.entries.push({
                id, name: 'smoke-audio.webm', path: audioSource, thumb: null,
                duration: 2, size: stat.size, width: 320, height: 180,
                mime: 'video/webm', sourceName: 'smoke', sourceKind: 'screen', createdAt: Date.now(),
              });
              writeLibrary(library);
              const mp3 = await extractAudio(id);
              const mp3Stat = await fsp.stat(mp3);
              console.log('[smoke] audio-extracted', JSON.stringify({ file: path.basename(mp3), size: mp3Stat.size }));
              await fsp.rm(mp3, { force: true });
              await fsp.rm(audioSource, { force: true });
              const cleaned = readLibrary();
              cleaned.entries = [];
              writeLibrary(cleaned);
            }
          }
        } catch (error) {
          console.error('[smoke] extract-audio check failed', error);
        }

        await fsp.rm(smokeSaveDir, { recursive: true, force: true }).catch(() => {});
        app.quit();
      }, 4000);
    });
  }

  mainWindow.once('ready-to-show', () => {
    if (SMOKE_TEST) return;
    mainWindow.show();
    sendToRenderer('window:state', { maximized: mainWindow.isMaximized() });
  });

  mainWindow.on('maximize', () => sendToRenderer('window:state', { maximized: true }));
  mainWindow.on('unmaximize', () => sendToRenderer('window:state', { maximized: false }));

  mainWindow.on('close', (event) => {
    if (recordingActive && !quitting) {
      event.preventDefault();
      const choice = dialog.showMessageBoxSync(mainWindow, {
        type: 'warning',
        buttons: ['Continuar gravando', 'Sair e descartar'],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
        title: 'Gravação em andamento',
        message: 'Há uma gravação em andamento.',
        detail: 'Se você sair agora, a gravação atual será descartada.',
      });
      if (choice === 1) {
        quitting = true;
        mainWindow.close();
      }
    }
  });

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (url !== mainWindow.webContents.getURL()) event.preventDefault();
  });
  mainWindow.webContents.on('render-process-gone', () => {
    discardActiveRecordings();
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

/* ------------------------------------------------------------------ */
/* Session / capture                                                   */
/* ------------------------------------------------------------------ */

function setupSession() {
  const ses = session.defaultSession;

  // On Wayland the xdg-desktop-portal owns source selection (PipeWire), so we
  // must not intercept getDisplayMedia with our own picker.
  if (!isWayland) {
    ses.setDisplayMediaRequestHandler((request, callback) => {
      if (!selectedSourceId) {
        callback({});
        return;
      }
      const respond = (source) => {
        if (!source) {
          callback({});
          return;
        }
        const response = { video: source };
        if (request.audioRequested && wantsSystemAudio && (isWindows || isMac)) {
          response.audio = 'loopback';
        }
        callback(response);
      };
      // Reuse the sources enumerated for the picker when they are fresh; this
      // saves a full (and slow) desktopCapturer pass when recording starts.
      const cached = sourceCache.items.find((item) => item.id === selectedSourceId);
      if (cached && Date.now() - sourceCache.at < 60000) {
        respond(cached);
        return;
      }
      desktopCapturer
        .getSources({ types: ['screen', 'window'] })
        .then((sources) => respond(sources.find((item) => item.id === selectedSourceId)))
        .catch(() => callback({}));
    }, { useSystemPicker: false });
  }

  ses.setPermissionRequestHandler((_webContents, permission, callback) => {
    if (['media', 'display-capture', 'audioCapture', 'videoCapture'].includes(permission)) {
      callback(true);
      return;
    }
    callback(false);
  });

  ses.setPermissionCheckHandler((_webContents, permission) => (
    ['media', 'display-capture', 'audioCapture', 'videoCapture'].includes(permission)
  ));
}

/* ------------------------------------------------------------------ */
/* IPC                                                                 */
/* ------------------------------------------------------------------ */

function registerIpc() {
  ipcMain.handle('app:info', () => {
    const ffmpeg = findFfmpeg();
    return {
      name: app.getName(),
      version: app.getVersion(),
      electron: process.versions.electron,
      platform: process.platform,
      arch: process.arch,
      systemVersion: process.getSystemVersion(),
      sessionType: process.env.XDG_SESSION_TYPE || (isWindows ? 'windows' : ''),
      systemDark: nativeTheme.shouldUseDarkColors,
      gtkTheme: gtkThemeName(),
      packaged: app.isPackaged,
      ffmpeg: {
        available: Boolean(ffmpeg),
        source: ffmpeg ? ffmpeg.source : null,
        command: ffmpeg ? ffmpeg.command : null,
      },
      saveDir: resolveSaveDir(),
      userData: app.getPath('userData'),
    };
  });

  ipcMain.handle('sources:list', async () => {
    const sources = await desktopCapturer.getSources({
      types: ['screen', 'window'],
      thumbnailSize: { width: 480, height: 270 },
      fetchWindowIcons: true,
    });
    sourceCache = { at: Date.now(), items: sources };
    return sources.map((source) => ({
      id: source.id,
      name: source.name || 'Sem título',
      kind: source.id.startsWith('screen:') ? 'screen' : 'window',
      thumbnail: source.thumbnail && !source.thumbnail.isEmpty() ? source.thumbnail.toDataURL() : null,
      appIcon: source.appIcon && !source.appIcon.isEmpty() ? source.appIcon.toDataURL() : null,
    }));
  });

  ipcMain.handle('capture:prepare', (_event, options = {}) => {
    selectedSourceId = typeof options.sourceId === 'string' ? options.sourceId : null;
    wantsSystemAudio = Boolean(options.systemAudio);
    return { ok: Boolean(selectedSourceId) };
  });

  ipcMain.handle('settings:get', () => getSettings());
  ipcMain.handle('settings:set', (_event, patch) => setSettings(patch));

  ipcMain.on('log:write', (_event, message) => appendLog(`[renderer] ${message}`));

  ipcMain.handle('log:open', async () => {
    const file = userFile('aura.log');
    try {
      if (!fs.existsSync(file)) {
        fs.writeFileSync(file, `Aura Recorder ${app.getVersion()} - ${process.platform} ${process.arch}\n`, 'utf8');
      }
    } catch {
      /* ignore */
    }
    const error = await shell.openPath(file);
    return { ok: !error, error };
  });

  ipcMain.handle('dialog:pick-folder', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Escolha onde salvar as gravações',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    return result.filePaths[0];
  });

  ipcMain.handle('shell:open-path', async (_event, target) => {
    if (typeof target !== 'string' || !target) return { ok: false };
    if (!fs.existsSync(target)) return { ok: false, error: 'Caminho não encontrado.' };
    const error = await shell.openPath(target);
    return { ok: !error, error };
  });

  ipcMain.handle('shell:show-item', (_event, target) => {
    if (typeof target !== 'string' || !fs.existsSync(target)) return false;
    shell.showItemInFolder(target);
    return true;
  });

  ipcMain.handle('library:list', () => listLibrary());

  ipcMain.handle('library:reveal', (_event, id) => {
    const entry = readLibrary().entries.find((item) => item.id === id);
    if (!entry || !fs.existsSync(entry.path)) return false;
    shell.showItemInFolder(entry.path);
    return true;
  });

  ipcMain.handle('library:open-folder', async () => {
    const dir = resolveSaveDir();
    await fsp.mkdir(dir, { recursive: true });
    const error = await shell.openPath(dir);
    return { ok: !error, error };
  });

  ipcMain.handle('library:delete', (_event, id) => deleteRecording(id));

  ipcMain.handle('library:convert', (_event, id) => convertRecording(id));
  ipcMain.handle('library:extract-audio', (_event, id) => extractAudio(id));

  ipcMain.handle('recording:begin', async (_event, meta = {}) => {
    const settings = getSettings();
    const dir = resolveSaveDir(settings);
    try {
      await fsp.mkdir(dir, { recursive: true });
    } catch (error) {
      throw new Error(`Não foi possível acessar a pasta "${dir}": ${error.message}. Escolha outra pasta em Ajustes → Gravações.`);
    }
    await cleanupStaleParts(dir);

    const extension = meta.extension === 'mp4' ? 'mp4' : 'webm';
    const finalPath = uniquePath(dir, `Aura ${formatStamp(new Date())}`, extension);
    const tempPath = `${finalPath}.part`;
    const stream = fs.createWriteStream(tempPath);

    await new Promise((resolve, reject) => {
      stream.once('open', resolve);
      stream.once('error', (error) => {
        reject(new Error(`Não foi possível criar o arquivo em "${dir}": ${error.message}`));
      });
    });

    const token = crypto.randomUUID();
    const recording = {
      token,
      finalPath,
      tempPath,
      stream,
      bytes: 0,
      streamError: null,
      meta: { ...meta, extension },
      createdAt: Date.now(),
    };
    stream.on('error', (error) => {
      console.error('[aura] recording stream error', error);
      recording.streamError = error;
    });
    activeRecordings.set(token, recording);
    setRecordingActive(true);
    return { token, path: finalPath };
  });

  ipcMain.on('recording:chunk', (_event, payload = {}) => {
    const recording = activeRecordings.get(payload.token);
    if (!recording || !payload.data) return;
    try {
      const buffer = Buffer.from(payload.data);
      recording.bytes += buffer.length;
      recording.stream.write(buffer);
    } catch (err) {
      console.error('[aura] chunk write failed', err);
    }
  });

  ipcMain.handle('recording:finish', async (_event, payload = {}) => {
    const recording = activeRecordings.get(payload.token);
    if (!recording) throw new Error('Sessão de gravação não encontrada.');
    try {
      await new Promise((resolve, reject) => {
        recording.stream.once('error', reject);
        recording.stream.end(() => {
          if (recording.streamError) reject(recording.streamError);
          else resolve();
        });
      });
      await fsp.rename(recording.tempPath, recording.finalPath);

      const stat = await fsp.stat(recording.finalPath);
      const meta = { ...recording.meta, ...(payload.meta || {}) };
      const entry = {
        id: crypto.randomUUID(),
        name: path.basename(recording.finalPath),
        path: recording.finalPath,
        thumb: meta.thumb || null,
        duration: Number(meta.duration) || 0,
        size: stat.size,
        width: Number(meta.width) || 0,
        height: Number(meta.height) || 0,
        mime: meta.mime || 'video/webm',
        sourceName: meta.sourceName || '',
        sourceKind: meta.sourceKind || 'screen',
        createdAt: Date.now(),
      };

      const library = readLibrary();
      library.entries.push(entry);
      writeLibrary(library);

      if (getSettings().openFolderAfterSave) {
        shell.showItemInFolder(recording.finalPath);
      }
      return decorateEntry(entry);
    } catch (error) {
      recording.stream.destroy();
      await fsp.rm(recording.tempPath, { force: true }).catch(() => {});
      throw error;
    } finally {
      activeRecordings.delete(payload.token);
      setRecordingActive(false);
    }
  });

  ipcMain.handle('recording:cancel', async (_event, payload = {}) => {
    const recording = activeRecordings.get(payload.token);
    if (!recording) return false;
    recording.stream.destroy();
    await fsp.rm(recording.tempPath, { force: true }).catch(() => {});
    activeRecordings.delete(payload.token);
    setRecordingActive(false);
    return true;
  });

  ipcMain.handle('recording:active', (_event, active) => {
    setRecordingActive(active);
    return true;
  });

  ipcMain.on('window:minimize', () => mainWindow?.minimize());
  ipcMain.on('window:restore', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });
  ipcMain.on('window:toggle-maximize', () => {
    if (!mainWindow) return;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
  });
  ipcMain.on('window:close', () => mainWindow?.close());
  ipcMain.handle('window:state', () => ({ maximized: mainWindow ? mainWindow.isMaximized() : false }));
}

/* ------------------------------------------------------------------ */
/* Lifecycle                                                           */
/* ------------------------------------------------------------------ */

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    if (isWindows) app.setAppUserModelId('com.aura.recorder');
    Menu.setApplicationMenu(null);
    registerIpc();
    setupSession();
    createWindow();
    registerShortcuts();

    nativeTheme.on('updated', () => {
      sendToRenderer('theme:changed', { dark: nativeTheme.shouldUseDarkColors });
    });

    try {
      await cleanupStaleParts(resolveSaveDir());
    } catch {
      /* ignore */
    }
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });

  app.on('window-all-closed', () => {
    if (!isMac) app.quit();
  });

  app.on('before-quit', () => {
    quitting = true;
    globalShortcut.unregisterAll();
    discardActiveRecordings();
    for (const child of ffmpegChildren) {
      try {
        child.kill();
      } catch {
        /* ignore */
      }
    }
  });
}

process.on('unhandledRejection', (reason) => {
  appendLog(`[main] unhandled rejection: ${reason?.stack || reason}`);
});

function registerShortcuts() {
  const shortcuts = [
    ['CommandOrControl+Shift+R', 'toggle-record'],
    ['CommandOrControl+Shift+P', 'toggle-pause'],
  ];
  for (const [accelerator, action] of shortcuts) {
    try {
      globalShortcut.register(accelerator, () => sendToRenderer('shortcut', action));
    } catch {
      /* shortcut may be taken or unsupported (Wayland) */
    }
  }
}
