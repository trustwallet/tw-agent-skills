import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import {
  BNB_CHAIN_TESTNET,
  OURS_MEME_MARKETS_URL,
  openTargetForNetwork,
  parseChainId,
  selectEip1193Provider,
  toHexChainId,
  verifyProviderNetwork,
  watchProviderNetwork,
} from '../skills/sdk/examples/verify-provider-network.mjs';

function scripted(responses, { rejectAt } = {}) {
  const methods = [];
  const listeners = [];
  let index = 0;
  return {
    methods,
    isTrust: true,
    async request({ method }) {
      methods.push(method);
      const current = index;
      index += 1;
      if (rejectAt === current) {
        const error = new Error('User rejected the request.');
        error.code = 4001;
        throw error;
      }
      return responses[current];
    },
    on(event, fn) {
      if (event === 'chainChanged') listeners.push(fn);
    },
    removeListener(event, fn) {
      const found = listeners.indexOf(fn);
      if (found >= 0) listeners.splice(found, 1);
    },
    emit(event, value) {
      if (event !== 'chainChanged') return;
      for (const fn of [...listeners]) fn(value);
    },
  };
}

function settle() {
  return new Promise((resolve) => setImmediate(resolve));
}

test('parseChainId accepts decimal and hex forms of chain 97 and 56', () => {
  assert.equal(parseChainId(97), 97);
  assert.equal(parseChainId('97'), 97);
  assert.equal(parseChainId('0x61'), 97);
  assert.equal(parseChainId('0X61'), 97);
  assert.equal(parseChainId('0x061'), 97);
  assert.equal(parseChainId(' 0x61 '), 97);
  assert.equal(parseChainId('0x38'), 56);
  assert.equal(toHexChainId(97), '0x61');
  assert.equal(toHexChainId(56), '0x38');
  for (const value of [null, undefined, '', '0x', '0xzz', '97.2', true, {}, [], -1, 1.5]) {
    assert.equal(parseChainId(value), null, `expected malformed: ${String(value)}`);
  }
});

test('selectEip1193Provider prefers Trust inside a multi-provider list', () => {
  const other = { request() {} };
  const trust = { request() {}, isTrust: true };
  const selected = selectEip1193Provider({
    ethereum: { request() {}, providers: [other, trust] },
  });
  assert.equal(selected, trust);
  assert.equal(selectEip1193Provider({ ethereum: { request() {}, isTrustWallet: true } }).isTrustWallet, true);
  assert.equal(
    selectEip1193Provider({ trustwallet: { ethereum: { request() {}, isTrust: true } } }).isTrust,
    true,
  );
  assert.equal(selectEip1193Provider(null), null);
  assert.equal(selectEip1193Provider({}), null);
  assert.equal(selectEip1193Provider({ ethereum: { providers: [{}] } }), null);
});

test('a mocked 0x61 matches BNB Chain testnet and only calls eth_chainId', async () => {
  const provider = scripted(['0x61']);
  const result = await verifyProviderNetwork({ ethereum: provider }, BNB_CHAIN_TESTNET);
  assert.deepEqual(result, {
    status: 'matched',
    walletActions: true,
    chainId: 97,
    hexChainId: '0x61',
    name: 'BSC Testnet',
  });
  assert.deepEqual(provider.methods, ['eth_chainId']);
});

test('decimal 97 and padded hex match the same network', async () => {
  for (const raw of ['97', '0x061', 97]) {
    const provider = scripted([raw]);
    const result = await verifyProviderNetwork(provider, BNB_CHAIN_TESTNET);
    assert.equal(result.status, 'matched');
    assert.equal(result.hexChainId, '0x61');
    assert.deepEqual(provider.methods, ['eth_chainId']);
  }
});

test('0x38 stays in browse mode and reports both networks', async () => {
  const provider = scripted(['0x38']);
  const result = await verifyProviderNetwork(provider, BNB_CHAIN_TESTNET);
  assert.equal(result.status, 'mismatch');
  assert.equal(result.mode, 'browse');
  assert.equal(result.walletActions, false);
  assert.deepEqual(result.expected, {
    chainId: 97,
    hexChainId: '0x61',
    name: 'BSC Testnet',
  });
  assert.deepEqual(result.observed, {
    chainId: 56,
    hexChainId: '0x38',
    name: 'BNB Smart Chain',
  });
  assert.deepEqual(provider.methods, ['eth_chainId']);
});

