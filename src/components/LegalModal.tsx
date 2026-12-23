import { useEffect, useState } from 'react';
import { Info, X } from 'lucide-react';
import type { LegalNotices, MapplsClient } from '@mapplsworld/sdk';
import { formatMapplsError } from '../lib/mappls';

type LegalModalProps = {
  open: boolean;
  client: MapplsClient | null;
  onClose: () => void;
};

export function LegalModal({ open, client, onClose }: LegalModalProps) {
  const [notices, setNotices] = useState<LegalNotices | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !client) return;
    let cancelled = false;
    setLoading(true);
    setErrorMsg(null);
    client.platform
      .legalNotices()
      .then((res) => {
        if (!cancelled) setNotices(res);
      })
      .catch((err) => {
        if (!cancelled) {
          const f = formatMapplsError(err);
          setErrorMsg(`${f.code}: ${f.message}`);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, client]);

  if (!open) return null;

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="legal-modal-title">
      <div className="modal-card">
        <div className="modal-header">
          <div className="modal-title-wrap">
            <Info size={18} />
            <h2 id="legal-modal-title">Attribution &amp; Legal Notices</h2>
          </div>
          <button type="button" className="ghost-icon-btn" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>

        <div className="legal-body">
          <p>
            Maps, search, routing, and 3D world data powered by{' '}
            <a href="https://mappls.world" target="_blank" rel="noopener noreferrer">
              © MAPPLS
            </a>
            .
          </p>

          {loading && <p className="hint-text">Loading platform legal notices…</p>}
          {errorMsg && <p className="inline-alert error">{errorMsg}</p>}
          {notices && (
            <>
              <div className="hint-text">Updated: {notices.updatedAt}</div>
              <pre className="legal-pre">{notices.markdown}</pre>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
