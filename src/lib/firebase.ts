import { getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, type Auth } from 'firebase/auth';
import { getFirestore, type Firestore } from 'firebase/firestore';
import type { Analytics } from 'firebase/analytics';

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY?.trim() ?? '',
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN?.trim() ?? '',
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID?.trim() ?? '',
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET?.trim() ?? '',
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID?.trim() ?? '',
  appId: import.meta.env.VITE_FIREBASE_APP_ID?.trim() ?? '',
  measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID?.trim() || undefined,
};

export const isFirebaseConfigured = Boolean(
  firebaseConfig.apiKey &&
    firebaseConfig.authDomain &&
    firebaseConfig.projectId &&
    firebaseConfig.storageBucket &&
    firebaseConfig.messagingSenderId &&
    firebaseConfig.appId
);

export const hasAnalyticsMeasurementId = Boolean(
  isFirebaseConfigured && firebaseConfig.measurementId
);

let app: FirebaseApp | null = null;
let auth: Auth | null = null;
let db: Firestore | null = null;
let googleProvider: GoogleAuthProvider | null = null;
let analyticsInstance: Analytics | null = null;
let analyticsEnabled = false;

if (isFirebaseConfigured) {
  try {
    app = getApps().length > 0 ? getApps()[0]! : initializeApp(firebaseConfig);
    auth = getAuth(app);
    db = getFirestore(app);
    googleProvider = new GoogleAuthProvider();
    googleProvider.setCustomParameters({ prompt: 'select_account' });
  } catch {
    app = null;
    auth = null;
    db = null;
    googleProvider = null;
  }
}

export async function syncFirebaseAnalyticsConsent(granted: boolean): Promise<void> {
  analyticsEnabled = granted;
  if (!app || !firebaseConfig.measurementId || typeof window === 'undefined') {
    return;
  }

  try {
    const analyticsMod = await import('firebase/analytics');
    const supported = await analyticsMod.isSupported();
    if (!supported) return;

    if (!granted) {
      if (analyticsInstance) {
        analyticsMod.setAnalyticsCollectionEnabled(analyticsInstance, false);
      }
      return;
    }

    if (!analyticsInstance) {
      analyticsInstance = analyticsMod.getAnalytics(app);
    }
    analyticsMod.setAnalyticsCollectionEnabled(analyticsInstance, true);
  } catch {
    // Ignore analytics errors if blocked by browser extensions or network
  }
}

export async function logConsentedPageView(pagePath: string, pageTitle: string): Promise<void> {
  if (!analyticsEnabled || !analyticsInstance) return;
  try {
    const { logEvent } = await import('firebase/analytics');
    logEvent(analyticsInstance, 'page_view', {
      page_path: pagePath,
      page_title: pageTitle,
    });
  } catch {
    // Ignore telemetry failures
  }
}

export { app, auth, db, googleProvider };
