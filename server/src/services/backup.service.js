const mongoose = require('mongoose');
const Customer = require('../models/Customer.model');
const Followup = require('../models/Followup.model');
const Ledger = require('../models/Ledger.model');
const Task = require('../models/Task.model');
const User = require('../models/User.model');

const EXCEL_CELL_MAX = 32000;

const normalizeLast10Digits = (rawPhone) => {
  const digits = String(rawPhone || '').replace(/\D/g, '');
  if (digits.length < 7) return '';
  return digits.length > 10 ? digits.slice(-10) : digits;
};

const isPlaceholderInquiryNo = (inq) => {
  const s = String(inq || '').trim().toLowerCase();
  return !s || s === '#inq-0000' || s === 'inq-0000';
};

const safeJsonStringify = (value, fallback = '[]') => {
  try {
    const str = JSON.stringify(value ?? (fallback === '{}' ? {} : []));
    if (str.length <= EXCEL_CELL_MAX) return str;
    if (Array.isArray(value)) {
      // Keep most recent items if extraordinarily large so Excel never rejects cell width
      let trimmed = [...value];
      while (trimmed.length > 0 && JSON.stringify(trimmed).length > EXCEL_CELL_MAX) {
        trimmed = trimmed.slice(1);
      }
      return JSON.stringify(trimmed);
    }
    return fallback;
  } catch {
    return fallback;
  }
};

const safeParseJson = (raw, fallback) => {
  if (raw === null || raw === undefined || raw === '') return fallback;
  if (typeof raw === 'object') return raw;
  try {
    return JSON.parse(String(raw));
  } catch {
    return fallback;
  }
};

const toBool = (val) => {
  if (typeof val === 'boolean') return val;
  const s = String(val || '').trim().toLowerCase();
  return s === 'true' || s === '1' || s === 'yes';
};

const toNum = (val, fallback = 0) => {
  if (val === null || val === undefined || val === '') return fallback;
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
};

const toStr = (val, fallback = '') => {
  if (val === null || val === undefined) return fallback;
  return String(val).trim();
};

const serializeCustomerForExport = (c) => ({
  recordId: String(c._id || ''),
  inquiryNo: c.inquiryNo || '',
  customerName: c.customerName || '',
  contactPerson: c.contactPerson || '',
  company: c.company || '',
  companyName: c.companyName || '',
  phone: c.phone || '',
  primaryContact: c.primaryContact || '',
  email: c.email || '',
  address: c.address || '',
  state: c.state || '',
  city: c.city || '',
  pincode: c.pincode || '',
  productInquiry: c.productInquiry || '',
  requirementDetails: c.requirementDetails || '',
  leadStatus: c.leadStatus || 'Warm',
  status: c.status || 'Active',
  leadValue: toNum(c.leadValue, 0),
  dealAmount: toNum(c.dealAmount, 0),
  advanceAmount: toNum(c.advanceAmount, 0),
  wasEverDealDone: Boolean(c.wasEverDealDone),
  assignedTo: c.assignedTo || 'Staff',
  assignedToId: c.assignedToId || '',
  createdBy: c.createdBy || 'Staff',
  createdById: c.createdById || '',
  originalAssignerName: c.originalAssignerName || '',
  originalAssignerId: c.originalAssignerId || '',
  assignedUntilDate: c.assignedUntilDate || '',
  isTransferredLead: Boolean(c.isTransferredLead),
  transferredFrom: c.transferredFrom || '',
  transferredFromId: c.transferredFromId || '',
  transferSplitJson: c.transferSplit ? safeJsonStringify(c.transferSplit, 'null') : '',
  createdAt: c.createdAt ? new Date(c.createdAt).toISOString() : '',
  updatedAt: c.updatedAt ? new Date(c.updatedAt).toISOString() : ''
});

