// Capture engine: screen stream + audio mixing + MediaRecorder.
// Chunks are streamed to the main process and written to disk as they arrive.

import { state, QUALITY } from './store.js';

const BAR_COUNT = 22;

function isWindows() {
  return state.info?.platform === 'win32';
}

function isMac() {
  return state.info?.platform === 'darwin';
}

function pickMime() {
  const candidates = [
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=vp9,opus',
    'video/webm',
  ];
  for (const mime of candidates) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(mime)) {
      return { mime, extension: 'webm' };
    }
  }
  return { mime: '', extension: 'webm' };
}

function captureErrorMessage(error) {
  if (!error) return 'Não foi possível capturar a tela.';
  const name = error.name || '';
  if (name === 'NotAllowedError') return 'A captura foi bloqueada pelo sistema. Verifique as permissões de gravação de tela e tente novamente.';
  if (name === 'NotFoundError') return 'Nenhuma tela ou janela disponível para captura.';
  if (name === 'NotReadableError') return 'O sistema não conseguiu ler a tela. Feche outros apps de captura e tente de novo.';
  if (name === 'OverconstrainedError') return 'A qualidade escolhida não é suportada por esta tela. Tente outra qualidade.';
  if (name === 'AbortError') return 'A captura foi interrompida. Tente novamente.';
  return `Não foi possível capturar a tela (${name || 'erro'}: ${error.message || error}).`;
}

export class Recorder {
  constructor(handlers = {}) {
    this.handlers = handlers;
    this.options = null;
    this.mediaRecorder = null;
    this.stream = null;
    this.displayStream = null;
    this.micStream = null;
    this.monitorStream = null;
    this.webcamStream = null;
    this.compositeStream = null;
    this.canvas = null;
    this.canvasContext = null;
    this.drawTimer = null;
    this.targetFps = 30;
    this.scene = 'screen';
    this.transitionCanvas = null;
    this.transitionAt = 0;
    this.transitionActive = false;
    this.transitionStyle = 'fade';
    this.audioContext = null;
    this.analyser = null;
    this.frequencyData = null;
    this.micGain = null;
    this.micMuted = false;
    this.systemGains = [];
    this.token = null;
    this.mime = 'video/webm';
    this.bitrate = 8000000;
    this.bytes = 0;
    this.writeQueue = Promise.resolve();
    this.tickTimer = null;
    this.meterRaf = null;
    this.startedAt = 0;
    this.accumulated = 0;
    this.paused = false;
    this.stopping = false;
    this.failed = false;
    this.videoSettings = { width: 0, height: 0 };
  }

  get active() {
    return Boolean(this.mediaRecorder) && this.mediaRecorder.state !== 'inactive';
  }

  get hasMic() {
    return Boolean(this.micGain);
  }

