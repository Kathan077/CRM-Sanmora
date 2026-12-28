const crypto = require('crypto');
const mongoose = require('mongoose');
const User = require('../models/User.model');
const Customer = require('../models/Customer.model');

const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const GOOGLE_USERINFO_ENDPOINT = 'https://www.googleapis.com/oauth2/v2/userinfo';
const GOOGLE_PEOPLE_BASE = 'https://people.googleapis.com/v1';

const GOOGLE_SCOPES = [
  'https://www.googleapis.com/auth/contacts',
  'https://www.googleapis.com/auth/userinfo.email'
].join(' ');

const CRM_CONTACT_GROUP_NAME = 'CRM Sanmora';
const RUNTIME_FALLBACK_SECRET = crypto.randomBytes(32).toString('hex');

const getStateSecret = () => String(process.env.JWT_SECRET || RUNTIME_FALLBACK_SECRET);

const isGoogleOAuthConfigured = () => {
  return Boolean(
    String(process.env.GOOGLE_CLIENT_ID || '').trim() &&
    String(process.env.GOOGLE_CLIENT_SECRET || '').trim()
  );
};

const getRedirectUri = () => {
  if (process.env.GOOGLE_CONTACTS_REDIRECT_URI) {
    return String(process.env.GOOGLE_CONTACTS_REDIRECT_URI).trim();
  }
  const port = Number(process.env.PORT) || 5000;
  return `http://localhost:${port}/api/google-contacts/callback`;
};

const getSafeFrontendBase = (candidateOrigin = '') => {
  const fallback = String(process.env.FRONTEND_URL || 'http://localhost:3000').trim().replace(/\/+$/, '');
  const raw = String(candidateOrigin || '').trim().replace(/\/+$/, '');
  if (!raw) return fallback;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return `${parsed.protocol}//${parsed.host}`;
    }
  } catch {
    return fallback;
  }
  return fallback;
};

const signOAuthState = (userId, frontendOrigin = '') => {
  const payload = {
    uid: String(userId),
    origin: getSafeFrontendBase(frontendOrigin),
    exp: Date.now() + 15 * 60 * 1000
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getStateSecret()).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
};

const verifyOAuthState = (stateToken) => {
  if (!stateToken || typeof stateToken !== 'string' || !stateToken.includes('.')) {
    return null;
  }
  const [encoded, sig] = stateToken.split('.');
  if (!encoded || !sig) return null;

  const expectedSig = crypto.createHmac('sha256', getStateSecret()).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!parsed?.uid || !parsed?.exp || Date.now() > Number(parsed.exp)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
};

/**
 * Normalizes phone numbers cleanly so Indian mobile dialers & international calls match reliably.
 */
const normalizePhoneNumberForContact = (rawPhone) => {
  const trimmed = String(rawPhone || '').trim();
  if (!trimmed) return '';
  const hasPlus = trimmed.startsWith('+');
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length < 6) return '';
  if (hasPlus) return `+${digits}`;
  // Strip single leading 0 on 11-digit Indian numbers (e.g. 09876543210 -> +919876543210)
  if (digits.length === 11 && digits.startsWith('0') && /^[6-9]/.test(digits.slice(1))) {
    return `+91${digits.slice(1)}`;
  }
  // Format 10-digit Indian mobile numbers with +91 prefix for reliable incoming Caller ID match
  if (digits.length === 10 && /^[6-9]/.test(digits)) {
    return `+91${digits}`;
  }
  // If already 12 digits starting with 91, add +
  if (digits.length === 12 && digits.startsWith('91')) {
    return `+${digits}`;
  }
  return trimmed;
};

/**
 * Maps CRM Customer document fields to a Google People API Person payload.
 */
