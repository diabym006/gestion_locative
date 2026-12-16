/** Petites fonctions d'affichage passées aux vues EJS. */

function montant(valeur) {
  const n = Number(valeur);
  if (!Number.isFinite(n)) return '';
  return `${n.toLocaleString('fr-FR', { maximumFractionDigits: 2 }).replace(/ | /g, ' ')} FCFA`;
}

function date(valeur) {
  if (!valeur) return '';
  const d = new Date(valeur);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('fr-FR', { timeZone: 'UTC' });
}

/** Format attendu par <input type="date"> : AAAA-MM-JJ. */
function dateInput(valeur) {
  if (!valeur) return '';
  const d = new Date(valeur);
  return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10);
}

const STATUTS = {
  LIBRE: 'Libre',
  LOUE: 'Loué',
  ACTIF: 'Actif',
  TERMINE: 'Terminé',
  EN_ATTENTE: 'En attente',
  PAYE: 'Payé',
  ECHEC: 'Échec',
};

function statut(valeur) {
  return STATUTS[valeur] || valeur;
}

/**
 * Messages affichés après une redirection (?ok=cle). Seules ces clés sont acceptées :
 * le texte n'est jamais repris de l'URL, donc aucune injection possible par ce biais.
 */
const MESSAGES = {
  bien_cree: 'Bien créé.',
  bien_modifie: 'Bien modifié.',
  bien_supprime: 'Bien supprimé.',
  contrat_cree: 'Contrat créé : le bien est maintenant loué.',
  contrat_modifie: 'Contrat modifié.',
  contrat_termine: 'Contrat terminé : le bien est de nouveau libre.',
  contrat_supprime: 'Contrat supprimé.',
  paiement_initie: 'Paiement transmis à l’opérateur mobile money.',
};

function flash(query) {
  const cle = query && typeof query.ok === 'string' ? query.ok : '';
  return MESSAGES[cle] || null;
}

module.exports = { montant, date, dateInput, statut, flash };
