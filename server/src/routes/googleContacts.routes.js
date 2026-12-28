const express = require('express');
const router = express.Router();
const {
  getGoogleContactsStatus,
  getGoogleAuthUrl,
  googleAuthCallback,
  syncAllMyCustomers,
  disconnectGoogleContacts
} = require('../controllers/googleContacts.controller');
const { protect } = require('../middleware/auth.middleware');

// OAuth callback is redirected by Google (authenticated via HMAC-SHA256 signed state)
router.get('/callback', googleAuthCallback);

router.use(protect);
router.get('/status', getGoogleContactsStatus);
router.get('/auth-url', getGoogleAuthUrl);
router.post('/sync-all', syncAllMyCustomers);
router.delete('/disconnect', disconnectGoogleContacts);

module.exports = router;

