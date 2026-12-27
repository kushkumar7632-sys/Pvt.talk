// ============================================================================
// Pvt.बातें — Shared Utilities, Theme, Avatars, Modals, Toasts & Emojis
// ============================================================================

import { MAX_AVATAR_DATA_URL_LENGTH } from './firebase-config.js';

export const THEME_KEY = 'pvt_batein_theme';

export const AVATAR_GRADIENTS = [
  'linear-gradient(135deg, #10b981, #065f46)',
  'linear-gradient(135deg, #0ea5e9, #0369a1)',
  'linear-gradient(135deg, #8b5cf6, #5b21b6)',
  'linear-gradient(135deg, #f59e0b, #b45309)',
  'linear-gradient(135deg, #ec4899, #9d174d)',
  'linear-gradient(135deg, #14b8a6, #115e59)',
  'linear-gradient(135deg, #f43f5e, #9f1239)',
  'linear-gradient(135deg, #6366f1, #3730a3)'
];

export const EMOJI_CATEGORIES = [
  {
    id: 'smileys',
    icon: '😊',
    label: 'Smileys',
    emojis: ['😀','😁','😂','🤣','😊','😇','🙂','😉','😍','🥰','😘','😋','😎','🤗','🤭','🤔','🫡','😏','😌','😴','🥳','🤩','😅','😭','😢','😤','😡','🤯','😱','🙏','🤝','👏']
  },
  {
    id: 'hearts',
    icon: '💚',
    label: 'Hearts',
    emojis: ['💚','❤️','🧡','💛','💙','💜','🤍','🖤','💖','💗','💓','💞','💕','❣️','💔','✨','🌟','🔥','💯','🎉','🎊','🌈','☀️','🌙','⭐','🍀','🌿','☕','🍵','🍕','🎂','🎵']
  },
  {
    id: 'gestures',
    icon: '👍',
    label: 'Gestures',
    emojis: ['👍','👎','👌','✌️','🤞','🤟','🤘','🤙','👈','👉','👆','👇','☝️','👋','🤚','🖐️','✋','💪','🫶','🙌','👏','🤲','🙏','👀','💬','💭','📍','✅','❌','⚡','🔒','🛡️']
  },
  {
    id: 'india',
    icon: '🪷',
    label: 'Express',
    emojis: ['🪷','🪔','🇮🇳','🏡','🚗','✈️','📚','💻','📱','🎧','🎮','⚽','🏏','🏃','🧘','😴','🍽️','🧁','🍫','🎁','🎈','💐','🌹','🌺','🌸','🌼','🌧️','🌤️','⏰','📌','📝','💡']
  }
];

// ---- XSS Protection ----
export function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function safeAvatarUrl(url) {
  if (typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('https://')) return trimmed;
  if (
    trimmed.length <= MAX_AVATAR_DATA_URL_LENGTH &&
    /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(trimmed)
  ) {
    return trimmed;
  }
  return '';
}

export function getInitials(name) {
  const clean = String(name || '?').trim();
  if (!clean) return '?';
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return (Array.from(parts[0])[0] + Array.from(parts[1])[0]).toUpperCase();
  }
  return Array.from(clean).slice(0, 2).join('').toUpperCase();
}

export function pickGradient(seed) {
  const str = String(seed || '');
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) - hash) + str.charCodeAt(i);
    hash |= 0;
  }
  return AVATAR_GRADIENTS[Math.abs(hash) % AVATAR_GRADIENTS.length];
}

export function renderAvatarHtml({ name, image, color, size = 'md', seed = '', showStatus = false, online = false }) {
  const safeUrl = safeAvatarUrl(image);
  const bg = (typeof color === 'string' && color.startsWith('linear-gradient')) ? color : pickGradient(seed || name);
  const sizeClass = size === 'sm' ? 'avatar-sm' : size === 'lg' ? 'avatar-lg' : size === 'xl' ? 'avatar-xl' : 'avatar-md';
  const statusHtml = showStatus
    ? `<span class="avatar-status${online ? ' online' : ''}" aria-hidden="true"></span>`
    : '';
  const inner = safeUrl
    ? `<img src="${escapeHtml(safeUrl)}" alt="${escapeHtml(name || 'Avatar')}" loading="lazy">`
    : `<span>${escapeHtml(getInitials(name))}</span>`;
  return `<div class="avatar ${sizeClass}" style="background:${escapeHtml(bg)}">${inner}${statusHtml}</div>`;
}

