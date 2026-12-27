// ============================================================================
// Pvt.बातें — User Profiles, Block, Report & Settings Management
// ============================================================================

import { updateProfile } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import {
  ref,
  set,
  update,
  push,
  serverTimestamp
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js';

import { auth, db, MAX_BIO_LENGTH, MEDIA_SHARING_ENABLED } from './firebase-config.js';
import {
  AVATAR_GRADIENTS,
  escapeHtml,
  safeAvatarUrl,
  renderAvatarHtml,
  formatLastSeen,
  openModal,
  showToast,
  setAlert,
  setButtonLoading,
  compressAvatarFile,
  getTheme,
  setTheme
} from './utils.js';

// ---- Sound / Notification Preference ----
const SOUND_KEY = 'pvt_batein_sound';

export function isSoundEnabled() {
  try {
    return localStorage.getItem(SOUND_KEY) !== 'off';
  } catch (_) {
    return true;
  }
}

export function setSoundEnabled(enabled) {
  try {
    localStorage.setItem(SOUND_KEY, enabled ? 'on' : 'off');
  } catch (_) {}
}

let audioCtx = null;
export function playMessageChime() {
  if (!isSoundEnabled()) return;
  try {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;
    if (!audioCtx) audioCtx = new AudioContextClass();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, audioCtx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(880, audioCtx.currentTime + 0.08);
    gain.gain.setValueAtTime(0.0001, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.06, audioCtx.currentTime + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + 0.22);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + 0.24);
  } catch (_) {}
}

