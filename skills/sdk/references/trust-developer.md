
Reference for building on the Trust Wallet developer platform: deep links, browser extension detection, and WalletConnect integration.

**Portal**: `developer.trustwallet.com`
**Support**: `developer.trustwallet.com/developer/get-support`

---

## Deep Links

Trust Wallet supports deep links for launching the app directly into specific flows. Useful for mobile dApps and marketing campaigns.

### Open a dApp inside Trust Wallet browser
```
https://link.trustwallet.com/open_url?coin_id=60&url=https%3A%2F%2Fyourdapp.com
```
- `coin_id` — SLIP44 coin ID (60 = Ethereum, 714 = BNB, 501 = Solana)
- `url` — URL-encoded dApp URL

Chain 97 (BNB Chain testnet) has no coin id in wallet-core `registry.json`. For that network, use the read-only check below instead of copying `coin_id=60`.

### Send transaction
```
trust://send?asset=c60&address=0xRecipient&amount=0.1&memo=optional
```
- `asset` — asset ID (`c<coinId>` for native, `c<coinId>_t<contractAddress>` for tokens)
- `address` — recipient address
- `amount` — amount in display units

### Buy crypto (on-ramp)
```
https://link.trustwallet.com/buy?asset=c60
```

### WalletConnect deep link (pairing)
```
https://link.trustwallet.com/wc?uri=<url-encoded-wc-uri>
```

---

## Browser Extension Detection

Detect Trust Wallet browser extension in dApps:

```typescript
// Check for Trust Wallet specifically
function isTrustWallet(): boolean {
  const { ethereum } = window as any;
  if (!ethereum) return false;
  if (ethereum.isTrust || ethereum.isTrustWallet) return true;
  // Multi-provider array (EIP-5749)
  if (ethereum.providers?.some((p: any) => p.isTrust || p.isTrustWallet)) return true;
  return false;
}

// Get Trust Wallet provider from multi-provider array
function getTrustProvider() {
  const { ethereum } = window as any;
  if (!ethereum) return null;
  if (ethereum.isTrust) return ethereum;
  return ethereum.providers?.find((p: any) => p.isTrust) ?? null;
}
```

Trust Wallet extension sets:
- `window.ethereum.isTrust = true`
- `window.ethereum.isTrustWallet = true`

For Solana:
```typescript
const isTrustSolana = window.solana?.isTrust === true;
const isTrustSolana2 = window.trustwallet?.solana != null;
```

---

## WalletConnect Integration

Trust Wallet fully supports WalletConnect v2. Recommended for dApps targeting mobile.

```typescript
import { EthereumProvider } from '@walletconnect/ethereum-provider';

const provider = await EthereumProvider.init({
  projectId: 'YOUR_WC_PROJECT_ID',  // https://cloud.walletconnect.com
  chains: [1],                       // Ethereum mainnet
  optionalChains: [56, 137],         // BNB, Polygon
  showQrModal: true,
});

await provider.connect();
const accounts = provider.accounts;

// Trust Wallet will appear in the WalletConnect modal automatically
```

For mobile: use the deep link `https://link.trustwallet.com/wc?uri=<wc-uri>` to open directly in Trust Wallet.

---

## Manifest / dApp Listing

To appear in the Trust Wallet dApp browser, submit your dApp to the official DApp list:
`github.com/trustwallet/dapp-list`

Required `manifest.json` fields:
```json
{
  "name": "Your dApp",
  "iconUrl": "https://yourdapp.com/icon.png",
  "url": "https://yourdapp.com",
  "categories": ["defi", "nft"],
  "chains": ["ethereum", "binance"]
}
```

---

## Common Integration Patterns

