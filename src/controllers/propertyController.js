const propertyModel = require('../models/property');
const { propertyScope, propertyEditScope, canEditProperty } = require('../services/accessPolicy');
const { PROPERTY_TYPES, PROPERTY_STATUSES } = require('../validators/propertySchemas');
const { flash } = require('../utils/format');

const PAGE_SIZE = 10;
const MESSAGE_INTROUVABLE = "Ce bien n'existe pas ou vous n'y avez pas accès.";

/** Identifiant de l'URL : entier positif uniquement, sinon null (-> 404). */
function parseId(value) {
  return /^\d{1,9}$/.test(String(value)) ? Number(value) : null;
}

/**
 * 404 (et non 403) quand le bien n'existe pas OU n'appartient pas à l'utilisateur :
 * on ne révèle pas qu'un bien existe chez quelqu'un d'autre.
 */
function notFound(res) {
  return res.status(404).render('error', {
    title: 'Bien introuvable',
    statusCode: 404,
    message: MESSAGE_INTROUVABLE,
  });
}

// ---------------------------------------------------------------------------
// Middlewares propres aux biens
// ---------------------------------------------------------------------------

/** Charge un bien MODIFIABLE par l'utilisateur (géré par lui), sinon 404. */
async function loadEditableProperty(req, res, next) {
  const id = parseId(req.params.id);
  const property = id && (await propertyModel.findInScope(id, propertyEditScope(req.user)));
  if (!property) return notFound(res);
  req.property = property;
  return next();
}

/** Données du formulaire de création (aussi utilisées si la validation échoue). */
async function prepareCreateForm(req, res, next) {
  res.locals.formAction = '/biens';
  res.locals.isEdit = false;
  res.locals.types = PROPERTY_TYPES;
  res.locals.owners = await propertyModel.listOwners();
  next();
}

/** Données du formulaire de modification (aussi utilisées si la validation échoue). */
async function prepareEditForm(req, res, next) {
  res.locals.formAction = `/biens/${req.property.id}`;
  res.locals.isEdit = true;
  res.locals.types = PROPERTY_TYPES;
  res.locals.owners = await propertyModel.listOwners();
  next();
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

/** Liste filtrée par rôle (dans la requête), avec recherche, tri et pagination. */
async function index(req, res) {
  const q = req.validatedQuery || { sort: 'createdAt', order: 'desc', page: 1 };

  const filters = {};
  if (q.ville) filters.ville = { contains: q.ville };
  if (q.statut) filters.statut = q.statut;

  // Le champ de tri vient d'une liste blanche validée par zod (jamais tel quel de l'URL).
  const orderBy = { [q.sort]: q.order };
  const scope = propertyScope(req.user);

  let page = q.page;
  let { items, total } = await propertyModel.list({
    scope, filters, orderBy, skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE,
  });
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  if (page > pages) {
    page = pages;
    ({ items, total } = await propertyModel.list({
      scope, filters, orderBy, skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE,
    }));
  }

  const lienPage = (numero) => {
    const params = new URLSearchParams();
    if (q.ville) params.set('ville', q.ville);
    if (q.statut) params.set('statut', q.statut);
    params.set('sort', q.sort);
    params.set('order', q.order);
    params.set('page', String(numero));
    return `/biens?${params.toString()}`;
  };

  res.render('biens/index', {
    title: 'Biens — Gestion Locative',
    biens: items,
    total,
    page,
    pages,
    query: q,
    statuts: PROPERTY_STATUSES,
    lienPage,
    canCreate: req.user.role === 'GESTIONNAIRE',
    message: flash(req.query),
  });
}

async function show(req, res) {
  const id = parseId(req.params.id);
  const bien = id && (await propertyModel.findInScope(id, propertyScope(req.user)));
  if (!bien) return notFound(res);

  return res.render('biens/show', {
    title: `${bien.adresse} — Gestion Locative`,
    bien,
    canEdit: canEditProperty(req.user, bien),
    message: flash(req.query),
  });
}

function newForm(req, res) {
  res.render('biens/form', {
    title: 'Nouveau bien — Gestion Locative',
    values: { ville: '' },
    errors: [],
  });
}

async function create(req, res) {
  // req.body a été nettoyé par zod : seuls adresse, ville, type, loyer et ownerId restent.
  const data = req.body;
  if (!(await propertyModel.isOwner(data.ownerId))) {
    return res.status(400).render('biens/form', {
      title: 'Nouveau bien — Gestion Locative',
      values: data,
      errors: ['Le propriétaire choisi est invalide.'],
    });
  }

  // managerId vient de la session, jamais du formulaire.
  const bien = await propertyModel.create({ ...data, managerId: req.user.id });
  return res.redirect(`/biens/${bien.id}?ok=bien_cree`);
}

function edit(req, res) {
  const { adresse, ville, type, loyer, ownerId } = req.property;
  res.render('biens/form', {
    title: 'Modifier le bien — Gestion Locative',
    values: { adresse, ville, type, loyer: Number(loyer), ownerId },
    errors: [],
  });
}

async function update(req, res) {
  const data = req.body;
  if (!(await propertyModel.isOwner(data.ownerId))) {
    return res.status(400).render('biens/form', {
      title: 'Modifier le bien — Gestion Locative',
      values: data,
      errors: ['Le propriétaire choisi est invalide.'],
    });
  }

  await propertyModel.update(req.property.id, data);
  return res.redirect(`/biens/${req.property.id}?ok=bien_modifie`);
}

async function confirmDelete(req, res) {
  const nbContrats = await propertyModel.countLeases(req.property.id);
  res.render('biens/supprimer', {
    title: 'Supprimer le bien — Gestion Locative',
    bien: req.property,
    nbContrats,
  });
}

async function destroy(req, res) {
  // Un bien qui a des contrats ne peut pas être supprimé (historique des paiements).
  const nbContrats = await propertyModel.countLeases(req.property.id);
  if (nbContrats > 0) {
    return res.status(409).render('biens/supprimer', {
      title: 'Supprimer le bien — Gestion Locative',
      bien: req.property,
      nbContrats,
    });
  }

  await propertyModel.remove(req.property.id);
  return res.redirect('/biens?ok=bien_supprime');
}

module.exports = {
  parseId,
  loadEditableProperty,
  prepareCreateForm,
  prepareEditForm,
  index,
  show,
  newForm,
  create,
  edit,
  update,
  confirmDelete,
  destroy,
};
