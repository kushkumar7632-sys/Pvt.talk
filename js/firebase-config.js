// ============================================================================
// Pvt.बातें — Firebase Configuration & Spark-Plan Constants
// Tagline: अपनी बातें, अपनों के साथ।
//
// SETUP: Replace the placeholder values below with your Firebase Web App config
// from Firebase Console -> Project Settings -> General -> Your apps.
// Note: Firebase client config keys identify your project (they are NOT secret
// admin credentials). Security is enforced by database.rules.json + Firebase Auth.
// ============================================================================

import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import { getAuth } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import { getDatabase } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js';

export const firebaseConfig = {
  apiKey: 'YOUR_FIREBASE_API_KEY',
  authDomain: 'YOUR_PROJECT_ID.firebaseapp.com',
  databaseURL: 'https://YOUR_PROJECT_ID-default-rtdb.firebaseio.com',
  projectId: 'YOUR_PROJECT_ID',
  storageBucket: 'YOUR_PROJECT_ID.appspot.com',
  messagingSenderId: 'YOUR_MESSAGING_SENDER_ID',
  appId: 'YOUR_APP_ID'
};

export const APP_NAME = 'Pvt.बातें';
export const APP_TAGLINE = 'अपनी बातें, अपनों के साथ।';
export const MAX_USERS = 5;
export const MAX_GROUP_MEMBERS = 5;
export const ALLOWED_SLOTS = ['1', '2', '3', '4', '5'];
export const MESSAGE_PAGE_SIZE = 40;
export const MAX_MESSAGE_LENGTH = 2000;
export const MAX_BIO_LENGTH = 160;
export const MAX_AVATAR_DATA_URL_LENGTH = 45000; // ~33 KB binary max, safe for RTDB Spark plan

// Firebase Spark (Free) Plan note:
// Cloud Storage requires a Blaze (billing) account, so media/file sharing in chats
// is intentionally disabled to guarantee zero unexpected charges.
export const MEDIA_SHARING_ENABLED = false;

export const isFirebaseConfigured = Boolean(
  firebaseConfig.apiKey &&
  firebaseConfig.databaseURL &&
  firebaseConfig.projectId &&
  !firebaseConfig.apiKey.startsWith('YOUR_') &&
  !firebaseConfig.projectId.startsWith('YOUR_') &&
  !firebaseConfig.databaseURL.includes('YOUR_PROJECT_ID')
);

let app = null;
let auth = null;
let db = null;

if (isFirebaseConfigured) {
  app = initializeApp(firebaseConfig);
  auth = getAuth(app);
  db = getDatabase(app);
}

export { app, auth, db };
