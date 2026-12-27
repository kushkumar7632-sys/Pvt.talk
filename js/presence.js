// ============================================================================
// Pvt.बातें — Real-Time Online/Offline Presence & Disconnect Manager
// Uses Firebase `.info/connected` + `onDisconnect()` for reliable tracking.
// ============================================================================

import {
  ref,
  set,
  onValue,
  onDisconnect,
  serverTimestamp,
  remove
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js';

import { db } from './firebase-config.js';

let connectedUnsub = null;
let presenceMapUnsub = null;
let activeUid = null;
let activeTypingDisconnectRef = null;
let currentOnline = false;

export function startPresence(uid, { onConnectionChange, onPresenceMap } = {}) {
  stopPresence();
  if (!db || !uid) return;
  activeUid = uid;

  const userPresenceRef = ref(db, `presence/${uid}`);
  const connectedRef = ref(db, '.info/connected');

  connectedUnsub = onValue(connectedRef, async (snap) => {
    const isConnected = snap.val() === true;
    currentOnline = isConnected;
    if (typeof onConnectionChange === 'function') {
      onConnectionChange(isConnected);
    }

    if (!isConnected) return;

    try {
      // Ensure Firebase automatically marks user offline on tab close / drop
      await onDisconnect(userPresenceRef).set({
        online: false,
        lastSeen: serverTimestamp()
      });

      await set(userPresenceRef, {
        online: true,
        lastSeen: serverTimestamp()
      });
    } catch (err) {
      console.warn('Presence update warning:', err);
    }
  });

  // Subscribe to all community members' presence (max 5 users — ultra lightweight!)
  if (typeof onPresenceMap === 'function') {
    const allPresenceRef = ref(db, 'presence');
    presenceMapUnsub = onValue(
      allPresenceRef,
      (snap) => {
        onPresenceMap(snap.exists() ? snap.val() : {});
      },
      (err) => {
        console.warn('Presence listener error:', err);
      }
    );
  }
}

export async function registerTypingDisconnect(chatId, uid) {
  await clearTypingDisconnect();
  if (!db || !chatId || !uid) return;
  const typingRef = ref(db, `typing/${chatId}/${uid}`);
  activeTypingDisconnectRef = typingRef;
  try {
    await onDisconnect(typingRef).remove();
  } catch (_) {}
}

export async function clearTypingDisconnect() {
  if (!activeTypingDisconnectRef) return;
  const oldRef = activeTypingDisconnectRef;
  activeTypingDisconnectRef = null;
  try {
    await onDisconnect(oldRef).cancel();
  } catch (_) {}
  try {
    await remove(oldRef);
  } catch (_) {}
}

export async function setOfflineNow() {
  if (!db || !activeUid) return;
  try {
    await clearTypingDisconnect();
    await set(ref(db, `presence/${activeUid}`), {
      online: false,
      lastSeen: serverTimestamp()
    });
  } catch (err) {
    console.warn('Could not mark offline cleanly:', err);
  }
}

export function stopPresence() {
  if (typeof connectedUnsub === 'function') {
    connectedUnsub();
    connectedUnsub = null;
  }
  if (typeof presenceMapUnsub === 'function') {
    presenceMapUnsub();
    presenceMapUnsub = null;
  }
  activeUid = null;
  currentOnline = false;
}

export function isCurrentlyConnected() {
  return currentOnline;
}
