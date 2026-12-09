const { PrismaClient } = require('@prisma/client');

const globalForPrisma = globalThis;

/**
 * Instance unique de PrismaClient partagée dans toute l'application
 * afin d'éviter la multiplication des pools de connexions.
 */
const prisma =
  globalForPrisma.prisma ||
  new PrismaClient({
    log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  });

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.prisma = prisma;
}

module.exports = prisma;
