import { customerService } from '../services/customer.service';
import { followupService } from '../services/followup.service';
import { taskService } from '../services/task.service';
import { ledgerService } from '../services/ledger.service';

// Local Storage Store for CRM Leads & Followups

const LEADS_KEY = 'sanmora_crm_leads_v1';
const FOLLOWUPS_KEY = 'sanmora_crm_followups_v1';
const ANNOUNCEMENTS_KEY = 'sanmora_crm_announcements_v1';

// DEFAULT_EMPLOYEES is ONLY used as fallback when backend API is unavailable.
// When backend returns real users, these are NOT added.
export const DEFAULT_EMPLOYEES = [
  { _id: 'default-admin', id: 'default-admin', name: 'Sanmora Main Admin', username: 'admin', role: { name: 'Super Admin' } }
];

/**
 * getCombinedEmployees:
 * - If backend returned real users (employees.length > 0), use ONLY them.
 * - Only add DEFAULT_EMPLOYEES entries when backend has NO users at all (offline/fallback mode).
 * - Always ensure currentUser is present in the list (passed separately if needed).
 */
export const getCombinedEmployees = (employees = []) => {
  // If backend gave us real users, return them directly — no fake data appended
  if (Array.isArray(employees) && employees.length > 0) {
    return [...employees];
  }
  // Fallback: backend offline or no users returned
  return [...DEFAULT_EMPLOYEES];
};

let _cachedLeads = null;
let _cachedFollowups = null;
let _cachedTasks = null;
let _cachedLedgerAccounts = null;
let _lastSyncTimestamp = 0;
const SYNC_COOLDOWN_MS = 6000;

let _storeDispatchTimer = null;
export const notifyStoreUpdated = (immediate = false) => {
  if (typeof window === 'undefined') return;
  if (immediate) {
    if (_storeDispatchTimer) {
      clearTimeout(_storeDispatchTimer);
      _storeDispatchTimer = null;
    }
    window.dispatchEvent(new Event('crm_store_updated'));
    return;
  }
  if (_storeDispatchTimer) clearTimeout(_storeDispatchTimer);
  _storeDispatchTimer = setTimeout(() => {
    window.dispatchEvent(new Event('crm_store_updated'));
    _storeDispatchTimer = null;
  }, 80);
};

export const clearCrmStoreCache = () => {
  _cachedLeads = null;
  _cachedFollowups = null;
  _cachedTasks = null;
  _cachedLedgerAccounts = null;
  _lastSyncTimestamp = 0;
};

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (!e.key || [LEADS_KEY, FOLLOWUPS_KEY, ANNOUNCEMENTS_KEY, 'crm_user', 'user', 'crm_token'].includes(e.key)) {
      clearCrmStoreCache();
      notifyStoreUpdated();
    }
  });
}

export const safeLocalStorageSet = (key, value) => {
  if (typeof window === 'undefined') return;
  try {
    const stringVal = typeof value === 'string' ? value : JSON.stringify(value);
    if (localStorage.getItem(key) === stringVal) {
      return;
    }
    localStorage.setItem(key, stringVal);
  } catch (e) {
    if (e.name === 'QuotaExceededError' || e.code === 22 || e.code === 1014) {
      console.warn(`[Storage Engine] Browser quota exceeded for key "${key}". Truncating older entries safely.`);
      try {
        if (Array.isArray(value)) {
          const trimmed = value.slice(0, 500);
          localStorage.setItem(key, JSON.stringify(trimmed));
        }
      } catch (innerErr) {
        // Retained safely in memory cache
      }
    }
  }
};

const PURGE_KEY = 'sanmora_crm_purged_v3';

const runAutoPurgeOnce = () => {
  if (typeof window !== 'undefined' && !localStorage.getItem(PURGE_KEY)) {
    safeLocalStorageSet(FOLLOWUPS_KEY, []);
    safeLocalStorageSet(LEADS_KEY, []);
    safeLocalStorageSet(PURGE_KEY, 'true');
    _cachedFollowups = [];
    _cachedLeads = [];
  }
};

export const getStoredLeads = () => {
  if (typeof window === 'undefined') return [];
  runAutoPurgeOnce();
  if (_cachedLeads !== null) return _cachedLeads;
  const stored = localStorage.getItem(LEADS_KEY);
  if (!stored) {
    localStorage.setItem(LEADS_KEY, JSON.stringify([]));
    _cachedLeads = [];
    return [];
  }
  try {
    const parsed = JSON.parse(stored);
    const cleaned = Array.isArray(parsed) ? parsed.filter(item => !['lead-1', 'lead-2', 'lead-3'].includes(item.id)) : [];
    if (Array.isArray(parsed) && cleaned.length !== parsed.length) {
      localStorage.setItem(LEADS_KEY, JSON.stringify(cleaned));
    }
    _cachedLeads = cleaned;
    return cleaned;
  } catch (e) {
    _cachedLeads = [];
    return [];
  }
};

export const getStoredFollowups = () => {
  if (typeof window === 'undefined') return [];
  runAutoPurgeOnce();
  if (_cachedFollowups !== null) return _cachedFollowups;
  const stored = localStorage.getItem(FOLLOWUPS_KEY);
  if (!stored) {
    localStorage.setItem(FOLLOWUPS_KEY, JSON.stringify([]));
    _cachedFollowups = [];
    return [];
  }
  try {
    const parsed = JSON.parse(stored);
    if (!Array.isArray(parsed)) {
      _cachedFollowups = [];
      return [];
    }

    // Filter dummy seeds and clean invalid test records
    const cleaned = parsed.filter(item => !['fup-1', 'fup-2', 'fup-3'].includes(item.id) && item.customerName !== 'Unnamed Lead');

    // CONSOLIDATION STEP: Group multiple separate entries for the same lead/customer into 1 thread
    const consolidatedMap = new Map();

    cleaned.forEach(item => {
      // Prioritize explicit unique leadId or MongoDB _id, then valid non-placeholder inquiryNo
      const rawInq = String(item.inquiryNo || '').trim();
      const isValidInq = rawInq && rawInq !== '#INQ-0000' && rawInq !== 'INQ-0000' && rawInq.toLowerCase() !== '#inq-0000';
      const cleanLeadId = String(item.leadId || '').trim();
      const isValidLeadId = cleanLeadId && !cleanLeadId.startsWith('lead-') && cleanLeadId !== 'null' && cleanLeadId !== 'undefined';
      const cleanMongoId = String(item._id || (item.id && !String(item.id).startsWith('fup-') ? item.id : '')).trim();

      const key = cleanMongoId
        ? `mongo_${cleanMongoId}`
        : (isValidLeadId
          ? `lead_${cleanLeadId}`
          : (isValidInq
            ? `inq_${rawInq.toLowerCase()}`
            : `id_${item.id || item._id || Math.random().toString(36).substring(2, 9)}`));

      if (!consolidatedMap.has(key)) {
        const initialHistory = Array.isArray(item.history) && item.history.length > 0 ? item.history : [{
          id: `hist-${item.id || Date.now()}-${Math.random().toString(36).substring(2, 9)}`,
          followupDate: item.followupDate || new Date().toISOString().split('T')[0],
          followupType: item.followupType || 'Telephonic',
          notes: item.notes || item.meetingNotes || 'Initial interaction',
          nextFollowupDate: item.nextFollowupDate || item.followupDate || '—',
          preferredTime: item.preferredTime || '',
          assignedTo: item.assignedTo || '',
          assignedToId: item.assignedToId || '',
          createdBy: item.createdBy || item.assignedTo || '',
          createdById: item.createdById || item.assignedToId || '',
          createdAt: item.createdAt || new Date().toISOString()
        }];

        const rawLeadStatus = String(item.leadStatus || '').toLowerCase();
        const isInactive = 
          rawLeadStatus.includes('cold') || 
          rawLeadStatus.includes('done') || 
          rawLeadStatus.includes('cancel') || 
          rawLeadStatus.includes('closed') ||
          item.status === 'No FollowUp';

        // Respect explicit user status! Never overwrite status by reading words inside notes!
        const effectiveLeadStatus = item.leadStatus || 'Warm';

        const finalId = item._id || item.id || (item.leadId ? `fup-${item.leadId}` : `fup-${Date.now()}`);

        consolidatedMap.set(key, {
          ...item,
          id: finalId,
          _id: item._id || (item.id && !String(item.id).startsWith('fup-') ? item.id : undefined),
          leadId: item.leadId || item.id,
          inquiryNo: item.inquiryNo || '',
          customerName: item.customerName || item.contactPerson || 'Unnamed Customer',
          phone: item.phone || item.primaryContact || '—',
          company: item.company || item.companyName || 'Enterprise Account',
          email: item.email || '',
          assignedTo: item.assignedTo || '',
          assignedToId: item.assignedToId || '',
          createdBy: item.createdBy || '',
          createdById: item.createdById || '',
          followupDate: item.followupDate || new Date().toISOString().split('T')[0],
          followupType: item.followupType || 'Telephonic',
          nextFollowupDate: isInactive ? '—' : (item.nextFollowupDate || item.followupDate || '—'),
          preferredTime: isInactive ? '' : (item.preferredTime || ''),
          notes: item.notes || '',
          leadStatus: effectiveLeadStatus,
          status: isInactive ? 'No FollowUp' : (item.status || 'Active'),
          closingReason: item.closingReason || '—',
          history: initialHistory
        });
      } else {
        const existing = consolidatedMap.get(key);
        
        // Merge history without duplicating identical entries
        if (Array.isArray(item.history) && item.history.length > 0) {
          item.history.forEach(h => {
            if (!existing.history.some(ex => ex.id === h.id || (ex.notes === h.notes && ex.followupDate === h.followupDate))) {
              existing.history.push(h);
            }
          });
        } else {
          const isAlreadyIn = existing.history.some(h => h.id === item.id || (h.notes === item.notes && h.followupDate === item.followupDate));
          if (!isAlreadyIn) {
            existing.history.push({
              id: `hist-${item.id || Date.now()}-${Math.random().toString(36).substring(2, 9)}`,
              followupDate: item.followupDate || new Date().toISOString().split('T')[0],
              followupType: item.followupType || 'Telephonic',
              notes: item.notes || item.meetingNotes || '',
              nextFollowupDate: item.nextFollowupDate || '—',
              preferredTime: item.preferredTime || '',
              assignedTo: item.assignedTo || existing.assignedTo || '',
              assignedToId: item.assignedToId || existing.assignedToId || '',
              createdBy: item.createdBy || item.assignedTo || '',
              createdById: item.createdById || item.assignedToId || '',
              createdAt: item.createdAt || new Date().toISOString()
            });
          }
        }

        // Update primary fields if item has newer followup date
        if (item.followupDate >= existing.followupDate) {
          existing.followupDate = item.followupDate;
          existing.followupType = item.followupType || existing.followupType;
          if (item.notes) existing.notes = item.notes;
          existing.nextFollowupDate = item.nextFollowupDate || existing.nextFollowupDate;
          if (item.leadStatus) existing.leadStatus = item.leadStatus;
          existing.assignedTo = item.assignedTo || existing.assignedTo;
          existing.assignedToId = item.assignedToId || existing.assignedToId;
          existing.status = item.status || existing.status;
          existing.closingReason = item.closingReason || existing.closingReason;
        }
      }
    });

    const consolidatedList = Array.from(consolidatedMap.values());

    // Sort history newest first inside each thread
    consolidatedList.forEach(t => {
      t.history.sort((a, b) => new Date(b.followupDate || b.createdAt || 0) - new Date(a.followupDate || a.createdAt || 0));
    });

    if (cleaned.length !== parsed.length || consolidatedList.length !== cleaned.length) {
      localStorage.setItem(FOLLOWUPS_KEY, JSON.stringify(consolidatedList));
    }

    _cachedFollowups = consolidatedList;
    return consolidatedList;
  } catch (e) {
    _cachedFollowups = [];
    return [];
  }
};

export const getNextInquiryNo = () => {
  const currentLeads = getStoredLeads();
  const currentFollowups = getStoredFollowups();

  let maxSeq = 0;

  const parseNum = (str) => {
    if (!str) return 0;
    const match = String(str).match(/(\d+)$/);
    if (!match) return 0;
    const val = parseInt(match[1], 10);
    return isNaN(val) ? 0 : val;
  };

  currentLeads.forEach(l => {
    const n = parseNum(l.inquiryNo);
    if (n > maxSeq) maxSeq = n;
  });

  currentFollowups.forEach(f => {
    const n = parseNum(f.inquiryNo);
    if (n > maxSeq) maxSeq = n;
  });

  const realCount = currentLeads.filter(l => !['lead-1', 'lead-2', 'lead-3'].includes(l.id)).length;
  const nextSeq = Math.max(maxSeq + 1, realCount + 1);
  const formatted = String(nextSeq).padStart(2, '0');
  return `JUL26-${formatted}`;
};

let _inFlightSyncPromise = null;

