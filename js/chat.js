// ============================================================================
// Pvt.बातें — Main Chat Dashboard Orchestrator
// Coordinates Auth Guard, Presence, Users, Conversations, Groups, Messages & UI
// ============================================================================

import {
  ref,
  get,
  set,
  onValue,
  serverTimestamp
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js';

import { db, MAX_USERS, MEDIA_SHARING_ENABLED } from './firebase-config.js';
import {
  escapeHtml,
  renderAvatarHtml,
  formatShortListTime,
  formatLastSeen,
  getDirectChatId,
  initThemeToggle,
  showToast,
  debounce,
  openModal
} from './utils.js';
import { requireAuthorizedSession, logoutUser } from './auth.js';
import { startPresence, setOfflineNow, stopPresence } from './presence.js';
import {
  openEditProfileModal,
  openSettingsModal,
  openReportUserModal,
  toggleBlockUser,
  renderDirectInfoPanel
} from './profile.js';
import { openCreateGroupModal, renderGroupInfoPanel } from './groups.js';
import { MessageController } from './messages.js';

// ---- Application State ----
const state = {
  meUser: null,
  meProfile: null,
  allUsers: {},
  presenceMap: {},
  userChats: {}, // chatId -> { type, lastMessage, lastMessageTime, lastSenderId, unreadCount }
  myBlocks: {},  // targetUid -> true
  chatMetas: {}, // chatId -> full chat metadata (excluding messages)
  activeChatId: null,
  activeChatMeta: null,
  activePeerUid: null,
  activePeerBlockedMe: false,
  activeTypingSummary: '',
  currentTab: 'chats',
  searchQuery: '',
  infoOpenDesktop: true,
  infoOpenMobile: false
};

let globalUnsubs = [];
let activeChatMetaUnsub = null;
let activePeerBlockUnsub = null;
let messageController = null;

// ---- Bootstrap ----
initThemeToggle('#themeToggleBtn');

requireAuthorizedSession((user, profile) => {
  state.meUser = user;
  state.meProfile = profile;
  bootWorkspace();
});

function bootWorkspace() {
  // Initialize message controller
  messageController = new MessageController({
    getContext: () => ({
      meProfile: state.meProfile,
      allUsers: state.allUsers,
      presenceMap: state.presenceMap,
      isBlocked: Boolean(state.activePeerUid && state.myBlocks[state.activePeerUid]),
      blockedByThem: state.activePeerBlockedMe
    }),
    onTypingSummary: (summary) => {
      state.activeTypingSummary = summary;
      renderChatHeader();
    }
  });

  bindUIEvents();
  renderMeCard();
  subscribeCoreData();

  // Hide splash smoothly
  requestAnimationFrame(() => {
    document.getElementById('appSplash')?.classList.add('hidden');
  });
}

// Lightweight metadata loader that NEVER downloads chats/{chatId}/messages
async function fetchChatMeta(chatId) {
  const fields = ['type', 'name', 'description', 'groupImage', 'avatarColor', 'createdBy', 'createdAt', 'members', 'admins'];
  const snaps = await Promise.all(fields.map(f => get(ref(db, `chats/${chatId}/${f}`)).catch(() => null)));
  if (!snaps[0] || !snaps[0].exists()) return null;
  const meta = {};
  fields.forEach((f, i) => {
    if (snaps[i] && snaps[i].exists()) meta[f] = snaps[i].val();
  });
  return meta;
}

// ---- Core Real-Time Subscriptions ----
function subscribeCoreData() {
  clearGlobalUnsubs();

  // 1. Presence (.info/connected + onDisconnect + member online map)
  startPresence(state.meProfile.uid, {
    onConnectionChange: (online) => {
      const banner = document.getElementById('connectionBanner');
      banner?.classList.toggle('hidden', online);
      const statusEl = document.getElementById('meStatus');
      if (statusEl) {
        statusEl.classList.toggle('offline', !online);
        statusEl.innerHTML = `<span class="dot"></span><span>${online ? 'Online' : 'Reconnecting...'}</span>`;
      }
    },
    onPresenceMap: (map) => {
      state.presenceMap = map || {};
      renderOnlineStrip();
      renderSidebarList();
      if (state.activeChatId) {
        renderChatHeader();
        renderInfoPanel();
      }
    }
  });

  // 2. Registered community members (max 5)
  globalUnsubs.push(
    onValue(ref(db, 'users'), (snap) => {
      const data = snap.exists() ? snap.val() : {};
      state.allUsers = data;
      if (data[state.meProfile.uid]) {
        state.meProfile = { ...state.meProfile, ...data[state.meProfile.uid] };
        renderMeCard();
      }
      const count = Object.keys(data).length;
      const summaryEl = document.getElementById('memberSlotSummary');
      if (summaryEl) summaryEl.textContent = `${count}/${MAX_USERS} circle members`;

      renderOnlineStrip();
      renderSidebarList();
      if (state.activeChatId) {
        renderChatHeader();
        renderInfoPanel();
      }
    }, (err) => console.warn('Users subscription error:', err))
  );

  // 3. My recent conversations list
  globalUnsubs.push(
    onValue(ref(db, `userChats/${state.meProfile.uid}`), async (snap) => {
      state.userChats = snap.exists() ? snap.val() : {};
      // Load metadata for any group chat we haven't cached yet (names/avatars)
      const groupIds = Object.entries(state.userChats)
        .filter(([, meta]) => meta?.type === 'group')
        .map(([id]) => id);
      await Promise.all(groupIds.map(async (gid) => {
        if (!state.chatMetas[gid]) {
          try {
            const meta = await fetchChatMeta(gid);
            if (meta) state.chatMetas[gid] = meta;
          } catch (_) {}
        }
      }));
      updateTabUnreadBadges();
      renderSidebarList();
    }, (err) => console.warn('userChats error:', err))
  );

  // 4. My blocked users list
  globalUnsubs.push(
    onValue(ref(db, `blocks/${state.meProfile.uid}`), (snap) => {
      state.myBlocks = snap.exists() ? snap.val() : {};
      if (state.activeChatId) {
        updateBlockBanner();
        renderChatHeader();
        renderInfoPanel();
      }
    })
  );
}

function clearGlobalUnsubs() {
  globalUnsubs.forEach(fn => {
    try { fn(); } catch (_) {}
  });
  globalUnsubs = [];
}

// ---- Bind Static UI Events ----
function bindUIEvents() {
  // Profile edit
  const openMyProfile = () => openEditProfileModal(state.meProfile, (updated) => {
    state.meProfile = updated;
    renderMeCard();
  });
  document.getElementById('meCard')?.addEventListener('click', openMyProfile);
  document.getElementById('meCard')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      openMyProfile();
    }
  });

  // Settings modal
  const handleLogout = async () => {
    await messageController?.detach();
    detachActiveChatListeners();
    await setOfflineNow();
    stopPresence();
    clearGlobalUnsubs();
    await logoutUser();
  };
  document.getElementById('settingsBtn')?.addEventListener('click', () => {
    openSettingsModal(state.meProfile, { onEditProfile: openMyProfile, onLogout: handleLogout });
  });
  document.getElementById('logoutBtn')?.addEventListener('click', handleLogout);

  // New group creation
  const handleNewGroup = () => {
    openCreateGroupModal(state.meProfile, state.allUsers, (chatId) => {
      setTab('groups');
      openConversation(chatId);
    });
  };
  document.getElementById('newGroupBtn')?.addEventListener('click', handleNewGroup);
  document.getElementById('emptyNewGroupBtn')?.addEventListener('click', handleNewGroup);

  document.getElementById('emptyNewChatBtn')?.addEventListener('click', () => setTab('people'));

  // Search
  const searchInput = document.getElementById('sidebarSearch');
  const clearBtn = document.getElementById('searchClearBtn');
  const applySearch = debounce(() => {
    state.searchQuery = (searchInput?.value || '').trim().toLowerCase();
    clearBtn?.classList.toggle('hidden', !state.searchQuery);
    renderSidebarList();
  }, 120);
  searchInput?.addEventListener('input', applySearch);
  clearBtn?.addEventListener('click', () => {
    if (searchInput) searchInput.value = '';
    state.searchQuery = '';
    clearBtn.classList.add('hidden');
    renderSidebarList();
    searchInput?.focus();
  });

  // Tabs
  document.querySelectorAll('.tab-btn[data-tab]').forEach(btn => {
    btn.addEventListener('click', () => setTab(btn.dataset.tab));
  });

  // Mobile back button
  document.getElementById('mobileBackBtn')?.addEventListener('click', () => {
    document.getElementById('chatApp')?.classList.remove('mobile-chat-open');
    closeInfoPanel();
  });

  // Info panel toggle
  document.getElementById('toggleInfoBtn')?.addEventListener('click', toggleInfoPanel);
  document.getElementById('chatHeaderPeer')?.addEventListener('click', toggleInfoPanel);
  document.getElementById('chatHeaderPeer')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      toggleInfoPanel();
    }
  });
  document.getElementById('closeInfoBtn')?.addEventListener('click', closeInfoPanel);
  document.getElementById('drawerScrim')?.addEventListener('click', closeInfoPanel);

  // Unblock button in banner
  document.getElementById('unblockBannerBtn')?.addEventListener('click', async () => {
    if (!state.activePeerUid) return;
    await toggleBlockUser(state.meProfile.uid, state.activePeerUid, false);
  });

  // Media attachment info (Spark plan honest notice)
  document.getElementById('attachInfoBtn')?.addEventListener('click', () => {
    openModal({
      title: 'Media & File Sharing',
      bodyHtml: `
        <div class="alert alert-info">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>
          <div>
            <strong>${MEDIA_SHARING_ENABLED ? 'Enabled' : 'Disabled on Firebase Spark (Free) Plan'}</strong><br>
            Firebase Cloud Storage requires enabling a Blaze billing account. To guarantee <strong>Pvt.बातें</strong> stays 100% free with zero billing risk, chat image/file attachments are intentionally disabled in v1.
          </div>
        </div>
        <p style="font-size:0.86rem;color:var(--text-secondary);line-height:1.55;">
          Profile photos and group icons still work via lightweight client-side compression stored safely within Realtime Database (&lt;33 KB).
        </p>
      `,
      footerHtml: `<button type="button" class="btn btn-primary btn-sm" data-modal-close>Got it</button>`
    });
  });

  // Clean up typing indicator when closing window
  window.addEventListener('beforeunload', () => {
    messageController?.stopTypingNow();
  });
}

