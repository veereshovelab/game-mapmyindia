import { useState } from 'react';
import { Check, Copy, ExternalLink, KeyRound, ShieldAlert, X } from 'lucide-react';
import {
  DEFAULT_API_BASE,
  getConsoleOriginPattern,
  validatePublishableKey,
} from '../lib/mappls';

type ApiKeyModalProps = {
  open: boolean;
  canDismiss: boolean;
  currentKey: string;
  currentBase: string;
  keySource: 'env' | 'storage' | 'none';
  onSave: (apiKey: string, apiBase: string, rememberInBrowser: boolean) => void;
  onClearSavedKey: () => void;
  onClose: () => void;
};

export function ApiKeyModal({
  open,
  canDismiss,
  currentKey,
  currentBase,
  keySource,
  onSave,
  onClearSavedKey,
  onClose,
}: ApiKeyModalProps) {
  const [keyInput, setKeyInput] = useState(currentKey);
  const [baseInput, setBaseInput] = useState(currentBase || DEFAULT_API_BASE);
  const [remember, setRemember] = useState(true);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [warningText, setWarningText] = useState<string | null>(null);
  const [copiedOrigin, setCopiedOrigin] = useState(false);

  if (!open) return null;

  const appOrigin = typeof window !== 'undefined' ? getConsoleOriginPattern(window.location.origin) : 'http://localhost:5173';

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const check = validatePublishableKey(keyInput);
    if (!check.valid) {
      setErrorText(check.reason);
      setWarningText(null);
      return;
    }
    setErrorText(null);
    setWarningText(check.warning ?? null);
    onSave(check.key, baseInput.trim() || DEFAULT_API_BASE, remember);
  };

  const handleCopyOrigin = async () => {
    try {
      await navigator.clipboard.writeText(appOrigin);
      setCopiedOrigin(true);
      window.setTimeout(() => setCopiedOrigin(false), 1800);
    } catch {
      // Clipboard may be unavailable in non-HTTPS contexts.
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="key-modal-title">
      <div className="modal-card">
        <div className="modal-header">
          <div className="modal-title-wrap">
            <KeyRound size={18} />
            <h2 id="key-modal-title">Mappls World Publishable Key</h2>
          </div>
          {canDismiss && (
            <button type="button" className="ghost-icon-btn" onClick={onClose} aria-label="Close">
              <X size={18} />
            </button>
          )}
        </div>

        <div className="console-guide-box">
          <h3>How to generate &amp; restrict your key</h3>
          <ol>
            <li>
              Open your project in the{' '}
              <a
                href="https://developers.mappls.world/console"
                target="_blank"
                rel="noopener noreferrer"
              >
                Mappls World Console <ExternalLink size={12} style={{ verticalAlign: 'middle' }} />
              </a>
              .
            </li>
            <li>
              Create a <strong>Publishable Key</strong> (<code>mpk_...</code>). Never use a secret key (
              <code>msk_...</code>) in frontend code.
            </li>
            <li>
              Under <strong>Web Origins (restrictions)</strong>, add your app&apos;s current address so other sites
              cannot use your key:
              <div className="origin-copy-row">
                <code>{appOrigin}</code>
                <button type="button" className="mini-btn" onClick={handleCopyOrigin}>
                  {copiedOrigin ? <Check size={13} /> : <Copy size={13} />}
                  {copiedOrigin ? 'Copied' : 'Copy'}
                </button>
              </div>
            </li>
            <li>Copy the generated <code>mpk_...</code> key (shown once) and paste it below or set <code>VITE_MAPPLS_API_KEY</code> in <code>.env</code>.</li>
          </ol>
        </div>

        <form onSubmit={handleSubmit} className="modal-form">
          <label className="form-field">
            <span>Publishable Key (mpk_...)</span>
            <input
              type="password"
              autoComplete="off"
              placeholder="mpk_..."
              value={keyInput}
              onChange={(e) => {
                setKeyInput(e.target.value);
                setErrorText(null);
              }}
            />
          </label>

          <label className="form-field">
            <span>API Base URL</span>
            <input
              type="url"
              placeholder={DEFAULT_API_BASE}
              value={baseInput}
              onChange={(e) => setBaseInput(e.target.value)}
            />
          </label>

          <label className="checkbox-row">
            <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
            <span>Remember publishable key in this browser (localStorage)</span>
          </label>

          {errorText && (
            <div className="inline-alert error">
              <ShieldAlert size={16} />
              <span>{errorText}</span>
            </div>
          )}

          {warningText && (
            <div className="inline-alert warn">
              <ShieldAlert size={16} />
              <span>{warningText}</span>
            </div>
          )}

          {keySource === 'env' && (
            <p className="hint-text">Currently reading key from environment variable <code>VITE_MAPPLS_API_KEY</code>.</p>
          )}

          <div className="modal-actions">
            {currentKey && (
              <button
                type="button"
                className="btn-secondary"
                onClick={() => {
                  setKeyInput('');
                  onClearSavedKey();
                }}
              >
                Clear Key
              </button>
            )}
            <button type="submit" className="btn-primary">
              Save &amp; Connect
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
