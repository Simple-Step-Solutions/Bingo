const test = require('node:test');
const assert = require('node:assert');

const { clientIp } = require('../lib/clientIp');

const req = (headers = {}, extra = {}) => ({ rawRequest: { headers, ...extra } });

test('THE EXPLOIT: a spoofed leftmost entry is ignored', () => {
  // req.ip under 'trust proxy' would be 6.6.6.6, chosen by the caller.
  const r = req({ 'x-forwarded-for': '6.6.6.6, 203.0.113.7' }, { ip: '6.6.6.6' });
  assert.equal(clientIp(r), '203.0.113.7');
});

test('a fresh spoofed value per request still lands in the same bucket', () => {
  const a = clientIp(req({ 'x-forwarded-for': '1.1.1.1, 203.0.113.7' }));
  const b = clientIp(req({ 'x-forwarded-for': '2.2.2.2, 203.0.113.7' }));
  assert.equal(a, b);
});

test('a single entry is the client', () => {
  assert.equal(clientIp(req({ 'x-forwarded-for': '198.51.100.4' })), '198.51.100.4');
});

test('IPv6 is kept and lower-cased', () => {
  assert.equal(clientIp(req({ 'x-forwarded-for': 'junk, 2001:DB8::1' })), '2001:db8::1');
});

test('ports and brackets are stripped', () => {
  assert.equal(clientIp(req({ 'x-forwarded-for': '198.51.100.4:5555' })), '198.51.100.4');
  assert.equal(clientIp(req({ 'x-forwarded-for': '[2001:db8::1]:443' })), '2001:db8::1');
});

test('repeated headers delivered as an array use the last entry', () => {
  assert.equal(clientIp(req({ 'x-forwarded-for': ['6.6.6.6', '203.0.113.7'] })), '203.0.113.7');
});

test('falls back to the socket address, unwrapping IPv4-mapped IPv6', () => {
  assert.equal(clientIp(req({}, { socket: { remoteAddress: '::ffff:127.0.0.1' } })), '127.0.0.1');
  assert.equal(clientIp(req({}, { connection: { remoteAddress: '::1' } })), '::1');
});

test('anything that is not an address never becomes a document id', () => {
  assert.equal(clientIp(req({ 'x-forwarded-for': 'rate_limits/../x' })), null);
  assert.equal(clientIp(req({ 'x-forwarded-for': '  ,  ' })), null);
  assert.equal(clientIp(req({ 'x-forwarded-for': 'a'.repeat(200) })), null);
});

test('no raw request at all is null, not a throw', () => {
  assert.equal(clientIp({}), null);
  assert.equal(clientIp(undefined), null);
  assert.equal(clientIp(req({})), null);
});
