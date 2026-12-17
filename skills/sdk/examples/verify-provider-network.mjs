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
