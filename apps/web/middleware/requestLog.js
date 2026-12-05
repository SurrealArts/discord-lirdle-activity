import { clog } from '@lirdle/logger';

/**
 * Express middleware: log every rejected auth-sensitive request so a sign-in or
 * guess failure is visible in the container journal instead of only in the
 * player's browser console.
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 */
export function logRejectedRequest(req, res, next) {
  res.on('finish', () => {
    if (res.statusCode < 400) return;
    const parts = [`${req.method} ${req.path} -> ${res.statusCode}`];
    parts.push(`user=${req.discordUser?.id ?? 'anonymous'}`);
    const origin = req.get('origin');
    if (origin) parts.push(`origin=${origin}`);
    clog(console.log, `[apps/web/middleware/requestLog.js] ${parts.join(' ')}`);
  });
  next();
}