export const syncCrmStoreWithBackendApi = async (params = null, force = false) => {
  if (typeof window === 'undefined') return;
  const token = sessionStorage.getItem('crm_token') || sessionStorage.getItem('token') || localStorage.getItem('crm_token') || localStorage.getItem('token');
  if (!token) return;

  // Deduplicate concurrent calls: return existing promise if sync is already running
  if (_inFlightSyncPromise) {
    return _inFlightSyncPromise;
  }

  // Skip redundant full-DB syncs when switching routes rapidly within cooldown (unless forced by a mutation)
  if (!force && !params && _lastSyncTimestamp > 0 && (Date.now() - _lastSyncTimestamp) < SYNC_COOLDOWN_MS) {
    return;
  }

  _inFlightSyncPromise = (async () => {
    try {
      const [cRes, fRes, tRes, lRes] = await Promise.all([
        customerService.getAllCustomers(params).catch(() => null),
        followupService.getAllFollowups(params).catch(() => null),
        taskService.getAllTasks(params).catch(() => null),
        ledgerService.getAllLedgers().catch(() => null)
      ]);

      // Check if the current user running sync is an Admin
      let activeUser = null;
      try {
        const uStr = sessionStorage.getItem('crm_user') || localStorage.getItem('crm_user');
        if (uStr) activeUser = JSON.parse(uStr);
      } catch (e) {}

      const isAdmin = activeUser ? isAdminUser(activeUser) : false;

      // Helper: Deduplicate a follow-up list by unique identifiers (Mongo _id, unique leadId, verified inquiryNo)
      const deduplicateFollowupsList = (list) => {
        const map = new Map();
        for (const item of list) {
          const rawInq = String(item.inquiryNo || '').trim();
          const isValidInq = rawInq && rawInq !== '#INQ-0000' && rawInq !== 'INQ-0000' && rawInq.toLowerCase() !== '#inq-0000';
          const cleanLeadId = String(item.leadId || '').trim();
          const isValidLeadId = cleanLeadId && !cleanLeadId.startsWith('lead-') && cleanLeadId !== 'null' && cleanLeadId !== 'undefined';
          const cleanMongoId = String(item._id || (item.id && !String(item.id).startsWith('fup-') ? item.id : '')).trim();
          const cleanPhone = String(item.phone || '').replace(/\D/g, '');
          const hasValidPhone = cleanPhone.length === 10;

          const key = isValidInq
            ? `inq_${rawInq.toLowerCase()}`
            : (isValidLeadId
              ? `lead_${cleanLeadId}`
              : (cleanMongoId
                ? `mongo_${cleanMongoId}`
                : (hasValidPhone
                  ? `phone_${cleanPhone}_${String(item.customerName || '').toLowerCase().trim()}`
                  : `id_${item.id || item._id || Math.random().toString(36).substring(2, 9)}`)));

          if (!map.has(key)) {
            map.set(key, { ...item, _id: item._id || item.id, id: item._id || item.id });
          } else {
            const existing = map.get(key);
            // Retain authoritative backend ID if available
            if (item._id && (!existing._id || String(existing._id).startsWith('fup-'))) {
              existing._id = item._id;
              existing.id = item._id;
            }
            if (item.leadId && (!existing.leadId || String(existing.leadId).startsWith('lead-'))) {
              existing.leadId = item.leadId;
            }
            if (item.leadStatus && item.leadStatus !== 'Warm') {
              existing.leadStatus = item.leadStatus;
            }
            if (item.company && item.company !== 'Enterprise Account' && (!existing.company || existing.company === 'Enterprise Account')) {
              existing.company = item.company;
            }
            // Keep latest interaction fields if item is newer
            if (item.followupDate && (!existing.followupDate || item.followupDate >= existing.followupDate)) {
              if (item.notes) existing.notes = item.notes;
              if (item.nextFollowupDate) existing.nextFollowupDate = item.nextFollowupDate;
              if (item.status) existing.status = item.status;
              if (item.leadStatus) existing.leadStatus = item.leadStatus;
            }
            // Merge histories
            if (Array.isArray(item.history) && item.history.length > 0) {
              const combined = [...(item.history || []), ...(existing.history || [])];
              const hMap = new Map();
              for (const h of combined) {
                const hKey = h.id || h._id || `${h.followupDate}_${h.notes}`;
                if (!hMap.has(hKey)) hMap.set(hKey, h);
              }
              existing.history = Array.from(hMap.values());
            }
          }
        }
        return Array.from(map.values());
      };

      // 1. Leads / Customer Directory Sync
      if (cRes && cRes.success && Array.isArray(cRes.data)) {
        if (isAdmin) {
          _cachedLeads = cRes.data;
          safeLocalStorageSet(LEADS_KEY, cRes.data);
        } else {
          // Reconcile: only keep local leads that truly DO NOT exist in backend data
          const existing = getStoredLeads();
          const backendLeads = cRes.data;
          const pendingLocalLeads = existing.filter(l => {
            const isLocal = String(l.id || '').startsWith('lead-') && !l._id;
            if (!isLocal) return false;
            // Check if already represented in backendLeads
            const inBackend = backendLeads.some(b => 
              (b._id && (b._id === l._id || b._id === l.id)) ||
              (b.inquiryNo && l.inquiryNo && b.inquiryNo.trim().toLowerCase() === l.inquiryNo.trim().toLowerCase()) ||
              (b.phone && l.phone && b.phone.trim() === l.phone.trim())
            );
            return !inBackend;
          });
          const finalLeads = [...cRes.data, ...pendingLocalLeads];
          _cachedLeads = finalLeads;
          safeLocalStorageSet(LEADS_KEY, finalLeads);
        }
      }

      // 2. Followups Sync
      if (fRes && fRes.success && Array.isArray(fRes.data)) {
        if (isAdmin) {
          const deduplicated = deduplicateFollowupsList(fRes.data);
          _cachedFollowups = deduplicated;
          safeLocalStorageSet(FOLLOWUPS_KEY, deduplicated);
        } else {
          // Reconcile: only keep local followups that DO NOT already exist on backend
          const existing = getStoredFollowups();
          const backendFollowups = fRes.data;
          const pendingLocalFups = existing.filter(f => {
            const isLocal = String(f.id || '').startsWith('fup-') && !f._id;
            if (!isLocal) return false;
            // Check if already returned by backend
            const inBackend = backendFollowups.some(b => 
              (b._id && (b._id === f._id || b._id === f.id)) ||
              (b.inquiryNo && f.inquiryNo && b.inquiryNo.trim().toLowerCase() === f.inquiryNo.trim().toLowerCase()) ||
              (b.leadId && f.leadId && b.leadId === f.leadId) ||
              (b.phone && f.phone && b.phone.trim() === f.phone.trim() &&
               b.customerName && f.customerName && b.customerName.trim().toLowerCase() === f.customerName.trim().toLowerCase())
            );
            return !inBackend;
          });
          const combined = [...backendFollowups, ...pendingLocalFups];
          const finalFups = deduplicateFollowupsList(combined);
          _cachedFollowups = finalFups;
          safeLocalStorageSet(FOLLOWUPS_KEY, finalFups);
        }
      }

      // 3. Tasks Sync
      if (tRes && tRes.success && Array.isArray(tRes.data)) {
        if (isAdmin) {
          _cachedTasks = tRes.data;
          safeLocalStorageSet(TASKS_KEY, tRes.data);
        } else {
          const existing = getStoredTasks();
          const backendTasks = tRes.data;
          const pendingLocalTasks = existing.filter(t => {
            const isLocal = String(t.id || '').startsWith('task-') && !t._id;
            if (!isLocal) return false;
            const inBackend = backendTasks.some(b => (b._id && (b._id === t._id || b._id === t.id)) || (b.title && t.title && b.title.trim().toLowerCase() === t.title.trim().toLowerCase()));
            return !inBackend;
          });
          const finalTasks = [...tRes.data, ...pendingLocalTasks];
          _cachedTasks = finalTasks;
          safeLocalStorageSet(TASKS_KEY, finalTasks);
        }
      }

      // 4. Ledger Accounts Cloud Sync (Timestamp-aware merge so cloud updates always appear across devices)
      if (lRes && lRes.success && lRes.data && typeof lRes.data === 'object') {
        const localLedger = getStoredLedgerAccounts();
        const mergedLedger = { ...lRes.data };
        for (const key of Object.keys(localLedger)) {
          const localAcc = localLedger[key];
          const cloudAcc = mergedLedger[key];
          if (!cloudAcc) {
            mergedLedger[key] = localAcc;
          } else {
            const localTs = new Date(localAcc.updatedAt || 0).getTime();
            const cloudTs = new Date(cloudAcc.updatedAt || 0).getTime();
            if (localTs > cloudTs) {
              mergedLedger[key] = localAcc;
            }
          }
        }
        _cachedLedgerAccounts = mergedLedger;
        safeLocalStorageSet(LEDGER_KEY, mergedLedger);
      }

      if ((cRes && cRes.success) || (fRes && fRes.success) || (tRes && tRes.success) || (lRes && lRes.success)) {
        _lastSyncTimestamp = Date.now();
      }
      notifyStoreUpdated();
    } catch (err) {
      console.warn('[CRM Store Sync Warning]:', err.message);
    } finally {
      _inFlightSyncPromise = null;
    }
  })();

  return _inFlightSyncPromise;
};

export const saveLead = (leadData, currentUser = null) => {
  const currentLeads = getStoredLeads();
  const creatorName = currentUser?.name || currentUser?.username || leadData.createdBy || 'Staff';
  const creatorId = String(currentUser?.id || currentUser?._id || leadData.createdById || '');
  const leadId = leadData.id || `lead-${Date.now()}`;

  const newLead = {
    id: leadId,
    inquiryNo: leadData.inquiryNo || getNextInquiryNo(),
    ...leadData,
    contactPerson: leadData.contactPerson || leadData.customerName || '',
    customerName: leadData.customerName || leadData.contactPerson || '',
    company: leadData.company || leadData.companyName || 'Enterprise Account',
    phone: leadData.phone || leadData.primaryContact || '—',
    createdBy: creatorName,
    createdById: creatorId,
    assignedTo: leadData.assignedTo || creatorName,
    assignedToId: leadData.assignedToId || creatorId,
    status: leadData.leadStatus || leadData.status || 'warm',
    wasEverDealDone: isDealDoneRecord(leadData),
    createdAt: new Date().toISOString()
  };

  // Persist asynchronously to MongoDB database
  customerService.createCustomer(newLead).then(res => {
    if (res && res.success && res.data) {
      const realMongoId = String(res.data._id || res.data.id || '');
      if (realMongoId && realMongoId !== leadId) {
        const localLedger = getStoredLedgerAccounts();
        const staged = localLedger[leadId];
        if (staged) {
          delete localLedger[leadId];
          safeLocalStorageSet(LEDGER_KEY, localLedger);
          _cachedLedgerAccounts = localLedger;
          const advInst = Array.isArray(staged.instalments) ? staged.instalments[0] : null;
          syncDealDoneToLedger(realMongoId, {
            dealAmount: Number(staged.agreedProjectCost || newLead.dealAmount || 0),
            advanceAmount: advInst ? Number(advInst.amount || 0) : (Number(newLead.advanceAmount) || 0),
            followupDate: staged.contractDate || new Date().toISOString().split('T')[0],
            paymentMethod: advInst?.paymentMethod || 'UPI / GPay',
            projectName: staged.projectName,
            recordedBy: creatorName,
            recordedById: creatorId
          });
        }
      }
      syncCrmStoreWithBackendApi(null, true);
    }
  }).catch(e => console.warn('[MongoDB Customer Create Error]:', e.message));

  // Upsert Lead in local cache
  const existingIdx = currentLeads.findIndex(l => l.id === leadId || l.inquiryNo === newLead.inquiryNo);
  let updatedLeads;
  if (existingIdx >= 0) {
    updatedLeads = currentLeads.map((l, idx) => idx === existingIdx ? { ...l, ...newLead } : l);
  } else {
    updatedLeads = [newLead, ...currentLeads];
  }

  if (typeof window !== 'undefined') {
    safeLocalStorageSet(LEADS_KEY, updatedLeads);
    notifyStoreUpdated();
  }
  _cachedLeads = updatedLeads;

  // Create or sync follow-up thread locally (backend customerService.createCustomer handles MongoDB Followup creation)
  createOrUpdateFollowupThreadFromLead(newLead, currentUser, true);

  return newLead;
};

export const updateLead = (leadId, updatedData) => {
  const currentLeads = getStoredLeads();
  let targetLead = null;
  let effectiveUpdatePayload = updatedData;
  const updatedLeads = currentLeads.map((l) => {
    if (l.id === leadId || l._id === leadId) {
      const lockEver = Boolean(l.wasEverDealDone || updatedData.wasEverDealDone || isDealDoneRecord(l) || isDealDoneRecord(updatedData));
      effectiveUpdatePayload = lockEver ? { ...updatedData, wasEverDealDone: true } : updatedData;
      targetLead = { ...l, ...effectiveUpdatePayload, _isEditUpdate: true };
      return targetLead;
    }
    return l;
  });

  const mongoId = targetLead?._id || targetLead?.id || leadId;
  if (mongoId && !String(mongoId).startsWith('lead-')) {
    customerService.updateCustomer(mongoId, effectiveUpdatePayload).then(res => {
      if (res && res.success) syncCrmStoreWithBackendApi(null, true);
    }).catch(e => console.warn('[MongoDB Customer Update Error]:', e.message));
  }

  if (typeof window !== 'undefined') {
    safeLocalStorageSet(LEADS_KEY, updatedLeads);
    notifyStoreUpdated();
  }
  _cachedLeads = updatedLeads;

  if (targetLead) {
    createOrUpdateFollowupThreadFromLead(targetLead);
  }

  return updatedLeads;
};

export const transferLead = (leadId, targetEmployee, currentUser = null, transferNote = '') => {
  if (!leadId || !targetEmployee) return null;

  const targetId = String(targetEmployee._id || targetEmployee.id || '');
  const targetName = targetEmployee.name || targetEmployee.username || 'Employee';
  const senderName = currentUser?.name || currentUser?.username || 'Staff';
  const senderId = String(currentUser?.id || currentUser?._id || '');

  const currentLeads = getStoredLeads();
  let targetLead = null;

  const updatedLeads = currentLeads.map((l) => {
    if (l.id === leadId || l._id === leadId) {
      const prevOwnerName = l.assignedTo || l.createdBy || senderName;
      const prevOwnerId = l.assignedToId || l.createdById || senderId;

      targetLead = {
        ...l,
        assignedTo: targetName,
        assignedToId: targetId,
        createdBy: targetName,
        createdById: targetId,
        originalAssignerName: targetName,
        originalAssignerId: targetId,
        isTransferredLead: true,
        transferredFrom: prevOwnerName,
        transferredFromId: prevOwnerId,
        transferSplit: {
          person1Id: prevOwnerId,
          person1Name: prevOwnerName,
          person2Id: targetId,
          person2Name: targetName,
          splitPct: 50
        }
      };
      return targetLead;
    }
    return l;
  });

  _cachedLeads = updatedLeads;
  if (typeof window !== 'undefined') {
    safeLocalStorageSet(LEADS_KEY, updatedLeads);
  }

  // Also update associated followups in local store
  const currentFollowups = getStoredFollowups();
  const todayStr = new Date().toISOString().split('T')[0];

  const updatedFollowups = currentFollowups.map((f) => {
    const rawTargetInq = String(targetLead?.inquiryNo || '').trim();
    const isValidTargetInq = rawTargetInq && rawTargetInq !== '#INQ-0000' && rawTargetInq !== 'INQ-0000' && rawTargetInq.toLowerCase() !== '#inq-0000';
    const isTarget =
      (targetLead && ((f.leadId && (f.leadId === targetLead.id || f.leadId === targetLead._id)) || (isValidTargetInq && f.inquiryNo === targetLead.inquiryNo))) ||
      f.id === leadId || f.leadId === leadId || f._id === leadId;

    if (isTarget) {
      const prevOwnerName = f.assignedTo || f.createdBy || senderName;
      const prevOwnerId = f.assignedToId || f.createdById || senderId;

      const history = Array.isArray(f.history) ? [...f.history] : [];
      history.unshift({
        id: `hist-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`,
        followupDate: todayStr,
        followupType: 'System Transfer',
        notes: transferNote || `Lead transferred from ${senderName} to ${targetName}`,
        nextFollowupDate: f.nextFollowupDate || todayStr,
        preferredTime: f.preferredTime || '',
        assignedTo: targetName,
        assignedToId: targetId,
        createdBy: senderName,
        createdById: senderId,
        createdAt: new Date().toISOString()
      });

      return {
        ...f,
        assignedTo: targetName,
        assignedToId: targetId,
        createdBy: targetName,
        createdById: targetId,
        originalAssignerName: targetName,
        originalAssignerId: targetId,
        isTransferredLead: true,
        transferredFrom: prevOwnerName,
        transferredFromId: prevOwnerId,
        transferSplit: {
          person1Id: prevOwnerId,
          person1Name: prevOwnerName,
          person2Id: targetId,
          person2Name: targetName,
          splitPct: 50
        },
        history
      };
    }
    return f;
  });

  _cachedFollowups = updatedFollowups;
  if (typeof window !== 'undefined') {
    safeLocalStorageSet(FOLLOWUPS_KEY, updatedFollowups);
    notifyStoreUpdated();
  }

  // Persist to MongoDB backend
  const mongoId = targetLead?._id || targetLead?.id || leadId;
  if (mongoId && !String(mongoId).startsWith('lead-')) {
    customerService.transferCustomer(mongoId, {
      targetEmployeeId: targetId,
      targetEmployeeName: targetName,
      transferNote: transferNote
    }).then(res => {
      if (res && res.success) syncCrmStoreWithBackendApi(null, true);
    }).catch(e => console.warn('[MongoDB Customer Transfer Sync Error]:', e.message));
  }

  return targetLead;
};

