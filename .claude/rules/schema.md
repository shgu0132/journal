---
paths:
  - 
  - 
---

# Schema & database conventions

Full schema reference (tables, columns, relationships):


## Constraints that shape everything here

- Oracle 19c SE2, limited to a **single PDB per CDB**. There is no second
  PDB available without an edition upgrade — this is a licensing
  constraint, not a config option to work around.
- Primary + warm standby ADB instance exist for production; TEST schemas
  are not replicated to standby.

## Working in this area

- Before writing or modifying a query, check the schema reference above
  for the actual column names and relationships — don't infer them from
  variable names in surrounding code, which may be stale.

