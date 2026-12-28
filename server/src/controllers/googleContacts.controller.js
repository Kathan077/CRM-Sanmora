const mongoose = require('mongoose');
const Customer = require('../models/Customer.model');
const User = require('../models/User.model');
const {
  isGoogleOAuthConfigured,
  getRedirectUri,
  getSafeFrontendBase,
  verifyOAuthState,
  buildAuthUrl,
  exchangeCodeForTokens,
  syncAllCustomersForUser
} = require('../services/googleContacts.service');

const ADMIN_ROLE_SET = new Set([
  'super admin', 'superadmin', 'main admin', 'mainadmin',
  'admin', 'administrator', 'system admin', 'systemadministrator', 'owner'
]);

const isAdminAccount = (user) => {
  if (!user) return false;
  if (user.isSuperAdmin || user.isAdmin || user.isMainAdmin || user.role?.isSuperAdmin || user.role?.isAdmin) {
    return true;
  }
  const roleName = String(user.role?.name || user.role?.title || user.role || '').toLowerCase().trim();
  return ADMIN_ROLE_SET.has(roleName);
};

/**
 * @desc    Get current user's Google Contacts sync connection status
 * @route   GET /api/google-contacts/status
 * @access  Private
 */
exports.getGoogleContactsStatus = async (req, res) => {
  try {
    const userDoc = await User.findById(req.user._id, 'googleContacts').lean();
    const gc = userDoc?.googleContacts || {};

    res.status(200).json({
      success: true,
      data: {
        configured: isGoogleOAuthConfigured(),
        connected: Boolean(gc.connected),
        connectedEmail: gc.connectedEmail || '',
        lastSyncedAt: gc.lastSyncedAt || null,
        redirectUri: getRedirectUri()
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Generate Google OAuth2 authorization URL for connecting user's phone contacts
 * @route   GET /api/google-contacts/auth-url
 * @access  Private
 */
exports.getGoogleAuthUrl = async (req, res) => {
  try {
    if (!isGoogleOAuthConfigured()) {
      return res.status(400).json({
        success: false,
        message: 'Google OAuth keys (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET) are not configured on the server yet.'
      });
    }
    const frontendOrigin = req.query.frontendOrigin || req.headers.origin || '';
    const authUrl = buildAuthUrl(req.user._id, frontendOrigin);
    res.status(200).json({ success: true, data: { authUrl } });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Google OAuth2 callback handler
 * @route   GET /api/google-contacts/callback
 * @access  Public (verified via signed HMAC state token)
 */
exports.googleAuthCallback = async (req, res) => {
  const { code, state, error: oauthErr } = req.query;
  const parsedState = verifyOAuthState(state);
  const targetOrigin = getSafeFrontendBase(parsedState?.origin || '');

  if (oauthErr) {
    return res.redirect(`${targetOrigin}/customers?google_contacts=error&reason=${encodeURIComponent(String(oauthErr))}`);
  }

  if (!parsedState?.uid || !code) {
    return res.redirect(`${targetOrigin}/customers?google_contacts=error&reason=invalid_oauth_state`);
  }

  try {
    await exchangeCodeForTokens({ code, userId: parsedState.uid });
    return res.redirect(`${targetOrigin}/customers?google_contacts=connected`);
  } catch (err) {
    return res.redirect(`${targetOrigin}/customers?google_contacts=error&reason=${encodeURIComponent(err.message || 'token_exchange_failed')}`);
  }
};

/**
 * @desc    Sync all visible CRM customers for the signed-in employee into their Google Contacts
 * @route   POST /api/google-contacts/sync-all
 * @access  Private
 */
exports.syncAllMyCustomers = async (req, res) => {
  try {
    if (!isGoogleOAuthConfigured()) {
      return res.status(400).json({
        success: false,
        message: 'Google People API is not configured on the server.'
      });
    }

    let filterQuery = {};
    if (!isAdminAccount(req.user)) {
      const uidStr = String(req.user._id || req.user.id || '');
      const uName = String(req.user.name || '').trim();
      const objIds = mongoose.Types.ObjectId.isValid(uidStr) ? [new mongoose.Types.ObjectId(uidStr)] : [];
      const targetIds = [uidStr, ...objIds];
      filterQuery = {
        $or: [
          { assignedToId: { $in: targetIds } },
          { createdById: { $in: targetIds } },
          { originalAssignerId: { $in: targetIds } },
          ...(uName ? [{ assignedTo: uName }, { createdBy: uName }] : [])
        ]
      };
    }

    const customers = await Customer.find(filterQuery)
      .sort({ createdAt: -1 })
      .limit(500)
      .lean();

    const summary = await syncAllCustomersForUser({
      userId: req.user._id,
      customers
    });

    res.status(200).json({
      success: true,
      message: `Synced ${summary.syncedCount} new/updated client contacts${summary.alreadySyncedCount ? ` (${summary.alreadySyncedCount} already synced)` : ''}.`,
      data: summary
    });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Disconnect Google Contacts sync for current user
 * @route   DELETE /api/google-contacts/disconnect
 * @access  Private
 */
exports.disconnectGoogleContacts = async (req, res) => {
  try {
    await User.findByIdAndUpdate(req.user._id, {
      $set: {
        'googleContacts.connected': false,
        'googleContacts.connectedEmail': '',
        'googleContacts.accessToken': '',
        'googleContacts.refreshToken': '',
        'googleContacts.tokenExpiry': null
      }
    });
    res.status(200).json({ success: true, message: 'Google Contacts disconnected.' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

