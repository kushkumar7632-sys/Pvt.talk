// ============================================================================
// Pvt.बातें — Group Chat Creation, Membership & Admin Management (Max 5)
// ============================================================================

import {
  ref,
  push,
  set,
  update,
  remove,
  serverTimestamp
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js';

import { db, MAX_GROUP_MEMBERS } from './firebase-config.js';
import {
  AVATAR_GRADIENTS,
  escapeHtml,
  safeAvatarUrl,
  renderAvatarHtml,
  openModal,
  confirmDialog,
  showToast,
  setAlert,
  setButtonLoading,
  compressAvatarFile,
  pickGradient
} from './utils.js';

// Helper to append a lightweight system notification message inside a group
export async function pushGroupSystemMessage(chatId, senderId, text, memberIds = []) {
  const msgRef = push(ref(db, `chats/${chatId}/messages`));
  const msgData = {
    senderId,
    text,
    type: 'system',
    timestamp: serverTimestamp()
  };
  await set(msgRef, msgData);

  const updates = {};
  memberIds.forEach((uid) => {
    updates[`userChats/${uid}/${chatId}/lastMessage`] = text;
    updates[`userChats/${uid}/${chatId}/lastMessageTime`] = serverTimestamp();
    updates[`userChats/${uid}/${chatId}/lastSenderId`] = senderId;
    updates[`userChats/${uid}/${chatId}/type`] = 'group';
  });
  if (Object.keys(updates).length) {
    await update(ref(db), updates);
  }
}

// ---- Create New Group Modal ----
export function openCreateGroupModal(meProfile, allUsers, onCreated) {
  const candidates = Object.values(allUsers || {}).filter(u => u && u.uid && u.uid !== meProfile.uid);
  let pendingImage = '';
  let pendingColor = AVATAR_GRADIENTS[0];

  const candidateHtml = candidates.length
    ? candidates.map(u => `
        <label class="member-checkbox-row">
          <input type="checkbox" value="${escapeHtml(u.uid)}" name="groupMember">
          ${renderAvatarHtml({ name: u.username, image: u.profileImage, color: u.avatarColor, seed: u.uid, size: 'sm' })}
          <div style="flex:1;min-width:0;">
            <div style="font-size:0.88rem;font-weight:600;" class="truncate">${escapeHtml(u.username)}</div>
            <div style="font-size:0.74rem;color:var(--text-muted);" class="truncate">${escapeHtml(u.email || '')}</div>
          </div>
        </label>
      `).join('')
    : '<p class="text-muted" style="font-size:0.85rem;">No other verified members have joined yet. You can still create a group and add members later.</p>';

  const paletteHtml = AVATAR_GRADIENTS.map(g =>
    `<button type="button" class="color-swatch${pendingColor === g ? ' selected' : ''}" data-color="${escapeHtml(g)}" style="background:${escapeHtml(g)}" aria-label="Select group color"></button>`
  ).join('');

  openModal({
    title: 'Create Group Chat',
    bodyHtml: `
      <div id="createGroupAlert" class="alert hidden" role="alert"></div>

      <div class="avatar-preview-row">
        <div id="groupAvatarPreview">${renderAvatarHtml({ name: 'Group', color: pendingColor, size: 'lg' })}</div>
        <div style="display:flex;flex-direction:column;gap:6px;flex:1;">
          <label class="btn btn-secondary btn-sm" style="cursor:pointer;width:fit-content;">
            <span>Group Photo</span>
            <input type="file" id="groupImageFile" accept="image/png,image/jpeg,image/webp" class="hidden">
          </label>
          <span class="field-hint">Optional compressed photo (&lt;33 KB).</span>
        </div>
      </div>

      <div class="avatar-palette" id="groupColorPalette">${paletteHtml}</div>

      <div class="field">
        <label class="field-label" for="newGroupName">Group name</label>
        <input type="text" id="newGroupName" class="input" placeholder="e.g. Family Adda" minlength="2" maxlength="40" required>
      </div>

      <div class="field">
        <label class="field-label" for="newGroupDesc">Description (optional)</label>
        <input type="text" id="newGroupDesc" class="input" placeholder="What is this group about?" maxlength="120">
      </div>

      <div class="field">
        <label class="field-label">
          <span>Add members</span>
          <span class="text-muted" id="selectedMembersCount" style="font-size:0.74rem;">1 / ${MAX_GROUP_MEMBERS} (including you)</span>
        </label>
        <div class="member-checkbox-list">${candidateHtml}</div>
      </div>
    `,
    footerHtml: `
      <button type="button" class="btn btn-secondary btn-sm" data-modal-close>Cancel</button>
      <button type="button" class="btn btn-primary btn-sm" id="createGroupSubmitBtn">Create Group</button>
    `,
    onMount: (el, close) => {
      const alertEl = el.querySelector('#createGroupAlert');
      const nameInput = el.querySelector('#newGroupName');
      const descInput = el.querySelector('#newGroupDesc');
      const preview = el.querySelector('#groupAvatarPreview');
      const countLabel = el.querySelector('#selectedMembersCount');
      const submitBtn = el.querySelector('#createGroupSubmitBtn');

      const refreshPreview = () => {
        preview.innerHTML = renderAvatarHtml({
          name: nameInput.value.trim() || 'Group',
          image: pendingImage,
          color: pendingColor,
          size: 'lg'
        });
      };

      nameInput.addEventListener('input', refreshPreview);
      el.querySelectorAll('.color-swatch').forEach(sw => {
        sw.addEventListener('click', () => {
          pendingColor = sw.dataset.color;
          el.querySelectorAll('.color-swatch').forEach(s => s.classList.remove('selected'));
          sw.classList.add('selected');
          refreshPreview();
        });
      });

      el.querySelector('#groupImageFile').addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        try {
          pendingImage = await compressAvatarFile(file, 128);
          refreshPreview();
        } catch (err) {
          setAlert(alertEl, err.message, 'error');
        }
        e.target.value = '';
      });

      el.querySelectorAll('input[name="groupMember"]').forEach(cb => {
        cb.addEventListener('change', () => {
          const checked = el.querySelectorAll('input[name="groupMember"]:checked');
          if (checked.length > MAX_GROUP_MEMBERS - 1) {
            cb.checked = false;
            showToast(`Groups support a maximum of ${MAX_GROUP_MEMBERS} members.`, 'warning');
          }
          const total = el.querySelectorAll('input[name="groupMember"]:checked').length + 1;
          countLabel.textContent = `${total} / ${MAX_GROUP_MEMBERS} (including you)`;
        });
      });

      submitBtn.addEventListener('click', async () => {
        setAlert(alertEl, '');
        const name = nameInput.value.trim();
        const description = descInput.value.trim().slice(0, 120);
        if (name.length < 2 || name.length > 40) {
          setAlert(alertEl, 'Group name must be between 2 and 40 characters.', 'error');
          return;
        }
        const selectedIds = Array.from(el.querySelectorAll('input[name="groupMember"]:checked')).map(i => i.value);
        const memberIds = Array.from(new Set([meProfile.uid, ...selectedIds])).slice(0, MAX_GROUP_MEMBERS);

        const membersMap = {};
        memberIds.forEach(id => { membersMap[id] = true; });

        setButtonLoading(submitBtn, true, 'Creating...');
        try {
          const newChatRef = push(ref(db, 'chats'));
          const chatId = newChatRef.key;
          const welcomeText = `${meProfile.username} created "${name}"`;

          // Write chat metadata first so security rules verify admin/member before system message
          await set(newChatRef, {
            type: 'group',
            name,
            description,
            groupImage: pendingImage || '',
            avatarColor: pendingColor || pickGradient(chatId),
            createdBy: meProfile.uid,
            createdAt: serverTimestamp(),
            members: membersMap,
            admins: { [meProfile.uid]: true }
          });

          await pushGroupSystemMessage(chatId, meProfile.uid, welcomeText, memberIds);

          showToast(`Group "${name}" created!`, 'success');
          close();
          if (typeof onCreated === 'function') onCreated(chatId);
        } catch (err) {
          setAlert(alertEl, err.message || 'Could not create group.', 'error');
        } finally {
          setButtonLoading(submitBtn, false);
        }
      });
    }
  });
}

