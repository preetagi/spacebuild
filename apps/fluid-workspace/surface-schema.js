import { REPORT_QUERY_SCHEMA } from './report-query.js';
import { APP_THEME_SCHEMA } from 'zero-dom-virtual-layout';
import { APP_ICON_CATALOG } from './resources/app-icon-catalog.js';
// Shared schema for advanced screen authoring and compiler field contracts.
export const SURFACE_PROPOSAL_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['name', 'summary', 'screens', 'routes', 'entities', 'actionBindings'],
  properties: {
    theme: APP_THEME_SCHEMA,
    appIcon: { type: 'string', enum: APP_ICON_CATALOG.map((icon) => icon.id), description: 'Optional app identity icon from the Space Mango family. Choose the closest catalog icon to the app purpose.' },
    name: { type: 'string', minLength: 1, maxLength: 80 },
    summary: { type: 'string', minLength: 1, maxLength: 600 },
    screens: {
      type: 'array', minItems: 1, maxItems: 32,
      items: {
        type: 'object', additionalProperties: false, required: ['id', 'title', 'intent'],
        properties: {
          id: { type: 'string', pattern: '^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$' },
          title: { type: 'string', minLength: 1, maxLength: 512 },
          intent: { type: 'string', minLength: 1, maxLength: 262144 }
        }
      }
    },
    routes: {
      type: 'array', maxItems: 128,
      items: {
        type: 'object', additionalProperties: false, required: ['from', 'event', 'to'],
        properties: {
          from: { type: 'string', pattern: '^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$' },
          event: { type: 'string', pattern: '^[a-z][a-z0-9_.:-]{0,127}$' },
          to: { type: 'string', pattern: '^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$' }
        }
      }
    },
    entities: {
      type: 'array', maxItems: 32,
      items: {
        type: 'object', additionalProperties: false, required: ['name', 'label', 'fields'],
        properties: {
          name: { type: 'string', pattern: '^[a-z][a-z0-9_]{0,63}$' },
          label: { type: 'string', minLength: 1, maxLength: 80 },
          fields: {
            type: 'array', maxItems: 64,
            items: {
              type: 'object', additionalProperties: false, required: ['name', 'label', 'type', 'required', 'options'],
              properties: {
                name: { type: 'string', pattern: '^[a-z][a-zA-Z0-9_]{0,63}$', description: 'Machine field identifier used exactly in screen bindings and input keys; label is display text.' },
                label: { type: 'string', minLength: 1, maxLength: 80 },
                type: { type: 'string', enum: ['string', 'number', 'boolean', 'date'] },
                required: { type: 'boolean' },
                options: { type: ['array', 'null'], minItems: 1, maxItems: 64, items: { type: 'string', maxLength: 128 } },
                minimum: { type: 'number' },
                maximum: { type: 'number' },
                step: { type: 'number', minimum: 0 }
              }
            }
          }
        }
      }
    },
    aiTasks: {
      type: 'array', maxItems: 16,
      description: 'Optional host-run, no-tools JSON model tasks. Keep instructions concise. Schemas are JSON-encoded strings because provider structured-output schemas cannot describe arbitrary nested schema objects.',
      items: {
        type: 'object', additionalProperties: false,
        required: ['id', 'instructions', 'inputSchemaJson', 'outputSchemaJson'],
        properties: {
          id: { type: 'string', pattern: '^[a-z][a-z0-9_-]{0,63}$' },
          instructions: { type: 'string', minLength: 1, maxLength: 2000 },
          inputSchemaJson: { type: 'string', minLength: 2, maxLength: 8192, description: 'JSON-encoded bounded JSON Schema object.' },
          outputSchemaJson: { type: 'string', minLength: 2, maxLength: 8192, description: 'JSON-encoded bounded JSON Schema object.' },
          imageField: { type: 'string', pattern: '^[a-z][a-zA-Z0-9_]{0,63}$', description: 'Optional top-level input string field that must contain one image data URL.' }
        }
      }
    },
    actionBindings: {
      type: 'array', maxItems: 128,
      items: {
        type: 'object', additionalProperties: false,
        required: ['event', 'operation', 'entity', 'idField', 'filterFields', 'successScreen', 'query', 'resultKey'],
        properties: {
          query: { ...REPORT_QUERY_SCHEMA, type: ['object', 'null'], description: 'Only report/export operations accept a query. Set null for navigation, list, get, create, update, archive and provider operations.' },
          resultKey: { type: ['string', 'null'], pattern: '^[a-z][a-z0-9_]{0,63}$', description: 'Report/export output identifier, paired with query; null for other operations.' },
          event: { type: 'string', pattern: '^[a-z][a-z0-9_.:-]{0,127}$' },
          operation: { type: 'string', enum: ['none', 'list', 'get', 'create', 'update', 'archive', 'report', 'export', 'ai.run', 'google_calendar.list', 'google_calendar.create', 'google_tasks.list', 'google_tasks.get', 'google_tasks.complete'] },
          taskId: { type: 'string', pattern: '^[a-z][a-z0-9_-]{0,63}$' },
          inputBindings: {
            type: 'array', maxItems: 32,
            description: 'Optional input-to-output references. Each source must be a declared earlier task output path, e.g. {inputField:"meal_macros",sourcePath:"viewModel.aiTasks.food_review.macros"}.',
            items: {
              type: 'object', additionalProperties: false, required: ['inputField', 'sourcePath'],
              properties: {
                inputField: { type: 'string', pattern: '^[a-z][a-zA-Z0-9_]{0,63}$' },
                sourcePath: { type: 'string', pattern: '^viewModel\\.aiTasks\\.[a-z][a-z0-9_-]{0,63}\\.[a-z][a-zA-Z0-9_.-]{0,255}$' }
              }
            }
          },
          entity: { type: ['string', 'null'], pattern: '^[a-z][a-z0-9_]{0,63}$' },
          idField: { type: ['string', 'null'], pattern: '^[a-z][a-zA-Z0-9_]{0,63}$' },
          filterFields: { type: ['array', 'null'], maxItems: 64, items: { type: 'string', pattern: '^[a-z][a-zA-Z0-9_]{0,63}$' } },
          successScreen: { type: ['string', 'null'], pattern: '^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$' }
        }
      }
    }
  }
};