  async prepare(options) {
    this.options = options;
    this.failed = false;
    this.stopping = false;
    this.paused = false;
    this.accumulated = 0;
    this.bytes = 0;
    this.token = null;
    this.writeQueue = Promise.resolve();

    await window.aura.prepareCapture({
      sourceId: options.sourceId,
      systemAudio: Boolean(options.systemAudioEnabled),
    });

    const quality = QUALITY[options.quality] || QUALITY['1080p60'];
    this.bitrate = quality.bitrate;

    const systemAudioThroughCapture = Boolean(options.systemAudioEnabled) && (isWindows() || isMac());
    const videoConstraints = {
      frameRate: { ideal: quality.fps, max: quality.fps },
      width: { max: quality.width },
      height: { max: quality.height },
    };

    // Capture is attempted from the richest setup to the most compatible one:
    // full quality + system audio -> video only -> plain video.
    let displayStream = null;
    let lastError = null;
    const attempts = [];
    if (systemAudioThroughCapture) attempts.push({ video: videoConstraints, audio: true });
    attempts.push({ video: videoConstraints, audio: false });
    attempts.push({ video: true, audio: false });

    for (let index = 0; index < attempts.length; index += 1) {
      try {
        displayStream = await navigator.mediaDevices.getDisplayMedia(attempts[index]);
        if (index > 0 && systemAudioThroughCapture) {
          this.handlers.onWarning?.('Áudio do sistema indisponível', 'A gravação seguirá sem a saída de áudio do computador.');
        } else if (index === attempts.length - 1 && index > 0) {
          this.handlers.onWarning?.('Qualidade reduzida', 'Sua tela não aceitou as restrições escolhidas; gravando no formato nativo.');
        }
        break;
      } catch (error) {
        lastError = error;
      }
    }
    if (!displayStream) {
      throw new Error(captureErrorMessage(lastError));
    }
    this.displayStream = displayStream;

    const audioSources = [];

    const displayAudio = this.displayStream.getAudioTracks()[0];
    if (displayAudio) audioSources.push({ track: displayAudio, gain: 0.9, role: 'system' });

    if (options.micEnabled) {
      try {
        this.micStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            deviceId: options.micDeviceId ? { exact: options.micDeviceId } : undefined,
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
          video: false,
        });
        const micTrack = this.micStream.getAudioTracks()[0];
        if (micTrack) audioSources.push({ track: micTrack, gain: 1.15, role: 'mic' });
      } catch {
        this.handlers.onWarning?.('Microfone indisponível', 'A gravação seguirá sem a sua voz.');
      }
    }

    // On Linux the system audio comes from a PipeWire/PulseAudio monitor source.
    if (options.systemAudioEnabled && !isWindows() && !isMac()) {
      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const monitor = devices.find((device) => device.kind === 'audioinput' && /monitor/i.test(device.label));
        if (monitor) {
          this.monitorStream = await navigator.mediaDevices.getUserMedia({
            audio: { deviceId: { exact: monitor.deviceId } },
            video: false,
          });
          const monitorTrack = this.monitorStream.getAudioTracks()[0];
          if (monitorTrack) audioSources.push({ track: monitorTrack, gain: 0.9, role: 'system' });
        } else {
          this.handlers.onWarning?.('Áudio do sistema no Linux', 'Nenhuma fonte "Monitor" encontrada. Ative um monitor de saída no PipeWire/PulseAudio.');
        }
      } catch {
        this.handlers.onWarning?.('Áudio do sistema no Linux', 'Não foi possível capturar a saída de áudio do sistema.');
      }
    }

    const videoTrack = this.displayStream.getVideoTracks()[0];
    if (!videoTrack) throw new Error('Nenhum vídeo foi capturado. Selecione outra fonte.');

    videoTrack.addEventListener('ended', () => {
      if (this.active && !this.stopping) this.stop();
    });

    if (options.previewVideo) {
      options.previewVideo.srcObject = this.displayStream;
      try {
        await options.previewVideo.play();
      } catch {
        /* preview is a nicety */
      }
    }

    // getSettings() may omit dimensions on Windows display capture, so the
    // preview element is the reliable source for the composite canvas size.
    const trackSettings = videoTrack.getSettings?.() || {};
    this.videoSettings = {
      width: trackSettings.width || options.previewVideo?.videoWidth || 0,
      height: trackSettings.height || options.previewVideo?.videoHeight || 0,
    };

    if ((!this.videoSettings.width || !this.videoSettings.height) && options.previewVideo) {
      await new Promise((resolve) => {
        const video = options.previewVideo;
        if (video.videoWidth) {
          resolve();
          return;
        }
        const timer = setTimeout(resolve, 1000);
        video.addEventListener('loadedmetadata', () => {
          clearTimeout(timer);
          resolve();
        }, { once: true });
      });
      this.videoSettings = {
        width: options.previewVideo.videoWidth || this.videoSettings.width,
        height: options.previewVideo.videoHeight || this.videoSettings.height,
      };
    }

    if (options.webcamEnabled) {
      await this.startWebcam(options);
    }

    const needsComposite = Boolean(this.webcamStream)
      || Boolean(this.options?.region)
      || this.getZoom() > 1
      || Boolean(this.options?.overlayText)
      || Boolean(this.options?.overlayTimer)
      || (this.options?.screenFilter && this.options.screenFilter !== 'none')
      || Boolean(this.options?.vignette);
    let outputVideoTrack = videoTrack;
    if (needsComposite) {
      this.setupComposite(quality);
      const compositeTrack = this.compositeStream?.getVideoTracks()[0];
      if (compositeTrack) outputVideoTrack = compositeTrack;
    }

    const mixedAudio = await this.mixAudio(audioSources).catch((error) => {
      console.error('[aura] audio mix failed', error);
      window.aura.log?.(`audio mix failed: ${error?.name || 'Error'}: ${error?.message || error}`);
      this.handlers.onWarning?.('Áudio indisponível', 'Seguindo com a gravação apenas de vídeo.');
      return null;
    });
    this.stream = new MediaStream([outputVideoTrack, ...(mixedAudio ? [mixedAudio] : [])]);
    return true;
  }

  async startWebcam(options) {
    try {
      this.webcamStream = await navigator.mediaDevices.getUserMedia({
        video: {
          deviceId: options.webcamDeviceId ? { exact: options.webcamDeviceId } : undefined,
          width: { ideal: 1280 },
          height: { ideal: 720 },
          frameRate: { ideal: 30 },
        },
        audio: false,
      });
      const camTrack = this.webcamStream.getVideoTracks()[0];
      if (!camTrack) throw new Error('A webcam não forneceu vídeo.');
      const preview = options.webcamPreviewVideo;
      if (preview) {
        preview.srcObject = this.webcamStream;
        preview.dataset.position = options.webcamPosition || 'br';
        preview.hidden = false;
        try {
          await preview.play();
        } catch {
          /* preview is a nicety */
        }
      }
    } catch (error) {
      window.aura.log?.(`webcam failed: ${error?.name || 'Error'}: ${error?.message || error}`);
      this.handlers.onWarning?.('Câmera indisponível', 'A gravação seguirá sem a webcam.');
      this.webcamStream?.getTracks().forEach((track) => track.stop());
      this.webcamStream = null;
      if (options.webcamPreviewVideo) {
        options.webcamPreviewVideo.hidden = true;
        options.webcamPreviewVideo.srcObject = null;
      }
    }
  }

  setupComposite(quality) {
    const screen = this.options?.previewVideo;
    const baseWidth = screen?.videoWidth || this.videoSettings.width;
    const baseHeight = screen?.videoHeight || this.videoSettings.height;
    if (!baseWidth || !baseHeight) return;

    const region = this.options?.region;
    const width = region ? Math.max(16, Math.round((baseWidth * region.w) / 2) * 2) : baseWidth;
    const height = region ? Math.max(16, Math.round((baseHeight * region.h) / 2) * 2) : baseHeight;
    this.videoSettings = { width, height };

    // A smaller output needs less bitrate; keep a floor for crisp text.
    const areaRatio = (width * height) / (baseWidth * baseHeight);
    this.bitrate = Math.max(2_000_000, Math.round(this.bitrate * Math.max(0.35, areaRatio)));

    const canvas = this.options?.compositeCanvas || document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    this.canvas = canvas;
    this.canvasContext = canvas.getContext('2d', { alpha: false });
    if (!this.canvasContext) return;
    this.scene = this.webcamStream ? 'screen-cam' : 'screen';
    this.transitionStyle = this.options?.transition || 'fade';
    this.targetFps = Math.min(Number(quality.fps) || 30, 30);
    const interval = Math.max(15, Math.round(1000 / this.targetFps));
    // setInterval keeps compositing alive when the window is minimized.
    this.drawTimer = setInterval(() => this.drawCompositeFrame(), interval);
    this.compositeStream = this.canvas.captureStream(this.targetFps);
    if (this.options?.compositeCanvas) {
      this.options.compositeCanvas.hidden = false;
    }
  }

  drawCompositeFrame() {
    const context = this.canvasContext;
    if (!context) return;
    const { width, height } = this.videoSettings;
    try {
      const transitioning = this.transitionActive && this.transitionCanvas;
      const progress = transitioning ? Math.min(1, (performance.now() - this.transitionAt) / 450) : 1;
      const eased = progress < 0.5
        ? 2 * progress * progress
        : 1 - ((-2 * progress + 2) ** 2) / 2;

      if (transitioning && this.transitionStyle === 'slide') {
        context.save();
        context.translate(-eased * width, 0);
        context.drawImage(this.transitionCanvas, 0, 0, width, height);
        context.translate(width, 0);
        this.drawScene(context, width, height);
        context.restore();
      } else if (transitioning && this.transitionStyle === 'wipe') {
        context.drawImage(this.transitionCanvas, 0, 0, width, height);
        context.save();
        context.beginPath();
        context.rect(0, 0, eased * width, height);
        context.clip();
        this.drawScene(context, width, height);
        context.restore();
        context.fillStyle = 'rgba(255, 255, 255, 0.35)';
        context.fillRect(Math.max(0, eased * width - 2), 0, 2, height);
      } else if (transitioning && this.transitionStyle === 'zoom') {
        context.drawImage(this.transitionCanvas, 0, 0, width, height);
        const scale = 1.06 - 0.06 * eased;
        context.save();
        context.globalAlpha = eased;
        context.translate(width / 2, height / 2);
        context.scale(scale, scale);
        context.translate(-width / 2, -height / 2);
        this.drawScene(context, width, height);
        context.restore();
      } else {
        this.drawScene(context, width, height);
        if (transitioning) {
          if (this.transitionStyle === 'black') {
            if (progress < 0.5) {
              context.drawImage(this.transitionCanvas, 0, 0, width, height);
            }
            context.fillStyle = `rgba(0, 0, 0, ${1 - Math.abs(1 - progress * 2)})`;
            context.fillRect(0, 0, width, height);
          } else {
            context.save();
            context.globalAlpha = 1 - eased;
            context.drawImage(this.transitionCanvas, 0, 0, width, height);
            context.restore();
          }
        }
      }

      this.drawOverlay(context, width, height);

      if (this.options?.vignette) drawVignette(context, width, height);

      if (transitioning && progress >= 1) {
        this.transitionActive = false;
        this.transitionCanvas = null;
      }
    } catch {
      /* skip a damaged frame */
    }
  }

  drawScene(context, width, height) {
    const cam = this.options?.webcamPreviewVideo;
    const camReady = Boolean(cam && cam.readyState >= 2 && cam.videoWidth);

    if (this.scene === 'cam' && camReady) {
      drawCamInto(context, cam, 0, 0, width, height, this.webcamStyle());
      return;
    }

    if (this.scene === 'split' && camReady) {
      const margin = Math.round(width * 0.018);
      const gap = Math.round(width * 0.014);
      const camWidth = Math.round(width * 0.3);
      const areaHeight = height - margin * 2;
      const screenWidth = width - camWidth - gap - margin * 2;
      const radius = Math.round(Math.min(areaHeight, screenWidth) * 0.03);

      context.save();
      context.beginPath();
      context.roundRect(margin, margin, screenWidth, areaHeight, radius);
      context.clip();
      this.drawScreenInto(context, margin, margin, screenWidth, areaHeight);
      context.restore();

      const camX = margin + screenWidth + gap;
      context.save();
      context.beginPath();
      context.roundRect(camX, margin, camWidth, areaHeight, radius);
      context.clip();
      drawCamInto(context, cam, camX, margin, camWidth, areaHeight, this.webcamStyle());
      context.restore();

      const lineWidth = Math.max(2, Math.round(width * 0.0018));
      context.save();
      context.strokeStyle = 'rgba(255, 255, 255, 0.78)';
      context.lineWidth = lineWidth;
      context.beginPath();
      context.roundRect(camX + lineWidth / 2, margin + lineWidth / 2, camWidth - lineWidth, areaHeight - lineWidth, radius);
      context.stroke();
      context.restore();
      return;
    }

    this.drawScreenInto(context, 0, 0, width, height);

    if (this.scene === 'screen-cam' && camReady) {
      drawWebcamBubble(context, cam, width, height, this.webcamConfig(false));
    } else if (this.scene === 'custom' && camReady) {
      drawWebcamBubble(context, cam, width, height, this.webcamConfig(true));
    }
  }

  drawScreenInto(context, dx, dy, dw, dh) {
    const screen = this.options?.previewVideo;
    if (!screen || screen.readyState < 2) return;
    const videoWidth = screen.videoWidth;
    const videoHeight = screen.videoHeight;
    const region = this.options?.region;
    let sourceX = region ? region.x * videoWidth : 0;
    let sourceY = region ? region.y * videoHeight : 0;
    let sourceWidth = region ? Math.max(1, region.w * videoWidth) : videoWidth;
    let sourceHeight = region ? Math.max(1, region.h * videoHeight) : videoHeight;

    const zoom = this.getZoom();
    if (zoom > 1) {
      const zoomedWidth = sourceWidth / zoom;
      const zoomedHeight = sourceHeight / zoom;
      const centerX = Number(this.options?.zoomX ?? 0.5);
      const centerY = Number(this.options?.zoomY ?? 0.5);
      sourceX += Math.min(Math.max(centerX * sourceWidth - zoomedWidth / 2, 0), sourceWidth - zoomedWidth);
      sourceY += Math.min(Math.max(centerY * sourceHeight - zoomedHeight / 2, 0), sourceHeight - zoomedHeight);
      sourceWidth = zoomedWidth;
      sourceHeight = zoomedHeight;
    }

    const scale = Math.max(dw / sourceWidth, dh / sourceHeight);
    const cropWidth = dw / scale;
    const cropHeight = dh / scale;
    const filter = SCREEN_FILTER_CSS[this.options?.screenFilter];
    context.save();
    if (filter) context.filter = filter;
    context.drawImage(
      screen,
      sourceX + (sourceWidth - cropWidth) / 2,
      sourceY + (sourceHeight - cropHeight) / 2,
      cropWidth,
      cropHeight,
      dx,
      dy,
      dw,
      dh,
    );
    context.restore();
  }

  drawOverlay(context, width, height) {
    const text = String(this.options?.overlayText || '').trim();
    const showTimer = Boolean(this.options?.overlayTimer);
    if (!text && !showTimer) return;
    const parts = [];
    if (text) parts.push(text);
    if (showTimer) parts.push(formatElapsed(this.elapsedSeconds()));
    const label = parts.join('  ·  ');
    const fontSize = Math.max(14, Math.round(height * 0.028));
    context.save();
    context.font = `600 ${fontSize}px "Segoe UI", Ubuntu, Cantarell, sans-serif`;
    const metrics = context.measureText(label);
    const paddingX = fontSize * 0.7;
    const paddingY = fontSize * 0.42;
    const pillWidth = metrics.width + paddingX * 2;
    const pillHeight = fontSize + paddingY * 2;
    const margin = Math.round(width * 0.022);
    const x = margin;
    const y = height - pillHeight - margin;
    context.fillStyle = 'rgba(6, 6, 12, 0.62)';
    context.beginPath();
    context.roundRect(x, y, pillWidth, pillHeight, pillHeight / 2);
    context.fill();
    context.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    context.lineWidth = Math.max(1, Math.round(height * 0.0016));
    context.beginPath();
    context.roundRect(x + 0.5, y + 0.5, pillWidth - 1, pillHeight - 1, pillHeight / 2);
    context.stroke();
    context.fillStyle = 'rgba(255, 255, 255, 0.92)';
    context.textBaseline = 'middle';
    context.fillText(label, x + paddingX, y + pillHeight / 2);
    context.restore();
  }

  async mixAudio(sources) {
    if (!sources.length) {
      this.analyser = null;
      return null;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    this.audioContext = new AudioCtx();
    if (this.audioContext.state === 'suspended') {
      await this.audioContext.resume().catch(() => {});
    }
    this.micGain = null;
    this.micMuted = false;
    this.systemGains = [];
    this.voiceHighpass = null;
    this.voiceCompressor = null;
    const destination = this.audioContext.createMediaStreamDestination();
    this.analyser = this.audioContext.createAnalyser();
    this.analyser.fftSize = 512;
    this.analyser.smoothingTimeConstant = 0.75;
    this.frequencyData = new Uint8Array(this.analyser.frequencyBinCount);

    for (const { track, gain, role } of sources) {
      const input = this.audioContext.createMediaStreamSource(new MediaStream([track]));
      const gainNode = this.audioContext.createGain();
      const volume = role === 'mic'
        ? Number(this.options?.micVolume ?? 1)
        : role === 'system' ? Number(this.options?.systemVolume ?? 1) : 1;
      const effectiveGain = (gain ?? 1) * (Number.isFinite(volume) ? volume : 1);
      gainNode.gain.value = effectiveGain;

      if (role === 'mic') {
        this.voiceHighpass = this.audioContext.createBiquadFilter();
        this.voiceHighpass.type = 'highpass';
        this.voiceCompressor = this.audioContext.createDynamicsCompressor();
        input.connect(this.voiceHighpass);
        this.voiceHighpass.connect(this.voiceCompressor);
        this.voiceCompressor.connect(gainNode);
        this.micGain = { node: gainNode, base: gain ?? 1, value: effectiveGain };
        this.applyVoiceBoost();
      } else {
        input.connect(gainNode);
        if (role === 'system') this.systemGains.push({ node: gainNode, base: gain ?? 1 });
      }

      gainNode.connect(destination);
      // MediaStreamAudioDestinationNode has no outputs, so the meter taps
      // the gain stage instead of the destination.
      gainNode.connect(this.analyser);
    }
    return destination.stream.getAudioTracks()[0] || null;
  }

  applyVoiceBoost() {
    const on = Boolean(this.options?.voiceBoost);
    if (this.voiceHighpass) this.voiceHighpass.frequency.value = on ? 90 : 10;
    if (this.voiceCompressor) {
      this.voiceCompressor.threshold.value = on ? -24 : 0;
      this.voiceCompressor.knee.value = on ? 30 : 0;
      this.voiceCompressor.ratio.value = on ? 4 : 1;
      this.voiceCompressor.attack.value = 0.003;
      this.voiceCompressor.release.value = 0.25;
    }
  }

  setVoiceBoost(enabled) {
    if (this.options) this.options.voiceBoost = Boolean(enabled);
    this.applyVoiceBoost();
  }

  setMicVolume(value) {
    const volume = Math.min(2, Math.max(0, Number(value) || 0));
    if (this.options) this.options.micVolume = volume;
    if (this.micGain) {
      this.micGain.value = this.micGain.base * volume;
      this.micGain.node.gain.value = this.micMuted ? 0 : this.micGain.value;
    }
  }

  setSystemVolume(value) {
    const volume = Math.min(2, Math.max(0, Number(value) || 0));
    if (this.options) this.options.systemVolume = volume;
    for (const item of this.systemGains || []) item.node.gain.value = item.base * volume;
  }

  setMicMuted(muted) {
    this.micMuted = Boolean(muted);
    if (this.micGain) this.micGain.node.gain.value = this.micMuted ? 0 : this.micGain.value;
    return this.micMuted;
  }

  toggleMicMute() {
    return this.setMicMuted(!this.micMuted);
  }

  async begin() {
    if (!this.stream) throw new Error('A captura não foi preparada.');
    const videoTrack = this.stream.getVideoTracks()[0];
    if (!videoTrack || videoTrack.readyState !== 'live') {
      throw new Error('A fonte escolhida foi encerrada antes de começar.');
    }

    const mimeInfo = pickMime();
    const recorderOptions = {
      videoBitsPerSecond: this.bitrate,
      audioBitsPerSecond: 160000,
    };
    if (mimeInfo.mime) recorderOptions.mimeType = mimeInfo.mime;

    let mediaRecorder;
    try {
      mediaRecorder = new MediaRecorder(this.stream, recorderOptions);
    } catch (error) {
      const videoOnly = new MediaStream(this.stream.getVideoTracks());
      window.aura.log?.(`MediaRecorder fallback: ${error?.name || 'Error'}: ${error?.message || error}`);
      this.handlers.onWarning?.('Áudio incompatível', 'Gravando apenas o vídeo.');
      mediaRecorder = new MediaRecorder(videoOnly, { videoBitsPerSecond: this.bitrate });
      this.stream = videoOnly;
    }
    this.mediaRecorder = mediaRecorder;
    this.mime = this.mediaRecorder.mimeType || mimeInfo.mime || 'video/webm';
    const extension = this.mime.includes('mp4') ? 'mp4' : 'webm';

    const session = await window.aura.recording.begin({ extension });
    this.token = session.token;

    this.mediaRecorder.addEventListener('dataavailable', (event) => {
      if (!event.data || !event.data.size) return;
      const blob = event.data;
      this.bytes += blob.size;
      this.writeQueue = this.writeQueue
        .then(async () => {
          const buffer = new Uint8Array(await blob.arrayBuffer());
          if (this.token) window.aura.recording.chunk(this.token, buffer);
        })
        .catch((error) => console.error('[aura] chunk error', error));
    });

    this.mediaRecorder.addEventListener('stop', () => this.finalize());
    this.mediaRecorder.addEventListener('error', (event) => {
      this.fail(event.error || new Error('A gravação falhou inesperadamente.'));
    });

    try {
      this.mediaRecorder.start(1000);
    } catch (error) {
      const token = this.token;
      this.token = null;
      if (token) await window.aura.recording.cancel(token).catch(() => {});
      throw error;
    }
    this.startedAt = performance.now();
    this.paused = false;
    this.startClock();
    this.handlers.onStateChange?.({ recording: true, paused: false });
  }

  pause() {
    if (!this.mediaRecorder || this.mediaRecorder.state !== 'recording') return;
    this.mediaRecorder.pause();
    this.accumulated += performance.now() - this.startedAt;
    this.startedAt = 0;
    this.paused = true;
    this.handlers.onStateChange?.({ recording: true, paused: true });
  }

  resume() {
    if (!this.mediaRecorder || this.mediaRecorder.state !== 'paused') return;
    this.mediaRecorder.resume();
    this.startedAt = performance.now();
    this.paused = false;
    this.handlers.onStateChange?.({ recording: true, paused: false });
  }

  togglePause() {
    if (this.paused) this.resume();
    else this.pause();
  }

  setWebcamPosition(position) {
    if (!this.options) return;
    this.options.webcamPosition = ['br', 'bl', 'tr', 'tl'].includes(position) ? position : 'br';
  }

  setWebcamSize(size) {
    if (!this.options) return;
    this.options.webcamSize = ['sm', 'md', 'lg'].includes(size) ? size : 'md';
  }

  setWebcamFrame(frame) {
    if (!this.options) return;
    this.options.webcamFrame = ['ring', 'glass', 'none'].includes(frame) ? frame : 'ring';
  }

  setWebcamShadow(enabled) {
    if (!this.options) return;
    this.options.webcamShadow = Boolean(enabled);
  }

  setWebcamStyle(patch = {}) {
    if (!this.options) return;
    if (typeof patch.mirror === 'boolean') this.options.webcamMirror = patch.mirror;
    if (['rounded', 'circle'].includes(patch.shape)) this.options.webcamShape = patch.shape;
    if (['none', 'mono', 'warm', 'cool', 'soft'].includes(patch.filter)) this.options.webcamFilter = patch.filter;
  }

  webcamStyle() {
    return {
      mirror: this.options?.webcamMirror !== false,
      filter: this.options?.webcamFilter || 'none',
    };
  }

  setWebcamCenter(x, y) {
    if (!this.options) return;
    this.options.webcamX = Math.min(1, Math.max(0, x));
    this.options.webcamY = Math.min(1, Math.max(0, y));
  }

  getWebcamCenter() {
    return {
      x: Number(this.options?.webcamX ?? 0.82),
      y: Number(this.options?.webcamY ?? 0.82),
    };
  }

  hitTestWebcam(nx, ny) {
    if (!this.canvas) return false;
    const rect = webcamRect(this.canvas.width, this.canvas.height, this.webcamConfig(this.scene === 'custom'));
    const px = nx * this.canvas.width;
    const py = ny * this.canvas.height;
    const pad = Math.max(8, rect.width * 0.06);
    return px >= rect.x - pad && px <= rect.x + rect.width + pad
      && py >= rect.y - pad && py <= rect.y + rect.height + pad;
  }

  webcamConfig(custom) {
    return {
      position: this.options?.webcamPosition || 'br',
      scale: webcamScale(this.options?.webcamSize),
      center: custom ? { x: Number(this.options?.webcamX ?? 0.82), y: Number(this.options?.webcamY ?? 0.82) } : null,
      shadow: this.options?.webcamShadow !== false,
      frame: this.options?.webcamFrame || 'ring',
      ...this.webcamStyle(),
      shape: this.options?.webcamShape || 'rounded',
    };
  }

  setScene(scene) {
    if (!['screen', 'screen-cam', 'split', 'custom', 'cam'].includes(scene)) return;
    if (scene !== 'screen' && !this.webcamStream) return;
    if (scene === this.scene) return;
    if (!this.canvas || !this.canvasContext) {
      this.scene = scene;
      return;
    }
    if (!this.transitionCanvas) this.transitionCanvas = document.createElement('canvas');
    this.transitionCanvas.width = this.canvas.width;
    this.transitionCanvas.height = this.canvas.height;
    const context = this.transitionCanvas.getContext('2d');
    context.drawImage(this.canvas, 0, 0);
    this.transitionAt = performance.now();
    this.transitionActive = true;
    this.scene = scene;
  }

  setTransition(style) {
    this.transitionStyle = ['fade', 'black', 'slide', 'wipe', 'zoom'].includes(style) ? style : 'fade';
    if (this.options) this.options.transition = this.transitionStyle;
  }

  setZoom(value) {
    if (this.options) this.options.zoom = Math.min(3, Math.max(1, Number(value) || 1));
  }

  getZoom() {
    return Math.min(3, Math.max(1, Number(this.options?.zoom) || 1));
  }

  setZoomCenter(x, y) {
    if (!this.options) return;
    const clamp01 = (value) => {
      const number = Number(value);
      return Number.isFinite(number) ? Math.min(1, Math.max(0, number)) : 0.5;
    };
    this.options.zoomX = clamp01(x);
    this.options.zoomY = clamp01(y);
  }

  getZoomCenter() {
    return { x: Number(this.options?.zoomX ?? 0.5), y: Number(this.options?.zoomY ?? 0.5) };
  }

  setOverlayText(text) {
    if (this.options) this.options.overlayText = String(text ?? '').slice(0, 80);
  }

  setOverlayTimer(enabled) {
    if (this.options) this.options.overlayTimer = Boolean(enabled);
  }

  setScreenFilter(filter) {
    if (!this.options) return;
    this.options.screenFilter = ['none', 'vivid', 'soft', 'contrast', 'mono'].includes(filter) ? filter : 'none';
  }

  setVignette(enabled) {
    if (this.options) this.options.vignette = Boolean(enabled);
  }

  stop() {
    if (!this.mediaRecorder || this.mediaRecorder.state === 'inactive' || this.stopping) return;
    this.stopping = true;
    this.mediaRecorder.stop();
  }

  elapsedSeconds() {
    let ms = this.accumulated;
    if (!this.paused && this.startedAt) ms += performance.now() - this.startedAt;
    return Math.max(0, ms / 1000);
  }

  startClock() {
    this.tickTimer = setInterval(() => {
      this.handlers.onTick?.({
        elapsed: this.elapsedSeconds(),
        bytes: this.bytes,
        paused: this.paused,
      });
    }, 200);
    this.noFrameTimer = setTimeout(() => {
      if (this.bytes === 0 && this.active) {
        this.handlers.onWarning?.('Nenhuma imagem capturada', 'Se você escolheu uma janela, tente capturar a tela inteira.');
      }
    }, 8000);
    this.startMeter();
  }

  startMeter() {
    if (!this.analyser || !this.frequencyData) {
      this.handlers.onLevel?.(null);
      return;
    }
    const levels = new Array(BAR_COUNT).fill(0);
    const loop = () => {
      if (!this.analyser) return;
      this.analyser.getByteFrequencyData(this.frequencyData);
      const bins = this.frequencyData.length;
      for (let index = 0; index < BAR_COUNT; index += 1) {
        const bin = Math.min(bins - 1, Math.floor((index / BAR_COUNT) ** 1.7 * bins * 0.72));
        const value = this.paused ? 0 : this.frequencyData[bin] / 255;
        levels[index] = levels[index] * 0.65 + value * 0.35;
      }
      this.handlers.onLevel?.(levels);
      this.meterRaf = requestAnimationFrame(loop);
    };
    loop();
  }

  stopClock() {
    clearInterval(this.tickTimer);
    this.tickTimer = null;
    clearTimeout(this.noFrameTimer);
    this.noFrameTimer = null;
    cancelAnimationFrame(this.meterRaf);
    this.meterRaf = null;
  }

  captureThumbnail() {
    const video = this.options?.previewVideo;
    let source = null;
    let sourceWidth = 0;
    let sourceHeight = 0;
    if (this.canvas) {
      source = this.canvas;
      sourceWidth = this.canvas.width;
      sourceHeight = this.canvas.height;
    } else if (video && video.videoWidth && video.videoHeight) {
      source = video;
      sourceWidth = video.videoWidth;
      sourceHeight = video.videoHeight;
    }
    if (!source || !sourceWidth || !sourceHeight) return null;
    const width = 480;
    const height = 270;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) return null;
    const scale = Math.max(width / sourceWidth, height / sourceHeight);
    const cropWidth = width / scale;
    const cropHeight = height / scale;
    context.drawImage(
      source,
      (sourceWidth - cropWidth) / 2,
      (sourceHeight - cropHeight) / 2,
      cropWidth,
      cropHeight,
      0,
      0,
      width,
      height,
    );
    return canvas.toDataURL('image/jpeg', 0.72);
  }

  async finalize() {
    if (this.failed) return;

    if (this.bytes === 0) {
      const emptyToken = this.token;
      this.token = null;
      if (emptyToken) await window.aura.recording.cancel(emptyToken).catch(() => {});
      this.stopClock();
      this.stopSources();
      this.handlers.onStateChange?.({ recording: false, paused: false });
      this.handlers.onLevel?.(null);
      this.handlers.onError?.(new Error('Nenhuma imagem foi capturada. Se você escolheu uma janela, tente capturar a tela inteira e verifique se ela está visível.'));
      this.dispose();
      this.handlers.onStopped?.();
      return;
    }

    const duration = Math.round(this.elapsedSeconds() * 10) / 10;
    const thumb = this.captureThumbnail();
    const { width, height } = this.videoSettings;
    const mime = this.mime;

    this.stopClock();
    this.stopSources();
    this.handlers.onStateChange?.({ recording: false, paused: false });
    this.handlers.onLevel?.(null);

    await this.writeQueue.catch(() => {});
    const token = this.token;
    this.token = null;

    try {
      if (!token) throw new Error('Nenhuma sessão de gravação ativa.');
      const entry = await window.aura.recording.finish(token, {
        duration,
        thumb,
        width,
        height,
        mime,
        sourceName: this.options?.sourceName || '',
        sourceKind: this.options?.sourceKind || 'screen',
      });
      this.handlers.onSaved?.(entry);
    } catch (error) {
      if (token) await window.aura.recording.cancel(token).catch(() => {});
      this.handlers.onError?.(error);
    } finally {
      this.dispose();
      this.handlers.onStopped?.();
    }
  }

  async fail(error) {
    if (this.failed) return;
    this.failed = true;
    this.stopping = true;
    try {
      if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
        this.mediaRecorder.stop();
      }
    } catch {
      /* ignore */
    }
    const token = this.token;
    this.token = null;
    if (token) await window.aura.recording.cancel(token).catch(() => {});
    this.stopClock();
    this.stopSources();
    this.handlers.onStateChange?.({ recording: false, paused: false });
    this.handlers.onLevel?.(null);
    this.handlers.onError?.(error);
    this.dispose();
    this.handlers.onStopped?.();
  }

  stopSources() {
    for (const stream of [this.displayStream, this.micStream, this.monitorStream, this.webcamStream]) {
      stream?.getTracks().forEach((track) => track.stop());
    }
    if (this.drawTimer) {
      clearInterval(this.drawTimer);
      this.drawTimer = null;
    }
    this.compositeStream?.getTracks().forEach((track) => track.stop());
    this.compositeStream = null;
    if (this.audioContext) {
      this.audioContext.close().catch(() => {});
      this.audioContext = null;
    }
    this.analyser = null;
    this.frequencyData = null;
    if (this.options?.compositeCanvas) this.options.compositeCanvas.hidden = true;
    if (this.options?.previewVideo) {
      this.options.previewVideo.srcObject = null;
    }
    if (this.options?.webcamPreviewVideo) {
      this.options.webcamPreviewVideo.srcObject = null;
      this.options.webcamPreviewVideo.hidden = true;
    }
  }

  dispose() {
    this.stopClock();
    this.stopSources();
    this.mediaRecorder = null;
    this.stream = null;
    this.displayStream = null;
    this.micStream = null;
    this.monitorStream = null;
    this.webcamStream = null;
    this.compositeStream = null;
    this.canvas = null;
    this.canvasContext = null;
    this.drawTimer = null;
    this.systemGains = [];
    this.voiceHighpass = null;
    this.voiceCompressor = null;
    this.scene = 'screen';
    this.transitionCanvas = null;
    this.transitionActive = false;
    this.paused = false;
    this.stopping = false;
    this.startedAt = 0;
    this.accumulated = 0;
    this.bytes = 0;
    this.token = null;
    this.writeQueue = Promise.resolve();
  }
}