### Auto-connect to Trust Wallet on mobile
```typescript
// On mobile, if Trust Wallet is installed, deep-link directly
const isMobile = /iPhone|Android/i.test(navigator.userAgent);
const dappUrl = encodeURIComponent('https://yourdapp.com');

if (isMobile && !window.ethereum) {
  window.location.href =
    `https://link.trustwallet.com/open_url?coin_id=60&url=${dappUrl}`;
}
```

### Read the chain before any wallet action

`coin_id=60` opens an Ethereum context. The switch example further down uses `0x38`, which is BNB Smart Chain mainnet (chain 56, wallet-core coin id 20000714). BNB Chain testnet is chain 97 (`0x61`). wallet-core `registry.json` has no coin id for chain 97. Coin id 30000714 is BNB Beacon testnet (`tbnb`, 8 decimals), not chain 97.

Open the testnet page by its HTTPS URL. `https://ours.meme/markets` expects chain 97. After the page loads, pick the EIP-1193 provider and read `eth_chainId` before any account request. `0x61`, `0x061`, and `97` are that chain. The result's `hexChainId` is `0x61`. A read of `0x38` is mainnet: the result names both networks and sets `mode` to `browse`. If the provider is missing, the read rejects, or the payload is not a chain id, the status stays `unverified` and wallet actions stay off.

`chainChanged` drops the previous result immediately, then reads `eth_chainId` again. The event payload is not the check. This path does not switch networks or sign.

`node --test test/verify-provider-network.test.mjs` runs those cases against a mocked provider. The block below is `skills/sdk/examples/verify-provider-network.mjs`.

```javascript
// skills/sdk/examples/verify-provider-network.mjs

const NETWORK_NAMES = {
  1: 'Ethereum',
  56: 'BNB Smart Chain',
  97: 'BSC Testnet',
};

// wallet-core registry.json has no coin id whose chain id is 97.
// 20000714 is BNB Smart Chain (chain 56).
// 30000714 is BNB Beacon testnet (hrp tbnb), not chain 97.
export const BNB_CHAIN_TESTNET = {
  name: 'BSC Testnet',
  chainId: 97,
  launchCoinId: null,
};

export const OURS_MEME_MARKETS_URL = 'https://ours.meme/markets';

export function parseChainId(value) {
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value < 0) return null;
    return value;
  }
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (text === '') return null;
  let numeric = text;
  if (/^0x/i.test(text)) {
    if (!/^0x[0-9a-fA-F]+$/i.test(text)) return null;
    numeric = '0x' + text.slice(2);
  } else if (!/^[0-9]+$/.test(text)) {
    return null;
  }
  const parsed = BigInt(numeric);
  if (parsed > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return Number(parsed);
}

export function toHexChainId(chainId) {
  if (!Number.isSafeInteger(chainId) || chainId < 0) {
    throw new TypeError('chainId must be a non-negative safe integer');
  }
  return '0x' + chainId.toString(16);
}

function isEip1193(value) {
  return !!value && typeof value.request === 'function';
}

function isTrust(value) {
  return !!value && (value.isTrust === true || value.isTrustWallet === true);
}

export function selectEip1193Provider(source) {
  if (!source || typeof source !== 'object') return null;

  const scoped = 'ethereum' in source || 'trustwallet' in source;
  if (!scoped && isEip1193(source)) {
    const nested = Array.isArray(source.providers) ? source.providers : [];
    const trust = nested.find((item) => isTrust(item) && isEip1193(item));
    return trust ?? source;
  }

  const ethereum = source.ethereum;
  const list = ethereum && Array.isArray(ethereum.providers) ? ethereum.providers : [];
  const trustInList = list.find((item) => isTrust(item) && isEip1193(item));
  if (trustInList) return trustInList;
  if (isEip1193(ethereum)) return ethereum;

  const injected = source.trustwallet && source.trustwallet.ethereum;
  if (isEip1193(injected)) return injected;
  return list.find((item) => isEip1193(item)) ?? null;
}

function describeChain(chainId, name) {
  const view = {
    chainId,
    hexChainId: toHexChainId(chainId),
  };
  const label = name || NETWORK_NAMES[chainId];
  if (label) view.name = label;
  return view;
}

export async function verifyProviderNetwork(source, expected) {
  const expectedId = expected && expected.chainId;
  if (!Number.isSafeInteger(expectedId) || expectedId < 0) {
    throw new TypeError('expected.chainId must be a non-negative safe integer');
  }

  const provider = selectEip1193Provider(source);
  if (!provider) {
    return { status: 'unverified', reason: 'missing_provider', walletActions: false };
  }

  let raw;
  try {
    raw = await provider.request({ method: 'eth_chainId' });
  } catch {
    return { status: 'unverified', reason: 'rejected', walletActions: false };
  }

  const observedId = parseChainId(raw);
  if (observedId == null) {
    return { status: 'unverified', reason: 'malformed', walletActions: false };
  }

  const expectedView = describeChain(expectedId, expected.name);
  const observedView = describeChain(observedId);
  if (observedId !== expectedId) {
    return {
      status: 'mismatch',
      mode: 'browse',
      walletActions: false,
      expected: expectedView,
      observed: observedView,
    };
  }

  return {
    status: 'matched',
    walletActions: true,
    ...expectedView,
  };
}

export function watchProviderNetwork(provider, expected, onResult) {
  if (!isEip1193(provider)) {
    throw new TypeError('provider must implement EIP-1193 request');
  }
  if (typeof onResult !== 'function') {
    throw new TypeError('onResult is required');
  }
  if (!Number.isSafeInteger(expected && expected.chainId) || expected.chainId < 0) {
    throw new TypeError('expected.chainId must be a non-negative safe integer');
  }

  let generation = 0;

  async function check() {
    const ticket = ++generation;
    const result = await verifyProviderNetwork(provider, expected);
    if (ticket !== generation) return null;
    onResult(result);
    return result;
  }

  function onChainChanged() {
    const ticket = ++generation;
    onResult({
      status: 'unverified',
      reason: 'chain_changed',
      walletActions: false,
    });
    verifyProviderNetwork(provider, expected).then((result) => {
      if (ticket === generation) onResult(result);
    });
  }

  if (typeof provider.on === 'function') {
    provider.on('chainChanged', onChainChanged);
  }

  return {
    check,
    stop() {
      generation += 1;
      if (typeof provider.removeListener === 'function') {
        provider.removeListener('chainChanged', onChainChanged);
      }
    },
  };
}

export function openTargetForNetwork(network, pageUrl) {
  if (typeof pageUrl !== 'string' || pageUrl === '') {
    throw new TypeError('pageUrl is required');
  }
  const coinId = network && network.launchCoinId;
  if (coinId == null) {
    return { href: pageUrl, deepLink: false };
  }
  if (!Number.isSafeInteger(coinId) || coinId < 0) {
    throw new TypeError('launchCoinId must be a non-negative safe integer');
  }
  return {
    href: 'https://link.trustwallet.com/open_url?coin_id='
      + coinId
      + '&url='
      + encodeURIComponent(pageUrl),
    deepLink: true,
  };
}
```