export const bulkTransferLeads = (leadIds = [], targetEmployee, currentUser = null, transferNote = '') => {
  if (!Array.isArray(leadIds) || leadIds.length === 0 || !targetEmployee) return null;

  const targetId = String(targetEmployee._id || targetEmployee.id || '');
  const targetName = targetEmployee.name || targetEmployee.username || 'Employee';
  const senderName = currentUser?.name || currentUser?.username || 'Staff';
  const senderId = String(currentUser?.id || currentUser?._id || '');

  const idSet = new Set(leadIds.map(id => String(id)));
  const currentLeads = getStoredLeads();
  const matchedLeads = [];

  const updatedLeads = currentLeads.map((l) => {
    const lId = String(l.id || l._id || '');
    if (idSet.has(lId) || idSet.has(String(l.id)) || idSet.has(String(l._id))) {
      const prevOwnerName = l.assignedTo || l.createdBy || senderName;
      const prevOwnerId = l.assignedToId || l.createdById || senderId;

      const updated = {
        ...l,
        assignedTo: targetName,
        assignedToId: targetId,
        createdBy: targetName,
        createdById: targetId,
        originalAssignerName: targetName,
        originalAssignerId: targetId,
        isTransferredLead: true,
        transferredFrom: prevOwnerName,
        transferredFromId: prevOwnerId,
        transferSplit: {
          person1Id: prevOwnerId,
          person1Name: prevOwnerName,
          person2Id: targetId,
          person2Name: targetName,
          splitPct: 50
        }
      };
      matchedLeads.push(updated);
      return updated;
    }
    return l;
  });

  _cachedLeads = updatedLeads;
  if (typeof window !== 'undefined') {
    safeLocalStorageSet(LEADS_KEY, updatedLeads);
  }

  // Also update associated followups in local store
  const currentFollowups = getStoredFollowups();
  const todayStr = new Date().toISOString().split('T')[0];

  const matchedInquiryNos = new Set(
    matchedLeads
      .map(l => String(l.inquiryNo || '').trim())
      .filter(n => n && n !== '#INQ-0000' && n !== 'INQ-0000' && n.toLowerCase() !== '#inq-0000')
  );

  const updatedFollowups = currentFollowups.map((f) => {
    const fLeadId = String(f.leadId || f.id || '');
    const fInquiry = String(f.inquiryNo || '').trim();

    if (idSet.has(fLeadId) || (fInquiry && matchedInquiryNos.has(fInquiry))) {
      const prevOwnerName = f.assignedTo || f.createdBy || senderName;
      const prevOwnerId = f.assignedToId || f.createdById || senderId;

      const history = Array.isArray(f.history) ? [...f.history] : [];
      history.unshift({
        id: `hist-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`,
        followupDate: todayStr,
        followupType: 'Bulk Transfer',
        notes: transferNote || `Bulk lead transferred from ${senderName} to ${targetName}`,
        nextFollowupDate: f.nextFollowupDate || todayStr,
        preferredTime: f.preferredTime || '',
        assignedTo: targetName,
        assignedToId: targetId,
        createdBy: senderName,
        createdById: senderId,
        createdAt: new Date().toISOString()
      });

      return {
        ...f,
        assignedTo: targetName,
        assignedToId: targetId,
        createdBy: targetName,
        createdById: targetId,
        originalAssignerName: targetName,
        originalAssignerId: targetId,
        isTransferredLead: true,
        transferredFrom: prevOwnerName,
        transferredFromId: prevOwnerId,
        transferSplit: {
          person1Id: prevOwnerId,
          person1Name: prevOwnerName,
          person2Id: targetId,
          person2Name: targetName,
          splitPct: 50
        },
        history
      };
    }
    return f;
  });

  _cachedFollowups = updatedFollowups;
  if (typeof window !== 'undefined') {
    safeLocalStorageSet(FOLLOWUPS_KEY, updatedFollowups);
    notifyStoreUpdated();
  }

  // Persist to MongoDB backend
  customerService.bulkTransferCustomers({
    leadIds: leadIds,
    targetEmployeeId: targetId,
    targetEmployeeName: targetName,
    transferNote: transferNote
  }).then(res => {
    if (res && res.success) syncCrmStoreWithBackendApi(null, true);
  }).catch(e => console.warn('[MongoDB Bulk Customer Transfer Sync Error]:', e.message));

  return matchedLeads;
};

// ── 50/50 SHARED DEAL REVENUE ATTRIBUTION HELPER ──
export const getDealRevenueSplit = (leadOrCustomer, totalAmount = 0) => {
  if (!leadOrCustomer) {
    return { isSplit: false, totalAmount: 0, person1: null, person2: null };
  }
  const amt = Number(totalAmount) || Number(leadOrCustomer.leadValue) || 0;

  let p1Name = leadOrCustomer.transferSplit?.person1Name || leadOrCustomer.transferredFrom;
  let p1Id = leadOrCustomer.transferSplit?.person1Id || leadOrCustomer.transferredFromId;

  let p2Name = leadOrCustomer.transferSplit?.person2Name || leadOrCustomer.assignedTo;
  let p2Id = leadOrCustomer.transferSplit?.person2Id || leadOrCustomer.assignedToId;

  // Fallback 1: check originalAssigner
  if (!p1Name && leadOrCustomer.originalAssignerName && p2Name && leadOrCustomer.originalAssignerName.toLowerCase().trim() !== p2Name.toLowerCase().trim()) {
    p1Name = leadOrCustomer.originalAssignerName;
    p1Id = leadOrCustomer.originalAssignerId;
  }

  // Fallback 2: check history array for transfer entries
  if (!p1Name && Array.isArray(leadOrCustomer.history)) {
    const transferEntry = leadOrCustomer.history.find(h => 
      h.followupType === 'System Transfer' || 
      h.followupType === 'Bulk Transfer' ||
      (h.notes && h.notes.toLowerCase().includes('transferred from'))
    );
    if (transferEntry) {
      p1Name = transferEntry.createdBy || transferEntry.originalAssignerName;
      p1Id = transferEntry.createdById;
      p2Name = transferEntry.assignedTo || p2Name;
      p2Id = transferEntry.assignedToId || p2Id;
    }
  }

  // Fallback 3: check if customer has a linked follow-up with transfer history
  if (!p1Name && (leadOrCustomer.id || leadOrCustomer._id || leadOrCustomer.inquiryNo || leadOrCustomer.customerName || leadOrCustomer.phone)) {
    try {
      const followups = _cachedFollowups || getStoredFollowups();
      const matchedFup = followups.find(f => 
        (leadOrCustomer.id && (f.leadId === leadOrCustomer.id || f.id === leadOrCustomer.id || f.leadId === `lead-${leadOrCustomer.id}`)) ||
        (leadOrCustomer._id && (f.leadId === String(leadOrCustomer._id) || f.leadId === `lead-${leadOrCustomer._id}`)) ||
        (leadOrCustomer.inquiryNo && f.inquiryNo && f.inquiryNo === leadOrCustomer.inquiryNo) ||
        (leadOrCustomer.customerName && f.customerName && f.customerName.toLowerCase().trim() === leadOrCustomer.customerName.toLowerCase().trim()) ||
        (leadOrCustomer.phone && f.phone && f.phone.replace(/\D/g, '') && f.phone.replace(/\D/g, '') === String(leadOrCustomer.phone).replace(/\D/g, ''))
      );
      if (matchedFup) {
        if (matchedFup.transferSplit?.person1Name || matchedFup.transferredFrom) {
          p1Name = matchedFup.transferSplit?.person1Name || matchedFup.transferredFrom;
          p1Id = matchedFup.transferSplit?.person1Id || matchedFup.transferredFromId;
          p2Name = matchedFup.transferSplit?.person2Name || matchedFup.assignedTo || p2Name;
          p2Id = matchedFup.transferSplit?.person2Id || matchedFup.assignedToId || p2Id;
        } else if (Array.isArray(matchedFup.history)) {
          const histTransfer = matchedFup.history.find(h =>
            h.followupType === 'System Transfer' ||
            h.followupType === 'Bulk Transfer' ||
            (h.notes && h.notes.toLowerCase().includes('transferred')) ||
            (h.createdBy && h.assignedTo && h.createdBy.toLowerCase().trim() !== h.assignedTo.toLowerCase().trim())
          );
          if (histTransfer) {
            p1Name = histTransfer.createdBy || histTransfer.originalAssignerName;
            p1Id = histTransfer.createdById;
            p2Name = histTransfer.assignedTo || p2Name;
            p2Id = histTransfer.assignedToId || p2Id;
          }
        }
      }
    } catch (e) {}
  }

  // Fallback 4: check if leadOrCustomer has different createdBy and assignedTo (like "assign deal")
  if (!p1Name && leadOrCustomer.createdBy && p2Name) {
    const cName = (typeof leadOrCustomer.createdBy === 'string' ? leadOrCustomer.createdBy : leadOrCustomer.createdBy?.name || '').trim();
    const cId = String(leadOrCustomer.createdById || leadOrCustomer.createdBy?._id || '').trim();
    const cNameLower = cName.toLowerCase();
    if (
      cNameLower &&
      cNameLower !== p2Name.toLowerCase().trim() &&
      !cNameLower.includes('admin') &&
      !cNameLower.includes('system')
    ) {
      p1Name = cName;
      p1Id = cId;
    }
  }

  const isDifferent = Boolean(
    p1Name && p2Name &&
    p1Name.toLowerCase().trim() !== p2Name.toLowerCase().trim()
  );

  if (isDifferent) {
    const half = Math.round(amt * 0.5);
    return {
      isSplit: true,
      totalAmount: amt,
      person1: { id: p1Id || '', name: p1Name, pct: 50, amount: half },
      person2: { id: p2Id || '', name: p2Name, pct: 50, amount: amt - half }
    };
  }

  return {
    isSplit: false,
    totalAmount: amt,
    person1: { id: p2Id || p1Id || '', name: p2Name || p1Name || 'Executive', pct: 100, amount: amt },
    person2: null
  };
};

const isDealDoneStatusText = (statusVal = '', closingReason = '') => {
  const combined = `${String(statusVal || '')} ${String(closingReason || '')}`.toLowerCase().trim();
  if (!combined || combined.includes('cancel') || combined.includes('lost')) {
    return false;
  }
  return (
    combined === 'deal done' ||
    combined === 'deal_done' ||
    combined === 'dealdone' ||
    combined === 'won' ||
    combined === 'deal won' ||
    combined === 'converted' ||
    combined.includes('deal done') ||
    combined.includes('deal won')
  );
};

export const isDealDoneRecord = (record, extraRecord = null) => {
  const candidates = [record, extraRecord].filter(Boolean);
  for (const item of candidates) {
    if (
      item.wasEverDealDone === true ||
      isDealDoneStatusText(item.status, item.closingReason) ||
      isDealDoneStatusText(item.leadStatus, item.closingReason) ||
      Number(item.dealAmount) > 0 ||
      (Array.isArray(item.history) && item.history.some(h => h && (isDealDoneStatusText(h.leadStatus, '') || Number(h.dealAmount) > 0)))
    ) {
      return true;
    }
  }
  return false;
};

export const isDealDoneProtectedRecord = (record, extraRecord = null) => {
  if (!record) return false;
  if (isDealDoneRecord(record, extraRecord)) return true;

  const summary = getClientLedgerSummary(record);
  if (summary && summary.exists && (summary.agreedProjectCost > 0 || summary.instalmentsCount > 0)) {
    return true;
  }

  const rawId = String(record.leadId || record._id || record.id || '').replace(/^lead-/, '').trim();
  const rawInq = String(record.inquiryNo || '').trim().toLowerCase();
  const isValidInq = rawInq && rawInq !== '#inq-0000' && rawInq !== 'inq-0000';

  const matchingLead = getStoredLeads().find((l) => {
    const lIds = [String(l._id || ''), String(l.id || '')].filter(Boolean);
    if (rawId && lIds.includes(rawId)) return true;
    if (isValidInq && l.inquiryNo && String(l.inquiryNo).trim().toLowerCase() === rawInq) return true;
    return false;
  });
  if (matchingLead && isDealDoneRecord(matchingLead)) return true;

  const matchingFup = getStoredFollowups().find((f) => {
    const fIds = [String(f.leadId || '').replace(/^lead-/, ''), String(f._id || ''), String(f.id || '')].filter(Boolean);
    if (rawId && fIds.includes(rawId)) return true;
    if (isValidInq && f.inquiryNo && String(f.inquiryNo).trim().toLowerCase() === rawInq) return true;
    return false;
  });
  if (matchingFup && isDealDoneRecord(matchingFup)) return true;

  return false;
};

export const deleteLead = (leadId) => {
  const currentLeads = getStoredLeads();
  const targetLead = currentLeads.find(l => l.id === leadId || l._id === leadId);
  if (targetLead && isDealDoneProtectedRecord(targetLead)) {
    console.warn('[Protected Deal]: Deletion blocked for Deal Done customer:', targetLead.customerName || leadId);
    return currentLeads;
  }
  const updatedLeads = currentLeads.filter((l) => l.id !== leadId && l._id !== leadId);

  const mongoId = targetLead?._id || targetLead?.id || leadId;
  if (mongoId && !String(mongoId).startsWith('lead-')) {
    customerService.deleteCustomer(mongoId).then(res => {
      if (res && res.success) syncCrmStoreWithBackendApi(null, true);
    }).catch(e => console.warn('[MongoDB Customer Delete Error]:', e.message));
  }

  if (typeof window !== 'undefined') {
    localStorage.setItem(LEADS_KEY, JSON.stringify(updatedLeads));
  }
  _cachedLeads = updatedLeads;

  // Sync deletion in followups - purge all matching follow-up records completely!
  if (targetLead) {
    deleteFollowupThreadByLeadId(
      targetLead.id || targetLead._id,
      targetLead.inquiryNo || '',
      targetLead.phone || targetLead.primaryContact || '',
      targetLead.customerName || targetLead.contactPerson || targetLead.name || ''
    );
  } else {
    deleteFollowupThreadByLeadId(leadId);
  }

  if (typeof window !== 'undefined') {
    notifyStoreUpdated();
  }

  return updatedLeads;
};