// ---- Tabs ----
function setTab(tab) {
  state.currentTab = tab;
  document.querySelectorAll('.tab-btn[data-tab]').forEach(btn => {
    const active = btn.dataset.tab === tab;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });
  renderSidebarList();
}

// ---- Start or Open Direct 1-to-1 Chat ----
async function startDirectChat(peerUid) {
  if (!peerUid || peerUid === state.meProfile.uid) return;
  const chatId = getDirectChatId(state.meProfile.uid, peerUid);
  const chatRef = ref(db, `chats/${chatId}`);

  try {
    const snap = await get(ref(db, `chats/${chatId}/type`));
    if (!snap.exists()) {
      await set(chatRef, {
        type: 'direct',
        members: {
          [state.meProfile.uid]: true,
          [peerUid]: true
        },
        createdBy: state.meProfile.uid,
        createdAt: serverTimestamp()
      });
    }
    await openConversation(chatId);
  } catch (err) {
    showToast(err.message || 'Could not start private chat.', 'error');
  }
}

// ---- Open Any Conversation (Direct or Group) ----
async function openConversation(chatId) {
  detachActiveChatListeners();

  state.activeChatId = chatId;
  state.activeTypingSummary = '';
  state.activePeerUid = null;
  state.activePeerBlockedMe = false;

  document.getElementById('chatEmptyState')?.classList.add('hidden');
  document.getElementById('chatActiveView')?.classList.remove('hidden');
  document.getElementById('chatApp')?.classList.add('mobile-chat-open');

  // Highlight in sidebar
  renderSidebarList();

  // Fetch lightweight metadata (never downloads /messages subtree)
  const loadAndSubscribeMeta = async () => {
    try {
      const meta = await fetchChatMeta(chatId);
      if (!meta) {
        showToast('Conversation no longer exists.', 'warning');
        resetToEmptyChat();
        return;
      }
      state.chatMetas[chatId] = meta;
      state.activeChatMeta = meta;

      if (meta.type === 'direct') {
        state.activePeerUid = Object.keys(meta.members || {}).find(id => id !== state.meProfile.uid) || null;
        if (state.activePeerUid) {
          activePeerBlockUnsub = onValue(ref(db, `blocks/${state.activePeerUid}/${state.meProfile.uid}`), (bSnap) => {
            state.activePeerBlockedMe = bSnap.val() === true;
            updateBlockBanner();
            renderChatHeader();
            renderInfoPanel();
          });
        }
      }

      renderChatHeader();
      updateBlockBanner();
      renderInfoPanel();
      await messageController.openChat(chatId, meta);

      // Watch group/direct metadata updates without downloading /messages!
      activeChatMetaUnsub = onValue(ref(db, `chats/${chatId}/members`), async (mSnap) => {
        if (state.activeChatId !== chatId) return;
        const members = mSnap.exists() ? mSnap.val() : {};
        if (!members[state.meProfile.uid]) {
          showToast('You are no longer a member of this group.', 'info');
          resetToEmptyChat();
          return;
        }
        const [nameS, descS, imgS, colorS, adminsS] = await Promise.all([
          get(ref(db, `chats/${chatId}/name`)).catch(() => null),
          get(ref(db, `chats/${chatId}/description`)).catch(() => null),
          get(ref(db, `chats/${chatId}/groupImage`)).catch(() => null),
          get(ref(db, `chats/${chatId}/avatarColor`)).catch(() => null),
          get(ref(db, `chats/${chatId}/admins`)).catch(() => null)
        ]);
        state.activeChatMeta = {
          ...state.activeChatMeta,
          members,
          name: nameS?.exists() ? nameS.val() : state.activeChatMeta.name,
          description: descS?.exists() ? descS.val() : '',
          groupImage: imgS?.exists() ? imgS.val() : '',
          avatarColor: colorS?.exists() ? colorS.val() : state.activeChatMeta.avatarColor,
          admins: adminsS?.exists() ? adminsS.val() : {}
        };
        state.chatMetas[chatId] = state.activeChatMeta;
        messageController.updateChatMeta(state.activeChatMeta);
        renderChatHeader();
        renderInfoPanel();
        renderSidebarList();
      });
    } catch (err) {
      showToast(err.message || 'Unable to open conversation.', 'error');
    }
  };

  await loadAndSubscribeMeta();
}