const buildGooglePersonPayload = (customer, contactGroupResourceName = '') => {
  const clientName = String(
    customer?.customerName || customer?.contactPerson || customer?.name || 'CRM Client'
  ).trim();
  const rawCompany = String(customer?.companyName || customer?.company || '').trim();
  const companyName = rawCompany && rawCompany.toLowerCase() !== 'enterprise account'
    ? rawCompany
    : (rawCompany || 'CRM Client');
  const phoneVal = normalizePhoneNumberForContact(customer?.phone || customer?.primaryContact);
  const emailVal = String(customer?.email || '').trim();
  const statusVal = String(customer?.leadStatus || customer?.status || '').trim();

  const noteParts = ['Synced from Sanmora CRM'];
  if (customer?.inquiryNo) noteParts.push(`Inquiry: ${customer.inquiryNo}`);
  if (statusVal) noteParts.push(`Status: ${statusVal}`);
  if (customer?.city || customer?.state) {
    noteParts.push(`Location: ${[customer.city, customer.state].filter(Boolean).join(', ')}`);
  }
  if (customer?.productInquiry) noteParts.push(`Product: ${customer.productInquiry}`);

  const hasDistinctCompany = Boolean(
    companyName &&
    companyName !== 'CRM Client' &&
    companyName.toLowerCase() !== clientName.toLowerCase()
  );

  const orgName = companyName && companyName !== 'CRM Client'
    ? `Sanmora CRM · ${companyName}`
    : 'Sanmora CRM';

  const person = {
    names: [
      hasDistinctCompany
        ? { givenName: clientName, familyName: `(${companyName})` }
        : { givenName: clientName }
    ],
    phoneNumbers: phoneVal ? [{ value: phoneVal, type: 'mobile' }] : [],
    organizations: [{ name: orgName, title: statusVal ? `Lead: ${statusVal}` : 'CRM Client' }],
    biographies: [{ value: noteParts.join(' | '), contentType: 'TEXT_PLAIN' }]
  };

  if (emailVal && emailVal.includes('@')) {
    person.emailAddresses = [{ value: emailVal, type: 'work' }];
  }

  if (contactGroupResourceName) {
    person.memberships = [
      {
        contactGroupMembership: {
          contactGroupResourceName
        }
      }
    ];
  }

  return person;
};

const buildAuthUrl = (userId, frontendOrigin = '') => {
  if (!isGoogleOAuthConfigured()) {
    throw new Error('GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are not configured on the backend.');
  }
  const params = new URLSearchParams({
    client_id: String(process.env.GOOGLE_CLIENT_ID).trim(),
    redirect_uri: getRedirectUri(),
    response_type: 'code',
    scope: GOOGLE_SCOPES,
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    state: signOAuthState(userId, frontendOrigin)
  });
  return `${GOOGLE_AUTH_ENDPOINT}?${params.toString()}`;
};

const ensureCrmContactGroup = async (accessToken, existingGroupName = '') => {
  if (existingGroupName) return existingGroupName;

  const listResp = await fetch(`${GOOGLE_PEOPLE_BASE}/contactGroups?pageSize=200`, {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  if (listResp.ok) {
    const listData = await listResp.json();
    const match = (listData.contactGroups || []).find(
      (g) => String(g.name || '').trim().toLowerCase() === CRM_CONTACT_GROUP_NAME.toLowerCase()
    );
    if (match?.resourceName) return match.resourceName;
  }

  const createResp = await fetch(`${GOOGLE_PEOPLE_BASE}/contactGroups`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ contactGroup: { name: CRM_CONTACT_GROUP_NAME } })
  });
  if (!createResp.ok) return '';
  const created = await createResp.json();
  return created?.resourceName || '';
};

const exchangeCodeForTokens = async ({ code, userId }) => {
  const tokenRes = await fetch(GOOGLE_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code: String(code),
      client_id: String(process.env.GOOGLE_CLIENT_ID).trim(),
      client_secret: String(process.env.GOOGLE_CLIENT_SECRET).trim(),
      redirect_uri: getRedirectUri(),
      grant_type: 'authorization_code'
    })
  });

  const tokenData = await tokenRes.json();
  if (!tokenRes.ok || !tokenData.access_token) {
    throw new Error(tokenData.error_description || tokenData.error || 'Google OAuth token exchange failed.');
  }

  let connectedEmail = '';
  try {
    const userInfoRes = await fetch(GOOGLE_USERINFO_ENDPOINT, {
      headers: { Authorization: `Bearer ${tokenData.access_token}` }
    });
    if (userInfoRes.ok) {
      const uInfo = await userInfoRes.json();
      connectedEmail = String(uInfo.email || '').trim();
    }
  } catch {
    // Email lookup optional
  }

  const existingUser = await User.findById(userId).select('+googleContacts.refreshToken googleContacts.contactGroupResourceName').lean();
  const refreshToken = tokenData.refresh_token || existingUser?.googleContacts?.refreshToken || '';
  const contactGroupResourceName = await ensureCrmContactGroup(
    tokenData.access_token,
    existingUser?.googleContacts?.contactGroupResourceName || ''
  );

  const expiryDate = new Date(Date.now() + (Number(tokenData.expires_in) || 3500) * 1000);

  await User.findByIdAndUpdate(userId, {
    $set: {
      'googleContacts.connected': true,
      'googleContacts.connectedEmail': connectedEmail || existingUser?.googleContacts?.connectedEmail || '',
      'googleContacts.accessToken': tokenData.access_token,
      'googleContacts.tokenExpiry': expiryDate,
      ...(refreshToken ? { 'googleContacts.refreshToken': refreshToken } : {}),
      ...(contactGroupResourceName ? { 'googleContacts.contactGroupResourceName': contactGroupResourceName } : {})
    }
  });

  return { connectedEmail, contactGroupResourceName };
};