// ---- Edit Group Details Modal (Admin only) ----
export function openEditGroupModal(chatId, chatMeta, myProfile) {
  let pendingImage = safeAvatarUrl(chatMeta.groupImage);
  let pendingColor = chatMeta.avatarColor || AVATAR_GRADIENTS[0];

  const paletteHtml = AVATAR_GRADIENTS.map(g =>
    `<button type="button" class="color-swatch${pendingColor === g ? ' selected' : ''}" data-color="${escapeHtml(g)}" style="background:${escapeHtml(g)}" aria-label="Select group color"></button>`
  ).join('');

  openModal({
    title: 'Edit Group',
    bodyHtml: `
      <div id="editGroupAlert" class="alert hidden" role="alert"></div>
      <div class="avatar-preview-row">
        <div id="editGroupPreview">${renderAvatarHtml({ name: chatMeta.name, image: pendingImage, color: pendingColor, size: 'lg' })}</div>
        <div style="display:flex;flex-direction:column;gap:6px;">
          <label class="btn btn-secondary btn-sm" style="cursor:pointer;width:fit-content;">
            <span>Change Photo</span>
            <input type="file" id="editGroupImageFile" accept="image/png,image/jpeg,image/webp" class="hidden">
          </label>
          <button type="button" id="removeGroupPhotoBtn" class="btn btn-ghost btn-sm" style="height:28px;padding:0 6px;width:fit-content;">Remove Photo</button>
        </div>
      </div>
      <div class="avatar-palette">${paletteHtml}</div>
      <div class="field">
        <label class="field-label" for="editGroupName">Group name</label>
        <input type="text" id="editGroupName" class="input" maxlength="40" value="${escapeHtml(chatMeta.name || '')}">
      </div>
      <div class="field">
        <label class="field-label" for="editGroupDesc">Description</label>
        <input type="text" id="editGroupDesc" class="input" maxlength="120" value="${escapeHtml(chatMeta.description || '')}">
      </div>
    `,
    footerHtml: `
      <button type="button" class="btn btn-secondary btn-sm" data-modal-close>Cancel</button>
      <button type="button" class="btn btn-primary btn-sm" id="saveGroupBtn">Save Group</button>
    `,
    onMount: (el, close) => {
      const alertEl = el.querySelector('#editGroupAlert');
      const nameInput = el.querySelector('#editGroupName');
      const descInput = el.querySelector('#editGroupDesc');
      const preview = el.querySelector('#editGroupPreview');
      const saveBtn = el.querySelector('#saveGroupBtn');

      const refresh = () => {
        preview.innerHTML = renderAvatarHtml({ name: nameInput.value.trim() || 'G', image: pendingImage, color: pendingColor, size: 'lg' });
      };
      nameInput.addEventListener('input', refresh);
      el.querySelectorAll('.color-swatch').forEach(sw => {
        sw.addEventListener('click', () => {
          pendingColor = sw.dataset.color;
          el.querySelectorAll('.color-swatch').forEach(s => s.classList.remove('selected'));
          sw.classList.add('selected');
          refresh();
        });
      });
      el.querySelector('#editGroupImageFile').addEventListener('change', async (e) => {
        const f = e.target.files?.[0];
        if (!f) return;
        try {
          pendingImage = await compressAvatarFile(f, 128);
          refresh();
        } catch (err) {
          setAlert(alertEl, err.message, 'error');
        }
        e.target.value = '';
      });
      el.querySelector('#removeGroupPhotoBtn').addEventListener('click', () => {
        pendingImage = '';
        refresh();
      });

      saveBtn.addEventListener('click', async () => {
        const name = nameInput.value.trim();
        const description = descInput.value.trim().slice(0, 120);
        if (name.length < 2 || name.length > 40) {
          setAlert(alertEl, 'Group name must be 2–40 characters.', 'error');
          return;
        }
        setButtonLoading(saveBtn, true, 'Saving...');
        try {
          await update(ref(db, `chats/${chatId}`), { name, description, groupImage: pendingImage, avatarColor: pendingColor });
          const memberIds = Object.keys(chatMeta.members || {});
          await pushGroupSystemMessage(chatId, myProfile.uid, `${myProfile.username} updated group info`, memberIds);
          showToast('Group updated!', 'success');
          close();
        } catch (err) {
          setAlert(alertEl, err.message || 'Could not update group.', 'error');
        } finally {
          setButtonLoading(saveBtn, false);
        }
      });
    }
  });
}

