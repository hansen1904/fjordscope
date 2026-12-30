# Contributing to Fjordscope

Thank you for helping. Bug reports, ideas, documentation and code are all
welcome. Fjordscope is in early development, so things still change quickly.

## Report a bug or suggest something

[Open an issue](https://github.com/hansen1904/fjordscope/issues). For a bug, say:

- what you did, what you expected and what happened instead
- how you run Fjordscope, and the versions of your databases
- what kind of data you send, such as OpenTelemetry or JSON lines

Remove passwords, tokens, internal addresses and customer data from logs and
screenshots first. Issues are public.

**Found a security problem?** Don't put the details in an issue. Open one that
only asks for a private way to get in touch.

## Before you write code

Small fixes can go straight to a pull request. For anything larger, open an
issue first, so that you don't spend time on something that doesn't fit. The
[goals and non-goals](README.md#goals) say what does.

## Set up

You need Git, Docker, Go and Node.js. The versions in use are in
[go.mod](go.mod) and the [Dockerfile](Dockerfile).

1. Fork the repository on GitHub, then clone your fork:

   ```sh
   git clone https://github.com/YOUR-NAME/fjordscope.git
   cd fjordscope
   git switch -c my-change
   ```

2. Start the demo. It has databases, traffic and Fjordscope itself on
   <http://localhost:8080>:

   ```sh
   docker compose up --build -d
   ```

3. Work on the part you want to change:

   - **The UI:** this starts a development server that reloads as you edit and
     uses the API of the demo. Open the address it prints.

     ```sh
     cd web
     npm ci
     npm run dev
     ```

   - **The Go code:** rebuild the demo after a change.

     ```sh
     docker compose up --build -d fjordscope
     ```

Stop the demo with `docker compose down`.

## Where things are

| Path | What it is |
|---|---|
| `internal/api` | The API, which turns requests into database queries |
| `internal/config` | The configuration file and its defaults |
| `web/src` | The UI, in React and TypeScript |
| `web/src/ds` | The design system: colours, spacing and components |
| `web/e2e` | Browser tests |
| `demo` | The services that make the demo data |
| `docs/opentelemetry.md` | How Fjordscope reads OpenTelemetry data |
| `docs/code-notes.md` | Why the code does some things the way it does |
| `docs/design-tokens.md` | What each colour, size and text style is for |

## Guidelines

- **Read only.** Fjordscope never writes to the databases.
- **Expect different names.** Don't assume a field is called `service.name`.
  Use the field mapping in the configuration.
- **Treat telemetry as untrusted.** Anyone who can send data chooses what is in
  it. Quote values in queries, and never show them as HTML.
- **Use the design system** for colours and components. Red and amber are only
  for problems. Check your change in both the light and the dark theme.
- **Keep dependencies few.** Say in the pull request why a new one is needed.
- **No code comments.** Let names and structure explain the code, and put a
  reason worth keeping in the commit message or the
  [code notes](docs/code-notes.md). Only comments that a tool reads, such as
  `//go:embed`, and the explanations in `fjordscope.example.yml` are allowed.
- **Add a test** when you fix a bug or change how something behaves.

## Check your change

```sh
gofmt -l .        # should print nothing
go vet ./...
go test ./...
cd web
npm test
npm run check:comments
npx playwright install --only-shell chromium   # once
npm run test:e2e  # builds the UI and tests it in a browser
```

The browser tests in `web/e2e` use a fake API with fixed data, so the demo
doesn't have to run. They also check accessibility, both themes and small
screens.

GitHub runs all of this on every pull request (the checks Go and Web), and
also builds the container image and asks it for `/healthz` (the check Image).
All three have to pass before merging. For a first contribution, the maintainer has to start it.

## Open a pull request

- Keep it to one change, and explain what it does and why.
- Link the issue, if there is one.
- Add a screenshot if it changes how something looks.

Pull requests go to `main`. The maintainer,
[@hansen1904](https://github.com/hansen1904), reviews every one, and it can only
be merged after that approval. If you push more commits after an approval, it
needs a new one.

## Releases

The maintainer releases by pushing a tag such as `v0.2.0` on `main`. The
Release workflow then builds the container image for amd64 and arm64 and
publishes it as `ghcr.io/hansen1904/fjordscope:0.2.0`, `:0.2` and `:latest`,
with provenance and an SBOM. A pre-release such as `v0.3.0-rc.1` gets only its
exact tag. Every pull request already builds the image and checks
`/healthz`, so a release only adds the second platform and the push.

By contributing, you agree that your work is licensed under
[Apache-2.0](LICENSE), like the rest of the project.
