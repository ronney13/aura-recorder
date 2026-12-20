// Small DOM + formatting helpers shared by the views.

export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function icon(name) {
  return `<svg class="icon" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
}

const TOAST_ICONS = { info: 'aura', success: 'check', error: 'info', warn: 'info' };

export function toast(title, message = '', tone = 'info') {
  if ((tone === 'error' || tone === 'warn') && window.aura?.log) {
    window.aura.log(`${title}${message ? ` - ${message}` : ''}`);
  }
  const container = $('#toasts');
  if (!container) return;
  const element = document.createElement('div');
  element.className = `toast is-${tone}`;
  element.innerHTML = `
    <span class="toast-icon">${icon(TOAST_ICONS[tone] || 'info')}</span>
    <div class="toast-body">
      <p class="toast-title">${escapeHtml(title)}</p>
      ${message ? `<p class="toast-message">${escapeHtml(message)}</p>` : ''}
    </div>`;
  while (container.children.length >= 4) container.firstElementChild.remove();
  container.append(element);
  let removed = false;
  const remove = () => {
    if (removed) return;
    removed = true;
    element.classList.add('is-leaving');
    setTimeout(() => element.remove(), 320);
  };
  element.addEventListener('click', remove);
  setTimeout(remove, tone === 'error' ? 8000 : 4800);
}

export function formatBytes(bytes) {
  const value = Number(bytes) || 0;
  if (value < 1024) return `${value} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let size = value / 1024;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit += 1;
  }
  return `${size.toLocaleString('pt-BR', { maximumFractionDigits: size >= 100 ? 0 : 1 })} ${units[unit]}`;
}

export function formatDuration(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function formatClock(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function shortClock(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function formatDate(timestamp) {
  if (!timestamp) return '';
  try {
    return new Intl.DateTimeFormat('pt-BR', {
      day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit',
    }).format(new Date(timestamp));
  } catch {
    return new Date(timestamp).toLocaleString();
  }
}

export function platformLabel(info) {
  if (!info) return 'Desktop';
  if (info.platform === 'win32') {
    const version = String(info.systemVersion || '');
    const build = Number(version.split('.')[2] || 0);
    return build >= 22000 ? 'Windows 11' : 'Windows';
  }
  if (info.platform === 'linux') {
    if (info.sessionType === 'wayland') return 'Linux · Wayland';
    if (info.sessionType === 'x11') return 'Linux · X11';
    return 'Linux';
  }
  if (info.platform === 'darwin') return 'macOS';
  return info.platform;
}

/* Confirm dialog -------------------------------------------------------- */

let confirmResolve = null;

export function initConfirm() {
  const modal = $('#confirmModal');
  if (!modal) return;
  const settle = (value) => {
    modal.hidden = true;
    if (confirmResolve) {
      confirmResolve(value);
      confirmResolve = null;
    }
  };
  $('#confirmOk').addEventListener('click', () => settle(true));
  $('#confirmCancel').addEventListener('click', () => settle(false));
  $('#confirmBackdrop').addEventListener('click', () => settle(false));
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !modal.hidden) settle(false);
  });
}

export function confirmAction({ title, message, confirmLabel = 'Confirmar' }) {
  const modal = $('#confirmModal');
  if (!modal) return Promise.resolve(window.confirm(title));
  if (confirmResolve) {
    confirmResolve(false);
    confirmResolve = null;
  }
  $('#confirmTitle').textContent = title;
  $('#confirmMessage').textContent = message;
  $('#confirmOk').textContent = confirmLabel;
  modal.hidden = false;
  $('#confirmOk').focus();
  return new Promise((resolve) => {
    confirmResolve = resolve;
  });
}

/* Countdown ------------------------------------------------------------- */

export function runCountdown(seconds) {
  const count = Number(seconds) || 0;
  if (count <= 0) return Promise.resolve();
  const overlay = $('#countdown');
  const number = $('#countdownNumber');
  overlay.hidden = false;

  return new Promise((resolve) => {
    let left = count;
    const show = () => {
      number.textContent = left;
      number.classList.remove('pop');
      void number.offsetWidth;
      number.classList.add('pop');
    };
    show();
    const timer = setInterval(() => {
      left -= 1;
      if (left <= 0) {
        clearInterval(timer);
        overlay.hidden = true;
        resolve();
        return;
      }
      show();
    }, 1000);
  });
}

/* Pointer-following glass sheen ----------------------------------------- */

export function initGlassGlow() {
  document.addEventListener('pointermove', (event) => {
    const glass = event.target.closest?.('.glass');
    if (!glass) return;
    const rect = glass.getBoundingClientRect();
    glass.style.setProperty('--mx', `${event.clientX - rect.left}px`);
    glass.style.setProperty('--my', `${event.clientY - rect.top}px`);
  }, { passive: true });
}
