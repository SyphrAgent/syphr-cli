# syphr-cli

Find the cryptography a large quantum computer breaks: ECDSA, RSA and Ed25519 signatures, ES256 / RS256 / EdDSA JWT, ECDH and RSA key transport, P-256 certificates and EVM signing (`ecrecover`, EIP-712, permit). No dependencies.

```sh
npx github:SyphrAgent/syphr-cli                          # scan the current directory, offline
npx github:SyphrAgent/syphr-cli --min-score 50 --sarif syphr.sarif
SYPHR_KEY=syphr_… npx github:SyphrAgent/syphr-cli panva/jose          # a public GitHub repo
SYPHR_KEY=syphr_… npx github:SyphrAgent/syphr-cli --lockfile package-lock.json
SYPHR_KEY=syphr_… npx github:SyphrAgent/syphr-cli --tls github.com
SYPHR_KEY=syphr_… npx github:SyphrAgent/syphr-cli --ssh github.com
```

The local scan never leaves your machine. Everything else runs on [syphr.xyz](https://syphr.xyz) and needs a SYPHR holder key: create one at [syphr.xyz/console#Connect](https://syphr.xyz/console#Connect).

Score 0-100: 80+ ready, 50-79 partial, 20-49 heavy, below 20 exposed.

## GitHub Action

```yaml
- uses: SyphrAgent/syphr-cli@v1
  with:
    min-score: 50
    upload-sarif: true
```

## Development

`lib/` is the scanner from the Syphr server (`server/engine/`), copied by `node sync-engine.mjs`. Run the tests with `npm test`.
