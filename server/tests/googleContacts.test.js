const test = require('node:test');
const assert = require('node:assert/strict');

const {
  signOAuthState,
  verifyOAuthState,
  normalizePhoneNumberForContact,
  buildGooglePersonPayload
} = require('../src/services/googleContacts.service');

test('signOAuthState and verifyOAuthState round-trip cleanly and reject tampered tokens', () => {
  const token = signOAuthState('64b7a1f2c3d4e5f601234567', 'https://crm.sanmora.in/customers');
  const parsed = verifyOAuthState(token);
  assert.ok(parsed);
  assert.equal(parsed.uid, '64b7a1f2c3d4e5f601234567');
  assert.equal(parsed.origin, 'https://crm.sanmora.in');

  // Tamper payload
  const [, sig] = token.split('.');
  const fakePayload = Buffer.from(JSON.stringify({ uid: '999999', origin: 'https://crm.sanmora.in', exp: Date.now() + 60000 })).toString('base64url');
  assert.equal(verifyOAuthState(`${fakePayload}.${sig}`), null);
  assert.equal(verifyOAuthState('invalid'), null);
});

test('normalizePhoneNumberForContact formats Indian 10-digit, 0-prefixed, and +country numbers accurately', () => {
  assert.equal(normalizePhoneNumberForContact('9876543210'), '+919876543210');
  assert.equal(normalizePhoneNumberForContact('098765 43210'), '+919876543210');
  assert.equal(normalizePhoneNumberForContact('+91 98765-43210'), '+919876543210');
  assert.equal(normalizePhoneNumberForContact('+1 (415) 555-0199'), '+14155550199');
  assert.equal(normalizePhoneNumberForContact('123'), '');
});

test('buildGooglePersonPayload maps CRM client name, phone, company name, and inquiry details cleanly', () => {
  const person = buildGooglePersonPayload(
    {
      customerName: 'Rahul Shah',
      companyName: 'ABC Textiles Pvt Ltd',
      phone: '9876543210',
      email: 'rahul@abctextiles.com',
      leadStatus: 'Hot',
      inquiryNo: '#INQ-204',
      city: 'Ahmedabad',
      productInquiry: 'ERP + CRM Suite'
    },
    'contactGroups/12345'
  );

  assert.deepEqual(person.names, [{ givenName: 'Rahul Shah', familyName: '(ABC Textiles Pvt Ltd)' }]);
  assert.deepEqual(person.phoneNumbers, [{ value: '+919876543210', type: 'mobile' }]);
  assert.deepEqual(person.organizations, [{ name: 'Sanmora CRM · ABC Textiles Pvt Ltd', title: 'Lead: Hot' }]);
  assert.deepEqual(person.emailAddresses, [{ value: 'rahul@abctextiles.com', type: 'work' }]);
  assert.deepEqual(person.memberships, [{ contactGroupMembership: { contactGroupResourceName: 'contactGroups/12345' } }]);
  assert.match(person.biographies[0].value, /#INQ-204/);
  assert.match(person.biographies[0].value, /Ahmedabad/);
});

