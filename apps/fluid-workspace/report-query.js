import { checkSchema } from './schema-check.js';
const field = { type: 'string', pattern: '^[a-z][a-zA-Z0-9_]{0,63}$' };
const object = properties => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties });
export const REPORT_QUERY_SCHEMA = object({
  where: { type: 'array', maxItems: 16, items: object({ field, op: { type: 'string', enum: ['eq', 'ne', 'lt', 'lte', 'gt', 'gte', 'contains'] }, value: { type: ['string', 'number', 'boolean'], maxLength: 256 } }) },
  timeZone: { type: 'string', minLength: 1, maxLength: 80 },
  groupBy: { ...object({ field, bucket: { type: 'string', enum: ['value', 'month'] } }), type: ['object', 'null'] },
  aggregates: { type: 'array', maxItems: 8, items: object({ op: { type: 'string', enum: ['count', 'sum', 'avg', 'min', 'max'] }, field: { ...field, type: ['string', 'null'] }, as: field }) },
  orderBy: { type: 'array', maxItems: 4, items: object({ field, direction: { type: 'string', enum: ['asc', 'desc'] } }) },
  offset: { type: 'integer', minimum: 0, maximum: 25000 }, limit: { type: 'integer', minimum: 1, maximum: 500 }
});
const safeField = name => !['__proto__', 'constructor', 'prototype'].includes(name);
const validDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
export function reportFields(query, entity) {
  if (!query.aggregates.length) return entity.fields;
  return [...(query.groupBy ? [{ name: query.groupBy.field, type: 'string' }] : []), ...query.aggregates.map(aggregate => ({ name: aggregate.as, type: 'number' }))];
}
export function validateReportQuery(query, entity) {
  const issues = checkSchema(query, REPORT_QUERY_SCHEMA);
  if (issues.length || !entity) return issues.length ? issues : ['Report entity is unknown.'];
  const fields = new Map(entity.fields.map(item => [item.name, item]));
  try { new Intl.DateTimeFormat('en-US', { timeZone: query.timeZone }).format(); } catch { issues.push('Report timezone must be an IANA timezone.'); }
  for (const filter of query.where) {
    const type = fields.get(filter.field)?.type;
    if (!type) { issues.push('Report filter references an unknown field.'); continue; }
    const compatible = type === 'number' ? typeof filter.value === 'number' && Number.isFinite(filter.value) : type === 'boolean' ? typeof filter.value === 'boolean' : typeof filter.value === 'string';
    if (!compatible) issues.push('Report filter value must match the field type.');
    if (filter.op === 'contains' && type !== 'string' || ['lt', 'lte', 'gt', 'gte'].includes(filter.op) && !['number', 'date'].includes(type)) issues.push('Report comparison is not supported for that field type.');
    if (type === 'date' && !['$today', '$monthStart', '$nextMonthStart'].includes(filter.value) && !validDate(filter.value)) issues.push('Report date must be YYYY-MM-DD or an offered relative date.');
  }
  if (query.groupBy && (!fields.has(query.groupBy.field) || !query.aggregates.length || query.groupBy.bucket === 'month' && fields.get(query.groupBy.field)?.type !== 'date')) issues.push('Report grouping requires a declared field and aggregates; month grouping requires a date field.');
  const aliases = new Set(query.groupBy ? [query.groupBy.field] : []);
  for (const aggregate of query.aggregates) {
    if (!safeField(aggregate.as) || aliases.has(aggregate.as)) issues.push('Report aggregate aliases must be safe and unique.');
    aliases.add(aggregate.as);
    if (aggregate.op === 'count' ? aggregate.field !== null : fields.get(aggregate.field)?.type !== 'number') issues.push('Count uses field null; other aggregates require a numeric field.');
  }
  const outputFields = new Set(reportFields(query, entity).map(item => item.name));
  for (const order of query.orderBy) if (!outputFields.has(order.field)) issues.push('Report sort field is not present in its output.');
  return issues;
}
function relativeDates(now, timeZone) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now).map(part => [part.type, part.value]));
  const year = Number(parts.year), month = Number(parts.month);
  return { $today: `${parts.year}-${parts.month}-${parts.day}`, $monthStart: `${parts.year}-${parts.month}-01`, $nextMonthStart: `${month === 12 ? year + 1 : year}-${String(month === 12 ? 1 : month + 1).padStart(2, '0')}-01` };
}
export function executeReportQuery(rows, query, entity, { now = new Date() } = {}) {
  const issues = validateReportQuery(query, entity);
  if (issues.length) throw new Error(issues.join(' '));
  if (!Array.isArray(rows) || rows.length > 25000) throw new Error('Reports support at most 25,000 source rows.');
  const dates = relativeDates(now, query.timeZone);
  const filtered = rows.filter(row => query.where.every(filter => {
    const left = row[filter.field], right = typeof filter.value === 'string' && Object.hasOwn(dates, filter.value) ? dates[filter.value] : filter.value;
    if (left === null || left === undefined) return false;
    switch (filter.op) {
      case 'eq': return left === right; case 'ne': return left !== right;
      case 'lt': return left < right; case 'lte': return left <= right; case 'gt': return left > right; case 'gte': return left >= right;
      case 'contains': return typeof left === 'string' && left.toLocaleLowerCase().includes(right.toLocaleLowerCase());
      default: return false;
    }
  }));
  let output = filtered;
  if (query.aggregates.length) {
    const groups = new Map();
    if (!query.groupBy) groups.set(null, []);
    for (const row of filtered) {
      let key = query.groupBy ? row[query.groupBy.field] ?? null : null;
      if (query.groupBy?.bucket === 'month' && typeof key === 'string') key = key.slice(0, 7);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(row);
    }
    output = [...groups].map(([key, group]) => {
      const result = query.groupBy ? { [query.groupBy.field]: key } : {};
      for (const aggregate of query.aggregates) {
        const values = group.map(row => row[aggregate.field]).filter(value => typeof value === 'number' && Number.isFinite(value));
        result[aggregate.as] = aggregate.op === 'count' ? group.length : !values.length ? null : aggregate.op === 'sum' ? values.reduce((a, b) => a + b, 0) : aggregate.op === 'avg' ? values.reduce((a, b) => a + b, 0) / values.length : aggregate.op === 'min' ? Math.min(...values) : Math.max(...values);
      }
      if (Object.values(result).some(value => typeof value === 'number' && !Number.isFinite(value))) throw new Error('Report aggregate exceeded the numeric range.');
      return result;
    });
  }
  output = [...output].sort((left, right) => {
    for (const order of query.orderBy) { const a = left[order.field], b = right[order.field]; const difference = a === b ? 0 : a == null ? 1 : b == null ? -1 : a < b ? -1 : 1; if (difference) return order.direction === 'desc' ? -difference : difference; }
    return 0;
  });
  return { rows: output.slice(query.offset, query.offset + query.limit), total: output.length, matched: filtered.length, offset: query.offset, limit: query.limit, hasMore: query.offset + query.limit < output.length, observedAt: now.toISOString(), timeZone: query.timeZone };
}
