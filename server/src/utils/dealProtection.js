const Customer = require('../models/Customer.model');
const Followup = require('../models/Followup.model');
const Ledger = require('../models/Ledger.model');

const isDealDoneStatus = (statusVal = '', closingReason = '') => {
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

const isLedgerDealActive = (ledgerDoc) => {
  if (!ledgerDoc) return false;
  const cost = Number(ledgerDoc.agreedProjectCost) || 0;
  const instCount = Array.isArray(ledgerDoc.instalments) ? ledgerDoc.instalments.length : 0;
  return cost > 0 || instCount > 0;
};

/**
 * Checks whether a customer or follow-up record is protected from deletion
 * because it is marked Deal Done / Won or has an active Ledger (Khata) entry.
 */
const isDealDoneProtected = async ({ customer = null, followup = null } = {}) => {
  if (customer) {
    if (
      isDealDoneStatus(customer.status) ||
      isDealDoneStatus(customer.leadStatus) ||
      Number(customer.dealAmount) > 0
    ) {
      return true;
    }

    const custId = String(customer._id || customer.id || '').trim();
    const rawInq = String(customer.inquiryNo || '').trim();
    const isValidInq = rawInq && rawInq !== '#INQ-0000' && rawInq !== 'INQ-0000' && rawInq.toLowerCase() !== '#inq-0000';

    if (custId) {
      const ledgerDoc = await Ledger.findOne({ clientId: custId }).lean();
      if (isLedgerDealActive(ledgerDoc)) return true;

      const fupFilter = [{ leadId: custId }, { leadId: `lead-${custId}` }];
      if (isValidInq) fupFilter.push({ inquiryNo: rawInq });

      const linkedFollowups = await Followup.find({ $or: fupFilter }, 'status leadStatus closingReason dealAmount').lean();
      for (const fup of linkedFollowups) {
        if (
          isDealDoneStatus(fup.leadStatus, fup.closingReason) ||
          isDealDoneStatus(fup.status, fup.closingReason) ||
          Number(fup.dealAmount) > 0
        ) {
          return true;
        }
      }
    }
  }

  if (followup) {
    if (
      isDealDoneStatus(followup.leadStatus, followup.closingReason) ||
      isDealDoneStatus(followup.status, followup.closingReason) ||
      Number(followup.dealAmount) > 0
    ) {
      return true;
    }

    const rawLeadId = String(followup.leadId || '').replace(/^lead-/, '').trim();
    const rawInq = String(followup.inquiryNo || '').trim();
    const isValidInq = rawInq && rawInq !== '#INQ-0000' && rawInq !== 'INQ-0000' && rawInq.toLowerCase() !== '#inq-0000';

    if (rawLeadId) {
      const ledgerDoc = await Ledger.findOne({ clientId: rawLeadId }).lean();
      if (isLedgerDealActive(ledgerDoc)) return true;

      const linkedCust = await Customer.findById(rawLeadId).lean().catch(() => null);
      if (
        linkedCust &&
        (isDealDoneStatus(linkedCust.status) || isDealDoneStatus(linkedCust.leadStatus) || Number(linkedCust.dealAmount) > 0)
      ) {
        return true;
      }
    }

    if (isValidInq) {
      const linkedCustByInq = await Customer.findOne({ inquiryNo: rawInq }).lean();
      if (
        linkedCustByInq &&
        (isDealDoneStatus(linkedCustByInq.status) || isDealDoneStatus(linkedCustByInq.leadStatus) || Number(linkedCustByInq.dealAmount) > 0)
      ) {
        return true;
      }
    }
  }

  return false;
};

module.exports = {
  isDealDoneStatus,
  isDealDoneProtected
};

