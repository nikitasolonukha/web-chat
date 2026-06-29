# Runbook: Web Chat

## Purpose

Operate the combined support chat worker and app package, including support
flows, RAG-assisted chat, Telegram integrations, and related storage bindings.

## Known deployment surfaces

- Pages URL: `https://tg-business-rag-webchat-test.pages.dev/`
- Worker name: `tg-business-rag-worker`

## Main runtime bindings

- D1: `DB`
- queue: `RATING_QUEUE`
- R2: `RAG_LEARN_LEAD`, `RAG_LEARN_SUPPORT`
- AI binding: `AI`

## Selected runtime variables

- `AUTORAG_NAME`
- `LEADS_SUPERGROUP_ID`
- `MODEL`
- `WEBCHAT_ALLOWED_ORIGINS`
- `WEBCHAT_TG_DRAFT_ENABLED`
- `WEBHOOK_SECRET`

## Local commands

```bash
npm install
npm run dev
npm run dev:remote
npm run deploy
npm run typecheck
```

## Release checklist

1. Confirm whether this combined repo is the intended deployment target or a
   legacy mirror of the split frontend and backend repositories.
2. Validate D1, queue, R2, and AI bindings in the target environment.
3. Check allowed origins and webhook secrets.
4. Deploy and smoke-check a safe chat initialization flow.

## Monitoring

- Public `/health` is expected by the contract but should be validated after
  deploy.
- Also check webhook delivery, support message flow, and queue-backed jobs.

## Rollback

1. Re-deploy the previous worker bundle.
2. Re-test `/health` and a minimal chat flow.
3. If the issue is routing-specific, compare the environment with
   `web-chat-frontend` and `web-chat-backend`.

## Known gaps

- Decide whether this repository is active, mirror, or legacy.