const getValidAccessTokenForUser = async (userDoc) => {
  if (!userDoc?.googleContacts?.connected) return null;

  const existingToken = userDoc.googleContacts.accessToken;
  const expiryMs = userDoc.googleContacts.tokenExpiry
    ? new Date(userDoc.googleContacts.tokenExpiry).getTime()
    : 0;

  if (existingToken && expiryMs > Date.now() + 120000) {
    return existingToken;
  }

  const refreshToken = userDoc.googleContacts.refreshToken;
  if (!refreshToken || !isGoogleOAuthConfigured()) return null;

  const refreshRes = await fetch(GOOGLE_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: String(process.env.GOOGLE_CLIENT_ID).trim(),
      client_secret: String(process.env.GOOGLE_CLIENT_SECRET).trim(),
      refresh_token: refreshToken,
      grant_type: 'refresh_token'
    })
  });

  const data = await refreshRes.json();
  if (!refreshRes.ok || !data.access_token) {
    if (data.error === 'invalid_grant') {
      await User.updateOne(
        { _id: userDoc._id },
        { $set: { 'googleContacts.connected': false, 'googleContacts.accessToken': '', 'googleContacts.refreshToken': '' } }
      );
    }
    return null;
  }

  const nextExpiry = new Date(Date.now() + (Number(data.expires_in) || 3500) * 1000);
  await User.updateOne(
    { _id: userDoc._id },
    { $set: { 'googleContacts.accessToken': data.access_token, 'googleContacts.tokenExpiry': nextExpiry } }
  );

  return data.access_token;
};

const sleepMs = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const isQuotaError = (status, errData = {}) => {
  if (status === 429) return true;
  const msg = String(errData?.error?.message || '').toLowerCase();
  return msg.includes('quota') || msg.includes('rate limit');
};

/**
 * Creates or updates a single CRM customer inside a connected user's Google Contacts.
 */
const syncCustomerForUserDoc = async ({ userDoc, customer, skipIfFresh = false, retryCount = 0 }) => {
  const phoneVal = normalizePhoneNumberForContact(customer?.phone || customer?.primaryContact);
  if (!phoneVal) {
    return { skipped: true, reason: 'no_phone' };
  }

  const existingMap = (customer.googleContactMappings || []).find(
    (m) => String(m.userId) === String(userDoc._id)
  );
  if (skipIfFresh && existingMap?.resourceName && existingMap?.syncedAt) {
    const updatedAtMs = customer.updatedAt ? new Date(customer.updatedAt).getTime() : 0;
    const syncedAtMs = new Date(existingMap.syncedAt).getTime();
    if (!updatedAtMs || syncedAtMs >= updatedAtMs) {
      return { skipped: true, reason: 'already_synced' };
    }
  }

  const accessToken = await getValidAccessTokenForUser(userDoc);
  if (!accessToken) {
    return { skipped: true, reason: 'not_connected_or_token_expired' };
  }

  const groupResourceName = await ensureCrmContactGroup(
    accessToken,
    userDoc.googleContacts?.contactGroupResourceName || ''
  );
  if (groupResourceName && groupResourceName !== userDoc.googleContacts?.contactGroupResourceName) {
    await User.updateOne(
      { _id: userDoc._id },
      { $set: { 'googleContacts.contactGroupResourceName': groupResourceName } }
    );
  }

  const payload = buildGooglePersonPayload(customer, groupResourceName);
  let savedPerson = null;

  if (existingMap?.resourceName) {
    // Try PATCH directly using cached etag to avoid consuming Critical Read quota
    if (existingMap.etag) {
      const fastPatch = await fetch(
        `${GOOGLE_PEOPLE_BASE}/${existingMap.resourceName}:updateContact?updatePersonFields=names,phoneNumbers,organizations,emailAddresses,biographies,memberships`,
        {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ etag: existingMap.etag, ...payload })
        }
      );
      if (fastPatch.ok) {
        savedPerson = await fastPatch.json();
      }
    }

    if (!savedPerson) {
      const getRes = await fetch(
        `${GOOGLE_PEOPLE_BASE}/${existingMap.resourceName}?personFields=names,phoneNumbers,organizations,emailAddresses,biographies,memberships`,
        { headers: { Authorization: `Bearer ${accessToken}` } }
      );
      if (getRes.ok) {
        const currentGoogleContact = await getRes.json();
        const updateRes = await fetch(
          `${GOOGLE_PEOPLE_BASE}/${existingMap.resourceName}:updateContact?updatePersonFields=names,phoneNumbers,organizations,emailAddresses,biographies,memberships`,
          {
            method: 'PATCH',
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({
              etag: currentGoogleContact.etag || existingMap.etag,
              ...payload
            })
          }
        );
        if (updateRes.ok) {
          savedPerson = await updateRes.json();
        }
      }
    }
  }

  if (!savedPerson) {
    const createRes = await fetch(`${GOOGLE_PEOPLE_BASE}/people:createContact`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload)
    });
    if (!createRes.ok) {
      const errData = await createRes.json().catch(() => ({}));
      if (isQuotaError(createRes.status, errData) && retryCount < 2) {
        await sleepMs(4000 * (retryCount + 1));
        return syncCustomerForUserDoc({ userDoc, customer, skipIfFresh: false, retryCount: retryCount + 1 });
      }
      throw new Error(errData?.error?.message || `Google People API error (${createRes.status})`);
    }
    savedPerson = await createRes.json();
  }

  if (savedPerson?.resourceName && customer?._id) {
    await Customer.updateOne(
      { _id: customer._id },
      { $pull: { googleContactMappings: { userId: userDoc._id } } }
    );
    await Customer.updateOne(
      { _id: customer._id },
      {
        $push: {
          googleContactMappings: {
            userId: userDoc._id,
            resourceName: savedPerson.resourceName,
            etag: savedPerson.etag || '',
            syncedAt: new Date()
          }
        }
      }
    );
  }

  return { synced: true, resourceName: savedPerson?.resourceName || '' };
};

