'use strict';
const crypto=require('node:crypto');
const BLOCKED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
function isBlockedKey(key) {
  return typeof key === 'string' && BLOCKED_KEYS.has(key);
}

function isPlain(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function blockedError(key) {
  const error = new TypeError('blocked key');
  error.code = 'BLOCKED_KEY';
  error.key = key;
  return error;
}

function compareText(left, right) {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function canonicalJson(value) {
  return stringify(value, 0);
}

function stringify(value, depth) {
  if (depth > 32) throw new TypeError('depth');
  if (value === null) return 'null';
  const type = typeof value;
  if (type === 'string') return JSON.stringify(value);
  if (type === 'boolean') return value ? 'true' : 'false';
  if (type === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('non-finite number');
    if (Object.is(value, -0)) return '0';
    return JSON.stringify(value);
  }
  if (type === 'bigint' || type === 'undefined' || type === 'function' || type === 'symbol') {
    throw new TypeError(type);
  }
  if (Array.isArray(value)) {
    if (Object.getOwnPropertySymbols(value).length > 0) throw new TypeError('symbol key');
    const parts = new Array(value.length);
    for (let i = 0; i < value.length; i++) {
      if (!Object.hasOwn(value, i) && !Object.hasOwn(value, String(i))) throw new TypeError('sparse array');
      parts[i] = stringify(value[i], depth + 1);
    }
    const keys = Object.keys(value);
    for (let i = 0; i < keys.length; i++) {
      if (isBlockedKey(keys[i])) throw blockedError(keys[i]);
      if (!/^(0|[1-9]\d*)$/.test(keys[i]) || Number(keys[i]) >= value.length) throw new TypeError('array property');
    }
    return '[' + parts.join(',') + ']';
  }
  if (!isPlain(value)) throw new TypeError('unsupported value');
  if (Object.getOwnPropertySymbols(value).length > 0) throw new TypeError('symbol key');
  const keys = Object.keys(value);
  for (let i = 0; i < keys.length; i++) {
    if (isBlockedKey(keys[i]) || !Object.hasOwn(value, keys[i])) throw blockedError(keys[i]);
  }
  keys.sort(compareText);
  const parts = new Array(keys.length);
  for (let i = 0; i < keys.length; i++) {
    parts[i] = JSON.stringify(keys[i]) + ':' + stringify(value[keys[i]], depth + 1);
  }
  return '{' + parts.join(',') + '}';
}

function sha256Hex(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

module.exports={canonicalJson,sha256Hex};