function detachActiveChatListeners() {
  if (typeof activeChatMetaUnsub === 'function') {
    activeChatMetaUnsub();
    activeChatMetaUnsub = null;
  }
  if (typeof activePeerBlockUnsub === 'function') {
    activePeerBlockUnsub();
    activePeerBlockUnsub = null;
  }
}

function resetToEmptyChat() {
  messageController?.detach();
  detachActiveChatListeners();
  state.activeChatId = null;
  state.activeChatMeta = null;
  state.activePeerUid = null;
  state.activePeerBlockedMe = false;
  document.getElementById('chatActiveView')?.classList.add('hidden');
  document.getElementById('chatEmptyState')?.classList.remove('hidden');
  document.getElementById('chatApp')?.classList.remove('mobile-chat-open');
  closeInfoPanel();
  renderSidebarList();
}

// ---- Renderers ----
function renderMeCard() {
  if (!state.meProfile) return;
  const avatarWrap = document.getElementById('meAvatarWrap');
  const nameEl = document.getElementById('meName');
  if (avatarWrap) {
    avatarWrap.innerHTML = renderAvatarHtml({
      name: state.meProfile.username,
      image: state.meProfile.profileImage,
      color: state.meProfile.avatarColor,
      seed: state.meProfile.uid,
      size: 'md',
      showStatus: true,
      online: true
    });
  }
  if (nameEl) nameEl.textContent = state.meProfile.username || 'Member';
}