export const createOrUpdateFollowupThreadFromLead = (lead, currentUser = null, isFromSaveLead = false) => {
  const currentFollowups = getStoredFollowups();
  const todayStr = new Date().toISOString().split('T')[0];

  const creatorName = currentUser?.name || currentUser?.username || lead.createdBy || lead.assignedTo || 'Staff';
  const creatorId = String(currentUser?.id || currentUser?._id || lead.createdById || lead.assignedToId || '');

  const cleanLeadId = String(lead.id || lead._id || lead.leadId || '').trim();
  const rawLeadInq = String(lead.inquiryNo || '').trim();
  const isValidLeadInq = rawLeadInq && rawLeadInq !== '#INQ-0000' && rawLeadInq !== 'INQ-0000' && rawLeadInq.toLowerCase() !== '#inq-0000';
  const leadPhone = String(lead.phone || lead.primaryContact || '').replace(/\D/g, '');
  const cleanLeadCust = String(lead.customerName || lead.contactPerson || lead.name || '').toLowerCase().trim();

  // Find existing thread for this lead by exact unique ID or valid inquiryNo or verified phone + matching customer name
  const existingThreadIndex = currentFollowups.findIndex(f => {
    const fLeadId = String(f.leadId || f.id || f._id || '').trim();
    if (cleanLeadId && (fLeadId === cleanLeadId || f.leadId === cleanLeadId || f.id === cleanLeadId || f._id === cleanLeadId)) return true;
    if (isValidLeadInq && f.inquiryNo && String(f.inquiryNo).trim().toLowerCase() === rawLeadInq.toLowerCase()) return true;
    if (leadPhone && leadPhone.length === 10 && f.phone && String(f.phone).replace(/\D/g, '') === leadPhone) {
      const fCust = String(f.customerName || f.contactPerson || '').toLowerCase().trim();
      if (!cleanLeadCust || !fCust || cleanLeadCust === fCust) {
        return true;
      }
    }
    return false;
  });

  let updatedFollowups;
  if (existingThreadIndex >= 0) {
    const existing = currentFollowups[existingThreadIndex];
    let history = existing.history || [];

    // ONLY add a new history item IF the user explicitly entered new meeting/followup notes
    // NEVER auto-create phantom history entries on Kanban moves, stage changes, or address edits!
    const hasExplicitNewNotes = lead.followupNotes && String(lead.followupNotes).trim() && lead.followupNotes !== existing.notes;
    if (hasExplicitNewNotes) {
      const newHistoryItem = {
        id: `hist-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`,
        followupDate: todayStr,
        followupType: lead.followupType || existing.followupType || 'Telephonic',
        notes: lead.followupNotes,
        nextFollowupDate: lead.nextFollowupDate || existing.nextFollowupDate || todayStr,
        preferredTime: lead.preferredTime || existing.preferredTime || '',
        assignedTo: lead.assignedTo || existing.assignedTo,
        assignedToId: lead.assignedToId || existing.assignedToId,
        createdBy: creatorName,
        createdById: creatorId,
        createdAt: new Date().toISOString()
      };
      history = [newHistoryItem, ...history];
    }

    const rawSt = String(lead.leadStatus || lead.status || existing.leadStatus || 'Warm').trim();
    const effectiveLeadStatus = (rawSt.toLowerCase() === 'prospect') ? 'Prospect'
      : (rawSt.toLowerCase() === 'hot' ? 'Hot'
      : (rawSt.toLowerCase() === 'cold' ? 'Cold'
      : (rawSt.toLowerCase() === 'won' || rawSt.toLowerCase() === 'deal done' ? 'Deal Done'
      : (rawSt.charAt(0).toUpperCase() + rawSt.slice(1)))));
    const isCold = effectiveLeadStatus.toLowerCase() === 'cold';

    const updatedThread = {
      ...existing,
      customerName: lead.customerName || lead.contactPerson || existing.customerName,
      phone: lead.phone || lead.primaryContact || existing.phone,
      company: lead.company !== undefined ? lead.company : (lead.companyName !== undefined ? lead.companyName : existing.company),
      email: lead.email !== undefined ? lead.email : existing.email,
      assignedTo: lead.assignedTo || existing.assignedTo,
      assignedToId: lead.assignedToId || existing.assignedToId,
      followupType: lead.followupType !== undefined ? lead.followupType : (existing.followupType || 'Telephonic'),
      nextFollowupDate: lead.nextFollowupDate !== undefined ? lead.nextFollowupDate : (existing.nextFollowupDate || todayStr),
      preferredTime: lead.preferredTime !== undefined ? lead.preferredTime : (existing.preferredTime || ''),
      notes: hasExplicitNewNotes ? lead.followupNotes : existing.notes,
      leadStatus: effectiveLeadStatus,
      status: isCold ? 'No FollowUp' : (existing.status || 'Active'),
      closingReason: isCold ? (lead.disqualifiedReason || existing.closingReason || 'Closed') : (existing.closingReason || '—'),
      wasEverDealDone: Boolean(existing.wasEverDealDone || lead.wasEverDealDone || effectiveLeadStatus === 'Deal Done' || isDealDoneRecord(existing) || isDealDoneRecord(lead)),
      history: history
    };

    updatedFollowups = currentFollowups.map((f, idx) => idx === existingThreadIndex ? updatedThread : f);
  } else {
    const initialNote = lead.followupNotes || 'Lead registered in system';
    const rawSt = String(lead.leadStatus || lead.status || 'Warm').trim();
    const effectiveLeadStatus = (rawSt.toLowerCase() === 'prospect') ? 'Prospect'
      : (rawSt.toLowerCase() === 'hot' ? 'Hot'
      : (rawSt.toLowerCase() === 'cold' ? 'Cold'
      : (rawSt.toLowerCase() === 'won' || rawSt.toLowerCase() === 'deal done' ? 'Deal Done'
      : (rawSt.charAt(0).toUpperCase() + rawSt.slice(1)))));
    const isCold = effectiveLeadStatus.toLowerCase() === 'cold';

    const newHistoryItem = {
      id: `hist-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`,
      followupDate: todayStr,
      followupType: lead.followupType || 'Telephonic',
      notes: initialNote,
      nextFollowupDate: lead.nextFollowupDate || todayStr,
      preferredTime: lead.preferredTime || '',
      assignedTo: lead.assignedTo || creatorName,
      assignedToId: lead.assignedToId || creatorId,
      createdBy: creatorName,
      createdById: creatorId,
      leadStatus: effectiveLeadStatus,
      createdAt: new Date().toISOString()
    };

    const newThread = {
      id: `fup-${lead.id}`,
      leadId: lead.id,
      inquiryNo: lead.inquiryNo || '',
      customerName: lead.customerName || lead.contactPerson || 'Unnamed Lead',
      phone: lead.phone || lead.primaryContact || '—',
      company: lead.company || lead.companyName || 'Enterprise Account',
      email: lead.email || '',
      assignedTo: lead.assignedTo || creatorName,
      assignedToId: lead.assignedToId || creatorId,
      createdBy: creatorName,
      createdById: creatorId,
      followupDate: todayStr,
      followupType: lead.followupType || 'Telephonic',
      nextFollowupDate: lead.nextFollowupDate || todayStr,
      preferredTime: lead.preferredTime || '',
      notes: initialNote,
      leadStatus: effectiveLeadStatus,
      status: isCold ? 'No FollowUp' : 'Active',
      closingReason: isCold ? 'Closed' : '—',
      wasEverDealDone: Boolean(lead.wasEverDealDone || effectiveLeadStatus === 'Deal Done' || isDealDoneRecord(lead)),
      history: [newHistoryItem]
    };

    updatedFollowups = [newThread, ...currentFollowups];
  }

  // Persist follow-up thread to MongoDB database
  const targetThread = existingThreadIndex >= 0 ? updatedFollowups[existingThreadIndex] : updatedFollowups[0];
  const mongoFupId = targetThread?._id || (existingThreadIndex >= 0 && currentFollowups[existingThreadIndex]?._id);
  if (mongoFupId && !String(mongoFupId).startsWith('fup-')) {
    followupService.updateFollowup(mongoFupId, targetThread).then(res => {
      if (res && res.success) syncCrmStoreWithBackendApi(null, true);
    }).catch(e => console.warn('[MongoDB Followup Update Error]:', e.message));
  } else if (!isFromSaveLead && !lead._isEditUpdate) {
    followupService.createFollowup(targetThread).then(res => {
      if (res && res.success) syncCrmStoreWithBackendApi(null, true);
    }).catch(e => console.warn('[MongoDB Followup Create Error]:', e.message));
  }

  if (typeof window !== 'undefined') {
    localStorage.setItem(FOLLOWUPS_KEY, JSON.stringify(updatedFollowups));
    notifyStoreUpdated();
  }
  _cachedFollowups = updatedFollowups;
};

export const createFollowupFromLead = createOrUpdateFollowupThreadFromLead;

export const addCustomerFollowup = (fupData, currentUser = null) => {
  const currentFollowups = getStoredFollowups();
  const todayStr = new Date().toISOString().split('T')[0];

  const loggedByName = currentUser?.name || currentUser?.username || fupData.createdBy || 'Staff';
  const loggedById = String(currentUser?.id || currentUser?._id || fupData.createdById || '');

  const targetLeadId = fupData.leadId || fupData.id || `lead-${Date.now()}`;
  const rawTargetInq = String(fupData.inquiryNo || '').trim();
  const isValidTargetInq = rawTargetInq && rawTargetInq !== '#INQ-0000' && rawTargetInq !== 'INQ-0000' && rawTargetInq.toLowerCase() !== '#inq-0000';
  const targetInquiryNo = isValidTargetInq ? rawTargetInq : '';
  const mongoTargetId = fupData._id || (fupData.id && !String(fupData.id).startsWith('fup-') ? fupData.id : null);
  const cleanTargetLeadId = String(targetLeadId).trim();
  const isValidCleanLeadId = cleanTargetLeadId && !cleanTargetLeadId.startsWith('lead-');

  const targetPhone = String(fupData.phone || '').replace(/\D/g, '');
  const cleanTargetCust = String(fupData.customerName || fupData.contactPerson || '').trim().toLowerCase();
  // Search existing thread by exact unique identifiers to prevent cross-customer collisions
  const existingThreadIndex = currentFollowups.findIndex(f => {
    if (mongoTargetId && (f._id === mongoTargetId || f.id === mongoTargetId)) return true;
    if (isValidCleanLeadId && (f.leadId === cleanTargetLeadId || f.id === cleanTargetLeadId || f._id === cleanTargetLeadId)) return true;
    if (f.leadId && f.leadId === targetLeadId) return true;
    if (isValidTargetInq && f.inquiryNo && String(f.inquiryNo).trim().toLowerCase() === rawTargetInq.toLowerCase()) {
      const fCust = String(f.customerName || f.contactPerson || '').trim().toLowerCase();
      if (!cleanTargetCust || !fCust || cleanTargetCust === fCust) return true;
    }
    if (targetPhone && targetPhone.length === 10 && f.phone && String(f.phone).replace(/\D/g, '') === targetPhone) {
      const fCust = String(f.customerName || f.contactPerson || '').trim().toLowerCase();
      if (!cleanTargetCust || !fCust || cleanTargetCust === fCust) return true;
    }
    if (fupData.id && (f.id === fupData.id || f._id === fupData.id)) return true;
    return false;
  });

  const existing = existingThreadIndex >= 0 ? currentFollowups[existingThreadIndex] : null;

  const assignedToName = fupData.assignedTo || (existing ? existing.assignedTo : loggedByName);
  const assignedToId = fupData.assignedToId || (existing ? existing.assignedToId : loggedById);
  const rawLSt = String(fupData.leadStatus || (existing ? existing.leadStatus : 'Warm')).toLowerCase();
  const leadStatusValue = (rawLSt.includes('done') || rawLSt.includes('won')) ? 'Deal Done' : (fupData.leadStatus || (existing ? existing.leadStatus : 'Warm'));
  const isInactive = rawLSt.includes('cold') || rawLSt.includes('cancel') || rawLSt.includes('lost') || rawLSt.includes('done') || rawLSt.includes('won') || rawLSt.includes('closed') || fupData.status === 'No FollowUp';
  const dealAmtNum = Number(fupData.dealAmount) || 0;
  const advAmtNum = Math.max(0, Number(fupData.advanceAmount) || 0);

  const newHistoryItem = {
    id: `hist-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`,
    followupDate: fupData.followupDate || todayStr,
    followupType: fupData.followupType || 'Telephonic',
    leadStatus: leadStatusValue,
    notes: fupData.notes || fupData.meetingNotes || 'Follow-up interaction logged',
    nextFollowupDate: isInactive ? '—' : (fupData.nextFollowupDate || existing?.nextFollowupDate || todayStr),
    preferredTime: isInactive ? '' : (fupData.preferredTime || existing?.preferredTime || '12:00'),
    ...(dealAmtNum > 0 ? { dealAmount: dealAmtNum, advanceAmount: advAmtNum } : {}),
    assignedTo: assignedToName,
    assignedToId: assignedToId,
    assignedToUsername: fupData.assignedToUsername || '',
    createdBy: loggedByName,
    createdById: loggedById,
    createdAt: new Date().toISOString()
  };

  let updatedFollowups;
  let targetThread;

  if (existingThreadIndex >= 0) {
    const existing = currentFollowups[existingThreadIndex];
    const updatedHistory = [newHistoryItem, ...(existing.history || [])];

    targetThread = {
      ...existing,
      customerName: fupData.customerName || existing.customerName,
      phone: fupData.phone || existing.phone,
      company: (fupData.company && fupData.company !== 'Enterprise Account') ? fupData.company : (existing.company || 'Enterprise Account'),
      assignedTo: assignedToName,
      assignedToId: assignedToId,
      assignedToUsername: fupData.assignedToUsername || existing.assignedToUsername || '',
      assignedUntilDate: fupData.assignedUntilDate !== undefined ? fupData.assignedUntilDate : (existing.assignedUntilDate || null),
      originalAssignerId: fupData.originalAssignerId || existing.originalAssignerId || loggedById,
      originalAssignerName: fupData.originalAssignerName || existing.originalAssignerName || loggedByName,
      createdBy: existing.createdBy || fupData.createdBy || loggedByName,
      createdById: existing.createdById || fupData.createdById || loggedById,
      followupDate: fupData.followupDate || todayStr,
      followupType: fupData.followupType || existing.followupType,
      nextFollowupDate: isInactive ? '—' : (fupData.nextFollowupDate || existing.nextFollowupDate || todayStr),
      preferredTime: isInactive ? '' : (fupData.preferredTime || existing.preferredTime || ''),
      notes: fupData.notes || existing.notes,
      leadStatus: leadStatusValue,
      status: isInactive ? 'No FollowUp' : 'Active',
      closingReason: isInactive ? (leadStatusValue === 'Cold' ? 'Cold Lead (Archive)' : leadStatusValue === 'Deal Done' ? 'Deal Done (Won)' : 'Deal Cancelled') : '—',
      wasEverDealDone: Boolean(existing.wasEverDealDone || isDealDoneRecord(existing) || leadStatusValue === 'Deal Done' || dealAmtNum > 0),
      ...(dealAmtNum > 0 ? { dealAmount: dealAmtNum, advanceAmount: advAmtNum } : {}),
      history: updatedHistory
    };

    updatedFollowups = currentFollowups.map((f, idx) => idx === existingThreadIndex ? targetThread : f);
  } else {
    targetThread = {
      id: `fup-${targetLeadId}`,
      leadId: targetLeadId,
      inquiryNo: targetInquiryNo,
      customerName: fupData.customerName || 'Unnamed Customer',
      phone: fupData.phone || '—',
      company: fupData.company || 'Enterprise Account',
      email: fupData.email || '',
      assignedTo: assignedToName,
      assignedToId: assignedToId,
      assignedToUsername: fupData.assignedToUsername || '',
      assignedUntilDate: fupData.assignedUntilDate || null,
      originalAssignerId: fupData.originalAssignerId || loggedById,
      originalAssignerName: fupData.originalAssignerName || loggedByName,
      createdBy: loggedByName,
      createdById: loggedById,
      followupDate: fupData.followupDate || todayStr,
      followupType: fupData.followupType || 'Telephonic',
      nextFollowupDate: isInactive ? '—' : (fupData.nextFollowupDate || todayStr),
      preferredTime: isInactive ? '' : (fupData.preferredTime || '12:00'),
      notes: fupData.notes || fupData.meetingNotes || 'Follow-up interaction logged',
      leadStatus: leadStatusValue,
      status: isInactive ? 'No FollowUp' : 'Active',
      closingReason: isInactive ? (leadStatusValue === 'Cold' ? 'Cold Lead (Archive)' : leadStatusValue === 'Deal Done' ? 'Deal Done (Won)' : 'Deal Cancelled') : '—',
      wasEverDealDone: Boolean(leadStatusValue === 'Deal Done' || dealAmtNum > 0),
      ...(dealAmtNum > 0 ? { dealAmount: dealAmtNum, advanceAmount: advAmtNum } : {}),
      history: [newHistoryItem]
    };

    updatedFollowups = [targetThread, ...currentFollowups];
  }

  // Prepare non-destructive Deal Done -> Ledger payload if closed-won with pricing
  const dealSyncPayload = (leadStatusValue === 'Deal Done' && dealAmtNum > 0)
    ? {
        dealAmount: Number(fupData.dealAmount),
        advanceAmount: Number(fupData.advanceAmount) || 0,
        paymentMethod: fupData.paymentMethod || 'UPI / GPay',
        explicitAmountEdit: fupData._explicitDealAmountsEdited === true,
        followupDate: fupData.followupDate || todayStr,
        utrNo: fupData.utrNo || '',
        histId: newHistoryItem.id,
        projectName: (targetThread.company && targetThread.company !== 'Enterprise Account')
          ? `${targetThread.company} Project`
          : (targetThread.customerName ? `${targetThread.customerName} Project` : 'Project Development'),
        recordedBy: loggedByName,
        recordedById: loggedById
      }
    : null;

  // Persist asynchronously to MongoDB database
  const mongoFupId = targetThread._id || (existing ? existing._id : null);
  if (mongoFupId && !String(mongoFupId).startsWith('fup-')) {
    followupService.updateFollowup(mongoFupId, targetThread).then(res => {
      if (res && res.success) syncCrmStoreWithBackendApi(null, true);
    }).catch(e => console.warn('[MongoDB Followup Update Error]:', e.message));
  } else {
    followupService.createFollowup(targetThread).then(res => {
      if (res && res.success) syncCrmStoreWithBackendApi(null, true);
    }).catch(e => console.warn('[MongoDB Followup Create Error]:', e.message));
  }

  if (typeof window !== 'undefined') {
    safeLocalStorageSet(FOLLOWUPS_KEY, updatedFollowups);
    notifyStoreUpdated();
  }
  _cachedFollowups = updatedFollowups;

  // BI-DIRECTIONAL CRUD SYNC: Also upsert Customer in Customers Directory (`sanmora_crm_leads_v1`)
  const syncedCustomer = syncLeadFromFollowupThread(targetThread, currentUser, dealSyncPayload);

  if (dealSyncPayload) {
    const resolvedClientId = String(syncedCustomer?._id || syncedCustomer?.id || targetLeadId || '');
    if (resolvedClientId) {
      syncDealDoneToLedger(resolvedClientId, dealSyncPayload);
    }
  }

  return targetThread;
};

export const saveFollowup = addCustomerFollowup;

/**
 * Updates ONLY the latest (most recent) follow-up interaction inside a thread's timeline history,
 * keeping earlier audit history intact and syncing linked Customer + Khata Ledger records.
 */
