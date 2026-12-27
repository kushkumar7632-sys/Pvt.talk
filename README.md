# Pvt.बातें

> **अपनी बातें, अपनों के साथ।**

**Pvt.बातें** is a private, real-time messaging web application built for a close invite-only circle of **up to 5 approved members**. It runs completely on the **Firebase Spark (Free) Plan** using HTML5, CSS3, Vanilla JavaScript, Firebase Authentication, Firebase Realtime Database, and Firebase Hosting.

---

## Features Implemented

- **Brand & Themes:** Obsidian dark + emerald green default theme with optional light theme (saved in `localStorage`), Devanagari Hindi typography (`Noto Sans Devanagari`) for **बातें**, custom dual speech-bubble logo (`assets/logo.svg`, `assets/logo.png`, `assets/favicon.ico`), and fully responsive desktop/tablet/mobile layouts.
- **Restricted Authentication (Max 5 Approved Users):**
  - Email/Password registration gated by a database-enforced **5-slot allowlist** (`/allowedUsers/1` .. `/allowedUsers/5`) plus optional per-slot **invite codes**.
  - Email verification required before accessing chats (`database.rules.json` checks `auth.token.email_verified === true`).
  - Forgot password, persistent login session (`browserLocalPersistence` / `browserSessionPersistence`), logout, and protected routes.
  - Unauthorized sign-ups are immediately blocked by security rules and cleaned up.
- **User Profiles & Safety:**
  - Username, email, short bio (160 chars), avatar gradient color, HTTPS URL, or auto-compressed photo (&lt;33 KB stored directly in RTDB — zero Cloud Storage needed).
  - Member search, view profiles, block/unblock users, and report users (`/reports`).
- **Real-Time One-to-One & Group Chat:**
  - Deterministic 1-to-1 rooms (`uidA__uidB`) to prevent duplicates.
  - Group rooms with **maximum 5 members**, custom name/description/photo, add/remove members, admin promotion/demotion, and safe admin handoff when leaving.
  - Message reply (with jump-to-original highlight), edit own messages, soft-delete own messages, categorized emoji picker, timestamps, date dividers, scroll-to-latest button with unread badge.
  - Sent (`✓`), Delivered (`✓✓`), and Seen (emerald `✓✓`) indicators + live unread counts.
- **Presence & Typing:**
  - Firebase `.info/connected` + `onDisconnect()` online/offline presence and `lastSeen` server timestamps.
  - Debounced typing indicators that auto-clear when idle, sent, blurred, or disconnected.
- **Performance (Spark-Plan Optimized):**
  - Loads only the latest **40 messages** per chat (`limitToLast(40)`) with `"Load older messages"` pagination (`endBefore`).
  - Strict listener detachment when switching conversations or logging out.
  - Single-node DOM patching for message updates/edits/deletes.

---

## Firebase Spark (Free) Plan Compatibility

| Service | Spark Plan Status | Notes |
|---|---|---|
| **Firebase Authentication** (Email/Password) | Free | 50,000 MAUs free; email verification & password reset included |
| **Realtime Database** | Free | 1 GB storage, 10 GB/month download, 100 concurrent connections |
| **Firebase Hosting** | Free | 10 GB storage, 360 MB/day transfer, free SSL |
| **Cloud Storage for Firebase** | Requires Blaze plan | **Intentionally disabled** for chat file/image attachments to guarantee \$0 cost |

Because Cloud Storage requires linking a billing account (Blaze plan), chat media/file attachments are intentionally left disabled in v1. Profile & group avatars optionally use small compressed data URLs (&lt;33 KB) or HTTPS URLs directly in RTDB.

---

## Folder Structure

```text
Pvt.बातें/
├── index.html              # Branded landing & smart redirect
├── login.html              # Login, password reset & verification gate
├── signup.html             # Restricted 5-slot signup
├── chat.html               # Protected 3-column real-time chat workspace
├── css/
│   ├── style.css           # Design tokens, dark/light themes, shared UI
│   ├── auth.css            # Landing & authentication screens
│   ├── chat.css            # Sidebar, messages, composer, emoji picker, info panel
│   └── responsive.css      # Tablet & mobile drawers and touch layout
├── js/
│   ├── firebase-config.js  # Firebase init & Spark constants
│   ├── utils.js            # XSS escaping, avatars, themes, modals, toasts, emojis
│   ├── auth.js             # Auth flows, allowlist check, 5-slot claim, route guard
│   ├── presence.js         # .info/connected + onDisconnect() presence & typing cleanup
│   ├── profile.js          # Profile editor, block, report, settings modal
│   ├── groups.js           # Group create/edit, add/remove members, admin tools
│   ├── messages.js         # Real-time messages, pagination, ticks, typing, emoji
│   └── chat.js             # Main dashboard orchestrator
├── assets/
│   ├── logo.svg            # Vector speech-bubble logo
│   ├── logo.png            # 256×256 PNG logo
│   └── favicon.ico         # 16×16 + 32×32 ICO favicon
├── database.rules.json     # Production Realtime Database Security Rules
├── firebase.json           # Hosting + Database config with security headers
├── .firebaserc.example     # Example Firebase project alias
└── README.md
```

---

## Step-by-Step Firebase Setup

