// Library view: recorded clips, player modal, conversion and deletion.

import { state } from './store.js';
import {
  $, toast, icon, escapeHtml, formatBytes, formatDuration, formatDate, confirmAction,
} from './ui.js';

let playingEntry = null;
const convertingIds = new Set();
const progressById = new Map();

export function initLibraryView() {
  $('#librarySearch').addEventListener('input', renderLibrary);
  $('#openFolderBtn').addEventListener('click', openFolder);
  $('#libraryEmptyAction').addEventListener('click', () => {
    document.dispatchEvent(new CustomEvent('aura:navigate', { detail: 'record' }));
  });
  $('#libraryGrid').addEventListener('click', onGridClick);

  $('#playerClose').addEventListener('click', closePlayer);
  $('#playerModal').querySelector('[data-close-player]').addEventListener('click', closePlayer);
  $('#playerReveal').addEventListener('click', () => {
    if (playingEntry) window.aura.library.reveal(playingEntry.id);
  });
  $('#playerConvert').addEventListener('click', () => {
    if (playingEntry) convertEntry(playingEntry);
  });

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if (!$('#confirmModal').hidden) return;
    if (!$('#playerModal').hidden) closePlayer();
  });

  window.aura.onConvertProgress(({ id, percent }) => {
    progressById.set(id, percent);
    updateProgress(id);
  });
}

export async function refreshLibrary() {
  try {
    state.library = await window.aura.library.list();
  } catch (error) {
    console.error('[aura] library', error);
    state.library = [];
  }
  renderLibrary();
}

export function addSavedEntry(entry) {
  state.library = [entry, ...state.library.filter((item) => item.id !== entry.id)];
  renderLibrary();
}

export function renderLibrary() {
  const grid = $('#libraryGrid');
  const empty = $('#libraryEmpty');
  if (!grid) return;

  if (!state.library.length) {
    grid.innerHTML = '';
    empty.hidden = false;
    return;
  }
  empty.hidden = true;

  const query = ($('#librarySearch').value || '').trim().toLowerCase();
  const entries = state.library.filter((entry) => !query || entry.name.toLowerCase().includes(query));

  if (!entries.length) {
    grid.innerHTML = `<div class="library-none">Nada encontrado para “${escapeHtml(query)}”.</div>`;
    return;
  }
  grid.innerHTML = entries.map(cardTemplate).join('');
}

function isMp4(entry) {
  return entry.mime?.includes('mp4') || entry.path.toLowerCase().endsWith('.mp4');
}

function cardTemplate(entry) {
  const canConvert = !isMp4(entry) && Boolean(state.info?.ffmpeg?.available);
  const progress = progressById.get(entry.id);
  return `
    <article class="media-card" data-id="${entry.id}">
      <button class="media-thumb" data-action="play" title="Reproduzir">
        ${entry.thumb
          ? `<img src="${entry.thumb}" alt="" loading="lazy" decoding="async">`
          : `<span class="source-thumb-fallback">${icon('film')}</span>`}
        <span class="media-duration">${formatDuration(entry.duration)}</span>
        <span class="play-fab">${icon('play')}</span>
      </button>
      <div class="media-info">
        <p class="media-name" title="${escapeHtml(entry.name)}">${escapeHtml(entry.name)}</p>
        <p class="media-meta">
          <span>${formatBytes(entry.size)}</span>
          <span>·</span>
          <span>${formatDate(entry.createdAt)}</span>
          <span class="chip-mini">${isMp4(entry) ? 'MP4' : 'WebM'}</span>
        </p>
      </div>
      <div class="media-actions">
        <button class="media-action" data-action="play" title="Reproduzir">${icon('play')}</button>
        <button class="media-action" data-action="convert" title="${canConvert ? 'Converter para MP4' : 'Conversão indisponível'}" ${canConvert ? '' : 'disabled'}>${icon('convert')}</button>
        <button class="media-action" data-action="audio" title="Extrair áudio (MP3)" ${state.info?.ffmpeg?.available ? '' : 'disabled'}>${icon('speaker')}</button>
        <button class="media-action" data-action="reveal" title="Mostrar na pasta">${icon('folder')}</button>
        <button class="media-action is-danger" data-action="delete" title="Excluir">${icon('trash')}</button>
      </div>
      <div class="media-progress" data-progress="${entry.id}" ${progress === undefined ? 'hidden' : ''}>
        <span style="width:${progress || 0}%"></span>
      </div>
    </article>`;
}

