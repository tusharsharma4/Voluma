import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Check, Shield, Trash2, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { clearAllUploadedBooks } from '../utils/uploadedBooksStorage';
import {
  clearFunctionalStorage,
  type CookieConsentPreferences,
} from '../utils/consent';

interface PrivacyPreferencesModalProps {
  isOpen: boolean;
  currentConsent: CookieConsentPreferences | null;
  onSave: (prefs: { functional: boolean; analytics: boolean }) => void;
  onAcceptAll: () => void;
  onRejectAll: () => void;
  onLocalDataCleared: () => void;
  onImportGuest?: () => Promise<void>;
  onClose: () => void;
}

export function PrivacyPreferencesModal({
  isOpen,
  currentConsent,
  onSave,
  onAcceptAll,
  onRejectAll,
  onLocalDataCleared,
  onImportGuest,
  onClose,
}: PrivacyPreferencesModalProps) {
  const { user, deleteAccountAndCloudData } = useAuth();
  const [functional, setFunctional] = useState(currentConsent?.functional ?? true);
  const [analytics, setAnalytics] = useState(currentConsent?.analytics ?? false);
  const [confirmClearLocal, setConfirmClearLocal] = useState(false);
  const [confirmDeleteAccount, setConfirmDeleteAccount] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [isDeletingAccount, setIsDeletingAccount] = useState(false);
  const [isClearing, setIsClearing] = useState(false);
  const [isImporting, setIsImporting] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setFunctional(currentConsent?.functional ?? true);
    setAnalytics(currentConsent?.analytics ?? false);
    setConfirmClearLocal(false);
    setConfirmDeleteAccount(false);
    setStatusMessage(null);
  }, [isOpen, currentConsent]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleClearLocalData = async () => {
    setIsClearing(true);
    setStatusMessage(null);
    let uploadsCleared = false;
    try {
      await clearAllUploadedBooks();
      uploadsCleared = true;
      onLocalDataCleared();
      clearFunctionalStorage(true);
      setConfirmClearLocal(false);
      setStatusMessage('Local reading progress, saved cache, and uploaded PDF/TXT files cleared.');
    } catch {
      setStatusMessage(uploadsCleared
        ? 'Uploaded files were removed. Some browser reading data could not be cleared. Try again.'
        : 'Could not clear uploaded files from browser storage. Try again.');
    } finally {
      setIsClearing(false);
    }
  };

  const handleDeleteAccount = async () => {
    setIsDeletingAccount(true);
    setStatusMessage(null);
    const result = await deleteAccountAndCloudData();
    setIsDeletingAccount(false);
    setConfirmDeleteAccount(false);
    setStatusMessage(result.message);
  };

  return (
    <div
      className="voluma-overlay fixed inset-0 flex items-center justify-center p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="privacy-modal-title"
        onClick={(e) => e.stopPropagation()}
        className="voluma-dialog voluma-privacy flex max-h-[90dvh] w-full max-w-xl flex-col overflow-hidden border shadow-2xl"
      >
        <div className="voluma-dialog-heading flex items-start justify-between border-b px-6 py-4">
          <div className="flex items-center gap-2.5">
            <Shield className="h-5 w-5 text-[#7d562d] dark:text-[#f0bd8b]" aria-hidden="true" />
            <div>
              <h2 id="privacy-modal-title">
                Privacy &amp; Cookie Settings
              </h2>
              <p className="text-xs text-[#4d4540] dark:text-[#b5aba0]">
                Manage consent preferences and your stored reading data.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close privacy settings"
            className="rounded-full p-1.5 text-[#4d4540] hover:bg-[#f1ede7] hover:text-[#1c1c18] dark:text-[#b5aba0] dark:hover:bg-[#28241f] dark:hover:text-[#f4efe6]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5 text-xs">
          {statusMessage && (
            <div
              role="status"
              className="flex items-center gap-2 rounded-xl border border-[#7d562d]/30 bg-[#7d562d]/10 px-3.5 py-2.5 text-xs font-medium text-[#1c1c18] dark:border-[#f0bd8b]/30 dark:bg-[#f0bd8b]/10 dark:text-[#f4efe6]"
            >
              <Check className="h-4 w-4 shrink-0 text-[#7d562d] dark:text-[#f0bd8b]" />
              <span>{statusMessage}</span>
            </div>
          )}

          {/* Category 1: Essential */}
          <div className="rounded-xl border border-[#d0c4be]/50 bg-white/80 p-4 dark:border-[#322d27] dark:bg-[#221f1b]/80">
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-semibold">Essential Storage &amp; Security</p>
                <p className="mt-0.5 leading-relaxed text-[#4d4540] dark:text-[#b5aba0]">
                  Required for routing, proxy security checks, consent choices, and optional
                  Google Sign-In authentication sessions. Always active.
                </p>
              </div>
              <span className="shrink-0 rounded-full bg-[#1c1c18]/8 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-[#4d4540] dark:bg-white/10 dark:text-[#b5aba0]">
                Always On
              </span>
            </div>
          </div>

          {/* Category 2: Functional */}
          <div className="rounded-xl border border-[#d0c4be]/50 bg-white/80 p-4 dark:border-[#322d27] dark:bg-[#221f1b]/80">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-sm font-semibold">Functional Preferences &amp; Shelf State</p>
                <p className="mt-0.5 leading-relaxed text-[#4d4540] dark:text-[#b5aba0]">
                  Remembers light/dark theme, audio mute setting, saved books, and reading
                  progress locally in your browser (`localStorage` &amp; `sessionStorage`).
                </p>
              </div>
              <label className="relative inline-flex shrink-0 cursor-pointer items-center">
                <input
                  type="checkbox"
                  checked={functional}
                  onChange={(e) => setFunctional(e.target.checked)}
                  aria-label="Enable functional storage preferences"
                  className="peer sr-only"
                />
                <span className="h-6 w-11 rounded-full bg-[#d0c4be] transition-colors peer-checked:bg-[#7d562d] peer-focus-visible:ring-2 peer-focus-visible:ring-[#7d562d] peer-focus-visible:ring-offset-2 dark:bg-[#322d27] dark:peer-checked:bg-[#f0bd8b]" />
                <span className="pointer-events-none absolute left-1 h-4 w-4 rounded-full bg-white transition-transform peer-checked:translate-x-5 dark:bg-[#141210]" />
              </label>
            </div>
          </div>

          {/* Category 3: Analytics */}
          <div className="rounded-xl border border-[#d0c4be]/50 bg-white/80 p-4 dark:border-[#322d27] dark:bg-[#221f1b]/80">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-sm font-semibold">Analytics &amp; Reliability Telemetry</p>
                <p className="mt-0.5 leading-relaxed text-[#4d4540] dark:text-[#b5aba0]">
                  Controlled via Google Consent Mode v2. Helps understand aggregate page visits
                  and reader stability when Firebase Measurement is configured. Disabled by default.
                </p>
              </div>
              <label className="relative inline-flex shrink-0 cursor-pointer items-center">
                <input
                  type="checkbox"
                  checked={analytics}
                  onChange={(e) => setAnalytics(e.target.checked)}
                  aria-label="Enable optional analytics telemetry"
                  className="peer sr-only"
                />
                <span className="h-6 w-11 rounded-full bg-[#d0c4be] transition-colors peer-checked:bg-[#7d562d] peer-focus-visible:ring-2 peer-focus-visible:ring-[#7d562d] peer-focus-visible:ring-offset-2 dark:bg-[#322d27] dark:peer-checked:bg-[#f0bd8b]" />
                <span className="pointer-events-none absolute left-1 h-4 w-4 rounded-full bg-white transition-transform peer-checked:translate-x-5 dark:bg-[#141210]" />
              </label>
            </div>
          </div>

          {/* Category 4: Advertising Disclosure */}
          <div className="rounded-xl border border-[#d0c4be]/40 bg-[#f7f3ed]/70 p-3.5 dark:border-[#322d27] dark:bg-[#141210]/50">
            <p className="font-semibold">Advertising &amp; Marketing Cookies</p>
            <p className="mt-0.5 text-[#4d4540] dark:text-[#b5aba0]">
              Not used. Voluma does not display third-party ads or set marketing trackers
              (`ad_storage` remains permanently denied).
            </p>
          </div>

          {/* Data Control & Deletion */}
          <div className="space-y-3 border-t border-[#d0c4be]/40 pt-4 dark:border-[#322d27]">
            <p className="text-[11px] font-bold tracking-wider uppercase text-[#7d562d] dark:text-[#f0bd8b]">
              Your Data Rights &amp; Controls
            </p>

            {onImportGuest && (
              <button
                type="button"
                disabled={isImporting || isDeletingAccount}
                className="button outline"
                onClick={async () => {
                  setIsImporting(true);
                  try {
                    await onImportGuest();
                    setStatusMessage('Guest saved books and reading progress were copied to your account.');
                  } catch {
                    setStatusMessage('Could not import guest reading data. Try again.');
                  } finally {
                    setIsImporting(false);
                  }
                }}
              >
                {isImporting ? 'Importing…' : 'Copy guest saves and progress for public books to this account'}
              </button>
            )}

            {!confirmClearLocal ? (
              <button
                type="button"
                onClick={() => setConfirmClearLocal(true)}
                className="flex w-full cursor-pointer items-center justify-between rounded-xl border border-[#d0c4be]/60 px-3.5 py-2.5 text-left font-medium hover:bg-[#f7f3ed] dark:border-[#322d27] dark:hover:bg-[#221f1b]"
              >
                <span>Clear local reading progress, saved list &amp; uploaded PDFs</span>
                <Trash2 className="h-4 w-4 text-[#ba1a1a]" />
              </button>
            ) : (
              <div className="rounded-xl border border-[#ba1a1a]/40 bg-[#ba1a1a]/8 p-3">
                <p className="flex items-center gap-1.5 font-semibold text-[#ba1a1a]">
                  <AlertTriangle className="h-4 w-4" />
                  Confirm removing all local browser reading data and uploaded files?
                </p>
                <div className="mt-2.5 flex gap-2">
                  <button
                    type="button"
                    onClick={() => void handleClearLocalData()}
                    disabled={isClearing || isImporting || isDeletingAccount}
                    className="cursor-pointer rounded-full bg-[#ba1a1a] px-3.5 py-1 text-xs font-semibold text-white"
                  >
                    {isClearing ? 'Clearing…' : 'Yes, Clear Local Data'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClearLocal(false)}
                    className="cursor-pointer rounded-full border border-[#d0c4be] px-3.5 py-1 text-xs font-medium"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {user && (
              !confirmDeleteAccount ? (
                <button
                  type="button"
                  onClick={() => setConfirmDeleteAccount(true)}
                  className="flex w-full cursor-pointer items-center justify-between rounded-xl border border-[#ba1a1a]/35 px-3.5 py-2.5 text-left font-medium text-[#ba1a1a] hover:bg-[#ba1a1a]/8"
                >
                  <span>Delete cloud profile &amp; Firebase account ({user.email ?? 'signed in'})</span>
                  <Trash2 className="h-4 w-4" />
                </button>
              ) : (
                <div className="rounded-xl border border-[#ba1a1a]/50 bg-[#ba1a1a]/10 p-3">
                  <p className="font-semibold text-[#ba1a1a]">
                    Permanently delete your Firestore reading sync record and Firebase Auth account?
                  </p>
                  <div className="mt-2.5 flex gap-2">
                    <button
                      type="button"
                      disabled={isDeletingAccount}
                      onClick={() => void handleDeleteAccount()}
                      className="cursor-pointer rounded-full bg-[#ba1a1a] px-3.5 py-1 text-xs font-semibold text-white disabled:opacity-50"
                    >
                      {isDeletingAccount ? 'Deleting…' : 'Confirm Account Deletion'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteAccount(false)}
                      className="cursor-pointer rounded-full border border-[#d0c4be] px-3.5 py-1 text-xs font-medium"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )
            )}

            <p className="text-[11px] text-[#4d4540] dark:text-[#b5aba0]">
              Read our full{' '}
              <Link to="/privacy" onClick={onClose} className="underline">
                Privacy Policy
              </Link>{' '}
              and{' '}
              <Link to="/cookies" onClick={onClose} className="underline">
                Cookie Policy
              </Link>
              .
            </p>
          </div>
        </div>

        <div className="voluma-dialog-heading flex flex-wrap items-center justify-between gap-2 border-t px-6 py-3.5">
          <button
            type="button"
            onClick={() => {
              onRejectAll();
              onClose();
            }}
            className="cursor-pointer rounded-full border border-[#d0c4be] px-3.5 py-1.5 text-xs font-semibold hover:bg-white dark:border-[#322d27] dark:hover:bg-[#221f1b]"
          >
            Reject Non-Essential
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onSave({ functional, analytics });
                onClose();
              }}
              className="voluma-edition-action cursor-pointer px-4 py-1.5 text-xs font-semibold"
            >
              Save Preferences
            </button>
            <button
              type="button"
              onClick={() => {
                onAcceptAll();
                onClose();
              }}
              className="voluma-edition-action is-primary cursor-pointer px-4 py-1.5 text-xs font-semibold"
            >
              Accept All
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