export const updateCustomerLastFollowup = (fupData, currentUser = null) => {
  const currentFollowups = getStoredFollowups();
  const todayStr = new Date().toISOString().split('T')[0];

  const loggedByName = currentUser?.name || currentUser?.username || fupData.createdBy || 'Staff';
  const loggedById = String(currentUser?.id || currentUser?._id || fupData.createdById || '');

  const targetLeadId = fupData.leadId || fupData.id || '';
  const rawTargetInq = String(fupData.inquiryNo || '').trim();
  const isValidTargetInq = rawTargetInq && rawTargetInq !== '#INQ-0000' && rawTargetInq !== 'INQ-0000' && rawTargetInq.toLowerCase() !== '#inq-0000';
  const mongoTargetId = fupData._id || (fupData.id && !String(fupData.id).startsWith('fup-') ? fupData.id : null);
  const cleanTargetLeadId = String(targetLeadId).trim();
  const isValidCleanLeadId = cleanTargetLeadId && !cleanTargetLeadId.startsWith('lead-');
  const targetPhone = String(fupData.phone || '').replace(/\D/g, '');
  const cleanTargetCust = String(fupData.customerName || fupData.contactPerson || '').trim().toLowerCase();

  const existingThreadIndex = currentFollowups.findIndex(f => {
    if (mongoTargetId && (f._id === mongoTargetId || f.id === mongoTargetId)) return true;
    if (isValidCleanLeadId && (f.leadId === cleanTargetLeadId || f.id === cleanTargetLeadId || f._id === cleanTargetLeadId)) return true;
    if (targetLeadId && f.leadId === targetLeadId) return true;
    if (isValidTargetInq && f.inquiryNo && String(f.inquiryNo).trim().toLowerCase() === rawTargetInq.toLowerCase()) {
      const fCust = String(f.customerName || f.contactPerson || '').trim().toLowerCase();
      if (!cleanTargetCust || !fCust || cleanTargetCust === fCust) return true;
    }
    if (targetPhone && targetPhone.length === 10 && f.phone && String(f.phone).replace(/\D/g, '') === targetPhone) {
      const fCust = String(f.customerName || f.contactPerson || '').trim().toLowerCase();
      if (!cleanTargetCust || !fCust || cleanTargetCust === fCust) return true;
    }
    if (fupData.id && (f.id === fupData.id || f._id === fupData.id)) return true;
    return false;
  });

  if (existingThreadIndex < 0) {
    return addCustomerFollowup(fupData, currentUser);
  }

  const existing = currentFollowups[existingThreadIndex];
  const existingHistory = Array.isArray(existing.history) ? [...existing.history] : [];
  const targetHistId = String(fupData.editingHistId || '').trim();

  let editIdx = 0;
  if (targetHistId && targetHistId !== '__LAST__' && existingHistory.length > 0) {
    const foundIdx = existingHistory.findIndex(
      (h) => String(h.id || '') === targetHistId || String(h._id || '') === targetHistId
    );
    if (foundIdx >= 0) editIdx = foundIdx;
  }

  const assignedToName = fupData.assignedTo || existing.assignedTo || loggedByName;
  const assignedToId = fupData.assignedToId || existing.assignedToId || loggedById;
  const rawLSt = String(fupData.leadStatus || existing.leadStatus || 'Warm').toLowerCase();
  const leadStatusValue = (rawLSt.includes('done') || rawLSt.includes('won')) ? 'Deal Done' : (fupData.leadStatus || existing.leadStatus || 'Warm');
  const isInactive = rawLSt.includes('cold') || rawLSt.includes('cancel') || rawLSt.includes('lost') || rawLSt.includes('done') || rawLSt.includes('won') || rawLSt.includes('closed') || fupData.status === 'No FollowUp';
  const dealAmtNum = Number(fupData.dealAmount) || 0;
  const advAmtNum = Math.max(0, Number(fupData.advanceAmount) || 0);

  const prevHist = existingHistory[editIdx] || {};
  const editedHistoryItem = {
    ...prevHist,
    id: prevHist.id || `hist-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`,
    followupDate: fupData.followupDate || prevHist.followupDate || todayStr,
    followupType: fupData.followupType || prevHist.followupType || 'Telephonic',
    leadStatus: leadStatusValue,
    notes: fupData.notes || prevHist.notes || 'Follow-up interaction updated',
    nextFollowupDate: isInactive ? '—' : (fupData.nextFollowupDate || prevHist.nextFollowupDate || todayStr),
    preferredTime: isInactive ? '' : (fupData.preferredTime || prevHist.preferredTime || '12:00'),
    ...(dealAmtNum > 0 ? { dealAmount: dealAmtNum, advanceAmount: advAmtNum } : {}),
    assignedTo: assignedToName,
    assignedToId: assignedToId,
    assignedToUsername: fupData.assignedToUsername || prevHist.assignedToUsername || '',
    createdBy: prevHist.createdBy || loggedByName,
    createdById: prevHist.createdById || loggedById,
    createdAt: prevHist.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };

  let updatedHistory;
  if (existingHistory.length > 0) {
    updatedHistory = existingHistory.map((h, i) => (i === editIdx ? editedHistoryItem : h));
  } else {
    updatedHistory = [editedHistoryItem];
  }

  const targetThread = {
    ...existing,
    customerName: fupData.customerName || existing.customerName,
    phone: fupData.phone || existing.phone,
    company: (fupData.company && fupData.company !== 'Enterprise Account') ? fupData.company : (existing.company || 'Enterprise Account'),
    assignedTo: assignedToName,
    assignedToId: assignedToId,
    assignedToUsername: fupData.assignedToUsername || existing.assignedToUsername || '',
    assignedUntilDate: fupData.assignedUntilDate !== undefined ? fupData.assignedUntilDate : (existing.assignedUntilDate || null),
    followupDate: editedHistoryItem.followupDate,
    followupType: editedHistoryItem.followupType,
    nextFollowupDate: editedHistoryItem.nextFollowupDate,
    preferredTime: editedHistoryItem.preferredTime,
    notes: editedHistoryItem.notes,
    leadStatus: leadStatusValue,
    status: isInactive ? 'No FollowUp' : 'Active',
    closingReason: isInactive ? (leadStatusValue === 'Cold' ? 'Cold Lead (Archive)' : leadStatusValue === 'Deal Done' ? 'Deal Done (Won)' : 'Deal Cancelled') : '—',
    wasEverDealDone: Boolean(existing.wasEverDealDone || isDealDoneRecord(existing) || leadStatusValue === 'Deal Done' || dealAmtNum > 0),
    ...(dealAmtNum > 0 ? { dealAmount: dealAmtNum, advanceAmount: advAmtNum } : {}),
    history: updatedHistory
  };

  const updatedFollowups = currentFollowups.map((f, idx) => idx === existingThreadIndex ? targetThread : f);

  const dealSyncPayload = (leadStatusValue === 'Deal Done' && dealAmtNum > 0)
    ? {
        dealAmount: Number(fupData.dealAmount),
        advanceAmount: Number(fupData.advanceAmount) || 0,
        paymentMethod: fupData.paymentMethod || 'UPI / GPay',
        explicitAmountEdit: fupData._explicitDealAmountsEdited === true,
        followupDate: editedHistoryItem.followupDate,
        utrNo: fupData.utrNo || '',
        histId: editedHistoryItem.id,
        projectName: (targetThread.company && targetThread.company !== 'Enterprise Account')
          ? `${targetThread.company} Project`
          : (targetThread.customerName ? `${targetThread.customerName} Project` : 'Project Development'),
        recordedBy: loggedByName,
        recordedById: loggedById
      }
    : null;

  const mongoFupId = targetThread._id || existing._id;
  if (mongoFupId && !String(mongoFupId).startsWith('fup-')) {
    followupService.updateFollowup(mongoFupId, targetThread).then(res => {
      if (res && res.success) syncCrmStoreWithBackendApi(null, true);
    }).catch(e => console.warn('[MongoDB Followup Edit Error]:', e.message));
  }

  if (typeof window !== 'undefined') {
    safeLocalStorageSet(FOLLOWUPS_KEY, updatedFollowups);
    notifyStoreUpdated();
  }
  _cachedFollowups = updatedFollowups;

  const syncedCustomer = syncLeadFromFollowupThread(targetThread, currentUser, dealSyncPayload);
  if (dealSyncPayload) {
    const resolvedClientId = String(syncedCustomer?._id || syncedCustomer?.id || targetLeadId || '');
    if (resolvedClientId) {
      syncDealDoneToLedger(resolvedClientId, dealSyncPayload);
    }
  }

  return targetThread;
};

export const syncLeadFromFollowupThread = (thread, currentUser = null, pendingDealSync = null) => {
  const currentLeads = getStoredLeads();
  const rawThreadInq = String(thread.inquiryNo || '').trim();
  const isValidThreadInq = rawThreadInq && rawThreadInq !== '#INQ-0000' && rawThreadInq !== 'INQ-0000' && rawThreadInq.toLowerCase() !== '#inq-0000';
  const cleanThreadLeadId = String(thread.leadId || '').trim();

  const cleanThreadPhone = String(thread.phone || '').replace(/\D/g, '');
  const cleanThreadCust = String(thread.customerName || thread.contactPerson || '').trim().toLowerCase();
  const existingLeadIndex = currentLeads.findIndex(l => {
    if (cleanThreadLeadId && (l.id === cleanThreadLeadId || l._id === cleanThreadLeadId)) return true;
    if (isValidThreadInq && l.inquiryNo && String(l.inquiryNo).trim().toLowerCase() === rawThreadInq.toLowerCase()) {
      const lCust = String(l.customerName || l.contactPerson || l.name || '').trim().toLowerCase();
      if (!cleanThreadCust || !lCust || cleanThreadCust === lCust) return true;
    }
    if (cleanThreadPhone && cleanThreadPhone.length === 10 && l.phone && String(l.phone).replace(/\D/g, '') === cleanThreadPhone) {
      const lCust = String(l.customerName || l.contactPerson || l.name || '').trim().toLowerCase();
      if (!cleanThreadCust || !lCust || cleanThreadCust === lCust) return true;
    }
    return false;
  });

  let mappedStatus = 'warm';
  if (thread.leadStatus) {
    const ls = thread.leadStatus.toLowerCase();
    if (ls.includes('hot')) mappedStatus = 'hot';
    else if (ls.includes('prospect')) mappedStatus = 'prospect';
    else if (ls.includes('cold')) mappedStatus = 'cold';
    else if (ls.includes('done') || ls.includes('won')) mappedStatus = 'won';
    else if (ls.includes('cancel') || ls.includes('lost')) mappedStatus = 'lost';
    else mappedStatus = 'warm';
  } else if (thread.status === 'No FollowUp') {
    mappedStatus = 'cold';
  }

  const existing = existingLeadIndex >= 0 ? currentLeads[existingLeadIndex] : null;
  const dealAmtNum = Number(thread.dealAmount) || 0;
  const advAmtNum = Math.max(0, Number(thread.advanceAmount) || 0);

  const updatedLeadData = {
    ...(existing || {}),
    id: existing?.id || thread.leadId || `lead-${Date.now()}`,
    inquiryNo: isValidThreadInq ? thread.inquiryNo : (existing?.inquiryNo || ''),
    customerName: thread.customerName || existing?.customerName || '',
    contactPerson: thread.customerName || existing?.contactPerson || '',
    company: (thread.company && thread.company !== 'Enterprise Account') ? thread.company : (existing?.company || existing?.companyName || 'Enterprise Account'),
    phone: thread.phone || existing?.phone || '—',
    email: thread.email || existing?.email || '',
    assignedTo: thread.assignedTo || existing?.assignedTo || '',
    assignedToId: thread.assignedToId || existing?.assignedToId || '',
    assignedToUsername: thread.assignedToUsername || existing?.assignedToUsername || '',
    assignedUntilDate: thread.assignedUntilDate !== undefined ? thread.assignedUntilDate : (existing?.assignedUntilDate || null),
    createdBy: existing?.createdBy || thread.createdBy,
    createdById: existing?.createdById || thread.createdById,
    nextFollowupDate: thread.nextFollowupDate,
    preferredTime: thread.preferredTime,
    followupType: thread.followupType,
    followupNotes: thread.notes || existing?.followupNotes || '',
    leadStatus: thread.leadStatus || mappedStatus,
    status: mappedStatus,
    wasEverDealDone: Boolean(existing?.wasEverDealDone || thread.wasEverDealDone || isDealDoneRecord(existing) || isDealDoneRecord(thread) || mappedStatus === 'won'),
    ...(dealAmtNum > 0 ? {
      leadValue: Number(existing?.leadValue) > 0 ? Number(existing.leadValue) : dealAmtNum,
      dealAmount: Number(existing?.dealAmount) > 0 ? Number(existing.dealAmount) : dealAmtNum,
      advanceAmount: advAmtNum
    } : {})
  };

  let updatedLeads;
  let resolvedCustomerRecord = updatedLeadData;

  if (existingLeadIndex >= 0) {
    const targetCustomer = { ...existing, ...updatedLeadData };
    resolvedCustomerRecord = targetCustomer;
    updatedLeads = currentLeads.map((l, idx) => idx === existingLeadIndex ? targetCustomer : l);

    const mongoId = targetCustomer._id || targetCustomer.id;
    if (mongoId && !String(mongoId).startsWith('lead-')) {
      customerService.updateCustomer(mongoId, updatedLeadData).then(res => {
        if (res && res.success) syncCrmStoreWithBackendApi(null, true);
      }).catch(e => console.warn('[MongoDB Customer Update Sync Error]:', e.message));
    }
  } else {
    // Only create a new customer if this is a real customer with a valid name
    if (!thread.customerName || thread.customerName === 'Unnamed Customer' || thread.customerName === 'Unnamed Lead') {
      return null;
    }
    const newCust = { ...updatedLeadData, createdAt: new Date().toISOString() };
    resolvedCustomerRecord = newCust;
    updatedLeads = [newCust, ...currentLeads];

    customerService.createCustomer(newCust).then(res => {
      if (res && res.success) {
        const realMongoId = String(res.data?._id || res.data?.id || '');
        if (pendingDealSync && realMongoId) {
          // Promote temporary local ledger entry to authoritative MongoDB Customer _id
          const store = getStoredLedgerAccounts();
          if (newCust.id && newCust.id !== realMongoId && store[newCust.id]) {
            delete store[newCust.id];
            safeLocalStorageSet(LEDGER_KEY, store);
            _cachedLedgerAccounts = store;
          }
          syncDealDoneToLedger(realMongoId, pendingDealSync);
        }
        syncCrmStoreWithBackendApi(null, true);
      }
    }).catch(e => console.warn('[MongoDB Customer Create Sync Error]:', e.message));
  }

  if (typeof window !== 'undefined') {
    safeLocalStorageSet(LEADS_KEY, updatedLeads);
    notifyStoreUpdated();
  }
  _cachedLeads = updatedLeads;
  return resolvedCustomerRecord;
};

export const updateFollowupStatus = (fupId, newStatus, reason = '—') => {
  const current = getStoredFollowups();
  let targetThread = null;
  const updated = current.map((f) => {
    if (f.id === fupId || f.leadId === fupId) {
      targetThread = {
        ...f,
        status: newStatus,
        closingReason: newStatus === 'No FollowUp' || newStatus === 'Closed' ? (reason || 'Closed') : '—'
      };
      return targetThread;
    }
    return f;
  });

  if (typeof window !== 'undefined') {
    safeLocalStorageSet(FOLLOWUPS_KEY, updated);
  }
  _cachedFollowups = updated;

  if (targetThread) {
    updateLead(targetThread.leadId, {
      status: newStatus === 'No FollowUp' || newStatus === 'Closed' ? 'cold' : 'warm'
    });
  }

  return updated;
};

export const deleteFollowup = (fupId) => {
  const current = getStoredFollowups();
  const targetThread = current.find(f => f.id === fupId || f._id === fupId || f.leadId === fupId);
  if (targetThread && isDealDoneProtectedRecord(targetThread)) {
    console.warn('[Protected Deal]: Deletion blocked for Deal Done follow-up:', targetThread.customerName || fupId);
    return current;
  }
  const updated = current.filter((f) => f.id !== fupId && f._id !== fupId && f.leadId !== fupId);

  const mongoId = targetThread?._id || targetThread?.id || fupId;
  if (mongoId && !String(mongoId).startsWith('fup-')) {
    followupService.deleteFollowup(mongoId).then(res => {
      if (res && res.success) syncCrmStoreWithBackendApi(null, true);
    }).catch(e => console.warn('[MongoDB Followup Delete Error]:', e.message));
  }

  if (typeof window !== 'undefined') {
    safeLocalStorageSet(FOLLOWUPS_KEY, updated);
  }
  _cachedFollowups = updated;

  // ALSO sync delete in Customer Directory if deleting from follow-up side (never remove Deal Done leads)
  if (targetThread && targetThread.leadId) {
    const currentLeads = getStoredLeads();
    const updatedLeads = currentLeads.filter(
      l => isDealDoneProtectedRecord(l) || (l.id !== targetThread.leadId && l.inquiryNo !== targetThread.inquiryNo)
    );
    if (typeof window !== 'undefined') {
      safeLocalStorageSet(LEADS_KEY, updatedLeads);
      _cachedLeads = updatedLeads;
    }
  }

  if (typeof window !== 'undefined') {
    notifyStoreUpdated();
  }

  return updated;
};

