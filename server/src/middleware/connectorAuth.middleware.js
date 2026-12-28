const crypto = require('crypto');

const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;

/**
 * Compute HMAC-SHA256 signature for connector payload verification.
 */
const signConnectorPayload = (secret, timestamp, rawBody = '') => {
  return crypto
    .createHmac('sha256', String(secret))
    .update(`${timestamp}.${rawBody}`)
    .digest('hex');
};

/**
 * Authenticates the office LAN biometric connector via HMAC-SHA256 signature + timestamp window.
 */
const protectConnector = (req, res, next) => {
  const configuredSecret = String(process.env.BIOMETRIC_CONNECTOR_SECRET || '').trim();
  if (!configuredSecret) {
    return res.status(503).json({
      success: false,
      message: 'Biometric connector secret is not configured on the server.'
    });
  }

  const connectorId = String(req.headers['x-connector-id'] || '').trim();
  const timestampStr = String(req.headers['x-timestamp'] || '').trim();
  const signatureHex = String(req.headers['x-signature'] || '').trim();

  if (!connectorId || !timestampStr || !signatureHex) {
    return res.status(401).json({
      success: false,
      message: 'Missing biometric connector authentication headers.'
    });
  }

  const reqTs = Number(timestampStr);
  if (!Number.isFinite(reqTs) || Math.abs(Date.now() - reqTs) > MAX_CLOCK_SKEW_MS) {
    return res.status(401).json({
      success: false,
      message: 'Biometric connector timestamp expired or invalid.'
    });
  }

  const rawBody = typeof req.rawBody === 'string'
    ? req.rawBody
    : (req.method === 'GET' ? '' : JSON.stringify(req.body || {}));

  const expectedHex = signConnectorPayload(configuredSecret, timestampStr, rawBody);
  const providedBuf = Buffer.from(signatureHex, 'utf8');
  const expectedBuf = Buffer.from(expectedHex, 'utf8');

  if (providedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(providedBuf, expectedBuf)) {
    return res.status(401).json({
      success: false,
      message: 'Invalid biometric connector signature.'
    });
  }

  req.connectorId = connectorId;
  return next();
};

module.exports = { protectConnector, signConnectorPayload };

