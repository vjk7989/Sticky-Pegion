SQL migrations are applied in numeric order by migrate.go.

- Name files NNNNNN_name.up.sql. The version is digits only and must be unique; duplicates or signed versions fail the load.
- Each file runs in its own transaction. Do not put BEGIN, COMMIT or ROLLBACK in a file; they are rejected.
- Files are immutable once released. There is no checksum check, so an edited applied file is silently ignored.
- A new file with a lower version than already-applied ones still runs (out-of-order is allowed).
