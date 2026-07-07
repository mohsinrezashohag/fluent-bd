'use client';

import { useEffect, useState } from 'react';
import { RequireTutor } from '@/components/RequireTutor';
import { StatusBadge } from '@/components/StatusBadge';
import { apiClient } from '@/lib/api';
import { uploadForm } from '@/lib/upload';
import type { OwnKyc, TutorProfile, TutorVerification } from '@/lib/web-views';

export default function VerificationPage() {
  return (
    <RequireTutor>
      <Verification />
    </RequireTutor>
  );
}

function Verification() {
  const [profile, setProfile] = useState<TutorProfile | null>(null);
  const [kyc, setKyc] = useState<OwnKyc | null>(null);

  const [vKind, setVKind] = useState<'certificate' | 'assessment'>('certificate');
  const [vFile, setVFile] = useState<File | null>(null);
  const [vBusy, setVBusy] = useState(false);
  const [vNotice, setVNotice] = useState<string | null>(null);

  const [docType, setDocType] = useState<'nid' | 'passport' | 'driving_license'>('nid');
  const [kFile, setKFile] = useState<File | null>(null);
  const [kBusy, setKBusy] = useState(false);
  const [kNotice, setKNotice] = useState<string | null>(null);

  function reloadStatus() {
    void apiClient()
      .GET('/tutor/me')
      .then((r) => {
        if (r.data) setProfile(r.data.data);
      });
    void apiClient()
      .GET('/me/kyc')
      .then((r) => {
        if (r.data) setKyc(r.data.data);
      });
  }
  useEffect(() => {
    reloadStatus();
  }, []);

  async function submitVerification() {
    if (vBusy) return;
    if (!vFile) {
      setVNotice('Choose a certificate or assessment file.');
      return;
    }
    setVBusy(true);
    setVNotice(null);
    const fd = new FormData();
    fd.append('kind', vKind);
    fd.append('evidence', vFile);
    const res = await uploadForm<TutorVerification>('/tutor/me/verifications', fd);
    setVBusy(false);
    if (res.data) {
      setVNotice('Evidence submitted — staff will review it.');
      setVFile(null);
      reloadStatus();
    } else {
      setVNotice('Could not submit your evidence. Please try again.');
    }
  }

  async function submitKyc() {
    if (kBusy) return;
    if (!kFile) {
      setKNotice('Choose a document to upload.');
      return;
    }
    setKBusy(true);
    setKNotice(null);
    const fd = new FormData();
    fd.append('docType', docType);
    fd.append('document', kFile);
    const res = await uploadForm<OwnKyc>('/me/kyc', fd);
    setKBusy(false);
    if (res.data) {
      setKyc(res.data);
      setKNotice('Document submitted.');
      setKFile(null);
    } else {
      setKNotice('Could not submit your document. Please try again.');
    }
  }

  return (
    <div>
      <h1 className="page-title">Verification &amp; KYC</h1>

      <div className="card">
        <div className="between">
          <strong>Verification status</strong>
          {profile ? <StatusBadge status={profile.status} /> : <span className="muted">…</span>}
        </div>
        <p className="muted">
          {profile?.status === 'verified'
            ? `Verified${profile.verifiedBand ? ` · band ${profile.verifiedBand}` : ''}.`
            : 'Submit a certificate or a recorded assessment for staff to review.'}
        </p>
        <span className="field-label">Evidence type</span>
        <div className="toolbar" style={{ marginBottom: 8 }}>
          <button
            type="button"
            className={`chip ${vKind === 'certificate' ? 'chip-active' : ''}`}
            onClick={() => setVKind('certificate')}
          >
            Certificate
          </button>
          <button
            type="button"
            className={`chip ${vKind === 'assessment' ? 'chip-active' : ''}`}
            onClick={() => setVKind('assessment')}
          >
            Assessment
          </button>
        </div>
        <input
          className="field"
          type="file"
          onChange={(e) => setVFile(e.target.files?.[0] ?? null)}
        />
        {vNotice && <p className="muted">{vNotice}</p>}
        <button
          type="button"
          className="btn"
          disabled={vBusy}
          onClick={() => void submitVerification()}
        >
          {vBusy ? 'Submitting…' : 'Submit evidence'}
        </button>
      </div>

      <div className="card">
        <div className="between">
          <strong>KYC</strong>
          {kyc ? (
            <StatusBadge status={kyc.status} />
          ) : (
            <span className="badge badge-warn">not submitted</span>
          )}
        </div>
        <p className="muted">
          A government ID is required before payouts. Your document is never shown back to you.
        </p>
        <label className="field-label" htmlFor="docType">
          Document type
        </label>
        <select
          id="docType"
          className="field"
          value={docType}
          onChange={(e) => setDocType(e.target.value as typeof docType)}
        >
          <option value="nid">National ID</option>
          <option value="passport">Passport</option>
          <option value="driving_license">Driving license</option>
        </select>
        <input
          className="field"
          type="file"
          onChange={(e) => setKFile(e.target.files?.[0] ?? null)}
        />
        {kNotice && <p className="muted">{kNotice}</p>}
        <button type="button" className="btn" disabled={kBusy} onClick={() => void submitKyc()}>
          {kBusy ? 'Submitting…' : 'Submit document'}
        </button>
      </div>
    </div>
  );
}