function webcamScale(size) {
  if (size === 'sm') return 0.14;
  if (size === 'lg') return 0.28;
  return 0.2;
}

function formatElapsed(totalSeconds) {
  const total = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

function drawCoverInto(context, source, x, y, width, height) {
  const sourceWidth = source.videoWidth || width;
  const sourceHeight = source.videoHeight || height;
  const scale = Math.max(width / sourceWidth, height / sourceHeight);
  const cropWidth = width / scale;
  const cropHeight = height / scale;
  context.drawImage(
    source,
    (sourceWidth - cropWidth) / 2,
    (sourceHeight - cropHeight) / 2,
    cropWidth,
    cropHeight,
    x,
    y,
    width,
    height,
  );
}

const FILTER_CSS = {
  mono: 'grayscale(1) contrast(1.05)',
  warm: 'sepia(0.28) saturate(1.18) hue-rotate(-8deg)',
  cool: 'saturate(1.08) hue-rotate(10deg) brightness(1.02)',
  soft: 'saturate(1.05) brightness(1.05) contrast(0.95)',
};

const SCREEN_FILTER_CSS = {
  vivid: 'saturate(1.18) contrast(1.04)',
  soft: 'saturate(1.05) brightness(1.03) contrast(0.97)',
  contrast: 'contrast(1.18) saturate(1.05)',
  mono: 'grayscale(1) contrast(1.05)',
};

function drawVignette(context, width, height) {
  const gradient = context.createRadialGradient(
    width / 2, height / 2, Math.min(width, height) * 0.32,
    width / 2, height / 2, Math.max(width, height) * 0.72,
  );
  gradient.addColorStop(0, 'rgba(0, 0, 0, 0)');
  gradient.addColorStop(1, 'rgba(0, 0, 0, 0.5)');
  context.save();
  context.fillStyle = gradient;
  context.fillRect(0, 0, width, height);
  context.restore();
}

function drawCamInto(context, cam, x, y, width, height, style = {}) {
  context.save();
  if (style.filter && style.filter !== 'none') {
    context.filter = FILTER_CSS[style.filter] || 'none';
  }
  if (style.mirror) {
    context.translate(x + width, y);
    context.scale(-1, 1);
    drawCoverInto(context, cam, 0, 0, width, height);
  } else {
    drawCoverInto(context, cam, x, y, width, height);
  }
  context.restore();
}

function webcamRect(width, height, config = {}) {
  const bubbleWidth = Math.round(width * (config.scale || 0.2));
  const bubbleHeight = config.shape === 'circle' ? bubbleWidth : Math.round(bubbleWidth * 0.75);
  const margin = Math.round(width * 0.022);
  if (config.center) {
    const x = Math.min(Math.max(config.center.x * width - bubbleWidth / 2, 0), width - bubbleWidth);
    const y = Math.min(Math.max(config.center.y * height - bubbleHeight / 2, 0), height - bubbleHeight);
    return { x, y, width: bubbleWidth, height: bubbleHeight };
  }
  const position = config.position || 'br';
  let x = width - bubbleWidth - margin;
  let y = height - bubbleHeight - margin;
  if (position === 'bl') x = margin;
  else if (position === 'tr') y = margin;
  else if (position === 'tl') {
    x = margin;
    y = margin;
  }
  return { x, y, width: bubbleWidth, height: bubbleHeight };
}

function drawWebcamBubble(context, cam, width, height, config = {}) {
  const rect = webcamRect(width, height, config);
  const { x, y, width: bubbleWidth, height: bubbleHeight } = rect;
  const isCircle = config.shape === 'circle';
  const radius = isCircle ? bubbleWidth / 2 : Math.round(bubbleWidth * 0.09);

  const tracePath = (inset = 0) => {
    context.beginPath();
    if (isCircle) {
      context.arc(
        x + bubbleWidth / 2,
        y + bubbleHeight / 2,
        Math.max(2, bubbleWidth / 2 - inset),
        0,
        Math.PI * 2,
      );
    } else {
      context.roundRect(
        x + inset,
        y + inset,
        bubbleWidth - inset * 2,
        bubbleHeight - inset * 2,
        Math.max(2, radius - inset),
      );
    }
  };

  // Soft shadow + dark base so light content stays readable.
  context.save();
  if (config.shadow !== false) {
    context.shadowColor = 'rgba(0, 0, 0, 0.55)';
    context.shadowBlur = Math.round(width * 0.012);
    context.shadowOffsetY = Math.round(width * 0.004);
  }
  context.fillStyle = '#000';
  tracePath();
  context.fill();
  context.restore();

  // Webcam frame, cover-cropped into the bubble.
  context.save();
  tracePath();
  context.clip();
  drawCamInto(context, cam, x, y, bubbleWidth, bubbleHeight, config);
  context.restore();

  const lineWidth = Math.max(2, Math.round(width * 0.0022));

  if (config.frame === 'glass') {
    const gradient = context.createLinearGradient(x, y, x + bubbleWidth, y + bubbleHeight);
    gradient.addColorStop(0, 'rgba(255, 255, 255, 0.9)');
    gradient.addColorStop(0.45, 'rgba(255, 255, 255, 0.22)');
    gradient.addColorStop(1, 'rgba(139, 92, 246, 0.85)');
    context.save();
    context.strokeStyle = gradient;
    context.lineWidth = lineWidth;
    tracePath(lineWidth / 2);
    context.stroke();
    context.restore();

    const inner = Math.max(1, Math.round(lineWidth * 0.4));
    context.save();
    context.strokeStyle = 'rgba(255, 255, 255, 0.18)';
    context.lineWidth = inner;
    tracePath(lineWidth + inner);
    context.stroke();
    context.restore();
  } else if (config.frame !== 'none') {
    context.save();
    context.strokeStyle = 'rgba(255, 255, 255, 0.88)';
    context.lineWidth = lineWidth;
    tracePath(lineWidth / 2);
    context.stroke();
    context.restore();
  }
}