const serializeFollowupForExport = (f) => ({
  recordId: String(f._id || ''),
  leadId: f.leadId || '',
  inquiryNo: f.inquiryNo || '',
  customerName: f.customerName || '',
  phone: f.phone || '',
  company: f.company || 'Enterprise Account',
  email: f.email || '',
  assignedTo: f.assignedTo || 'Staff',
  assignedToId: f.assignedToId || '',
  createdBy: f.createdBy || 'Staff',
  createdById: f.createdById || '',
  originalAssignerName: f.originalAssignerName || '',
  originalAssignerId: f.originalAssignerId || '',
  assignedUntilDate: f.assignedUntilDate || '',
  followupDate: f.followupDate || '',
  followupType: f.followupType || 'Telephonic',
  nextFollowupDate: f.nextFollowupDate || '',
  preferredTime: f.preferredTime || '',
  notes: f.notes || '',
  leadStatus: f.leadStatus || 'Warm',
  status: f.status || 'Active',
  dealAmount: toNum(f.dealAmount, 0),
  advanceAmount: toNum(f.advanceAmount, 0),
  closingReason: f.closingReason || '',
  wasEverDealDone: Boolean(f.wasEverDealDone),
  isTransferredLead: Boolean(f.isTransferredLead),
  transferredFrom: f.transferredFrom || '',
  transferredFromId: f.transferredFromId || '',
  transferSplitJson: f.transferSplit ? safeJsonStringify(f.transferSplit, 'null') : '',
  historyJson: safeJsonStringify(Array.isArray(f.history) ? f.history : [], '[]'),
  createdAt: f.createdAt ? new Date(f.createdAt).toISOString() : '',
  updatedAt: f.updatedAt ? new Date(f.updatedAt).toISOString() : ''
});

const serializeLedgerForExport = (l) => ({
  recordId: String(l._id || ''),
  clientId: String(l.clientId || ''),
  projectName: l.projectName || 'Project Development',
  agreedProjectCost: toNum(l.agreedProjectCost, 0),
  contractDate: l.contractDate || '',
  lastDealSyncedAt: l.lastDealSyncedAt || '',
  createdBy: l.createdBy || 'Staff',
  createdById: l.createdById || '',
  instalmentsJson: safeJsonStringify(Array.isArray(l.instalments) ? l.instalments : [], '[]'),
  createdAt: l.createdAt ? new Date(l.createdAt).toISOString() : '',
  updatedAt: l.updatedAt ? new Date(l.updatedAt).toISOString() : ''
});

const serializeTaskForExport = (t) => ({
  recordId: String(t._id || ''),
  title: t.title || '',
  category: t.category || 'FollowUp Call',
  priority: t.priority || 'Hot',
  description: t.description || '',
  assignedTo: t.assignedTo || '',
  assignedToId: t.assignedToId || '',
  assignedToUsername: t.assignedToUsername || '',
  createdBy: t.createdBy || '',
  createdById: t.createdById || '',
  originalAssignerName: t.originalAssignerName || '',
  originalAssignerId: t.originalAssignerId || '',
  assignedUntilDate: t.assignedUntilDate || '',
  dueDate: t.dueDate || '',
  dueTime: t.dueTime || '',
  notes: t.notes || '',
  status: t.status || 'To Do',
  starred: Boolean(t.starred),
  checklistJson: safeJsonStringify(Array.isArray(t.checklist) ? t.checklist : [], '[]'),
  subtasksJson: safeJsonStringify(Array.isArray(t.subtasks) ? t.subtasks : [], '[]'),
  createdAt: t.createdAt ? new Date(t.createdAt).toISOString() : '',
  updatedAt: t.updatedAt ? new Date(t.updatedAt).toISOString() : ''
});

const resolveRestoredObjectId = (rawId) => {
  const s = toStr(rawId);
  if (mongoose.Types.ObjectId.isValid(s) && String(new mongoose.Types.ObjectId(s)) === s) {
    return new mongoose.Types.ObjectId(s);
  }
  return new mongoose.Types.ObjectId();
};

/**
 * Pure non-destructive planner: identifies missing/new rows vs duplicates against live DB & batch itself.
 */