// ---- Theme ----
const SUN_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>';
const MOON_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';

export function getTheme() {
  return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
}

export function setTheme(theme) {
  const next = theme === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  try {
    localStorage.setItem(THEME_KEY, next);
  } catch (_) {}
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', next === 'light' ? '#edf4f1' : '#070d0b');
  document.querySelectorAll('[data-theme-icon]').forEach(btn => {
    btn.innerHTML = next === 'dark' ? SUN_ICON : MOON_ICON;
    btn.setAttribute('title', next === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');
  });
}

export function initThemeToggle(selector) {
  const btn = document.querySelector(selector);
  if (!btn) return;
  btn.setAttribute('data-theme-icon', 'true');
  setTheme(getTheme());
  btn.addEventListener('click', () => {
    setTheme(getTheme() === 'dark' ? 'light' : 'dark');
  });
}

// ---- Time Formatting ----
export function formatTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function formatShortListTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  if (sameDay) return formatTime(ts);
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday';
  const diffDays = Math.floor((now - d) / 86400000);
  if (diffDays < 7) return d.toLocaleDateString([], { weekday: 'short' });
  return d.toLocaleDateString([], { day: '2-digit', month: 'short' });
}

export function formatDateDivider(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return 'Today';
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'long', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
}

export function formatLastSeen(ts) {
  if (!ts) return 'Offline';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return 'Offline';
  const diffSec = Math.max(0, Math.floor((Date.now() - d.getTime()) / 1000));
  if (diffSec < 60) return 'Last seen just now';
  if (diffSec < 3600) {
    const m = Math.floor(diffSec / 60);
    return `Last seen ${m} min${m > 1 ? 's' : ''} ago`;
  }
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return `Last seen today at ${formatTime(ts)}`;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (d.toDateString() === yesterday.toDateString()) return `Last seen yesterday at ${formatTime(ts)}`;
  return `Last seen ${d.toLocaleDateString([], { day: 'numeric', month: 'short' })} at ${formatTime(ts)}`;
}

// ---- Deterministic 1-to-1 Chat ID ----
export function getDirectChatId(uidA, uidB) {
  return [String(uidA), String(uidB)].sort().join('__');
}

// ---- Debounce ----
export function debounce(fn, wait = 200) {
  let timer = null;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
}

// ---- Toast Notifications ----
export function showToast(message, type = 'info', duration = 3400) {
  let container = document.getElementById('toastContainer');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toastContainer';
    container.className = 'toast-container';
    container.setAttribute('aria-live', 'polite');
    document.body.appendChild(container);
  }
  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.setAttribute('role', 'status');
  toast.innerHTML = `<span class="toast-dot" aria-hidden="true"></span><span>${escapeHtml(message)}</span>`;
  container.appendChild(toast);

  setTimeout(() => {
    toast.classList.add('leaving');
    setTimeout(() => toast.remove(), 220);
  }, duration);
}

// ---- Alert Helper ----
export function setAlert(el, message, type = 'error') {
  if (!el) return;
  if (!message) {
    el.classList.add('hidden');
    el.innerHTML = '';
    return;
  }
  el.className = `alert alert-${type}`;
  el.textContent = message;
  el.classList.remove('hidden');
}

// ---- Modal Manager ----
export function openModal({ title, bodyHtml, footerHtml = '', onMount = null, onClose = null, maxWidth = '' }) {
  const root = document.getElementById('modalRoot') || document.body;
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.innerHTML = `
    <div class="modal"${maxWidth ? ` style="max-width:${escapeHtml(maxWidth)}"` : ''}>
      <div class="modal-header">
        <h3 class="modal-title">${escapeHtml(title)}</h3>
        <button type="button" class="icon-btn" data-modal-close aria-label="Close modal">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
        </button>
      </div>
      <div class="modal-body">${bodyHtml}</div>
      ${footerHtml ? `<div class="modal-footer">${footerHtml}</div>` : ''}
    </div>
  `;

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onKey);
    backdrop.remove();
    if (typeof onClose === 'function') onClose();
  };

  const onKey = (e) => {
    if (e.key === 'Escape') close();
  };

  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });
  backdrop.querySelectorAll('[data-modal-close]').forEach(btn => btn.addEventListener('click', close));
  document.addEventListener('keydown', onKey);

  root.appendChild(backdrop);
  if (typeof onMount === 'function') onMount(backdrop, close);
  return close;
}