function renderOnlineStrip() {
  const strip = document.getElementById('onlineStrip');
  const avatars = document.getElementById('onlineAvatars');
  const countLabel = document.getElementById('onlineCountLabel');
  if (!strip || !avatars) return;

  const onlineMembers = Object.values(state.allUsers)
    .filter(u => u && u.uid && u.uid !== state.meProfile?.uid && state.presenceMap[u.uid]?.online && !state.myBlocks[u.uid]);

  if (!onlineMembers.length) {
    strip.classList.add('hidden');
    return;
  }
  strip.classList.remove('hidden');
  if (countLabel) countLabel.textContent = String(onlineMembers.length);

  avatars.innerHTML = onlineMembers.map(u => `
    <button type="button" class="online-chip" data-quick-dm="${escapeHtml(u.uid)}" title="Message ${escapeHtml(u.username)}">
      ${renderAvatarHtml({ name: u.username, image: u.profileImage, color: u.avatarColor, seed: u.uid, size: 'md', showStatus: true, online: true })}
      <span class="online-chip-name">${escapeHtml(u.username.split(' ')[0])}</span>
    </button>
  `).join('');

  avatars.querySelectorAll('[data-quick-dm]').forEach(btn => {
    btn.addEventListener('click', () => startDirectChat(btn.dataset.quickDm));
  });
}

