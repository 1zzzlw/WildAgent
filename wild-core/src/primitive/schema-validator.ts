import wildSchema from '../../schema.json';

type JsonSchema = Record<string, any>;

interface OneOfDiscriminator {
  field: string;
  branches: Map<string, JsonSchema>;
}

const schemaReferences = new Map<string, JsonSchema>();
const oneOfDiscriminators = new WeakMap<JsonSchema, OneOfDiscriminator | null>();

export function validateBlueprintSchema(value: unknown): string[] {
  return validate(value, wildSchema as JsonSchema, '$');
}

export function validateSchemaDefinition(name: keyof typeof wildSchema.$defs, value: unknown, path: string): string[] {
  return validate(value, wildSchema.$defs[name], path);
}

function validate(value: unknown, inputSchema: JsonSchema, path: string): string[] {
  const schema = inputSchema.$ref ? resolveReference(inputSchema.$ref) : inputSchema;
  const errors: string[] = [];

  for (const rule of schema.allOf || []) errors.push(...validate(value, rule, path));
  if (schema.not && validate(value, schema.not, path).length === 0) {
    errors.push(`${path} 包含互斥字段或禁止的字段组合`);
  }
  if (schema.if) {
    const rule = validate(value, schema.if, path).length === 0 ? schema.then : schema.else;
    if (rule) errors.push(...validate(value, rule, path));
  }

  if (schema.oneOf) validateOneOf(value, schema, path, errors);

  if (schema.const !== undefined && value !== schema.const) {
    errors.push(`${path} 必须为 ${JSON.stringify(schema.const)}`);
  }
  if (schema.enum && !(schema.enum as unknown[]).includes(value)) {
    errors.push(`${path} 必须是 ${schema.enum.map((item: unknown) => JSON.stringify(item)).join(' / ')}`);
  }

  if (schema.type && !matchesType(value, schema.type)) {
    errors.push(`${path} 必须是 ${schema.type}`);
    return errors;
  }

  if (typeof value === 'number') {
    if (!Number.isFinite(value)) errors.push(`${path} 必须是有限数值`);
    if (schema.minimum !== undefined && value < schema.minimum) {
      errors.push(`${path} 不能小于 ${schema.minimum}`);
    }
    if (schema.maximum !== undefined && value > schema.maximum) {
      errors.push(`${path} 不能大于 ${schema.maximum}`);
    }
    if (schema.exclusiveMinimum !== undefined && value <= schema.exclusiveMinimum) {
      errors.push(`${path} 必须大于 ${schema.exclusiveMinimum}`);
    }
  }

  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) {
      errors.push(`${path} 长度不能小于 ${schema.minLength}`);
    }
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) {
      errors.push(`${path} 不符合格式 ${schema.pattern}`);
    }
  }

  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) {
      errors.push(`${path} 至少需要 ${schema.minItems} 项`);
    }
    if (schema.maxItems !== undefined && value.length > schema.maxItems) {
      errors.push(`${path} 最多允许 ${schema.maxItems} 项`);
    }
    if (schema.items) {
      value.forEach((item, index) => {
        errors.push(...validate(item, schema.items, `${path}[${index}]`));
      });
    }
    if (schema.uniqueItems && new Set(value.map(item => JSON.stringify(item))).size !== value.length) {
      errors.push(`${path} 不允许重复项`);
    }
  }

  if (isObject(value)) {
    for (const required of schema.required || []) {
      if (!(required in value)) errors.push(`${path}.${required} 为必填字段`);
    }

    for (const [key, child] of Object.entries(value)) {
      const childSchema = schema.properties?.[key];
      if (childSchema) {
        errors.push(...validate(child, childSchema, `${path}.${key}`));
      } else if (schema.additionalProperties === false) {
        errors.push(`${path}.${key} 是未知字段`);
      } else if (isObject(schema.additionalProperties)) {
        errors.push(...validate(child, schema.additionalProperties, `${path}.${key}`));
      }
    }
  }

  return errors;
}