// ---- Edit Profile Modal ----
export function openEditProfileModal(meProfile, onSaved) {
  if (!meProfile) return;
  let pendingImage = safeAvatarUrl(meProfile.profileImage);
  let pendingColor = meProfile.avatarColor || AVATAR_GRADIENTS[0];

  const paletteHtml = AVATAR_GRADIENTS.map(g =>
    `<button type="button" class="color-swatch${pendingColor === g ? ' selected' : ''}" data-color="${escapeHtml(g)}" style="background:${escapeHtml(g)}" aria-label="Select avatar color"></button>`
  ).join('');

  openModal({
    title: 'Edit Profile',
    bodyHtml: `
      <div id="profileAlert" class="alert hidden" role="alert"></div>

      <div class="avatar-preview-row">
        <div id="profileAvatarPreview">${renderAvatarHtml({ name: meProfile.username, image: pendingImage, color: pendingColor, size: 'xl' })}</div>
        <div style="display:flex;flex-direction:column;gap:8px;flex:1;">
          <label class="btn btn-secondary btn-sm" style="cursor:pointer;width:fit-content;">
            <span>Upload Photo</span>
            <input type="file" id="profileImageFile" accept="image/png,image/jpeg,image/webp" class="hidden">
          </label>
          <button type="button" id="removeProfilePhotoBtn" class="btn btn-ghost btn-sm" style="width:fit-content;height:30px;padding:0 8px;">Remove Photo</button>
          <span class="field-hint">Auto-compressed to fit Spark RTDB (&lt;33 KB). No paid storage used.</span>
        </div>
      </div>

      <div class="field">
        <label class="field-label">Or avatar color</label>
        <div class="avatar-palette" id="profileColorPalette">${paletteHtml}</div>
      </div>

      <div class="field">
        <label class="field-label" for="profileImageUrl">Or HTTPS image URL (optional)</label>
        <input type="url" id="profileImageUrl" class="input" placeholder="https://..." value="${pendingImage.startsWith('https://') ? escapeHtml(pendingImage) : ''}">
      </div>

      <div class="field">
        <label class="field-label" for="profileUsername">Username</label>
        <input type="text" id="profileUsername" class="input" minlength="2" maxlength="32" value="${escapeHtml(meProfile.username)}" required>
      </div>

      <div class="field">
        <label class="field-label" for="profileBio">
          <span>Short bio</span>
          <span class="text-muted" id="bioCount" style="font-size:0.74rem;">${(meProfile.bio || '').length}/${MAX_BIO_LENGTH}</span>
        </label>
        <textarea id="profileBio" class="textarea" maxlength="${MAX_BIO_LENGTH}" placeholder="Write a short bio...">${escapeHtml(meProfile.bio || '')}</textarea>
      </div>

      <div class="info-kv" style="padding:10px 12px;border-radius:var(--radius-sm);background:var(--bg-surface);">
        <span class="info-kv-label">Email address</span>
        <span>${escapeHtml(meProfile.email)} <span class="badge badge-emerald" style="margin-left:6px;">Verified</span></span>
      </div>
    `,
    footerHtml: `
      <button type="button" class="btn btn-secondary btn-sm" data-modal-close>Cancel</button>
      <button type="button" class="btn btn-primary btn-sm" id="saveProfileBtn">Save Changes</button>
    `,
    onMount: (el, close) => {
      const alertEl = el.querySelector('#profileAlert');
      const preview = el.querySelector('#profileAvatarPreview');
      const nameInput = el.querySelector('#profileUsername');
      const bioInput = el.querySelector('#profileBio');
      const bioCount = el.querySelector('#bioCount');
      const urlInput = el.querySelector('#profileImageUrl');
      const fileInput = el.querySelector('#profileImageFile');
      const saveBtn = el.querySelector('#saveProfileBtn');

      const refreshPreview = () => {
        preview.innerHTML = renderAvatarHtml({
          name: nameInput.value.trim() || meProfile.username,
          image: pendingImage,
          color: pendingColor,
          size: 'xl'
        });
      };

      bioInput.addEventListener('input', () => {
        bioCount.textContent = `${bioInput.value.length}/${MAX_BIO_LENGTH}`;
      });
      nameInput.addEventListener('input', refreshPreview);

      el.querySelectorAll('.color-swatch').forEach(sw => {
        sw.addEventListener('click', () => {
          pendingColor = sw.dataset.color;
          el.querySelectorAll('.color-swatch').forEach(s => s.classList.remove('selected'));
          sw.classList.add('selected');
          refreshPreview();
        });
      });

      fileInput.addEventListener('change', async () => {
        const file = fileInput.files?.[0];
        if (!file) return;
        setAlert(alertEl, '');
        try {
          pendingImage = await compressAvatarFile(file, 128);
          urlInput.value = '';
          refreshPreview();
          showToast('Avatar compressed and ready to save.', 'info');
        } catch (err) {
          setAlert(alertEl, err.message, 'error');
        }
        fileInput.value = '';
      });

      urlInput.addEventListener('input', () => {
        const v = urlInput.value.trim();
        if (!v) {
          if (pendingImage.startsWith('https://')) pendingImage = '';
          refreshPreview();
          return;
        }
        if (v.startsWith('https://')) {
          pendingImage = v;
          refreshPreview();
        }
      });

      el.querySelector('#removeProfilePhotoBtn').addEventListener('click', () => {
        pendingImage = '';
        urlInput.value = '';
        refreshPreview();
      });

      saveBtn.addEventListener('click', async () => {
        setAlert(alertEl, '');
        const username = nameInput.value.trim();
        const bio = bioInput.value.trim().slice(0, MAX_BIO_LENGTH);
        const urlVal = urlInput.value.trim();
        if (username.length < 2 || username.length > 32) {
          setAlert(alertEl, 'Username must be between 2 and 32 characters.', 'error');
          return;
        }
        if (urlVal && !urlVal.startsWith('https://')) {
          setAlert(alertEl, 'Avatar URL must start with https://', 'error');
          return;
        }
        const finalImage = urlVal ? urlVal : pendingImage;

        setButtonLoading(saveBtn, true, 'Saving...');
        try {
          const updates = {
            username,
            usernameLower: username.toLowerCase(),
            bio,
            profileImage: finalImage,
            avatarColor: pendingColor,
            updatedAt: serverTimestamp()
          };
          await update(ref(db, `users/${meProfile.uid}`), updates);
          if (auth?.currentUser && auth.currentUser.displayName !== username) {
            try { await updateProfile(auth.currentUser, { displayName: username }); } catch (_) {}
          }
          showToast('Profile updated!', 'success');
          if (typeof onSaved === 'function') onSaved({ ...meProfile, ...updates });
          close();
        } catch (err) {
          setAlert(alertEl, err.message || 'Could not update profile.', 'error');
        } finally {
          setButtonLoading(saveBtn, false);
        }
      });
    }
  });
}