function updateTabUnreadBadges() {
  let directUnread = 0;
  let groupUnread = 0;
  Object.values(state.userChats || {}).forEach(c => {
    const n = Number(c?.unreadCount || 0);
    if (c?.type === 'group') groupUnread += n;
    else directUnread += n;
  });
  const totalChats = directUnread + groupUnread;
  const cBadge = document.getElementById('chatsUnreadBadge');
  const gBadge = document.getElementById('groupsUnreadBadge');
  if (cBadge) {
    cBadge.textContent = String(totalChats);
    cBadge.classList.toggle('hidden', totalChats <= 0);
  }
  if (gBadge) {
    gBadge.textContent = String(groupUnread);
    gBadge.classList.toggle('hidden', groupUnread <= 0);
  }

  // Update browser tab title subtly with unread count while preserving brand
  document.title = totalChats > 0 ? `(${totalChats}) Pvt.बातें | Private Chat` : 'Pvt.बातें | Private Chat';
}

function renderSidebarList() {
  const listEl = document.getElementById('sidebarList');
  if (!listEl || !state.meProfile) return;
  const q = state.searchQuery;

  // MEMBERS tab
  if (state.currentTab === 'people') {
    const members = Object.values(state.allUsers)
      .filter(u => u && u.uid && u.uid !== state.meProfile.uid)
      .filter(u => !q || (u.username || '').toLowerCase().includes(q) || (u.email || '').toLowerCase().includes(q))
      .sort((a, b) => {
        const ao = state.presenceMap[a.uid]?.online ? 1 : 0;
        const bo = state.presenceMap[b.uid]?.online ? 1 : 0;
        if (bo !== ao) return bo - ao;
        return (a.username || '').localeCompare(b.username || '');
      });

    if (!members.length) {
      listEl.innerHTML = `
        <div class="sidebar-empty">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/></svg>
          <p>${q ? 'No matching members found.' : 'Waiting for other approved members to join your private circle.'}</p>
        </div>
      `;
      return;
    }

    listEl.innerHTML = members.map(u => {
      const online = Boolean(state.presenceMap[u.uid]?.online) && !state.myBlocks[u.uid];
      const sub = state.myBlocks[u.uid] ? 'Blocked' : (u.bio || (online ? 'Online' : formatLastSeen(state.presenceMap[u.uid]?.lastSeen)));
      return `
        <button type="button" class="conv-item" data-dm-peer="${escapeHtml(u.uid)}">
          ${renderAvatarHtml({ name: u.username, image: u.profileImage, color: u.avatarColor, seed: u.uid, size: 'md', showStatus: !state.myBlocks[u.uid], online })}
          <div class="conv-body">
            <div class="conv-top">
              <span class="conv-name"><span class="truncate">${escapeHtml(u.username)}</span></span>
              ${online ? '<span class="badge badge-emerald" style="font-size:0.65rem;padding:1px 6px;">Online</span>' : ''}
            </div>
            <div class="conv-bottom">
              <span class="conv-preview">${escapeHtml(sub)}</span>
            </div>
          </div>
        </button>
      `;
    }).join('');

    listEl.querySelectorAll('[data-dm-peer]').forEach(btn => {
      btn.addEventListener('click', () => startDirectChat(btn.dataset.dmPeer));
    });
    return;
  }

  // CHATS or GROUPS tab
  const entries = Object.entries(state.userChats || {})
    .filter(([, meta]) => state.currentTab === 'groups' ? meta?.type === 'group' : true)
    .map(([chatId, summary]) => {
      const isGroup = summary?.type === 'group';
      if (isGroup) {
        const gMeta = state.chatMetas[chatId] || {};
        return {
          chatId,
          isGroup: true,
          name: gMeta.name || 'Group Chat',
          image: gMeta.groupImage || '',
          color: gMeta.avatarColor,
          online: false,
          lastMessage: summary.lastMessage || 'No messages yet',
          lastMessageTime: summary.lastMessageTime || 0,
          lastSenderId: summary.lastSenderId || '',
          unreadCount: Number(summary.unreadCount || 0)
        };
      }
      const peerUid = chatId.split('__').find(id => id !== state.meProfile.uid);
      const peer = state.allUsers[peerUid] || { uid: peerUid, username: 'Member' };
      return {
        chatId,
        isGroup: false,
        peerUid,
        name: peer.username || 'Member',
        image: peer.profileImage || '',
        color: peer.avatarColor,
        online: Boolean(state.presenceMap[peerUid]?.online) && !state.myBlocks[peerUid],
        lastMessage: summary.lastMessage || 'Start chatting',
        lastMessageTime: summary.lastMessageTime || 0,
        lastSenderId: summary.lastSenderId || '',
        unreadCount: Number(summary.unreadCount || 0)
      };
    })
    .filter(item => !q || item.name.toLowerCase().includes(q) || item.lastMessage.toLowerCase().includes(q))
    .sort((a, b) => (b.lastMessageTime || 0) - (a.lastMessageTime || 0));

  if (!entries.length) {
    listEl.innerHTML = `
      <div class="sidebar-empty">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
        <p>${q ? 'No matching conversations.' : (state.currentTab === 'groups' ? 'No groups yet. Create one for your circle!' : 'No recent conversations yet. Open Members to say hello!')}</p>
        ${!q ? `<button type="button" class="btn btn-secondary btn-sm" id="sidebarEmptyAction">${state.currentTab === 'groups' ? 'Create Group' : 'View Members'}</button>` : ''}
      </div>
    `;
    listEl.querySelector('#sidebarEmptyAction')?.addEventListener('click', () => {
      if (state.currentTab === 'groups') {
        openCreateGroupModal(state.meProfile, state.allUsers, (cid) => openConversation(cid));
      } else {
        setTab('people');
      }
    });
    return;
  }

  listEl.innerHTML = entries.map(item => {
    const isActive = item.chatId === state.activeChatId;
    const prefix = item.lastSenderId === state.meProfile.uid ? 'You: ' : '';
    return `
      <button type="button" class="conv-item${isActive ? ' active' : ''}${item.unreadCount > 0 ? ' unread' : ''}" data-open-chat="${escapeHtml(item.chatId)}">
        ${renderAvatarHtml({
          name: item.name,
          image: item.image,
          color: item.color,
          seed: item.peerUid || item.chatId,
          size: 'md',
          showStatus: !item.isGroup,
          online: item.online
        })}
        <div class="conv-body">
          <div class="conv-top">
            <span class="conv-name">
              <span class="truncate">${escapeHtml(item.name)}</span>
              ${item.isGroup ? '<span class="badge badge-muted" style="font-size:0.62rem;padding:1px 5px;">Group</span>' : ''}
            </span>
            <span class="conv-time">${escapeHtml(formatShortListTime(item.lastMessageTime))}</span>
          </div>
          <div class="conv-bottom">
            <span class="conv-preview">${escapeHtml(prefix + item.lastMessage)}</span>
            ${item.unreadCount > 0 ? `<span class="unread-pill">${item.unreadCount}</span>` : ''}
          </div>
        </div>
      </button>
    `;
  }).join('');

  listEl.querySelectorAll('[data-open-chat]').forEach(btn => {
    btn.addEventListener('click', () => openConversation(btn.dataset.openChat));
  });
}

