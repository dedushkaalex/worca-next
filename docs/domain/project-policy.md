# Project & workspace policy

The one pure policy for project names and workspace paths
(`packages/domain/src/projects/policy.ts`); the boundary vocabulary and schemas
live in `packages/contracts/src/project.ts`. The domain performs **no filesystem
access**: it validates and canonicalizes strings, and always returns typed errors
in the Effect error channel — nothing is thrown.

## Project names

`validateProjectName` trims first; the first failing rule decides the reason.

| rule | accepted | refused (`InvalidProjectNameError.reason`) |
|---|---|---|
| trim | `"  Dev tools  "` → `Dev tools` | — |
| non-empty | `Dev tools` | `""`, `"   "` → `empty` |
| no control / zero-width / bidi characters | letters, spaces, unicode | `a\u0007b` → `control-char`; `a\u200Bb`, `a\u202Eb` → `control-char` |
| no path separator | `Dev tools` | `a/b`, `a\b` → `path-separator` |
| length ≤ 80 code points | astral characters count once | 81 code points → `too-long` |

## Workspace paths

`normalizeWorkspacePath` returns the canonical stored form. The first failing rule
decides the reason; the order is documented in the source.

| rule | accepted | refused (`InvalidProjectPathError.reason`) |
|---|---|---|
| trim | `"  /a/b  "` → `/a/b` | — |
| non-empty | `/a` | `""`, `"   "` → `empty` |
| no control / zero-width / bidi characters | unicode, spaces inside | `\u0007`, `\u200B`, `\u202E` → `control-char` |
| absolute shape | `/a`, `C:\a`, `\\srv\share\x` | `a/b`, `./a`, `../a`, `~/a`, `C:rel`, `C:` → `not-absolute` |
| no Windows device/extended prefix | — | `\\?\C:\x`, `\\.\pipe`, `//?/C:/x`, `//./share` → `device-path` |
| single leading separator (POSIX) or drive or UNC | `/a`, `C:/a`, `//srv/share` | `///a`, `////a` → `leading-slash` |
| complete UNC host+share | `//srv/share/x` | `//x`, `//server`, `//`, `\\server` → `unc-incomplete` |
| no `..` component | `/a/b` | `/a/../b`, `C:/a/../b`, `//srv/share/../x`, `\\..\\..\\x` → `traversal` |
| no Win32 alias segments (drive/UNC only) | `/a./b` stays POSIX-legal | `.. `, `...`, `name.`, `name ` on `C:`/UNC → `windows-segment` |
| length ≤ 4096 code points | astral characters count once | > 4096 → `too-long` |

Normalization:
- separators become `/`; repeated and trailing separators collapse (`/a//b/` → `/a/b`),
  roots keep theirs (`/`, `C:/`);
- `.` components are resolved away (`/a/./b` → `/a/b`); `..` is always refused;
- Windows-style input (`C:…`, UNC) additionally rejects segments Win32 would fold
  to a different name (`.. ` etc.);
- exactly two leading separators mean a UNC path; three or more are refused as a
  POSIX `//` ambiguity, never silently rewritten.

## Containment

`workspaceContains(root, path)` is **fail-closed**: both arguments must be
non-empty and already in canonical form (the outputs of
`normalizeWorkspacePath`); a raw or invalid input answers `false`, never a
guess. It is a lexical prefix check with a separator boundary (`/work` does not
contain `/work2`; `/` contains every POSIX absolute path, while a drive or UNC
root contains only its own tree; roots compare with or without their trailing
separator).

Limits, stated explicitly:
- **No filesystem check** — symlinks, mount points, `realpath` and disk identity
  belong to the filesystem layer, which needs fs; the domain stays pure.
- **Windows volume case is not folded** — `C:/Repo` does not lexically contain
  `c:/repo/x`. This is a documented false negative (it may refuse what Win32
  accepts, never accept what it refuses); resolution belongs to the storage/API
  boundary (T2.2/T3.3).
- Lexical checks assume the canonical form; callers pass policy output, not
  raw user input.

## Entity and construction

`newProject(name, workspacePath, { id?, now? })` composes the two checks and
returns the domain `Project` (`id`, `name`, `workspacePath`, `createdAt`). It is
pure; the default id (a UUID) and clock read the runtime environment, so tests
inject both. Persistence (T2.2) maps the entity to the `projects` row; the HTTP
wire shape is `ProjectDtoSchema` (T3.3).