export const deleteAllFollowups = () => {
  const protectedFollowups = getStoredFollowups().filter(f => isDealDoneProtectedRecord(f));
  const protectedLeads = getStoredLeads().filter(l => isDealDoneProtectedRecord(l));
  if (typeof window !== 'undefined') {
    safeLocalStorageSet(FOLLOWUPS_KEY, protectedFollowups);
    safeLocalStorageSet(LEADS_KEY, protectedLeads);
    if (protectedFollowups.length === 0 && protectedLeads.length === 0) {
      safeLocalStorageSet(PURGE_KEY, 'true');
    }
    notifyStoreUpdated();
  }
  _cachedFollowups = protectedFollowups;
  _cachedLeads = protectedLeads;
  _lastSyncTimestamp = 0;
  return protectedFollowups;
};

export const deleteFollowupThreadByLeadId = (leadId, inquiryNo = '', phone = '', customerName = '') => {
  const current = getStoredFollowups();
  const rawInq = String(inquiryNo || '').trim();
  const isValidInq = rawInq && rawInq !== '#INQ-0000' && rawInq !== 'INQ-0000' && rawInq.toLowerCase() !== '#inq-0000';
  const cleanLeadId = String(leadId || '').trim();

  const targets = current.filter(f => {
    if (isDealDoneProtectedRecord(f)) return false;
    if (cleanLeadId && (f.leadId === cleanLeadId || f.id === cleanLeadId || f._id === cleanLeadId || f.id === `fup-${cleanLeadId}`)) return true;
    if (isValidInq && f.inquiryNo && String(f.inquiryNo).trim().toLowerCase() === rawInq.toLowerCase()) return true;
    return false;
  });

  targets.forEach(t => {
    const mongoFupId = t._id || t.id;
    if (mongoFupId && !String(mongoFupId).startsWith('fup-')) {
      followupService.deleteFollowup(mongoFupId).catch(() => {});
    }
  });

  const updated = current.filter(f => !targets.includes(f));

  if (typeof window !== 'undefined') {
    localStorage.setItem(FOLLOWUPS_KEY, JSON.stringify(updated));
    _cachedFollowups = updated;
    notifyStoreUpdated();
  } else {
    _cachedFollowups = updated;
  }
  return updated;
};

export const getCustomerFollowupHistory = (leadId, customerName = '', inquiryNo = '') => {
  const followups = getStoredFollowups();
  const rawInq = String(inquiryNo || '').trim();
  const isValidInq = rawInq && rawInq !== '#INQ-0000' && rawInq !== 'INQ-0000' && rawInq.toLowerCase() !== '#inq-0000';
  const cleanLeadId = String(leadId || '').trim();

  const thread = followups.find((f) => {
    if (cleanLeadId && (f.leadId === cleanLeadId || f.id === cleanLeadId || f._id === cleanLeadId)) return true;
    if (isValidInq && f.inquiryNo && String(f.inquiryNo).trim().toLowerCase() === rawInq.toLowerCase()) return true;
    if (!cleanLeadId && !isValidInq && customerName && f.customerName?.toLowerCase().trim() === customerName.toLowerCase().trim()) return true;
    return false;
  });

  if (!thread) return [];
  if (Array.isArray(thread.history) && thread.history.length > 0) {
    return thread.history;
  }

  // Fallback single interaction item if history is empty
  return [{
    id: `hist-${thread.id}-${Math.random().toString(36).substring(2, 9)}`,
    followupDate: thread.followupDate,
    followupType: thread.followupType || 'Telephonic',
    notes: thread.notes || 'Initial record',
    nextFollowupDate: thread.nextFollowupDate,
    preferredTime: thread.preferredTime || '',
    assignedTo: thread.assignedTo || '',
    assignedToId: thread.assignedToId || '',
    createdBy: thread.createdBy || '',
    createdById: thread.createdById || '',
    createdAt: thread.createdAt || new Date().toISOString()
  }];
};

/**
 * matchUser - checks if a stored assignee/creator matches the logged-in user.
 * Since backend User model has NO username field, we match by:
 * 1. MongoDB _id exact string match (most reliable)
 * 2. Exact name match (case-insensitive)
 * 3. email or email-prefix match
 * 4. username field (only if present, legacy support)
 */
export const matchUser = (targetId, targetName, user, targetUsername = '') => {
  if (!user) return false;

  // Extract all possible identifiers for the logged-in user
  const uId       = String(user.id   || user._id  || '').trim();
  const uName     = String(user.name || '').trim().toLowerCase();
  const uEmail    = String(user.email || '').trim().toLowerCase();
  const uUsername = String(user.username || '').trim().toLowerCase();

  // Extract all possible identifiers from the stored record
  const tId       = String(targetId   || '').trim();
  const tName     = String(targetName || '').trim().toLowerCase();
  const tUsername = String(targetUsername || '').trim().toLowerCase();

  // Nothing to compare against
  if (!tId && !tName && !tUsername) return false;

  // ── 1. Strict ID Match (highest priority) ───────────────────────────
  if (uId && tId && uId === tId) {
    return true;
  }

  // ── 2. Strict Exact Name Match (case-insensitive) ───────────────────
  if (uName && tName && uName === tName) return true;

  // ── 3. Strict Exact Username Match (case-insensitive) ───────────────
  if (uUsername && tUsername && uUsername === tUsername) return true;
  if (uUsername && tName    && uUsername === tName)      return true;
  if (uName     && tUsername && uName === tUsername)     return true;

  // ── 4. Strict Exact Email Match ─────────────────────────────────────
  if (uEmail && tName && uEmail === tName) return true;
  if (uEmail && tUsername && uEmail === tUsername) return true;

  // ── 5. Exact Matches Only — Substring matching removed to prevent cross-employee data leaks ──

  return false;
};

/**
 * matchExecutiveFilter - Filters items based on selected executive dropdown value.
 * Performs bulletproof multi-field matching across ID, name, username, createdBy, assignedTo.
 */
export const matchExecutiveFilter = (item, selectedExecVal, allEmployees = []) => {
  if (!selectedExecVal || selectedExecVal === 'all') return true;
  if (!item) return false;

  const targetStr = String(selectedExecVal).toLowerCase().trim();

  // Find matching employee object if available
  const matchedEmp = allEmployees.find(e => {
    const eId = String(e._id || e.id || '').toLowerCase().trim();
    const eName = String(e.name || '').toLowerCase().trim();
    const eUsername = String(e.username || '').toLowerCase().trim();
    const eEmail = String(e.email || '').toLowerCase().trim();
    return eId === targetStr || eName === targetStr || eUsername === targetStr || eEmail === targetStr;
  });

  if (matchedEmp) {
    const isAssigned = matchUser(item.assignedToId, item.assignedTo, matchedEmp, item.assignedToUsername);
    const isCreated  = matchUser(item.createdById, item.createdBy, matchedEmp);
    if (isAssigned || isCreated) return true;
  }

  // Direct property string matching (exact match only — no substring leakage)
  const assignedName = String(item.assignedTo || '').toLowerCase().trim();
  const assignedId   = String(item.assignedToId || '').toLowerCase().trim();
  const createdName  = String(item.createdBy || '').toLowerCase().trim();
  const createdId    = String(item.createdById || '').toLowerCase().trim();

  if (assignedId === targetStr || createdId === targetStr) return true;
  if (assignedName === targetStr || createdName === targetStr) return true;

  return false;
};

/**
 * getSubordinateUsers - Returns array of user objects in the team hierarchy under `user`
 * (including `user` themselves, and all employees reporting to `user` directly or transitively).
 */
export const getSubordinateUsers = (user, allUsers = []) => {
  if (!user) return [];

  const uId = String(user.id || user._id || '').trim();
  const team = [user];

  const userList = Array.isArray(allUsers) && allUsers.length > 0 ? allUsers : getCombinedEmployees([]);
  if (userList.length === 0) return team;

  const visitedIds = new Set([uId]);
  const queue = [user];

  while (queue.length > 0) {
    const currMgr = queue.shift();
    const currMgrId = String(currMgr.id || currMgr._id || '').trim();
    const currMgrName = String(currMgr.name || '').trim().toLowerCase();
    const currMgrEmail = String(currMgr.email || '').trim().toLowerCase();
    const currMgrUsername = String(currMgr.username || '').trim().toLowerCase();

    userList.forEach((u) => {
      const targetId = String(u.id || u._id || '').trim();
      if (targetId && visitedIds.has(targetId)) return;

      const repVal = u.reportingTo;
      // Normalize repId: handle both populated object and raw string ID from MongoDB
      const repId = String(
        (repVal && typeof repVal === 'object' ? (repVal._id || repVal.id) : repVal) || ''
      ).trim();
      const repName = String(repVal?.name || (typeof repVal === 'string' ? repVal : '') || '').trim().toLowerCase();
      const repEmail = String(repVal?.email || '').trim().toLowerCase();
      const repUsername = String(repVal?.username || '').trim().toLowerCase();

      let isChild = false;
      // Primary: ID match (most reliable — MongoDB _id comparison)
      if (currMgrId && repId && currMgrId === repId) {
        isChild = true;
      }
      // Secondary: Name/email/username fallbacks
      else if (currMgrName && repName && currMgrName === repName) {
        isChild = true;
      } else if (currMgrEmail && repEmail && currMgrEmail === repEmail) {
        isChild = true;
      } else if (currMgrUsername && repUsername && currMgrUsername === repUsername) {
        isChild = true;
      } else if (currMgrUsername && repName && currMgrUsername === repName) {
        isChild = true;
      } else if (currMgrName && repUsername && currMgrName === repUsername) {
        isChild = true;
      }

      if (isChild) {
        if (targetId) visitedIds.add(targetId);
        team.push(u);
        queue.push(u);
      }
    });
  }

  return team;
};

/**
 * resolveEffectiveAssignee - Evaluates time-bound temporary assignments.
 * If `assignedUntilDate` is set on item, and `todayStr > item.assignedUntilDate`,
 * the assignment has EXPIRED, so the item automatically reverts to the original Assigner/Manager
 * (`originalAssignerId` / `originalAssignerName` or `createdById` / `createdBy`).
 */
export const resolveEffectiveAssignee = (item, todayStr = new Date().toISOString().split('T')[0]) => {
  if (!item) return { assignedToId: '', assignedTo: '', isExpired: false };

  const expiryDate = item.assignedUntilDate || item.assignmentExpiryDate;

  // Check if temporary assignment has expired
  if (expiryDate && todayStr > expiryDate) {
    const revertId   = item.originalAssignerId   || item.createdById || '';
    const revertName = item.originalAssignerName || item.createdBy   || 'Manager';
    return {
      assignedToId: revertId,
      assignedTo: revertName,
      assignedToUsername: '',
      isExpired: true,
      expiryDate: expiryDate
    };
  }

  return {
    assignedToId: item.assignedToId || '',
    assignedTo: item.assignedTo || '',
    assignedToUsername: item.assignedToUsername || '',
    isExpired: false,
    expiryDate: expiryDate || null
  };
};

/**
 * isAdminUser - Identifies Super Admin / Main Admin / System Admin who MUST see ALL data.
 *
 * ⚠️ ABSOLUTE RULE: Admin ALWAYS sees ALL follow-ups from ALL employees.
 * No employee filter. No assignedTo filter. No createdBy filter. No reportingTo filter.
 *
 * Detection layers:
 *   1. Direct boolean flags on user or role object (isSuperAdmin, isAdmin, isMainAdmin)
 *   2. Role name check (Super Admin, Main Admin, Admin, Administrator, System Admin, Owner)
 *   3. Known admin identity patterns (ID, username, email, name)
 *   4. System permissions / wildcard access
 */
export const isAdminUser = (user) => {
  let activeUser = user;
  if (!activeUser && typeof window !== 'undefined') {
    try {
      const storedStr = localStorage.getItem('crm_user') || localStorage.getItem('user') || sessionStorage.getItem('crm_user');
      if (storedStr) activeUser = JSON.parse(storedStr);
    } catch (e) {}
  }
  if (!activeUser) return false;

  // ── Layer 1: Direct boolean flags (fastest check) ───────────────────────
  if (
    activeUser.isSuperAdmin === true ||
    activeUser.isAdmin === true ||
    activeUser.isMainAdmin === true ||
    activeUser.role?.isSuperAdmin === true ||
    activeUser.role?.isAdmin === true ||
    activeUser.role?.isMainAdmin === true
  ) {
    return true;
  }

  // Exact admin role title set
  const ADMIN_ROLES = new Set([
    'super admin', 'superadmin', 'main admin', 'mainadmin',
    'admin', 'administrator', 'system admin', 'systemadministrator', 'owner'
  ]);

  // ── Layer 2: Strict Role name check ──────────────────────────────────────
  if (typeof activeUser.role === 'object' && activeUser.role !== null) {
    const roleObj = activeUser.role;
    const roleName = String(roleObj.name || roleObj.title || roleObj.roleName || '').toLowerCase().trim();
    if (ADMIN_ROLES.has(roleName)) return true;
  } else if (typeof activeUser.role === 'string') {
    const roleStr = activeUser.role.toLowerCase().trim();
    if (ADMIN_ROLES.has(roleStr)) return true;
  }

  // ── Layer 3: Known admin identity patterns ───────────────────────────────
  const username = String(activeUser.username || '').toLowerCase().trim();
  const email    = String(activeUser.email    || '').toLowerCase().trim();
  const name     = String(activeUser.name     || '').toLowerCase().trim();
  const uId      = String(activeUser.id || activeUser._id || '').toLowerCase().trim();

  if (uId === 'default-admin' || uId === 'admin') return true;
  if (username === 'admin' || username === 'superadmin' || username === 'mainadmin') return true;
  if (email === 'admin@sanmoracrm.com' || email.startsWith('admin@') || email.startsWith('superadmin@') || email.startsWith('mainadmin@')) return true;
  if (name === 'admin' || name === 'sanmora main admin' || name === 'main admin' || name === 'super admin') return true;

  // ── Layer 4: Explicit wildcard permission check ─────────────────────────
  if (Array.isArray(activeUser.effectivePermissions)) {
    if (activeUser.effectivePermissions.includes('*') || activeUser.effectivePermissions.includes('all') || activeUser.effectivePermissions.includes('system:admin')) return true;
  }

  return false;
};