// ---- Block / Unblock User ----
export async function toggleBlockUser(myUid, targetUid, block) {
  if (!db || !myUid || !targetUid || myUid === targetUid) return;
  const blockRef = ref(db, `blocks/${myUid}/${targetUid}`);
  await set(blockRef, block ? true : null);
  showToast(block ? 'User blocked.' : 'User unblocked.', block ? 'warning' : 'success');
}

// ---- Report User Modal ----
export function openReportUserModal(myUid, targetUser) {
  if (!targetUser) return;
  openModal({
    title: `Report ${targetUser.username || 'Member'}`,
    bodyHtml: `
      <div id="reportAlert" class="alert hidden" role="alert"></div>
      <p style="font-size:0.86rem;color:var(--text-secondary);">
        Reports are saved securely under <code>/reports</code> for the group administrator to review.
      </p>
      <div class="field">
        <label class="field-label" for="reportReason">Reason</label>
        <select id="reportReason" class="input">
          <option value="Harassment or abusive messages">Harassment or abusive messages</option>
          <option value="Spam or unwanted messages">Spam or unwanted messages</option>
          <option value="Impersonation / unauthorized account">Impersonation / unauthorized account</option>
          <option value="Privacy concern">Privacy concern</option>
          <option value="Other">Other</option>
        </select>
      </div>
      <div class="field">
        <label class="field-label" for="reportDetails">Additional details (optional)</label>
        <textarea id="reportDetails" class="textarea" maxlength="400" placeholder="Briefly describe the issue..."></textarea>
      </div>
    `,
    footerHtml: `
      <button type="button" class="btn btn-secondary btn-sm" data-modal-close>Cancel</button>
      <button type="button" class="btn btn-danger btn-sm" id="submitReportBtn">Submit Report</button>
    `,
    onMount: (el, close) => {
      const btn = el.querySelector('#submitReportBtn');
      const alertEl = el.querySelector('#reportAlert');
      btn.addEventListener('click', async () => {
        const reason = el.querySelector('#reportReason').value;
        const details = el.querySelector('#reportDetails').value.trim().slice(0, 400);
        setButtonLoading(btn, true, 'Submitting...');
        try {
          const newReportRef = push(ref(db, 'reports'));
          await set(newReportRef, {
            reporterId: myUid,
            reportedUserId: targetUser.uid,
            reason,
            details,
            createdAt: serverTimestamp()
          });
          showToast('Report submitted to admin.', 'success');
          close();
        } catch (err) {
          setAlert(alertEl, err.message || 'Could not submit report.', 'error');
        } finally {
          setButtonLoading(btn, false);
        }
      });
    }
  });
}