function onGridClick(event) {
  const card = event.target.closest('.media-card');
  const action = event.target.closest('[data-action]')?.dataset.action;
  if (!card || !action) return;
  const entry = state.library.find((item) => item.id === card.dataset.id);
  if (!entry) return;

  if (action === 'play') openPlayer(entry);
  else if (action === 'convert') convertEntry(entry);
  else if (action === 'audio') extractAudio(entry);
  else if (action === 'reveal') window.aura.library.reveal(entry.id);
  else if (action === 'delete') deleteEntry(entry);
}

function openPlayer(entry) {
  playingEntry = entry;
  $('#playerTitle').textContent = entry.name;
  $('#playerPath').textContent = entry.path;
  const video = $('#playerVideo');
  video.src = entry.url;
  $('#playerConvert').disabled = isMp4(entry) || !state.info?.ffmpeg?.available;
  $('#playerModal').hidden = false;
  video.play().catch(() => {});
}

function closePlayer() {
  const modal = $('#playerModal');
  if (modal.hidden) return;
  const video = $('#playerVideo');
  video.pause();
  video.removeAttribute('src');
  video.load();
  modal.hidden = true;
  playingEntry = null;
}

export async function convertEntry(entry, { auto = false } = {}) {
  if (!entry || convertingIds.has(entry.id)) return;
  if (!state.info?.ffmpeg?.available) {
    toast('FFmpeg necessário', 'Instale o FFmpeg para converter gravações em MP4.', 'warn');
    return;
  }

  convertingIds.add(entry.id);
  progressById.set(entry.id, 0);
  renderLibrary();

  try {
    const updated = await window.aura.library.convert(entry.id);
    if (updated) {
      state.library = state.library.map((item) => (item.id === updated.id ? updated : item));
      toast('Conversão concluída', updated.name, 'success');
      if (playingEntry?.id === updated.id) {
        playingEntry = updated;
        $('#playerVideo').src = updated.url;
        $('#playerPath').textContent = updated.path;
        $('#playerTitle').textContent = updated.name;
        $('#playerConvert').disabled = true;
      }
    }
  } catch (error) {
    const message = String(error?.message || error).replace(/^Error invoking remote method '[^']+':\s*/, '');
    toast(auto ? 'Conversão automática falhou' : 'Conversão falhou', message, 'error');
  } finally {
    convertingIds.delete(entry.id);
    progressById.delete(entry.id);
    renderLibrary();
  }
}

async function deleteEntry(entry) {
  const isConverting = convertingIds.has(entry.id);
  const confirmed = await confirmAction({
    title: 'Excluir gravação?',
    message: `“${entry.name}” será removida do disco.${isConverting ? ' A conversão em andamento será cancelada.' : ''} Essa ação não pode ser desfeita.`,
    confirmLabel: 'Excluir',
  });
  if (!confirmed) return;

  try {
    await window.aura.library.remove(entry.id);
    state.library = state.library.filter((item) => item.id !== entry.id);
    if (playingEntry?.id === entry.id) closePlayer();
    renderLibrary();
    toast('Gravação excluída', entry.name, 'success');
  } catch (error) {
    toast('Não foi possível excluir', error?.message || String(error), 'error');
  }
}

async function openFolder() {
  const result = await window.aura.library.openFolder();
  if (!result?.ok) toast('Não foi possível abrir a pasta', result?.error || '', 'error');
}

async function extractAudio(entry) {
  try {
    toast('Extraindo áudio…', entry.name, 'info');
    const output = await window.aura.library.extractAudio(entry.id);
    toast('Áudio extraído', String(output).split(/[\\/]/).pop(), 'success');
  } catch (error) {
    const message = String(error?.message || error).replace(/^Error invoking remote method '[^']+':\s*/, '');
    toast('Não foi possível extrair o áudio', message, 'error');
  }
}

function updateProgress(id) {
  const element = document.querySelector(`[data-progress="${id}"]`);
  if (!element) return;
  const percent = progressById.get(id);
  if (percent === undefined) {
    element.hidden = true;
    return;
  }
  element.hidden = false;
  const bar = element.querySelector('span');
  if (bar) bar.style.width = `${percent}%`;
}
