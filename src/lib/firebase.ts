// Firebase is optional and loaded lazily: nothing from the Firebase SDK is
// bundled into the main chunk, and none of it runs unless the web config is
// set (VITE_FIREBASE_* in .env.local / hosting env).

const env = import.meta.env as Record<string, string | undefined>;

export const firebaseConfig = {
  apiKey: env.VITE_FIREBASE_API_KEY || "",
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN || "",
  projectId: env.VITE_FIREBASE_PROJECT_ID || "",
  appId: env.VITE_FIREBASE_APP_ID || "",
  messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID || undefined,
  storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET || undefined,
};

export const firebaseEnabled = !!(firebaseConfig.apiKey && firebaseConfig.projectId && firebaseConfig.appId);

/** The social module (auth, friends, parties, sync). Only call when enabled. */
export function loadSocial() {
  return import("./social");
}
