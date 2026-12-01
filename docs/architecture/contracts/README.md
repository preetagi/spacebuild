# Resource contract reference artifacts

These are **F01 specification artifacts**, not shipped runtime schemas or public SDK APIs. See [the contract specification](../FLOW_RESOURCE_CONTRACTS.md) and [ADR 0001](../decisions/0001-resource-runtime-baseline.md).

| Artifact | Role |
| --- | --- |
| `common.schema.json` | Scoped references, exact pins, versions, dates and source identity |
| `commitment.schema.json` | Domain commitment state |
| `calendar-event.schema.json` | Normalized external event projection state |
| `resource.schema.json` | First-proof envelope and exact supported type branches |
| `command.schema.json` | Untrusted action proposals; server context is separate |
| `relationship.schema.json` | Server-created, user-confirmed concerns-meeting relation |
| `execution-run.schema.json` | Minimum host execution record shape |
| `applet-binding.schema.json` | Installation and explicit dataset/operation requirements |
| `calendar-result.schema.json` | Coverage, availability, freshness, completeness and items |
| `structural-cases.json` | Shape-valid and shape-invalid specification examples |
| `semantic-cases.json` | Required host/storage cases; specified, not executed |
| `evidence/f01-schema-validation.json` | Offline structural validation results and hashes |

All schemas use Draft 2020-12. Their reserved `https://flow.example/spec/resource/1/` IDs resolve through an offline schema registry containing this directory; do not fetch them over the network. Enable date/date-time format checks. Use `jsonschema.Draft202012Validator.check_schema` for schema validity and `Draft202012Validator(..., registry=offline_registry, format_checker=Draft202012Validator.FORMAT_CHECKER)` against each structural case. The recorded run used Python's already-available `jsonschema`/`referencing` tooling; no project dependency was added. These tools are not part of the SDK or workspace runtime.

Recompute each schema's SHA-256 and the structural fixture file hash when changing artifacts. The evidence lists those hashes. Run the complete positive/negative set with all local references registered and compare each result to its declared `valid` value. A successful structural run cannot verify policy, registry authenticity, semantic cross-references, concurrency or provider behavior. The twenty semantic cases require implementation and an executable acceptance workload later.

The existing workspace's bounded schema checker does not implement all constructs here (`$ref`, `oneOf`, conditionals and format assertions). Adopting these reference contracts requires a separately verified validation implementation; do not silently pass them to the existing subset checker.

From the repository root, this read-only check reproduces structural validation when those Python libraries are available:

```sh
python3 - <<'PY'
import json
from pathlib import Path
from jsonschema import Draft202012Validator
from referencing import Registry, Resource
root = Path('docs/architecture/contracts')
schemas = {p.name: json.loads(p.read_text()) for p in root.glob('*.schema.json')}
for schema in schemas.values():
    Draft202012Validator.check_schema(schema)
registry = Registry().with_resources(
    (s['$id'], Resource.from_contents(s)) for s in schemas.values()
)
cases = json.loads((root / 'structural-cases.json').read_text())['cases']
for case in cases:
    validator = Draft202012Validator(
        schemas[case['schema']], registry=registry,
        format_checker=Draft202012Validator.FORMAT_CHECKER
    )
    actual = not list(validator.iter_errors(case['instance']))
    assert actual == case['valid'], case['id']
print(f'{len(schemas)} schemas; {len(cases)} structural cases passed')
PY
```