### 1. Create a Free Firebase Project
1. Go to [Firebase Console](https://console.firebase.google.com/) and click **Add project**.
2. Keep the project on the **Spark (Free)** plan (do **not** upgrade to Blaze).
3. Under **Build → Authentication → Sign-in method**, enable **Email/Password**.
4. Under **Build → Realtime Database**, click **Create Database**, choose the nearest region (e.g., `asia-southeast1` for India), and start in **locked mode**.
5. Under **Project Settings → General → Your apps**, register a **Web app (`</>`)** and copy its `firebaseConfig` object.

### 2. Configure `js/firebase-config.js`
Replace the `YOUR_...` placeholders in [`js/firebase-config.js`](js/firebase-config.js) with your real Firebase Web app config:

```js
export const firebaseConfig = {
  apiKey: "AIza...",
  authDomain: "your-project.firebaseapp.com",
  databaseURL: "https://your-project-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "your-project",
  storageBucket: "your-project.appspot.com",
  messagingSenderId: "123456789",
  appId: "1:123456789:web:abcdef"
};
```

> Firebase client config values identify your project and are safe to include in frontend code. **Never** put service-account private keys or Admin SDK credentials in this repository.

### 3. Pre-Approve Up to 5 Users in Realtime Database
In **Firebase Console → Realtime Database → Data**, add the `/allowedUsers` node with slots `1` through `5` (replace with your real emails and optional private invite codes):

```json
{
  "allowedUsers": {
    "1": {
      "email": "admin@example.com",
      "role": "admin",
      "inviteCode": "CHANGE-ME-1"
    },
    "2": {
      "email": "member2@example.com",
      "role": "member",
      "inviteCode": "CHANGE-ME-2"
    },
    "3": {
      "email": "member3@example.com",
      "role": "member",
      "inviteCode": "CHANGE-ME-3"
    },
    "4": {
      "email": "member4@example.com",
      "role": "member",
      "inviteCode": "CHANGE-ME-4"
    },
    "5": {
      "email": "member5@example.com",
      "role": "member",
      "inviteCode": "CHANGE-ME-5"
    }
  }
}
```

- Emails are matched case-insensitively.
- `inviteCode` is optional — if omitted, only the pre-approved email + email verification are required.
- Once all 5 members have registered, for extra defense-in-depth you can also disable public sign-up in **Authentication → Settings → User actions**.

### 4. Publish & Test Security Rules (`database.rules.json`)
Option A — **Firebase Console**:
1. Open **Realtime Database → Rules**.
2. Paste the entire contents of [`database.rules.json`](database.rules.json).
3. Click **Publish**.

Option B — **Firebase CLI**:
```bash
npm install -g firebase-tools
firebase login
cp .firebaserc.example .firebaserc
# Edit .firebaserc with your actual project ID
firebase deploy --only database
```

**Verify Rules in the Rules Playground:**
1. **Unauthenticated read on `/chats`:** Must return **Denied**.
2. **Unauthenticated read on `/allowedUsers`:** Must return **Denied**.
3. **Authenticated user NOT in `/allowedUsers` trying to write `/userSlots/1`:** Must return **Denied**.
4. **Authenticated & verified Member A reading `/chats/<B_and_C_chatId>`:** Must return **Denied**.
5. **Authenticated & verified Member A writing a message with `senderId: B`:** Must return **Denied**.
6. **Authenticated & verified Member A reading `/users`:** Must return **Allowed**.

---

## Running Locally & Deploying

### Local Testing
Serve the folder over HTTP (ES modules require HTTP/HTTPS, not `file://`):
```bash
npx --yes http-server . -p 5500 -c-1
```
Open `http://localhost:5500/index.html`.

### Deploy to Firebase Hosting
```bash
firebase deploy --only hosting,database
```
Your app will be live at `https://<your-project-id>.web.app`.

### Push to GitHub
```bash
git init
git add .
git commit -m "Initial Pvt.बातें private real-time chat app"
git branch -M main
git remote add origin https://github.com/<your-username>/pvt-batein.git
git push -u origin main
```

---

## Multi-Account Testing Checklist

Before inviting your circle, test with **at least 2 separate verified accounts** (e.g., regular browser window + Incognito window):

- [ ] Register Account A (Slot 1) and Account B (Slot 2) with approved emails & invite codes; confirm email verification links work.
- [ ] Attempt registering a 3rd email **not** in `/allowedUsers`; confirm it is denied and cleaned up.
- [ ] Sign in as Account A and Account B; verify both show **Online** in the header and Online Now strip.
- [ ] Start a 1-to-1 chat; send a message from A → confirm instant arrival on B with unread badge and chime.
- [ ] Open the chat on B → confirm ticks turn emerald **Seen (`✓✓`)** on A and unread count resets to `0`.
- [ ] Test **typing indicator**, **reply + jump-to-original**, **edit own message**, **delete own message**, and **emoji picker**.
- [ ] Create a **group chat** with A & B; verify real-time sync, edit group info, admin badges, and member removal/leave.
- [ ] Close Account B's tab → verify Account A sees B flip to **Offline** with a **Last seen** timestamp via `onDisconnect()`.
- [ ] Test **Block** and **Report** actions.
- [ ] Test **Dark/Light theme** toggle and **mobile viewport** (≤767px) slide-in chat view & info drawer.

---

**Pvt.बातें** · अपनी बातें, अपनों के साथ।
