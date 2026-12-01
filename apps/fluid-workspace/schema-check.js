// Validator for the deliberately small JSON Schema subset emitted by this host.
// Semantic cross-references remain the compiler's responsibility.
export function checkSchema(value, schema) {
  const issues = [];
  let visited = 0;
  const visit = (item, spec, path, depth, errors) => {
    if (++visited > 20000 || depth > 40) { errors.push(`${path}: schema validation complexity limit exceeded.`); return; }
    if (errors.length >= 32) return;
    if (spec.anyOf) {
      for (const choice of spec.anyOf) { const branch = []; visit(item, choice, path, depth + 1, branch); if (!branch.length) return; }
      errors.push(`${path}: does not match an offered resource contract.`); return;
    }
    const kinds = Array.isArray(spec.type) ? spec.type : [spec.type];
    const matches = type => type === 'null' ? item === null : type === 'array' ? Array.isArray(item) : type === 'object' ? item !== null && typeof item === 'object' && !Array.isArray(item) : type === 'integer' ? Number.isSafeInteger(item) : type === 'number' ? typeof item === 'number' && Number.isFinite(item) : typeof item === type;
    if (!kinds.some(matches)) { errors.push(`${path}: expected ${kinds.join(' or ')}.`); return; }
    if (spec.enum && !spec.enum.includes(item)) errors.push(`${path}: value is not offered.`);
    if (typeof item === 'string') {
      if (spec.minLength !== undefined && item.length < spec.minLength || spec.maxLength !== undefined && item.length > spec.maxLength || spec.pattern && !new RegExp(spec.pattern).test(item)) errors.push(`${path}: invalid string length or identifier.`);
    } else if (typeof item === 'number') {
      if (spec.minimum !== undefined && item < spec.minimum || spec.maximum !== undefined && item > spec.maximum) errors.push(`${path}: number is outside the supported range.`);
    } else if (Array.isArray(item)) {
      if (spec.minItems !== undefined && item.length < spec.minItems || spec.maxItems !== undefined && item.length > spec.maxItems) { errors.push(`${path}: invalid collection length.`); return; }
      item.forEach((child, index) => visit(child, spec.items, `${path}/${index}`, depth + 1, errors));
    } else if (item !== null && typeof item === 'object') {
      for (const key of spec.required || []) if (!Object.hasOwn(item, key)) errors.push(`${path}/${key}: required field missing.`);
      for (const key of Object.keys(item)) {
        if (!Object.hasOwn(spec.properties || {}, key)) { if (spec.additionalProperties === false) errors.push(`${path}: unknown property.`); }
        else visit(item[key], spec.properties[key], `${path}/${key}`, depth + 1, errors);
      }
    }
  };
  try { visit(value, schema, '', 0, issues); } catch { issues.push('Malformed schema value.'); }
  return issues.slice(0, 32);
}
