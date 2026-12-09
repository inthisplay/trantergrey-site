# Contact email delivery

Private service-bound Worker for the website contact outbox. No public HTTP route.
See `docs/internal-api.md` for behavior, retry limitations and deployment order.

Regenerate the isolated runtime types after config changes:

```sh
npx wrangler types workers/contact-email/worker-configuration.d.ts --config workers/contact-email/wrangler.jsonc --env-interface ContactEmailBindings
printf '\nexport type { ContactEmailBindings };\n' >> workers/contact-email/worker-configuration.d.ts
```

The export keeps generated Worker runtime declarations scoped to this module,
so they do not override the website's DOM types.
