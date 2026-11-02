import { timingSafeEqual } from 'node:crypto';

// Optional shared password (any username). Keeps strangers from using a public
// deployment as a free proxy to the volunteer-run curlbus and OpenBus services.
export function basicAuth(password) {
  if (!password) return (req, res, next) => next();
  const expected = Buffer.from(password);

  return (req, res, next) => {
    const header = req.headers.authorization ?? '';
    if (header.startsWith('Basic ')) {
      const decoded = Buffer.from(header.slice(6), 'base64').toString();
      const given = Buffer.from(decoded.slice(decoded.indexOf(':') + 1));
      if (given.length === expected.length && timingSafeEqual(given, expected)) return next();
    }
    res.set('WWW-Authenticate', 'Basic realm="bus"').status(401).send('Authentication required');
  };
}
