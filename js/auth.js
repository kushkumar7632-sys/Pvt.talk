// ============================================================================
// Pvt.बातें — Authentication, Allowlist & 5-Slot Access Control
// ============================================================================

import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  signOut,
  updateProfile,
  deleteUser,
  setPersistence,
  browserLocalPersistence,
  browserSessionPersistence
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import {
  ref,
  get,
  set,
  update,
  serverTimestamp
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js';

import { auth, db, isFirebaseConfigured, ALLOWED_SLOTS } from './firebase-config.js';
import {
  setAlert,
  showToast,
  setButtonLoading,
  friendlyAuthError,
  evaluatePassword,
  pickGradient
} from './utils.js';

// Find the caller's pre-approved allowlist slot (1..5).
// Security rules allow a signed-in user to read ONLY the slot matching their own email;
// all other slots reject with permission-denied, preventing email enumeration.
export async function findAllowlistSlot(email) {
  const normalized = String(email || '').trim().toLowerCase();
  if (!normalized) return null;

  const checks = ALLOWED_SLOTS.map(async (slot) => {
    try {
      const snap = await get(ref(db, `allowedUsers/${slot}`));
      if (snap.exists()) {
        const val = snap.val();
        if (val && typeof val.email === 'string' && val.email.trim().toLowerCase() === normalized) {
          return { slot, data: val };
        }
      }
      return null;
    } catch (_) {
      return null;
    }
  });

  const results = await Promise.all(checks);
  return results.find(Boolean) || null;
}

// Verify or initialize the user's claimed slot (1..5) and profile record.
async function ensureSlotAndProfile(user, { username = '', inviteCode = '' } = {}) {
  // Check if profile already exists
  const profileRef = ref(db, `users/${user.uid}`);
  const profileSnap = await get(profileRef);
  if (profileSnap.exists()) {
    const existing = profileSnap.val();
    // Ensure their claimed slot maps to them
    const slotKey = String(existing.slot || '');
    if (ALLOWED_SLOTS.includes(slotKey)) {
      return { profile: existing, slot: slotKey };
    }
  }

  // Otherwise look up their pre-approved slot
  const match = await findAllowlistSlot(user.email);
  if (!match) {
    throw Object.assign(
      new Error('This email is not on the Pvt.बातें approved member list (max 5 users). Contact your group admin.'),
      { code: 'pvt/not-allowlisted' }
    );
  }

  const { slot, data: slotMeta } = match;
  const requiredCode = typeof slotMeta.inviteCode === 'string' ? slotMeta.inviteCode.trim() : '';
  if (requiredCode && inviteCode.trim() !== requiredCode) {
    throw Object.assign(
      new Error('Invalid invite code for this approved email address.'),
      { code: 'pvt/invalid-invite' }
    );
  }

  // Claim the slot atomically (rules enforce !data.exists() && newData.val() === auth.uid)
  const slotRef = ref(db, `userSlots/${slot}`);
  try {
    const claimedSnap = await get(slotRef);
    if (!claimedSnap.exists()) {
      await set(slotRef, user.uid);
    } else if (claimedSnap.val() !== user.uid) {
      throw Object.assign(
        new Error(`Slot ${slot} has already been claimed by another account.`),
        { code: 'pvt/slot-taken' }
      );
    }
  } catch (err) {
    if (err.code === 'pvt/slot-taken') throw err;
    // Security rules deny reading another user's claimed slot, so try setting directly only if unclaimed
    await set(slotRef, user.uid);
  }

  const displayName = (username || user.displayName || user.email.split('@')[0] || 'Member').trim().slice(0, 32);
  const profile = {
    uid: user.uid,
    slot: Number(slot),
    role: slotMeta.role === 'admin' ? 'admin' : 'member',
    username: displayName,
    usernameLower: displayName.toLowerCase(),
    email: user.email.toLowerCase(),
    bio: 'Available on Pvt.बातें',
    profileImage: '',
    avatarColor: pickGradient(user.uid),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  };

  if (requiredCode) {
    profile.inviteCode = requiredCode;
  }

  await set(profileRef, profile);

  if (user.displayName !== displayName) {
    try { await updateProfile(user, { displayName }); } catch (_) {}
  }

  return { profile, slot };
}

// ---- Redirect authenticated & verified users away from landing/auth pages ----
export function redirectIfAuthenticated() {
  if (!isFirebaseConfigured) return;
  onAuthStateChanged(auth, async (user) => {
    if (!user) return;
    if (user.emailVerified) {
      window.location.replace('chat.html');
    }
  });
}

// ---- Password visibility helper ----
function wirePasswordToggle(btnId, inputId) {
  const btn = document.getElementById(btnId);
  const input = document.getElementById(inputId);
  if (!btn || !input) return;
  btn.addEventListener('click', () => {
    const isPw = input.type === 'password';
    input.type = isPw ? 'text' : 'password';
    btn.setAttribute('aria-label', isPw ? 'Hide password' : 'Show password');
    btn.innerHTML = isPw
      ? '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/></svg>'
      : '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>';
  });
}

// ---- LOGIN PAGE ----
export function initLoginPage() {
  wirePasswordToggle('toggleLoginPw', 'loginPassword');

  const configWarning = document.getElementById('configWarning');
  const loginView = document.getElementById('loginView');
  const resetView = document.getElementById('resetView');
  const verifyView = document.getElementById('verifyView');
  const loginAlert = document.getElementById('loginAlert');
  const resetAlert = document.getElementById('resetAlert');
  const verifyAlert = document.getElementById('verifyAlert');

  if (!isFirebaseConfigured) {
    configWarning?.classList.remove('hidden');
  }

  const showOnly = (view) => {
    [loginView, resetView, verifyView].forEach(v => v?.classList.add('hidden'));
    view?.classList.remove('hidden');
  };

  document.getElementById('forgotPwBtn')?.addEventListener('click', () => {
    const emailVal = document.getElementById('loginEmail')?.value?.trim() || '';
    const resetEmail = document.getElementById('resetEmail');
    if (resetEmail && emailVal) resetEmail.value = emailVal;
    setAlert(resetAlert, '');
    showOnly(resetView);
  });

  document.getElementById('backToLoginBtn')?.addEventListener('click', () => {
    setAlert(loginAlert, '');
    showOnly(loginView);
  });

  // Auto-redirect if already signed in and verified
  if (isFirebaseConfigured) {
    onAuthStateChanged(auth, async (user) => {
      if (!user) return;
      if (user.emailVerified) {
        try {
          const snap = await get(ref(db, `users/${user.uid}`));
          if (snap.exists()) {
            window.location.replace('chat.html');
            return;
          }
          // Account exists & verified, try to attach allowlist slot
          await ensureSlotAndProfile(user);
          window.location.replace('chat.html');
        } catch (err) {
          setAlert(loginAlert, err.message || friendlyAuthError(err), 'error');
        }
      } else {
        const label = document.getElementById('verifyEmailLabel');
        if (label) label.textContent = user.email || '';
        showOnly(verifyView);
      }
    });
  }

  // Login submit
  document.getElementById('loginForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    setAlert(loginAlert, '');
    if (!isFirebaseConfigured) {
      setAlert(loginAlert, 'Firebase is not configured yet. Update js/firebase-config.js first.', 'warning');
      return;
    }

    const email = document.getElementById('loginEmail').value.trim();
    const password = document.getElementById('loginPassword').value;
    const remember = document.getElementById('rememberMe').checked;
    const btn = document.getElementById('loginSubmitBtn');

    if (!email || !password) {
      setAlert(loginAlert, 'Please enter both your email address and password.', 'error');
      return;
    }

    setButtonLoading(btn, true, 'Signing in...');
    try {
      await setPersistence(auth, remember ? browserLocalPersistence : browserSessionPersistence);
      const cred = await signInWithEmailAndPassword(auth, email, password);
      const user = cred.user;
      await user.reload();

      // Check allowlist / profile
      try {
        await ensureSlotAndProfile(user);
      } catch (accessErr) {
        await signOut(auth);
        setAlert(loginAlert, accessErr.message, 'error');
        return;
      }

      if (!user.emailVerified) {
        const label = document.getElementById('verifyEmailLabel');
        if (label) label.textContent = user.email || '';
        showOnly(verifyView);
        return;
      }

      showToast('Welcome back to Pvt.बातें!', 'success');
      window.location.replace('chat.html');
    } catch (err) {
      setAlert(loginAlert, friendlyAuthError(err), 'error');
    } finally {
      setButtonLoading(btn, false);
    }
  });

  // Password reset submit
  document.getElementById('resetForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    setAlert(resetAlert, '');
    if (!isFirebaseConfigured) {
      setAlert(resetAlert, 'Firebase is not configured yet.', 'warning');
      return;
    }
    const email = document.getElementById('resetEmail').value.trim();
    const btn = document.getElementById('resetSubmitBtn');
    if (!email) {
      setAlert(resetAlert, 'Please enter your email address.', 'error');
      return;
    }
    setButtonLoading(btn, true, 'Sending...');
    try {
      await sendPasswordResetEmail(auth, email);
      setAlert(resetAlert, 'Password reset email sent! Check your inbox and spam folder.', 'success');
    } catch (err) {
      setAlert(resetAlert, friendlyAuthError(err), 'error');
    } finally {
      setButtonLoading(btn, false);
    }
  });

  // Verification actions
  document.getElementById('checkVerifiedBtn')?.addEventListener('click', async () => {
    const btn = document.getElementById('checkVerifiedBtn');
    setAlert(verifyAlert, '');
    if (!auth?.currentUser) return;
    setButtonLoading(btn, true, 'Checking...');
    try {
      await auth.currentUser.reload();
      await auth.currentUser.getIdToken(true);
      if (auth.currentUser.emailVerified) {
        await ensureSlotAndProfile(auth.currentUser);
        window.location.replace('chat.html');
      } else {
        setAlert(verifyAlert, 'Email is not verified yet. Please click the link in your email and try again.', 'warning');
      }
    } catch (err) {
      setAlert(verifyAlert, friendlyAuthError(err), 'error');
    } finally {
      setButtonLoading(btn, false);
    }
  });

  document.getElementById('resendVerifyBtn')?.addEventListener('click', async () => {
    const btn = document.getElementById('resendVerifyBtn');
    setAlert(verifyAlert, '');
    if (!auth?.currentUser) return;
    setButtonLoading(btn, true, 'Sending...');
    try {
      await sendEmailVerification(auth.currentUser);
      setAlert(verifyAlert, 'Verification email resent! Please check your inbox.', 'success');
    } catch (err) {
      setAlert(verifyAlert, friendlyAuthError(err), 'error');
    } finally {
      setButtonLoading(btn, false);
    }
  });

  document.getElementById('verifySignOutBtn')?.addEventListener('click', async () => {
    if (auth) await signOut(auth);
    showOnly(loginView);
  });
}