function renderChatHeader() {
  if (!state.activeChatId || !state.activeChatMeta) return;
  const avatarEl = document.getElementById('chatHeaderAvatar');
  const nameEl = document.getElementById('chatHeaderName');
  const statusEl = document.getElementById('chatHeaderStatus');

  if (state.activeChatMeta.type === 'group') {
    const memberIds = Object.keys(state.activeChatMeta.members || {});
    const onlineCount = memberIds.filter(uid => uid !== state.meProfile.uid && state.presenceMap[uid]?.online).length;
    if (avatarEl) {
      avatarEl.innerHTML = renderAvatarHtml({
        name: state.activeChatMeta.name || 'Group',
        image: state.activeChatMeta.groupImage,
        color: state.activeChatMeta.avatarColor,
        seed: state.activeChatId,
        size: 'md'
      });
    }
    if (nameEl) nameEl.textContent = state.activeChatMeta.name || 'Group Chat';
    if (statusEl) {
      if (state.activeTypingSummary) {
        statusEl.className = 'chat-peer-status typing';
        statusEl.textContent = state.activeTypingSummary;
      } else {
        statusEl.className = `chat-peer-status${onlineCount > 0 ? ' online' : ''}`;
        statusEl.textContent = `${memberIds.length} members${onlineCount > 0 ? ` · ${onlineCount} online` : ''}`;
      }
    }
    return;
  }

  // Direct 1-to-1
  const peer = state.allUsers[state.activePeerUid] || { uid: state.activePeerUid, username: 'Member' };
  const isBlocked = Boolean(state.activePeerUid && state.myBlocks[state.activePeerUid]);
  const hiddenStatus = isBlocked || state.activePeerBlockedMe;
  const online = Boolean(state.presenceMap[state.activePeerUid]?.online) && !hiddenStatus;

  if (avatarEl) {
    avatarEl.innerHTML = renderAvatarHtml({
      name: peer.username,
      image: peer.profileImage,
      color: peer.avatarColor,
      seed: peer.uid,
      size: 'md',
      showStatus: !hiddenStatus,
      online
    });
  }
  if (nameEl) nameEl.textContent = peer.username || 'Member';
  if (statusEl) {
    if (hiddenStatus) {
      statusEl.className = 'chat-peer-status';
      statusEl.textContent = isBlocked ? 'Blocked' : 'Unavailable';
    } else if (state.activeTypingSummary) {
      statusEl.className = 'chat-peer-status typing';
      statusEl.textContent = 'typing...';
    } else if (online) {
      statusEl.className = 'chat-peer-status online';
      statusEl.textContent = 'Online';
    } else {
      statusEl.className = 'chat-peer-status';
      statusEl.textContent = formatLastSeen(state.presenceMap[state.activePeerUid]?.lastSeen);
    }
  }
}