const computeBackupImportPlan = ({ incoming = {}, existing = {} }) => {
  const existingCustomers = existing.customers || [];
  const existingFollowups = existing.followups || [];
  const existingLedgers = existing.ledgers || [];
  const existingTasks = existing.tasks || [];

  // Build fast duplicate lookup sets for existing DB records
  const custIds = new Set();
  const custInqs = new Set();
  const custPhoneNames = new Set();
  const custEmailNames = new Set();

  const registerCustomerKeys = (doc) => {
    const idStr = toStr(doc._id || doc.recordId);
    if (idStr) custIds.add(idStr);
    const inq = toStr(doc.inquiryNo);
    if (!isPlaceholderInquiryNo(inq)) custInqs.add(inq.toLowerCase());
    const nameKey = toStr(doc.customerName || doc.contactPerson).toLowerCase();
    const p10 = normalizeLast10Digits(doc.phone || doc.primaryContact);
    if (p10 && nameKey) custPhoneNames.add(`${p10}::${nameKey}`);
    const em = toStr(doc.email).toLowerCase();
    if (em && nameKey) custEmailNames.add(`${em}::${nameKey}`);
  };
  existingCustomers.forEach(registerCustomerKeys);

  const fupIds = new Set();
  const fupLeadIds = new Set();
  const fupInqs = new Set();
  const fupPhoneNames = new Set();

  const registerFollowupKeys = (doc) => {
    const idStr = toStr(doc._id || doc.recordId);
    if (idStr) fupIds.add(idStr);
    const lid = toStr(doc.leadId);
    if (lid) fupLeadIds.add(lid);
    const inq = toStr(doc.inquiryNo);
    if (!isPlaceholderInquiryNo(inq)) fupInqs.add(inq.toLowerCase());
    const nameKey = toStr(doc.customerName).toLowerCase();
    const p10 = normalizeLast10Digits(doc.phone);
    if (p10 && nameKey) fupPhoneNames.add(`${p10}::${nameKey}`);
  };
  existingFollowups.forEach(registerFollowupKeys);

  const ledgerIds = new Set();
  const ledgerClientIds = new Set();
  const registerLedgerKeys = (doc) => {
    const idStr = toStr(doc._id || doc.recordId);
    if (idStr) ledgerIds.add(idStr);
    const cid = toStr(doc.clientId);
    if (cid) ledgerClientIds.add(cid);
  };
  existingLedgers.forEach(registerLedgerKeys);

  const taskIds = new Set();
  const taskComposite = new Set();
  const registerTaskKeys = (doc) => {
    const idStr = toStr(doc._id || doc.recordId);
    if (idStr) taskIds.add(idStr);
    const titleKey = toStr(doc.title).toLowerCase();
    if (titleKey) {
      taskComposite.add(`${titleKey}::${toStr(doc.assignedToId)}::${toStr(doc.dueDate)}`);
    }
  };
  existingTasks.forEach(registerTaskKeys);

  const toInsert = { customers: [], followups: [], ledgers: [], tasks: [] };
  const skipped = { customers: 0, followups: 0, ledgers: 0, tasks: 0 };
  const invalid = { customers: [], followups: [], ledgers: [], tasks: [] };

  // 1. Customers
  (incoming.customers || []).forEach((row, idx) => {
    const rowNum = idx + 2;
    const customerName = toStr(row.customerName || row.contactPerson);
    if (!customerName) {
      invalid.customers.push({ row: rowNum, reason: 'Missing customerName' });
      return;
    }

    const recId = toStr(row.recordId || row._id);
    const inq = toStr(row.inquiryNo);
    const nameKey = customerName.toLowerCase();
    const p10 = normalizeLast10Digits(row.phone || row.primaryContact);
    const em = toStr(row.email).toLowerCase();

    const isDup =
      (recId && custIds.has(recId)) ||
      (!isPlaceholderInquiryNo(inq) && custInqs.has(inq.toLowerCase())) ||
      (p10 && custPhoneNames.has(`${p10}::${nameKey}`)) ||
      (em && custEmailNames.has(`${em}::${nameKey}`));

    if (isDup) {
      skipped.customers++;
      return;
    }

    const doc = {
      _id: resolveRestoredObjectId(recId),
      inquiryNo: inq,
      customerName,
      contactPerson: toStr(row.contactPerson || customerName),
      company: toStr(row.company || row.companyName || 'Enterprise Account'),
      companyName: toStr(row.companyName || row.company),
      phone: toStr(row.phone),
      primaryContact: toStr(row.primaryContact),
      email: em,
      address: toStr(row.address),
      state: toStr(row.state),
      city: toStr(row.city),
      pincode: toStr(row.pincode),
      productInquiry: toStr(row.productInquiry),
      requirementDetails: toStr(row.requirementDetails),
      leadStatus: toStr(row.leadStatus || 'Warm'),
      status: toStr(row.status || 'Active'),
      leadValue: toNum(row.leadValue, 0),
      dealAmount: toNum(row.dealAmount, 0),
      advanceAmount: toNum(row.advanceAmount, 0),
      wasEverDealDone: toBool(row.wasEverDealDone),
      assignedTo: toStr(row.assignedTo || 'Staff'),
      assignedToId: toStr(row.assignedToId),
      createdBy: toStr(row.createdBy || 'Staff'),
      createdById: toStr(row.createdById),
      originalAssignerName: toStr(row.originalAssignerName),
      originalAssignerId: toStr(row.originalAssignerId),
      assignedUntilDate: toStr(row.assignedUntilDate),
      isTransferredLead: toBool(row.isTransferredLead),
      transferredFrom: toStr(row.transferredFrom),
      transferredFromId: toStr(row.transferredFromId),
      transferSplit: safeParseJson(row.transferSplitJson || row.transferSplit, null)
    };
    registerCustomerKeys(doc);
    toInsert.customers.push(doc);
  });

  // 2. Followups
  (incoming.followups || []).forEach((row, idx) => {
    const rowNum = idx + 2;
    const customerName = toStr(row.customerName);
    if (!customerName) {
      invalid.followups.push({ row: rowNum, reason: 'Missing customerName' });
      return;
    }

    const recId = toStr(row.recordId || row._id);
    const lid = toStr(row.leadId);
    const inq = toStr(row.inquiryNo);
    const nameKey = customerName.toLowerCase();
    const p10 = normalizeLast10Digits(row.phone);

    const isDup =
      (recId && fupIds.has(recId)) ||
      (lid && fupLeadIds.has(lid)) ||
      (!isPlaceholderInquiryNo(inq) && fupInqs.has(inq.toLowerCase())) ||
      (p10 && fupPhoneNames.has(`${p10}::${nameKey}`));

    if (isDup) {
      skipped.followups++;
      return;
    }

    const parsedHistory = safeParseJson(row.historyJson || row.history, []);
    const doc = {
      _id: resolveRestoredObjectId(recId),
      leadId: lid,
      inquiryNo: inq,
      customerName,
      phone: toStr(row.phone),
      company: toStr(row.company || 'Enterprise Account'),
      email: toStr(row.email),
      assignedTo: toStr(row.assignedTo || 'Staff'),
      assignedToId: toStr(row.assignedToId),
      createdBy: toStr(row.createdBy || 'Staff'),
      createdById: toStr(row.createdById),
      originalAssignerName: toStr(row.originalAssignerName),
      originalAssignerId: toStr(row.originalAssignerId),
      assignedUntilDate: toStr(row.assignedUntilDate),
      followupDate: toStr(row.followupDate),
      followupType: toStr(row.followupType || 'Telephonic'),
      nextFollowupDate: toStr(row.nextFollowupDate),
      preferredTime: toStr(row.preferredTime),
      notes: toStr(row.notes),
      leadStatus: toStr(row.leadStatus || 'Warm'),
      status: toStr(row.status || 'Active'),
      dealAmount: toNum(row.dealAmount, 0),
      advanceAmount: toNum(row.advanceAmount, 0),
      closingReason: toStr(row.closingReason),
      wasEverDealDone: toBool(row.wasEverDealDone),
      isTransferredLead: toBool(row.isTransferredLead),
      transferredFrom: toStr(row.transferredFrom),
      transferredFromId: toStr(row.transferredFromId),
      transferSplit: safeParseJson(row.transferSplitJson || row.transferSplit, null),
      history: Array.isArray(parsedHistory) ? parsedHistory : []
    };
    registerFollowupKeys(doc);
    toInsert.followups.push(doc);
  });

  // 3. Ledgers
  (incoming.ledgers || []).forEach((row, idx) => {
    const rowNum = idx + 2;
    const clientId = toStr(row.clientId);
    if (!clientId) {
      invalid.ledgers.push({ row: rowNum, reason: 'Missing clientId' });
      return;
    }

    const recId = toStr(row.recordId || row._id);
    const isDup = (recId && ledgerIds.has(recId)) || ledgerClientIds.has(clientId);
    if (isDup) {
      skipped.ledgers++;
      return;
    }

    const parsedInstalments = safeParseJson(row.instalmentsJson || row.instalments, []);
    const doc = {
      _id: resolveRestoredObjectId(recId),
      clientId,
      projectName: toStr(row.projectName || 'Project Development'),
      agreedProjectCost: toNum(row.agreedProjectCost, 0),
      contractDate: toStr(row.contractDate),
      lastDealSyncedAt: toStr(row.lastDealSyncedAt),
      createdBy: toStr(row.createdBy || 'Staff'),
      createdById: toStr(row.createdById),
      instalments: Array.isArray(parsedInstalments) ? parsedInstalments : []
    };
    registerLedgerKeys(doc);
    toInsert.ledgers.push(doc);
  });

  // 4. Tasks
  (incoming.tasks || []).forEach((row, idx) => {
    const rowNum = idx + 2;
    const title = toStr(row.title);
    if (!title) {
      invalid.tasks.push({ row: rowNum, reason: 'Missing title' });
      return;
    }

    const recId = toStr(row.recordId || row._id);
    const compKey = `${title.toLowerCase()}::${toStr(row.assignedToId)}::${toStr(row.dueDate)}`;
    const isDup = (recId && taskIds.has(recId)) || taskComposite.has(compKey);
    if (isDup) {
      skipped.tasks++;
      return;
    }

    const parsedChecklist = safeParseJson(row.checklistJson || row.checklist, []);
    const parsedSubtasks = safeParseJson(row.subtasksJson || row.subtasks, []);
    const doc = {
      _id: resolveRestoredObjectId(recId),
      title,
      category: toStr(row.category || 'FollowUp Call'),
      priority: toStr(row.priority || 'Hot'),
      description: toStr(row.description),
      assignedTo: toStr(row.assignedTo),
      assignedToId: toStr(row.assignedToId),
      assignedToUsername: toStr(row.assignedToUsername),
      createdBy: toStr(row.createdBy),
      createdById: toStr(row.createdById),
      originalAssignerName: toStr(row.originalAssignerName),
      originalAssignerId: toStr(row.originalAssignerId),
      assignedUntilDate: toStr(row.assignedUntilDate),
      dueDate: toStr(row.dueDate),
      dueTime: toStr(row.dueTime),
      notes: toStr(row.notes),
      status: toStr(row.status || 'To Do'),
      starred: toBool(row.starred),
      checklist: Array.isArray(parsedChecklist) ? parsedChecklist : [],
      subtasks: Array.isArray(parsedSubtasks) ? parsedSubtasks : []
    };
    registerTaskKeys(doc);
    toInsert.tasks.push(doc);
  });

  const stats = {
    customers: {
      incoming: (incoming.customers || []).length,
      toRestore: toInsert.customers.length,
      skippedDuplicates: skipped.customers,
      invalid: invalid.customers.length
    },
    followups: {
      incoming: (incoming.followups || []).length,
      toRestore: toInsert.followups.length,
      skippedDuplicates: skipped.followups,
      invalid: invalid.followups.length
    },
    ledgers: {
      incoming: (incoming.ledgers || []).length,
      toRestore: toInsert.ledgers.length,
      skippedDuplicates: skipped.ledgers,
      invalid: invalid.ledgers.length
    },
    tasks: {
      incoming: (incoming.tasks || []).length,
      toRestore: toInsert.tasks.length,
      skippedDuplicates: skipped.tasks,
      invalid: invalid.tasks.length
    }
  };

  return { stats, toInsert, skipped, invalid };
};