function validateOneOf(value: unknown, schema: JsonSchema, path: string, errors: string[]): void {
  const selected = selectBranch(value, schema);
  const selectedErrors = selected && validate(value, selected, path);
  if (selectedErrors?.length === 0) return;

  // 失败输入仍走完整 oneOf，以保留诊断内容与候选错误顺序。
  const candidates = (schema.oneOf as JsonSchema[]).map(candidate =>
    candidate === selected && selectedErrors ? selectedErrors : validate(value, candidate, path),
  );
  const matchCount = candidates.filter(candidateErrors => candidateErrors.length === 0).length;
  if (matchCount === 1) return;
  const reasons = candidates
    .sort((a, b) => a.length - b.length)
    .map(candidateErrors => candidateErrors[0])
    .filter(Boolean)
    .slice(0, 2)
    .join('；');
  errors.push(`${path} 必须且只能匹配一种结构${reasons ? `（${reasons}）` : ''}`);
}

function selectBranch(value: unknown, schema: JsonSchema): JsonSchema | undefined {
  if (!isObject(value)) return;
  let discriminator = oneOfDiscriminators.get(schema);
  if (discriminator === undefined) {
    discriminator = indexOneOf(schema.oneOf);
    oneOfDiscriminators.set(schema, discriminator);
  }
  if (!discriminator || !Object.prototype.propertyIsEnumerable.call(value, discriminator.field)) return;
  return discriminator.branches.get(value[discriminator.field]);
}

function indexOneOf(candidates: JsonSchema[]): OneOfDiscriminator | null {
  for (const field of ['type', 'kind']) {
    const branches = new Map<string, JsonSchema>();
    let disjoint = true;
    for (const candidate of candidates) {
      const tags = getRequiredTags(candidate, field);
      if (!tags || tags.some(tag => branches.has(tag))) {
        disjoint = false;
        break;
      }
      for (const tag of tags) branches.set(tag, candidate);
    }
    if (disjoint) return { field, branches };
  }
  return null;
}

/** 只有每条有效路径都要求固定标签，才能跳过其他候选。solid 等嵌套联合也从 schema 读取。 */
function getRequiredTags(input: JsonSchema, field: string, ancestors: JsonSchema[] = []): string[] | null {
  const schema = input.$ref ? resolveReference(input.$ref) : input;
  const property = schema.properties?.[field];
  if (schema.type === 'object' && schema.required?.includes(field)
    && !property?.$ref && typeof property?.const === 'string') {
    return [property.const];
  }
  if (!schema.oneOf?.length || ancestors.includes(schema)) return null;
  const tags = [];
  for (const branch of schema.oneOf as JsonSchema[]) {
    const branchTags = getRequiredTags(branch, field, [...ancestors, schema]);
    if (!branchTags) return null;
    tags.push(...branchTags);
  }
  return tags;
}

function resolveReference(reference: string): JsonSchema {
  const cached = schemaReferences.get(reference);
  if (cached) return cached;
  if (!reference.startsWith('#/')) {
    throw new Error(`Unsupported schema reference: ${reference}`);
  }
  const segments = reference
    .slice(2)
    .split('/')
    .map(segment => segment.replace(/~1/g, '/').replace(/~0/g, '~'));
  let value: any = wildSchema;
  for (const segment of segments) value = value?.[segment];
  if (!value) throw new Error(`Schema reference not found: ${reference}`);
  schemaReferences.set(reference, value as JsonSchema);
  return value as JsonSchema;
}

function matchesType(value: unknown, type: string): boolean {
  switch (type) {
    case 'array': return Array.isArray(value);
    case 'object': return isObject(value);
    case 'integer': return Number.isInteger(value);
    case 'number': return typeof value === 'number';
    case 'string': return typeof value === 'string';
    case 'boolean': return typeof value === 'boolean';
    case 'null': return value === null;
    default: return true;
  }
}

function isObject(value: unknown): value is Record<string, any> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