/**
 * Automatically pushes customer create/update/transfer changes to any connected users owning that record.
 */
const syncCustomerToRelevantUsers = async (customerDoc) => {
  if (!customerDoc || !isGoogleOAuthConfigured()) return;

  const candidateIds = Array.from(
    new Set(
      [
        customerDoc.assignedToId,
        customerDoc.createdById,
        customerDoc.originalAssignerId
      ]
        .map((v) => String(v || '').trim())
        .filter((id) => mongoose.Types.ObjectId.isValid(id))
    )
  );

  if (candidateIds.length === 0) return;

  const connectedUsers = await User.find({
    _id: { $in: candidateIds },
    'googleContacts.connected': true
  }).select('+googleContacts.refreshToken +googleContacts.accessToken');

  if (connectedUsers.length === 0) return;

  await Promise.allSettled(
    connectedUsers.map(async (userDoc) => {
      try {
        await syncCustomerForUserDoc({ userDoc, customer: customerDoc });
        await User.updateOne({ _id: userDoc._id }, { $set: { 'googleContacts.lastSyncedAt': new Date() } });
      } catch (err) {
        console.warn(`[GoogleContacts AutoSync] User ${userDoc._id}:`, err.message);
      }
    })
  );
};

/**
 * Bulk syncs an employee's visible CRM customers into their connected Google Contacts.
 */
const syncAllCustomersForUser = async ({ userId, customers = [] }) => {
  const userDoc = await User.findById(userId).select('+googleContacts.refreshToken +googleContacts.accessToken');
  if (!userDoc?.googleContacts?.connected) {
    throw new Error('Google Contacts is not connected for your account.');
  }

  let syncedCount = 0;
  let alreadySyncedCount = 0;
  let skippedNoPhone = 0;
  let failedCount = 0;

  for (const customer of customers) {
    try {
      const res = await syncCustomerForUserDoc({ userDoc, customer, skipIfFresh: true });
      if (res?.synced) {
        syncedCount++;
        // Pace Google People API writes safely under per-minute user quota
        await sleepMs(650);
      } else if (res?.reason === 'already_synced') {
        alreadySyncedCount++;
      } else if (res?.reason === 'no_phone') {
        skippedNoPhone++;
      } else {
        failedCount++;
      }
    } catch {
      failedCount++;
    }
  }

  await User.updateOne(
    { _id: userDoc._id },
    { $set: { 'googleContacts.lastSyncedAt': new Date() } }
  );

  return {
    total: customers.length,
    syncedCount,
    alreadySyncedCount,
    skippedNoPhone,
    failedCount
  };
};

module.exports = {
  isGoogleOAuthConfigured,
  getRedirectUri,
  getSafeFrontendBase,
  signOAuthState,
  verifyOAuthState,
  normalizePhoneNumberForContact,
  buildGooglePersonPayload,
  buildAuthUrl,
  exchangeCodeForTokens,
  syncCustomerToRelevantUsers,
  syncAllCustomersForUser
};

