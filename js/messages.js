// ============================================================================
// Pvt.बातें — Real-Time Messaging Engine
// Features: Pagination, Reply, Edit, Soft Delete, Sent/Delivered/Seen ticks,
//           Unread Counts, Typing Indicator, Emoji Picker, Scroll-to-Latest
// ============================================================================

import {
  ref,
  push,
  set,
  get,
  update,
  remove,
  query,
  orderByKey,
  limitToLast,
  endBefore,
  onChildAdded,
  onChildChanged,
  onChildRemoved,
  onValue,
  runTransaction,
  serverTimestamp
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js';

import { db, MESSAGE_PAGE_SIZE, MAX_MESSAGE_LENGTH } from './firebase-config.js';
import {
  EMOJI_CATEGORIES,
  escapeHtml,
  renderAvatarHtml,
  formatTime,
  formatDateDivider,
  showToast,
  confirmDialog
} from './utils.js';
import { registerTypingDisconnect, clearTypingDisconnect } from './presence.js';
import { playMessageChime } from './profile.js';

// SVG icons for ticks & hover actions
const TICK_SINGLE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>';
const TICK_DOUBLE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 7 17l-5-5"/><path d="m22 10-7.5 7.5L13 16"/></svg>';
const ICON_REPLY = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 17 4 12 9 7"/><path d="M20 18v-2a4 4 0 0 0-4-4H4"/></svg>';
const ICON_EDIT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>';
const ICON_DELETE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>';
const ICON_BAN = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/></svg>';

export class MessageController {
  constructor({ getContext, onTypingSummary }) {
    this.getContext = getContext; // () => ({ meProfile, allUsers, presenceMap, isBlocked, blockedByThem })
    this.onTypingSummary = onTypingSummary;

    this.chatId = null;
    this.chatMeta = null;
    this.unsubs = [];
    this.messagesMap = new Map(); // id -> message object
    this.orderedIds = [];
    this.oldestKey = null;
    this.hasMore = false;
    this.loadingOlder = false;
    this.initialLoadDone = false;

    this.replyTo = null; // { id, senderId, text }
    this.editingId = null;
    this.typingTimer = null;
    this.isTypingSent = false;
    this.scrolledUpUnread = 0;

    // DOM refs
    this.container = document.getElementById('messagesContainer');
    this.typingBar = document.getElementById('typingBar');
    this.typingText = document.getElementById('typingText');
    this.scrollBtn = document.getElementById('scrollBottomBtn');
    this.scrollBadge = document.getElementById('scrollBottomBadge');
    this.contextBar = document.getElementById('composerContext');
    this.contextLabel = document.getElementById('contextLabel');
    this.contextText = document.getElementById('contextText');
    this.input = document.getElementById('messageInput');
    this.sendBtn = document.getElementById('sendBtn');
    this.emojiBtn = document.getElementById('emojiToggleBtn');
    this.emojiPicker = document.getElementById('emojiPicker');

    this.activeEmojiCat = EMOJI_CATEGORIES[0].id;
    this.bindStaticEvents();
  }

  bindStaticEvents() {
    // Scroll tracking for scroll-to-latest button
    this.container?.addEventListener('scroll', () => {
      if (this.isNearBottom()) {
        this.scrolledUpUnread = 0;
        this.updateScrollButton();
      } else {
        this.scrollBtn?.classList.remove('hidden');
      }
    });

    this.scrollBtn?.addEventListener('click', () => {
      this.scrollToBottom(true);
      this.scrolledUpUnread = 0;
      this.updateScrollButton();
    });

    // Cancel reply / edit
    document.getElementById('cancelContextBtn')?.addEventListener('click', () => this.clearComposerContext());

    // Composer submit
    document.getElementById('composerForm')?.addEventListener('submit', (e) => {
      e.preventDefault();
      this.handleSubmit();
    });

    // Auto-grow textarea & Enter-to-send
    this.input?.addEventListener('input', () => {
      this.autoResizeInput();
      this.handleTypingInput();
    });

    this.input?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        this.handleSubmit();
      }
    });

    this.input?.addEventListener('blur', () => {
      this.stopTypingNow();
    });

    // Emoji picker toggle & outside click
    this.emojiBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleEmojiPicker();
    });

    document.addEventListener('click', (e) => {
      if (this.emojiPicker && !this.emojiPicker.classList.contains('hidden')) {
        if (!this.emojiPicker.contains(e.target) && !this.emojiBtn.contains(e.target)) {
          this.emojiPicker.classList.add('hidden');
        }
      }
      // Close mobile message action popover when tapping elsewhere
      if (!e.target.closest('.msg-row')) {
        this.container?.querySelectorAll('.msg-row.actions-open').forEach(r => r.classList.remove('actions-open'));
      }
    });

    // Mark visible messages as seen when window regains focus
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && this.chatId) {
        this.markChatSeenAndResetUnread();
      }
    });

    // Event delegation inside message stream
    this.container?.addEventListener('click', (e) => {
      const replyQuote = e.target.closest('[data-jump-to]');
      if (replyQuote) {
        this.jumpToMessage(replyQuote.dataset.jumpTo);
        return;
      }
      const actionBtn = e.target.closest('[data-msg-action]');
      if (actionBtn) {
        e.stopPropagation();
        const msgId = actionBtn.dataset.msgId;
        const action = actionBtn.dataset.msgAction;
        if (action === 'reply') this.startReply(msgId);
        if (action === 'edit') this.startEdit(msgId);
        if (action === 'delete') this.deleteMessage(msgId);
        return;
      }
      const loadBtn = e.target.closest('#loadOlderBtn');
      if (loadBtn) {
        this.loadOlderMessages();
        return;
      }
      // Toggle actions on touch/click
      const row = e.target.closest('.msg-row');
      if (row && !row.classList.contains('system-only')) {
        const wasOpen = row.classList.contains('actions-open');
        this.container.querySelectorAll('.msg-row.actions-open').forEach(r => r.classList.remove('actions-open'));
        if (!wasOpen) row.classList.add('actions-open');
      }
    });
  }

  // ---- Open / Switch Chat ----
  async openChat(chatId, chatMeta) {
    await this.detach();
    this.chatId = chatId;
    this.chatMeta = chatMeta;
    this.messagesMap.clear();
    this.orderedIds = [];
    this.oldestKey = null;
    this.hasMore = false;
    this.initialLoadDone = false;
    this.scrolledUpUnread = 0;
    this.clearComposerContext();
    this.updateScrollButton();

    if (this.container) {
      this.container.innerHTML = `<div class="load-more-wrap" style="padding:36px 0;"><div class="spinner spinner-lg"></div></div>`;
    }

    const { meProfile } = this.getContext();
    await registerTypingDisconnect(chatId, meProfile.uid);

    // First do a quick check of the initial page size to decide whether "Load older" shows
    const msgsRef = ref(db, `chats/${chatId}/messages`);
    const q = query(msgsRef, orderByKey(), limitToLast(MESSAGE_PAGE_SIZE));

    try {
      const initialSnap = await get(q);
      // Guard if user switched chats while awaiting
      if (this.chatId !== chatId) return;

      const count = initialSnap.exists() ? initialSnap.size : 0;
      this.hasMore = count >= MESSAGE_PAGE_SIZE;
      if (this.container) this.container.innerHTML = '';

      if (initialSnap.exists()) {
        initialSnap.forEach((child) => {
          const msg = { id: child.key, ...child.val() };
          this.messagesMap.set(msg.id, msg);
          this.orderedIds.push(msg.id);
        });
        this.oldestKey = this.orderedIds[0] || null;
        this.renderAllMessages();
        this.scrollToBottom(false);
        this.markVisibleReceipts();
      } else {
        this.renderEmptyHint();
      }
      this.initialLoadDone = true;
    } catch (err) {
      console.error('Failed to load messages:', err);
      if (this.container) {
        this.container.innerHTML = `<div class="sidebar-empty"><p>Unable to load messages: ${escapeHtml(err.message || 'Permission denied')}</p></div>`;
      }
      return;
    }

    // Reset unread count immediately upon opening
    this.resetUnreadCount();

    // Live listeners (limited to the last MESSAGE_PAGE_SIZE to stay Spark-efficient)
    const uAdd = onChildAdded(q, (snap) => {
      if (this.chatId !== chatId) return;
      if (this.messagesMap.has(snap.key)) return;
      const msg = { id: snap.key, ...snap.val() };
      this.messagesMap.set(msg.id, msg);
      this.orderedIds.push(msg.id);
      if (!this.oldestKey) this.oldestKey = msg.id;

      // Clear empty hint if present
      this.container?.querySelector('.chat-no-msgs-hint')?.remove();

      const wasNearBottom = this.isNearBottom();
      this.appendMessageNode(msg);

      const { meProfile: me } = this.getContext();
      if (msg.senderId !== me.uid && msg.type !== 'system') {
        if (this.initialLoadDone) playMessageChime();
        if (document.visibilityState === 'visible') {
          this.markSingleReceipt(msg);
          this.resetUnreadCount();
        } else {
          this.markDeliveredOnly(msg);
        }
      }

      if (wasNearBottom || msg.senderId === me.uid) {
        this.scrollToBottom(true);
      } else {
        this.scrolledUpUnread += 1;
        this.updateScrollButton();
      }
    });

    const uChange = onChildChanged(q, (snap) => {
      if (this.chatId !== chatId) return;
      const updated = { id: snap.key, ...snap.val() };
      this.messagesMap.set(updated.id, updated);
      this.patchMessageNode(updated);
    });

    const uRemove = onChildRemoved(q, (snap) => {
      if (this.chatId !== chatId) return;
      this.messagesMap.delete(snap.key);
      this.orderedIds = this.orderedIds.filter(id => id !== snap.key);
      this.container?.querySelector(`[data-msg-row="${CSS.escape(snap.key)}"]`)?.remove();
    });

    // Live typing listener for this conversation
    const typingRef = ref(db, `typing/${chatId}`);
    const uTyping = onValue(typingRef, (snap) => {
      if (this.chatId !== chatId) return;
      this.renderTypingIndicator(snap.exists() ? snap.val() : {});
    });

    this.unsubs.push(uAdd, uChange, uRemove, uTyping);
  }

  updateChatMeta(chatMeta) {
    this.chatMeta = chatMeta;
    // Recompute tick statuses on own messages if members changed
    this.orderedIds.forEach(id => {
      const m = this.messagesMap.get(id);
      if (m) this.patchMessageNode(m);
    });
  }

  async detach() {
    this.stopTypingNow();
    await clearTypingDisconnect();
    this.unsubs.forEach(fn => {
      try { fn(); } catch (_) {}
    });
    this.unsubs = [];
    this.chatId = null;
    this.chatMeta = null;
    if (this.typingBar) this.typingBar.classList.add('hidden');
    if (this.emojiPicker) this.emojiPicker.classList.add('hidden');
  }

  // ---- Pagination: Load Older Messages ----
  async loadOlderMessages() {
    if (!this.chatId || !this.oldestKey || this.loadingOlder) return;
    this.loadingOlder = true;
    const btn = document.getElementById('loadOlderBtn');
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Loading...';
    }
    const prevHeight = this.container?.scrollHeight || 0;

    try {
      const olderQ = query(
        ref(db, `chats/${this.chatId}/messages`),
        orderByKey(),
        endBefore(this.oldestKey),
        limitToLast(MESSAGE_PAGE_SIZE)
      );
      const snap = await get(olderQ);
      const older = [];
      if (snap.exists()) {
        snap.forEach(child => {
          if (!this.messagesMap.has(child.key)) {
            older.push({ id: child.key, ...child.val() });
          }
        });
      }
      this.hasMore = older.length >= MESSAGE_PAGE_SIZE;
      if (older.length > 0) {
        older.forEach(m => this.messagesMap.set(m.id, m));
        this.orderedIds = [...older.map(m => m.id), ...this.orderedIds];
        this.oldestKey = this.orderedIds[0];
        this.renderAllMessages();
        // Preserve scroll anchor
        if (this.container) {
          this.container.scrollTop = this.container.scrollHeight - prevHeight;
        }
        this.markVisibleReceipts();
      } else {
        this.hasMore = false;
        this.container?.querySelector('.load-more-wrap')?.remove();
      }
    } catch (err) {
      showToast(err.message || 'Could not load older messages.', 'error');
    } finally {
      this.loadingOlder = false;
    }
  }

  // ---- Send / Edit Submit ----
  async handleSubmit() {
    if (!this.chatId) return;
    const { meProfile, isBlocked, blockedByThem } = this.getContext();
    if (this.chatMeta?.type === 'direct' && (isBlocked || blockedByThem)) {
      showToast(isBlocked ? 'Unblock this member to send messages.' : 'You cannot send messages to this member.', 'warning');
      return;
    }

    const rawText = this.input?.value || '';
    const text = rawText.trim();
    if (!text) return;
    if (text.length > MAX_MESSAGE_LENGTH) {
      showToast(`Message is too long (max ${MAX_MESSAGE_LENGTH} characters).`, 'warning');
      return;
    }

    this.stopTypingNow();
    if (this.emojiPicker) this.emojiPicker.classList.add('hidden');

    // EDIT EXISTING MESSAGE
    if (this.editingId) {
      const targetId = this.editingId;
      const existing = this.messagesMap.get(targetId);
      if (!existing || existing.senderId !== meProfile.uid) {
        this.clearComposerContext();
        return;
      }
      this.input.value = '';
      this.autoResizeInput();
      this.clearComposerContext();

      try {
        await update(ref(db, `chats/${this.chatId}/messages/${targetId}`), {
          text,
          editedAt: serverTimestamp()
        });
        // Keep conversation list preview synced if editing the latest message
        const isLast = this.orderedIds[this.orderedIds.length - 1] === targetId;
        if (isLast) {
          const previewUpdates = {};
          Object.keys(this.chatMeta?.members || {}).forEach(uid => {
            previewUpdates[`userChats/${uid}/${this.chatId}/lastMessage`] = text.slice(0, 120);
          });
          await update(ref(db), previewUpdates);
        }
      } catch (err) {
        showToast(err.message || 'Could not edit message.', 'error');
      }
      return;
    }

    // SEND NEW MESSAGE
    const replySnapshot = this.replyTo ? { ...this.replyTo } : null;
    this.input.value = '';
    this.autoResizeInput();
    this.clearComposerContext();
    this.input.focus();

    const chatId = this.chatId;
    const msgRef = push(ref(db, `chats/${chatId}/messages`));
    const msgData = {
      senderId: meProfile.uid,
      text,
      type: 'text',
      timestamp: serverTimestamp(),
      deliveredTo: { [meProfile.uid]: true },
      seenBy: { [meProfile.uid]: true }
    };
    if (replySnapshot) {
      msgData.replyTo = replySnapshot;
    }

    try {
      await set(msgRef, msgData);

      // Update userChats summary for every member & increment unread for recipients
      const memberIds = Object.keys(this.chatMeta?.members || {});
      const preview = text.slice(0, 120);
      const summaryUpdates = {};
      memberIds.forEach(uid => {
        summaryUpdates[`userChats/${uid}/${chatId}/type`] = this.chatMeta?.type || 'direct';
        summaryUpdates[`userChats/${uid}/${chatId}/lastMessage`] = preview;
        summaryUpdates[`userChats/${uid}/${chatId}/lastMessageTime`] = serverTimestamp();
        summaryUpdates[`userChats/${uid}/${chatId}/lastSenderId`] = meProfile.uid;
        if (uid === meProfile.uid) {
          summaryUpdates[`userChats/${uid}/${chatId}/unreadCount`] = 0;
        }
      });
      await update(ref(db), summaryUpdates);

      // Safely increment unread counters for other members via transaction
      await Promise.all(
        memberIds
          .filter(uid => uid !== meProfile.uid)
          .map(uid => runTransaction(ref(db, `userChats/${uid}/${chatId}/unreadCount`), (curr) => (curr || 0) + 1).catch(() => {}))
      );
    } catch (err) {
      console.error('Send failed:', err);
      showToast(err.message || 'Could not send message.', 'error');
      // Restore draft so user never loses text
      if (!this.input.value) {
        this.input.value = text;
        this.autoResizeInput();
      }
    }
  }

  // ---- Reply / Edit / Delete Helpers ----
  startReply(msgId) {
    const msg = this.messagesMap.get(msgId);
    if (!msg || msg.deleted || msg.type === 'system') return;
    const { allUsers, meProfile } = this.getContext();
    const senderName = msg.senderId === meProfile.uid ? 'yourself' : (allUsers[msg.senderId]?.username || 'Member');
    this.editingId = null;
    this.replyTo = {
      id: msgId,
      senderId: msg.senderId,
      text: String(msg.text || '').slice(0, 120)
    };
    this.contextLabel.textContent = `Replying to ${senderName}`;
    this.contextText.textContent = this.replyTo.text;
    this.contextBar?.classList.remove('hidden');
    this.input?.focus();
  }

  startEdit(msgId) {
    const msg = this.messagesMap.get(msgId);
    const { meProfile } = this.getContext();
    if (!msg || msg.deleted || msg.senderId !== meProfile.uid || msg.type === 'system') return;
    this.replyTo = null;
    this.editingId = msgId;
    this.contextLabel.textContent = 'Editing message';
    this.contextText.textContent = msg.text;
    this.contextBar?.classList.remove('hidden');
    this.input.value = msg.text;
    this.autoResizeInput();
    this.input.focus();
  }

  async deleteMessage(msgId) {
    const msg = this.messagesMap.get(msgId);
    const { meProfile } = this.getContext();
    if (!msg || msg.deleted || msg.senderId !== meProfile.uid) return;

    const ok = await confirmDialog({
      title: 'Delete message',
      message: 'This message will be removed for everyone in this conversation.',
      confirmLabel: 'Delete',
      danger: true
    });
    if (!ok) return;

    try {
      await update(ref(db, `chats/${this.chatId}/messages/${msgId}`), {
        text: '',
        deleted: true,
        deletedAt: serverTimestamp()
      });
      const isLast = this.orderedIds[this.orderedIds.length - 1] === msgId;
      if (isLast) {
        const updates = {};
        Object.keys(this.chatMeta?.members || {}).forEach(uid => {
          updates[`userChats/${uid}/${this.chatId}/lastMessage`] = 'This message was deleted';
        });
        await update(ref(db), updates);
      }
      showToast('Message deleted.', 'info');
    } catch (err) {
      showToast(err.message || 'Could not delete message.', 'error');
    }
  }

  clearComposerContext() {
    this.replyTo = null;
    this.editingId = null;
    this.contextBar?.classList.add('hidden');
  }

  // ---- Receipts (Delivered & Seen) ----
  markVisibleReceipts() {
    if (!this.chatId) return;
    const { meProfile } = this.getContext();
    const batch = {};
    this.orderedIds.forEach(id => {
      const m = this.messagesMap.get(id);
      if (!m || m.senderId === meProfile.uid || m.type === 'system') return;
      if (!m.deliveredTo?.[meProfile.uid]) {
        batch[`chats/${this.chatId}/messages/${id}/deliveredTo/${meProfile.uid}`] = true;
      }
      if (document.visibilityState === 'visible' && !m.seenBy?.[meProfile.uid]) {
        batch[`chats/${this.chatId}/messages/${id}/seenBy/${meProfile.uid}`] = true;
      }
    });
    if (Object.keys(batch).length > 0) {
      update(ref(db), batch).catch(() => {});
    }
  }

  markChatSeenAndResetUnread() {
    this.markVisibleReceipts();
    this.resetUnreadCount();
  }

  markSingleReceipt(msg) {
    if (!this.chatId || !msg) return;
    const { meProfile } = this.getContext();
    const updates = {};
    if (!msg.deliveredTo?.[meProfile.uid]) {
      updates[`chats/${this.chatId}/messages/${msg.id}/deliveredTo/${meProfile.uid}`] = true;
    }
    if (!msg.seenBy?.[meProfile.uid]) {
      updates[`chats/${this.chatId}/messages/${msg.id}/seenBy/${meProfile.uid}`] = true;
    }
    if (Object.keys(updates).length) {
      update(ref(db), updates).catch(() => {});
    }
  }

  markDeliveredOnly(msg) {
    if (!this.chatId || !msg) return;
    const { meProfile } = this.getContext();
    if (!msg.deliveredTo?.[meProfile.uid]) {
      set(ref(db, `chats/${this.chatId}/messages/${msg.id}/deliveredTo/${meProfile.uid}`), true).catch(() => {});
    }
  }

  resetUnreadCount() {
    if (!this.chatId) return;
    const { meProfile } = this.getContext();
    set(ref(db, `userChats/${meProfile.uid}/${this.chatId}/unreadCount`), 0).catch(() => {});
  }

  computeTickHtml(msg) {
    const { meProfile, allUsers } = this.getContext();
    if (msg.senderId !== meProfile.uid || msg.deleted || msg.type === 'system') return '';

    const otherMembers = Object.keys(this.chatMeta?.members || {}).filter(uid => uid !== meProfile.uid);
    if (otherMembers.length === 0) {
      return `<span class="msg-tick" title="Sent">${TICK_SINGLE}</span>`;
    }

    const seenMembers = otherMembers.filter(uid => msg.seenBy?.[uid]);
    const deliveredMembers = otherMembers.filter(uid => msg.deliveredTo?.[uid]);

    if (seenMembers.length >= otherMembers.length) {
      const names = seenMembers.map(uid => allUsers[uid]?.username || 'Member').join(', ');
      return `<span class="msg-tick seen" title="Seen by ${escapeHtml(names)}">${TICK_DOUBLE}</span>`;
    }
    if (deliveredMembers.length > 0 || seenMembers.length > 0) {
      return `<span class="msg-tick" title="Delivered">${TICK_DOUBLE}</span>`;
    }
    return `<span class="msg-tick" title="Sent">${TICK_SINGLE}</span>`;
  }

  // ---- Typing Indicator ----
  handleTypingInput() {
    if (!this.chatId) return;
    const { meProfile, isBlocked, blockedByThem } = this.getContext();
    if (this.chatMeta?.type === 'direct' && (isBlocked || blockedByThem)) return;

    const hasText = (this.input?.value || '').trim().length > 0;
    if (!hasText) {
      this.stopTypingNow();
      return;
    }

    if (!this.isTypingSent) {
      this.isTypingSent = true;
      set(ref(db, `typing/${this.chatId}/${meProfile.uid}`), true).catch(() => {});
    }

    clearTimeout(this.typingTimer);
    this.typingTimer = setTimeout(() => {
      this.stopTypingNow();
    }, 2800);
  }

  stopTypingNow() {
    clearTimeout(this.typingTimer);
    this.typingTimer = null;
    if (this.isTypingSent && this.chatId) {
      const { meProfile } = this.getContext();
      this.isTypingSent = false;
      remove(ref(db, `typing/${this.chatId}/${meProfile.uid}`)).catch(() => {});
    }
  }

  renderTypingIndicator(typingMap) {
    const { meProfile, allUsers, isBlocked, blockedByThem } = this.getContext();
    if (this.chatMeta?.type === 'direct' && (isBlocked || blockedByThem)) {
      this.typingBar?.classList.add('hidden');
      this.onTypingSummary?.('');
      return;
    }
    const typers = Object.keys(typingMap || {})
      .filter(uid => uid !== meProfile.uid && typingMap[uid] === true)
      .map(uid => allUsers[uid]?.username || 'Someone');

    if (!typers.length) {
      this.typingBar?.classList.add('hidden');
      this.onTypingSummary?.('');
      return;
    }

    const label = typers.length === 1
      ? `${typers[0]} is typing...`
      : `${typers.join(', ')} are typing...`;

    if (this.typingText) this.typingText.textContent = label;
    this.typingBar?.classList.remove('hidden');
    this.onTypingSummary?.(label);
  }

  // ---- Rendering ----
  renderEmptyHint() {
    if (!this.container) return;
    this.container.innerHTML = `
      <div class="sidebar-empty chat-no-msgs-hint" style="margin:auto;">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
        <p style="font-weight:600;color:var(--text-primary);">No messages yet</p>
        <p>Send the first message to start your private conversation.</p>
      </div>
    `;
  }

  renderAllMessages() {
    if (!this.container) return;
    const frag = document.createDocumentFragment();

    if (this.hasMore) {
      const wrap = document.createElement('div');
      wrap.className = 'load-more-wrap';
      wrap.innerHTML = `<button type="button" id="loadOlderBtn" class="btn btn-secondary btn-sm">Load older messages</button>`;
      frag.appendChild(wrap);
    }

    let lastDateStr = '';
    let prevMsg = null;

    this.orderedIds.forEach(id => {
      const msg = this.messagesMap.get(id);
      if (!msg) return;
      const dateStr = msg.timestamp ? new Date(msg.timestamp).toDateString() : '';
      if (dateStr && dateStr !== lastDateStr) {
        frag.appendChild(this.createDateDivider(msg.timestamp));
        lastDateStr = dateStr;
        prevMsg = null;
      }
      frag.appendChild(this.createMessageElement(msg, prevMsg));
      prevMsg = msg.type === 'system' ? null : msg;
    });

    this.container.innerHTML = '';
    this.container.appendChild(frag);
  }

  appendMessageNode(msg) {
    if (!this.container) return;
    const prevId = this.orderedIds.length >= 2 ? this.orderedIds[this.orderedIds.length - 2] : null;
    const prevMsg = prevId ? this.messagesMap.get(prevId) : null;
    const dateStr = msg.timestamp ? new Date(msg.timestamp).toDateString() : '';
    const prevDateStr = prevMsg?.timestamp ? new Date(prevMsg.timestamp).toDateString() : '';

    if (dateStr && dateStr !== prevDateStr) {
      this.container.appendChild(this.createDateDivider(msg.timestamp));
    }
    this.container.appendChild(this.createMessageElement(msg, prevMsg?.type === 'system' ? null : prevMsg));
  }

  patchMessageNode(msg) {
    const existingEl = this.container?.querySelector(`[data-msg-row="${CSS.escape(msg.id)}"]`);
    if (!existingEl) return;
    const idx = this.orderedIds.indexOf(msg.id);
    const prevMsg = idx > 0 ? this.messagesMap.get(this.orderedIds[idx - 1]) : null;
    const nextEl = this.createMessageElement(msg, prevMsg?.type === 'system' ? null : prevMsg);
    existingEl.replaceWith(nextEl);
  }

  createDateDivider(ts) {
    const div = document.createElement('div');
    div.className = 'date-divider';
    div.innerHTML = `<span>${escapeHtml(formatDateDivider(ts))}</span>`;
    return div;
  }

  createMessageElement(msg, prevMsg) {
    if (msg.type === 'system') {
      const el = document.createElement('div');
      el.className = 'system-msg';
      el.dataset.msgRow = msg.id;
      el.textContent = msg.text || '';
      return el;
    }

    const { meProfile, allUsers } = this.getContext();
    const isOut = msg.senderId === meProfile.uid;
    const isGroup = this.chatMeta?.type === 'group';
    const sender = allUsers[msg.senderId] || { uid: msg.senderId, username: 'Member' };
    const isGrouped = prevMsg && prevMsg.senderId === msg.senderId && !msg.replyTo;

    const row = document.createElement('div');
    row.className = `msg-row ${isOut ? 'out' : 'in'}${isGrouped ? ' grouped' : ''}`;
    row.dataset.msgRow = msg.id;

    // Sender avatar slot (group incoming messages only)
    const avatarSlot = (!isOut && isGroup)
      ? `<div class="msg-avatar-slot">${isGrouped ? '' : renderAvatarHtml({ name: sender.username, image: sender.profileImage, color: sender.avatarColor, seed: sender.uid, size: 'sm' })}</div>`
      : '';

    const senderLabel = (!isOut && isGroup && !isGrouped)
      ? `<div class="msg-sender-name">${escapeHtml(sender.username)}</div>`
      : '';

    let replyHtml = '';
    if (msg.replyTo && msg.replyTo.id && !msg.deleted) {
      const replySender = msg.replyTo.senderId === meProfile.uid
        ? 'You'
        : (allUsers[msg.replyTo.senderId]?.username || 'Member');
      replyHtml = `
        <div class="msg-reply-quote" data-jump-to="${escapeHtml(msg.replyTo.id)}" role="button" tabindex="0">
          <span class="msg-reply-sender">${escapeHtml(replySender)}</span>
          <span class="msg-reply-text">${escapeHtml(msg.replyTo.text || '')}</span>
        </div>
      `;
    }

    const textHtml = msg.deleted
      ? `<div class="msg-text deleted">${ICON_BAN}<span>This message was deleted</span></div>`
      : `<div class="msg-text">${escapeHtml(msg.text || '')}</div>`;

    const editedHtml = (!msg.deleted && msg.editedAt) ? `<span class="msg-edited">edited</span>` : '';
    const tickHtml = isOut ? this.computeTickHtml(msg) : '';

    // Actions toolbar (Reply on all non-deleted; Edit/Delete on own non-deleted)
    let actionsHtml = '';
    if (!msg.deleted) {
      actionsHtml = `
        <div class="msg-actions" role="toolbar" aria-label="Message actions">
          <button type="button" class="msg-action-btn" data-msg-action="reply" data-msg-id="${escapeHtml(msg.id)}" title="Reply">${ICON_REPLY}</button>
          ${isOut ? `
            <button type="button" class="msg-action-btn" data-msg-action="edit" data-msg-id="${escapeHtml(msg.id)}" title="Edit">${ICON_EDIT}</button>
            <button type="button" class="msg-action-btn danger" data-msg-action="delete" data-msg-id="${escapeHtml(msg.id)}" title="Delete">${ICON_DELETE}</button>
          ` : ''}
        </div>
      `;
    }

    row.innerHTML = `
      ${avatarSlot}
      <div class="msg-bubble-wrap">
        <div class="msg-bubble">
          ${senderLabel}
          ${replyHtml}
          ${textHtml}
          <div class="msg-meta">
            ${editedHtml}
            <span>${escapeHtml(formatTime(msg.timestamp))}</span>
            ${tickHtml}
          </div>
        </div>
        ${actionsHtml}
      </div>
    `;

    return row;
  }

  jumpToMessage(msgId) {
    const target = this.container?.querySelector(`[data-msg-row="${CSS.escape(msgId)}"]`);
    if (!target) {
      showToast('Original message is older — load older messages to view it.', 'info');
      return;
    }
    target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    target.classList.add('highlight');
    setTimeout(() => target.classList.remove('highlight'), 1400);
  }

  // ---- Scroll Helpers ----
  isNearBottom() {
    if (!this.container) return true;
    return (this.container.scrollHeight - this.container.scrollTop - this.container.clientHeight) < 140;
  }

  scrollToBottom(smooth = false) {
    if (!this.container) return;
    requestAnimationFrame(() => {
      this.container.scrollTo({
        top: this.container.scrollHeight,
        behavior: smooth ? 'smooth' : 'auto'
      });
    });
  }

  updateScrollButton() {
    if (!this.scrollBtn) return;
    if (this.isNearBottom() && this.scrolledUpUnread === 0) {
      this.scrollBtn.classList.add('hidden');
    } else {
      this.scrollBtn.classList.remove('hidden');
    }
    if (this.scrollBadge) {
      if (this.scrolledUpUnread > 0) {
        this.scrollBadge.textContent = String(this.scrolledUpUnread);
        this.scrollBadge.classList.remove('hidden');
      } else {
        this.scrollBadge.classList.add('hidden');
      }
    }
  }

  autoResizeInput() {
    if (!this.input) return;
    this.input.style.height = 'auto';
    this.input.style.height = `${Math.min(132, this.input.scrollHeight)}px`;
  }

  // ---- Emoji Picker ----
  toggleEmojiPicker() {
    if (!this.emojiPicker) return;
    const isHidden = this.emojiPicker.classList.contains('hidden');
    if (isHidden) {
      this.renderEmojiPicker();
      this.emojiPicker.classList.remove('hidden');
    } else {
      this.emojiPicker.classList.add('hidden');
    }
  }

  renderEmojiPicker() {
    if (!this.emojiPicker) return;
    const cat = EMOJI_CATEGORIES.find(c => c.id === this.activeEmojiCat) || EMOJI_CATEGORIES[0];
    this.emojiPicker.innerHTML = `
      <div class="emoji-cats">
        ${EMOJI_CATEGORIES.map(c =>
          `<button type="button" class="emoji-cat-btn${c.id === cat.id ? ' active' : ''}" data-emoji-cat="${c.id}" title="${escapeHtml(c.label)}">${c.icon}</button>`
        ).join('')}
      </div>
      <div class="emoji-grid">
        ${cat.emojis.map(em => `<button type="button" class="emoji-btn" data-emoji="${em}">${em}</button>`).join('')}
      </div>
    `;

    this.emojiPicker.querySelectorAll('[data-emoji-cat]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.activeEmojiCat = btn.dataset.emojiCat;
        this.renderEmojiPicker();
      });
    });

    this.emojiPicker.querySelectorAll('[data-emoji]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.insertAtCursor(btn.dataset.emoji);
      });
    });
  }

  insertAtCursor(text) {
    if (!this.input) return;
    const start = this.input.selectionStart ?? this.input.value.length;
    const end = this.input.selectionEnd ?? this.input.value.length;
    this.input.value = this.input.value.slice(0, start) + text + this.input.value.slice(end);
    const nextPos = start + text.length;
    this.input.setSelectionRange(nextPos, nextPos);
    this.input.focus();
    this.autoResizeInput();
    this.handleTypingInput();
  }
}
