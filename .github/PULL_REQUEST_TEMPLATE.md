## Summary

<!-- Describe what this PR changes and why. -->

## Financial & Security Checklist

- [ ] Matches the provider's official API documentation verbatim (no guessed endpoints or statuses).
- [ ] Server-side verification (`verifyPayment` / `verifyWebhook`) does not trust client redirects.
- [ ] No API keys, secrets, or personal data included in tests or logs.
- [ ] Unit tests added/updated and passing (`npm run build && npm run typecheck && npm test`).
