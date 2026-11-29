// Consistent error format: { error: { code, message, fields? } }
export class ApiError extends Error {
  constructor(status, code, message, fields) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

export const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

export function notFound(req, res) {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found.' } });
}

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, next) {
  if (err instanceof ApiError) {
    return res.status(err.status).json({ error: { code: err.code, message: err.message, fields: err.fields } });
  }
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: { code: 'INVALID_JSON', message: 'Request body is not valid JSON.' } });
  }
  if (err.code === 11000) {
    if (err.keyPattern?.walletAddress) {
      return res.status(409).json({
        error: {
          code: 'WALLET_ALREADY_LINKED',
          message: 'This Ethereum wallet is already linked to another AegisChain account.',
        },
      });
    }
    // Unique index hit (e.g. two simultaneous registrations with the same email)
    return res.status(409).json({ error: { code: 'EMAIL_EXISTS', message: 'An identity with this email already exists.' } });
  }
  if (err.name === 'ValidationError') {
    return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Submitted data is invalid.' } });
  }
  if (['MongooseServerSelectionError', 'MongoNetworkError', 'MongoServerSelectionError'].includes(err.name)) {
    return res.status(503).json({ error: { code: 'DATABASE_UNAVAILABLE', message: 'Database is unavailable. Try again shortly.' } });
  }
  // Log details on the server only; never leak stack traces or DB internals to the browser.
  console.error(err);
  res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Something went wrong on our side.' } });
}
