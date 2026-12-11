# Server contract (customer-facing part)

`routes.json` lists the server routes a customer or visitor may call (method and path only) and
`messages.json` the server messages customers can see. The storefront's fake API only accepts these routes and
builds errors from these messages, so a test fails if the storefront calls a route the server does not have,
or expects an error the server never sends.

This repository is public, so the copy is produced by the private server repo and holds nothing staff-only.
Refresh it whenever the server contract changes, from a server checkout:

```
node server/tests/contract/storefrontContract.js <path to this repo>
```
