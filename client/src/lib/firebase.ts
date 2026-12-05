import { initializeApp } from "firebase/app";
import { 
  initializeAuth,
  indexedDBLocalPersistence,
  browserLocalPersistence,
  browserSessionPersistence,
  signInWithRedirect, 
  signInWithPopup, 
  GoogleAuthProvider, 
  onAuthStateChanged, 
  signOut,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  updateProfile,
  type Auth,
  type User,
} from "firebase/auth";
import { popupRedirectResolver, warmSignInHelper, ensureSignInHelper, signInHelperReady } from "./signInHelper";

// Detect if running in native Capacitor app (Android/iOS)
function isNativeApp(): boolean {
  const w = window as any;
  if (w.Capacitor) {
    try {
      if (typeof w.Capacitor.getPlatform === 'function') {
        const platform = w.Capacitor.getPlatform();
        return platform === 'android' || platform === 'ios';
      }
      if (typeof w.Capacitor.isNativePlatform === 'function') {
        return !!w.Capacitor.isNativePlatform();
      }
    } catch {}
  }
  return false;
}

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: `${import.meta.env.VITE_FIREBASE_PROJECT_ID}.firebaseapp.com`,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: `${import.meta.env.VITE_FIREBASE_PROJECT_ID}.appspot.com`,
  messagingSenderId: "123456789", // This is optional but some configs need it
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

// Initialize Firebase with error handling
const app = initializeApp(firebaseConfig);
// Same persistence and popup/redirect support as getAuth(), except that auth start-up no longer
// waits for Google's optional sign-in helper script (see ./signInHelper).
const auth: Auth = initializeAuth(app, {
  persistence: [indexedDBLocalPersistence, browserLocalPersistence, browserSessionPersistence],
  popupRedirectResolver,
});
warmSignInHelper(auth, isNativeApp());

try {
  console.log('Firebase initialized successfully');
} catch (error) {
  console.error('Firebase initialization error:', error);
  throw error;
}

export { auth };

const provider = new GoogleAuthProvider();

export const signInWithGoogle = async () => {
  try {
    console.log('Starting Google sign-in...');
    
    // Use native authentication on Capacitor (Android/iOS)
    if (isNativeApp()) {
      console.log('Using native Capacitor Social Login...');
      const { signInWithGoogleUnified } = await import('@/auth/googleSignIn');
      const result = await signInWithGoogleUnified();
      if (result.user) {
        console.log('User signed in via native:', result.user.displayName);
      }
      return;
    }
    
    // Use web-based authentication for browsers
    try {
      if (!signInHelperReady()) await ensureSignInHelper('Google');
      const result = await signInWithPopup(auth, provider);
      if (result.user) {
        console.log('User signed in via popup:', result.user.displayName);
      }
    } catch (popupError: any) {
      // If popup fails (blocked, closed, etc.), use redirect
      if (popupError.code === 'auth/popup-blocked' || 
          popupError.code === 'auth/popup-closed-by-user' ||
          popupError.code === 'auth/cancelled-popup-request') {
        console.log('Popup blocked or closed, using redirect method...');
        await signInWithRedirect(auth, provider);
        return; // Redirect will handle the rest
      }
      throw popupError;
    }
  } catch (error: any) {
    console.error('Google sign-in error details:', {
      code: error.code,
      message: error.message,
      stack: error.stack
    });
    
    if (error.code === 'auth/unauthorized-domain') {
      console.error('Domain not authorized in Firebase. Add this domain to Firebase Console > Authentication > Settings > Authorized domains');
    }
    
    throw error;
  }
};

export const signOutUser = () => {
  return signOut(auth);
};

// Email/Password Authentication Functions
export const signUpWithEmail = async (email: string, password: string, displayName: string) => {
  try {
    const result = await createUserWithEmailAndPassword(auth, email, password);
    
    // Update the user's display name
    if (result.user) {
      await updateProfile(result.user, { displayName });
    }
    
    return result;
  } catch (error: any) {
    console.error('Email sign-up error:', error);
    throw error;
  }
};

export const signInWithEmail = async (email: string, password: string) => {
  try {
    const result = await signInWithEmailAndPassword(auth, email, password);
    
    return result;
  } catch (error: any) {
    console.error('Email sign-in error:', error);
    throw error;
  }
};

export const resetPassword = async (email: string) => {
  try {
    const response = await fetch('/api/auth/forgot-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error: any = new Error(data.message || 'Password reset failed. Please try again.');
      if (data.code) error.code = data.code;
      throw error;
    }
    return { success: true };
  } catch (error: any) {
    console.error('Password reset error:', error);
    throw error;
  }
};

export { onAuthStateChanged };