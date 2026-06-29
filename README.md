# Web Chat

Combined public repository for the support chat worker and chat application.
This repository overlaps with the split `web-chat-frontend` and
`web-chat-backend` repositories and should be treated carefully when deciding
which surface is canonical.

## Known surfaces

- Public Pages URL: `https://tg-business-rag-webchat-test.pages.dev/`
- Worker name: `tg-business-rag-worker`

## Scope

- support web chat API routes
- Telegram-connected support flows
- RAG-assisted support and lead handling
- combined worker and app artifacts

## Main routes

- `GET /health`
- `POST /webhook`
- `POST /ask`
- `POST /api/webchat/init`
- `POST /api/webchat/messages`
- `POST /api/webchat/send`
- `POST /api/webchat/stream`

## Local development

```bash
npm install
npm run dev
```

Useful commands:

```bash
npm run dev:remote
npm run deploy
npm run typecheck
```

## Runtime integrations

- D1 binding: `DB`
- queue binding: `RATING_QUEUE`
- R2 bindings: `RAG_LEARN_LEAD`, `RAG_LEARN_SUPPORT`
- AI binding: `AI`

## Related docs

- [RUNBOOK.md](RUNBOOK.md)

