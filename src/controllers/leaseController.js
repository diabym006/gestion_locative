const leaseModel = require('../models/lease');
const { LeaseError } = require('../models/lease');
const { leaseScope, leaseEditScope, canEditLease } = require('../services/accessPolicy');
const { parseId } = require('./propertyController');
const { flash } = require('../utils/format');
const audit = require('../services/audit');

const MESSAGE_INTROUVABLE = "Ce contrat n'existe pas ou vous n'y avez pas accès.";

function notFound(res) {
  return res.status(404).render('error', {
    title: 'Contrat introuvable',
    statusCode: 404,
    message: MESSAGE_INTROUVABLE,
  });
}

// ---------------------------------------------------------------------------
// Middlewares propres aux contrats
// ---------------------------------------------------------------------------

/** Charge un contrat MODIFIABLE (bien géré par l'utilisateur), sinon 404. */
async function loadEditableLease(req, res, next) {
  const id = parseId(req.params.id);
  const lease = id && (await leaseModel.findInScope(id, leaseEditScope(req.user)));
  if (!lease) return notFound(res);
  req.lease = lease;
  return next();
}

async function prepareCreateForm(req, res, next) {
  res.locals.formAction = '/contrats';
  res.locals.isEdit = false;
  res.locals.properties = await leaseModel.listAvailableProperties(req.user.id);
  res.locals.tenants = await leaseModel.listTenants();
  next();
}

function prepareEditForm(req, res, next) {
  res.locals.formAction = `/contrats/${req.lease.id}`;
  res.locals.isEdit = true;
  res.locals.contrat = req.lease;
  next();
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

/** Liste filtrée par rôle dans la requête (le locataire ne voit que ses contrats). */
async function index(req, res) {
  const contrats = await leaseModel.list(leaseScope(req.user));
  res.render('contrats/index', {
    title: 'Contrats — Gestion Locative',
    contrats,
    canCreate: req.user.role === 'GESTIONNAIRE',
    message: flash(req.query),
  });
}

async function show(req, res) {
  const id = parseId(req.params.id);
  const contrat = id && (await leaseModel.findInScope(id, leaseScope(req.user)));
  if (!contrat) return notFound(res);

  return res.render('contrats/show', {
    title: `Contrat n° ${contrat.id} — Gestion Locative`,
    contrat,
    canEdit: canEditLease(req.user, contrat),
    message: flash(req.query),
    error: null,
  });
}

function newForm(req, res) {
  res.render('contrats/form', {
    title: 'Nouveau contrat — Gestion Locative',
    values: {},
    errors: [],
  });
}

async function create(req, res) {
  try {
    // Le gestionnaire vient de la session ; le bien et le locataire sont revérifiés en base.
    const contrat = await leaseModel.createForManager(req.user.id, req.body);
    return res.redirect(`/contrats/${contrat.id}?ok=contrat_cree`);
  } catch (err) {
    if (!(err instanceof LeaseError)) throw err;
    return res.status(400).render('contrats/form', {
      title: 'Nouveau contrat — Gestion Locative',
      values: req.body,
      errors: [err.message],
    });
  }
}

function edit(req, res) {
  if (req.lease.statut !== 'ACTIF') {
    return res.status(409).render('contrats/show', {
      title: `Contrat n° ${req.lease.id} — Gestion Locative`,
      contrat: req.lease,
      canEdit: false,
      message: null,
      error: 'Un contrat terminé ne peut pas être modifié.',
    });
  }
  const { dateDebut, dateFin, loyer, caution } = req.lease;
  return res.render('contrats/form', {
    title: 'Modifier le contrat — Gestion Locative',
    values: { dateDebut, dateFin, loyer: Number(loyer), caution: Number(caution) },
    errors: [],
  });
}

async function update(req, res) {
  if (req.lease.statut !== 'ACTIF') {
    return res.status(409).render('contrats/show', {
      title: `Contrat n° ${req.lease.id} — Gestion Locative`,
      contrat: req.lease,
      canEdit: false,
      message: null,
      error: 'Un contrat terminé ne peut pas être modifié.',
    });
  }
  await leaseModel.update(req.lease.id, req.body);
  await audit.log(req, 'CONTRAT_MODIFIE', 'Lease', req.lease.id);
  return res.redirect(`/contrats/${req.lease.id}?ok=contrat_modifie`);
}

async function terminate(req, res) {
  try {
    await leaseModel.terminate(req.lease);
    await audit.log(req, 'CONTRAT_TERMINE', 'Lease', req.lease.id);
    return res.redirect(`/contrats/${req.lease.id}?ok=contrat_termine`);
  } catch (err) {
    if (!(err instanceof LeaseError)) throw err;
    return res.status(409).render('contrats/show', {
      title: `Contrat n° ${req.lease.id} — Gestion Locative`,
      contrat: req.lease,
      canEdit: true,
      message: null,
      error: err.message,
    });
  }
}

function confirmDelete(req, res) {
  res.render('contrats/supprimer', {
    title: 'Supprimer le contrat — Gestion Locative',
    contrat: req.lease,
    error: null,
  });
}

async function destroy(req, res) {
  try {
    await leaseModel.remove(req.lease);
    return res.redirect('/contrats?ok=contrat_supprime');
  } catch (err) {
    if (!(err instanceof LeaseError)) throw err;
    return res.status(409).render('contrats/supprimer', {
      title: 'Supprimer le contrat — Gestion Locative',
      contrat: req.lease,
      error: err.message,
    });
  }
}

module.exports = {
  loadEditableLease,
  prepareCreateForm,
  prepareEditForm,
  index,
  show,
  newForm,
  create,
  edit,
  update,
  terminate,
  confirmDelete,
  destroy,
};
