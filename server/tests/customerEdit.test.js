const test = require('node:test');
const assert = require('node:assert/strict');
const Customer = require('../src/models/Customer.model');

test('Customer schema preserves extended location, source, industry, and follow-up details cleanly without fake defaults', () => {
  const minimalDoc = new Customer({
    customerName: 'Aarav Shah',
    phone: '9876543210'
  });

  // Optional fields remain empty rather than injecting city/area/pincode defaults
  assert.equal(minimalDoc.country, '');
  assert.equal(minimalDoc.state, '');
  assert.equal(minimalDoc.city, '');
  assert.equal(minimalDoc.area, '');
  assert.equal(minimalDoc.pincode, '');
  assert.equal(minimalDoc.industry, '');
  assert.equal(minimalDoc.leadSource, '');
  assert.equal(minimalDoc.alternateContact, '');
  assert.equal(minimalDoc.followupNotes, '');
  assert.equal(minimalDoc.nextFollowupDate, '');
  assert.equal(minimalDoc.preferredTime, '');
  assert.equal(minimalDoc.followupType, '');

  const fullDoc = new Customer({
    inquiryNo: 'JUL26-205',
    customerName: 'Meera Patel',
    contactPerson: 'Meera Patel',
    companyName: 'Sunrise Exports',
    company: 'Sunrise Exports',
    phone: '9988776655',
    alternateContact: '9123456789',
    email: 'meera@sunrise.in',
    industry: 'Solar Company',
    leadSource: 'Referral',
    leadDate: '2026-12-18',
    address: 'Plot 14, GIDC Phase 2',
    country: 'India',
    state: 'Maharashtra',
    city: 'Pune',
    area: 'Hinjewadi',
    pincode: '411057',
    leadStatus: 'Hot',
    followupNotes: 'Send revised quote tomorrow',
    nextFollowupDate: '2026-12-20',
    preferredTime: '11:30',
    followupType: 'In-Person Meeting',
    disqualifiedReason: '',
    disqualifiedRemarks: ''
  });

  assert.equal(fullDoc.inquiryNo, 'JUL26-205');
  assert.equal(fullDoc.alternateContact, '9123456789');
  assert.equal(fullDoc.industry, 'Solar Company');
  assert.equal(fullDoc.leadSource, 'Referral');
  assert.equal(fullDoc.leadDate, '2026-12-18');
  assert.equal(fullDoc.state, 'Maharashtra');
  assert.equal(fullDoc.city, 'Pune');
  assert.equal(fullDoc.area, 'Hinjewadi');
  assert.equal(fullDoc.pincode, '411057');
  assert.equal(fullDoc.followupNotes, 'Send revised quote tomorrow');
  assert.equal(fullDoc.nextFollowupDate, '2026-12-20');
  assert.equal(fullDoc.preferredTime, '11:30');
  assert.equal(fullDoc.followupType, 'In-Person Meeting');
});