// ---- Add Member Modal (Admin only) ----
export function openAddMemberModal(chatId, chatMeta, allUsers, myProfile) {
  const currentMembers = Object.keys(chatMeta.members || {});
  if (currentMembers.length >= MAX_GROUP_MEMBERS) {
    showToast(`This group already has the maximum of ${MAX_GROUP_MEMBERS} members.`, 'warning');
    return;
  }
  const available = Object.values(allUsers || {}).filter(u => u && u.uid && !chatMeta.members?.[u.uid]);
  if (!available.length) {
    showToast('All registered members are already in this group.', 'info');
    return;
  }

  openModal({
    title: 'Add Member',
    bodyHtml: `
      <div class="member-checkbox-list">
        ${available.map(u => `
          <div class="member-item" style="justify-content:space-between;">
            <div style="display:flex;align-items:center;gap:10px;min-width:0;">
              ${renderAvatarHtml({ name: u.username, image: u.profileImage, color: u.avatarColor, seed: u.uid, size: 'sm' })}
              <div style="min-width:0;">
                <div class="member-item-name truncate">${escapeHtml(u.username)}</div>
                <div class="member-item-sub truncate">${escapeHtml(u.email || '')}</div>
              </div>
            </div>
            <button type="button" class="btn btn-primary btn-sm" data-add-uid="${escapeHtml(u.uid)}" style="height:30px;">Add</button>
          </div>
        `).join('')}
      </div>
    `,
    onMount: (el, close) => {
      el.querySelectorAll('[data-add-uid]').forEach(btn => {
        btn.addEventListener('click', async () => {
          const targetUid = btn.dataset.addUid;
          const targetUser = allUsers[targetUid];
          setButtonLoading(btn, true, '...');
          try {
            const updates = {};
            updates[`chats/${chatId}/members/${targetUid}`] = true;
            updates[`userChats/${targetUid}/${chatId}`] = {
              type: 'group',
              lastMessage: `${myProfile.username} added ${targetUser?.username || 'a member'}`,
              lastMessageTime: serverTimestamp(),
              lastSenderId: myProfile.uid,
              unreadCount: 1
            };
            await update(ref(db), updates);
            await pushGroupSystemMessage(
              chatId,
              myProfile.uid,
              `${myProfile.username} added ${targetUser?.username || 'a member'}`,
              [...currentMembers, targetUid]
            );
            showToast(`${targetUser?.username || 'Member'} added to group!`, 'success');
            close();
          } catch (err) {
            showToast(err.message || 'Could not add member.', 'error');
            setButtonLoading(btn, false);
          }
        });
      });
    }
  });
}