function updateBlockBanner() {
  const banner = document.getElementById('blockBanner');
  const text = document.getElementById('blockBannerText');
  const unblockBtn = document.getElementById('unblockBannerBtn');
  const input = document.getElementById('messageInput');
  const sendBtn = document.getElementById('sendBtn');

  if (!banner || !state.activeChatMeta || state.activeChatMeta.type !== 'direct') {
    banner?.classList.add('hidden');
    if (input) input.disabled = false;
    if (sendBtn) sendBtn.disabled = false;
    return;
  }

  const iBlocked = Boolean(state.activePeerUid && state.myBlocks[state.activePeerUid]);
  if (iBlocked) {
    text.textContent = 'You blocked this member. Unblock them to resume messaging.';
    unblockBtn?.classList.remove('hidden');
    banner.classList.remove('hidden');
    if (input) { input.disabled = true; input.placeholder = 'Unblock member to message...'; }
    if (sendBtn) sendBtn.disabled = true;
  } else if (state.activePeerBlockedMe) {
    text.textContent = 'You cannot send messages to this member right now.';
    unblockBtn?.classList.add('hidden');
    banner.classList.remove('hidden');
    if (input) { input.disabled = true; input.placeholder = 'Messaging unavailable'; }
    if (sendBtn) sendBtn.disabled = true;
  } else {
    banner.classList.add('hidden');
    if (input) { input.disabled = false; input.placeholder = 'Type a message...'; }
    if (sendBtn) sendBtn.disabled = false;
  }
}

