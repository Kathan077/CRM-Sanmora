'use client';

import React, { useState, useRef } from 'react';
import Sidebar from '../../components/layout/Sidebar';
import Header from '../../components/layout/Header';
import { useAuth } from '../../context/AuthContext';
import { isAdminUser, syncCrmStoreWithBackendApi } from '../../utils/crmStore';
import {
  backupService,
  downloadCrmBackupWorkbook,
  parseCrmBackupWorkbook
} from '../../services/backup.service';
import {
  Settings,
  ShieldCheck,
  Database,
  Sliders,
  Download,
  Upload,
  CheckCircle2,
  AlertTriangle,
  FileSpreadsheet,
  RotateCcw
} from 'lucide-react';

export default function SettingsPage() {
  const { user, sidebarCollapsed } = useAuth();
  const isAdmin = isAdminUser(user);

  const [exporting, setExporting] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [parsedPayload, setParsedPayload] = useState(null);
  const [selectedFileName, setSelectedFileName] = useState('');
  const [dryRunResult, setDryRunResult] = useState(null);
  const [backupBanner, setBackupBanner] = useState({ type: '', text: '' });
  const fileInputRef = useRef(null);

  const handleExportFullBackup = async () => {
    setExporting(true);
    setBackupBanner({ type: '', text: '' });
    try {
      const res = await backupService.exportFullBackup();
      if (!res?.success || !res.data) {
        throw new Error(res?.message || 'Backup export failed.');
      }
      await downloadCrmBackupWorkbook(res.data);
      const d = res.data;
      setBackupBanner({
        type: 'success',
        text: `Full CRM Excel Backup downloaded (${d.customers?.length || 0} Customers, ${d.followups?.length || 0} Follow-Ups, ${d.ledgers?.length || 0} Ledger Khata, ${d.tasks?.length || 0} Tasks).`
      });
    } catch (err) {
      setBackupBanner({ type: 'error', text: err.message || 'Failed to export backup.' });
    } finally {
      setExporting(false);
    }
  };

  const handleFileSelect = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setAnalyzing(true);
    setBackupBanner({ type: '', text: '' });
    setDryRunResult(null);
    setSelectedFileName(file.name);

    try {
      const buf = await file.arrayBuffer();
      const parsed = await parseCrmBackupWorkbook(buf);
      const totalRows =
        parsed.customers.length +
        parsed.followups.length +
        parsed.ledgers.length +
        parsed.tasks.length;
      if (totalRows === 0) {
        throw new Error('No CRM backup rows found in Customers, Followups, Ledger_Khata, or Tasks sheets.');
      }

      setParsedPayload(parsed);
      const previewRes = await backupService.importFullBackup({
        dryRun: true,
        ...parsed
      });
      if (!previewRes?.success || !previewRes.data) {
        throw new Error(previewRes?.message || 'Failed to analyze backup file.');
      }
      setDryRunResult(previewRes.data);
    } catch (err) {
      setParsedPayload(null);
      setDryRunResult(null);
      setBackupBanner({ type: 'error', text: err.message || 'Invalid Excel backup file.' });
    } finally {
      setAnalyzing(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleConfirmRestore = async () => {
    if (!parsedPayload) return;
    setRestoring(true);
    setBackupBanner({ type: '', text: '' });
    try {
      const res = await backupService.importFullBackup({
        dryRun: false,
        ...parsedPayload
      });
      if (!res?.success || !res.data) {
        throw new Error(res?.message || 'Restore failed.');
      }
      const ins = res.data.inserted || {};
      await syncCrmStoreWithBackendApi(null, true).catch(() => {});
      setDryRunResult(null);
      setParsedPayload(null);
      setSelectedFileName('');
      setBackupBanner({
        type: 'success',
        text: `Restore completed safely (zero duplicates / zero overwrites): ${ins.customers || 0} Customers, ${ins.followups || 0} Follow-Ups, ${ins.ledgers || 0} Ledger Khata, ${ins.tasks || 0} Tasks restored.`
      });
    } catch (err) {
      setBackupBanner({ type: 'error', text: err.message || 'Failed to restore backup.' });
    } finally {
      setRestoring(false);
    }
  };

  const handleCancelPreview = () => {
    setParsedPayload(null);
    setDryRunResult(null);
    setSelectedFileName('');
    setBackupBanner({ type: '', text: '' });
  };

  const previewRows = dryRunResult?.stats
    ? [
        { label: 'Customers', s: dryRunResult.stats.customers },
        { label: 'Follow-Ups & History', s: dryRunResult.stats.followups },
        { label: 'Ledger (Khata)', s: dryRunResult.stats.ledgers },
        { label: 'Tasks & Checklists', s: dryRunResult.stats.tasks }
      ]
    : [];

  const totalPendingRestore = previewRows.reduce((sum, r) => sum + (r.s?.toRestore || 0), 0);

  return (
    <div className="crm-layout">
      <Sidebar />
      <Header title="System Settings" />

      <main className={`crm-main-content ${sidebarCollapsed ? 'collapsed' : ''}`}>
        <div className="page-action-header glass-card">
          <div>
            <h2>System &amp; Company Configuration</h2>
            <p>Manage application preferences, RBAC defaults, cloud integrations, and full data backup</p>
          </div>
        </div>

        <div className="settings-grid">
          <div className="settings-card glass-card">
            <div className="card-hdr">
              <Sliders size={20} className="icon-purple" />
              <h3>General CRM Preferences</h3>
            </div>
            <p>Customize company name, default currency, time zone, and brand colors.</p>
          </div>

          <div className="settings-card glass-card">
            <div className="card-hdr">
              <ShieldCheck size={20} className="icon-blue" />
              <h3>Security &amp; Session Rules</h3>
            </div>
            <p>Configure password policy, multi-factor authentication, and JWT expiration time.</p>
          </div>

          <div className="settings-card glass-card">
            <div className="card-hdr">
              <Database size={20} className="icon-green" />
              <h3>Database Connection</h3>
            </div>
            <p>Connected to MongoDB Atlas Live Cluster (`crmsanmora`).</p>
          </div>
        </div>

        {isAdmin && (
          <section id="backup" className="backup-panel glass-card">
            <div className="backup-hdr">
              <div>
                <div className="backup-badge">
                  <FileSpreadsheet size={13} />
                  <span>SUPER ADMIN · ZERO-OVERWRITE BACKUP</span>
                </div>
                <h3>CRM Full Data Backup &amp; Safe Excel Restore (.xlsx)</h3>
                <p>
                  Export all Customers, Follow-Ups (with full history), Ledger (Khata) instalments, and Tasks into one Excel workbook. Re-importing restores only missing or deleted records—existing live records are never overwritten or duplicated.
                </p>
              </div>

              <div className="backup-actions">
                <button
                  type="button"
                  onClick={handleExportFullBackup}
                  disabled={exporting}
                  className="backup-btn-primary"
                >
                  <Download size={15} />
                  <span>{exporting ? 'Preparing Backup...' : 'Export Full CRM Backup (.xlsx)'}</span>
                </button>

                <label className={`backup-btn-secondary ${analyzing ? 'is-disabled' : ''}`}>
                  <Upload size={15} />
                  <span>{analyzing ? 'Analyzing File...' : 'Import / Restore Excel (.xlsx)'}</span>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".xlsx,.xls"
                    onChange={handleFileSelect}
                    disabled={analyzing || restoring}
                    hidden
                  />
                </label>
              </div>
            </div>

            {backupBanner.text && (
              <div className={`backup-alert ${backupBanner.type === 'error' ? 'is-error' : 'is-success'}`}>
                {backupBanner.type === 'error' ? <AlertTriangle size={16} /> : <CheckCircle2 size={16} />}
                <span>{backupBanner.text}</span>
              </div>
            )}

            {dryRunResult && (
              <div className="backup-preview-box">
                <div className="backup-preview-top">
                  <div>
                    <strong>Dry-Run Preview: {selectedFileName}</strong>
                    <p>No live database changes have been made yet. Duplicate and already-existing records will be skipped automatically.</p>
                  </div>
                  <div className="backup-preview-btns">
                    <button
                      type="button"
                      onClick={handleCancelPreview}
                      disabled={restoring}
                      className="backup-btn-secondary"
                    >
                      <RotateCcw size={14} />
                      <span>Cancel</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleConfirmRestore}
                      disabled={restoring || totalPendingRestore === 0}
                      className="backup-btn-primary"
                    >
                      <CheckCircle2 size={15} />
                      <span>
                        {restoring
                          ? 'Restoring Safely...'
                          : totalPendingRestore > 0
                            ? `Confirm Safe Restore (${totalPendingRestore} Missing Records)`
                            : 'Everything Already Synced (0 Missing)'}
                      </span>
                    </button>
                  </div>
                </div>

                <div className="backup-table-wrap">
                  <table className="backup-table">
                    <thead>
                      <tr>
                        <th>CRM Module</th>
                        <th>Rows in Excel</th>
                        <th>Will Restore (Missing)</th>
                        <th>Duplicates Skipped (Untouched)</th>
                        <th>Invalid Rows</th>
                      </tr>
                    </thead>
                    <tbody>
                      {previewRows.map((row) => (
                        <tr key={row.label}>
                          <td><strong>{row.label}</strong></td>
                          <td>{row.s?.incoming || 0}</td>
                          <td>
                            <span className={`bk-pill ${(row.s?.toRestore || 0) > 0 ? 'is-green' : 'is-muted'}`}>
                              {row.s?.toRestore || 0}
                            </span>
                          </td>
                          <td>
                            <span className="bk-pill is-slate">{row.s?.skippedDuplicates || 0}</span>
                          </td>
                          <td>
                            <span className={`bk-pill ${(row.s?.invalid || 0) > 0 ? 'is-red' : 'is-muted'}`}>
                              {row.s?.invalid || 0}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </section>
        )}
      </main>

      <style jsx>{`
        .crm-layout { display: flex; min-height: 100vh; }
        .crm-main-content { margin-left: var(--sidebar-width); margin-top: calc(var(--header-height, 70px) + var(--announcement-height, 0px)); padding: var(--content-gutter, 10px); flex: 1; display: flex; flex-direction: column; gap: 18px; box-sizing: border-box; }
        .page-action-header { padding: 24px 28px; display: flex; align-items: center; justify-content: space-between; }
        .page-action-header h2 { font-family: var(--font-heading); font-size: 1.5rem; }
        .page-action-header p { color: var(--text-secondary); font-size: 0.9rem; }
        .settings-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 20px; }
        .settings-card { padding: 24px; display: flex; flex-direction: column; gap: 12px; }
        .card-hdr { display: flex; align-items: center; gap: 10px; font-family: var(--font-heading); font-size: 1.1rem; }
        .settings-card p { font-size: 0.88rem; color: var(--text-secondary); line-height: 1.5; }
        :global(.icon-purple) { color: var(--primary); }
        :global(.icon-blue) { color: var(--secondary); }
        :global(.icon-green) { color: var(--success); }

        .backup-panel { padding: 24px 28px; display: flex; flex-direction: column; gap: 16px; }
        .backup-hdr { display: flex; align-items: center; justify-content: space-between; gap: 18px; flex-wrap: wrap; }
        .backup-hdr h3 { margin: 0 0 4px; font-size: 1.18rem; font-weight: 800; }
        .backup-hdr p { margin: 0; font-size: 0.85rem; color: var(--text-secondary); max-width: 680px; line-height: 1.45; }
        .backup-badge { display: inline-flex; align-items: center; gap: 6px; padding: 3px 10px; border-radius: 999px; font-size: 0.7rem; font-weight: 700; background: #EEF2FF; color: #4338CA; margin-bottom: 8px; }
        .backup-actions { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
        .backup-btn-primary { height: 40px; padding: 0 16px; border-radius: 12px; border: none; cursor: pointer; font-size: 0.83rem; font-weight: 700; color: #FFFFFF; background: linear-gradient(135deg, #7C3AED 0%, #4F46E5 100%); display: inline-flex; align-items: center; gap: 8px; white-space: nowrap; box-shadow: 0 6px 16px rgba(124, 58, 237, 0.28); }
        .backup-btn-primary:disabled { opacity: 0.52; cursor: not-allowed; }
        .backup-btn-secondary { height: 40px; padding: 0 16px; border-radius: 12px; border: 1.5px solid #CBD5E1; background: #FFFFFF; color: #1E293B; font-size: 0.83rem; font-weight: 700; cursor: pointer; display: inline-flex; align-items: center; gap: 8px; white-space: nowrap; }
        .backup-btn-secondary.is-disabled { opacity: 0.55; cursor: not-allowed; }
        .backup-alert { display: flex; align-items: center; gap: 10px; padding: 12px 14px; border-radius: 12px; font-size: 0.84rem; font-weight: 600; }
        .backup-alert.is-success { background: #DCFCE7; color: #166534; border: 1px solid #86EFAC; }
        .backup-alert.is-error { background: #FFE4E6; color: #9F1239; border: 1px solid #FDA4AF; }
        .backup-preview-box { border: 1.5px solid #E2E8F0; border-radius: 16px; padding: 16px 18px; background: rgba(248, 250, 252, 0.8); display: flex; flex-direction: column; gap: 14px; }
        .backup-preview-top { display: flex; align-items: center; justify-content: space-between; gap: 14px; flex-wrap: wrap; }
        .backup-preview-top strong { font-size: 0.94rem; }
        .backup-preview-top p { margin: 2px 0 0; font-size: 0.8rem; color: var(--text-secondary); }
        .backup-preview-btns { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
        .backup-table-wrap { overflow-x: auto; }
        .backup-table { width: 100%; border-collapse: collapse; min-width: 520px; }
        .backup-table th { text-align: left; font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.04em; color: #64748B; padding: 10px 12px; border-bottom: 1.5px solid #E2E8F0; }
        .backup-table td { padding: 10px 12px; font-size: 0.84rem; border-bottom: 1px solid #F1F5F9; }
        .bk-pill { display: inline-flex; padding: 2px 10px; border-radius: 999px; font-size: 0.76rem; font-weight: 700; }
        .bk-pill.is-green { background: #DCFCE7; color: #166534; }
        .bk-pill.is-slate { background: #EEF2FF; color: #4338CA; }
        .bk-pill.is-red { background: #FFE4E6; color: #9F1239; }
        .bk-pill.is-muted { background: #F1F5F9; color: #64748B; }

        :global([data-theme='dark']) .backup-btn-secondary,
        :global(.dark) .backup-btn-secondary { background: #1E293B; color: #F8FAFC; border-color: rgba(148, 163, 184, 0.28); }
        :global([data-theme='dark']) .backup-preview-box,
        :global(.dark) .backup-preview-box { background: rgba(15, 23, 42, 0.65); border-color: rgba(148, 163, 184, 0.22); }
        :global([data-theme='dark']) .backup-table th,
        :global(.dark) .backup-table th { border-bottom-color: rgba(148, 163, 184, 0.22); color: #94A3B8; }
        :global([data-theme='dark']) .backup-table td,
        :global(.dark) .backup-table td { border-bottom-color: rgba(148, 163, 184, 0.14); }

        @media (max-width: 1024px) {
          .crm-main-content {
            margin-left: 0 !important;
            margin-top: calc(58px + var(--announcement-height, 0px)) !important;
            width: 100% !important;
            padding: var(--content-gutter, 10px) !important;
          }
          .page-action-header { flex-direction: column; align-items: flex-start; gap: 12px; }
        }
        @media (max-width: 640px) {
          .settings-grid { grid-template-columns: 1fr !important; gap: 14px !important; }
          .settings-card, .backup-panel { padding: 16px 14px !important; }
          .backup-actions, .backup-preview-btns { width: 100%; }
          .backup-actions > button, .backup-actions > label, .backup-preview-btns > button { width: 100%; justify-content: center; }
        }
      `}</style>
    </div>
  );
}
