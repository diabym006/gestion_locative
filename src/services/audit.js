const prisma = require('../models/prisma');

async function log(req, action, entite, entiteId) {
  const userId = Object.prototype.hasOwnProperty.call(req, 'auditUserId')
    ? req.auditUserId
    : (req.user && req.user.id) || (req.session && req.session.userId) || null;
  const ip = req.ip || (req.socket && req.socket.remoteAddress) || 'unknown';

  return prisma.auditLog.create({
    data: {
      userId,
      action,
      entite,
      entiteId: Number.isInteger(entiteId) ? entiteId : null,
      ip: ip.slice(0, 45),
    },
  });
}

async function listRecent(limit = 100) {
  return prisma.auditLog.findMany({
    orderBy: { createdAt: 'desc' },
    take: limit,
    include: { user: { select: { id: true, nom: true, email: true } } },
  });
}

module.exports = { log, listRecent };
