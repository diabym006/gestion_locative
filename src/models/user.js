const prisma = require('./prisma');

const MAX_FAILED_LOGINS = 5;
const LOCK_DURATION_MS = 15 * 60 * 1000;

/**
 * Recherche un utilisateur par son identifiant (utilisé pour recharger l'utilisateur en session).
 * @param {number} id
 */
async function findById(id) {
  if (!Number.isInteger(id) || id <= 0) {
    return null;
  }
  return prisma.user.findUnique({
    where: { id },
    select: {
      id: true,
      role: true,
    },
  });
}

/**
 * Recherche un utilisateur par son adresse email normalisée.
 * @param {string} email
 */
async function findByEmail(email) {
  if (typeof email !== 'string') {
    return null;
  }
  const normalizedEmail = email.trim().toLowerCase();
  return prisma.user.findUnique({
    where: { email: normalizedEmail },
  });
}

/**
 * Crée un nouvel utilisateur (le rôle est forcé côté serveur).
 * @param {{ nom?: string, email: string, passwordHash: string, role?: 'PROPRIETAIRE'|'GESTIONNAIRE'|'LOCATAIRE' }} data
 */
async function create({ nom, email, passwordHash, role = 'LOCATAIRE' }) {
  const normalizedEmail = email.trim().toLowerCase();
  return prisma.user.create({
    data: {
      email: normalizedEmail,
      nom,
      passwordHash,
      role,
    },
    select: {
      id: true,
      nom: true,
      email: true,
      role: true,
      createdAt: true,
    },
  });
}

/**
 * Incrémente le compteur d'échecs de connexion et verrouille le compte 15 min après 5 échecs.
 * @param {number} userId
 */
async function recordFailedLogin(userId) {
  return prisma.$transaction(async (tx) => {
    const user = await tx.user.findUnique({
      where: { id: userId },
      select: { failedLogins: true, lockedUntil: true },
    });

    if (!user) {
      return null;
    }

    const now = new Date();
    const lockExpired = user.lockedUntil && user.lockedUntil <= now;
    const nextAttempts = lockExpired ? 1 : user.failedLogins + 1;
    const lockedUntil =
      nextAttempts >= MAX_FAILED_LOGINS ? new Date(now.getTime() + LOCK_DURATION_MS) : null;

    return tx.user.update({
      where: { id: userId },
      data: {
        failedLogins: nextAttempts,
        lockedUntil,
      },
      select: {
        id: true,
        failedLogins: true,
        lockedUntil: true,
      },
    });
  });
}

/**
 * Réinitialise le compteur d'échecs et supprime le verrouillage après une connexion réussie.
 * @param {number} userId
 */
async function resetFailedLogins(userId) {
  return prisma.user.update({
    where: { id: userId },
    data: {
      failedLogins: 0,
      lockedUntil: null,
    },
    select: {
      id: true,
      failedLogins: true,
      lockedUntil: true,
    },
  });
}

/**
 * Met à jour le hash du mot de passe (rehash transparent si PBKDF2_ITERATIONS évolue).
 * @param {number} userId
 * @param {string} passwordHash
 */
async function updatePasswordHash(userId, passwordHash) {
  return prisma.user.update({
    where: { id: userId },
    data: { passwordHash },
    select: { id: true },
  });
}

module.exports = {
  findById,
  findByEmail,
  create,
  recordFailedLogin,
  resetFailedLogins,
  updatePasswordHash,
};
