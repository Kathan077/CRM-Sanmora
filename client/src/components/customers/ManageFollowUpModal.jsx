'use client';

import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  X, PhoneCall, Calendar, Clock, User, Building2, Phone, MessageSquare,
  Mail, Handshake, Video, Sparkles, CheckCircle2, History, AlertCircle,
  Plus, RotateCcw, Save, ShieldCheck, Tag, FileText, ArrowRight, UserCheck,
  ChevronDown, Check, Flame, Zap, Lightbulb, Snowflake, XCircle, Edit2
} from 'lucide-react';
import { getCustomerFollowupHistory, addCustomerFollowup, updateCustomerLastFollowup, resolveEffectiveAssignee, getClientLedgerSummary } from '../../utils/crmStore';
import { formatDateDMY } from '../../utils/dateUtils';
import { userService } from '../../services/user.service';
import SelectWithOther from '../common/SelectWithOther';
import DateInputDMY from '../common/DateInputDMY';
import ExpandableNote from '../common/ExpandableNote';
import useBodyScrollLock from '../../hooks/useBodyScrollLock';
import './ManageFollowUpModal.css';

export default function ManageFollowUpModal({
  isOpen,
  onClose,
  customer = null,
  followup = null,
  onSaved = () => { },
  employees = [],
  currentUser = null
}) {
  const [mounted, setMounted] = useState(false);
  const [staff, setStaff] = useState(employees);

  useBodyScrollLock(isOpen);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (Array.isArray(employees) && employees.length > 0) {
      setStaff(employees);
    }
  }, [employees]);

  useEffect(() => {
    if (!isOpen) return;

    async function fetchStaff() {
      try {
        const res = await userService.getAllUsers();
        if (res && res.success && Array.isArray(res.data) && res.data.length > 0) {
          setStaff(res.data);
        }
      } catch (e) {
        // Quiet fallback
      }
    }

    fetchStaff();
  }, [isOpen]);

  const todayStr = (() => {
    const d = new Date();
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  })();

  const targetCustomer = customer || followup || {};
  const customerName = targetCustomer.customerName || targetCustomer.contactPerson || targetCustomer.name || 'Unnamed Client';
  const phone = targetCustomer.phone || targetCustomer.primaryContact || '—';
  const rawInq = targetCustomer.inquiryNo || '';
  const inquiryNo = (rawInq && rawInq !== '#INQ-0000' && rawInq !== 'INQ-0000' && rawInq.toLowerCase() !== '#inq-0000') ? rawInq : '';
  const displayInquiryNo = inquiryNo || '#INQ-0000';
  const company = targetCustomer.company || targetCustomer.companyName || 'Enterprise Account';
  const targetLeadId = targetCustomer._id || targetCustomer.id || targetCustomer.leadId || '';

  const currentUserName = currentUser?.name || currentUser?.username || 'Sanmora Main Admin';
  const currentUserId = String(currentUser?.id || currentUser?._id || 'default-admin');
  const currentUserUsername = currentUser?.username || '';

  // Use backend employees (either passed prop or self-fetched staff list)
  const rawEmployees = Array.isArray(staff) && staff.length > 0
    ? [...staff]
    : (Array.isArray(employees) && employees.length > 0 ? [...employees] : []);
  const isCurrentInList = rawEmployees.some(
    (e) => String(e._id || e.id) === currentUserId ||
      (e.username && currentUserUsername && e.username === currentUserUsername)
  );
  const selectEmployees = isCurrentInList
    ? rawEmployees
    : [
      ...rawEmployees,
      {
        _id: currentUserId, id: currentUserId,
        name: currentUserName, username: currentUserUsername,
        role: currentUser?.role || { name: 'Staff' }
      }
    ];

  const currentUserOption = selectEmployees.find(
    (emp) => String(emp._id || emp.id) === currentUserId ||
      (emp.username && currentUserUsername && emp.username === currentUserUsername) ||
      (emp.name || '').toLowerCase() === currentUserName.toLowerCase()
  ) || selectEmployees[0];

  const defaultAssignedId = currentUserOption ? String(currentUserOption._id || currentUserOption.id) : currentUserId;
  const defaultAssignedName = currentUserOption ? (currentUserOption.name || currentUserOption.username) : currentUserName;

  const [form, setForm] = useState({
    followupType: 'Telephonic',
    followupDate: todayStr,
    notes: '',
    nextFollowupDate: todayStr,
    preferredTime: '14:00',
    leadStatus: targetCustomer.leadStatus || targetCustomer.status || 'In-Process',
    assignedToId: defaultAssignedId,
    assignedTo: defaultAssignedName,
    assignedUntilDate: '',
    dealAmount: targetCustomer.dealAmount || followup?.dealAmount || targetCustomer.leadValue || '',
    advanceAmount: targetCustomer.advanceAmount || followup?.advanceAmount || '',
    paymentMethod: 'UPI / GPay'
  });

  const [history, setHistory] = useState([]);
  const [khataSummary, setKhataSummary] = useState({ exists: false, instalmentsCount: 0, agreedProjectCost: 0, totalPaid: 0 });
  const pricingEditedRef = React.useRef(false);
  const [editingHistId, setEditingHistId] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // Load history + authoritative Khata Ledger summary whenever modal opens or customer changes
  useEffect(() => {
    if (isOpen && targetCustomer) {
      pricingEditedRef.current = false;
      setEditingHistId(null);
      const historyRecords = getCustomerFollowupHistory(
        targetLeadId,
        customerName,
        inquiryNo
      );
      setHistory(historyRecords);

      const liveKhata = getClientLedgerSummary(targetCustomer);
      setKhataSummary(liveKhata);

      const eff = resolveEffectiveAssignee(followup || targetCustomer, todayStr);
      const existingAssignedId = eff.assignedToId || targetCustomer.assignedToId || followup?.assignedToId || defaultAssignedId;
      const existingAssignedName = eff.assignedTo || targetCustomer.assignedTo || followup?.assignedTo || defaultAssignedName;
      const existingUntilDate = eff.isExpired ? '' : (followup?.assignedUntilDate || targetCustomer?.assignedUntilDate || '');

      const rawStatus = targetCustomer.leadStatus || followup?.leadStatus || targetCustomer.status || followup?.status || 'Warm';
      let initialLeadStatus = 'Warm';
      const norm = String(rawStatus).toLowerCase();
      if (norm.includes('done') || norm.includes('won')) initialLeadStatus = 'Deal Done';
      else if (norm.includes('cancel') || norm.includes('lost')) initialLeadStatus = 'Deal Cancelled';
      else if (norm.includes('cold')) initialLeadStatus = 'Cold';
      else if (norm.includes('hot')) initialLeadStatus = 'Hot';
      else if (norm.includes('prospect')) initialLeadStatus = 'Prospect';
      else initialLeadStatus = 'Warm';

      const isInitClosed = initialLeadStatus === 'Deal Done' || initialLeadStatus === 'Deal Cancelled' || initialLeadStatus === 'Cold';

      const resolvedDealAmt = liveKhata.exists
        ? (liveKhata.agreedProjectCost > 0 ? liveKhata.agreedProjectCost : '')
        : (targetCustomer.dealAmount || followup?.dealAmount || targetCustomer.leadValue || '');

      const resolvedAdvAmt = liveKhata.exists
        ? (liveKhata.totalPaid > 0 ? liveKhata.totalPaid : '')
        : (targetCustomer.advanceAmount || followup?.advanceAmount || '');

      setForm({
        followupType: followup?.followupType || 'Telephonic',
        followupDate: todayStr,
        notes: '',
        nextFollowupDate: isInitClosed ? '—' : (followup?.nextFollowupDate && followup.nextFollowupDate !== '—' && followup.nextFollowupDate >= todayStr ? followup.nextFollowupDate : todayStr),
        preferredTime: isInitClosed ? '' : (followup?.preferredTime || '14:00'),
        leadStatus: initialLeadStatus,
        assignedToId: existingAssignedId,
        assignedTo: existingAssignedName,
        assignedUntilDate: existingUntilDate,
        dealAmount: resolvedDealAmt,
        advanceAmount: resolvedAdvAmt,
        paymentMethod: liveKhata.exists ? (liveKhata.latestPaymentMethod || 'UPI / GPay') : 'UPI / GPay'
      });
      setErrorMsg('');
    }
  }, [isOpen, customer, followup, currentUser]);

  // Keep Deal/Advance in sync live if Khata Ledger changes while modal is open or during background API sync
  useEffect(() => {
    if (!isOpen || !targetCustomer || typeof window === 'undefined') return;
    const syncFromLiveKhata = () => {
      const liveKhata = getClientLedgerSummary(targetCustomer);
      setKhataSummary(liveKhata);
      if (liveKhata.exists && !pricingEditedRef.current) {
        setForm((prev) => ({
          ...prev,
          dealAmount: liveKhata.agreedProjectCost > 0 ? liveKhata.agreedProjectCost : '',
          advanceAmount: liveKhata.totalPaid > 0 ? liveKhata.totalPaid : '',
          paymentMethod: liveKhata.latestPaymentMethod || prev.paymentMethod || 'UPI / GPay'
        }));
      }
    };
    window.addEventListener('crm_store_updated', syncFromLiveKhata);
    return () => window.removeEventListener('crm_store_updated', syncFromLiveKhata);
  }, [isOpen, targetLeadId, customerName, inquiryNo]);

  if (!isOpen || !mounted) return null;

  const handleClear = () => {
    pricingEditedRef.current = false;
    setEditingHistId(null);
    setForm({
      followupType: 'Telephonic',
      followupDate: todayStr,
      notes: '',
      nextFollowupDate: todayStr,
      preferredTime: '14:00',
      leadStatus: 'In-Process',
      assignedToId: defaultAssignedId,
      assignedTo: defaultAssignedName,
      assignedUntilDate: '',
      dealAmount: '',
      advanceAmount: '',
      paymentMethod: 'UPI / GPay'
    });
    setErrorMsg('');
  };

  const handleEditLastFollowup = (h) => {
    if (!h) return;
    pricingEditedRef.current = false;
    setEditingHistId(String(h.id || h._id || '__LAST__'));

    const rawStatus = h.leadStatus || h.status || targetCustomer?.leadStatus || followup?.leadStatus || 'Warm';
    const norm = String(rawStatus).toLowerCase();
    let normalizedStatus = 'Warm';
    if (norm.includes('done') || norm.includes('won')) normalizedStatus = 'Deal Done';
    else if (norm.includes('cancel') || norm.includes('lost')) normalizedStatus = 'Deal Cancelled';
    else if (norm.includes('cold')) normalizedStatus = 'Cold';
    else if (norm.includes('hot')) normalizedStatus = 'Hot';
    else if (norm.includes('prospect')) normalizedStatus = 'Prospect';

    const isClosedEntry = normalizedStatus === 'Deal Done' || normalizedStatus === 'Deal Cancelled' || normalizedStatus === 'Cold';

    const matchedEmp = selectEmployees.find(
      (emp) =>
        (h.assignedToId && String(emp._id || emp.id) === String(h.assignedToId)) ||
        (h.assignedToUsername && emp.username === h.assignedToUsername) ||
        (h.assignedTo && (emp.name || '').toLowerCase() === String(h.assignedTo).toLowerCase())
    );
    const resolvedAssignId = matchedEmp ? String(matchedEmp._id || matchedEmp.id) : (h.assignedToId || defaultAssignedId);
    const resolvedAssignName = matchedEmp ? (matchedEmp.name || matchedEmp.username) : (h.assignedTo || defaultAssignedName);

    const liveKhata = getClientLedgerSummary(targetCustomer);
    const dealVal = liveKhata.exists
      ? (liveKhata.agreedProjectCost > 0 ? liveKhata.agreedProjectCost : '')
      : (h.dealAmount || targetCustomer?.dealAmount || targetCustomer?.leadValue || '');
    const advVal = liveKhata.exists
      ? (liveKhata.totalPaid > 0 ? liveKhata.totalPaid : '')
      : (h.advanceAmount || targetCustomer?.advanceAmount || '');

    setForm({
      followupType: h.followupType || 'Telephonic',
      followupDate: h.followupDate || todayStr,
      notes: h.notes || h.meetingNotes || '',
      nextFollowupDate: isClosedEntry ? '—' : (h.nextFollowupDate && h.nextFollowupDate !== '—' ? h.nextFollowupDate : todayStr),
      preferredTime: isClosedEntry ? '' : (h.preferredTime || '14:00'),
      leadStatus: normalizedStatus,
      assignedToId: resolvedAssignId,
      assignedTo: resolvedAssignName,
      assignedUntilDate: targetCustomer?.assignedUntilDate || '',
      dealAmount: dealVal,
      advanceAmount: advVal,
      paymentMethod: liveKhata.exists ? (liveKhata.latestPaymentMethod || 'UPI / GPay') : 'UPI / GPay'
    });
    setErrorMsg('');
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!form.notes.trim()) {
      setErrorMsg('Meeting Notes & Discussion remarks are required');
      return;
    }

    const isDealDoneSelected = form.leadStatus === 'Deal Done';
    const parsedDealAmt = Number(form.dealAmount);
    const parsedAdvanceAmt = form.advanceAmount === '' || form.advanceAmount === undefined ? 0 : Number(form.advanceAmount);

    if (isDealDoneSelected) {
      if (!form.dealAmount || isNaN(parsedDealAmt) || parsedDealAmt <= 0) {
        setErrorMsg('Please enter Total Deal Amount (greater than ₹0) when marking Deal Done');
        return;
      }
      if (isNaN(parsedAdvanceAmt) || parsedAdvanceAmt < 0) {
        setErrorMsg('Advance Received amount cannot be negative');
        return;
      }
      if (parsedAdvanceAmt > parsedDealAmt) {
        setErrorMsg('Advance Received cannot exceed Total Deal Amount');
        return;
      }
    }

    setIsSubmitting(true);
    // Find the selected employee — match by _id, id, username, or name
    const assignedEmp = selectEmployees.find(
      (emp) =>
        String(emp._id || emp.id) === String(form.assignedToId) ||
        (emp.username && emp.username === form.assignedToId) ||
        (emp.name && emp.name === form.assignedToId)
    );
    const assignedName = assignedEmp ? (assignedEmp.name || assignedEmp.username) : form.assignedTo || defaultAssignedName;
    // Store BOTH the real backend ID (if available) and the name/username for reliable matching
    const assignedId = assignedEmp ? String(assignedEmp._id || assignedEmp.id || '') : form.assignedToId;
    const assignedUsername = assignedEmp ? (assignedEmp.username || '') : '';

    const isColdOrClosed = form.leadStatus === 'Cold' || form.leadStatus === 'Deal Cancelled' || form.leadStatus === 'Deal Done' || form.leadStatus === 'Closed';

    if (!isColdOrClosed && !editingHistId && form.nextFollowupDate && form.nextFollowupDate < todayStr) {
      setIsSubmitting(false);
      setErrorMsg('Next follow-up date cannot be in the past. Please select today or a future date.');
      return;
    }

    const payload = {
      _id: (followup?._id && !String(followup._id).startsWith('fup-')) ? followup._id : undefined,
      leadId: targetLeadId || `lead-${Date.now()}`,
      inquiryNo: inquiryNo,
      customerName: customerName,
      company: (company && company !== 'Enterprise Account') ? company : (targetCustomer.company || targetCustomer.companyName || followup?.company || 'Enterprise Account'),
      phone: phone,
      followupType: form.followupType,
      followupDate: form.followupDate,
      nextFollowupDate: isColdOrClosed ? '—' : form.nextFollowupDate,
      preferredTime: isColdOrClosed ? '' : form.preferredTime,
      notes: form.notes,
      leadStatus: form.leadStatus,
      status: isColdOrClosed ? 'No FollowUp' : 'Active',
      ...(isDealDoneSelected ? {
        dealAmount: parsedDealAmt,
        advanceAmount: parsedAdvanceAmt,
        paymentMethod: form.paymentMethod || 'UPI / GPay',
        _explicitDealAmountsEdited: (
          parsedDealAmt !== (Number(khataSummary.agreedProjectCost) || 0) ||
          parsedAdvanceAmt !== (Number(khataSummary.totalPaid) || 0)
        )
      } : {}),
      assignedTo: assignedName,
      assignedToId: assignedId,
      assignedToUsername: assignedUsername,
      assignedUntilDate: form.assignedUntilDate ? form.assignedUntilDate : null,
      originalAssignerId: currentUserId,
      originalAssignerName: currentUserName,
      createdBy: currentUserName,
      createdById: currentUserId,
      ...(editingHistId ? { editingHistId } : {})
    };

    const savedRecord = editingHistId
      ? updateCustomerLastFollowup(payload, currentUser)
      : addCustomerFollowup(payload, currentUser);
    setIsSubmitting(false);

    // Refresh local history
    const updatedHistory = getCustomerFollowupHistory(
      targetLeadId,
      customerName,
      inquiryNo
    );
    setHistory(updatedHistory);
    handleClear();
    onSaved(savedRecord);
  };

  const FOLLOWUP_TYPES = [
    { value: 'Telephonic', label: 'Telephonic', icon: Phone },
    { value: 'WhatsApp', label: 'WhatsApp', icon: MessageSquare },
    { value: 'Email', label: 'Email', icon: Mail },
    { value: 'In-Person Meeting', label: 'In-Person Meeting', icon: Handshake },
    { value: 'Online Demo', label: 'Online Demo', icon: Video }
  ];

  const LEAD_STATUSES = [
    { value: 'Hot', label: 'Hot Lead', icon: Flame, color: '#EF4444' },
    { value: 'Warm', label: 'Warm Lead', icon: Zap, color: '#F59E0B' },
    { value: 'Prospect', label: 'Prospect', icon: Lightbulb, color: '#8B5CF6' },
    { value: 'Cold', label: 'Cold Lead (Archive)', icon: Snowflake, color: '#64748B' },
    { value: 'Deal Done', label: 'Deal Done (Won)', icon: CheckCircle2, color: '#10B981' },

  ];

  return createPortal(
    <div className="mfu-backdrop">
      <div className="mfu-card animate-scale-up">

        {/* ══ HEADER ══════════════════════════════════════════ */}
        <div className="mfu-header">
          <div className="mfu-header-left">
            <div className="mfu-hdr-icon">
              <PhoneCall size={22} />
            </div>
            <div>
              <div className="mfu-hdr-badges">
                <span className="mfu-badge-pro"><Sparkles size={11} /> TELECALLER CRM</span>
                <span className="mfu-badge-inquiry">{displayInquiryNo}</span>
              </div>
              <h2 className="mfu-hdr-title">Manage TeleCaller External FollowUp</h2>
              <p className="mfu-hdr-sub">Record call outcomes, schedule next actions, and trace communication logs</p>
            </div>
          </div>

          <button onClick={onClose} className="mfu-close-btn" type="button" title="Close modal">
            <X size={20} />
          </button>
        </div>

        {/* ══ DUAL COLUMN CONTENT ═════════════════════════════ */}
        <div className="mfu-body">

          {/* ── LEFT COLUMN: LOG FOLLOW-UP FORM ─────────────── */}
          <div className="mfu-col-left">
            <div className="mfu-sec-title" style={{ justifyContent: 'space-between' }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
                {editingHistId ? <Edit2 size={15} className="mfu-sec-ico" /> : <Plus size={16} className="mfu-sec-ico" />}
                <span>{editingHistId ? 'Edit Last Follow-Up Interaction' : 'Log New Interaction'}</span>
              </span>
              {editingHistId && (
                <button
                  type="button"
                  onClick={handleClear}
                  className="mfu-cancel-edit-pill"
                >
                  <X size={12} /> Cancel Edit
                </button>
              )}
            </div>

            {errorMsg && (
              <div className="mfu-err-banner">
                <AlertCircle size={15} />
                <span>{errorMsg}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="mfu-form">

              {/* FOLLOWUP TYPE & DATE */}
              <div className="mfu-grid-2">
                <div className="mfu-field">
                  <label className="mfu-label">
                    <span>Followup Type</span>
                    <span className="mfu-req">*</span>
                  </label>
                  <div className="mfu-input-wrap">
                    <SelectWithOther
                      value={form.followupType}
                      onChange={(e) => setForm({ ...form, followupType: e.target.value })}
                      inputClassName="mfu-select"
                      name="followupType"
                    >
                      {FOLLOWUP_TYPES.map((t) => (
                        <option key={t.value} value={t.value}>
                          {t.label}
                        </option>
                      ))}
                    </SelectWithOther>
                  </div>
                </div>

                <div className="mfu-field">
                  <label className="mfu-label">
                    <span>FollowUp Date</span>
                    <span className="mfu-req">*</span>
                  </label>
                  <div className="mfu-input-wrap">
                    <DateInputDMY
                      required
                      value={form.followupDate}
                      onChange={(e) => setForm({ ...form, followupDate: e.target.value })}
                      className="mfu-input"
                    />
                  </div>
                </div>
              </div>

              {/* MEETING NOTES */}
              <div className="mfu-field">
                <div className="mfu-label-row">
                  <label className="mfu-label">
                    <span>Meeting Notes & Discussion</span>
                    <span className="mfu-req">*</span>
                  </label>
                  <span className="mfu-char-cnt">{form.notes.length}/500</span>
                </div>
                <textarea
                  rows={4}
                  maxLength={500}
                  required
                  placeholder="Maximum 500 Characters... Enter discussion highlights, customer feedback or quotation terms"
                  value={form.notes}
                  onChange={(e) => {
                    setForm({ ...form, notes: e.target.value });
                    if (errorMsg) setErrorMsg('');
                  }}
                  className="mfu-textarea"
                />
              </div>

              {/* NEXT FOLLOWUP & PREFERRED TIME */}
              {form.leadStatus === 'Cold' || form.leadStatus === 'Deal Cancelled' || form.leadStatus === 'Deal Done' ? (
                <div className="mfu-cold-notice-box animate-fade-in" style={{
                  background: form.leadStatus === 'Deal Done' ? '#ECFDF5' : form.leadStatus === 'Deal Cancelled' ? '#FEF2F2' : undefined,
                  borderColor: form.leadStatus === 'Deal Done' ? '#A7F3D0' : form.leadStatus === 'Deal Cancelled' ? '#FECACA' : undefined,
                  color: form.leadStatus === 'Deal Done' ? '#065F46' : form.leadStatus === 'Deal Cancelled' ? '#991B1B' : undefined
                }}>
                  {form.leadStatus === 'Deal Done' ? (
                    <CheckCircle2 size={16} className="mfu-notice-ico" style={{ color: '#10B981' }} />
                  ) : form.leadStatus === 'Deal Cancelled' ? (
                    <XCircle size={16} className="mfu-notice-ico" style={{ color: '#EF4444' }} />
                  ) : (
                    <AlertCircle size={16} className="mfu-notice-ico" />
                  )}
                  <span>
                    <strong>{form.leadStatus === 'Deal Done' ? 'Deal Won / Closed' : `${form.leadStatus} Lead`}:</strong>{' '}
                    {form.leadStatus === 'Deal Done'
                      ? 'Deal is closed and won! No further follow-up is scheduled.'
                      : 'Next Follow-Up date is disabled for closed/cold leads. This customer will be safely archived in Customer Directory.'}
                  </span>
                </div>
              ) : (
                <div className="mfu-grid-2">
                  <div className="mfu-field">
                    <label className="mfu-label">
                      <span>Next Followup Date</span>
                      <span className="mfu-req">*</span>
                    </label>
                    <div className="mfu-input-wrap">
                      <DateInputDMY
                        required
                        min={todayStr}
                        value={form.nextFollowupDate}
                        onChange={(e) => {
                          setForm({ ...form, nextFollowupDate: e.target.value });
                          if (errorMsg) setErrorMsg('');
                        }}
                        className="mfu-input"
                      />
                    </div>
                  </div>

                    <div className="mfu-field">
                      <label className="mfu-label">
                        <span>Preferred Time</span>
                      </label>
                      <div className="mfu-input-wrap">
                        <input
                          type="time"
                          value={form.preferredTime}
                          onChange={(e) => setForm({ ...form, preferredTime: e.target.value })}
                          className="mfu-input"
                        />
                      </div>
                    </div>
                  </div>
                )}

              {/* DEAL DONE PRICING: TOTAL DEAL AMOUNT & ADVANCE RECEIVED */}
              {form.leadStatus === 'Deal Done' && (() => {
                const dAmt = Number(form.dealAmount) || 0;
                const aAmt = Math.max(0, Number(form.advanceAmount) || 0);
                const remAmt = Math.max(0, dAmt - aAmt);

                return (
                  <div className="mfu-deal-pricing-box animate-fade-in">
                    <div className="mfu-dp-header">
                      <span className="mfu-dp-title">Deal Value &amp; Advance Payment (Auto-Sync to Ledger)</span>
                      <span className="mfu-dp-badge">Khata Sync</span>
                    </div>

                    <div className="mfu-grid-2">
                      <div className="mfu-field">
                        <label className="mfu-label">
                          <span>Total Deal Amount (₹)</span>
                          <span className="mfu-req">*</span>
                        </label>
                        <div className="mfu-dp-input-wrap">
                          <span className="mfu-dp-currency">₹</span>
                          <input
                            type="number"
                            min="1"
                            step="1"
                            required
                            placeholder="e.g. 50000"
                            value={form.dealAmount}
                            onChange={(e) => {
                              pricingEditedRef.current = true;
                              setForm({ ...form, dealAmount: e.target.value });
                              if (errorMsg) setErrorMsg('');
                            }}
                            className="mfu-input mfu-dp-input"
                          />
                        </div>
                      </div>

                      <div className="mfu-field">
                        <label className="mfu-label">
                          <span>
                            {khataSummary.exists && khataSummary.instalmentsCount > 1
                              ? `Total Paid in Khata (${khataSummary.instalmentsCount} parts)`
                              : 'Advance / Paid Received (₹)'}
                          </span>
                        </label>
                        <div className="mfu-dp-input-wrap">
                          <span className="mfu-dp-currency">₹</span>
                          <input
                            type="number"
                            min="0"
                            step="1"
                            readOnly={khataSummary.exists && khataSummary.instalmentsCount > 1}
                            placeholder="e.g. 10000 (0 if none)"
                            value={form.advanceAmount}
                            onChange={(e) => {
                              pricingEditedRef.current = true;
                              setForm({ ...form, advanceAmount: e.target.value });
                              if (errorMsg) setErrorMsg('');
                            }}
                            title={khataSummary.exists && khataSummary.instalmentsCount > 1
                              ? 'Multiple payment instalments exist in Khata. Edit instalments directly in Ledger.'
                              : undefined}
                            className="mfu-input mfu-dp-input"
                          />
                        </div>
                      </div>
                    </div>

                    <div className="mfu-dp-footer-row">
                      <div className="mfu-dp-summary-pills">
                        <span className="mfu-dp-pill deal">
                          Deal: ₹{dAmt.toLocaleString('en-IN')}
                        </span>
                        <span className="mfu-dp-pill adv">
                          Advance: ₹{aAmt.toLocaleString('en-IN')}
                        </span>
                        <span className={`mfu-dp-pill ${remAmt === 0 && dAmt > 0 ? 'settled' : 'due'}`}>
                          {remAmt === 0 && dAmt > 0
                            ? '✓ Fully Paid'
                            : `Balance Due: ₹${remAmt.toLocaleString('en-IN')}`}
                        </span>
                      </div>

                      {aAmt > 0 && (
                        <select
                          value={form.paymentMethod || 'UPI / GPay'}
                          onChange={(e) => setForm({ ...form, paymentMethod: e.target.value })}
                          className="mfu-dp-method-select"
                          title="Advance Payment Mode"
                        >
                          <option value="UPI / GPay">UPI / GPay</option>
                          <option value="Bank Transfer">Bank Transfer</option>
                          <option value="Cash">Cash</option>
                          <option value="Cheque">Cheque</option>
                          <option value="Card">Card</option>
                        </select>
                      )}
                    </div>
                  </div>
                );
              })()}

              {/* LEAD STATUS & ASSIGN TO */}
              <div className="mfu-grid-2">
                <div className="mfu-field">
                  <label className="mfu-label">Lead Status</label>
                  <CustomLeadStatusDropdown
                    value={form.leadStatus}
                    onChange={(newVal) => {
                      const isNowClosed = newVal === 'Deal Done' || newVal === 'Deal Cancelled' || newVal === 'Cold';
                      setForm({
                        ...form,
                        leadStatus: newVal,
                        nextFollowupDate: isNowClosed ? '—' : (form.nextFollowupDate === '—' ? todayStr : form.nextFollowupDate),
                        preferredTime: isNowClosed ? '' : (form.preferredTime || '14:00')
                      });
                    }}
                    statuses={LEAD_STATUSES}
                  />
                </div>

                <div className="mfu-field">
                  <label className="mfu-label">Assign Next Follow-Up To</label>
                  <div className="mfu-input-wrap">
                    <select
                      value={form.assignedToId}
                      onChange={(e) => {
                        const selectedEmp = selectEmployees.find((emp) => String(emp._id || emp.id) === String(e.target.value));
                        setForm({
                          ...form,
                          assignedToId: e.target.value,
                          assignedTo: selectedEmp ? selectedEmp.name : defaultAssignedName
                        });
                      }}
                      className="mfu-select"
                    >
                      {selectEmployees.map((emp) => {
                        const empId = String(emp._id || emp.id || '');
                        const isCurrent = empId === currentUserId ||
                          (emp.username && currentUser?.username && emp.username === currentUser.username) ||
                          (emp.name && emp.name === currentUserName);
                        return (
                          <option key={empId || emp.name} value={empId}>
                            {emp.name || emp.username} {isCurrent ? '(You)' : ''}
                          </option>
                        );
                      })}
                    </select>
                  </div>
                </div>
              </div>

              {/* TEMPORARY ASSIGNMENT EXPIRY DATE (Only visible when assigning to someone else) */}
              {(() => {
                const isSelfAssigned =
                  String(form.assignedToId) === String(currentUserId) ||
                  (currentUserOption && String(form.assignedToId) === String(currentUserOption._id || currentUserOption.id)) ||
                  (currentUser?.username && form.assignedTo?.toLowerCase() === currentUser.username.toLowerCase()) ||
                  (currentUser?.name && form.assignedTo?.toLowerCase() === currentUser.name.toLowerCase());

                if (isSelfAssigned) return null;

                return (
                  <div className="mfu-field" style={{ marginTop: '12px' }}>
                    <label className="mfu-label" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <Calendar size={13} style={{ color: '#8B5CF6' }} />
                      <span>Temporary Assignment Valid Until <span className="mfu-optional">(Optional Expiry Date)</span></span>
                    </label>
                    <div className="mfu-input-wrap">
                      <DateInputDMY
                        min={todayStr}
                        value={form.assignedUntilDate || ''}
                        onChange={(e) => setForm({ ...form, assignedUntilDate: e.target.value })}
                        className="mfu-input"
                      />
                    </div>
                    <span className="mfu-helper-text" style={{ fontSize: '0.74rem', color: '#64748B', marginTop: '4px', display: 'block' }}>
                      After this date, the follow-up automatically reverts back to your account.
                    </span>
                  </div>
                );
              })()}

              {/* ACTIONS */}
              <div className="mfu-form-actions">
                <button
                  type="button"
                  onClick={handleClear}
                  className="mfu-btn mfu-btn-clear"
                >
                  <RotateCcw size={15} />
                  <span>{editingHistId ? 'Cancel Edit' : 'Clear & Reset'}</span>
                </button>

                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="mfu-btn mfu-btn-save"
                >
                  <Save size={16} />
                  <span>{isSubmitting ? 'Saving...' : editingHistId ? 'Update Last Follow-Up' : 'Save Follow-Up'}</span>
                </button>
              </div>
            </form>
          </div>

          {/* ── RIGHT COLUMN: TIMELINE HISTORY ──────────────── */}
          <div className="mfu-col-right">
            {/* CLIENT SUMMARY CARD */}
            <div className="mfu-client-card">
              <div className="mfu-cc-hdr">
                <div className="mfu-cc-avatar">
                  {customerName
                    ? customerName
                      .split(' ')
                      .map((n) => n[0])
                      .join('')
                      .toUpperCase()
                      .slice(0, 2)
                    : 'CL'}
                </div>
                <div className="mfu-cc-info">
                  <h4 className="mfu-cc-name">{customerName}</h4>
                  <div className="mfu-cc-meta">
                    {company ? (
                      <>
                        <span className="mfu-cc-company-wrap">
                          <Building2 size={13} className="mfu-cc-company-ico" />
                          <span className="mfu-cc-company-name">{company}</span>
                        </span>
                        <span className="mfu-cc-sep">•</span>
                      </>
                    ) : null}
                    <span className="mfu-cc-phone-wrap">
                      <Phone size={13} className="mfu-cc-phone-ico" />
                      <span className="mfu-mono">{phone}</span>
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* TIMELINE LIST HEADER */}
            <div className="mfu-timeline-hdr">
              <History size={16} className="mfu-tl-ico" />
              <span>Follow-Up Interaction Timeline ({history.length})</span>
            </div>

            {/* TIMELINE STREAM */}
            <div className="mfu-timeline-stream">
              {history.length === 0 ? (
                <div className="mfu-tl-empty">
                  <History size={32} className="mfu-empty-ico" />
                  <p>No prior follow-up interaction history recorded for this customer.</p>
                  <span>Submit the form on the left to add the first follow-up note.</span>
                </div>
              ) : (
                history.map((h, index) => {
                  const FTypeIcon =
                    FOLLOWUP_TYPES.find((t) => t.value === h.followupType)?.icon || Phone;
                  const isLatestEntry = index === 0;
                  const isCurrentlyEditing = isLatestEntry && Boolean(editingHistId);

                  return (
                    <div key={h.id ? `${h.id}-${index}` : index} className="mfu-tl-item animate-fade-in">
                      <div className="mfu-tl-node">
                        <div className="mfu-tl-dot" />
                        {index !== history.length - 1 && <div className="mfu-tl-line" />}
                      </div>

                      <div className={`mfu-tl-card ${isCurrentlyEditing ? 'is-editing' : ''}`}>
                        <div className="mfu-tl-card-hdr">
                          <div className="mfu-tl-hdr-badges-left">
                            <div className="mfu-tl-type-badge">
                              <FTypeIcon size={12} />
                              <span>{h.followupType || 'Telephonic'}</span>
                            </div>

                            {(() => {
                              const rawStatus = h.leadStatus || h.status || targetCustomer?.leadStatus || targetCustomer?.status || 'Warm';
                              const stObj = LEAD_STATUSES.find(
                                (s) => s.value === rawStatus || s.value.toLowerCase() === String(rawStatus).toLowerCase()
                              ) || LEAD_STATUSES[1];
                              const StIcon = stObj.icon || Flame;

                              return (
                                <span className={`mfu-tl-status-badge st-${stObj.value.toLowerCase().replace(/\s+/g, '-')}`}>
                                  <StIcon size={12} className="status-svg-ico" />
                                  <span>{stObj.label.split('(')[0].trim()}</span>
                                </span>
                              );
                            })()}
                          </div>

                          <div className="mfu-tl-dates-row" style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                            <span className="mfu-tl-dt">
                              <Calendar size={11} /> {formatDateDMY(h.followupDate)}
                            </span>
                            {isLatestEntry && (
                              <button
                                type="button"
                                onClick={() => handleEditLastFollowup(h)}
                                className={`mfu-tl-edit-btn ${isCurrentlyEditing ? 'active' : ''}`}
                                title="Edit Last Follow-Up Entry"
                              >
                                <Edit2 size={11} />
                                <span>{isCurrentlyEditing ? 'Editing...' : 'Edit'}</span>
                              </button>
                            )}
                          </div>
                        </div>

                        <ExpandableNote
                          text={h.notes || h.meetingNotes}
                          maxChars={120}
                          className="mfu-tl-notes"
                        />

                        <div className="mfu-tl-footer-chips">
                          <div className="mfu-chip mfu-chip-logged" title={`Logged by ${h.createdBy || 'smit'}`}>
                            <User size={11} className="mfu-chip-ico" />
                            <span className="mfu-chip-lbl">Logged By:</span>
                            <span className="mfu-chip-val">{h.createdBy || 'smit'}</span>
                          </div>

                          {(() => {
                            const rawItemSt = String(h.leadStatus || h.status || '').toLowerCase();
                            const rawItemNotes = String(h.notes || '').toLowerCase();
                            const isItemWon = rawItemSt.includes('done') || rawItemSt.includes('won') || rawItemNotes.includes('deal closed') || rawItemNotes.includes('deal won') || rawItemNotes.includes('deal done');
                            const isItemCancelled = rawItemSt.includes('cancel') || rawItemSt.includes('lost');
                            const isItemCold = rawItemSt.includes('cold');
                            const isClosed = isItemWon || isItemCancelled || isItemCold || !h.nextFollowupDate || h.nextFollowupDate === '—';

                            if (isItemWon) {
                              const histDeal = (isLatestEntry && khataSummary.exists)
                                ? (khataSummary.agreedProjectCost || Number(h.dealAmount) || 0)
                                : (Number(h.dealAmount) || 0);
                              const histAdv = (isLatestEntry && khataSummary.exists)
                                ? khataSummary.totalPaid
                                : (Number(h.advanceAmount) || 0);
                              return (
                                <>
                                  <div className="mfu-chip mfu-chip-completed" style={{ background: '#ECFDF5', borderColor: '#A7F3D0', color: '#065F46', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                    <CheckCircle2 size={11} style={{ color: '#10B981' }} />
                                    <span className="mfu-chip-lbl">Status:</span>
                                    <span className="mfu-chip-val">Deal Won (No Follow-Up)</span>
                                  </div>
                                  {histDeal > 0 && (
                                    <div className="mfu-chip mfu-chip-deal-val">
                                      <span className="mfu-chip-lbl">Deal:</span>
                                      <span className="mfu-chip-val">
                                        ₹{histDeal.toLocaleString('en-IN')}
                                        {histAdv > 0 ? ` (Adv: ₹${histAdv.toLocaleString('en-IN')})` : ''}
                                      </span>
                                    </div>
                                  )}
                                </>
                              );
                            }

                            if (isItemCancelled) {
                              return (
                                <div className="mfu-chip mfu-chip-closed" style={{ background: '#FEF2F2', borderColor: '#FECACA', color: '#991B1B', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                  <XCircle size={11} style={{ color: '#EF4444' }} />
                                  <span className="mfu-chip-lbl">Status:</span>
                                  <span className="mfu-chip-val">Deal Lost (Cancelled)</span>
                                </div>
                              );
                            }

                            if (isItemCold) {
                              return (
                                <div className="mfu-chip mfu-chip-closed" style={{ background: '#F1F5F9', borderColor: '#CBD5E1', color: '#475569', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                  <Snowflake size={11} style={{ color: '#64748B' }} />
                                  <span className="mfu-chip-lbl">Status:</span>
                                  <span className="mfu-chip-val">Cold Lead (Archived)</span>
                                </div>
                              );
                            }

                            return (
                              <>
                                <div className="mfu-chip mfu-chip-next" title={`Next Followup Date: ${formatDateDMY(h.nextFollowupDate)}`}>
                                  <Clock size={11} className="mfu-chip-ico" />
                                  <span className="mfu-chip-lbl">Next Followup:</span>
                                  <span className="mfu-chip-val">{formatDateDMY(h.nextFollowupDate)}</span>
                                </div>

                                {h.assignedTo && (
                                  <div className="mfu-chip mfu-chip-assigned" title={`Next assigned to ${h.assignedTo}`}>
                                    <UserCheck size={11} className="mfu-chip-ico" />
                                    <span className="mfu-chip-lbl">Next Assigned To:</span>
                                    <span className="mfu-chip-val">{h.assignedTo}</span>
                                  </div>
                                )}
                              </>
                            );
                          })()}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}

function CustomLeadStatusDropdown({ value, onChange, statuses }) {
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = React.useRef(null);

  const selectedStatus = statuses.find((s) => s.value === value) || statuses[0];
  const SelectedIcon = selectedStatus.icon || Flame;

  useEffect(() => {
    function handleClickOutside(e) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target)) {
        setIsOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  return (
    <div className="custom-status-dropdown-container" ref={dropdownRef}>
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        className={`custom-status-trigger-btn st-${selectedStatus.value.toLowerCase().replace(/\s+/g, '-')}`}
      >
        <div className="trigger-label-wrap">
          <SelectedIcon size={15} className="status-svg-ico" />
          <span className="trigger-label">{selectedStatus.label}</span>
        </div>
        <ChevronDown size={14} className={`trigger-chevron ${isOpen ? 'open' : ''}`} />
      </button>

      {isOpen && (
        <div className="custom-status-popover animate-scale-up">
          {statuses.map((st) => {
            const isSelected = st.value === value;
            const StIcon = st.icon || Flame;

            return (
              <div
                key={st.value}
                onClick={() => {
                  onChange(st.value);
                  setIsOpen(false);
                }}
                className={`custom-status-option-item st-${st.value.toLowerCase().replace(/\s+/g, '-')} ${isSelected ? 'selected' : ''}`}
              >
                <div className="option-label-wrap">
                  <StIcon size={15} className="status-svg-ico" />
                  <span className="option-label">{st.label}</span>
                </div>
                {isSelected && <Check size={14} className="option-check" />}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
