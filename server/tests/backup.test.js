const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const {
  normalizeLast10Digits,
  serializeCustomerForExport,
  serializeFollowupForExport,
  serializeLedgerForExport,
  serializeTaskForExport,
  computeBackupImportPlan
} = require('../src/services/backup.service');

test('backup serializers preserve MongoDB _id, nested historyJson, and instalmentsJson cleanly', () => {
  const custId = new mongoose.Types.ObjectId();
  const cRow = serializeCustomerForExport({
    _id: custId,
    inquiryNo: 'JUL26-99',
    customerName: 'Aarav Patel',
    companyName: 'Sunrise Infra',
    phone: '9876543210',
    dealAmount: 50000,
    advanceAmount: 10000,
    wasEverDealDone: true
  });
  assert.equal(cRow.recordId, String(custId));
  assert.equal(cRow.inquiryNo, 'JUL26-99');
  assert.equal(cRow.dealAmount, 50000);
  assert.equal(cRow.wasEverDealDone, true);

  const fRow = serializeFollowupForExport({
    _id: new mongoose.Types.ObjectId(),
    leadId: String(custId),
    customerName: 'Aarav Patel',
    history: [{ followupDate: '2026-12-28', notes: 'Called client' }]
  });
  assert.match(fRow.historyJson, /Called client/);

  const lRow = serializeLedgerForExport({
    _id: new mongoose.Types.ObjectId(),
    clientId: String(custId),
    agreedProjectCost: 50000,
    instalments: [{ id: 'inst-1', amount: 10000, date: '2026-12-28' }]
  });
  assert.match(lRow.instalmentsJson, /inst-1/);

  const tRow = serializeTaskForExport({
    _id: new mongoose.Types.ObjectId(),
    title: 'Send quotation',
    checklist: [{ id: 'c1', text: 'PDF ready', completed: true }]
  });
  assert.match(tRow.checklistJson, /PDF ready/);
});

test('computeBackupImportPlan prevents duplicates by recordId, inquiryNo, 10-digit phone+name, clientId, and preserves deleted IDs', () => {
  const existingCustId = new mongoose.Types.ObjectId();
  const deletedCustId = new mongoose.Types.ObjectId();
  const existingFupId = new mongoose.Types.ObjectId();
  const deletedFupId = new mongoose.Types.ObjectId();
  const existingTaskId = new mongoose.Types.ObjectId();

  const existing = {
    customers: [
      {
        _id: existingCustId,
        inquiryNo: 'JUL26-01',
        customerName: 'Kesar Food Products',
        phone: '+91 7709597422',
        email: 'kesar@example.com'
      }
    ],
    followups: [
      {
        _id: existingFupId,
        leadId: String(existingCustId),
        inquiryNo: 'JUL26-01',
        customerName: 'Kesar Food Products',
        phone: '7709597422'
      }
    ],
    ledgers: [
      {
        _id: new mongoose.Types.ObjectId(),
        clientId: String(existingCustId)
      }
    ],
    tasks: [
      {
        _id: existingTaskId,
        title: 'Call Kesar',
        assignedToId: 'u1',
        dueDate: '2026-12-28'
      }
    ]
  };

  const incoming = {
    customers: [
      // Duplicate by recordId
      { recordId: String(existingCustId), inquiryNo: 'JUL26-01', customerName: 'Kesar Food Products', phone: '7709597422' },
      // Duplicate by inquiryNo even if no recordId
      { inquiryNo: 'jul26-01', customerName: 'Different Name', phone: '9999999999' },
      // Duplicate by last-10 phone + name
      { customerName: 'kesar food products', phone: '07709597422' },
      // Invalid empty name
      { customerName: '', phone: '9876543210' },
      // Accidentally deleted customer -> should restore with exact original deletedCustId!
      { recordId: String(deletedCustId), inquiryNo: 'JUL26-55', customerName: 'Restored Client', phone: '9876501234', dealAmount: 25000, wasEverDealDone: 'true' },
      // Same deleted customer repeated in Excel sheet -> batch self-dedupe should skip 2nd copy!
      { recordId: String(deletedCustId), inquiryNo: 'JUL26-55', customerName: 'Restored Client', phone: '9876501234' }
    ],
    followups: [
      // Duplicate by leadId
      { leadId: String(existingCustId), customerName: 'Kesar Food Products', phone: '7709597422' },
      // Deleted followup linked to deletedCustId -> should restore cleanly!
      {
        recordId: String(deletedFupId),
        leadId: String(deletedCustId),
        inquiryNo: 'JUL26-55',
        customerName: 'Restored Client',
        phone: '9876501234',
        historyJson: JSON.stringify([{ followupDate: '2026-12-20', notes: 'Initial call' }])
      }
    ],
    ledgers: [
      // Duplicate by clientId
      { clientId: String(existingCustId), agreedProjectCost: 90000 },
      // Deleted ledger linked to deletedCustId -> restores exact link!
      {
        clientId: String(deletedCustId),
        agreedProjectCost: 25000,
        instalmentsJson: JSON.stringify([{ id: 'i1', amount: 5000 }])
      }
    ],
    tasks: [
      // Duplicate by composite key (title + assignedToId + dueDate)
      { title: 'call kesar', assignedToId: 'u1', dueDate: '2026-12-28' },
      // Missing task -> restores
      { title: 'New Followup Task', assignedToId: 'u1', dueDate: '2026-12-29', checklistJson: '[{"id":"1","text":"Step A","completed":false}]' }
    ]
  };

  const plan = computeBackupImportPlan({ incoming, existing });

  assert.equal(plan.stats.customers.toRestore, 1);
  assert.equal(plan.stats.customers.skippedDuplicates, 4);
  assert.equal(plan.stats.customers.invalid, 1);
  assert.equal(String(plan.toInsert.customers[0]._id), String(deletedCustId));
  assert.equal(plan.toInsert.customers[0].wasEverDealDone, true);

  assert.equal(plan.stats.followups.toRestore, 1);
  assert.equal(plan.stats.followups.skippedDuplicates, 1);
  assert.equal(plan.toInsert.followups[0].history[0].notes, 'Initial call');

  assert.equal(plan.stats.ledgers.toRestore, 1);
  assert.equal(plan.stats.ledgers.skippedDuplicates, 1);
  assert.equal(plan.toInsert.ledgers[0].instalments[0].amount, 5000);

  assert.equal(plan.stats.tasks.toRestore, 1);
  assert.equal(plan.stats.tasks.skippedDuplicates, 1);
  assert.equal(plan.toInsert.tasks[0].checklist[0].text, 'Step A');

  assert.equal(normalizeLast10Digits('+91 98765-43210'), '9876543210');
});