export const filterByRole = (items = [], user = null, allUsers = []) => {
  if (!Array.isArray(items) || items.length === 0) return [];

  // ══════════════════════════════════════════════════════════════════
  // ⚡ ADMIN GUARANTEE — Main Admin / Super Admin sees 100% of ALL records!
  // MUST BE CHECKED FIRST BEFORE ANY HIERARCHY FILTERING!
  // ══════════════════════════════════════════════════════════════════
  if (user && isAdminUser(user)) {
    return items;
  }

  // Fallback user retrieval if user prop is transiently null
  let activeUser = user;
  if (!activeUser && typeof window !== 'undefined') {
    try {
      const storedStr = localStorage.getItem('crm_user') || localStorage.getItem('user') || sessionStorage.getItem('crm_user');
      if (storedStr) activeUser = JSON.parse(storedStr);
    } catch (e) {}
  }

  if (activeUser && isAdminUser(activeUser)) {
    return items;
  }

  // ⚠️ SECURITY MANDATE: If activeUser is missing/null, return [] (empty array)
  // NEVER return items when user is unauthenticated or loading!
  if (!activeUser) return [];

  // ══════════════════════════════════════════════════════════════════
  // MANAGER / EMPLOYEE HIERARCHY FILTER
  // Each user sees: their own records + all subordinates' records
  // ══════════════════════════════════════════════════════════════════

  // Get all users (backend list takes priority over fallback)
  const effectiveUsersList = Array.isArray(allUsers) && allUsers.length > 0
    ? allUsers
    : getCombinedEmployees([]);

  // Build team: [activeUser, ...all direct/indirect subordinates]
  const teamUsers = getSubordinateUsers(activeUser, effectiveUsersList);
  const todayStr = new Date().toISOString().split('T')[0];

  // Build fast Sets of all team member identifiers for O(1) lookup
  const teamIdSet = new Set(
    teamUsers.map(m => String(m.id || m._id || '').trim()).filter(Boolean)
  );
  const teamNameSet = new Set(
    teamUsers.map(m => String(m.name || '').trim().toLowerCase()).filter(Boolean)
  );
  const teamUsernameSet = new Set(
    teamUsers.map(m => String(m.username || '').trim().toLowerCase()).filter(Boolean)
  );
  const teamEmailSet = new Set(
    teamUsers.map(m => String(m.email || '').trim().toLowerCase()).filter(Boolean)
  );

  // ──────────────────────────────────────────────────────────────────
  // isTeamMember: STRICT hierarchy membership check.
  // ──────────────────────────────────────────────────────────────────
  const GENERIC_NAMES = new Set([
    'staff', 'unassigned', 'n/a', '—', '-', 'none', 'myself',
    'null', 'undefined', 'default-admin', 'admin', 'super admin', 'main admin', 'administrator'
  ]);

  const isTeamMember = (storedId, storedName, storedUsername = '') => {
    const sid       = String(storedId       || '').trim();
    const sname     = String(storedName     || '').trim().toLowerCase();
    const susername = String(storedUsername || '').trim().toLowerCase();

    // 1. Strict ID match (highest priority — MongoDB _id)
    if (sid && sid !== 'default-admin' && teamIdSet.has(sid)) return true;

    // 2. Strict exact name match (ignoring generic placeholders like "Staff", "Unassigned")
    if (sname && !GENERIC_NAMES.has(sname) && teamNameSet.has(sname)) return true;

    // 3. Strict exact username match
    if (susername && !GENERIC_NAMES.has(susername) && teamUsernameSet.has(susername)) return true;

    // 4. Strict exact email match
    if (sname && !GENERIC_NAMES.has(sname) && teamEmailSet.has(sname)) return true;
    if (susername && !GENERIC_NAMES.has(susername) && teamEmailSet.has(susername)) return true;

    return false;
  };

  return items.filter((item) => {
    // ── Step 1: Check effective (time-resolved) assignee ─────────────
    // Evaluates temporary assignment & expiry:
    // - While active: belongs exclusively to the new assignee (Person 2).
    // - When expired: automatically converts back to the original assigner (Person 1).
    const eff = resolveEffectiveAssignee(item, todayStr);
    if (isTeamMember(eff.assignedToId, eff.assignedTo, eff.assignedToUsername)) {
      return true;
    }

    // ── Step 2: Check Record Creator (ONLY for unassigned items) ──────
    // If the item has NO active assignee, the creator retains visibility so it's not lost
    const isUnassigned = !eff.assignedToId && (!eff.assignedTo || GENERIC_NAMES.has(String(eff.assignedTo).toLowerCase().trim()));
    if (isUnassigned && isTeamMember(item.createdById, item.createdBy)) {
      return true;
    }

    // ── Step 3: Legacy fallback — history scan ONLY for old records ───
    // Only used when the follow-up has NO top-level ID fields at all
    // (records created before IDs were stored).
    const hasNoTopLevelIds = !item.assignedToId && !item.createdById;
    if (hasNoTopLevelIds && Array.isArray(item.history) && item.history.length > 0) {
      return item.history.some(h =>
        isTeamMember(h.assignedToId, h.assignedTo, h.assignedToUsername || '') ||
        isTeamMember(h.createdById,  h.createdBy)
      );
    }

    return false;
  });
};

const TASKS_KEY = 'sanmora_crm_tasks_v1';

export const getStoredTasks = () => {
  if (typeof window === 'undefined') return [];
  if (_cachedTasks !== null) return _cachedTasks;
  const stored = localStorage.getItem(TASKS_KEY);
  if (!stored) {
    localStorage.setItem(TASKS_KEY, JSON.stringify([]));
    _cachedTasks = [];
    return [];
  }
  try {
    const parsed = JSON.parse(stored);
    const result = Array.isArray(parsed) ? parsed : [];
    _cachedTasks = result;
    return result;
  } catch (e) {
    _cachedTasks = [];
    return [];
  }
};

export const saveTask = (taskData, currentUser = null) => {
  const currentTasks = getStoredTasks();
  const creatorName = currentUser?.name || currentUser?.username || taskData?.createdBy || 'Staff';
  const creatorId = String(currentUser?.id || currentUser?._id || taskData?.createdById || '1');

  const assignedName = taskData?.assignedTo || creatorName;
  const assignedId = String(taskData?.assignedToId || creatorId);

  const newTask = {
    id: taskData?.id || `task-${Date.now()}`,
    completed: taskData?.completed || false,
    status: taskData?.status || 'To Do',
    starred: taskData?.starred || false,
    checklist: taskData?.checklist || [],
    createdBy: creatorName,
    createdById: creatorId,
    assignedTo: assignedName,
    assignedToId: assignedId,
    assignedToUsername: taskData?.assignedToUsername || currentUser?.username || '',
    createdAt: new Date().toISOString(),
    ...taskData
  };

  taskService.createTask(newTask).then(res => {
    if (res && res.success && res.data) {
      const serverTask = { ...res.data, id: String(res.data._id || res.data.id) };
      const updatedList = getStoredTasks().map(t => (t.id === newTask.id ? serverTask : t));
      _cachedTasks = updatedList;
      if (typeof window !== 'undefined') {
        safeLocalStorageSet(TASKS_KEY, updatedList);
        notifyStoreUpdated();
      }
    } else {
      syncCrmStoreWithBackendApi(null, true);
    }
  }).catch(e => console.warn('[MongoDB Task Create Error]:', e.message));

  const updated = [newTask, ...currentTasks];
  if (typeof window !== 'undefined') {
    safeLocalStorageSet(TASKS_KEY, updated);
    notifyStoreUpdated();
  }
  _cachedTasks = updated;
  return newTask;
};

export const updateTask = (taskId, updatedData) => {
  const currentTasks = getStoredTasks();
  let targetTask = null;
  const updated = currentTasks.map((t) => {
    if (String(t.id) === String(taskId) || String(t._id) === String(taskId)) {
      targetTask = { ...t, ...updatedData };
      return targetTask;
    }
    return t;
  });

  const mongoId = targetTask?._id || targetTask?.id || taskId;
  if (mongoId && !String(mongoId).startsWith('task-')) {
    taskService.updateTask(mongoId, updatedData).then(res => {
      if (res && res.success) syncCrmStoreWithBackendApi(null, true);
    }).catch(e => console.warn('[MongoDB Task Update Error]:', e.message));
  }

  if (typeof window !== 'undefined') {
    safeLocalStorageSet(TASKS_KEY, updated);
    notifyStoreUpdated();
  }
  _cachedTasks = updated;
  return updated;
};

export const deleteTask = (taskId) => {
  const currentTasks = getStoredTasks();
  const targetTask = currentTasks.find(t => String(t.id) === String(taskId) || String(t._id) === String(taskId));
  const updated = currentTasks.filter((t) => String(t.id) !== String(taskId) && String(t._id) !== String(taskId));

  const mongoId = targetTask?._id || targetTask?.id || taskId;
  if (mongoId && !String(mongoId).startsWith('task-')) {
    taskService.deleteTask(mongoId).then(res => {
      if (res && res.success) syncCrmStoreWithBackendApi(null, true);
    }).catch(e => console.warn('[MongoDB Task Delete Error]:', e.message));
  }

  if (typeof window !== 'undefined') {
    safeLocalStorageSet(TASKS_KEY, updated);
    notifyStoreUpdated();
  }
  _cachedTasks = updated;
  return updated;
};

// ── CUSTOMER PAYMENT LEDGER STORE (KHATA SYSTEM) ─────────────────
const LEDGER_KEY = 'sanmora_crm_ledger_v1';

export const getStoredLedgerAccounts = () => {
  if (typeof window === 'undefined') return {};
  if (_cachedLedgerAccounts !== null) return _cachedLedgerAccounts;
  const stored = localStorage.getItem(LEDGER_KEY);
  if (!stored) {
    _cachedLedgerAccounts = {};
    return {};
  }
  try {
    const parsed = JSON.parse(stored) || {};
    _cachedLedgerAccounts = parsed;
    return parsed;
  } catch (e) {
    _cachedLedgerAccounts = {};
    return {};
  }
};

export const getClientLedgerSummary = (targetOrId) => {
  if (typeof window === 'undefined' || !targetOrId) {
    return { exists: false, clientId: '', agreedProjectCost: 0, totalPaid: 0, remainingDues: 0, instalmentsCount: 0, latestPaymentMethod: 'UPI / GPay' };
  }

  const leads = getStoredLeads();
  const store = getStoredLedgerAccounts();

  let resolvedClientId = '';
  let matchedLead = null;

  if (typeof targetOrId === 'string') {
    resolvedClientId = targetOrId;
    matchedLead = leads.find((l) => String(l._id || l.id) === targetOrId || String(l.id) === targetOrId) || null;
  } else {
    const rawLeadId = String(targetOrId.leadId || '').trim();
    const rawId = String(targetOrId._id || targetOrId.id || '').trim();
    const rawInq = String(targetOrId.inquiryNo || '').trim();
    const isValidInq = rawInq && rawInq !== '#INQ-0000' && rawInq !== 'INQ-0000' && rawInq.toLowerCase() !== '#inq-0000';
    const cleanPhone = String(targetOrId.phone || targetOrId.primaryContact || '').replace(/\D/g, '');
    const cleanName = String(targetOrId.customerName || targetOrId.contactPerson || targetOrId.name || '').trim().toLowerCase();

    matchedLead = leads.find((l) => {
      const lIds = [String(l._id || ''), String(l.id || '')].filter(Boolean);
      if (rawLeadId && lIds.includes(rawLeadId)) return true;
      if (rawId && lIds.includes(rawId)) return true;
      if (isValidInq && l.inquiryNo && String(l.inquiryNo).trim().toLowerCase() === rawInq.toLowerCase()) {
        const lName = String(l.customerName || l.contactPerson || l.name || '').trim().toLowerCase();
        if (!cleanName || !lName || cleanName === lName) return true;
      }
      if (cleanPhone && cleanPhone.length === 10 && l.phone && String(l.phone).replace(/\D/g, '') === cleanPhone) {
        const lName = String(l.customerName || l.contactPerson || l.name || '').trim().toLowerCase();
        if (!cleanName || !lName || cleanName === lName) return true;
      }
      return false;
    }) || null;

    resolvedClientId = String(matchedLead?._id || matchedLead?.id || rawLeadId || rawId || '');
  }

  const candidateKeys = [
    resolvedClientId,
    String(matchedLead?.id || ''),
    String(matchedLead?._id || ''),
    typeof targetOrId === 'object' ? String(targetOrId?.leadId || '') : '',
    typeof targetOrId === 'object' ? String(targetOrId?.id || '') : ''
  ].filter(Boolean);

  let ledgerAcc = null;
  let matchedKey = resolvedClientId;
  for (const key of candidateKeys) {
    if (store[key]) {
      ledgerAcc = store[key];
      matchedKey = key;
      break;
    }
  }

  if (!ledgerAcc) {
    return {
      exists: false,
      clientId: resolvedClientId,
      agreedProjectCost: 0,
      totalPaid: 0,
      remainingDues: 0,
      instalmentsCount: 0,
      latestPaymentMethod: 'UPI / GPay'
    };
  }

  const calc = calculateRunningBalanceEntries(ledgerAcc.agreedProjectCost || 0, ledgerAcc.instalments || []);
  const instalmentsArr = Array.isArray(ledgerAcc.instalments) ? ledgerAcc.instalments : [];

  return {
    exists: true,
    clientId: matchedKey,
    agreedProjectCost: calc.totalAgreed,
    totalPaid: calc.totalClearedPaid,
    remainingDues: calc.remainingDues,
    instalmentsCount: instalmentsArr.length,
    latestPaymentMethod: instalmentsArr[0]?.paymentMethod || 'UPI / GPay'
  };
};

/**
 * Bi-directional Khata -> Customer & Follow-Up sync:
 * When payments or Agreed Project Cost are edited/deleted inside Khata Ledger,
 * reflect updated dealAmount / leadValue / advanceAmount back onto Customer & Followup records.
 */
const syncLedgerAmountsToLeadAndFollowup = (clientId, ledgerAccount) => {
  if (typeof window === 'undefined' || !clientId || !ledgerAccount) return;

  const calc = calculateRunningBalanceEntries(ledgerAccount.agreedProjectCost || 0, ledgerAccount.instalments || []);
  const syncedDealAmt = calc.totalAgreed;
  const syncedPaidAmt = calc.totalClearedPaid;
  const cleanCid = String(clientId).trim();

  // 1. Update matching Customer in Customers Directory
  const currentLeads = getStoredLeads();
  let matchedCustomer = null;
  const updatedLeads = currentLeads.map((l) => {
    const lId = String(l.id || '');
    const lMongoId = String(l._id || '');
    if (lId === cleanCid || lMongoId === cleanCid) {
      matchedCustomer = {
        ...l,
        leadValue: syncedDealAmt,
        dealAmount: syncedDealAmt,
        advanceAmount: syncedPaidAmt
      };
      return matchedCustomer;
    }
    return l;
  });

  if (matchedCustomer) {
    safeLocalStorageSet(LEADS_KEY, updatedLeads);
    _cachedLeads = updatedLeads;

    const mongoCustId = matchedCustomer._id || matchedCustomer.id;
    if (mongoCustId && !String(mongoCustId).startsWith('lead-')) {
      customerService.updateCustomer(mongoCustId, {
        leadValue: syncedDealAmt,
        dealAmount: syncedDealAmt,
        advanceAmount: syncedPaidAmt
      }).catch((e) => console.warn('[MongoDB Khata->Customer Sync Warning]:', e.message));
    }
  }

  // 2. Update matching Followup thread in Followups Store
  const currentFollowups = getStoredFollowups();
  const matchedInq = String(matchedCustomer?.inquiryNo || '').trim().toLowerCase();
  const isValidInq = matchedInq && matchedInq !== '#inq-0000' && matchedInq !== 'inq-0000';
  const matchedPhone = String(matchedCustomer?.phone || '').replace(/\D/g, '');
  const matchedName = String(matchedCustomer?.customerName || matchedCustomer?.contactPerson || '').trim().toLowerCase();

  let matchedThread = null;
  const updatedFollowups = currentFollowups.map((f) => {
    const fLeadId = String(f.leadId || '');
    const fInq = String(f.inquiryNo || '').trim().toLowerCase();
    const fPhone = String(f.phone || '').replace(/\D/g, '');
    const fName = String(f.customerName || '').trim().toLowerCase();

    const isMatch =
      fLeadId === cleanCid ||
      fLeadId === `lead-${cleanCid}` ||
      (isValidInq && fInq === matchedInq) ||
      (matchedPhone.length === 10 && fPhone === matchedPhone && (!matchedName || !fName || matchedName === fName));

    if (isMatch) {
      let updatedHistory = Array.isArray(f.history) ? [...f.history] : [];
      if (updatedHistory.length > 0) {
        const wonIdx = updatedHistory.findIndex((h) => {
          const st = String(h?.leadStatus || f.leadStatus || '').toLowerCase();
          return st.includes('done') || st.includes('won');
        });
        if (wonIdx >= 0) {
          updatedHistory[wonIdx] = {
            ...updatedHistory[wonIdx],
            dealAmount: syncedDealAmt,
            advanceAmount: syncedPaidAmt
          };
        }
      }

      matchedThread = {
        ...f,
        dealAmount: syncedDealAmt,
        advanceAmount: syncedPaidAmt,
        history: updatedHistory
      };
      return matchedThread;
    }
    return f;
  });

  if (matchedThread) {
    safeLocalStorageSet(FOLLOWUPS_KEY, updatedFollowups);
    _cachedFollowups = updatedFollowups;

    const mongoFupId = matchedThread._id || matchedThread.id;
    if (mongoFupId && !String(mongoFupId).startsWith('fup-')) {
      followupService.updateFollowup(mongoFupId, {
        dealAmount: syncedDealAmt,
        advanceAmount: syncedPaidAmt,
        ...(Array.isArray(matchedThread.history) && matchedThread.history.length > 0
          ? { history: matchedThread.history }
          : {})
      }).catch((e) => console.warn('[MongoDB Khata->Followup Sync Warning]:', e.message));
    }
  }
};

