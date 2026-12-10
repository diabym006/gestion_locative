const SENSITIVE_FIELDS = new Set(['password', 'motDePasse', 'confirmPassword', 'currentPassword', 'newPassword', '_csrf']);

function sanitizeFormValues(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return {};
  }
  const safe = {};
  for (const [key, value] of Object.entries(data)) {
    if (!SENSITIVE_FIELDS.has(key)) {
      safe[key] = value;
    }
  }
  return safe;
}

/**
 * Middleware de validation Zod.
 * Valide req[source] et remplace les données par les valeurs nettoyées.
 * En cas d'échec, ré-affiche le formulaire (si options.view ou res.locals.formView est défini)
 * ou la page d'erreur avec les messages de validation.
 *
 * @param {import('zod').ZodTypeAny} schemaZod
 * @param {'body'|'query'|'params'} [source='body']
 * @param {{ view?: string, title?: string }} [options]
 */
function validate(schemaZod, source = 'body', options = {}) {
  return (req, res, next) => {
    const input = req[source];
    const parsed = schemaZod.safeParse(input);

    if (parsed.success) {
      if (source === 'query') {
        // Express 5 définit req.query comme getter en lecture seule
        req.validatedQuery = parsed.data;
      } else {
        req[source] = parsed.data;
      }
      return next();
    }

    const errors = parsed.error.issues.map((issue) => issue.message);
    const formView = options.view || res.locals.formView;

    if (formView) {
      return res.status(400).render(formView, {
        title: options.title || 'Formulaire invalide',
        errors,
        error: errors[0],
        values: sanitizeFormValues(input),
      });
    }

    return res.status(400).render('error', {
      title: 'Données invalides',
      statusCode: 400,
      message: errors.join(' '),
    });
  };
}

module.exports = validate;