// ---- SIGNUP PAGE ----
export function initSignupPage() {
  wirePasswordToggle('toggleSignupPw', 'signupPassword');

  const configWarning = document.getElementById('configWarning');
  const signupView = document.getElementById('signupView');
  const successView = document.getElementById('signupSuccessView');
  const signupAlert = document.getElementById('signupAlert');
  const verifyAlert = document.getElementById('signupVerifyAlert');

  if (!isFirebaseConfigured) {
    configWarning?.classList.remove('hidden');
  }

  // Live password strength indicator
  const pwInput = document.getElementById('signupPassword');
  const pwLabel = document.getElementById('pwLabel');
  const bars = document.querySelectorAll('.pw-bar');
  pwInput?.addEventListener('input', () => {
    const { score, label, cls } = evaluatePassword(pwInput.value);
    bars.forEach((bar, i) => {
      bar.className = 'pw-bar';
      if (i < score) bar.classList.add(cls);
    });
    if (pwLabel) pwLabel.textContent = label;
  });

  document.getElementById('signupForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    setAlert(signupAlert, '');
    if (!isFirebaseConfigured) {
      setAlert(signupAlert, 'Firebase is not configured yet. Update js/firebase-config.js first.', 'warning');
      return;
    }

    const username = document.getElementById('signupUsername').value.trim();
    const email = document.getElementById('signupEmail').value.trim().toLowerCase();
    const inviteCode = document.getElementById('signupInviteCode').value.trim();
    const password = document.getElementById('signupPassword').value;
    const confirm = document.getElementById('signupConfirm').value;
    const btn = document.getElementById('signupSubmitBtn');

    if (username.length < 2 || username.length > 32) {
      setAlert(signupAlert, 'Username must be between 2 and 32 characters.', 'error');
      return;
    }
    if (!email || !email.includes('@')) {
      setAlert(signupAlert, 'Please enter a valid approved email address.', 'error');
      return;
    }
    if (password.length < 8) {
      setAlert(signupAlert, 'Please use a password of at least 8 characters.', 'error');
      return;
    }
    if (password !== confirm) {
      setAlert(signupAlert, 'Passwords do not match.', 'error');
      return;
    }

    setButtonLoading(btn, true, 'Verifying slot...');
    let createdUser = null;
    try {
      const cred = await createUserWithEmailAndPassword(auth, email, password);
      createdUser = cred.user;

      // Verify allowlist + optional invite code + claim slot 1..5 + create profile
      const { slot } = await ensureSlotAndProfile(createdUser, { username, inviteCode });

      // Send email verification
      await sendEmailVerification(createdUser);

      document.getElementById('claimedSlotLabel').textContent = `Slot ${slot} of 5`;
      document.getElementById('signupSuccessEmail').textContent = email;
      signupView?.classList.add('hidden');
      successView?.classList.remove('hidden');
      showToast('Account created! Please verify your email.', 'success');
    } catch (err) {
      // If the user is NOT authorized (or invite code wrong / slot full), clean up immediately
      if (createdUser && (err.code?.startsWith('pvt/') || err.code === 'PERMISSION_DENIED' || /permission_denied/i.test(err.message || ''))) {
        try {
          await deleteUser(createdUser);
        } catch (_) {
          try { await signOut(auth); } catch (__) {}
        }
      }
      const msg = err.code?.startsWith('pvt/')
        ? err.message
        : /permission_denied/i.test(err.message || '')
          ? 'Registration denied. This email is not pre-approved or your invite code is invalid.'
          : friendlyAuthError(err);
      setAlert(signupAlert, msg, 'error');
    } finally {
      setButtonLoading(btn, false);
    }
  });

  document.getElementById('signupCheckVerifiedBtn')?.addEventListener('click', async () => {
    const btn = document.getElementById('signupCheckVerifiedBtn');
    setAlert(verifyAlert, '');
    if (!auth?.currentUser) {
      window.location.href = 'login.html';
      return;
    }
    setButtonLoading(btn, true, 'Checking...');
    try {
      await auth.currentUser.reload();
      await auth.currentUser.getIdToken(true);
      if (auth.currentUser.emailVerified) {
        window.location.replace('chat.html');
      } else {
        setAlert(verifyAlert, 'Still waiting for email verification. Click the link in your inbox and retry.', 'warning');
      }
    } catch (err) {
      setAlert(verifyAlert, friendlyAuthError(err), 'error');
    } finally {
      setButtonLoading(btn, false);
    }
  });

  document.getElementById('signupResendBtn')?.addEventListener('click', async () => {
    const btn = document.getElementById('signupResendBtn');
    setAlert(verifyAlert, '');
    if (!auth?.currentUser) return;
    setButtonLoading(btn, true, 'Sending...');
    try {
      await sendEmailVerification(auth.currentUser);
      setAlert(verifyAlert, 'Verification email resent! Please check your inbox.', 'success');
    } catch (err) {
      setAlert(verifyAlert, friendlyAuthError(err), 'error');
    } finally {
      setButtonLoading(btn, false);
    }
  });
}