export const saveLedgerAccount = (clientId, accountData) => {
  if (typeof window === 'undefined' || !clientId) return null;
  const store = getStoredLedgerAccounts();
  const existing = store[clientId] || {};
  
  const updatedAccount = {
    ...existing,
    ...accountData,
    clientId,
    updatedAt: new Date().toISOString()
  };

  store[clientId] = updatedAccount;
  safeLocalStorageSet(LEDGER_KEY, store);
  _cachedLedgerAccounts = store;
  _lastSyncTimestamp = 0;

  // Keep linked Customer & Follow-Up Deal/Advance amounts synchronized with Khata
  syncLedgerAmountsToLeadAndFollowup(clientId, updatedAccount);

  // Persist asynchronously to MongoDB backend
  if (clientId && !String(clientId).startsWith('lead-')) {
    ledgerService.saveLedgerAccount(clientId, updatedAccount).then(res => {
      if (res && res.success && res.data) {
        const latestStore = getStoredLedgerAccounts();
        latestStore[clientId] = { ...latestStore[clientId], ...res.data, id: String(res.data._id || clientId) };
        safeLocalStorageSet(LEDGER_KEY, latestStore);
        _cachedLedgerAccounts = latestStore;
        notifyStoreUpdated();
      }
    }).catch(e => {
      console.warn('[MongoDB Ledger Save Warning]:', e.message);
    });
  }

  notifyStoreUpdated();
  return updatedAccount;
};

/**
 * Non-destructively syncs Deal Done (Won) pricing & optional advance payment into Customer Ledger.
 * Preserves multi-part Khata instalments and syncs single-part/initial edits safely.
 */
export const syncDealDoneToLedger = (clientId, dealData = {}) => {
  if (typeof window === 'undefined' || !clientId) return null;
  const dealAmount = Number(dealData.dealAmount) || 0;
  const advanceAmount = Math.min(dealAmount > 0 ? dealAmount : Infinity, Math.max(0, Number(dealData.advanceAmount) || 0));
  if (dealAmount <= 0 && advanceAmount <= 0) return null;

  const todayStr = new Date().toISOString().split('T')[0];
  const store = getStoredLedgerAccounts();
  const existing = store[clientId] || null;
  const existingInstalments = Array.isArray(existing?.instalments) ? [...existing.instalments] : [];
  const syncIso = new Date().toISOString();

  const existingCost = Number(existing?.agreedProjectCost) || 0;
  const allowCostUpdate = dealData.explicitAmountEdit === true && dealAmount > 0;
  const nextAgreedCost = allowCostUpdate ? dealAmount : (existingCost > 0 ? existingCost : dealAmount);

  const existingCalc = calculateRunningBalanceEntries(existingCost, existingInstalments);
  const advanceDiffersFromExisting = advanceAmount !== existingCalc.totalClearedPaid;
  const canReplaceSingleAdvance = Boolean(existing && existingInstalments.length === 1 && dealData.explicitAmountEdit === true && advanceDiffersFromExisting);
  const shouldSkipInstalmentAppend = Boolean(existing && (existingInstalments.length > 1 || (existingInstalments.length === 1 && !advanceDiffersFromExisting)));

  const advanceInstalment = (advanceAmount > 0 || canReplaceSingleAdvance)
    ? {
        id: (canReplaceSingleAdvance && existingInstalments[0]?.id)
          ? existingInstalments[0].id
          : `inst-adv-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        title: (canReplaceSingleAdvance && existingInstalments[0]?.title)
          ? existingInstalments[0].title
          : 'Advance Payment (Deal Won)',
        amount: advanceAmount,
        date: (canReplaceSingleAdvance && existingInstalments[0]?.date) ? existingInstalments[0].date : (dealData.followupDate || todayStr),
        paymentMethod: dealData.paymentMethod || existingInstalments[0]?.paymentMethod || 'UPI / GPay',
        utrNo: dealData.utrNo || existingInstalments[0]?.utrNo || '',
        deductionNotes: (canReplaceSingleAdvance && existingInstalments[0]?.deductionNotes) ? existingInstalments[0].deductionNotes : 'Advance recorded on Deal Done',
        sourceHistId: dealData.histId || existingInstalments[0]?.sourceHistId || '',
        recordedBy: dealData.recordedBy || '',
        recordedById: dealData.recordedById || '',
        status: 'Record Payment'
      }
    : null;

  let nextInstalments = existingInstalments;
  if (canReplaceSingleAdvance) {
    nextInstalments = advanceAmount > 0
      ? [{ ...existingInstalments[0], ...advanceInstalment }]
      : [];
  } else if (advanceInstalment && advanceAmount > 0 && !shouldSkipInstalmentAppend) {
    const alreadyHasAdv = existingInstalments.some((i) =>
      (advanceInstalment.sourceHistId && i.sourceHistId === advanceInstalment.sourceHistId) ||
      (advanceInstalment.id && i.id === advanceInstalment.id)
    );
    if (!alreadyHasAdv) {
      nextInstalments = [...existingInstalments, advanceInstalment];
    }
  }

  const nextProjectName = (existing?.projectName && existing.projectName !== 'Project Development')
    ? existing.projectName
    : (dealData.projectName || existing?.projectName || 'Project Development');

  const updatedAccount = {
    ...(existing || {}),
    clientId,
    projectName: nextProjectName,
    agreedProjectCost: nextAgreedCost,
    contractDate: existing?.contractDate || dealData.followupDate || todayStr,
    lastDealSyncedAt: existing?.lastDealSyncedAt || syncIso,
    instalments: nextInstalments,
    updatedAt: syncIso
  };

  store[clientId] = updatedAccount;
  safeLocalStorageSet(LEDGER_KEY, store);
  _cachedLedgerAccounts = store;
  _lastSyncTimestamp = 0;

  syncLedgerAmountsToLeadAndFollowup(clientId, updatedAccount);

  if (clientId && !String(clientId).startsWith('lead-')) {
    ledgerService.saveLedgerAccount(clientId, {
      ...updatedAccount,
      _syncDealMode: true,
      _allowCostUpdate: allowCostUpdate,
      _replaceSingleAdvance: canReplaceSingleAdvance,
      _skipInstalmentAppend: shouldSkipInstalmentAppend,
      advanceInstalment
    }).then(res => {
      if (res && res.success && res.data) {
        const latestStore = getStoredLedgerAccounts();
        latestStore[clientId] = { ...latestStore[clientId], ...res.data, id: String(res.data._id || clientId) };
        safeLocalStorageSet(LEDGER_KEY, latestStore);
        _cachedLedgerAccounts = latestStore;
        notifyStoreUpdated();
      }
    }).catch(e => {
      console.warn('[MongoDB Deal Ledger Sync Warning]:', e.message);
    });
  }

  notifyStoreUpdated();
  return updatedAccount;
};

export const deleteLedgerTransaction = (clientId, txId) => {
  if (typeof window === 'undefined' || !clientId) return null;
  const store = getStoredLedgerAccounts();
  const existing = store[clientId];
  if (!existing || !Array.isArray(existing.instalments)) return null;

  existing.instalments = existing.instalments.filter((inst) => inst.id !== txId && inst._id !== txId);
  existing.updatedAt = new Date().toISOString();
  store[clientId] = existing;
  safeLocalStorageSet(LEDGER_KEY, store);
  _cachedLedgerAccounts = store;
  _lastSyncTimestamp = 0;

  // Keep linked Customer & Follow-Up Paid/Advance amount updated when deleting from Khata
  syncLedgerAmountsToLeadAndFollowup(clientId, existing);

  // Persist asynchronously to MongoDB backend
  if (clientId && !String(clientId).startsWith('lead-')) {
    ledgerService.deleteInstalment(clientId, txId).then(res => {
      if (res && res.success && res.data) {
        const latestStore = getStoredLedgerAccounts();
        latestStore[clientId] = { ...latestStore[clientId], ...res.data, id: String(res.data._id || clientId) };
        safeLocalStorageSet(LEDGER_KEY, latestStore);
        _cachedLedgerAccounts = latestStore;
        syncLedgerAmountsToLeadAndFollowup(clientId, latestStore[clientId]);
        notifyStoreUpdated();
      }
    }).catch(e => {
      console.warn('[MongoDB Ledger Delete Warning]:', e.message);
    });
  }

  notifyStoreUpdated();
  return existing;
};

/**
 * Calculates dynamic step-by-step running balance for client payments:
 * Example:
 * Total Agreed Project Cost = ₹50,000
 * Instalment 1: ₹10,000 ➔ Running Dues = ₹40,000
 * Instalment 2: ₹10,000 ➔ Running Dues = ₹30,000
 * Instalment 3: ₹30,000 ➔ Running Dues = ₹0 (Settled)
 */
export const calculateRunningBalanceEntries = (agreedCost = 0, instalments = []) => {
  const totalAgreed = Number(agreedCost) || 0;
  let currentRunningDues = totalAgreed;
  let totalClearedPaid = 0;

  // Sort instalments chronologically
  const sortedInstalments = [...instalments].sort((a, b) => new Date(a.date || a.createdAt || 0) - new Date(b.date || b.createdAt || 0));

  const processedEntries = sortedInstalments.map((inst, idx) => {
    const amt = Number(inst.amount) || 0;
    const isCleared = inst.status === 'Record Payment' || inst.status === 'Cleared' || inst.cleared !== false;
    
    if (isCleared) {
      totalClearedPaid += amt;
      currentRunningDues = Math.max(0, currentRunningDues - amt);
    }

    return {
      ...inst,
      partIndex: idx + 1,
      partTitle: inst.title || `Part ${idx + 1}`,
      amount: amt,
      cleared: isCleared,
      runningDuesBalance: currentRunningDues
    };
  });

  const remainingDues = Math.max(0, totalAgreed - totalClearedPaid);

  return {
    totalAgreed,
    totalClearedPaid,
    remainingDues,
    isFullyPaid: totalAgreed > 0 && remainingDues === 0,
    processedEntries
  };
};

// ── USER MONTHLY SALES TARGETS STORE ─────────────────
const TARGETS_KEY = 'sanmora_crm_targets_v1';
let _cachedTargets = null;

export const getStoredUserTargets = () => {
  if (typeof window === 'undefined') return {};
  if (_cachedTargets !== null) return _cachedTargets;
  const stored = localStorage.getItem(TARGETS_KEY);
  if (!stored) {
    _cachedTargets = {};
    return {};
  }
  try {
    const parsed = JSON.parse(stored) || {};
    _cachedTargets = parsed;
    return parsed;
  } catch (e) {
    _cachedTargets = {};
    return {};
  }
};

export const saveStoredUserTarget = (userObjOrId, year, month, targetAmount) => {
  if (typeof window === 'undefined' || !userObjOrId) return null;

  const store = getStoredUserTargets();
  const numVal = parseFloat(targetAmount) || 0;
  const targetYear = parseInt(year, 10);
  const targetMonth = parseInt(month, 10);

  const keysToSave = [];
  if (typeof userObjOrId === 'object' && userObjOrId !== null) {
    if (userObjOrId._id) keysToSave.push(String(userObjOrId._id));
    if (userObjOrId.id) keysToSave.push(String(userObjOrId.id));
    if (userObjOrId.name) keysToSave.push(String(userObjOrId.name).toLowerCase().trim());
    if (userObjOrId.email) keysToSave.push(String(userObjOrId.email).toLowerCase().trim());
  } else {
    keysToSave.push(String(userObjOrId));
  }

  keysToSave.forEach(k => {
    if (!k) return;
    const userTargets = store[k] || [];
    const existingIdx = userTargets.findIndex(t => t.year === targetYear && t.month === targetMonth);

    if (existingIdx > -1) {
      userTargets[existingIdx] = { year: targetYear, month: targetMonth, targetAmount: numVal, updatedAt: new Date().toISOString() };
    } else {
      userTargets.push({ year: targetYear, month: targetMonth, targetAmount: numVal, updatedAt: new Date().toISOString() });
    }
    store[k] = userTargets;
  });

  safeLocalStorageSet(TARGETS_KEY, store);
  _cachedTargets = store;
  return store;
};

export const getUserMonthlyTargetAmount = (userObj, year, month) => {
  if (!userObj) return 0;
  const targetYear = parseInt(year, 10);
  const targetMonth = parseInt(month, 10);

  // 1. Check userObj.monthlyTargets array from DB
  const dbTargets = userObj.monthlyTargets || userObj.userObj?.monthlyTargets || [];
  const dbMatch = dbTargets.find(t => t.year === targetYear && t.month === targetMonth);
  if (dbMatch && Number(dbMatch.targetAmount) > 0) {
    return Number(dbMatch.targetAmount);
  }

  // 2. Check Local Storage Targets for _id, id, name, or email
  const idsToCheck = [
    String(userObj._id || ''),
    String(userObj.id || ''),
    String(userObj.name || '').toLowerCase().trim(),
    String(userObj.email || '').toLowerCase().trim()
  ].filter(Boolean);

  const localStore = getStoredUserTargets();
  for (const k of Object.keys(localStore)) {
    const kClean = k.toLowerCase().trim();
    if (idsToCheck.some(id => id === kClean)) {
      const userList = localStore[k] || [];
      const match = userList.find(t => t.year === targetYear && t.month === targetMonth);
      if (match && Number(match.targetAmount) > 0) {
        return Number(match.targetAmount);
      }
    }
  }

  return 0;
};

// ── ANNOUNCEMENT LOCAL STORAGE HELPERS ──
let _cachedAnnouncements = null;

export const getStoredAnnouncements = () => {
  if (typeof window === 'undefined') return [];
  if (_cachedAnnouncements !== null) return _cachedAnnouncements;
  const stored = localStorage.getItem(ANNOUNCEMENTS_KEY);
  if (!stored) {
    safeLocalStorageSet(ANNOUNCEMENTS_KEY, []);
    _cachedAnnouncements = [];
    return [];
  }
  try {
    const parsed = JSON.parse(stored);
    _cachedAnnouncements = Array.isArray(parsed) ? parsed : [];
    return _cachedAnnouncements;
  } catch (e) {
    _cachedAnnouncements = [];
    return [];
  }
};

export const getActiveAnnouncementsStore = () => {
  const all = getStoredAnnouncements();
  const now = Date.now();
  return all.filter(a => {
    if (a.isActive === false) return false;
    const pubTime = new Date(a.publishedAt || a.createdAt || Date.now()).getTime();
    const durationMs = (Number(a.durationHours) || 44) * 60 * 60 * 1000;
    const expiryTime = a.expiresAt ? new Date(a.expiresAt).getTime() : (pubTime + durationMs);
    return expiryTime > now;
  });
};

export const saveAnnouncement = (payload, currentUser) => {
  if (typeof window === 'undefined') return null;
  const current = getStoredAnnouncements();
  const pubDate = new Date();
  const duration = Number(payload.durationHours) || 44;
  const expDate = new Date(pubDate.getTime() + duration * 60 * 60 * 1000);

  const newAnn = {
    id: payload.id || `ann-${Date.now()}`,
    _id: payload._id || `ann-${Date.now()}`,
    text: (payload.text || '').trim(),
    category: payload.category || 'Celebration',
    durationHours: duration,
    publishedAt: pubDate.toISOString(),
    expiresAt: expDate.toISOString(),
    isActive: true,
    createdByName: currentUser?.name || 'Admin',
    createdById: currentUser?.id || currentUser?._id || 'admin'
  };

  const updated = [newAnn, ...current];
  safeLocalStorageSet(ANNOUNCEMENTS_KEY, updated);
  _cachedAnnouncements = updated;
  return newAnn;
};

export const updateAnnouncementStore = (id, payload) => {
  if (typeof window === 'undefined') return null;
  const current = getStoredAnnouncements();
  const updated = current.map(item => {
    if (item.id === id || item._id === id) {
      const pubTime = item.publishedAt ? new Date(item.publishedAt).getTime() : Date.now();
      const dur = payload.durationHours !== undefined ? Number(payload.durationHours) : (item.durationHours || 44);
      const expDate = new Date(pubTime + dur * 60 * 60 * 1000).toISOString();
      return {
        ...item,
        ...payload,
        durationHours: dur,
        expiresAt: expDate
      };
    }
    return item;
  });
  safeLocalStorageSet(ANNOUNCEMENTS_KEY, updated);
  _cachedAnnouncements = updated;
  return updated;
};

export const deleteAnnouncementStore = (id) => {
  if (typeof window === 'undefined') return null;
  const current = getStoredAnnouncements();
  const updated = current.filter(item => item.id !== id && item._id !== id);
  safeLocalStorageSet(ANNOUNCEMENTS_KEY, updated);
  _cachedAnnouncements = updated;
  return updated;
};

export { formatDateDMY, formatDateTimeDMY } from './dateUtils';