function renderInfoPanel() {
  const titleEl = document.getElementById('infoPanelTitle');
  const bodyEl = document.getElementById('infoPanelBody');
  if (!bodyEl || !state.activeChatId || !state.activeChatMeta) return;

  if (state.activeChatMeta.type === 'group') {
    if (titleEl) titleEl.textContent = 'Group Info';
    renderGroupInfoPanel(bodyEl, {
      chatId: state.activeChatId,
      chatMeta: state.activeChatMeta,
      allUsers: state.allUsers,
      presenceMap: state.presenceMap,
      meProfile: state.meProfile,
      onStartPrivateChat: (uid) => {
        closeInfoPanel();
        startDirectChat(uid);
      },
      onLeftGroup: () => resetToEmptyChat()
    });
  } else {
    if (titleEl) titleEl.textContent = 'Member Info';
    const peer = state.allUsers[state.activePeerUid];
    if (!peer) return;
    const isBlocked = Boolean(state.myBlocks[peer.uid]);
    renderDirectInfoPanel(bodyEl, {
      user: peer,
      presence: state.presenceMap[peer.uid],
      isBlocked,
      blockedByThem: state.activePeerBlockedMe,
      onToggleBlock: () => toggleBlockUser(state.meProfile.uid, peer.uid, !isBlocked),
      onReport: () => openReportUserModal(state.meProfile.uid, peer)
    });
  }
}

// ---- Info Panel Drawer Toggle (Desktop vs Tablet/Mobile) ----
function toggleInfoPanel() {
  const app = document.getElementById('chatApp');
  const scrim = document.getElementById('drawerScrim');
  if (!app) return;

  if (window.innerWidth <= 1120) {
    state.infoOpenMobile = !state.infoOpenMobile;
    app.classList.toggle('info-open-mobile', state.infoOpenMobile);
    scrim?.classList.toggle('visible', state.infoOpenMobile);
  } else {
    state.infoOpenDesktop = !state.infoOpenDesktop;
    app.classList.toggle('info-closed', !state.infoOpenDesktop);
  }
}

function closeInfoPanel() {
  const app = document.getElementById('chatApp');
  const scrim = document.getElementById('drawerScrim');
  state.infoOpenMobile = false;
  app?.classList.remove('info-open-mobile');
  scrim?.classList.remove('visible');
  if (window.innerWidth > 1120) {
    state.infoOpenDesktop = false;
    app?.classList.add('info-closed');
  }
}