export function confirmDialog({ title, message, confirmLabel = 'Confirm', danger = false }) {
  return new Promise((resolve) => {
    let decided = false;
    openModal({
      title,
      bodyHtml: `<p style="font-size:0.92rem;color:var(--text-secondary);line-height:1.55;">${escapeHtml(message)}</p>`,
      footerHtml: `
        <button type="button" class="btn btn-secondary btn-sm" data-modal-close>Cancel</button>
        <button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'} btn-sm" data-confirm-ok>${escapeHtml(confirmLabel)}</button>
      `,
      onMount: (el, close) => {
        el.querySelector('[data-confirm-ok]')?.addEventListener('click', () => {
          decided = true;
          close();
          resolve(true);
        });
      },
      onClose: () => {
        if (!decided) resolve(false);
      }
    });
  });
}

// ---- Client-side Avatar Compressor (100% Spark-Plan compatible, no Storage needed) ----
export function compressAvatarFile(file, targetSize = 128) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type.startsWith('image/')) {
      reject(new Error('Please select a valid image file (PNG, JPG, or WebP).'));
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      reject(new Error('Please pick an image smaller than 5 MB.'));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the selected image.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image data.'));
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = targetSize;
        canvas.height = targetSize;
        const ctx = canvas.getContext('2d');
        const side = Math.min(img.width, img.height);
        const sx = (img.width - side) / 2;
        const sy = (img.height - side) / 2;
        ctx.drawImage(img, sx, sy, side, side, 0, 0, targetSize, targetSize);
        let dataUrl = canvas.toDataURL('image/webp', 0.72);
        if (dataUrl.length > MAX_AVATAR_DATA_URL_LENGTH || !dataUrl.startsWith('data:image/webp')) {
          dataUrl = canvas.toDataURL('image/jpeg', 0.72);
        }
        if (dataUrl.length > MAX_AVATAR_DATA_URL_LENGTH) {
          dataUrl = canvas.toDataURL('image/jpeg', 0.52);
        }
        if (dataUrl.length > MAX_AVATAR_DATA_URL_LENGTH) {
          reject(new Error('Image is still too large after compression. Try a simpler image or HTTPS URL.'));
          return;
        }
        resolve(dataUrl);
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

// ---- Password Strength ----
export function evaluatePassword(pw) {
  const s = String(pw || '');
  let score = 0;
  if (s.length >= 8) score++;
  if (s.length >= 12) score++;
  if (/[A-Z]/.test(s) && /[a-z]/.test(s)) score++;
  if (/\d/.test(s) || /[^A-Za-z0-9]/.test(s)) score++;
  score = Math.min(4, Math.max(0, s.length === 0 ? 0 : Math.max(1, score)));
  const labels = ['', 'Weak — add length & variety', 'Fair — add numbers or symbols', 'Good password', 'Strong password'];
  const classes = ['', 'weak', 'fair', 'good', 'strong'];
  return { score, label: labels[score] || 'Use 8+ characters with numbers or symbols', cls: classes[score] };
}

// ---- Button Loading Helper ----
export function setButtonLoading(btn, loading, loadingText = 'Please wait...') {
  if (!btn) return;
  if (loading) {
    btn.dataset.origHtml = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = `<span class="spinner" aria-hidden="true"></span><span>${escapeHtml(loadingText)}</span>`;
  } else {
    btn.disabled = false;
    if (btn.dataset.origHtml) {
      btn.innerHTML = btn.dataset.origHtml;
      delete btn.dataset.origHtml;
    }
  }
}

// ---- Friendly Firebase Auth Error Messages ----
export function friendlyAuthError(err) {
  const code = err?.code || '';
  switch (code) {
    case 'auth/invalid-email': return 'Please enter a valid email address.';
    case 'auth/user-disabled': return 'This account has been disabled by the administrator.';
    case 'auth/user-not-found':
    case 'auth/wrong-password':
    case 'auth/invalid-credential': return 'Incorrect email or password. Please try again.';
    case 'auth/email-already-in-use': return 'This email is already registered. Try signing in instead.';
    case 'auth/weak-password': return 'Password must be at least 6 characters (8+ recommended).';
    case 'auth/too-many-requests': return 'Too many attempts. Please wait a few minutes and try again.';
    case 'auth/network-request-failed': return 'Network error. Please check your internet connection.';
    case 'auth/operation-not-allowed': return 'Email/Password sign-in is disabled in Firebase Console.';
    case 'auth/requires-recent-login': return 'Please sign out and sign back in to complete this action.';
    default: return err?.message || 'Something went wrong. Please try again.';
  }
}