// ---- PROTECTED ROUTE GUARD (chat.html) ----
export function requireAuthorizedSession(onAuthorized) {
  if (!isFirebaseConfigured) {
    window.location.replace('login.html');
    return () => {};
  }

  let handled = false;
  return onAuthStateChanged(auth, async (user) => {
    if (!user) {
      window.location.replace('login.html');
      return;
    }
    if (handled) return;

    try {
      await user.reload();
      if (!user.emailVerified) {
        window.location.replace('login.html');
        return;
      }
      // Refresh ID token so email_verified claim is current for RTDB rules
      await user.getIdToken(true);

      const { profile } = await ensureSlotAndProfile(user);
      handled = true;
      // Keep profile email synced if needed
      if (profile.email !== user.email.toLowerCase()) {
        try {
          await update(ref(db, `users/${user.uid}`), { email: user.email.toLowerCase() });
        } catch (_) {}
      }
      onAuthorized(user, profile);
    } catch (err) {
      console.error('Authorization check failed:', err);
      await signOut(auth);
      showToast(err.message || 'Access restricted to approved members.', 'error', 5000);
      setTimeout(() => window.location.replace('login.html'), 600);
    }
  });
}

// ---- LOGOUT ----
export async function logoutUser(beforeSignOut) {
  try {
    if (typeof beforeSignOut === 'function') {
      await beforeSignOut();
    }
  } catch (err) {
    console.warn('Cleanup before logout failed:', err);
  }
  if (auth) {
    await signOut(auth);
  }
  window.location.replace('login.html');
}