// ---- Render Right Sidebar for Group Info ----
export function renderGroupInfoPanel(container, {
  chatId,
  chatMeta,
  allUsers,
  presenceMap,
  meProfile,
  onStartPrivateChat,
  onLeftGroup
}) {
  if (!chatMeta) return;
  const memberIds = Object.keys(chatMeta.members || {});
  const admins = chatMeta.admins || {};
  const isAdmin = Boolean(admins[meProfile.uid]);

  const membersHtml = memberIds.map(uid => {
    const u = allUsers[uid] || { uid, username: 'Member' };
    const isOnline = Boolean(presenceMap[uid]?.online);
    const isMemberAdmin = Boolean(admins[uid]);
    const isMe = uid === meProfile.uid;

    const adminControls = (isAdmin && !isMe)
      ? `<div style="display:flex;gap:2px;flex-shrink:0;">
          <button type="button" class="icon-btn" style="width:28px;height:28px;" data-toggle-admin="${escapeHtml(uid)}" data-is-admin="${isMemberAdmin}" title="${isMemberAdmin ? 'Remove admin' : 'Make admin'}">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="${isMemberAdmin ? 'var(--emerald-400)' : 'none'}" stroke="currentColor" stroke-width="2"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
          </button>
          <button type="button" class="icon-btn" style="width:28px;height:28px;color:var(--danger);" data-remove-uid="${escapeHtml(uid)}" title="Remove from group">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
          </button>
        </div>`
      : '';

    return `
      <div class="member-item">
        ${renderAvatarHtml({
          name: u.username,
          image: u.profileImage,
          color: u.avatarColor,
          seed: uid,
          size: 'sm',
          showStatus: true,
          online: isOnline
        })}
        <div class="member-item-info" ${!isMe ? `data-dm-uid="${escapeHtml(uid)}" style="cursor:pointer;" title="Message privately"` : ''}>
          <div class="member-item-name">
            <span class="truncate">${escapeHtml(u.username)}${isMe ? ' (You)' : ''}</span>
            ${isMemberAdmin ? '<span class="badge badge-emerald" style="padding:1px 6px;font-size:0.65rem;">Admin</span>' : ''}
          </div>
          <div class="member-item-sub">${isOnline ? 'Online' : 'Offline'}</div>
        </div>
        ${adminControls}
      </div>
    `;
  }).join('');

  container.innerHTML = `
    <div class="info-hero">
      ${renderAvatarHtml({
        name: chatMeta.name || 'Group',
        image: chatMeta.groupImage,
        color: chatMeta.avatarColor,
        seed: chatId,
        size: 'xl'
      })}
      <div class="info-name">${escapeHtml(chatMeta.name || 'Group Chat')}</div>
      <div class="info-sub">${memberIds.length} / ${MAX_GROUP_MEMBERS} members</div>
      ${isAdmin ? `<button type="button" id="infoEditGroupBtn" class="btn btn-secondary btn-sm" style="margin-top:6px;">Edit Group Info</button>` : ''}
    </div>

    ${chatMeta.description ? `
      <div class="info-section">
        <div class="info-kv">
          <span class="info-kv-label">Description</span>
          <span class="info-bio">${escapeHtml(chatMeta.description)}</span>
        </div>
      </div>
    ` : ''}

    <div class="info-section">
      <div class="section-micro-label">
        <span>Members (${memberIds.length}/${MAX_GROUP_MEMBERS})</span>
        ${(isAdmin && memberIds.length < MAX_GROUP_MEMBERS)
          ? `<button type="button" id="infoAddMemberBtn" style="color:var(--text-accent);font-size:0.72rem;font-weight:700;text-transform:none;">+ Add</button>`
          : ''}
      </div>
      <div class="member-list">${membersHtml}</div>
    </div>

    <div class="info-section">
      <button type="button" id="infoLeaveGroupBtn" class="btn btn-danger btn-sm btn-full">Leave Group</button>
    </div>
  `;

  container.querySelector('#infoEditGroupBtn')?.addEventListener('click', () => openEditGroupModal(chatId, chatMeta, meProfile));
  container.querySelector('#infoAddMemberBtn')?.addEventListener('click', () => openAddMemberModal(chatId, chatMeta, allUsers, meProfile));

  container.querySelectorAll('[data-dm-uid]').forEach(el => {
    el.addEventListener('click', () => onStartPrivateChat(el.dataset.dmUid));
  });

  container.querySelectorAll('[data-toggle-admin]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const uid = btn.dataset.toggleAdmin;
      const makeAdmin = btn.dataset.isAdmin !== 'true';
      try {
        await set(ref(db, `chats/${chatId}/admins/${uid}`), makeAdmin ? true : null);
        showToast(makeAdmin ? 'Promoted to group admin.' : 'Admin role removed.', 'success');
      } catch (err) {
        showToast(err.message || 'Could not update admin role.', 'error');
      }
    });
  });

  container.querySelectorAll('[data-remove-uid]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const uid = btn.dataset.removeUid;
      const targetName = allUsers[uid]?.username || 'this member';
      const ok = await confirmDialog({
        title: 'Remove member',
        message: `Remove ${targetName} from "${chatMeta.name}"?`,
        confirmLabel: 'Remove',
        danger: true
      });
      if (!ok) return;
      try {
        await pushGroupSystemMessage(
          chatId,
          meProfile.uid,
          `${myName(meProfile)} removed ${targetName}`,
          memberIds.filter(id => id !== uid)
        );
        const updates = {};
        updates[`chats/${chatId}/members/${uid}`] = null;
        updates[`chats/${chatId}/admins/${uid}`] = null;
        updates[`userChats/${uid}/${chatId}`] = null;
        await update(ref(db), updates);
        showToast(`${targetName} removed.`, 'info');
      } catch (err) {
        showToast(err.message || 'Could not remove member.', 'error');
      }
    });
  });

  container.querySelector('#infoLeaveGroupBtn')?.addEventListener('click', async () => {
    const ok = await confirmDialog({
      title: 'Leave group',
      message: `Are you sure you want to leave "${chatMeta.name}"?`,
      confirmLabel: 'Leave Group',
      danger: true
    });
    if (!ok) return;
    try {
      const remaining = memberIds.filter(id => id !== meProfile.uid);
      const otherAdmins = Object.keys(admins).filter(id => id !== meProfile.uid && remaining.includes(id));

      // Transfer admin before leaving if caller is the only admin
      if (isAdmin && otherAdmins.length === 0 && remaining.length > 0) {
        await set(ref(db, `chats/${chatId}/admins/${remaining[0]}`), true);
      }
      if (remaining.length > 0) {
        await pushGroupSystemMessage(chatId, meProfile.uid, `${meProfile.username} left the group`, remaining);
      }
      const updates = {};
      updates[`chats/${chatId}/members/${meProfile.uid}`] = null;
      updates[`chats/${chatId}/admins/${meProfile.uid}`] = null;
      updates[`userChats/${meProfile.uid}/${chatId}`] = null;
      await update(ref(db), updates);
      await remove(ref(db, `typing/${chatId}/${meProfile.uid}`));

      showToast(`You left "${chatMeta.name}".`, 'info');
      if (typeof onLeftGroup === 'function') onLeftGroup();
    } catch (err) {
      showToast(err.message || 'Could not leave group.', 'error');
    }
  });
}

function myName(p) {
  return p?.username || 'Admin';
}