```js
const target = openTargetForNetwork(BNB_CHAIN_TESTNET, OURS_MEME_MARKETS_URL);
// In the mobile browser, before Trust Wallet opens the page:
// target.deepLink === false
// target.href === 'https://ours.meme/markets'

// Inside the opened page:
const provider = getTrustProvider() ?? window.ethereum;
if (!provider || typeof provider.request !== 'function') {
  // missing provider, network stays unverified
} else {
  const watch = watchProviderNetwork(provider, BNB_CHAIN_TESTNET, (result) => {
    if (result.status !== 'matched') return;
  });
  await watch.check();
}
```

### Request accounts (EIP-1193)
```typescript
const provider = getTrustProvider();
if (!provider) throw new Error('Trust Wallet not found');

const accounts = await provider.request({ method: 'eth_requestAccounts' });
```

### Switch / add chain
```typescript
await provider.request({
  method: 'wallet_switchEthereumChain',
  params: [{ chainId: '0x38' }],  // BNB Smart Chain mainnet (56). Testnet is 0x61.
});

// If chain not known by wallet:
await provider.request({
  method: 'wallet_addEthereumChain',
  params: [{
    chainId: '0x38',
    chainName: 'BNB Smart Chain',
    rpcUrls: ['https://bsc-dataseed.binance.org'],
    nativeCurrency: { name: 'BNB', symbol: 'BNB', decimals: 18 },
    blockExplorerUrls: ['https://bscscan.com'],
  }],
});
```
