# Ручной тест Worca + OMP

Готовые файлы для проверки реального workflow:

- `agents/writer.meta.json` + `agents/writer.md` — тестовый агент `writer`.
- `workflow-agent.json` — граф `task → writer → end` (для реального OMP).
- `workflow-task-end.json` — граф `task → end` (для mock-проверки сервера).
- `setup.sh` — создаёт проект/workflow/run через API и печатает команды.

Пошаговая инструкция (начиная с запуска сервера и выбора папки проекта):
[`docs/guides/OMP_HARNESS_TESTING.md`](../../docs/guides/OMP_HARNESS_TESTING.md).

Быстрый старт (сервер уже запущен с `WORCA_AGENTS_DIR=$PWD/examples/manual-omp/agents`):

```sh
./examples/manual-omp/setup.sh /путь/к/папке/проекта
```