const exportFullCrmSnapshot = async () => {
  const [customers, followups, ledgers, tasks, users] = await Promise.all([
    Customer.find({}).sort({ createdAt: -1 }).lean(),
    Followup.find({}).sort({ updatedAt: -1 }).lean(),
    Ledger.find({}).sort({ createdAt: -1 }).lean(),
    Task.find({}).sort({ createdAt: -1 }).lean(),
    User.find({}, '_id name email department designation isActive').sort({ name: 1 }).lean()
  ]);

  return {
    exportedAt: new Date().toISOString(),
    exportedAtIST: new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      dateStyle: 'medium',
      timeStyle: 'short'
    }).format(new Date()),
    customers: customers.map(serializeCustomerForExport),
    followups: followups.map(serializeFollowupForExport),
    ledgers: ledgers.map(serializeLedgerForExport),
    tasks: tasks.map(serializeTaskForExport),
    usersReference: users.map((u) => ({
      userId: String(u._id),
      name: u.name || '',
      email: u.email || '',
      department: u.department || '',
      designation: u.designation || '',
      isActive: Boolean(u.isActive)
    }))
  };
};

const executeSafeBackupImport = async ({ incoming = {}, dryRun = true }) => {
  const [existingCustomers, existingFollowups, existingLedgers, existingTasks] = await Promise.all([
    Customer.find({}, '_id inquiryNo customerName contactPerson phone primaryContact email').lean(),
    Followup.find({}, '_id leadId inquiryNo customerName phone').lean(),
    Ledger.find({}, '_id clientId').lean(),
    Task.find({}, '_id title assignedToId dueDate').lean()
  ]);

  const plan = computeBackupImportPlan({
    incoming,
    existing: {
      customers: existingCustomers,
      followups: existingFollowups,
      ledgers: existingLedgers,
      tasks: existingTasks
    }
  });

  if (dryRun) {
    return {
      dryRun: true,
      stats: plan.stats,
      invalid: plan.invalid,
      inserted: { customers: 0, followups: 0, ledgers: 0, tasks: 0 }
    };
  }

  const inserted = { customers: 0, followups: 0, ledgers: 0, tasks: 0 };

  if (plan.toInsert.customers.length > 0) {
    const res = await Customer.insertMany(plan.toInsert.customers, { ordered: false }).catch((err) => {
      if (Array.isArray(err?.insertedDocs)) return err.insertedDocs;
      throw err;
    });
    inserted.customers = Array.isArray(res) ? res.length : plan.toInsert.customers.length;
  }

  if (plan.toInsert.followups.length > 0) {
    const res = await Followup.insertMany(plan.toInsert.followups, { ordered: false }).catch((err) => {
      if (Array.isArray(err?.insertedDocs)) return err.insertedDocs;
      throw err;
    });
    inserted.followups = Array.isArray(res) ? res.length : plan.toInsert.followups.length;
  }

  if (plan.toInsert.ledgers.length > 0) {
    const res = await Ledger.insertMany(plan.toInsert.ledgers, { ordered: false }).catch((err) => {
      if (Array.isArray(err?.insertedDocs)) return err.insertedDocs;
      throw err;
    });
    inserted.ledgers = Array.isArray(res) ? res.length : plan.toInsert.ledgers.length;
  }

  if (plan.toInsert.tasks.length > 0) {
    const res = await Task.insertMany(plan.toInsert.tasks, { ordered: false }).catch((err) => {
      if (Array.isArray(err?.insertedDocs)) return err.insertedDocs;
      throw err;
    });
    inserted.tasks = Array.isArray(res) ? res.length : plan.toInsert.tasks.length;
  }

  return {
    dryRun: false,
    stats: plan.stats,
    invalid: plan.invalid,
    inserted
  };
};

module.exports = {
  normalizeLast10Digits,
  isPlaceholderInquiryNo,
  serializeCustomerForExport,
  serializeFollowupForExport,
  serializeLedgerForExport,
  serializeTaskForExport,
  computeBackupImportPlan,
  exportFullCrmSnapshot,
  executeSafeBackupImport
};