// ---- Settings Modal ----
export function openSettingsModal(meProfile, { onEditProfile, onLogout } = {}) {
  const isLight = getTheme() === 'light';
  const soundOn = isSoundEnabled();

  openModal({
    title: 'Settings',
    bodyHtml: `
      <div class="settings-row">
        <div class="settings-row-info">
          <h4>Light Theme</h4>
          <p>Switch between Obsidian Emerald dark and soft light UI.</p>
        </div>
        <label class="switch" aria-label="Toggle light theme">
          <input type="checkbox" id="settingsLightToggle"${isLight ? ' checked' : ''}>
          <span class="switch-track"></span>
        </label>
      </div>

      <div class="settings-row">
        <div class="settings-row-info">
          <h4>Message Chime</h4>
          <p>Play a subtle sound when new messages arrive.</p>
        </div>
        <label class="switch" aria-label="Toggle message sound">
          <input type="checkbox" id="settingsSoundToggle"${soundOn ? ' checked' : ''}>
          <span class="switch-track"></span>
        </label>
      </div>

      <div class="alert alert-info" style="font-size:0.8rem;">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>
        <div>
          <strong>Media Sharing (${MEDIA_SHARING_ENABLED ? 'Enabled' : 'Disabled on Spark Plan'}):</strong>
          Firebase Cloud Storage requires the Blaze (billing) plan, so chat file/image attachments are kept disabled to keep <strong>Pvt.बातें</strong> 100% free on Spark. Profile &amp; group avatars use tiny compressed images stored directly in RTDB.
        </div>
      </div>

      <div class="info-kv" style="padding:12px 14px;border-radius:var(--radius-sm);background:var(--bg-surface);border:1px solid var(--border-subtle);">
        <span class="info-kv-label">Your Private Account</span>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:4px;">
          <span class="truncate" style="font-size:0.84rem;">${escapeHtml(meProfile.email)}</span>
          <span class="badge badge-emerald">Slot ${escapeHtml(meProfile.slot || '?')}/5</span>
        </div>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:6px;">
          <code style="font-size:0.72rem;color:var(--text-muted);overflow:hidden;text-overflow:ellipsis;">UID: ${escapeHtml(meProfile.uid)}</code>
          <button type="button" id="copyUidBtn" class="btn btn-ghost btn-sm" style="height:26px;padding:0 8px;font-size:0.74rem;">Copy</button>
        </div>
      </div>
    `,
    footerHtml: `
      <button type="button" class="btn btn-secondary btn-sm" id="settingsEditProfileBtn">Edit Profile</button>
      <button type="button" class="btn btn-danger btn-sm" id="settingsLogoutBtn">Logout</button>
    `,
    onMount: (el, close) => {
      el.querySelector('#settingsLightToggle').addEventListener('change', (e) => {
        setTheme(e.target.checked ? 'light' : 'dark');
      });
      el.querySelector('#settingsSoundToggle').addEventListener('change', (e) => {
        setSoundEnabled(e.target.checked);
        if (e.target.checked) playMessageChime();
      });
      el.querySelector('#copyUidBtn').addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(meProfile.uid);
          showToast('User ID copied!', 'success');
        } catch (_) {
          showToast('Could not copy automatically.', 'warning');
        }
      });
      el.querySelector('#settingsEditProfileBtn').addEventListener('click', () => {
        close();
        if (typeof onEditProfile === 'function') onEditProfile();
      });
      el.querySelector('#settingsLogoutBtn').addEventListener('click', () => {
        close();
        if (typeof onLogout === 'function') onLogout();
      });
    }
  });
}

// ---- Render Right Sidebar for 1-to-1 Member Profile ----
export function renderDirectInfoPanel(container, { user, presence, isBlocked, blockedByThem, onToggleBlock, onReport }) {
  if (!user) return;
  const online = Boolean(presence?.online) && !isBlocked && !blockedByThem;
  const statusText = (isBlocked || blockedByThem)
    ? 'Status hidden'
    : online ? 'Online now' : formatLastSeen(presence?.lastSeen);

  container.innerHTML = `
    <div class="info-hero">
      ${renderAvatarHtml({
        name: user.username,
        image: user.profileImage,
        color: user.avatarColor,
        seed: user.uid,
        size: 'xl',
        showStatus: !isBlocked && !blockedByThem,
        online
      })}
      <div class="info-name">${escapeHtml(user.username || 'Member')}</div>
      <div class="info-sub" style="color:${online ? 'var(--status-online)' : 'var(--text-muted)'}">${escapeHtml(statusText)}</div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:center;margin-top:4px;">
        <span class="badge badge-emerald">Member Slot ${escapeHtml(user.slot || '?')}</span>
        ${user.role === 'admin' ? '<span class="badge badge-muted">Circle Admin</span>' : ''}
      </div>
    </div>

    <div class="info-section">
      <div class="info-kv">
        <span class="info-kv-label">About</span>
        <span class="info-bio">${escapeHtml(user.bio || 'Available on Pvt.बातें')}</span>
      </div>
      <div class="info-kv">
        <span class="info-kv-label">Email</span>
        <span>${escapeHtml(user.email || '—')}</span>
      </div>
    </div>

    <div class="info-section">
      <div class="section-micro-label" style="margin-bottom:2px;">Safety &amp; Privacy</div>
      <div class="info-actions">
        <button type="button" id="infoBlockBtn" class="btn ${isBlocked ? 'btn-secondary' : 'btn-danger'} btn-sm btn-full">
          ${isBlocked ? 'Unblock Member' : 'Block Member'}
        </button>
        <button type="button" id="infoReportBtn" class="btn btn-secondary btn-sm btn-full">
          Report Member
        </button>
      </div>
    </div>
  `;

  container.querySelector('#infoBlockBtn')?.addEventListener('click', onToggleBlock);
  container.querySelector('#infoReportBtn')?.addEventListener('click', onReport);
}