test('missing provider, rejected read, and malformed payload stay unverified', async () => {
  for (const source of [null, undefined, {}, { ethereum: null }, { ethereum: {} }]) {
    const result = await verifyProviderNetwork(source, BNB_CHAIN_TESTNET);
    assert.equal(result.reason, 'missing_provider');
    assert.equal(result.walletActions, false);
  }

  const rejected = scripted([], { rejectAt: 0 });
  const rejectedResult = await verifyProviderNetwork(rejected, BNB_CHAIN_TESTNET);
  assert.equal(rejectedResult.reason, 'rejected');
  assert.equal(rejectedResult.walletActions, false);
  assert.deepEqual(rejected.methods, ['eth_chainId']);

  for (const raw of [null, '', '0x', 'nope', { chainId: '0x61' }, ['0x61']]) {
    const provider = scripted([raw]);
    const result = await verifyProviderNetwork(provider, BNB_CHAIN_TESTNET);
    assert.equal(result.reason, 'malformed', `payload ${JSON.stringify(raw)}`);
    assert.equal(result.walletActions, false);
  }
});

test('chainChanged invalidates a match and reads eth_chainId again', async () => {
  const provider = scripted(['0x61', '0x38']);
  const seen = [];
  const watch = watchProviderNetwork(provider, BNB_CHAIN_TESTNET, (result) => {
    seen.push(result);
  });

  await watch.check();
  assert.equal(seen.at(-1).status, 'matched');

  provider.emit('chainChanged', '0x61');
  await settle();

  assert.equal(seen.some((result) => result.reason === 'chain_changed' && result.walletActions === false), true);
  const last = seen.at(-1);
  assert.equal(last.status, 'mismatch');
  assert.equal(last.observed.hexChainId, '0x38');
  assert.equal(last.walletActions, false);
  assert.deepEqual(provider.methods, ['eth_chainId', 'eth_chainId']);

  watch.stop();
  provider.emit('chainChanged', '0x1');
  await settle();
  assert.deepEqual(provider.methods, ['eth_chainId', 'eth_chainId']);
});

test('a slow eth_chainId cannot revive a result after chainChanged', async () => {
  let releaseFirst;
  const methods = [];
  const listeners = [];
  const provider = {
    isTrust: true,
    request() {
      methods.push('eth_chainId');
      if (methods.length === 1) {
        return new Promise((resolve) => {
          releaseFirst = () => resolve('0x61');
        });
      }
      return Promise.resolve('0x38');
    },
    on(event, fn) {
      if (event === 'chainChanged') listeners.push(fn);
    },
    removeListener() {},
    emit() {
      for (const fn of [...listeners]) fn('0x1');
    },
  };

  const seen = [];
  const watch = watchProviderNetwork(provider, BNB_CHAIN_TESTNET, (result) => {
    seen.push(result);
  });
  const pending = watch.check();
  await settle();
  assert.equal(methods.length, 1);

  provider.emit();
  await settle();
  releaseFirst();
  await pending;
  await settle();

  assert.equal(seen.some((result) => result.status === 'matched'), false);
  assert.equal(seen.at(-1).status, 'mismatch');
  assert.equal(seen.at(-1).observed.chainId, 56);
  assert.deepEqual(methods, ['eth_chainId', 'eth_chainId']);
});

test('BNB Chain testnet opens the HTTPS page because it has no launch coin id', () => {
  assert.equal(BNB_CHAIN_TESTNET.launchCoinId, null);
  const target = openTargetForNetwork(BNB_CHAIN_TESTNET, OURS_MEME_MARKETS_URL);
  assert.deepEqual(target, {
    href: 'https://ours.meme/markets',
    deepLink: false,
  });

  const ethereum = openTargetForNetwork(
    { chainId: 1, launchCoinId: 60 },
    'https://compound.finance',
  );
  assert.equal(ethereum.deepLink, true);
  assert.equal(
    ethereum.href,
    'https://link.trustwallet.com/open_url?coin_id=60&url=https%3A%2F%2Fcompound.finance',
  );
});

test('the reference reproduces the example module and does not request wallet actions', () => {
  const modulePath = new URL('../skills/sdk/examples/verify-provider-network.mjs', import.meta.url);
  const docPath = new URL('../skills/sdk/references/trust-developer.md', import.meta.url);
  const source = readFileSync(modulePath, 'utf8');
  const doc = readFileSync(docPath, 'utf8');
  const fence = doc.match(/```javascript\n([\s\S]*?)```/);
  assert.ok(fence, 'trust-developer.md is missing the javascript example');
  assert.equal(fence[1], source);
  for (const method of [
    'eth_requestAccounts',
    'wallet_switchEthereumChain',
    'wallet_addEthereumChain',
    'personal_sign',
    'eth_sendTransaction',
    'eth_sign',
  ]) {
    assert.equal(source.includes(method), false, method);
  }
  assert.equal(source.includes("method: 'eth_chainId'"), true);
});
