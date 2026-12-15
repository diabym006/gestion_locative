const { z } = require('zod');

const montant = (libelle) =>
  z.coerce
    .number({ error: `${libelle} doit être un nombre.` })
    .positive(`${libelle} doit être supérieur(e) à 0.`)
    .max(1_000_000_000, `${libelle} est trop élevé(e).`);

const date = (libelle) =>
  z.coerce.date({ error: `${libelle} est invalide.` });

const datesCoherentes = (d) => d.dateFin > d.dateDebut;
const ERREUR_DATES = {
  error: 'La date de fin doit être postérieure à la date de début.',
  path: ['dateFin'],
};

/**
 * Création d'un contrat. Le bien et le locataire sont choisis dans des listes,
 * puis revérifiés en base dans le contrôleur (bien géré par l'utilisateur et LIBRE,
 * locataire ayant bien le rôle LOCATAIRE).
 */
const leaseCreateSchema = z
  .object({
    propertyId: z.coerce.number({ error: 'Choisissez un bien.' }).int().positive('Choisissez un bien.'),
    tenantId: z.coerce.number({ error: 'Choisissez un locataire.' }).int().positive('Choisissez un locataire.'),
    dateDebut: date('La date de début'),
    dateFin: date('La date de fin'),
    loyer: montant('Le loyer'),
    caution: montant('La caution'),
  })
  .refine(datesCoherentes, ERREUR_DATES);

/** Modification d'un contrat : le bien et le locataire ne changent pas. */
const leaseUpdateSchema = z
  .object({
    dateDebut: date('La date de début'),
    dateFin: date('La date de fin'),
    loyer: montant('Le loyer'),
    caution: montant('La caution'),
  })
  .refine(datesCoherentes, ERREUR_DATES);

module.exports = { leaseCreateSchema, leaseUpdateSchema };
