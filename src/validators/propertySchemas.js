const { z } = require('zod');

const PROPERTY_TYPES = ['Appartement', 'Maison', 'Studio', 'Magasin', 'Bureau', 'Terrain'];
const PROPERTY_STATUSES = ['LIBRE', 'LOUE'];

/**
 * Formulaire d'un bien. Liste blanche : seuls ces champs sont gardés (zod retire les autres),
 * donc managerId, statut ou id envoyés dans le formulaire sont ignorés (anti mass assignment).
 * Le propriétaire choisi est en plus vérifié en base (rôle PROPRIETAIRE) dans le contrôleur.
 */
const propertySchema = z.object({
  adresse: z
    .string({ error: "L'adresse est requise." })
    .trim()
    .min(3, "L'adresse doit contenir au moins 3 caractères.")
    .max(255, "L'adresse ne doit pas dépasser 255 caractères."),
  ville: z
    .string({ error: 'La ville est requise.' })
    .trim()
    .min(2, 'La ville doit contenir au moins 2 caractères.')
    .max(120, 'La ville ne doit pas dépasser 120 caractères.'),
  type: z.enum(PROPERTY_TYPES, { error: 'Type de bien invalide.' }),
  loyer: z.coerce
    .number({ error: 'Le loyer doit être un nombre.' })
    .positive('Le loyer doit être supérieur à 0.')
    .max(1_000_000_000, 'Le loyer est trop élevé.'),
  ownerId: z.coerce
    .number({ error: 'Choisissez un propriétaire.' })
    .int('Choisissez un propriétaire.')
    .positive('Choisissez un propriétaire.'),
});

/**
 * Paramètres de recherche de la liste des biens (D4).
 * Toute valeur invalide est ramenée à une valeur par défaut (.catch) :
 * ?sort=passwordHash -> tri par défaut, ?page=-5 -> page 1.
 */
const SORT_FIELDS = ['createdAt', 'loyer', 'ville'];

const propertyQuerySchema = z.object({
  ville: z.string().trim().max(120).optional().catch(undefined),
  statut: z.enum(PROPERTY_STATUSES).optional().catch(undefined),
  sort: z.enum(SORT_FIELDS).catch('createdAt'),
  order: z.enum(['asc', 'desc']).catch('desc'),
  page: z.coerce.number().int().min(1).max(10_000).catch(1),
});

module.exports = {
  PROPERTY_TYPES,
  PROPERTY_STATUSES,
  SORT_FIELDS,
  propertySchema,
  propertyQuerySchema,
};
