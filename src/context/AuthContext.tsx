import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import {
  deleteUser,
  getRedirectResult,
  onAuthStateChanged,
  reauthenticateWithPopup,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User,
} from 'firebase/auth';
import { auth, googleProvider, isFirebaseConfigured } from '../lib/firebase';
import { deleteCloudProfile } from '../services/userSync';

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  deletingAccount: boolean;
  isConfigured: boolean;
  authNotice: string | null;
  clearAuthNotice: () => void;
  signInWithGoogle: () => Promise<void>;
  signOutUser: () => Promise<void>;
  deleteAccountAndCloudData: () => Promise<{ ok: boolean; message: string }>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState<boolean>(Boolean(auth));
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!auth) {
      setLoading(false);
      return;
    }

    getRedirectResult(auth).catch((err) => {
      if (err instanceof Error) {
        setAuthNotice(err.message);
      }
    });

    const unsubscribe = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setLoading(false);
    });

    return () => unsubscribe();
  }, []);

  const clearAuthNotice = useCallback(() => {
    setAuthNotice(null);
  }, []);

  const signInWithGoogle = useCallback(async () => {
    if (!isFirebaseConfigured || !auth || !googleProvider) {
      setAuthNotice(
        'Google Sign-In requires Firebase credentials in .env (see .env.example). Saved books and progress continue working locally.'
      );
      return;
    }

    setAuthNotice(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code: unknown }).code)
          : '';
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        return;
      }
      if (code === 'auth/popup-blocked') {
        await signInWithRedirect(auth, googleProvider);
        return;
      }
      if (code === 'auth/configuration-not-found' || code === 'auth/operation-not-allowed') {
        setAuthNotice(
          'Google Sign-In is not enabled in Firebase yet. In Firebase Console (voluma-tushar), open Authentication → Get started → Sign-in method → enable Google and click Save.'
        );
        return;
      }
      if (code === 'auth/unauthorized-domain') {
        setAuthNotice(
          `Domain "${window.location.hostname}" is not listed under Firebase Console → Authentication → Settings → Authorized domains.`
        );
        return;
      }
      setAuthNotice(
        err instanceof Error
          ? err.message
          : 'Unable to sign in with Google right now.'
      );
    }
  }, []);

  const signOutUser = useCallback(async () => {
    if (!auth) return;
    setAuthNotice(null);
    await signOut(auth);
  }, []);

  const deleteAccountAndCloudData = useCallback(async (): Promise<{
    ok: boolean;
    message: string;
  }> => {
    if (!auth || !auth.currentUser) {
      return { ok: false, message: 'No signed-in Google account found.' };
    }

    const currentUser = auth.currentUser;
    if (!googleProvider) return { ok: false, message: 'Google verification is unavailable. Your cloud profile and account are intact.' };
    setDeletingAccount(true);
    let verified = false;
    let profileDeleted = false;
    try {
      await reauthenticateWithPopup(currentUser, googleProvider);
      verified = true;
      if (auth.currentUser?.uid !== currentUser.uid) {
        return { ok: false, message: 'The active account changed. Your cloud profile and account are intact.' };
      }
      await deleteCloudProfile(currentUser.uid);
      profileDeleted = true;
      await deleteUser(currentUser);
      setUser((current) => current?.uid === currentUser.uid ? null : current);
      return { ok: true, message: 'Your Voluma cloud reading profile and Firebase Auth account were deleted.' };
    } catch {
      return {
        ok: false,
        message: profileDeleted
          ? 'Your cloud reading profile was deleted. Your Firebase Auth account remains. Retry to finish deleting it.'
          : verified
            ? 'The cloud profile deletion could not be confirmed. Your Firebase Auth account remains. Try again.'
            : 'Google verification did not finish. Your cloud profile and account are intact.',
      };
    } finally {
      setDeletingAccount(false);
    }
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        deletingAccount,
        isConfigured: isFirebaseConfigured && Boolean(auth),
        authNotice,
        clearAuthNotice,
        signInWithGoogle,
        signOutUser,
        deleteAccountAndCloudData,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside an AuthProvider');
  }
  return ctx;
}
